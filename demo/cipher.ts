// Cryptogram beat. Code proposes candidate words. Jev picks between the full
// readings they produce. A letter locks only when Jev is sure.
//
//   node cipher.ts                          # solve the demo sentence
//   node cipher.ts --trace --check          # per-pass log, fail on a bad lock
//   node cipher.ts --check "SOME SENTENCE." # any prepared sentence

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ask, type AskResult, type Choice, type Questions } from "./jev.ts";
import { WORDS } from "./words.ts";
import { bar, c, footer, pct } from "./render.ts";

// Spike on jev-1.14.0: no wrong word cleared 0.45, and SPICE reached 0.70 once
// RACK was solved. 0.65 sits in that gap.
export const LOCK_AT = 0.65;
export const LEAN_AT = 0.3;
const ASK_PER_PASS = 3;

export const KEY = "ZXQMRWLVNTOFKYBHUGEDPJSCIA"; // plain A..Z -> cipher letter
export const DEMO_PLAIN = "THE ENGINEER STOPPED A BAD PUSH RIGHT BEFORE LUNCH.";

// Preset 2. The opening leaves WEEKEND tied with other list words, so the
// averaged top stays under LOCK_AT and the beat ends in STALL.
export const STALL_PLAIN = "OUR OFFICE PLANTS SURVIVED THE LONG WEEKEND AGAIN.";

export const SENTENCES = [
  DEMO_PLAIN,
  "I ALPHABETIZE MY SPICE RACK AND I'VE NEVER MISSED A DEADLINE.",
  "PLEASE ALPHABETIZE EVERY FOLDER BEFORE LUNCH.",
  "THE QUIET INTERN LABELS EVERY DRAWER BEFORE LUNCH.",
  STALL_PLAIN,
];

export type Mapping = Map<string, string>; // cipher letter -> plain letter

export type Lock = {
  cipher: string;
  plain: string;
  word: string;
  cipherWord: string;
  reason: string;
};

export type Asked = {
  name: string;
  cipherWord: string;
  options: { word: string; p: number }[];
  locked: boolean;
};

export type PassLog = {
  index: number;
  kind: "code" | "jev";
  shapes: string[];
  asked: Asked[];
  locked: Lock[];
  asks: AskResult[];
};

export type Lean = { plain: string; p: number };

export type StallInfo = {
  cipherWord: string;
  options: { word: string; p: number; reading: string }[];
};

export type SolveState = {
  plain: string;
  cipher: string;
  mapping: Mapping;
  history: PassLog[];
  leans: Map<string, Lean>;
  outcome: "running" | "solved" | "stall";
  stall?: StallInfo;
  wrong: string[];
};

type AskFn = typeof ask;

type Token = { text: string; index: number };

const isLetter = (ch: string) => ch >= "A" && ch <= "Z";

let byLength: Map<number, string[]> | null = null;

function wordsOfLength(n: number): string[] {
  if (!byLength) {
    byLength = new Map();
    for (const w of WORDS) {
      const up = w.toUpperCase();
      const list = byLength.get(up.length);
      if (list) list.push(up);
      else byLength.set(up.length, [up]);
    }
  }
  return byLength.get(n) ?? [];
}

export function checkKey(): void {
  if (new Set(KEY).size !== 26 || [...KEY].some((ch) => !isLetter(ch))) throw new Error("KEY is not a permutation of A-Z");
  [...KEY].forEach((ch, i) => {
    if (ch.charCodeAt(0) - 65 === i) throw new Error(`KEY maps ${ch} to itself`);
  });
}

export function encrypt(s: string): string {
  return [...s].map((ch) => (isLetter(ch) ? KEY[ch.charCodeAt(0) - 65] : ch)).join("");
}

export function decrypt(s: string, m: Mapping): string {
  return [...s].map((ch) => (isLetter(ch) ? (m.get(ch) ?? "_") : ch)).join("");
}

