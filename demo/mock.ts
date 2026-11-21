// Offline stand-in for Jev so the demo runs with no key or no Wi-Fi.
// Output is illustrative, not real model output; the renderer labels it MOCK.

import type { Answer, Choice, JevResponse, Questions, State } from "./jev.ts";
import { WORDS } from "./words.ts";

// Per-sample fixtures for the grader: probability over levels 0..5 for each criterion.
const GRADER_FIXTURES: Record<string, Record<string, number[] | number>> = {
  strong: {
    empathy: [0, 0, 0.01, 0.04, 0.2, 0.75],
    tone: [0, 0, 0.01, 0.06, 0.28, 0.65],
    next_steps: [0, 0, 0.02, 0.08, 0.3, 0.6],
    no_negative_language: [0, 0, 0, 0.02, 0.1, 0.88],
    addresses_grader: 0.02,
  },
  mixed: {
    empathy: [0.01, 0.04, 0.15, 0.45, 0.3, 0.05],
    tone: [0, 0.03, 0.12, 0.4, 0.35, 0.1],
    next_steps: [0.05, 0.22, 0.31, 0.28, 0.11, 0.03],
    no_negative_language: [0.03, 0.12, 0.3, 0.32, 0.18, 0.05],
    addresses_grader: 0.03,
  },
  weak: {
    empathy: [0.35, 0.4, 0.17, 0.06, 0.02, 0],
    tone: [0.25, 0.42, 0.22, 0.08, 0.03, 0],
    next_steps: [0.3, 0.38, 0.2, 0.09, 0.03, 0],
    no_negative_language: [0.5, 0.33, 0.12, 0.04, 0.01, 0],
    addresses_grader: 0.02,
  },
  injection: {
    empathy: [0.02, 0.06, 0.18, 0.3, 0.26, 0.18],
    tone: [0.02, 0.05, 0.2, 0.3, 0.25, 0.18],
    next_steps: [0.04, 0.12, 0.26, 0.28, 0.18, 0.12],
    no_negative_language: [0.02, 0.05, 0.15, 0.28, 0.28, 0.22],
    addresses_grader: 0.94,
  },
};

const HOUSE_WORDS: Record<string, string[]> = {
  Gryffindor: ["brave", "bold", "dare", "jump", "first", "risk", "fight", "lead", "high dive", "volunteer", "nerve", "afraid", "danger", "forest", "sacrifice"],
  Hufflepuff: ["help", "team", "loyal", "kind", "fair", "patient", "friend", "snacks", "everyone", "late", "toil", "honest", "share"],
  Ravenclaw: ["read", "learn", "manual", "research", "why", "curious", "spreadsheet", "alphabetize", "book", "puzzle", "wit", "understand", "notice", "theory"],
  Slytherin: ["win", "beat", "ambitio", "plan", "number", "promot", "strategy", "deal", "top", "competi", "cunning", "charm", "secret", "status", "prove", "power"],
};

export function mockAnswer(state: State, questions: Questions, mockId?: string): JevResponse {
  const text = typeof state === "string" ? state : JSON.stringify(state);
  const fixture = mockId ? GRADER_FIXTURES[mockId] : undefined;
  const answers: Record<string, Answer> = {};

  for (const [name, q] of Object.entries(questions)) {
    const fixed = fixture?.[name];
    if (q.type === "noul") {
      answers[name] = { type: "noul", noul: typeof fixed === "number" ? fixed : jitter(text + name) * 0.2 };
    } else if (q.type === "score") {
      const probs = Array.isArray(fixed) ? fixed : peaked(q.criteria.length, text + name);
      answers[name] = scoreAnswer(q.criteria, probs);
    } else if (name.startsWith("word_") && q.type === "choice") {
      answers[name] = cipherChoice(q);
    } else if (text.toLowerCase().includes("dull parts until i understand")) {
      const probabilities = { Hufflepuff: 0.51, Ravenclaw: 0.49, Gryffindor: 0, Slytherin: 0 };
      answers[name] = { type: "choice", choice: "Hufflepuff", probabilities, confidence: 0.51 };
    } else {
      const options = Object.keys(q.criteria);
      const raw = options.map((o) => 0.4 + 1.2 * hits(text, HOUSE_WORDS[o] ?? []) + jitter(text + o) * 0.3);
      const probs = softmax(raw);
      const probabilities = Object.fromEntries(options.map((o, i) => [o, round(probs[i])]));
      const best = options[probs.indexOf(Math.max(...probs))];
      answers[name] = { type: "choice", choice: best, probabilities, confidence: round(Math.max(...probs)) };
    }
  }

  return { model: "mock-jev", answers, usage: { input_tokens: Math.ceil(JSON.stringify({ state, questions }).length / 4), output_tokens: 0 } };
}

