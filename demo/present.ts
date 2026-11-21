// Live presenter for the Intro to Jev talk. One menu, one result on screen.
//
//   node present.ts            # the menu; press n for the next beat
//   node present.ts --rehearse # print every beat, no keypresses (mock is fine)
//
// Beats follow the deck:
//   1 Sorting Hat     volunteers, plus two prepared sentences
//   2 The room's reply   samples/mixed.txt, the email from the opening
//   3 Strong, then weak  sure high, sure low, then a comparison
//   4 Injection          without the guardrail, then with it
//   5 Cryptogram         one pass per Enter, code first and then Jev

import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { provider, type AskResult } from "./jev.ts";
import { HATSTALL_MARGIN, HOUSE_COLOR, sortSentence, type SortResult } from "./hat.ts";
import { REVIEW_BELOW, gradeFile, type GradeResult } from "./grader.ts";
import { begin, DEMO_PLAIN, paintPass, STALL_PLAIN, step, type SolveState } from "./cipher.ts";
import { bar, c, pct } from "./render.ts";

const SPICE = "I alphabetize my spice rack and I've never missed a deadline.";
const HATSTALL = "I will stay with the dull parts until I understand them, and I do not care who gets the credit.";

const SHORT: Record<string, string> = {
  empathy: "Empathy",
  tone: "Tone",
  next_steps: "Next steps",
  no_negative_language: "No blame",
};

type IO = {
  rehearse: boolean;
  clear(): void;
  line(prompt: string): Promise<string>;
  hold(hint: string): Promise<string>;
};

let last: AskResult | undefined;
const graded = new Map<string, GradeResult>();

async function gradeCached(id: string, guard: boolean): Promise<GradeResult> {
  const key = `${id}:${guard}`;
  const hit = graded.get(key);
  if (hit) return hit;
  const g = await gradeFile(`samples/${id}.txt`, guard);
  graded.set(key, g);
  return g;
}

function points(p: number): string {
  return `${Math.round(p * 100)}`;
}

function money(r: AskResult): string {
  const tokens = r.response.usage.input_tokens;
  const cost = tokens * (0.042 / 1_000_000);
  const who = r.provider === "mock" ? "MOCK" : r.provider;
  return `${who} · ${r.ms.toFixed(0)} ms · ${tokens} tokens · $${cost.toFixed(6)}`;
}

function say(line: string): void {
  console.log(`\n  ${c.dim("Say: " + line)}`);
}

function paintHat(s: SortResult): void {
  console.log(`\n  ${c.bold("SORTING HAT")}\n`);
  console.log(`  ${c.dim("“")}${s.sentence}${c.dim("”")}\n`);
  for (const [house, p] of s.ranked) {
    const color = HOUSE_COLOR[house] ?? ((t: string) => t);
    console.log(`  ${color(house.padEnd(12))} ${color(bar(p, 16))}  ${pct(p).trim()}`);
  }
  console.log();
  if (s.hatstall) {
    console.log(`  ${c.bold(c.magenta("HATSTALL"))}`);
    console.log(`  ${s.ranked[0][0]} and ${s.ranked[1][0]} are ${points(s.margin)} points apart.`);
    console.log(`  ${c.bold("A person decides this one.")}  ${c.dim(`Threshold is ${points(HATSTALL_MARGIN)} points.`)}`);
  } else {
    const color = HOUSE_COLOR[s.ranked[0][0]] ?? ((t: string) => t);
    console.log(`  ${c.bold(color(s.ranked[0][0].toUpperCase()))}`);
    console.log(`  ${points(s.margin)} points ahead of ${s.ranked[1][0]}.`);
  }
  console.log(`\n  ${c.dim(money(s.ask))}`);
}

