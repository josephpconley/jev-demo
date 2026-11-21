// Spike: can Jev pick the right reading of a partly solved cryptogram?
//
//   node cipher-spike.ts                   # 4 cases x 2 option orders = 8 calls
//   node cipher-spike.ts --request --raw   # also print the JSON in and out
//
// This decides whether the cryptogram beat ("code proposes, Jev picks") is worth building.
// Code generates candidate words that fit the cipher pattern. Jev chooses between the
// full sentences each candidate would produce. Each case runs twice, the second time
// with the options reversed, to catch a position bias.
//
// The solver only commits to a word at LOCK_AT or above, so the gate is wrong locks:
// NO-GO   a wrong word reaches LOCK_AT in some run (the solver would lock a bad letter)
// GO      no wrong locks, and the true word locks once enough context is solved
// SLOW    no wrong locks, but the true word rarely locks; the solve would stall

import { checkKey, decrypt, encrypt, fill, type Mapping } from "./cipher.ts";
import { ask, provider, type Questions } from "./jev.ts";
import { bar, c, footer, pct, showRaw } from "./render.ts";

const MAX_OPTIONS = 6; // cap per choice question
const LOCK_AT = 0.8; // a letter locks at or above this
const ORDER_DRIFT = 0.1; // max change in p(true) when the options are reversed

const PLAIN = "I ALPHABETIZE MY SPICE RACK AND I'VE NEVER MISSED A DEADLINE.";
type Case = {
  name: string;
  known: string; // plain letters already locked
  word: string; // the true plain word being decided
  candidates: string[]; // first one is the true word; all must fit the cipher pattern
};

// Three points in a solve: little known, about half known, nearly done.
const CASES: Case[] = [
  { name: "early", known: "IAED", word: "MISSED", candidates: ["MISSED", "KISSED", "FILLED", "KILLED", "HISSED", "PITTED"] },
  { name: "mid", known: "IAEDMSNVR", word: "SPICE", candidates: ["SPICE", "SLICE", "SPITE", "SUITE", "STILE", "SWIPE"] },
  { name: "late", known: "IAEDMSNVRLPT", word: "RACK", candidates: ["RACK", "RACY", "RAGU", "RAKU"] },
  // "mid" again once RACK is solved: does SPICE now win outright?
  { name: "mid+rack", known: "IAEDMSNVRCK", word: "SPICE", candidates: ["SPICE", "SLICE"] },
];

function knownMapping(known: string): Mapping {
  return new Map([...known].map((p) => [encrypt(p), p]));
}

const CIPHER = encrypt(PLAIN);

function buildQuestions(k: Case, order: string[]): Questions {
  const cipherWord = encrypt(k.word);
  const base = knownMapping(k.known);
  return {
    reading: {
      type: "choice",
      instructions:
        `This is a partly solved simple substitution cryptogram. Each cipher letter always stands for the same plain letter, ` +
        `and no two cipher letters share a plain letter. Underscores are plain letters not found yet. ` +
        `Each option fills in the cipher word ${cipherWord} a different way and shows the whole sentence that results. ` +
        `Pick the option whose full reading is most likely to be ordinary, natural English.`,
      criteria: Object.fromEntries(order.map((cand) => [cand, `Full reading: ${decrypt(CIPHER, fill(cipherWord, cand, base))}`])),
    },
  };
}

function buildState(k: Case): string {
  const cipherWord = encrypt(k.word);
  const base = knownMapping(k.known);
  return [
    `Ciphertext:     ${CIPHER}`,
    `Solved so far:  ${decrypt(CIPHER, base)}`,
    `Word to decide: ${cipherWord} (so far ${decrypt(cipherWord, base)})`,
  ].join("\n");
}

type Run = { top: string; pTop: number; pTrue: number };

async function runCase(k: Case, order: string[], label: string, flags: Set<string>): Promise<Run> {
  const r = await ask(buildState(k), buildQuestions(k, order));
  const a = r.response.answers.reading;
  if (a?.type !== "choice") throw new Error(`expected a choice answer, got ${JSON.stringify(a)}`);
  const ranked = order.map((o) => [o, a.probabilities[o] ?? 0] as [string, number]).sort((x, y) => y[1] - x[1]);

  console.log(`  ${c.dim(label)}`);
  for (const [cand, p] of ranked) {
    const mark = cand === k.word ? c.green(" ✓ true") : "";
    console.log(`    ${cand.padEnd(8)} ${bar(p, 20)} ${pct(p)}${mark}`);
  }
  console.log(`    ${footer(r)}`);
  showRaw(r, flags);

  return { top: ranked[0][0], pTop: ranked[0][1], pTrue: a.probabilities[k.word] ?? 0 };
}

