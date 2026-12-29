import { tasks as collection, type FileKey, type TaskKey } from "../../../contracts/task.ts";
import type { StoredRepeat } from "../../../contracts/repeat.ts";
import type { ProjectKey } from "../../../contracts/project.ts";
import { digest, type By, type Day, type OldRecord, type Values } from "../../../kernel/index.ts";
import { fit, timeOf, uninterrupted, type Remark } from "../../../shared/old.ts";
import { rankKey } from "../../../shared/rank.ts";
import type { OldTasks } from "./events.ts";
import type { Edition, OldTask } from "./fields.ts";
import { circlesOf } from "./settle.ts";

export interface Known {
  task?(id: string): TaskKey;
  person(login: string): string | null;
  file(path: string, at: string): FileKey | null;
  project(text: string): ProjectKey | null;
}
export interface OldPassage { readonly id: string; readonly path: string; readonly heading: string; readonly block: string }
export interface Later { readonly passages: readonly OldPassage[]; readonly project?: string }
export interface TakenTask {
  readonly key: TaskKey;
  readonly record: OldRecord<typeof collection> & { readonly values: Values<typeof collection> };
  readonly deletedAt?: string;
  readonly later: Later;
}
export interface TakenTasks { readonly tasks: readonly TakenTask[]; readonly remarks: readonly Remark[] }

const says = {
  person: { zh: "找不到这个人，任务已保留，请重新选择。", en: "No person matches this name. The task was kept; choose someone else." },
  file: { zh: "找不到这个文件，路径附在这里。", en: "This file could not be found. Its path is preserved here." },
  passage: { zh: "这项任务由原文转来。旧出处编号指向旧提醒而非原文锚点，不能直接挂为原文；出处附在这里。", en: "This task was created from a passage. Its legacy source ID names an old mention rather than a passage anchor, so its source location is kept here." },
  cycle: { zh: "“周期”中的文字不是重复规则，已改为标签。", en: "The text in Cycle is not a valid repeat rule, so it was kept as a tag." },
  project: { zh: "旧任务没有写项目，现在随父任务归入项目。", en: "The old task had no project and now belongs to its parent’s project." },
  unlisted: { zh: "还找不到这个项目。任务先不归入项目，原名称附在这里。", en: "This project could not be found yet. The task has no project for now, and the original name is preserved here." },
  home: { zh: "找不到这项任务所在的笔记，任务已保留。原位置附在这里。", en: "The note holding this task could not be found. The task was kept, and its original location is preserved here." },
  place: { zh: "这项任务在笔记中的位置太长，无法保存，以后按文字查找。原位置附在这里。", en: "This task’s location in its note is too long to save. It will be matched by text instead, and the original location is preserved here." },
  left: { zh: "这个字段放不下这些内容，已略去。原文附在这里。", en: "This field could not hold these entries, so they were omitted and preserved here." },
  shortened: { zh: "这个字段的内容过长，已截短。完整内容附在这里。", en: "This field was too long and was shortened. The full text is preserved here." },
} as const;

