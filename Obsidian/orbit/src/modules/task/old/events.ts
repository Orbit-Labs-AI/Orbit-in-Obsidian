import { canonical, compare, plain, UUID, type Remark } from "../../../shared/old.ts";
import { missing, oldFields, readField, readFields, titled, type Fields, type Given, type OldField, type OldTask } from "./fields.ts";
import { isConflictLine, linesOf } from "./lines.ts";

interface Event {
  readonly id: string; readonly op: string; readonly at: number; readonly when: string; readonly rev: number; readonly values: Given; readonly changed: ReadonlySet<string> | null;
  readonly place: OldTask["place"]; readonly raw: string; readonly sort: string;
}
interface Wrote { readonly rev: number; readonly path: string }

const says = {
  line: { zh: "这一行任务记录已损坏，未导入。原文附在这里。", en: "This line of the task log is damaged, so it wasn't taken over. It stands here word for word." },
  newer: { zh: "这一行由更新版本的 Orbit 写入，未导入。原文附在这里。", en: "A newer Orbit wrote this line, so it wasn't taken over. It stands here word for word." },
  other: { zh: "另一台设备几乎同时写了别的内容。已采用较晚的一次，另一次附在这里。", en: "Another device wrote something else at about the same time. The later one counts; the other stands here." },
  late: { zh: "任务删除后，另一台设备才传来较早的修改。任务仍为已删除，修改附在这里。", en: "An earlier change arrived after the task was deleted. The task stays deleted; the change stands here." },
  nothing: { zh: "这项任务的内容还没有到达这台设备。", en: "The content of this task hasn't reached this device yet." },
} as const;

export interface TaskLog { readonly path: string; readonly text: string }
export interface OldTasks { readonly tasks: readonly OldTask[]; readonly remarks: readonly Remark[] }

function eventsOf({ path, text }: TaskLog, remarks: Remark[]): Event[] {
  const events: Event[] = [];
  for (const { text: raw, line } of linesOf(text)) {
    if (!raw.trim() || isConflictLine(raw)) continue;
    let read: unknown;
    try { read = JSON.parse(raw); } catch { read = null; }
    if (!plain(read) || read.schema !== 1 || typeof read.id !== "string" || !UUID.test(read.id)) {
      const isNewer = plain(read) && typeof read.schema === "number" && read.schema > 1;
      remarks.push({ is: "damaged", says: isNewer ? says.newer : says.line, words: raw, path, line, endLine: line });
      continue;
    }
    const when = typeof read.at === "string" && Number.isFinite(Date.parse(read.at)) ? read.at : "";
    events.push({
      id: read.id, op: String(read.op), at: when ? Date.parse(when) : 0, when, rev: typeof read.rev === "number" && Number.isFinite(read.rev) ? read.rev : 0, values: plain(read.values) ? read.values : {},
      changed: Array.isArray(read.changed) ? new Set(read.changed.filter(one => typeof one === "string")) : null, place: { path, line, endLine: line }, raw, sort: canonical(read),
    });
  }
  return events;
}

const lists = ["labels", "related", "blockedBy", "links"];
function givenOf(event: Event, remarks: Remark[]): Given {
  const given: Record<string, unknown> = { ...event.values };
  for (const field of lists) if (Array.isArray(given[field])) given[field] = (given[field] as unknown[]).map(one => typeof one === "string" ? one.trim() : one);
  for (const field of ["title", "note", "project", "cycle", "due", "parentId", "description"]) if (given[field] === null) given[field] = "";
  if (typeof given.due === "string") given.due = given.due.trim();
  if (typeof given.rank === "string" && given.rank.trim() && Number.isFinite(Number(given.rank))) given.rank = Number(given.rank);
  if (typeof given.title === "string" && !given.title.trim()) delete given.title;
  const about = { ...event.place, id: event.id };
  readFields(given, about, remarks, { title: "?" });
  return given;
}

class Story {
  fields: Fields | null = null;
  place: OldTask["place"] | null = null;
  rev = 0;
  gone = -1;
  goneAt = "";
  readonly wrote = new Map<OldField, Wrote>();
}

export function readTaskLogs(files: Iterable<TaskLog>): OldTasks {
  const remarks: Remark[] = [], events = [...files].sort((a, b) => compare(a.path, b.path)).flatMap(file => eventsOf(file, remarks)), stories = new Map<string, Story>(), seen = new Set<string>();
  events.sort((a, b) => a.at - b.at || a.rev - b.rev);
  for (const event of events) {
    if (seen.has(event.sort)) continue;
    seen.add(event.sort);
    let story = stories.get(event.id);
    if (!story) stories.set(event.id, story = new Story());
    const about = { ...event.place, id: event.id };
    if (event.op === "delete") { story.gone = event.at; story.goneAt = event.when; continue; }
    const updated = typeof event.values.updatedAt === "string" ? Date.parse(event.values.updatedAt) : NaN;
    if (story.gone >= 0) {
      const isBack = event.op !== "update" || updated > story.gone;
      if (!isBack) {
        remarks.push({ is: "version", says: says.late, words: event.raw, ...about });
        story.fields ??= read(event, null, remarks);
        story.place ??= event.place;
        continue;
      }
      story.gone = -1;
      story.goneAt = "";
      story.fields = null;
      story.wrote.clear();
    }
    const former: Fields | null = story.fields, next = read(event, former, remarks);
    if (former) for (const field of oldFields) {
      if (canonical(former[field]) === canonical(next[field])) continue;
      const wrote = story.wrote.get(field);
      if (wrote && wrote.rev >= event.rev && wrote.path !== event.place.path && !["createdAt", "updatedAt"].includes(field))
        remarks.push({ is: "version", says: says.other, words: typeof former[field] === "string" ? former[field] : canonical(former[field]), field, ...about });
    }
    story.rev = Math.max(event.rev || 1, former ? story.rev + 1 : 1);
    for (const field of oldFields) if (!former || canonical(former[field]) !== canonical(next[field])) story.wrote.set(field, { rev: story.rev, path: event.place.path });
    story.fields = next;
    story.place ??= event.place;
  }
  const tasks: OldTask[] = [];
  for (const [id, { fields, place, gone, goneAt }] of [...stories].sort(([a], [b]) => compare(a, b))) {
    if (!fields || !place) {
      remarks.push({ is: "link", says: says.nothing, id });
      continue;
    }
    tasks.push({ ...titled(fields, { ...place, id }, remarks), id, edition: "personal", kind: "events", place, ...(gone >= 0 && { deletedAt: goneAt }) });
  }
  const told = new Map(remarks.map(one => [canonical([one.is, one.id, one.field, one.words]), one]));
  return { tasks, remarks: [...told.values()] };
}

function read(event: Event, former: Fields | null, remarks: Remark[]): Fields {
  const given = givenOf(event, remarks), next: Record<string, unknown> = {};
  for (const field of oldFields) {
    const isPart = former && event.changed && field !== "updatedAt" && !event.changed.has(field), value = isPart ? undefined : given[field];
    const sound = Array.isArray(value) ? value.filter(one => readField(field, [one]) !== undefined) : value;
    next[field] = (sound === undefined ? undefined : readField(field, sound)) ?? former?.[field] ?? (field === "status" && value !== undefined ? "backlog" : missing(field));
  }
  if (former?.createdAt) next.createdAt = former.createdAt;
  return next as unknown as Fields;
}