async function main(): Promise<void> {
  checkKey();
  const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith("--")));

  for (const k of CASES) {
    if (k.candidates.length > MAX_OPTIONS) throw new Error(`${k.name}: ${k.candidates.length} options, cap is ${MAX_OPTIONS}`);
    if (k.candidates[0] !== k.word) throw new Error(`${k.name}: first candidate must be the true word`);
    if (!PLAIN.includes(k.word)) throw new Error(`${k.name}: ${k.word} is not in the plaintext`);
    const base = knownMapping(k.known);
    for (const cand of k.candidates) fill(encrypt(k.word), cand, base); // throws on a bad candidate
  }

  console.log(`\n${c.bold("CRYPTOGRAM SPIKE")}  ${c.dim("can Jev pick the right reading?")}`);
  if (provider() === "mock") {
    console.log(c.yellow("MOCK: the mock has no cipher logic, so these numbers are noise. Set a Jev key for a real result."));
  }
  console.log(`\n  ${c.dim("cipher")}  ${CIPHER}`);
  console.log(`  ${c.dim("plain ")}  ${PLAIN}`);

  const results: { k: Case; fwd: Run; rev: Run }[] = [];
  for (const k of CASES) {
    const base = knownMapping(k.known);
    console.log(`\n${c.bold(k.name.toUpperCase())}  ${c.dim(`${k.known.length} letters known, deciding ${encrypt(k.word)}`)}`);
    console.log(`  ${decrypt(CIPHER, base)}\n`);
    const fwd = await runCase(k, k.candidates, "true word listed first", flags);
    const rev = await runCase(k, [...k.candidates].reverse(), "options reversed", flags);
    results.push({ k, fwd, rev });
  }

  console.log(`\n${c.bold("SUMMARY")}\n`);
  console.log(c.dim(`  case      top (fwd)  p(true)   top (rev)  p(true)   avg    drift   outcome`));
  for (const { k, fwd, rev } of results) {
    const drift = Math.abs(fwd.pTrue - rev.pTrue);
    const avg = (fwd.pTrue + rev.pTrue) / 2;
    const tag = (r: Run) => (r.top === k.word ? c.green(r.top.padEnd(9)) : c.red(r.top.padEnd(9)));
    const driftTxt = drift > ORDER_DRIFT ? c.red(pct(drift)) : pct(drift);
    const wrongLock = [fwd, rev].some((r) => r.top !== k.word && r.pTop >= LOCK_AT);
    const outcome = wrongLock ? c.red("WRONG LOCK") : avg >= LOCK_AT ? c.green("locks") : c.dim("waits");
    console.log(
      `  ${k.name.padEnd(9)} ${tag(fwd)}  ${pct(fwd.pTrue)}     ${tag(rev)}  ${pct(rev.pTrue)}    ${pct(avg)}   ${driftTxt}    ${outcome}`,
    );
  }

  const runs = results.flatMap((r) => [r.fwd, r.rev].map((x) => ({ k: r.k, x })));
  const wrongLocks = runs.filter(({ k, x }) => x.top !== k.word && x.pTop >= LOCK_AT).length;
  const locks = results.filter(({ fwd, rev }) => (fwd.pTrue + rev.pTrue) / 2 >= LOCK_AT).length;
  const stable = results.every(({ fwd, rev }) => Math.abs(fwd.pTrue - rev.pTrue) <= ORDER_DRIFT);

  console.log();
  console.log(`  Wrong word at ≥ ${LOCK_AT}:  ${wrongLocks ? c.red(String(wrongLocks)) : "0"} of ${runs.length} runs`);
  console.log(`  True word locks (avg):  ${locks}/${results.length} cases`);
  console.log(`  True word ranked first: ${runs.filter(({ k, x }) => x.top === k.word).length}/${runs.length} runs`);
  console.log(`  Order drift within ${pct(ORDER_DRIFT).trim()}: ${stable ? "yes" : c.yellow("no (the solver averages both orders)")}`);

  const verdict = wrongLocks
    ? c.red("NO-GO  A wrong word reached the lock threshold. The solver would lock a bad letter.")
    : locks === 0
      ? c.yellow("SLOW  No wrong locks, but nothing locks either. The solve would stall.")
      : c.green(`GO  No wrong locks; ${locks}/${results.length} cases lock. Build the beat, deciding context-rich words first.`);
  console.log(`\n  ${c.bold(verdict)}`);
  if (provider() === "mock") console.log(c.yellow("  (MOCK: ignore this verdict)"));
  console.log();
}

await main();
