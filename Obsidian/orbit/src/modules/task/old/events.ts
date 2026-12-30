import { canonical, compare, isZoneDeciding, plain, timeOf, uninterrupted, UUID, type Remark } from "../../../shared/old.ts";
import { missing, oldFields, readField, readFields, titled, type Fields, type Given, type OldField, type OldPlace, type OldTask } from "./fields.ts";
import { conflictSides } from "../../../shared/markdown/conflict.ts";
import { linesOf } from "./lines.ts";

const operations = ["create", "update", "delete", "migrate"] as const;
interface TaskEvent {
  readonly id: string; readonly op: typeof operations[number]; readonly at: number; readonly when: string; readonly rev: number; readonly values: Given; readonly changed: ReadonlySet<string> | null;
  readonly place: OldPlace; readonly raw: string; readonly sort: string; readonly writer: string;
}
interface Wrote { readonly rev: number; readonly given: number; readonly writer: string; readonly place: OldPlace }
interface CopyLine {
  readonly id: string; readonly at: number; readonly rev: number; readonly record: Given; readonly place: OldPlace; readonly sort: string;
}
const fromDbStatus: Readonly<Record<string, string>> = { doing: "in-progress", "in-review": "in-review", done: "done", cancelled: "canceled" };
function dbGiven(r: Given): Given {
  const text = (value: unknown) => value || "", items = (value: unknown): unknown[] => Array.isArray(value) ? [...value] : [];
  const fromStatus = typeof r.status === "string" && Object.hasOwn(fromDbStatus, r.status) ? fromDbStatus[r.status] : undefined;
  return {
    title: text(r.title), description: text(r.body || r.description), status: text(r.boardStatus || fromStatus || "todo"), priority: text(r.priority || "none"),
    labels: items(r.tags || r.labels), project: text(r.project), cycle: text(r.cycle), due: text(r.due), note: text(r.note), links: items(r.links),
    decisionId: text(r.decisionId), blockedBy: items(r.blockedBy), related: items(r.relatedIds || r.related),
    rank: typeof r.rank === "number" && Number.isFinite(r.rank) ? r.rank : 1024, archived: Boolean(r.archived), parentId: text(r.parentId),
    permission: text(r.permission || "team"), owner: text(r.owner), createdAt: text(r.createdAt), assignees: items(r.assignees),
    updatedAt: text(r.updatedAt || r.createdAt),
    ...(typeof r.createdBy === "string" && { createdBy: r.createdBy }),
    ...(typeof r.updatedBy === "string" && { updatedBy: r.updatedBy }),
  };
}

const says = {
  line: { zh: "这一行任务记录已损坏，未导入。原文附在这里。", en: "This line of the task log is damaged and was not imported. The original line is preserved here." },
  part: { zh: "这一行任务记录有一部分已损坏，只采用了可以识别的内容。原文附在这里。", en: "Part of this line of the task log is damaged. Only the readable fields were imported; the original line is preserved here." },
  newer: { zh: "这一行由更新版本的 Orbit 写入，未导入。原文附在这里。", en: "This line was written by a newer version of Orbit and was not imported. The original line is preserved here." },
  conflict: { zh: "这条任务记录留有未解决的 Git 冲突，两边的内容都已读取。", en: "This task log contains an unresolved Git conflict. Both sides were read." },
  other: { zh: "另一处同时写了别的内容。已采用较晚的一次，另一次附在这里。", en: "Another change was written at the same time. The later one was kept, and the other is preserved here." },
  late: { zh: "任务删除后，才传来较早的修改。任务仍为已删除，修改附在这里。", en: "An earlier change arrived after the task was deleted. The task remains deleted, and the change is preserved here." },
} as const;
export const zoneSays = { zh: "这里的时间没有写时区，已统一按 UTC 比较先后，请核对结果。", en: "A timestamp here has no time zone. It was read as UTC to determine the order. Check the result." } as const;

export interface TaskLog { readonly path: string; readonly text: string }
export interface Gone { readonly rev?: number; readonly id: string; readonly at: string; readonly place: OldPlace }
export interface OldTasks { readonly revisions?: ReadonlyMap<string, { at: string; rev?: number; deletedRev?: number }>; readonly tasks: readonly OldTask[]; readonly remarks: readonly Remark[]; readonly gone?: readonly Gone[] }

