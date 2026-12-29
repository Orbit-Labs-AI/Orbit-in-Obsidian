import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { madeBy } from "../../shared/held.ts";
import { limits, markOf, marks, updateEntries } from "../../contracts/inbox.ts";
import { Refusal, type Of, type Tx } from "../../kernel/index.ts";

export const mayChangeMark: MayChange<typeof marks> = (change, by) => {
  const person = by.solo ? "" : by.person;
  if (change.is === "create") return recordAccess(change.set.person === person);
  const { before } = change;
  return recordAccess(before.person === person && (by.solo || madeBy(before.$.made, by))
    && (change.is !== "change" || change.field === "readMark" || change.field === "awayMark")
    && (!by.restores || !by.agent || before.$.made.by?.agent?.id === by.agent.id));
};

export type MarkInput = Of<typeof updateEntries.input>;
export type MarkChange = MarkInput["set"];
export type MarkBatch = { readonly entries: MarkInput["entries"]; readonly personal: boolean };


const DAY = 86_400_000;

export function applyMarkUpdates(
  tx: Tx, { entries, personal }: MarkBatch, { set, ifUnmarked }: MarkInput, alone: boolean, now: number,
): void {
  if ("until" in set) {
    const ahead = Date.parse(set.until) - now;
    if (ahead <= 0 || ahead > limits.laterDays * DAY) throw new Refusal("wrong-time", updateEntries.refuses["wrong-time"]);
  }
  const { person, agent } = tx.by;
  for (const { entry, round } of entries) {
    const mark = markOf(person, "read" in set ? agent?.id ?? null : null, entry, alone, personal);
    const patch = "read" in set
      ? { readMark: { round, on: set.read } }
      : "away" in set
        ? { awayMark: { round, away: set.away, until: null } }
        : { awayMark: { round, away: false, until: set.until }, readMark: { round, on: false } };
    const existing = tx.get(marks, mark);
    if (!existing) tx.create(marks, { person: alone ? "" : person, ...patch }, { key: mark, ...(personal && { private: true }) });
    else {
      if (existing.$.private !== personal) throw new Refusal("private", updateEntries.refuses.private);
      if (ifUnmarked) throw new Refusal("changed", updateEntries.refuses.changed);
      tx.change(marks, mark, patch);
    }
  }
}