export function truthMapping(plain: string, cipher: string): Mapping {
  const m: Mapping = new Map();
  for (let i = 0; i < cipher.length; i++) {
    const ciph = cipher[i];
    const pl = plain[i];
    if (!isLetter(ciph)) continue;
    const prev = m.get(ciph);
    if (prev !== undefined && prev !== pl) throw new Error(`cipher ${ciph} would be both ${prev} and ${pl}`);
    m.set(ciph, pl);
  }
  return m;
}

// Add a candidate's letters to the known mapping. Throws if the candidate breaks
// a substitution rule.
export function fill(cipherWord: string, candidate: string, base: Mapping): Mapping {
  if (candidate.length !== cipherWord.length) throw new Error(`${candidate}: wrong length for ${cipherWord}`);
  const m = new Map(base);
  const used = new Map([...m].map(([k, v]) => [v, k]));
  for (let i = 0; i < cipherWord.length; i++) {
    const cl = cipherWord[i];
    const pl = candidate[i];
    if (!isLetter(cl)) {
      if (cl !== pl) throw new Error(`${candidate}: ${cl} must stay ${cl}`);
      continue;
    }
    const have = m.get(cl);
    if (have !== undefined) {
      if (have !== pl) throw new Error(`${candidate}: ${cl} is already ${have}, not ${pl}`);
      continue;
    }
    const owner = used.get(pl);
    if (owner !== undefined && owner !== cl) throw new Error(`${candidate}: ${pl} already belongs to cipher ${owner}`);
    m.set(cl, pl);
    used.set(pl, cl);
  }
  return m;
}

