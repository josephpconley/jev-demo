# Cryptogram beat: plan

A fifth demo beat. Jev solves a simple substitution cryptogram over several passes. Code proposes candidate words; Jev picks between the full readings they produce; a letter locks only when Jev is sure. The room watches a sentence go from noise to English, and sees Jev wait on words it can't decide yet.

## Spike results (2026-11-16, `demo/cipher-spike.ts`, live `jev-1.14.0`)

Sentence: "I ALPHABETIZE MY SPICE RACK AND I'VE NEVER MISSED A DEADLINE." Each case asked twice, options reversed the second time.

| Case | Known | Deciding | p(true), avg of both orders | Top pick |
|---|---|---|---|---|
| early | 4 | MISSED (6 options) | 0.44 | MISSED |
| mid | 9 | SPICE (6 options) | 0.17 | SPITE (0.45 / 0.26) |
| late | 12 | RACK (4 options) | 0.94 | RACK |
| mid+rack | 11 | SPICE (2 options) | 0.70 | SPICE |

What this settles:

- **No wrong word went above 0.45.** Jev is wrong only when it's unsure, which is what the lock rule needs.
- **Context decides.** SPICE goes from 0.17 to 0.70 once RACK is solved. So the solver decides context-rich words first, and code (word shapes) handles the opening, where Jev reaches 0.44 at best.
- **Option order moves results by up to 14 points.** Ask each question in both orders and average the two.
- **`LOCK_AT` = 0.65.** That sits 20 points above the worst wrong pick (0.45) and below the 0.70 that SPICE reaches in context. This rests on 8 runs, so Phase 4 re-checks it.

## Phase 1: Solver core, no Jev

**Goal:** Pure functions that encrypt, track a partial key, produce at most 6 candidate words for a cipher word, and lock letters wherever only one word fits.

**Scope:** `demo/cipher.ts` (new), `demo/words.ts` (new), `demo/cipher.test.ts` (new)

