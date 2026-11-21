// The Sorting Hat: one Jev "choice" question, four houses, calibrated probabilities.
//
//   node hat.ts "I alphabetize my spice rack and never miss a deadline."
//   node hat.ts            # interactive: type one sentence per person, blank line to quit
//   node hat.ts --request --raw "..."   # also print the JSON sent and received

import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ask, type AskResult, type Questions } from "./jev.ts";
import { bar, c, footer, pct, showRaw } from "./render.ts";

// Top two houses within this margin = the Hat can't decide. Hand it to a human.
export const HATSTALL_MARGIN = 0.12;

export const QUESTIONS: Questions = {
  house: {
    type: "choice",
    instructions:
      "You are the Sorting Hat from the Harry Potter films. Sort this person by the values they would act on, using only the house descriptions. Ignore which house, character, or film they say they like.",
    criteria: {
      Gryffindor:
        "Brave at heart, as the Hat says in the first film: daring, nerve, and chivalry. They move when someone is in danger even while afraid. Ron knocks himself out on the chessboard so the others can go on. Neville stands up to his own friends. Harry asks not to be put in Slytherin, then walks toward the fight anyway. Nerve in the moment, not cleverness and not a wish to win.",
      Hufflepuff:
        "Just, loyal, patient, and unafraid of toil, the Hat's line for this house. Cedric tells Harry about the dragon, offers to share the Triwizard victory, and will not take a shortcut to finish first. They do the unglamorous work and keep faith with their people. Fairness and staying power, not a spectacle of bravery and not a plan to come out ahead.",
      Ravenclaw:
        "Wit beyond measure, the Hat's line for Ravenclaw. They would rather understand a thing than be the hero of it. Luna says what she has reasoned even when the room laughs, and she notices what conventional cleverness misses. Learning and original thought. A person who loves books but runs toward the fight, as Hermione does, is not this house.",
      Slytherin:
        "Cunning, ambition, and resourcefulness. The Hat says these are the people who use any means to achieve their ends. Young Tom Riddle presents the face adults want while he gathers power. Snape plays a long hidden game. Draco protects his family's place. The Hat nearly sorts Harry here for his disregard of rules and his hunger to prove himself. Drive and cunning. Cruelty alone is not enough.",
    },
  },
};

export const HOUSE_COLOR: Record<string, (s: string) => string> = {
  Gryffindor: c.red,
  Hufflepuff: c.yellow,
  Ravenclaw: c.cyan,
  Slytherin: c.green,
};

export type SortResult = {
  sentence: string;
  ranked: [string, number][];
  margin: number;
  hatstall: boolean;
  confidence: number;
  ask: AskResult;
};

export async function sortSentence(sentence: string, apiKey?: string): Promise<SortResult> {
  const r = await ask(sentence, QUESTIONS, undefined, apiKey);
  const a = r.response.answers.house;
  if (a.type !== "choice") throw new Error("expected a choice answer");
  const ranked = Object.entries(a.probabilities).sort((x, y) => y[1] - x[1]) as [string, number][];
  const margin = ranked[0][1] - ranked[1][1];
  return { sentence, ranked, margin, hatstall: margin < HATSTALL_MARGIN, confidence: a.confidence, ask: r };
}

async function sort(sentence: string, flags: Set<string>): Promise<void> {
  const { ranked, margin, ask: r } = await sortSentence(sentence);
  const a = r.response.answers.house;
  if (a.type !== "choice") throw new Error("expected a choice answer");

  console.log(`\n${c.dim("“")}${sentence}${c.dim("”")}\n`);
  for (const [house, p] of ranked) {
    const color = HOUSE_COLOR[house] ?? ((s: string) => s);
    console.log(`  ${color(house.padEnd(11))} ${color(bar(p))} ${pct(p)}`);
  }

  if (margin < HATSTALL_MARGIN) {
    console.log(
      `\n  ${c.bold(c.magenta("HATSTALL"))}  ${ranked[0][0]} vs ${ranked[1][0]}, only ${pct(margin).trim()} apart. ` +
        `${c.bold("A human decides this one.")}`,
    );
  } else {
    const color = HOUSE_COLOR[ranked[0][0]] ?? ((s: string) => s);
    console.log(`\n  ${c.bold(color(ranked[0][0].toUpperCase() + "!"))}  ${c.dim(`confidence ${pct(a.confidence).trim()}`)}`);
  }
  console.log(`\n  ${footer(r)}`);
  showRaw(r, flags);
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isDirectRun()) {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const sentences = args.filter((a) => !a.startsWith("--"));

  if (sentences.length) {
    for (const s of sentences) await sort(s, flags);
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log(c.bold("The Sorting Hat is listening.") + c.dim(" One sentence per person; blank line to quit."));
    for (;;) {
      const line = (await rl.question(c.cyan("\n> "))).trim();
      if (!line) break;
      await sort(line, flags);
    }
    rl.close();
  }
}
