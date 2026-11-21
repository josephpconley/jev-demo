// Minimal Jev client. No dependencies; runs on Node 22+ (`node file.ts`).
//
// Request/response shapes follow the published Jev schema:
//   https://developers.cloudflare.com/ai/models/typesafe/jev/schema-input.json
//   https://developers.cloudflare.com/ai/models/typesafe/jev/schema-output.json
//
// Providers (picked from env, in this order):
//   cloudflare  CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN  (Workers AI, documented curl)
//   typesafe    JEV_API_KEY [+ JEV_URL, JEV_MODEL]             (native early-access API)
//   mock        nothing set, or JEV_PROVIDER=mock               (canned answers, offline)

import { mockAnswer } from "./mock.ts";

export type Noul = {
  type: "noul";
  instructions: string;
  criteria?: { true: string; false: string };
};
export type Choice = {
  type: "choice";
  instructions: string;
  criteria: Record<string, string>;
};
export type Score = {
  type: "score";
  instructions: string;
  criteria: string[]; // lowest to highest
};
export type Question = Noul | Choice | Score;
export type Questions = Record<string, Question>;

export type NoulAnswer = { type: "noul"; noul: number };
export type ChoiceAnswer = {
  type: "choice";
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
};
export type ScoreAnswer = {
  type: "score";
  score: number;
  legend: Record<string, string>;
  probabilities: Record<string, number>;
  confidence: number;
};
export type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export type JevResponse = {
  model: string;
  answers: Record<string, Answer>;
  usage: { input_tokens: number; output_tokens: number };
};

export type State = string | Record<string, unknown>;

export type AskResult = {
  response: JevResponse;
  provider: Provider;
  ms: number;
  request: unknown;
};

type Provider = "cloudflare" | "typesafe" | "mock";

export function provider(): Provider {
  const forced = process.env.JEV_PROVIDER as Provider | undefined;
  if (forced) return forced;
  if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN) return "cloudflare";
  if (process.env.JEV_API_KEY) return "typesafe";
  return "mock";
}

export async function ask(
  state: State,
  questions: Questions,
  mockId?: string,
  apiKey?: string,
): Promise<AskResult> {
  const overrideKey = apiKey?.trim();
  const p: Provider = overrideKey ? "typesafe" : provider();
  const started = performance.now();

  if (p === "mock") {
    const request = { state, questions };
    const response = mockAnswer(state, questions, mockId);
    await new Promise((r) => setTimeout(r, 120 + Math.random() * 180));
    return { response, provider: p, ms: performance.now() - started, request };
  }

  let url: string;
  let token: string;
  let request: unknown;

  if (p === "cloudflare") {
    url = `https://api.cloudflare.com/client/v4/accounts/${need("CLOUDFLARE_ACCOUNT_ID")}/ai/run`;
    token = need("CLOUDFLARE_API_TOKEN");
    request = { model: "typesafe/jev", input: { state, questions } };
  } else {
    // TypeSafe's native route is /v1/systemone (per gateway docs). Confirm the host
    // in your early-access onboarding email and override with JEV_URL if different.
    url = process.env.JEV_URL ?? "https://api.typesafe.ai/v1/systemone";
    token = overrideKey || need("JEV_API_KEY");
    request = { model: process.env.JEV_MODEL ?? "jev-latest", state, questions };
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Jev ${p} HTTP ${res.status}: ${body.slice(0, 500)}`);

  // Cloudflare's REST API usually wraps results as {result, success}; unwrap if present.
  const parsed = JSON.parse(body);
  const response: JevResponse = parsed.result?.answers ? parsed.result : parsed;
  if (!response.answers) throw new Error(`Unexpected Jev response: ${body.slice(0, 500)}`);

  return { response, provider: p, ms: performance.now() - started, request };
}

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}
