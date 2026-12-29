import { classifyHold, holdLine, settledReasons, type Listed, type SettledEntry, type SettledReason } from "../../contracts/inbox.ts";

const SETTLED_KEEP_MS = 30 * 86_400_000;
const SETTLED_MAX = 100;

export function reasonForSettled(entry: Pick<Listed, "kind" | "entry">, gone: boolean): SettledReason {
  if (gone) return "removed";
  if (entry.kind === "decide") return "voted";
  if (entry.kind === "answer" || entry.kind === "mention") return "resolved";
  return "done";
}

export function nextSettledEntries(
  previousWaiting: readonly Listed[],
  currentWaiting: readonly Listed[],
  currentAway: readonly Listed[],
  existing: readonly SettledEntry[],
  now: number,
  goneKeys: ReadonlySet<string> = new Set(),
): SettledEntry[] {
  const active = new Set([...currentWaiting, ...currentAway].map(one => one.entry));
  const heldNow = new Set(currentWaiting.filter(one => Boolean(one.hold)).map(one => one.entry));
  const cutoff = now - SETTLED_KEEP_MS;
  const kept = new Map<string, SettledEntry>();
  for (const row of existing) {
    if (active.has(row.entry) || heldNow.has(row.entry)) continue;
    const at = Date.parse(row.at);
    if (!Number.isFinite(at) || at < cutoff) continue;
    kept.set(row.entry, row);
  }
  const atIso = new Date(now).toISOString();
  for (const before of previousWaiting) {
    if (before.hold) continue;
    if (active.has(before.entry) || heldNow.has(before.entry)) continue;
    kept.set(before.entry, {
      entry: before.entry,
      round: before.round,
      kind: before.kind,
      item: before.item,
      title: before.title,
      where: before.where,
      reason: reasonForSettled(before, goneKeys.has(before.entry)),
      at: atIso,
    });
  }
  return [...kept.values()]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.entry < b.entry ? -1 : 1))
    .slice(0, SETTLED_MAX);
}

export { classifyHold, holdLine, settledReasons };
