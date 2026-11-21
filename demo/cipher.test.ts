import assert from "node:assert/strict";
import { test } from "node:test";
import {
  candidates,
  codePass,
  DEMO_PLAIN,
  encrypt,
  fill,
  jevPass,
  LOCK_AT,
  SENTENCES,
  truthMapping,
} from "./cipher.ts";
import type { Questions } from "./jev.ts";
import { isWord, WORDS } from "./words.ts";

test("MISSED candidates include the true word and stay within the cap", () => {
  const mapping = new Map([...("IAED")].map((p) => [encrypt(p), p]));
  const found = candidates(encrypt("MISSED"), mapping);
  assert.ok(found.includes("MISSED"));
  assert.ok(found.length <= 6);
});

test("no candidate reuses a plain letter already in the mapping", () => {
  const mapping = new Map([...("IAED")].map((p) => [encrypt(p), p]));
  const cipherWord = encrypt("MISSED");
  const found = candidates(cipherWord, mapping);
  assert.ok(found.length > 0);
  for (const cand of found) {
    fill(cipherWord, cand, mapping);
    assert.equal(cand.includes("A"), false);
  }
});

test("the demo sentence and extras are in the word list", () => {
  const words = DEMO_PLAIN.toLowerCase().match(/[a-z']+/g) ?? [];
  for (const w of words) assert.ok(isWord(w), w);
  assert.ok(isWord("i've"));
  assert.ok(isWord("alphabetize"));
});

test("prepared sentences stay inside the word list", () => {
  for (const sentence of SENTENCES) {
    for (const w of sentence.toLowerCase().match(/[a-z']+/g) ?? []) assert.ok(isWord(w), w);
  }
});

test("word list size and shape", () => {
  assert.ok(WORDS.length >= 15_000 && WORDS.length <= 25_000);
  for (const w of WORDS) assert.match(w, /^[a-z']+$/);
});

test("code pass locks only correct opening letters of the demo sentence", () => {
  const cipher = encrypt(DEMO_PLAIN);
  const truth = truthMapping(DEMO_PLAIN, cipher);
  const { locked } = codePass(cipher, new Map());
  assert.ok(locked.length >= 5 && locked.length <= 7);
  for (const lock of locked) assert.equal(lock.plain, truth.get(lock.cipher), lock.cipher);
});

test("lock rule averages both option orders", async () => {
  const cipher = encrypt(DEMO_PLAIN);
  const { mapping } = codePass(cipher, new Map());
  const forward = new Map<string, string[]>();
  let call = 0;
  const ask = async (_state: string, questions: Questions) => {
    call++;
    const answers: Record<string, { type: "choice"; choice: string; probabilities: Record<string, number>; confidence: number }> = {};
    for (const [name, q] of Object.entries(questions)) {
      if (q.type !== "choice") throw new Error("expected a choice question");
      const opts = Object.keys(q.criteria);
      if (call === 1) forward.set(name, opts);
      const base = forward.get(name) ?? opts;
      const names = [...forward.keys()];
      const high = name === names[0];
      const p = high ? (call === 1 ? 0.6 : 0.72) : call === 1 ? 0.8 : 0.4;
      const target = base[0];
      const probabilities: Record<string, number> = {};
      for (const opt of opts) probabilities[opt] = 0;
      probabilities[target] = p;
      const other = base.find((opt) => opt !== target);
      if (other) probabilities[other] = Math.round((1 - p) * 1000) / 1000;
      answers[name] = { type: "choice", choice: target, probabilities, confidence: p };
    }
    return {
      response: { model: "stub", answers, usage: { input_tokens: 1, output_tokens: 0 } },
      provider: "mock" as const,
      ms: 1,
      request: {},
    };
  };

  const result = await jevPass(cipher, mapping, ask);
  assert.ok(result.asked.length >= 2);
  const locked = result.asked.filter((a) => a.locked);
  const waiting = result.asked.filter((a) => !a.locked);
  assert.equal(locked.length, 1);
  assert.ok(Math.abs(locked[0].options[0].p - 0.66) < 1e-9);
  assert.ok(locked[0].options[0].p >= LOCK_AT);
  assert.ok(waiting.some((a) => Math.abs(a.options[0].p - 0.6) < 1e-9 && a.options[0].p < LOCK_AT));
});