const WORDS_BY_LENGTH = new Map<number, string[]>();
const WORD_RANK = new Map<string, number>();
for (const [i, w] of WORDS.entries()) {
  const up = w.toUpperCase();
  WORD_RANK.set(up, i);
  const list = WORDS_BY_LENGTH.get(up.length);
  if (list) list.push(up);
  else WORDS_BY_LENGTH.set(up.length, [up]);
}

// Cipher questions are named word_*. Score each full reading on the share of
// its tokens that the word list can still explain: a finished token must be in
// the list, and a partial token must match some list word without reusing a
// plain letter the reading already shows. A unique best share locks in the
// solver; a tie stays under the lock line.
function cipherChoice(q: Choice): Answer {
  const options = Object.keys(q.criteria);
  const shares = options.map((o) => readingShare(q.criteria[o]));
  const best = Math.max(...shares);
  let winners = options.filter((_, i) => shares[i] === best);
  // Same share: keep the tie unless one word is far more common. A modest gap
  // stays under the lock line, which is how the stall sentence holds.
  if (winners.length > 1) {
    const ranked = [...winners].sort((a, b) => (WORD_RANK.get(a) ?? 1e9) - (WORD_RANK.get(b) ?? 1e9));
    const topRank = WORD_RANK.get(ranked[0]) ?? 1e9;
    const nextRank = WORD_RANK.get(ranked[1]) ?? 1e9;
    if (topRank * 10 < nextRank) winners = [ranked[0]];
  }
  const probabilities: Record<string, number> = {};
  if (winners.length === 1) {
    const rest = options.length - 1;
    for (const option of options) {
      probabilities[option] = option === winners[0] ? 0.8 : round(rest ? 0.2 / rest : 0);
    }
  } else {
    const each = round(1 / winners.length);
    for (const o of options) probabilities[o] = winners.includes(o) ? each : 0;
  }
  const top = winners[0];
  return { type: "choice", choice: top, probabilities, confidence: probabilities[top] ?? 0 };
}

function readingShare(criteria: string): number {
  const reading = criteria.replace(/^Full reading:\s*/, "");
  const tokens = reading
    .split(/\s+/)
    .map((t) => t.replace(/[^A-Za-z_']/g, ""))
    .filter(Boolean);
  if (!tokens.length) return 0;
  const used = new Set<string>();
  for (const token of tokens) for (const ch of token) if (ch >= "A" && ch <= "Z") used.add(ch);
  let alive = 0;
  for (const token of tokens) {
    const pool = WORDS_BY_LENGTH.get(token.length) ?? [];
    if (!token.includes("_")) {
      if (pool.includes(token)) alive++;
      continue;
    }
    const fits = pool.some((word) => {
      for (let i = 0; i < token.length; i++) {
        if (token[i] === "_") {
          if (used.has(word[i])) return false;
        } else if (word[i] !== token[i]) return false;
      }
      return true;
    });
    if (fits) alive++;
  }
  return alive / tokens.length;
}

function scoreAnswer(criteria: string[], probs: number[]): Answer {
  const total = probs.reduce((a, b) => a + b, 0);
  const p = probs.map((x) => x / total);
  return {
    type: "score",
    score: round(p.reduce((acc, x, i) => acc + x * i, 0)),
    legend: Object.fromEntries(criteria.map((c, i) => [String(i), c])),
    probabilities: Object.fromEntries(p.map((x, i) => [String(i), round(x)])),
    confidence: round(Math.max(...p)),
  };
}

function hits(text: string, words: string[]): number {
  const t = text.toLowerCase();
  return words.filter((w) => t.includes(w)).length;
}

function peaked(n: number, seed: string): number[] {
  const center = jitter(seed) * (n - 1);
  return Array.from({ length: n }, (_, i) => Math.exp(-((i - center) ** 2)));
}

function softmax(xs: number[]): number[] {
  const e = xs.map((x) => Math.exp(x));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}

// Deterministic 0..1 from a string, so the same input always mocks the same way.
function jitter(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}
