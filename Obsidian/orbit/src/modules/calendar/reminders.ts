import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { madeBy } from "../../shared/held.ts";
import { announced, readReminders, sorts, tells, type ReaderKey, type Reminding } from "../../contracts/calendar.ts";
import { digest, Refusal, type Day, type Eye, type Key, type Tx } from "../../kernel/index.ts";
import { addDays } from "../../shared/day.ts";
import { SOON, stageOf } from "../../shared/due.ts";
import { fill, type Words } from "../../ui/index.ts";
import type { Dates } from "./dates.ts";

const reader = (person: string): ReaderKey => `reader:${digest(person)}`;
const kind = (one: Reminding) => one.sort === "again" ? "again" : one.stage;

export const mayChangeReminders: MayChange<typeof readReminders> = (change, by) => {
  const row = change.is === "create" ? change.set : change.before;
  return recordAccess(row.person === by.person && change.key === reader(by.person)
    && (change.is === "create" || madeBy(change.before.$.made, by))
    && (change.is !== "change" || change.field === "read"));
};

export function totals(rows: readonly Reminding[]) {
  const counts = { overdue: 0, today: 0, soon: 0, again: 0 };
  for (const one of rows) counts[kind(one)]++;
  return counts;
}

export function message(rows: readonly Reminding[]): Words {
  const first = rows[0]!;
  if (rows.length === 1) {
    const { zh, en } = tells.one[kind(first)];
    return fill([zh, en], { title: first.title, day: first.day! });
  }
  const counts = totals(rows);
  const parts = (Object.keys(counts) as (keyof typeof counts)[]).filter(key => counts[key]).map(key => {
    const { zh, en } = tells.many[key];
    return fill([zh, en], { n: counts[key] });
  });
  return [parts.map(part => part[0]).join(" · "), parts.map(part => part[1]).join(" · ")];
}

export const speaker = (person: string): Key<"speaker"> => `speaker:${digest(person)}`;

export function announceOnce(tx: Tx, day: Day) {
  const key = speaker(tx.by.person), last = tx.get(announced, key);
  if (last?.day === day) return { first: false };
  if (last) tx.change(announced, key, { day });
  else tx.create(announced, { day }, { key });
  return { first: true };
}

export async function reminders(dates: Dates, look: Eye, day = dates.today) {
  const seen = look.get(readReminders, reader(look.by.person))?.read;
  const { entries, missing } = await dates.read(look, { from: day, to: addDays(day, SOON) as Day, mine: true }, day);
  const reminders: Reminding[] = [];
  let unread = 0;
  for (const one of entries) {
    if (one.over || !one.day || !sorts[one.sort].reminds) continue;
    const stage = stageOf(one.day, day);
    if (!stage) continue;
    const reminder = digest(JSON.stringify([day, one.item, one.sort, one.day, stage]));
    const read = seen?.[reminder] === day;
    if (!read) unread++;
    reminders.push({ ...one, reminder, stage, read });
  }
  return { day, reminders, counts: totals(reminders), unread, missing };
}

export function acknowledge(tx: Tx, day: Day, reminders: readonly string[]) {
  const person = tx.by.person, key = reader(person), kept = tx.get(readReminders, key);
  if (!reminders.length) return;
  const read: Record<string, Day> = {};
  for (const name of reminders) {
    if (!/^[a-z0-9]{20}$/.test(name)) throw new Refusal("invalid", { zh: "请使用提醒的编号。", en: "Use a reminder key." });
    if (kept?.read[name] !== day) read[name] = day;
  }
  if (!kept) tx.create(readReminders, { person, read }, { key });
  else {
    const patch: Record<string, Day | null> = read;
    for (const [name, when] of Object.entries(kept.read)) if (when < day && !read[name]) patch[name] = null;
    if (Object.keys(patch).length) tx.change(readReminders, key, { read: patch });
  }
}