const rules: Readonly<Record<string, string>> = { daily: "FREQ=DAILY", weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", weekly: "FREQ=WEEKLY", biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: "FREQ=MONTHLY" };
const units: Readonly<Record<string, string>> = { day: "DAILY", week: "WEEKLY", month: "MONTHLY" };
export function repeatOf(cycle: string, hasDue: boolean): { readonly rule: string; readonly from: "due" | "done" } | null {
  const text = cycle.trim().toLowerCase(), [, count, unit] = /^every (\d{1,3}) (day|week|month)s?$/.exec(text) ?? [], n = Number(count);
  const rule = Object.hasOwn(rules, text) ? rules[text]! : n >= 1 ? `FREQ=${units[unit!]}${n > 1 ? `;INTERVAL=${n}` : ""}` : null;
  return rule === null ? null : { rule, from: hasDue ? "due" : "done" };
}

const weekdays: Readonly<Record<string, number>> = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 };
function storedRepeatOf(cycle: string, hasDue: boolean): StoredRepeat | null {
  const found = repeatOf(cycle, hasDue);
  if (!found) return null;
  const parts = new Map<string, string>(found.rule.split(";").flatMap((part): [string, string][] => {
    const at = part.indexOf("=");
    return at > 0 ? [[part.slice(0, at), part.slice(at + 1)]] : [];
  }));
  const freq = parts.get("FREQ"), frequency = freq === "DAILY" ? "daily" : freq === "WEEKLY" ? "weekly" : freq === "MONTHLY" ? "monthly" : freq === "YEARLY" ? "yearly" : null;
  if (!frequency) return null;
  const rawInterval = parts.get("INTERVAL"), interval = rawInterval === undefined ? 1 : Number(rawInterval);
  if (!Number.isInteger(interval) || interval < 1 || interval > 9999) return null;
  const rawDays = parts.get("BYDAY")?.split(",") ?? [], days = rawDays.map(day => weekdays[day] ?? 0);
  if (rawDays.length && (frequency !== "weekly" || days.some(day => !day) || new Set(days).size !== days.length)) return null;
  return {
    rule: { frequency, ...(interval > 1 && { interval }), ...(days.length && { weekdays: days }) },
    from: found.from,
  };
}

export const taskKey = (id: string): TaskKey => `task:${id}`;
export const sourceOf: Readonly<Record<Edition, string>> = { team: "orbit-collab", personal: "orbit-personal" };
const editing = { team: null, participants: "participants", owner: "asker" } as const;

export function toRecords({ tasks: all, remarks: before }: OldTasks, known: Known): TakenTasks {
  const remarks: Remark[] = [...before], convert = uninterrupted(prepareRecords)(all, known, remarks);
  return { tasks: all.map(convert), remarks };
}

const isNewestFirst = (createdAt: string) => { const at = timeOf(createdAt); return Number.isFinite(at) ? "0" + Math.max(0, 1e14 - at).toString(36).padStart(10, "0") : "1"; };
const orderOf = ({ rank, createdAt, id }: OldTask) => rankKey(rank, isNewestFirst(createdAt) + id.slice(0, 8) + id.slice(-12));

export function *prepareRecords(all: readonly OldTask[], known: Known, remarks: Remark[]) {
  const rows = new Map(all.map(task => [task.id, task])), circles = new Set((yield* circlesOf(rows)).flat()), said = new Map<string, ProjectKey | null>(), stands = new Map<string, ProjectKey | null>(), own = new Map<string, ProjectKey | null>();
  for (const task of all) {
    yield;
    const key = task.project.trim() ? known.project(task.project) : null;
    said.set(task.id, key);
    if (task.project.trim() && key === null) remarks.push({ is: "later", says: says.unlisted, words: task.project, field: "project", ...task.place, id: task.id });
  }
  const above = (id: string) => { const up = circles.has(id) ? undefined : rows.get(rows.get(id)!.parentId); return up && up.deletedAt === undefined ? up.id : null; };
  for (const { id } of all) {
    yield;
    const path: string[] = [];
    let at: string | null = id;
    while (at !== null && !stands.has(at)) { path.push(at); at = above(at); }
    for (const one of path.reverse()) {
      const up = above(one), inherited = up === null ? null : stands.get(up)!, mine = said.get(one)!;
      stands.set(one, mine ?? inherited);
      own.set(one, mine === inherited ? null : mine);
      const task = rows.get(one)!;
      if (!task.project.trim() && inherited !== null && task.deletedAt === undefined) remarks.push({ is: "decided", says: says.project, field: "project", ...task.place, id: one });
    }
  }
  return (task: OldTask) => toRecord(task, own.get(task.id)!, known, remarks);
}