**Tasks:**
- Move `encrypt`, `decrypt`, `fill` and the `Mapping` type from `cipher-spike.ts` into `cipher.ts` and export them. The spike imports them from there.
- `words.ts`: built by a one-off script from FrequencyWords `en_50k.txt` (https://github.com/hermitdave/FrequencyWords, content license CC-BY-SA-4.0, OpenSubtitles 2018). Keep the top 20k rows that match `^[a-z]+$`, in frequency order. Drop a short hand-written profanity blocklist. Add contractions by hand, since the source splits them (`don` + `'t`; there is no `i've`). Add every demo-sentence word that's missing (for example, `alphabetize` isn't in the top 50k). No dependencies.
- The header of `words.ts` names the source, the URL, the CC-BY-SA-4.0 license, and the changes made. Share-alike applies to that file only, so the word data stays in its own file, apart from the code.
- Keep the build script as `demo/scripts/build-words.ts`, so the list can be rebuilt from the source URL.
- `candidates(cipherWord, mapping, max = 6)`: the dictionary words that fit the letter pattern (repeats, apostrophes) and the current mapping, and that don't reuse a plain letter already assigned. Most frequent first, capped at `max`.
- `codePass(cipher, mapping)`: lock the letters of any cipher word with exactly one candidate. Repeat until nothing changes. Returns the new mapping plus a log of what locked and why.
- `orderByContext(cipher, mapping)`: rank undecided words, highest first, by the share of solved letters in the word and in the words next to it.

**Acceptance criteria:**
- [x] `cd demo && node --test cipher.test.ts` exits 0
- [x] A test asserts that `candidates` for the cipher of MISSED, with I/A/E/D known, includes MISSED and has length ≤ 6
- [x] A test asserts that no candidate reuses a plain letter already in the mapping
- [x] A test asserts that every word of the demo sentence is in `words.ts`, including `i've` and `alphabetize`
- [x] `rg "CC-BY-SA-4.0" demo/words.ts` and `rg "hermitdave/FrequencyWords" demo/words.ts` both return a match
- [x] A test asserts that `words.ts` has 15k–25k entries, all matching `^[a-z']+$`
- [x] A test asserts that `codePass` on the demo sentence locks at least 6 letters, all of them correct against the plaintext
- [x] `node cipher-spike.ts` (mock) still runs and imports from `cipher.ts`. Check with `rg "from \"./cipher.ts\"" demo/cipher-spike.ts`

## Phase 2: Jev passes and the lock rule

**Goal:** A pass loop that asks Jev about the most context-rich undecided words, averages both option orders, locks at `LOCK_AT`, and stops on a full solve or a stall.

**Scope:** `demo/cipher.ts`, `demo/mock.ts`, `demo/cipher.test.ts`

**Tasks:**
- `jevPass(cipher, mapping)`: take the top 3 undecided words by `orderByContext` that have 2–6 candidates. One `choice` question per word, all in the same call, with every option shown as its full reading (the format the spike used). Make a second call with each question's options reversed. Average the probabilities per option.
- Lock rule: lock a word's new letters when its averaged top option reaches `LOCK_AT = 0.65`. Never lock a letter that conflicts with one already locked. Run `codePass` after each Jev pass, since new letters can leave other words with only one fit.
- Stop: all letters solved, or a pass locks nothing. On a stall, report the closest undecided word and its top two readings.
- `--check` flag: compare every lock against the plaintext and print `WRONG LOCK` if one is wrong.
- Mock: in `mock.ts`, answer cipher questions (name prefix `word_`) by scoring each reading on the share of its fully solved tokens that are in `words.ts`. Deterministic, labelled MOCK as usual.
- Standalone CLI: `node cipher.ts [--trace] [--check] ["PLAIN SENTENCE"]`. It encrypts with the fixed key and solves.

**Acceptance criteria:**
- [x] `cd demo && node --test cipher.test.ts` exits 0
- [x] A test with a stubbed `ask` asserts that the lock rule averages both orders: a word at 0.60 forward and 0.72 reversed (average 0.66) locks, and one at 0.80 and 0.40 (average 0.60) doesn't
- [x] `JEV_PROVIDER=mock node cipher.ts --check` exits 0, prints the solved sentence, and contains no `WRONG LOCK`
- [x] `JEV_PROVIDER=mock node cipher.ts --trace` prints one block per pass, each listing the questions asked and the letters locked
- [x] `rg "LOCK_AT = 0.65" demo/cipher.ts` returns a match
- [x] Manual: `JEV_API_KEY=... node cipher.ts --check --trace` solves the demo sentence with no `WRONG LOCK`. Record the pass count and per-pass call cost in this file

## Phase 3: Terminal visual and the present.ts beat

**Goal:** Beat 5 in `present.ts`. Enter runs one pass and redraws the screen, using the layout proposed for this beat.

**Scope:** `demo/present.ts`, `demo/cipher.ts` (paint function), `README.md`

**Tasks:**
- `paintPass(state)`: the cipher line with the plain line under it. Locked letters in bold green, leaning letters (top option at least 0.3 but not locked) in yellow, unknown letters as `_`.
- Under that, "this pass": each question's cipher word with candidate bars, the same style as the Hat beat, and `→ locks X=Y` next to each lock.
- A key strip from A to Z, shaded by confidence. Below it, letters locked per pass (`4 → 9 → 14`) and the provider/latency/cost line.
- Pass 0 shows code at work ("word shapes: ALPHABETIZE, DEADLINE"). Jev passes follow.
- Endings: `SOLVED` with the pass count, or `STALL` with the top two readings and "A person picks." Reuse the Hat's 12-point margin wording.
- Add `{ key: "5", name: "Cryptogram", ... }` to `BEATS`, with `Say:` cues for pass 0, the first Jev pass, any word that waits, and the ending.
- Add a row to the README's key table and a `node cipher.ts` line to its standalone commands.

**Acceptance criteria:**
- [x] `cd demo && JEV_PROVIDER=mock node present.ts --rehearse` exits 0, and its output contains `CRYPTOGRAM` and either `SOLVED` or `STALL`
- [x] `rg 'name: "Cryptogram"' demo/present.ts` returns a match
- [x] `rg 'Cryptogram' README.md` returns a match in the key table
- [x] `NO_COLOR=1 JEV_PROVIDER=mock node present.ts --rehearse | grep -c $'\x1b'` prints `0`
- [x] Manual: at 100 columns, one pass screen fits with no wrapping

## Phase 4: Rehearsal and backups

**Goal:** The beat is reliable live: the lock threshold is re-checked on more sentences, and a stall ending is prepared.

**Scope:** `demo/cipher-spike.ts`, `demo/cipher.ts`, `demo/present.ts`, this file

**Tasks:**
- Add 2–3 more original sentences (not famous quotes). Run `node cipher.ts --check` on each, live.
- Find a sentence or preset that reliably ends in `STALL`, as the counterpart to Hat preset `2`. Wire it to preset `2` in beat 5.
- If any `WRONG LOCK` appears, raise `LOCK_AT` and re-run everything. Record the final value and why here.

**Acceptance criteria:**
- [x] `JEV_PROVIDER=mock node cipher.ts --check "<each sentence>"` exits 0 for every sentence listed in this file
- [x] Manual: live `node cipher.ts --check` on every sentence reports no `WRONG LOCK`. Log the per-sentence pass count here
- [x] Manual: the preset `2` sentence ends in `STALL` on 3 live runs out of 3
- [x] `rg "LOCK_AT" cipher-beat.plan.md` shows the final value with its reason

## Non-goals

- Solving cryptograms the audience types in live. The word list and timing are tuned for prepared sentences.
- Hill-climbing, or n-gram scoring as a fallback solver.
- A slide in the deck. That can follow once the beat is stable.
- A browser-based view.

## Sentences

1. Preset `1`, solves: `I ALPHABETIZE MY SPICE RACK AND I'VE NEVER MISSED A DEADLINE.`
2. Solves: `PLEASE ALPHABETIZE EVERY FOLDER BEFORE LUNCH.`
3. Stalls. No word has 2 to 6 fits, so Jev is not asked: `THE QUIET INTERN LABELS EVERY DRAWER BEFORE LUNCH.`
4. Preset `2`, stalls. Jev is asked about WEEKEND and stays under the lock line: `OUR OFFICE PLANTS SURVIVED THE LONG WEEKEND AGAIN.`

## Decisions

- **Word list (2026-11-16):** FrequencyWords `en_50k.txt`, under CC-BY-SA-4.0. google-10000-english and Norvig's `count_1w.txt` were ruled out. Both derive from the LDC Google corpus. The google-10000 LICENSE allows only "educational and personal/research use" and advises against commercial use. Norvig's page gives an MIT license for code only and states none for the data.
- **LOCK_AT = 0.65 (confirmed 2026-11-16).** Live `--check` on all four sentences produced no `WRONG LOCK`, so the threshold stays. On the demo sentence, SPICE was 54% then 62% while SPIKE was still possible, and RACK at 99% made SPICE the only remaining fit. That is the same gap the spike measured: no wrong word cleared 0.45, and in-context SPICE reached 0.70.

## Open questions

None blocking.

## Verification report

**Plan / phase:** Cryptogram beat, phases 1-4
**Date:** 2026-11-16
**Scope completed:** `demo/cipher.ts`, `demo/words.ts`, `demo/scripts/build-words.ts`, `demo/cipher.test.ts`, `demo/cipher-spike.ts`, `demo/mock.ts`, `demo/present.ts`, `README.md`

| Criterion | Method | Result | Notes |
|-----|-----|-----|----|
| Unit tests | `cd demo && node --test cipher.test.ts` | Pass (exit 0) | 7 tests |
| MISSED candidates | test in `cipher.test.ts` | Pass | Includes MISSED, length <= 6 |
| No reused plain letter | test in `cipher.test.ts` | Pass | `fill` accepts every candidate |
| Demo words in the list | test in `cipher.test.ts` | Pass | Includes `i've` and `alphabetize` |
| License header | `rg "CC-BY-SA-4.0" demo/words.ts` and `rg "hermitdave/FrequencyWords" demo/words.ts` | Pass | Both match |
| Word list shape | test in `cipher.test.ts` | Pass | 20042 entries, each `^[a-z']+$` |
| Code pass locks | test in `cipher.test.ts` | Pass | 13 correct letters on the demo sentence |
| Spike imports cipher | `rg "from \"./cipher.ts\"" demo/cipher-spike.ts` | Pass | `JEV_PROVIDER=mock node cipher-spike.ts` exit 0 |
| Lock rule averages both orders | test in `cipher.test.ts` | Pass | 0.66 locks, 0.60 waits |
| Mock solve | `JEV_PROVIDER=mock node cipher.ts --check` | Pass (exit 0) | Prints the demo sentence, no `WRONG LOCK` |
| Trace | `JEV_PROVIDER=mock node cipher.ts --trace` | Pass | `PASS 0`, `PASS 1`, `PASS 2` |
| Lock constant | `rg "LOCK_AT = 0.65" demo/cipher.ts` | Pass | |
| Mock check, each sentence | `JEV_PROVIDER=mock node cipher.ts --check "<sentence>"` | Pass (exit 0) | Sentences 1 and 2 solve. 3 and 4 stall. No `WRONG LOCK` |
| Rehearse | `cd demo && JEV_PROVIDER=mock node present.ts --rehearse` | Pass (exit 0) | Output contains `CRYPTOGRAM`, `SOLVED`, and `STALL` |
| Beat is registered | `rg 'name: "Cryptogram"' demo/present.ts` | Pass | |
| README key table | `rg Cryptogram README.md` | Pass | Row `n` or `5` |
| No color when asked | `NO_COLOR=1 JEV_PROVIDER=mock node present.ts --rehearse \| grep -c $'\x1b'` | Pass | Prints `0` |
| Line width | Paint each pass of presets 1 and 2 with `NO_COLOR=1` and measure lines | Pass | No line longer than 100 columns |
| Live demo | `node cipher.ts --check --trace` with `JEV_API_KEY` | Pass | Solved in 3 passes, no `WRONG LOCK` |
| Live other sentences | `node cipher.ts --check` on sentences 2, 3, and 4 | Pass | No `WRONG LOCK` |
| Live stall preset | Sentence 4, three runs | Pass (3/3 stall) | WEEKEND 37%, LOOKOUT 25%, KEEPERS 23%, DEEPEST 15% |

### Live demo cost

| Pass | Calls | Input tokens | Cost |
|-----|-----|-----|-----|
| 0 code | 0 | 0 | $0 |
| 1 Jev | 2 | 1968 | $0.000083 |
| 2 Jev | 2 | 1842 | $0.000077 |

Sentence 2 solved in 2 passes (one Jev call pair, 1888 input tokens, $0.000079). Sentence 4 stalled after one Jev call pair (1094 input tokens, $0.000046) on all three runs.

### Commands run

```bash
cd demo && node --test cipher.test.ts
cd demo && JEV_PROVIDER=mock node cipher.ts --check
cd demo && JEV_PROVIDER=mock node cipher.ts --trace
cd demo && JEV_PROVIDER=mock node cipher.ts --check "PLEASE ALPHABETIZE EVERY FOLDER BEFORE LUNCH."
cd demo && JEV_PROVIDER=mock node cipher.ts --check "THE QUIET INTERN LABELS EVERY DRAWER BEFORE LUNCH."
cd demo && JEV_PROVIDER=mock node cipher.ts --check "OUR OFFICE PLANTS SURVIVED THE LONG WEEKEND AGAIN."
cd demo && JEV_PROVIDER=mock node cipher-spike.ts
cd demo && NO_COLOR=1 JEV_PROVIDER=mock node present.ts --rehearse | grep -c $'\x1b'
cd demo && node cipher.ts --check --trace
```

### Not verified

- None. The 100-column check measured painted lines. It was not a screenshot of a resized terminal.

