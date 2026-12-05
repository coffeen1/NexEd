/**
 * Token and cost accounting. Every model call reports its usage, which is
 * summed per course in the memory folder (usage.json). This is the number
 * that decides margins for a hosted plan, so it is tracked from day one.
 */

export type Usage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type UsagePurpose = "placement" | "curriculum" | "tutor" | "review" | "profile" | "check" | "revision" | "lesson-plan" | "lesson" | "orientation";

export type UsageTotals = {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Estimated USD at list prices. Calls on models without a known price are counted in tokens only. */
  costUsd: number;
};

export type UsageLedger = {
  totals: UsageTotals;
  byPurpose: Partial<Record<UsagePurpose, UsageTotals>>;
  updatedAt: string;
};

/** USD per million tokens (list prices). Cache writes use the 5-minute rate, 1.25x input. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

export function priceFor(model: string) {
  // Served model ids can carry a suffix; match the longest known prefix.
  const key = Object.keys(PRICES)
    .filter((k) => model === k || model.startsWith(`${k}-`) || model.startsWith(`${k}@`))
    .sort((a, b) => b.length - a.length)[0];
  return key ? PRICES[key] : null;
}

export function costOf(u: Usage): number {
  const p = priceFor(u.model);
  if (!p) return 0;
  return (u.inputTokens * p.input + u.cacheWriteTokens * p.input * 1.25 + u.cacheReadTokens * p.cacheRead + u.outputTokens * p.output) / 1_000_000;
}

const empty = (): UsageTotals => ({ calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 });

function add(t: UsageTotals, u: Usage): UsageTotals {
  return {
    calls: t.calls + 1,
    inputTokens: t.inputTokens + u.inputTokens,
    outputTokens: t.outputTokens + u.outputTokens,
    cacheReadTokens: t.cacheReadTokens + u.cacheReadTokens,
    cacheWriteTokens: t.cacheWriteTokens + u.cacheWriteTokens,
    costUsd: t.costUsd + costOf(u),
  };
}

export function emptyLedger(): UsageLedger {
  return { totals: empty(), byPurpose: {}, updatedAt: new Date(0).toISOString() };
}

export function recordUsage(ledger: UsageLedger, purpose: UsagePurpose, u: Usage, now = new Date()): UsageLedger {
  return {
    totals: add(ledger.totals, u),
    byPurpose: { ...ledger.byPurpose, [purpose]: add(ledger.byPurpose[purpose] ?? empty(), u) },
    updatedAt: now.toISOString(),
  };
}
