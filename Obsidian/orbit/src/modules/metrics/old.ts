import { countKey, days, limits, noteKey, oldCountWriter, type CountKey, type NoteDay } from "../../contracts/metrics.ts";
import type { OldKind, Reading } from "../../contracts/old-records.ts";
import { day, digest, type Day, type Values } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { oldChanges, taskHistory } from "../../shared/old-history.ts";
import { plain } from "../../shared/old.ts";

type Daily = { day: Day; person: string | null; latest?: string; path: string; counts: Record<string, number>; writing?: Values<typeof days> };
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
    const totals = new Map<Day, Record<string, number>>(), finished = new Set<string>();
    const forDay = (day: Day, person: string | null, device: string, path: string, writing = false) => {
      const key = countKey(day, "old", person ?? "", device, writing);
      let row = rows.get(key);
      if (!row) { row = { day, person, path, counts: {} }; rows.set(key, row); }
      return row;
    };
    for await (const change of oldChanges(source, digest)) {
      if (!("task" in change)) {
        yield { remark: change, unread: true, private: personal || !!change.path && source.private(change.path) };
        continue;
      }
      if (change.event === "initial-index" || change.event.endsWith("-intent") || change.event === "source-observation" && !change.person) continue;
      const made = change.event === "created" || change.event === "task-created";
      const date = calendar.check(personal ? localDay(change.at) : change.at.slice(0, 10));
      if (!date.ok) continue;
      const key = date.value + "/" + change.task;
      const done = change.after?.status === "done" && change.before?.status !== "done" && !finished.has(key);
      if (!made && !done) continue;
      if (done) finished.add(key);
      const row = forDay(date.value, change.person, change.device, change.path);
      if (!row.latest || row.latest < change.at) row.latest = change.at;
      const daily = totals.get(date.value) ?? {};
      totals.set(date.value, daily);
      for (const name of [...made ? ["task.created"] : [], ...done ? ["task.done"] : []]) {
        row.counts[name] = (row.counts[name] ?? 0) + 1;
        daily[name] = (daily[name] ?? 0) + 1;
      }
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
          const row = forDay(date.value, me, id, path, true);
          row.writing = stats;
          const task = plain(value.tasks) ? value.tasks : {}, review = plain(value.reviews) ? value.reviews : {};
          for (const [name, count] of Object.entries({ "task.created": task.created, "task.done": task.completed, "review.requested": review.requested, "review.approved": review.approved, "review.sent-back": review.changes })) {
            const extra = n(count) - (totals.get(date.value)?.[name] ?? 0);
            if (extra > 0) row.counts[name] = (row.counts[name] ?? 0) + extra;
          }
        }
      }
    }
    for (const [key, { path, person, day, counts, writing, latest }] of rows) {
      const author = person ? { by: { person } } : {};
      yield { key, private: personal, record: { from: writing ? "personal:days" : source.edition + ":metrics", place: path, ...author, made: author,
        ...(!personal && latest && { at: latest, rev: Object.values(counts).reduce((sum, n) => sum + n, 0) }), values: {
        from: "old", notes: {}, day, ...writing, counts,
      } } };
    }
  },
};
