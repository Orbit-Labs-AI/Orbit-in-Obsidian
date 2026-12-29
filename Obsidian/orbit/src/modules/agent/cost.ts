import type { CostRecord, SwarmPartRow } from "../../contracts/crew.ts";

const count = (n: number) => Math.min(n, Number.MAX_SAFE_INTEGER);

export function addCost(was: CostRecord | null, cost: CostRecord): CostRecord {
  if (!was) return cost;
  const same = was.currency === cost.currency && was.amount !== null && cost.amount !== null;
  const amount = same ? was.amount! + cost.amount! : null;
  const known = amount !== null && amount <= 1_000_000 && cost.source !== "unknown" && was.source !== "unknown";
  return {
    amount: known ? amount : null, currency: known ? cost.currency : null,
    inputTokens: count(was.inputTokens + cost.inputTokens), outputTokens: count(was.outputTokens + cost.outputTokens),
    cacheReadTokens: count(was.cacheReadTokens + cost.cacheReadTokens),
    source: !known ? "unknown" : was.source === "estimated" || cost.source === "estimated" ? "estimated" : "reported",
    scope: "subtree", cumulative: true,
  };
}

export function totalCost(rows: readonly SwarmPartRow[]): CostRecord | null {
  const covered = new Set(rows.filter(r => r.cost?.scope === "subtree").map(r => r.request));
  const sessions = new Set<string>();
  let total: CostRecord | null = null;
  for (const row of rows.toReversed()) {
    const cost = row.cost;
    if (!cost || covered.has(row.parent)) continue;
    if (cost.scope === "session" && cost.cumulative) {
      const id = JSON.stringify([row.session, row.agent]);
      if (sessions.has(id)) continue;
      sessions.add(id);
    }
    total = addCost(total, cost);
  }
  return total;
}
