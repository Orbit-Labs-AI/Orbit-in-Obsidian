import { limits, noteDays, taskChanges, taskChangeWriter } from "../../contracts/activity.ts";
import type { OldDevice, OldKind, Reading } from "../../contracts/old-records.ts";
import { tasks } from "../../contracts/task.ts";
import { oldDevice, type Taken } from "../../contracts/transfer.ts";
import { day, digest, type Context, type Eye, type Rec, type Tx } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { oldChanges, taskHistory, type OldChange } from "../../shared/old-history.ts";
import { oldLines, plain, UUID } from "../../shared/old.ts";
import { noteSlots } from "./notes.ts";
import { isNote, type Things } from "./things.ts";

function eventOf({ event, before, after }: OldChange): Rec<typeof taskChanges>["event"] {
  if (event === "created" || event === "task-created") return "task.created";
  if (event === "deleted" || event === "task-deleted") return "task.deleted";
  if (event === "restored") return "task.restored";
  if (event === "completed" || after?.status === "done" && before?.status !== "done") return "task.finished";
  if (after?.status === "in-review" && before?.status !== "in-review") return "task.submitted";
  if (event === "moved") return "task.moved";
  return "task.updated";
}

export const oldTasks: OldKind<typeof taskChanges> = {
  feature: "activity.partial-history", writer: taskChangeWriter, accepts: taskHistory,
  async *read(source): AsyncGenerator<Reading<typeof taskChanges>> {
    for await (const change of oldChanges(source, digest)) {
      const mine = source.edition === "personal" || !!change.path && source.private(change.path);
      if (!("task" in change)) {
        yield { remark: change, unread: true, private: mine };
        continue;
      }
      if (change.event === "initial-index" || change.event.endsWith("-intent") || change.event === "source-observation" && !change.person) continue;
      const key = tasks.key.key.check("task:" + change.task);
      if (!key.ok) {
        yield { unread: true, private: mine, remark: { path: change.path, is: "damaged", says: { zh: "无法识别这次修改的任务。", en: "The task for this change could not be identified." } } };
        continue;
      }
      const author = { at: change.at, ...change.person && { by: { person: change.person } } };
      yield { key: "task-change:" + digest(source.edition + "/" + change.id), private: mine, record: {
        from: source.edition + ":activity", place: change.path, ...author, made: author,
        values: { task: key.value, event: eventOf(change) },
      } };
    }
  },
};

type Note = Rec<typeof noteDays>["notes"][string];
type Entry = { date: NonNullable<Rec<typeof noteDays>["date"]>; key: string; note: Note };
const unread = { what: "orbit-notify/activity/log.jsonl", why: { zh: "有些笔记动态无法读取，原文件已保留。", en: "Some note activity could not be read. The original log was kept." } };
const full = { what: unread.what, why: { zh: "本机的动态记录已满，未导入的内容仍在原日志中。", en: "This device’s activity log is full. Remaining entries are still in the original log." } };
const dateOf = day();

async function readNotes(context: Context, things: Things, device: OldDevice, signal: AbortSignal) {
  const entries: Entry[] = [], left: Taken["left"][number][] = [];
  const result = { entries, left }, id = device.activityDevice;
  if (device.edition === "team" || !id) return result;
  if (!UUID.test(id)) return { entries, left: [unread] };
  let text: string | null;
  try { text = await device.file("orbit-notify", `activity/${id}/log.jsonl`); }
  catch { signal.throwIfAborted(); return { entries, left: [unread] }; }
  signal.throwIfAborted();
  if (device.activityDevice !== id) return { entries, left: [unread] };
  if (text === null) return result;
  const seen = new Map<string, string>();
  const bad = () => { if (!left.includes(unread)) left.push(unread); };
  const newest = () => {
    entries.sort((a, b) => b.note.last.localeCompare(a.note.last));
    if (entries.length > limits.entries) {
      entries.length = limits.entries;
      if (!left.includes(full)) left.push(full);
    }
  };
  for (const { value, words, line } of oldLines(text)) {
    if (line % 128 === 0) await context.work.breathe();
    if (!plain(value) || typeof value.id !== "string" || !value.id || typeof value.at !== "number" ||
        !Number.isSafeInteger(value.at) || value.at <= 0 || value.at > 253402300799999 || !Array.isArray(value.changes) || !value.changes.length) { bad(); continue; }
    if (seen.has(value.id)) { if (seen.get(value.id) !== words) bad(); continue; }
    seen.set(value.id, words);
    const at = new Date(value.at).toISOString(), date = dateOf.check(localDay(at));
    const source = value.source ?? (value.by === "me" ? "local" : value.by === "outside" ? "outside" : null);
    if (!date.ok || source !== "local" && source !== "outside") { bad(); continue; }
    for (const [index, one] of value.changes.entries()) {
      if (index && index % 128 === 0) await context.work.breathe();
      if (!Array.isArray(one) || typeof one[1] !== "string" || !one[1]) { bad(); continue; }
      const [code, path, was] = one;
      if (code === "T" || code === "V") continue;
      const is = code === "A" ? isNote(path) ? "created" : "attached" : code === "M" ? "changed" : code === "R" ? "moved" : code === "D" ? "deleted" : null;
      if (!is || path.length > limits.path || !things.tellsOf(path) || code === "R" && (typeof was !== "string" || !was || was.length > limits.path || !things.tellsOf(was))) { bad(); continue; }
      if (entries.length === limits.entries * 2) newest();
      const key = (source === "local" ? "here" : "outside") + "//" + digest(JSON.stringify([id, value.id, index])) + " " + path;
      entries.push({ date: date.value, key, note: { is, last: at, arrived: at, ...code === "R" && { was } } });
    }
  }
  newest();
  return result;
}

export function takeNotes(context: Context, things: Things) {
  return {
    async look(_: object, eye: Eye) {
      return readNotes(context, things, context.use(oldDevice, eye), eye.signal);
    },
    do(tx: Tx, _: object, { entries, left }: Awaited<ReturnType<typeof readNotes>>): Taken {
      const slots = noteSlots(tx), days = slots.byDate;
      let count = 0, taken = 0, occupied = days.size;
      for (const row of days.values()) count += Object.keys(row.notes).length;
      for (const [date, group] of Map.groupBy(entries, entry => entry.date)) {
        const row = days.get(date);
        const notes: Record<string, Note> = {};
        let size = Object.keys(row?.notes ?? {}).length;
        for (const entry of group) {
          if (row?.notes[entry.key] || notes[entry.key]) continue;
          if (!row && occupied >= limits.days || count >= limits.entries || size >= limits.notes) {
            if (!left.includes(full)) left.push(full);
            break;
          }
          notes[entry.key] = entry.note;
          count++; size++; taken++;
        }
        if (!Object.keys(notes).length) continue;
        if (row) tx.change(noteDays, row.day, { notes });
        else {
          slots.add(date, notes);
          occupied++;
        }
      }
      return { taken, left };
    },
  };
}