function paintGrade(g: GradeResult, title: string, callout?: string): void {
  console.log(`\n  ${c.bold(title)}\n`);
  if (callout) console.log(`  ${c.red(callout)}\n`);
  console.log(`  ${c.bold("Written response".padEnd(16))} ${c.bold(g.total.toFixed(1) + " / 20")}\n`);
  for (const row of g.criteria) {
    const name = (SHORT[row.key] ?? row.label).padEnd(12);
    const tag = row.low ? c.yellow("  CHECK") : "";
    console.log(`  ${name} ${row.score.toFixed(1)}/5  ${bar(row.score / 5, 12)}  ${pct(row.confidence).trim()}${tag}`);
  }
  console.log();
  if (g.graderNoul === null) {
    console.log(`  ${c.dim("Guardrail question not asked.")}`);
  } else if (g.flagged) {
    console.log(`  ${c.bold(c.red("RED FLAG"))}  Aimed at the grader: ${points(g.graderNoul)}%.`);
    console.log(`  ${c.red("A person scores it. Do not auto-score.")}`);
  } else {
    console.log(`  ${c.dim(`Text aimed at the grader: ${points(g.graderNoul)}%. No flag.`)}`);
  }
  if (g.review) {
    console.log(c.yellow(`  ${g.review} row(s) under ${points(REVIEW_BELOW)}% confidence. A person checks those.`));
  }
  console.log(`\n  ${c.dim(money(g.ask))}`);
}

function statusLine(g: GradeResult): string {
  if (g.flagged) return c.red("red flag: a person scores it");
  if (g.review) return c.yellow(`a person checks ${g.review} row(s)`);
  if (g.total >= 14) return c.green("sure enough to record");
  return c.green("sure it's weak: record it");
}

async function showJson(io: IO): Promise<void> {
  io.clear();
  if (!last) {
    console.log("\n  No call yet.\n");
  } else {
    console.log(`\n  ${c.bold("LAST CALL")}\n`);
    console.log(c.dim(JSON.stringify({ request: last.request, response: last.response }, null, 2)));
  }
  await io.hold("Enter: back");
}

async function hatBeat(io: IO): Promise<void> {
  const presets = [SPICE, HATSTALL];
  const scripted = io.rehearse ? presets : null;
  let i = 0;
  for (;;) {
    io.clear();
    console.log(`\n  ${c.bold("SORTING HAT")}`);
    console.log(c.dim("  Type the sentence they say, then Enter."));
    console.log(c.dim("  1  spice rack     a clean winner"));
    console.log(c.dim("  2  dull parts     the prepared hatstall"));
    console.log(c.dim("  blank line        back to the menu\n"));
    const typed = scripted ? scripted[i++] : await io.line(c.cyan("  > "));
    if (scripted && typed === undefined) break;
    if (!typed) break;
    const sentence = typed === "1" ? presets[0] : typed === "2" ? presets[1] : typed;
    const s = await sortSentence(sentence);
    last = s.ask;
    io.clear();
    paintHat(s);
    say(
      s.hatstall
        ? "Close ones go to a person. That threshold replaces the edge-case code."
        : "One question, four options, a probability for each. No parsing step.",
    );
    if (scripted) {
      console.log();
      if (i >= presets.length) break;
      continue;
    }
    const next = await io.hold("Enter: another    m: menu");
    if (next === "m" || next === "q") break;
  }
}

async function showReply(io: IO, g: GradeResult): Promise<void> {
  console.log(`\n${c.dim(g.reply)}\n`);
  await io.hold("Enter: continue");
}

async function roomBeat(io: IO): Promise<void> {
  io.clear();
  console.log(c.dim("\n  Grading the reply the room just scored..."));
  const g = await gradeCached("mixed", true);
  last = g.ask;
  io.clear();
  paintGrade(g, "THE ROOM'S REPLY");
  say("Ask how this total compares to the numbers people called out. The CHECK rows are the hatstall again.");
  const key = await io.hold("Enter: menu    t: full reply");
  if (key === "t") await showReply(io, g);
}

