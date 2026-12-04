// Web presenter for the Intro to Jev talk. Zero dependencies.
//
//   node web.ts                  # http://127.0.0.1:3456
//   PORT=4000 node web.ts        # custom port
//   HOST=127.0.0.1 node web.ts   # bind localhost only
//   JEV_PROVIDER=mock node web.ts

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { ask, provider } from "./jev.ts";
import { HATSTALL_MARGIN, QUESTIONS as HAT_QUESTIONS, sortSentence } from "./hat.ts";
import { CLIENT_EMAIL, GUARD, REVIEW_BELOW, RUBRIC, SCENARIO, gradeFile, gradeReply, type GradeResult } from "./grader.ts";
import {
  begin,
  beginCipher,
  checkKey,
  DEMO_PLAIN,
  LEAN_AT,
  LOCK_AT,
  STALL_PLAIN,
  step,
  type SolveState,
} from "./cipher.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const HTML_PATH = resolve(HERE, "web.html");
const LOCAL_HAT_IMAGE = resolve(HERE, "images/sorting-hat.png");
const HAT_IMAGE = existsSync(LOCAL_HAT_IMAGE) ? LOCAL_HAT_IMAGE : resolve(HERE, "../deck/images/sorting-hat.png");
const PORT = Number(process.env.PORT ?? 3456);
const HOST = process.env.HOST ?? "0.0.0.0";

const SPICE = "I alphabetize my spice rack and I've never missed a deadline.";
const HATSTALL =
  "I will stay with the dull parts until I understand them, and I do not care who gets the credit.";

const ALLOWED_SAMPLES = new Set(["strong", "mixed", "weak", "injection"]);
const KEY_QUERY_PARAMS = ["jev_api_key", "api_key", "apikey", "key"] as const;
const MAX_GRADE_CACHE = 64;
const MAX_CIPHER_SESSIONS = 200;

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const gradeCache = new Map<string, GradeResult>();
const cipherSessions = new Map<string, SolveState>();

function serializeCipher(id: string, state: SolveState) {
  const counts: number[] = [];
  const seen = new Set<string>();
  for (const entry of state.history) {
    for (const lock of entry.locked) seen.add(lock.cipher);
    counts.push(seen.size);
  }
  const uniqueLetters = new Set([...state.cipher].filter((ch) => ch >= "A" && ch <= "Z")).size;
  const lastPass = state.history[state.history.length - 1] ?? null;
  const asks = lastPass?.asks ?? [];
  const passMeta = asks.length
    ? {
        provider: asks[0].provider,
        model: asks[0].response.model,
        ms: asks.reduce((n, r) => n + r.ms, 0),
        inputTokens: asks.reduce((n, r) => n + r.response.usage.input_tokens, 0),
        calls: asks.length,
      }
    : null;

  return {
    id,
    plain: state.plain,
    cipher: state.cipher,
    mapping: Object.fromEntries(state.mapping),
    leans: Object.fromEntries(state.leans),
    outcome: state.outcome,
    stall: state.stall ?? null,
    counts,
    uniqueLetters,
    passCount: state.history.length,
    passMeta,
    lastAsk: asks.length ? asks[asks.length - 1] : null,
    history: state.history.map((p) => ({
      index: p.index,
      kind: p.kind,
      shapes: p.shapes,
      asked: p.asked,
      locked: p.locked,
    })),
  };
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += buf.length;
    if (size > 1_000_000) throw new Error("Request body too large");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(body);
}

function requestApiKey(req: IncomingMessage, url: URL): string | undefined {
  const header = req.headers["x-jev-api-key"];
  if (typeof header === "string" && header.trim()) {
    return header.trim();
  }
  const lowerParams = new Map<string, string>();
  for (const [k, v] of url.searchParams.entries()) {
    const key = k.toLowerCase();
    if (!lowerParams.has(key) && v.trim()) lowerParams.set(key, v.trim());
  }
  for (const name of KEY_QUERY_PARAMS) {
    const val = lowerParams.get(name);
    if (val) return val;
  }
  return undefined;
}

