// Rebuild demo/words.ts from FrequencyWords en_50k.txt.
//
//   node scripts/build-words.ts
//
// No dependencies. The generated file carries the CC-BY-SA-4.0 notice.

import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL =
  "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt";
const KEEP = 20_000;

// Short hand-written blocklist. Dropped while taking the top rows, so the
// file still holds KEEP ordinary words.
const BLOCK = new Set([
  "fuck",
  "fucks",
  "fucker",
  "fuckers",
  "fucking",
  "fucked",
  "shit",
  "shits",
  "shitty",
  "bullshit",
  "asshole",
  "assholes",
  "bitch",
  "bitches",
  "bastard",
  "bastards",
  "damn",
  "damned",
  "dick",
  "dicks",
  "cock",
  "cocks",
  "piss",
  "pissed",
  "cunt",
  "cunts",
  "slut",
  "sluts",
  "whore",
  "whores",
  "nigger",
  "niggers",
  "nigga",
  "niggas",
  "fag",
  "fags",
  "faggot",
  "faggots",
  "retard",
  "retards",
]);

// The source splits contractions (don + 't). There is no "i've".
const CONTRACTIONS = [
  "i'm",
  "i've",
  "i'll",
  "i'd",
  "you're",
  "you've",
  "you'll",
  "you'd",
  "he's",
  "she's",
  "it's",
  "we're",
  "we've",
  "we'll",
  "we'd",
  "they're",
  "they've",
  "they'll",
  "they'd",
  "that's",
  "there's",
  "here's",
  "what's",
  "who's",
  "let's",
  "don't",
  "doesn't",
  "didn't",
  "can't",
  "won't",
  "isn't",
  "aren't",
  "wasn't",
  "weren't",
  "hasn't",
  "haven't",
  "hadn't",
  "wouldn't",
  "couldn't",
  "shouldn't",
  "ain't",
];

// Demo sentences use a few words the top slice doesn't contain.
const EXTRA = ["alphabetize"];

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, "../words.ts");

const res = await fetch(SOURCE_URL);
if (!res.ok) throw new Error(`fetch ${SOURCE_URL} failed: HTTP ${res.status}`);
const body = await res.text();

const words: string[] = [];
const seen = new Set<string>();
for (const line of body.split("\n")) {
  const w = line.trim().split(/\s+/)[0]?.toLowerCase();
  if (!w || !/^[a-z]+$/.test(w) || BLOCK.has(w) || seen.has(w)) continue;
  seen.add(w);
  words.push(w);
  if (words.length === KEEP) break;
}
if (words.length < KEEP) throw new Error(`only found ${words.length} words, wanted ${KEEP}`);

for (const w of [...CONTRACTIONS, ...EXTRA]) {
  if (!/^[a-z']+$/.test(w)) throw new Error(`bad extra word: ${w}`);
  if (seen.has(w)) continue;
  seen.add(w);
  words.push(w);
}

const header = `// Word list for the cryptogram demo.
// Source: FrequencyWords en_50k.txt
// https://github.com/hermitdave/FrequencyWords
// License: CC-BY-SA-4.0. Share-alike applies to this file only.
// Changes: kept the first ${KEEP} rows matching /^[a-z]+$/, in frequency order;
// dropped a short hand-written profanity blocklist; added contractions by hand
// (the source splits them, and there is no "i've"); added demo-sentence words
// missing from that slice (alphabetize).
// Rebuild with: node scripts/build-words.ts

`;

const bodyTs =
  header +
  `export const WORDS: readonly string[] = [\n` +
  words.map((w) => `  ${JSON.stringify(w)},\n`).join("") +
  `];\n\n` +
  `const WORD_SET = new Set(WORDS);\n\n` +
  `export function isWord(word: string): boolean {\n` +
  `  return WORD_SET.has(word.toLowerCase());\n` +
  `}\n`;

await writeFile(outPath, bodyTs);
console.log(`wrote ${words.length} words to ${outPath}`);