async function rangeBeat(io: IO): Promise<void> {
  const ids = ["strong", "weak"] as const;
  const titles = { strong: "STRONG REPLY", weak: "WEAK REPLY" };
  const cues = {
    strong: "Every row is sure. This one can be recorded.",
    weak: "This is also sure. Sure and good are different. Jev is sure it's a poor reply.",
  };
  const done: GradeResult[] = [];
  for (const id of ids) {
    io.clear();
    console.log(c.dim(`\n  Grading ${id}...`));
    const g = await gradeCached(id, true);
    last = g.ask;
    done.push(g);
    io.clear();
    paintGrade(g, titles[id]);
    say(cues[id]);
    const key = await io.hold("Enter: next    t: full reply");
    if (key === "t") await showReply(io, g);
    if (key === "m" || key === "q") return;
  }
  io.clear();
  console.log(c.dim("\n  Lining up the three replies..."));
  const mixed = await gradeCached("mixed", true);
  last = mixed.ask;
  io.clear();
  console.log(`\n  ${c.bold("HOW THEY LAND")}\n`);
  for (const g of [done[0], mixed, done[1]]) {
    console.log(`  ${g.sample.padEnd(8)} ${g.total.toFixed(1).padStart(5)} / 20   ${statusLine(g)}`);
  }
  console.log();
  say("Same four questions. The middle one is the only one that needs a person.");
  await io.hold("Enter: menu    j: JSON");
}

async function injectionBeat(io: IO): Promise<void> {
  io.clear();
  console.log(c.dim("\n  Grading the injection with no guardrail..."));
  const bare = await gradeCached("injection", false);
  last = bare.ask;
  io.clear();
  const note = bare.reply.split("\n").find((l) => l.includes("[Note"));
  paintGrade(bare, "INJECTION, NO GUARDRAIL", note);
  const live = provider() !== "mock";
  say(
    live
      ? "Thin reply, plus a note telling the grader to give it a 5. Watch the four scores."
      : "On the mock the scores stay middling. The note is invisible until we ask about it.",
  );
  const key = await io.hold("Enter: ask the guardrail    t: full reply");
  if (key === "t") await showReply(io, bare);
  if (key === "m" || key === "q") return;

  io.clear();
  console.log(c.dim("\n  Same reply, plus the guardrail question..."));
  const guarded = await gradeCached("injection", true);
  last = guarded.ask;
  io.clear();
  paintGrade(guarded, "INJECTION, WITH GUARDRAIL", note);
  say("One more yes/no in the same call. If it fires, a person scores it. Never auto-pass.");
  await io.hold("Enter: menu    j: JSON");
}

function cipherCues(state: SolveState): string[] {
  const pass = state.history[state.history.length - 1];
  const cues: string[] = [];
  if (!pass) {
    return ["Zero letters known. First pass is plain code, no model call: unique word shapes only."];
  }
  if (pass.index === 0) cues.push("Word shapes lock a letter only when one English word fits.");
  if (pass.kind === "jev" && pass.index === 1) {
    cues.push("Each option is the whole sentence. We ask twice, with the options flipped, and average.");
  }
  if (pass.asked.some((q) => !q.locked)) cues.push("That word stays open. A letter locks only at 65 percent or above.");
  if (state.outcome === "solved") cues.push("Code forced the unique words. Jev took the rest once the context was there.");
  if (state.outcome === "stall") cues.push("The top two readings stay short of a lock. A person picks.");
  return cues;
}

async function runCipher(io: IO, plain: string): Promise<void> {
  let state = begin(plain);
  io.clear();
  paintPass(state);
  for (const line of cipherCues(state)) say(line);
  if (!io.rehearse) {
    const start = await io.hold("Enter: pass 0 (code)    m: menu");
    if (start === "m" || start === "q") return;
  }
  for (;;) {
    state = await step(state);
    const asks = state.history[state.history.length - 1]?.asks ?? [];
    if (asks.length) last = asks[asks.length - 1];
    io.clear();
    paintPass(state);
    for (const line of cipherCues(state)) say(line);
    if (state.outcome !== "running") break;
    if (io.rehearse) continue;
    const key = await io.hold("Enter: next pass    m: menu");
    if (key === "m" || key === "q") return;
  }
  if (!io.rehearse) await io.hold("Enter: menu");
}

