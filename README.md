# Intro to Jev

> **Blog post:** [Decisions Decisions! Why Choose Jev](https://jpc2.org/2026/12/04/meet-jev.html) — Introduces TypeSafe's Jev ("System One") model, which returns calibrated decisions and probabilities instead of generated text for order-of-magnitude latency and cost gains.  
> Highlights creative uses like solving single-substitution cryptograms in seconds, with links to the [live demo](https://intro-to-jev-demo.onrender.com/) and full slide deck.

A 24-slide talk. It opens on what a decision model is and how that differs from an LLM, then two live demos: a Sorting Hat (fun, shows probabilities and "hatstall" escalation) and the Accident Guys written-response grader (the Phase 2 rubric from `accidentguys/tag-candidate-assessment/docs/grading-spec.md`). The room scores a sample reply on the slide just before that grader, not at the start. Near the end, one slide explains the cryptogram (code proposes words, Jev locks a letter only when it is sure) and one maps where the decision-model category went after the October roster.

```
deck/   build.js → intro-to-jev.pptx (speaker notes include the demo commands)
demo/   web.ts + web.html (local web UI), present.ts (terminal menu), jev.ts (client), mock.ts (offline), hat.ts, grader.ts, cipher.ts, samples/*.txt
```

## Run the demos

Needs Node 22.18+ (runs `.ts` directly, no install).

### Web UI (recommended for stage & public hosting)

```bash
cd demo
node web.ts
```

Open `http://127.0.0.1:3456`. You can supply your `JEV_API_KEY` in any of three ways (or click **Use Mock** to run offline):
- **Secure input form:** paste your key into the masked **API Key** bar at the top (kept only in `sessionStorage` for the current browser tab, sent via the `X-Jev-Api-Key` header, never saved on the server).
- **URL query parameter:** open `https://<your-host>/?jev_api_key=YOUR_KEY` (also accepts `?JEV_API_KEY=`, `?apiKey=`, `?api_key=`, `?key=`, or `#jev_api_key=`). The app captures the key into `sessionStorage` and immediately strips it from the browser address bar.
- **Environment variable:** export `JEV_API_KEY=...` before starting the server.

Covers all three demo apps (Sorting Hat, Grader, Cryptogram) in a single page matching the deck theme:
- Keys `1`–`3` switch tabs, `p` toggles Jev code & prompts, `c` toggles speaker cues, `j` opens the last Jev call's JSON, and `Enter` / `Space` steps the Cryptogram pass by pass.
- Set `PORT=4000` to change the port, `HOST=127.0.0.1` to bind localhost only, or `JEV_PROVIDER=mock` to run offline.

### Host publicly for free (Render)

This repo includes a [`render.yaml`](render.yaml) Blueprint configured for Render's **free tier** (no credit card required, runs `node web.ts` on Node 22.18+ with zero dependencies):

1. Push this repo to GitHub (public or private).
2. In [Render](https://render.com), click **New → Blueprint**, connect the repo, and apply `render.yaml`.
3. Do **not** set `JEV_API_KEY` on the Render service if you want each visitor to bring their own key (via the masked input form or `?jev_api_key=...`) and fall back to **MOCK** mode by default.

*Note:* Render's free web service spins down after 15 minutes of inactivity (~30–60s cold start on the first visit), so open the URL a minute before going on stage.

### Terminal presenter

For the terminal version, one command covers every beat. `n` runs the next one. The result stays up until you press Enter, and a dim "Say:" line is the cue for that screen.

```bash
cd demo
export JEV_API_KEY=your_key_here   # omit to run in MOCK mode
node present.ts
```

| Key | What the room sees |
|---|---|
| `n` or `1` | Sorting Hat. Type a sentence, or `1` (spice rack, a clean winner) or `2` (the prepared hatstall). Blank line returns to the menu. |
| `n` or `2` | The reply the room just scored (`samples/mixed.txt`). `t` shows the full text. |
| `n` or `3` | Strong, then weak, then the three scores together. |
| `n` or `4` | The injection with no guardrail, then the same reply with it. |
| `n` or `5` | Cryptogram. `1` is the engineer sentence, `2` is the prepared stall. Enter runs one pass. |
| `j` | JSON of the last call, for the engineers in the room. |
| `q` | Quit. |

The menu names the provider. If it says MOCK, the numbers are canned. `node present.ts --rehearse` prints every beat with no keypresses.

The same demos still run on their own:

```bash
node hat.ts                                   # interactive: one sentence per volunteer
node hat.ts "I alphabetize my spice rack and I've never missed a deadline."
node hat.ts --request --raw "..."             # also print the JSON in and out

node grader.ts samples/mixed.txt              # the reply the room scores just before the grader demo
node grader.ts samples/strong.txt samples/mixed.txt samples/weak.txt
node grader.ts --no-guard samples/injection.txt   # injection without the guardrail
node grader.ts samples/injection.txt              # ...and with it

node cipher.ts                                    # cryptogram, demo sentence
node cipher.ts --trace --check                    # per-pass log; exit 1 on a bad lock
```

Every run ends with a footer naming the provider, model, latency, input tokens and cost.

### Providers

Picked from env vars, first match wins:

| Provider | Env vars | Notes |
|---|---|---|
| Cloudflare Workers AI | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Documented endpoint; model `typesafe/jev` |
| TypeSafe native | `JEV_API_KEY`, optional `JEV_URL`, `JEV_MODEL` | Default URL `https://api.typesafe.ai/v1/systemone` is unconfirmed; check your early-access onboarding |
| Mock | none, or `JEV_PROVIDER=mock` | Canned, deterministic answers; footer says MOCK |

Force one with `JEV_PROVIDER=cloudflare|typesafe|mock`.

### Before the talk

1. Run every command above against the real provider. Mock numbers are illustrative only.
2. The prepared hatstall, checked on live Jev, is preset `2` in `present.ts`: "I will stay with the dull parts until I understand them, and I do not care who gets the credit." It lands Hufflepuff and Ravenclaw within about 4 points, and which one leads can swap. The older "numbers on top" line sorts Slytherin at about 97.
3. Tune `REVIEW_BELOW` in `grader.ts` (currently 0.35) and `HATSTALL_MARGIN` in `hat.ts` (0.12) from what you see.
4. Keep `JEV_PROVIDER=mock` ready as the fallback if Wi-Fi fails.

Samples are made-up replies. Don't put real candidate responses in this folder.

## Rebuild the deck

```bash
cd deck
npm install
NODE_PATH=$PWD/node_modules node build.js
```
