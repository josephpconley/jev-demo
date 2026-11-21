// Terminal output helpers: probability bars, colors, and the latency/cost footer.

import type { AskResult } from "./jev.ts";

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);

export const c = {
  bold: wrap("1"),
  dim: wrap("2"),
  red: wrap("31"),
  green: wrap("32"),
  yellow: wrap("33"),
  cyan: wrap("36"),
  magenta: wrap("35"),
};

const PRICE_PER_INPUT_TOKEN = 0.042 / 1_000_000; // USD; output tokens are free

export function bar(p: number, width = 30): string {
  const n = Math.round(p * width);
  return "█".repeat(n) + c.dim("░".repeat(width - n));
}

export function pct(p: number): string {
  return `${(p * 100).toFixed(0).padStart(3)}%`;
}

export function footer(r: AskResult): string {
  const tokens = r.response.usage.input_tokens;
  const cost = tokens * PRICE_PER_INPUT_TOKEN;
  const tag = r.provider === "mock" ? c.yellow("MOCK (illustrative, not Jev output)") : c.green(r.provider);
  return c.dim(
    `${tag}${c.dim(` · model ${r.response.model} · ${r.ms.toFixed(0)} ms · ${tokens} input tokens · $${cost.toFixed(8)}`)}`,
  );
}

export function showRaw(r: AskResult, flags: Set<string>): void {
  if (flags.has("--request")) {
    console.log(c.dim("\n── request ─────────────────────────────"));
    console.log(JSON.stringify(r.request, null, 2));
  }
  if (flags.has("--raw")) {
    console.log(c.dim("\n── response ────────────────────────────"));
    console.log(JSON.stringify(r.response, null, 2));
  }
}