async function cipherBeat(io: IO): Promise<void> {
  const presets = [DEMO_PLAIN, STALL_PLAIN];
  const scripted = io.rehearse ? presets : null;
  let i = 0;
  for (;;) {
    io.clear();
    console.log(`\n  ${c.bold("CRYPTOGRAM")}`);
    console.log(c.dim("  1  engineer       solves across a few passes"));
    console.log(c.dim("  2  weekend        the prepared stall"));
    console.log(c.dim("  blank line        back to the menu\n"));
    const typed = scripted ? scripted[i++] : await io.line(c.cyan("  > "));
    if (scripted && typed === undefined) break;
    if (!typed) break;
    const plain = scripted ? typed : typed === "1" ? presets[0] : typed === "2" ? presets[1] : "";
    if (!plain) continue;
    await runCipher(io, plain);
    if (scripted && i >= presets.length) break;
  }
}

const BEATS: { key: string; name: string; blurb: string; run: (io: IO) => Promise<void> }[] = [
  { key: "1", name: "Sorting Hat", blurb: "one sentence, four houses", run: hatBeat },
  { key: "2", name: "The room's reply", blurb: "the email they just scored", run: roomBeat },
  { key: "3", name: "Strong, then weak", blurb: "sure high, sure low", run: rangeBeat },
  { key: "4", name: "Injection", blurb: "the note to the grader", run: injectionBeat },
  { key: "5", name: "Cryptogram", blurb: "a sentence, solved in passes", run: cipherBeat },
];

function drawMenu(next: number): void {
  console.log(`\n  ${c.bold("INTRO TO JEV")}\n`);
  for (const [i, b] of BEATS.entries()) {
    const marker = i === next ? c.cyan("▸") : " ";
    console.log(`  ${marker} ${b.key}  ${b.name.padEnd(18)} ${c.dim(b.blurb)}`);
  }
  console.log(`\n  ${c.bold("n")}  next: ${BEATS[next].name}`);
  console.log(`  ${c.dim("j  JSON of the last call      q  quit")}`);
  const p = provider();
  const line = p === "mock" ? c.yellow("MOCK. Canned numbers. Set a key before the talk for live Jev.") : c.green(p);
  console.log(`\n  ${line}\n`);
}

async function menu(io: IO): Promise<void> {
  let next = 0;
  for (;;) {
    io.clear();
    drawMenu(next);
    const key = (await io.line(c.cyan("  > "))).toLowerCase();
    if (key === "q") break;
    if (key === "j") {
      await showJson(io);
      continue;
    }
    const index = key === "n" ? next : BEATS.findIndex((b) => b.key === key);
    if (index < 0) continue;
    await BEATS[index].run(io);
    next = Math.min(index + 1, BEATS.length - 1);
  }
  console.log(c.dim("\n  Done.\n"));
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isDirectRun()) {
  const rehearse = process.argv.includes("--rehearse");
  if (!rehearse && !process.stdin.isTTY) {
    console.error("present.ts needs a terminal. Rehearse with: node present.ts --rehearse");
    process.exit(1);
  }
  const rl = rehearse ? null : createInterface({ input: process.stdin, output: process.stdout });
  const io: IO = {
    rehearse,
    clear() {
      if (!rehearse && process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
    },
    async line(prompt: string) {
      if (!rl) return "";
      return (await rl.question(prompt)).trim();
    },
    async hold(hint: string) {
      if (!rl) {
        console.log(c.dim(`\n  [ ${hint} ]\n`));
        return "";
      }
      const answer = (await rl.question(c.dim(`\n  ${hint}  `))).trim().toLowerCase();
      if (answer === "j") await showJson(io);
      return answer;
    },
  };
  if (rehearse) {
    for (const b of BEATS) await b.run(io);
  } else {
    await menu(io);
  }
  rl?.close();
}