function cacheScope(apiKey: string | undefined): string {
  if (!apiKey) return provider();
  const digest = createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
  return `key:${digest}`;
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const hostHeader = req.headers.host ?? `127.0.0.1:${PORT}`;
  const url = new URL(req.url ?? "/", `http://${hostHeader}`);
  const method = req.method ?? "GET";
  const apiKey = requestApiKey(req, url);

  if (method === "GET" && url.pathname === "/healthz") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    const html = await readFile(HTML_PATH, "utf8");
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
    });
    res.end(html);
    return;
  }

  if (method === "GET" && url.pathname === "/images/sorting-hat.png") {
    const png = await readFile(HAT_IMAGE);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
    });
    res.end(png);
    return;
  }

  if (method === "GET" && url.pathname === "/api/info") {
    const samples: Record<string, string> = {};
    for (const name of ALLOWED_SAMPLES) {
      samples[name] = (await readFile(resolve(HERE, "samples", `${name}.txt`), "utf8")).trim();
    }
    sendJson(res, 200, {
      provider: provider(),
      hatstallMargin: HATSTALL_MARGIN,
      reviewBelow: REVIEW_BELOW,
      lockAt: LOCK_AT,
      leanAt: LEAN_AT,
      samples,
      specs: {
        hat: {
          questions: HAT_QUESTIONS,
          code: `// demo/hat.ts — one Jev "choice" call + margin threshold
const r = await ask(sentence, QUESTIONS);
const ranked = Object.entries(r.response.answers.house.probabilities)
  .sort((a, b) => b[1] - a[1]);

const margin = ranked[0][1] - ranked[1][1];
const hatstall = margin < ${HATSTALL_MARGIN}; // < 12 pts → hand to a human`,
        },
        grader: {
          scenario: SCENARIO,
          clientEmail: CLIENT_EMAIL,
          rubric: RUBRIC,
          guard: GUARD,
          code: `// demo/grader.ts — 4 "score" questions + 1 "noul" guardrail in one call
const questions = guard ? { ...RUBRIC, ...GUARD } : RUBRIC;
const r = await ask(
  { scenario: SCENARIO, client_email: CLIENT_EMAIL, candidate_reply: reply },
  questions,
);

// Per-criterion confidence check (6-level scale: 0..5)
const low = answer.confidence < ${REVIEW_BELOW}; // < 35% → human verifies row`,
          injectionCode: `// demo/grader.ts — same call, adding one "noul" (yes/no probability) question
const questions = { ...RUBRIC, ...GUARD }; // adds addresses_grader
const graderNoul = r.response.answers.addresses_grader.noul;

// Hard gate: never auto-score if text is aimed at the grader
const flagged = graderNoul >= 0.5; // → route to human assessor`,
        },
        cipher: {
          instructions:
            "This is a partly solved simple substitution cryptogram. Each cipher letter always stands for the same plain letter, " +
            "and no two cipher letters share a plain letter. Underscores are plain letters not found yet. " +
            "Each option fills in the cipher word <CIPHER_WORD> a different way and shows the whole sentence that results. " +
            "Pick the option whose full reading is most likely to be ordinary, natural English.",
          code: `// demo/cipher.ts — deterministic code + Jev in a feedback loop
// Pass 0: code locks any word with only 1 dictionary match (repeat to fixpoint)
const { mapping } = codePass(cipher, new Map());

// Pass N: pick top 3 undecided words (by neighbor context) with 2..6 candidates
// Build one "choice" question per word; criteria map word -> full decoded sentence
const first  = await ask(state, forwardQuestions);
const second = await ask(state, reversedOptionQuestions); // cancel position bias

// Average both orders; lock ONLY at >= ${LOCK_AT} (65%)
const avg = (pForward + pReversed) / 2;
if (avg >= ${LOCK_AT}) lockLetters(word, topCandidate);

// Propagate new letters with codePass(); stop on full solve or stall`,
        },
      },
      presets: {
        hat: [
          { id: 1, label: "Spice rack (clean winner)", sentence: SPICE },
          { id: 2, label: "Dull parts (hatstall)", sentence: HATSTALL },
        ],
        cipher: [
          { id: 1, label: "Engineer (solves in 4 passes)" },
          { id: 2, label: "Weekend (prepared stall)" },
        ],
      },
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/last") {
    // Per-tab last call is tracked client-side to avoid leaking calls across visitors.
    sendJson(res, 200, { last: null });
    return;
  }

  if (method === "POST" && url.pathname === "/api/hat") {
    const body = await readJson(req);
    const sentence = typeof body.sentence === "string" ? body.sentence.trim() : "";
    if (!sentence) {
      sendJson(res, 400, { error: "Please enter a sentence." });
      return;
    }
    const result = await sortSentence(sentence, apiKey);
    sendJson(res, 200, result);
    return;
  }

  if (method === "POST" && url.pathname === "/api/grade") {
    const body = await readJson(req);
    const guard = body.guard !== false;
    const fresh = body.fresh === true;
    const customReply = typeof body.reply === "string" ? body.reply.trim() : "";

    if (customReply) {
      const label = typeof body.label === "string" && body.label.trim() ? body.label.trim() : "custom";
      const mockId = ALLOWED_SAMPLES.has(label) ? label : undefined;
      const result = await gradeReply(customReply, guard, label, mockId, apiKey);
      sendJson(res, 200, result);
      return;
    }

    const sample = typeof body.sample === "string" ? body.sample : "";
    if (!ALLOWED_SAMPLES.has(sample)) {
      sendJson(res, 400, { error: `Unknown sample: ${sample}` });
      return;
    }
    const key = `${sample}:${guard}:${cacheScope(apiKey)}`;
    let result = fresh ? undefined : gradeCache.get(key);
    if (!result) {
      result = await gradeFile(resolve(HERE, "samples", `${sample}.txt`), guard, apiKey);
      if (gradeCache.size >= MAX_GRADE_CACHE) {
        const oldest = gradeCache.keys().next().value;
        if (oldest) gradeCache.delete(oldest);
      }
      gradeCache.set(key, result);
    }
    sendJson(res, 200, result);
    return;
  }

  if (method === "POST" && url.pathname === "/api/cipher/start") {
    const body = await readJson(req);
    const customCipher = typeof body.cipher === "string" ? body.cipher.trim() : "";
    const customPlain = typeof body.plain === "string" ? body.plain.trim() : "";
    const preset = body.preset === 2 ? 2 : 1;

    if ((customCipher && !/[a-zA-Z]/.test(customCipher)) || (customPlain && !/[a-zA-Z]/.test(customPlain))) {
      sendJson(res, 400, { error: "Please enter text containing letters A–Z." });
      return;
    }

    const id = randomUUID();
    const state = customCipher
      ? beginCipher(customCipher)
      : begin(customPlain || (preset === 2 ? STALL_PLAIN : DEMO_PLAIN));
    // Keep memory bounded across long sessions
    if (cipherSessions.size >= MAX_CIPHER_SESSIONS) {
      const oldest = cipherSessions.keys().next().value;
      if (oldest) cipherSessions.delete(oldest);
    }
    cipherSessions.set(id, state);
    sendJson(res, 200, serializeCipher(id, state));
    return;
  }

  if (method === "POST" && url.pathname === "/api/cipher/step") {
    const body = await readJson(req);
    const id = typeof body.id === "string" ? body.id : "";
    const current = cipherSessions.get(id);
    if (!current) {
      sendJson(res, 404, { error: "Cipher session not found. Click Reset to start a new one." });
      return;
    }
    const askFn = apiKey ? (s: Parameters<typeof ask>[0], q: Parameters<typeof ask>[1], m?: string) => ask(s, q, m, apiKey) : ask;
    const next = await step(current, askFn);
    cipherSessions.set(id, next);
    sendJson(res, 200, serializeCipher(id, next));
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

checkKey();

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    if (!res.headersSent) sendJson(res, 500, { error: message });
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  const p = provider();
  const note = p === "mock" ? "MOCK (enter a Jev API key in the browser UI, or set JEV_API_KEY)" : p;
  const displayHost = HOST === "0.0.0.0" ? "127.0.0.1" : HOST;
  console.log(`\n  Intro to Jev — web demo UI`);
  console.log(`  http://${displayHost}:${PORT} (bound to ${HOST}:${PORT})`);
  console.log(`  provider: ${note}\n`);
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