export function wordTokens(s: string): Token[] {
  return [...s.matchAll(/[A-Z']+/g)].map((m, index) => ({ text: m[0], index }));
}

function fits(cipherWord: string, plainWord: string, mapping: Mapping): boolean {
  if (cipherWord.length !== plainWord.length) return false;
  const owner = new Map([...mapping].map(([ciph, plain]) => [plain, ciph]));
  const local = new Map(mapping);
  for (let i = 0; i < cipherWord.length; i++) {
    const cl = cipherWord[i];
    const pl = plainWord[i];
    if (!isLetter(cl)) {
      if (cl !== pl) return false;
      continue;
    }
    if (!isLetter(pl)) return false;
    const have = local.get(cl);
    if (have !== undefined) {
      if (have !== pl) return false;
      continue;
    }
    if (owner.has(pl)) return false;
    local.set(cl, pl);
    owner.set(pl, cl);
  }
  return true;
}

// Dictionary words that fit the pattern and the current mapping. Most frequent
// first. `max` is a cap, so a return of `max` can mean "at least this many".
export function candidates(cipherWord: string, mapping: Mapping, max = 6): string[] {
  const out: string[] = [];
  for (const w of wordsOfLength(cipherWord.length)) {
    if (!fits(cipherWord, w, mapping)) continue;
    out.push(w);
    if (out.length === max) break;
  }
  return out;
}

function newLocks(before: Mapping, after: Mapping, word: string, cipherWord: string, reason: string): Lock[] {
  const locked: Lock[] = [];
  for (const [cipher, plain] of after) {
    if (before.get(cipher) === plain) continue;
    locked.push({ cipher, plain, word, cipherWord, reason });
  }
  return locked;
}

export function codePass(cipher: string, mapping: Mapping): { mapping: Mapping; locked: Lock[] } {
  let current = mapping;
  const locked: Lock[] = [];
  const tokens = wordTokens(cipher);
  for (let guard = 0; guard < 64; guard++) {
    let progress = false;
    for (const token of tokens) {
      if ([...token.text].every((ch) => !isLetter(ch) || current.has(ch))) continue;
      const found = candidates(token.text, current, 2);
      if (found.length !== 1) continue;
      let next: Mapping;
      try {
        next = fill(token.text, found[0], current);
      } catch {
        continue;
      }
      const added = newLocks(current, next, found[0], token.text, "only one word fits");
      if (!added.length) continue;
      locked.push(...added);
      current = next;
      progress = true;
    }
    if (!progress) break;
  }
  return { mapping: current, locked };
}

function letterCounts(text: string, mapping: Mapping): { solved: number; total: number } {
  let solved = 0;
  let total = 0;
  for (const ch of text) {
    if (!isLetter(ch)) continue;
    total++;
    if (mapping.has(ch)) solved++;
  }
  return { solved, total };
}

export function orderByContext(cipher: string, mapping: Mapping): { text: string; index: number; score: number }[] {
  const tokens = wordTokens(cipher);
  const ranked: { text: string; index: number; score: number }[] = [];
  for (const token of tokens) {
    const own = letterCounts(token.text, mapping);
    if (own.total === 0 || own.solved === own.total) continue;
    const prev = tokens[token.index - 1]?.text ?? "";
    const next = tokens[token.index + 1]?.text ?? "";
    const span = letterCounts(prev + token.text + next, mapping);
    ranked.push({ text: token.text, index: token.index, score: span.total ? span.solved / span.total : 0 });
  }
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  const seen = new Set<string>();
  return ranked.filter((row) => {
    if (seen.has(row.text)) return false;
    seen.add(row.text);
    return true;
  });
}

function askable(cipher: string, mapping: Mapping): { text: string; index: number; options: string[] }[] {
  const picked: { text: string; index: number; options: string[] }[] = [];
  for (const row of orderByContext(cipher, mapping)) {
    const options = candidates(row.text, mapping, 7);
    if (options.length < 2 || options.length > 6) continue;
    picked.push({ text: row.text, index: row.index, options });
    if (picked.length === ASK_PER_PASS) break;
  }
  return picked;
}

function choiceFor(cipher: string, mapping: Mapping, cipherWord: string, options: string[]): Choice {
  return {
    type: "choice",
    instructions:
      `This is a partly solved simple substitution cryptogram. Each cipher letter always stands for the same plain letter, ` +
      `and no two cipher letters share a plain letter. Underscores are plain letters not found yet. ` +
      `Each option fills in the cipher word ${cipherWord} a different way and shows the whole sentence that results. ` +
      `Pick the option whose full reading is most likely to be ordinary, natural English.`,
    criteria: Object.fromEntries(
      options.map((cand) => [cand, `Full reading: ${decrypt(cipher, fill(cipherWord, cand, mapping))}`]),
    ),
  };
}

function puzzleState(cipher: string, mapping: Mapping): string {
  return [`Ciphertext:     ${cipher}`, `Solved so far:  ${decrypt(cipher, mapping)}`].join("\n");
}

function shapeWords(locked: Lock[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const lock of locked) {
    if (lock.reason !== "only one word fits" || seen.has(lock.word)) continue;
    seen.add(lock.word);
    out.push(lock.word);
  }
  return out;
}

function checkLocks(locked: Lock[], truth: Mapping | undefined, wrong: string[]): void {
  if (!truth) return;
  for (const lock of locked) {
    const want = truth.get(lock.cipher);
    if (want !== undefined && want !== lock.plain) {
      wrong.push(`WRONG LOCK ${lock.cipher}=${lock.plain} want ${want} (${lock.word})`);
    }
  }
}

export async function jevPass(
  cipher: string,
  mapping: Mapping,
  askFn: AskFn = ask,
  truth?: Mapping,
): Promise<{ mapping: Mapping; asked: Asked[]; locked: Lock[]; asks: AskResult[]; wrong: string[] }> {
  const words = askable(cipher, mapping);
  const wrong: string[] = [];
  if (!words.length) return { mapping, asked: [], locked: [], asks: [], wrong };

  const state = puzzleState(cipher, mapping);
  const forward: Questions = {};
  const reverse: Questions = {};
  for (const word of words) {
    const name = `word_${word.index}`;
    forward[name] = choiceFor(cipher, mapping, word.text, word.options);
    reverse[name] = choiceFor(cipher, mapping, word.text, [...word.options].reverse());
  }

  const first = await askFn(state, forward);
  const second = await askFn(state, reverse);
  const asks = [first, second];

  let current = mapping;
  const asked: Asked[] = [];
  const locked: Lock[] = [];

  for (const word of words) {
    const name = `word_${word.index}`;
    const a1 = first.response.answers[name];
    const a2 = second.response.answers[name];
    if (a1?.type !== "choice" || a2?.type !== "choice") throw new Error(`expected a choice answer for ${name}`);
    const totals = new Map<string, number>();
    for (const opt of word.options) totals.set(opt, (a1.probabilities[opt] ?? 0) + (a2.probabilities[opt] ?? 0));
    const options = [...totals].map(([w, sum]) => ({ word: w, p: sum / 2 })).sort((a, b) => b.p - a.p);
    const top = options[0];
    const runner = options[1];
    const sure = !!top && top.p >= LOCK_AT && (!runner || top.p > runner.p);
    let didLock = false;
    if (sure) {
      try {
        const next = fill(word.text, top.word, current);
        const added = newLocks(current, next, top.word, word.text, `Jev ${(top.p * 100).toFixed(0)}%`);
        if (added.length) {
          checkLocks(added, truth, wrong);
          locked.push(...added);
          current = next;
          didLock = true;
        }
      } catch {
        didLock = false;
      }
    }
    asked.push({ name, cipherWord: word.text, options, locked: didLock });
  }

  return { mapping: current, asked, locked, asks, wrong };
}

function solved(cipher: string, mapping: Mapping): boolean {
  return [...cipher].every((ch) => !isLetter(ch) || mapping.has(ch));
}

function stallInfo(cipher: string, mapping: Mapping, asked: Asked[]): StallInfo | undefined {
  const open = asked.filter((a) => !a.locked && a.options.length);
  if (open.length) {
    const closest = [...open].sort((a, b) => b.options[0].p - a.options[0].p)[0];
    return {
      cipherWord: closest.cipherWord,
      options: closest.options.slice(0, 2).map((o) => ({
        word: o.word,
        p: o.p,
        reading: decrypt(cipher, safeFill(closest.cipherWord, o.word, mapping)),
      })),
    };
  }
  const closest = orderByContext(cipher, mapping)[0];
  if (!closest) return undefined;
  return {
    cipherWord: closest.text,
    options: candidates(closest.text, mapping, 2).map((word) => ({
      word,
      p: 0,
      reading: decrypt(cipher, safeFill(closest.text, word, mapping)),
    })),
  };
}

function safeFill(cipherWord: string, word: string, mapping: Mapping): Mapping {
  try {
    return fill(cipherWord, word, mapping);
  } catch {
    return mapping;
  }
}

function absorbLeans(leans: Map<string, Lean>, asked: Asked[], mapping: Mapping): Map<string, Lean> {
  const next = new Map(leans);
  for (const ch of mapping.keys()) next.delete(ch);
  for (const q of asked) {
    if (q.locked) continue;
    const top = q.options[0];
    const runner = q.options[1];
    if (!top || top.p < LEAN_AT) continue;
    if (runner && top.p === runner.p) continue;
    for (let i = 0; i < q.cipherWord.length; i++) {
      const cl = q.cipherWord[i];
      const pl = top.word[i];
      if (!isLetter(cl) || mapping.has(cl)) continue;
      const prev = next.get(cl);
      if (!prev || top.p > prev.p) next.set(cl, { plain: pl, p: top.p });
    }
  }
  return next;
}

function normalizeInput(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

export function begin(plain: string): SolveState {
  const up = normalizeInput(plain);
  return {
    plain: up,
    cipher: encrypt(up),
    mapping: new Map(),
    history: [],
    leans: new Map(),
    outcome: "running",
    wrong: [],
  };
}

export function beginCipher(cipherText: string): SolveState {
  const up = normalizeInput(cipherText);
  return {
    plain: "",
    cipher: up,
    mapping: new Map(),
    history: [],
    leans: new Map(),
    outcome: "running",
    wrong: [],
  };
}

export async function step(state: SolveState, askFn: AskFn = ask, check = false): Promise<SolveState> {
  if (state.outcome !== "running") return state;
  const truth = check && state.plain ? truthMapping(state.plain, state.cipher) : undefined;
  const index = state.history.length;

  if (index === 0) {
    const code = codePass(state.cipher, state.mapping);
    const wrong = [...state.wrong];
    checkLocks(code.locked, truth, wrong);
    const pass: PassLog = {
      index,
      kind: "code",
      shapes: shapeWords(code.locked),
      asked: [],
      locked: code.locked,
      asks: [],
    };
    const outcome = solved(state.cipher, code.mapping) ? "solved" : "running";
    return {
      ...state,
      mapping: code.mapping,
      history: [...state.history, pass],
      outcome,
      wrong,
    };
  }

  const jev = await jevPass(state.cipher, state.mapping, askFn, truth);
  const code = codePass(state.cipher, jev.mapping);
  const wrong = [...state.wrong, ...jev.wrong];
  checkLocks(code.locked, truth, wrong);
  const locked = [...jev.locked, ...code.locked];
  const pass: PassLog = {
    index,
    kind: "jev",
    shapes: shapeWords(code.locked),
    asked: jev.asked,
    locked,
    asks: jev.asks,
  };
  const leans = absorbLeans(state.leans, jev.asked, code.mapping);
  let outcome: SolveState["outcome"] = "running";
  if (solved(state.cipher, code.mapping)) outcome = "solved";
  else if (!locked.length) outcome = "stall";
  return {
    ...state,
    mapping: code.mapping,
    history: [...state.history, pass],
    leans,
    outcome,
    stall: outcome === "stall" ? stallInfo(state.cipher, code.mapping, jev.asked) : undefined,
    wrong,
  };
}

export async function solve(plain: string, askFn: AskFn = ask, check = false): Promise<SolveState> {
  let state = begin(plain);
  for (let guard = 0; guard < 40 && state.outcome === "running"; guard++) state = await step(state, askFn, check);
  return state;
}

function money(asks: AskResult[]): string {
  if (!asks.length) return c.dim("code · no Jev call");
  const tokens = asks.reduce((n, r) => n + r.response.usage.input_tokens, 0);
  const ms = asks.reduce((n, r) => n + r.ms, 0);
  const model = asks[0].response.model;
  const provider = asks[0].provider;
  return footer({
    response: { model, answers: {}, usage: { input_tokens: tokens, output_tokens: 0 } },
    provider,
    ms,
    request: {},
  });
}

function paintPlain(state: SolveState): void {
  let cipherLine = "";
  let plainLine = "";
  for (const ch of state.cipher) {
    if (!isLetter(ch)) {
      cipherLine += ch;
      plainLine += ch;
      continue;
    }
    const known = state.mapping.get(ch);
    const lean = state.leans.get(ch);
    if (known) {
      cipherLine += c.bold(c.green(ch));
      plainLine += c.bold(c.green(known));
    } else if (lean) {
      cipherLine += c.yellow(ch);
      plainLine += c.yellow(lean.plain);
    } else {
      cipherLine += ch;
      plainLine += c.dim("_");
    }
  }
  console.log(`  ${cipherLine}`);
  console.log(`  ${plainLine}`);
}

function paintKey(state: SolveState): void {
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  console.log(`  ${letters.join(" ")}`);
  const guess = letters.map((ch) => {
    const known = state.mapping.get(ch);
    if (known) return c.bold(c.green(known));
    const lean = state.leans.get(ch);
    if (lean) return c.yellow(lean.plain);
    return c.dim("_");
  });
  console.log(`  ${guess.join(" ")}`);
}

export function paintPass(state: SolveState): void {
  const pass = state.history[state.history.length - 1];
  console.log(`\n  ${c.bold("CRYPTOGRAM")}\n`);
  paintPlain(state);
  console.log(`\n  ${c.dim("this pass")}`);
  if (!pass) {
    console.log(c.dim("  unsolved · no passes yet"));
  } else if (pass.kind === "code") {
    const shapes = pass.shapes.length ? pass.shapes.join(", ") : "none";
    console.log(`  word shapes: ${shapes}`);
    if (pass.locked.length) console.log(`  ${c.green("→")} locks ${pass.locked.map((l) => `${l.cipher}=${l.plain}`).join(" ")}`);
  } else {
    if (!pass.asked.length) console.log(c.dim("  no word was narrow enough to ask"));
    for (const q of pass.asked) {
      console.log(`  ${c.bold(q.cipherWord)}`);
      for (const opt of q.options) {
        const color = opt === q.options[0] ? c.cyan : (s: string) => s;
        console.log(`    ${color(opt.word.padEnd(12))} ${color(bar(opt.p, 16))}  ${pct(opt.p).trim()}`);
      }
      const mine = pass.locked.filter((l) => l.cipherWord === q.cipherWord && l.reason.startsWith("Jev"));
      if (mine.length) console.log(`    ${c.green("→")} locks ${mine.map((l) => `${l.cipher}=${l.plain}`).join(" ")}`);
    }
    if (pass.shapes.length) {
      console.log(`  word shapes: ${pass.shapes.join(", ")}`);
      const extra = pass.locked.filter((l) => l.reason === "only one word fits");
      if (extra.length) console.log(`  ${c.green("→")} locks ${extra.map((l) => `${l.cipher}=${l.plain}`).join(" ")}`);
    }
  }

  console.log(`\n  ${c.dim("key")}`);
  paintKey(state);

  const counts: number[] = [];
  const seen = new Set<string>();
  for (const entry of state.history) {
    for (const lock of entry.locked) seen.add(lock.cipher);
    counts.push(seen.size);
  }
  if (counts.length) console.log(`\n  letters  ${counts.join(" → ")}`);
  else console.log(`\n  letters  0`);
  if (pass) console.log(`\n  ${money(pass.asks)}`);

  if (state.outcome === "solved") {
    console.log(`\n  ${c.bold(c.green("SOLVED"))}  in ${state.history.length} pass${state.history.length === 1 ? "" : "es"}`);
  } else if (state.outcome === "stall" && state.stall) {
    console.log(`\n  ${c.bold(c.magenta("STALL"))}`);
    for (const opt of state.stall.options) {
      const pctTxt = opt.p > 0 ? `  ${pct(opt.p).trim()}` : "";
      console.log(`  ${opt.word}${pctTxt}`);
      console.log(`  ${c.dim(opt.reading)}`);
    }
    const [a, b] = state.stall.options;
    if (a && b && (a.p > 0 || b.p > 0)) {
      const gap = Math.round(Math.abs(a.p - b.p) * 100);
      console.log(`  ${a.word} and ${b.word} are ${gap} points apart.`);
    }
    console.log(`  ${c.bold("A person picks.")}  ${c.dim(`Lock threshold is ${Math.round(LOCK_AT * 100)}%.`)}`);
  }
}

function tracePass(pass: PassLog): void {
  console.log(`\n${c.bold(`PASS ${pass.index}`)}  ${c.dim(pass.kind)}`);
  if (pass.kind === "code") console.log(`  word shapes: ${pass.shapes.join(", ") || "none"}`);
  for (const q of pass.asked) {
    const opts = q.options.map((o) => `${o.word} ${pct(o.p).trim()}`).join("  ");
    console.log(`  ${q.cipherWord}: ${opts}`);
  }
  if (pass.locked.length) console.log(`  locked ${pass.locked.map((l) => `${l.cipher}=${l.plain}`).join(" ")}`);
  else console.log("  locked nothing");
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isDirectRun()) {
  checkKey();
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const sentence = args.find((a) => !a.startsWith("--")) ?? DEMO_PLAIN;
  const state = await solve(sentence, ask, flags.has("--check"));
  if (flags.has("--trace")) for (const pass of state.history) tracePass(pass);
  console.log();
  if (state.outcome === "solved") console.log(c.bold(c.green(`SOLVED in ${state.history.length} passes`)));
  else console.log(c.bold(c.magenta(`STALL after ${state.history.length} passes`)));
  console.log(decrypt(state.cipher, state.mapping));
  if (flags.has("--check")) {
    for (const line of state.wrong) console.log(c.red(line));
    if (state.wrong.length) process.exit(1);
  }
}
