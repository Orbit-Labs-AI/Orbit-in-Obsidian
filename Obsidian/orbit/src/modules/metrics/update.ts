import { countKey, days, limits, type DayCount, type NoteDay, type updateDays } from "../../contracts/metrics.ts";
import { digest, type Of, type Tx } from "../../kernel/index.ts";

export const fields = ["own", "ownCut", "agent", "agentCut", "outside", "outsideCut", "bulk", "bulkCut"] as const;
export const sizeOf = (note: NoteDay) => fields.reduce((sum, key) => sum + (note[key] ?? 0), 0);

export function addWords(to: Partial<Record<typeof fields[number], number>>, note: NoteDay) {
  for (const key of fields) if (note[key] !== undefined) to[key] = (to[key] ?? 0) + note[key]!;
}

export function keepLargest(notes: Record<string, NoteDay>, rest: DayCount["rest"] | undefined) {
  const all = Object.keys(notes);
  if (all.length <= limits.notes) return rest;
  all.sort((a, b) => sizeOf(notes[b]!) - sizeOf(notes[a]!) || (a < b ? -1 : a > b ? 1 : 0));
  const smaller = { notes: 0, ...rest };
  for (const key of all.slice(limits.notes)) {
    smaller.notes++;
    addWords(smaller, notes[key]!);
    delete notes[key];
  }
  return smaller;
}

export function emptyCount(row: Of<typeof updateDays.input>["days"][number]) {
  return row.from === "counted" && !Object.keys(row.notes).length && !row.changes && !row.attachments && !row.commits
    && !row.rest && !row.arrived && !Object.keys(row.mentions ?? {}).length;
}

export function writeDays(tx: Tx, input: Of<typeof updateDays.input>, device: string) {
  for (const next of input.days) {
    const key = countKey(next.day, next.from, tx.by.person, device, input.private);
    const row = tx.get(days, key);
    if (!row && emptyCount(next)) continue;
    const notes = { ...!input.complete && row?.notes, ...next.notes };
    const rest = keepLargest(notes, next.rest ?? (input.complete ? undefined : row?.rest));
    const batch = rest ? digest(JSON.stringify(next)) : undefined;
    if (batch && batch === row?.batch) continue;
    const data = { ...next, notes, ...rest && { rest, batch } };
    if (!row) {
      tx.create(days, data, { key, ...input.private && { private: true } });
      continue;
    }
    const patch: Record<string, NoteDay | null> = { ...notes };
    for (const id of Object.keys(row.notes)) if (!Object.hasOwn(notes, id)) patch[id] = null;
    const removed: Record<string, null> = {};
    if (input.complete) for (const field of ["since", "rest", "arrived", "changes", "attachments", "commits", "mentions"] as const) {
      if (row[field] !== undefined && data[field] === undefined) removed[field] = null;
    }
    tx.change(days, key, { ...data, ...removed, notes: patch, ...!batch && row.batch && { batch: null } });
  }
}