function *eventsOf({ path, text }: TaskLog, remarks: Remark[], events: TaskEvent[], copies: CopyLine[]) {
  const lines = linesOf(text), sides = conflictSides(text, lines), file = path.slice(path.lastIndexOf("/") + 1);
  if (sides.includes("mark")) remarks.push({ is: "version", says: says.conflict, path, ...(sides.includes("base") && { words: text }) });
  for (const [n, { text: raw, line }] of lines.entries()) {
    yield;
    if (!raw.trim() || sides[n] === "mark" || sides[n] === "base") continue;
    let read: unknown;
    try { read = JSON.parse(raw); } catch { read = null; }
    const op = plain(read) ? operations.find(one => one === (read as Given).op) : undefined, when = plain(read) && typeof read.at === "string" ? read.at : "", at = timeOf(when);
    if (plain(read) && read.op === "migrate" && read.record !== undefined) {
      const record = plain(read.record) ? read.record : null, id = record && typeof record.id === "string" ? record.id : "";
      if (!record || read.schema !== 1 || !UUID.test(id) || !Number.isFinite(at)) {
        const isNewer = typeof read.schema === "number" && read.schema > 1;
        remarks.push({ is: "damaged", says: isNewer ? says.newer : says.line, words: raw, path, line, endLine: line });
      } else {
        const rev = read.rev ?? record.rev;
        copies.push({ id, at, rev: typeof rev === "number" && Number.isFinite(rev) ? rev : 0, record, place: { path, line, endLine: line }, sort: canonical(read) });
      }
      continue;
    }
    const updated = plain(read) && plain(read.values) ? read.values.updatedAt : undefined;
    if (!plain(read) || read.schema !== 1 || typeof read.id !== "string" || !UUID.test(read.id) || !op || !Number.isFinite(at) || (op !== "delete" && !plain(read.values)) ||
        updated !== undefined && (typeof updated !== "string" || !Number.isFinite(timeOf(updated)))) {
      const isNewer = plain(read) && typeof read.schema === "number" && read.schema > 1;
      remarks.push({ is: "damaged", says: isNewer ? says.newer : says.line, words: raw, path, line, endLine: line });
      continue;
    }
    const { changed, rev } = read, place = { path, line, endLine: line }, isSound = (one: unknown) => typeof one === "string" && Object.hasOwn(read.values as Given, one);
    if (op !== "delete" && (changed !== undefined && !(Array.isArray(changed) && changed.every(isSound)) || rev !== undefined && !(typeof rev === "number" && Number.isFinite(rev))))
      remarks.push({ is: "damaged", says: says.part, words: raw, ...place, id: read.id });
    events.push({
      id: read.id, op, at, when, rev: typeof rev === "number" && Number.isFinite(rev) ? rev : 0, values: plain(read.values) ? read.values : {},
      changed: Array.isArray(changed) ? new Set(changed.filter(isSound) as string[]) : null, place, raw, sort: canonical(read), writer: file + (sides[n] === "both" ? "" : "\0" + sides[n]),
    });
  }
}

const lists = ["labels", "related", "blockedBy", "links"];
function givenOf(event: TaskEvent, remarks: Remark[]): Given {
  const given: Record<string, unknown> = { ...event.values };
  for (const field of lists) if (Array.isArray(given[field])) given[field] = (given[field] as unknown[]).map(one => typeof one === "string" ? one.trim() : one);
  for (const field of ["title", "note", "project", "cycle", "due", "parentId", "description"]) if (given[field] === null) given[field] = "";
  if (typeof given.due === "string") given.due = given.due.trim();
  if (typeof given.rank === "string" && given.rank.trim() && Number.isFinite(Number(given.rank))) given.rank = Number(given.rank);
  if (typeof given.title === "string" && !given.title.trim()) delete given.title;
  readFields(given, { ...event.place, id: event.id }, remarks, { title: "?" });
  return given;
}

class Story {
  fields: Fields | null = null;
  place: OldPlace | null = null;
  rev = 0;
  latest?: TaskEvent;
  gone: TaskEvent | null = null;
  readonly wrote = new Map<OldField, Wrote>();
  readonly unseen = new Set<string>();
}

