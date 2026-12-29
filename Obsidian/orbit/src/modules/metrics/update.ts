import { countKey, days, limits, shareWriting, type DayCount, type NoteDay, type updateDays } from "../../contracts/metrics.ts";
import { digest, personSettings, settings, type Day, type Of, type Tx } from "../../kernel/index.ts";
import { addDays } from "../../shared/day.ts";
import { authorOf } from "../../shared/author.ts";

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

type DayInput = Of<typeof updateDays.input>["days"][number];

function writeRow(tx: Tx, key: ReturnType<typeof countKey>, priv: boolean, next: DayInput, baseNotes: Record<string, NoteDay>, complete: boolean, since?: DayInput["since"], omitExtras = false) {
  const cleanNext: DayInput = { ...next };
  if (omitExtras) for (const field of ["rest", "changes", "attachments", "commits", "mentions", "arrived"] as const) delete cleanNext[field];
  const existing = tx.get(days, key);
  const notes = { ...baseNotes, ...cleanNext.notes };
  const rest = keepLargest(notes, cleanNext.rest ?? (complete ? undefined : existing?.rest));
  const batch = rest ? digest(JSON.stringify({ ...cleanNext, since })) : undefined;
  if (batch && batch === existing?.batch) return;
  const data = { ...cleanNext, ...(since !== undefined && { since }), notes, ...rest && { rest, batch } };
  if (!existing) {
    tx.create(days, data, { key, ...priv && { private: true } });
    return;
  }
  const patch: Record<string, NoteDay | null> = { ...notes };
  for (const id of Object.keys(existing.notes)) if (!Object.hasOwn(notes, id)) patch[id] = null;
  const removed: Record<string, null> = {};
  if (complete || since !== undefined) for (const field of ["since", "rest", "arrived", "changes", "attachments", "commits", "mentions"] as const) {
    if (existing[field] !== undefined && data[field] === undefined) removed[field] = null;
  }
  tx.change(days, key, { ...data, ...removed, notes: patch, ...!batch && existing.batch && { batch: null } });
}

export function writeDays(tx: Tx, input: Of<typeof updateDays.input>, device: string) {
  let cutoff = -Infinity;
  for (const row of tx.all(settings, "shared")) {
    if (!row.id.startsWith("metrics@") || personSettings("metrics", false, tx.by.person) !== row.id || authorOf(row.$.made)?.person !== tx.by.person) continue;
    const stamp = tx.wrote(settings, row.id, "values", shareWriting.id);
    if (!stamp) continue;
    const blocked = row.values[shareWriting.id] === false || row.$.open.some(one => "field" in one && one.field === "values/" + shareWriting.id);
    const time = Date.parse(stamp.at ?? "");
    cutoff = blocked || !Number.isFinite(time) ? Infinity : time;
  }
  const finiteCut = Number.isFinite(cutoff) ? cutoff : null;
  const bounds = finiteCut !== null
    ? { cutDay: new Date(finiteCut).toISOString().slice(0, 10), winEnd: addDays(new Date(finiteCut).toISOString().slice(0, 10) as Day, 1) }
    : null;
  const nowIso = new Date(tx.now).toISOString();

  for (const next of input.days) {
    const priv = Boolean(input.private), key = countKey(next.day, next.from, tx.by.person, device, priv), row = tx.get(days, key);
    if (!row && emptyCount(next)) continue;
    if (!priv && finiteCut !== null && bounds && next.day <= bounds.winEnd) {
      const sinceMs = next.since !== undefined ? Date.parse(next.since) : NaN;
      if (Number.isFinite(sinceMs) && sinceMs >= finiteCut) {
        writeRow(tx, key, false, next, {}, true, next.since, true);
        continue;
      }
      if (next.from === "counted") {
        if (input.complete || next.day < bounds.cutDay) {
          if (!row || (row.since && Date.parse(row.since) >= finiteCut)) continue;
          writeRow(tx, key, false, { ...next, notes: {} }, {}, true, undefined, true);
          continue;
        }
        writeRow(tx, key, false, next, {}, true, nowIso, true);
        continue;
      }
    }
    writeRow(tx, key, priv, next, !input.complete ? row?.notes ?? {} : {}, Boolean(input.complete), next.since);
  }
}
