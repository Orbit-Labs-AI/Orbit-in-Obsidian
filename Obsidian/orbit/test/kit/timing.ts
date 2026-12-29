import { ok } from "node:assert/strict";

export function isSharedRunner() {
  return process.env.GITHUB_ACTIONS === "true";
}

export function assertLocalBudget(
  t: { diagnostic(message: string): void },
  measuredMs: number,
  budgetMs: number,
  label: string,
  options: { inclusive?: boolean } = {},
) {
  const operator = options.inclusive ? "<=" : "<";
  if (isSharedRunner()) {
    t.diagnostic(`shared runner: ${label} took ${measuredMs.toFixed(2)} ms (local budget ${operator} ${budgetMs} ms)`);
    return;
  }
  const within = options.inclusive ? measuredMs <= budgetMs : measuredMs < budgetMs;
  ok(within, `expected ${label} ${options.inclusive ? "at most" : "under"} ${budgetMs} ms, got ${measuredMs.toFixed(2)} ms`);
}