export const readTaskLogs = uninterrupted(logSteps);
export function *logSteps(files: Iterable<TaskLog>, omit: ReadonlySet<string> = new Set<string>()): Generator<void, OldTasks> {
  const remarks: Remark[] = [], events: TaskEvent[] = [], copies: CopyLine[] = [], stories = new Map<string, Story>(), seen = new Set<string>();
  for (const file of [...files].sort((a, b) => compare(a.path, b.path))) yield* eventsOf(file, remarks, events, copies);
  events.sort((a, b) => a.at - b.at || a.rev - b.rev);
  for (const event of events) {
    yield;
    if (seen.has(event.sort)) continue;
    seen.add(event.sort);
    let story = stories.get(event.id);
    if (!story) stories.set(event.id, story = new Story());
    const about = { ...event.place, id: event.id };
    if (event.op === "delete") { story.gone = event; story.place ??= event.place; continue; }
    if (story.gone) {
      const { gone } = story, updated = typeof event.values.updatedAt === "string" ? event.values.updatedAt : "";
      if ([updated, event.when].some(moment => isZoneDeciding(moment, gone.when))) remarks.push({ is: "guess", says: zoneSays, words: `${gone.raw}\n${event.raw}`, field: "updatedAt", ...about });
      if (event.op === "update" && !(timeOf(updated) > gone.at)) {
        remarks.push({ is: "version", says: says.late, words: event.raw, ...about });
        story.fields ??= read(event, null, remarks);
        continue;
      }
      Object.assign(story, { gone: null, fields: null });
      story.wrote.clear();
      story.unseen.clear();
    }
    story.latest = event;
    story.fields = follow(story, event, remarks);
    story.place ??= event.place;
  }
  const tasks: OldTask[] = [], gone: Gone[] = [];
  const revisions = new Map<string, { at: string; rev?: number; deletedRev?: number }>();
  for (const [id, { fields, place, latest, gone: end }] of [...stories].sort(([a], [b]) => compare(a, b))) {
    yield;
    const rev = latest?.rev, deletedRev = end?.rev;
    if (latest) revisions.set(id, { at: latest.when, ...(rev && Number.isSafeInteger(rev) && rev > 0 && { rev }),
      ...(deletedRev && Number.isSafeInteger(deletedRev) && deletedRev > 0 && { deletedRev }) });
    if (fields) tasks.push({ ...titled(fields, { ...place!, id }, remarks), id, edition: "personal", kind: "events", place: place!, ...(end && { deletedAt: end.when }) });
    else gone.push({ id, at: end!.when, place: place!, ...(deletedRev && Number.isSafeInteger(deletedRev) && deletedRev > 0 && { rev: deletedRev }) });
  }
  const merged = new Map<string, { record: Given; place: OldPlace }>(), seenCopy = new Set<string>();
  for (const copy of [...copies].sort((a, b) => a.at - b.at || a.rev - b.rev || compare(a.place.path, b.place.path) || a.place.line - b.place.line)) {
    yield;
    if (seenCopy.has(copy.sort)) continue;
    seenCopy.add(copy.sort);
    if (copy.record.deleted === true) { merged.delete(copy.id); continue; }
    merged.set(copy.id, { record: { ...(merged.get(copy.id)?.record ?? {}), ...copy.record, id: copy.id }, place: copy.place });
  }
  for (const [id, { record, place }] of [...merged].sort(([a], [b]) => compare(a, b))) {
    yield;
    if (omit.has(id) || stories.has(id)) continue;
    tasks.push({ ...readFields(dbGiven(record), { ...place, id }, remarks), id, edition: "team", kind: "events", place });
  }
  tasks.sort((a, b) => compare(a.id, b.id));
  const told = new Map(remarks.map(one => [canonical([one.is, one.id, one.field, one.words, ...(one.id ? [] : [one.path])]), one]));
  return { tasks, remarks: [...told.values()], gone, revisions };
}

function follow(story: Story, event: TaskEvent, remarks: Remark[]): Fields {
  const { fields: former, wrote, unseen } = story, { writer, rev } = event, next = read(event, former, remarks), now = Math.max(rev || 1, former ? story.rev + 1 : 1);
  for (const field of oldFields) {
    const before = former?.[field], sign = `${writer}\0${field}`, last = wrote.get(field);
    if (former && canonical(before) === canonical(next[field])) {
      const shown = readField(field, event.values[field]);
      if (last && last.writer !== writer && shown !== undefined) unseen[canonical(shown) === canonical(before) ? "delete" : "add"](sign);
      continue;
    }
    const isBeside = last && (last.writer === writer ? rev > 0 && last.given >= rev : last.rev >= rev || unseen.has(sign));
    if (isBeside && !["createdAt", "updatedAt"].includes(field)) remarks.push({ is: "version", says: says.other, words: typeof before === "string" ? before : canonical(before), field, ...last.place, id: event.id });
    wrote.set(field, { rev: now, given: rev, writer, place: event.place });
    unseen.delete(sign);
  }
  story.rev = now;
  return next;
}

function read(event: TaskEvent, former: Fields | null, remarks: Remark[]): Fields {
  const given = givenOf(event, remarks), next: Record<string, unknown> = {};
  for (const field of oldFields) {
    const isPart = former && event.changed && field !== "updatedAt" && !event.changed.has(field), value = isPart ? undefined : given[field];
    const sound = Array.isArray(value) ? value.filter(one => readField(field, [one]) !== undefined) : value;
    next[field] = (sound === undefined ? undefined : readField(field, sound)) ?? (field === "status" && value !== undefined ? "backlog" : former?.[field] ?? missing(field));
  }
  if (former?.createdAt) next.createdAt = former.createdAt;
  return next as unknown as Fields;
}