function toRecord(old: OldTask, project: ProjectKey | null, known: Known, remarks: Remark[]): TakenTask {
  const about = { ...old.place, id: old.id }, tell = (is: Remark["is"], sentence: Remark["says"], words: string, field: string) => { remarks.push({ is, says: sentence, words, field, ...about }); };
  const strangers = new Set<string>(), unresolved = new Set<string>();
  const find = (login: string, field: string) => {
    const person = login ? known.person(login) : null;
    if (login && person === null) {
      strangers.add(login);
      if (field !== "createdBy" && field !== "updatedBy") unresolved.add(field === "owner" ? "askedBy" : field);
      tell("link", says.person, login, field);
    }
    return person;
  };
  const people = (logins: readonly string[], field: string) => [...new Set(logins.flatMap(login => find(login, field) ?? []))];
  const files = (paths: readonly string[], field: string) => paths.flatMap(path => {
    const file = path && known.file(path, old.updatedAt || old.createdAt);
    if (path && !file) { unresolved.add("files"); tell("link", says.file, path, field); }
    return file || [];
  });
  const signed = (login: string, at: string, field: string): { by?: By; at?: string } => {
    const person = strangers.has(login) ? null : find(login, field);
    return { ...(person !== null && { by: { person } }), ...(at && { at: new Date(timeOf(at)).toISOString() }) };
  };

  const repeat = storedRepeatOf(old.cycle, old.due !== ""), cycle = repeat ? "" : old.cycle.trim(), labels = [...old.labels, ...(cycle ? [cycle] : [])];
  if (cycle) tell("decided", says.cycle, cycle, "cycle");
  const passages = [...(old.sourceId ? [{ id: old.sourceId, path: old.note, heading: old.sourceHeading, block: old.sourceBlock }] : []), ...old.mentions.filter(id => id !== old.sourceId).map(id => ({ id, path: "", heading: "", block: "" }))];
  if (passages.length) tell("later", says.passage, JSON.stringify(passages), "sourceId");

  const { home } = old, homeFile = home ? known.file(home.path, old.updatedAt) : null, isLong = home !== undefined && home.at.length > 400;
  if (home && !homeFile) tell("link", says.home, `${home.path}${home.as === "line" ? `:${old.place.line + 1} ${home.at}` : ""}`, "home");
  if (isLong) tell("value", says.place, home.at, "home");
  const askedBy = people([old.owner], "owner")[0] ?? null, assignees = people(old.assignees, "assignees");
  const link = known.task ?? taskKey;
  const values = fit<Values<typeof collection>>(collection.fields, {
    title: old.title, description: old.description, names: {}, status: old.status, accepted: null, priority: old.priority, tags: [...new Set(labels)],
    parent: old.parentId ? link(old.parentId) : null, project, beforeMove: null, rank: orderOf(old), prerequisites: old.blockedBy.map(link), related: [...(old.decisionId ? [`decision:${old.decisionId}` as const] : []), ...old.related.map(link)],
    files: [...new Set([...files(old.links, "links"), ...files([old.note], "note")])], home: home && homeFile ? { file: homeFile, as: home.as, at: isLong ? "" : home.at, words: home.words } : null,
    start: null, due: old.due ? old.due as Day : null, estimate: null, repeat: repeat ?? null, assignees: assignees.map(person => ({ to: "person" as const, person })), askedBy, acceptor: null,
    editing: editing[old.permission], editors: people(old.editors, "editors"), archived: old.archived,
  }, (field, how, words) => tell("value", says[how], words, field));
  const made = signed(old.createdBy, old.createdAt, "createdBy"), last = signed(old.updatedBy, old.updatedAt, "updatedBy"), isUnlisted = old.project.trim() !== "" && known.project(old.project) === null;
  if (home && !homeFile) unresolved.add("home");
  if (isUnlisted) unresolved.add("project");
  const marks = {
    rank: digest(JSON.stringify(old.lineOrder ? null : old.rank)), project: digest(old.project),
    files: digest(JSON.stringify([old.links, old.note])), home: digest(JSON.stringify(home ? [home.as, home.at, home.words] : null)),
    askedBy: digest(old.owner), assignees: digest(JSON.stringify(old.assignees)), editors: digest(JSON.stringify(old.editors)),
  };
  return {
    key: taskKey(old.id), later: { passages, ...(isUnlisted && { project: old.project }) }, ...(old.deletedAt !== undefined && { deletedAt: old.deletedAt }),
    record: { from: sourceOf[old.edition], place: old.place.path, marks, ...(unresolved.size && { unresolved: [...unresolved] }), ...last, ...((made.by || made.at) && { made }), values },
  };
}
