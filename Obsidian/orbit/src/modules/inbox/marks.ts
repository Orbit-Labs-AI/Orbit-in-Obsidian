import { marks, updateEntries } from "../../contracts/inbox.ts";
import { digest, Refusal, type By, type Eye, type Key, type Of, type Rec, type Tx } from "../../kernel/index.ts";

export type MarkChange = Of<typeof updateEntries.input>["set"];
type MarkKey = Key<"mark">;
type MarkRecord = Rec<typeof marks>;
export type MarkState = { readonly read: boolean; readonly away: boolean; readonly until: string | null };

const DAY = 86_400_000;

const markOf = (person: string, agent: string | null, entry: string, alone = false, personal = false): MarkKey =>
  `mark:${digest(JSON.stringify(personal ? [alone ? "" : person, agent, entry, "private"] : [alone ? "" : person, agent, entry]))}`;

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
