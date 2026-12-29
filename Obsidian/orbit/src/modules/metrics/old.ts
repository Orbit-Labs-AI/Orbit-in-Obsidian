import { countKey, days, limits, noteKey, oldCountWriter, type CountKey, type NoteDay } from "../../contracts/metrics.ts";
import type { OldKind, Reading } from "../../contracts/old-records.ts";
import { day, digest, type Day, type Values } from "../../kernel/index.ts";
import { oldChanges, taskHistory } from "../../shared/old-history.ts";
import { plain } from "../../shared/old.ts";

type Daily = { day: Day; person: string; path: string; counts: Record<string, number>; writing?: Values<typeof days> };
const unread = { zh: "旧版的每日统计无法完整读取，原文件已保留。", en: "These earlier daily counts could not be read in full. The original file is kept." };
const calendar = day();
const n = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000 ? value : 0;

function writing(raw: Record<string, unknown>): Values<typeof days> | null {
  const notes: Record<string, NoteDay> = {};
  const rest = { notes: 0, own: 0, ownCut: 0, outside: 0, outsideCut: 0 };
  if (!plain(raw.pages)) return null;
  let size = 0;
  for (const [path, amounts] of Object.entries(raw.pages)) {
    if (!Array.isArray(amounts) || amounts.length !== 5 || amounts.some(amount => n(amount) !== amount)) return null;
    const [own, ownCut, outside, outsideCut, bits] = amounts as [number, number, number, number, number];
    if (++size > limits.notes) {
      rest.notes++; rest.own += own; rest.ownCut += ownCut; rest.outside += outside; rest.outsideCut += outsideCut;
      continue;
    }
    const state = bits & 3;
    notes[noteKey(path)] = {
      ...((own || ownCut || bits & 4) && { own, ownCut }), ...((outside || outsideCut || bits & 8) && { outside, outsideCut }),
      ...(state && { is: state === 3 ? "passing" : state === 2 ? "deleted" : "new" }),
    };
  }
  return {
    from: "old", notes, ...(rest.notes && { rest }), ...(raw.estimated === true && { estimated: true }), attachments: n(raw.files),
    changes: (plain(raw.local) ? n(raw.local.changes) : 0) + (plain(raw.outside) ? n(raw.outside.changes) : 0),
  };
}

export const oldCounts: OldKind<typeof days> = {
  feature: "metrics.incremental", writer: oldCountWriter, accepts: taskHistory,
  async *read(source): AsyncGenerator<Reading<typeof days>> {
    const rows = new Map<CountKey, Daily>(), personal = source.edition === "personal";
    const forDay = (day: Day, person: string, device: string, path: string) => {
      const key = countKey(day, "old", person, device);
      let row = rows.get(key);
      if (!row) { row = { day, person, path, counts: {} }; rows.set(key, row); }
      return row;
    };
    for await (const change of oldChanges(source, digest)) {
      if (!("task" in change) || !change.person || change.event === "initial-index" || change.event.endsWith("-intent")) continue;
      const made = change.event === "created" || change.event === "task-created";
      const done = change.after?.status === "done" && change.before?.status !== "done" && (!!change.before || made);
      const date = calendar.check(change.at.slice(0, 10));
      if (!date.ok || !made && !done) continue;
      const { counts } = forDay(date.value, change.person, change.device, change.path);
      if (made) counts["task.created"] = (counts["task.created"] ?? 0) + 1;
      if (done) counts["task.done"] = (counts["task.done"] ?? 0) + 1;
    }
    const device = source.device, id = device?.activityDevice, me = personal && source.person("me");
    if (personal && me && device && id) {
      const file = `activity/${id}/stats/days.json`, path = "orbit-notify/" + file;
      const problem = (words?: string) => ({ unread: true, private: true, remark: { is: "damaged", says: unread, path, ...(words && { words }) } });
      let raw: unknown;
      try {
        const text = await device.file("orbit-notify", file);
        if (text !== null) raw = JSON.parse(text);
      } catch { yield problem(); }
      if (raw !== undefined) {
        if (!plain(raw) || raw.version !== 2 || !plain(raw.days)) yield problem();
        else for (const [day, value] of Object.entries(raw.days)) {
          await source.pause();
          const date = calendar.check(day), stats = plain(value) && writing(value);
          if (!date.ok || !plain(value) || !stats) { yield problem(JSON.stringify(value)); continue; }
          const row = forDay(date.value, me, id, path);
          row.writing = stats;
          const task = plain(value.tasks) ? value.tasks : {}, review = plain(value.reviews) ? value.reviews : {};
          for (const [name, count] of Object.entries({ "task.created": task.created, "task.done": task.completed, "review.requested": review.requested, "review.approved": review.approved, "review.sent-back": review.changes })) {
            if (n(count)) row.counts[name] = Math.max(n(count), row.counts[name] ?? 0);
          }
        }
      }
    }
    for (const [key, { path, person, day, counts, writing }] of rows) {
      yield { key, private: personal, record: { from: source.edition + ":metrics", place: path, by: { person }, made: { by: { person } }, values: {
        from: "old", notes: {}, day, ...writing, counts,
      } } };
    }
  },
};
