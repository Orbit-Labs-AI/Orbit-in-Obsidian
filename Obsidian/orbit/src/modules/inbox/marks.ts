import { markOf, marks, updateEntries } from "../../contracts/inbox.ts";
import { Refusal, type Of, type Tx } from "../../kernel/index.ts";

export type MarkChange = Of<typeof updateEntries.input>["set"];
const DAY = 86_400_000;

export function applyMarkUpdates(
  tx: Tx,
  which: readonly { readonly entry: string; readonly round: string }[],
  set: MarkChange,
  options: { readonly alone: boolean; readonly personal: boolean; readonly now: number; readonly maxLaterDays: number },
): void {
  if ("until" in set) {
    const ahead = Date.parse(set.until) - options.now;
    if (ahead <= 0 || ahead > options.maxLaterDays * DAY) throw new Refusal("wrong-time", updateEntries.refuses["wrong-time"]);
  }
  const { person, agent } = tx.by, { alone, personal } = options;
  for (const { entry, round } of which) {
    const mark = markOf(person, "read" in set ? agent?.id ?? null : null, entry, alone, personal);
    const patch = "read" in set
      ? { readMark: { round, on: set.read } }
      : "away" in set
        ? { awayMark: { round, away: set.away, until: null } }
        : { awayMark: { round, away: false, until: set.until }, readMark: { round, on: false } };
    if (!tx.get(marks, mark)) tx.create(marks, { person: alone ? "" : person, ...patch }, { key: mark, ...(personal && { private: true }) });
    else tx.change(marks, mark, patch);
  }
}
