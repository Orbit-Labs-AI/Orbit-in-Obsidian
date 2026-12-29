import { limits, markOf, marks, updateEntries } from "../../contracts/inbox.ts";
import { Refusal, type By, type Eye, type Of, type Rec, type Tx } from "../../kernel/index.ts";

export type MarkInput = Of<typeof updateEntries.input>;
export type MarkChange = MarkInput["set"];
export type MarkBatch = { readonly entries: MarkInput["entries"]; readonly personal: boolean };
type MarkRecord = Rec<typeof marks>;
export type MarkState = { readonly read: boolean; readonly away: boolean; readonly until: string | null };

const DAY = 86_400_000;

const readValue = (record: MarkRecord | undefined, round: string): boolean | undefined =>
  record?.readMark ? (record.readMark.round === round ? record.readMark.on : undefined)
    : record && record.round === round && record.read !== null ? record.read : undefined;

const awayValue = (record: MarkRecord | undefined, round: string): { readonly away: boolean; readonly until: string | null } | undefined =>
  record?.awayMark ? (record.awayMark.round === round ? { away: record.awayMark.away, until: record.awayMark.until } : undefined)
    : record && record.round === round && (record.away !== null || record.until !== null) ? { away: Boolean(record.away), until: record.until ?? null } : undefined;

export function readMarkState(
  look: Pick<Eye, "get">,
  entry: string,
  round: string,
  by: By,
  alone: boolean,
  personal = false,
): MarkState {
  const get = (agent: string | null, asAlone: boolean) => {
    const found = look.get(marks, markOf(by.person, agent, entry, asAlone, personal));
    return found && (!personal || found.$.private) ? found : undefined;
  };
  const personNow = get(null, alone);
  const personOld = alone && !personal && by.person ? get(null, false) : undefined;
  const state = awayValue(personNow, round) ?? awayValue(personOld, round) ?? { away: false, until: null };
  const ownNow = by.agent ? get(by.agent.id, alone) : personNow;
  const ownOld = by.agent ? (alone && !personal && by.person ? get(by.agent.id, false) : undefined) : personOld;
  const read = readValue(ownNow, round) ?? readValue(ownOld, round) ?? false;
  return { read, away: state.away, until: state.until };
}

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
