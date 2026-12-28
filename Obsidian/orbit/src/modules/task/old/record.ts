import { limits, priorities, statuses, tasks as collection, type FileKey, type TaskKey } from "../../../contracts/task.ts";
import type { ProjectKey } from "../../../contracts/project.ts";
import type { By, Day, OldRecord, Values } from "../../../kernel/index.ts";
import { shorten, type Remark } from "../../../shared/old.ts";
import { rankKey } from "../../../shared/rank.ts";
import type { OldTasks } from "./events.ts";
import type { Edition, OldTask } from "./fields.ts";
import { circlesOf } from "./settle.ts";

export interface Known {
  person(login: string): string | null;
  file(path: string, at: string): FileKey | null;
  project(text: string): ProjectKey;
}
export interface OldPassage { readonly id: string; readonly path: string; readonly heading: string; readonly block: string }
export interface Later { readonly passages: readonly OldPassage[]; readonly repeat: { readonly rule: string; readonly from: "due" | "done" } | null }
export interface TakenTask {
  readonly key: TaskKey;
  readonly record: OldRecord<typeof collection> & { readonly values: Values<typeof collection> };
  readonly deletedAt?: string;
  readonly later: Later;
}
export interface TakenTasks { readonly tasks: readonly TakenTask[]; readonly remarks: readonly Remark[] }

const says = {
  person: { zh: "找不到这个人，任务已保留，请重新选择。", en: "Nobody is known by this name. The task is kept; choose somebody." },
  file: { zh: "找不到这个文件，路径附在这里。", en: "This file can't be found. Its path stands here." },
  repeat: { zh: "这项任务会重复。Orbit 会记住这条规则，等重复功能可用时再启用。", en: "This task repeats. Orbit keeps the rule until repeating is available." },
  passage: { zh: "这项任务由原文转来。出处已保留，等引用原文的功能可用时再显示。", en: "This task was made from words in a note. Where they stood is kept until passages are available." },
  cycle: { zh: "“周期”中的文字不是重复规则，已改为标签。", en: "The words in Cycle were no rule for repeating, so they became a tag." },
  project: { zh: "旧任务没有写项目，现在随父任务归入项目。", en: "The old task named no project. It now belongs to the project of its parent." },
  long: { zh: "说明超过 200,000 字，完整内容附在这里。", en: "The description is longer than 200,000 characters. All of it stands here." },
  many: { zh: "这个字段最多容纳 100 项，其余附在这里。", en: "This field holds at most 100 entries. The others stand here." },
  tag: { zh: "标签超过 100 字，原文附在这里。", en: "The tag was longer than 100 characters. It stands here." },
} as const;

const rules: Readonly<Record<string, string>> = { daily: "FREQ=DAILY", weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", weekly: "FREQ=WEEKLY", biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: "FREQ=MONTHLY" };
const units: Readonly<Record<string, string>> = { day: "DAILY", week: "WEEKLY", month: "MONTHLY" };
export function repeatOf(cycle: string, hasDue: boolean): Later["repeat"] {
  const text = cycle.trim().toLowerCase(), [, count, unit] = /^every (\d{1,3}) (day|week|month)s?$/.exec(text) ?? [], n = Number(count);
  const rule = Object.hasOwn(rules, text) ? rules[text]! : n >= 1 ? `FREQ=${units[unit!]}${n > 1 ? `;INTERVAL=${n}` : ""}` : null;
  return rule === null ? null : { rule, from: hasDue ? "due" : "done" };
}

export const taskKey = (id: string): TaskKey => `task:${id}`;
export const sourceOf: Readonly<Record<Edition, string>> = { team: "orbit-collab", personal: "orbit-personal" };
const editing = { team: null, participants: "participants", owner: "asker" } as const;

export function toRecords({ tasks: all, remarks: before }: OldTasks, known: Known): TakenTasks {
  const remarks: Remark[] = [...before], own = projectsOf(all, known, remarks);
  return { tasks: all.map(task => toRecord(task, own.get(task.id)!, known, remarks)), remarks };
}

function projectsOf(all: readonly OldTask[], known: Known, remarks: Remark[]): Map<string, ProjectKey | null> {
  const rows = new Map(all.map(task => [task.id, task])), circles = new Set(circlesOf(rows).flat()), said = new Map<string, ProjectKey | null>(), stands = new Map<string, ProjectKey | null>(), own = new Map<string, ProjectKey | null>();
  for (const task of all) said.set(task.id, task.project.trim() ? known.project(task.project) : null);
  const above = (id: string) => { const up = circles.has(id) ? undefined : rows.get(rows.get(id)!.parentId); return up && up.deletedAt === undefined ? up.id : null; };
  for (const { id } of all) {
    const path: string[] = [];
    let at: string | null = id;
    while (at !== null && !stands.has(at)) { path.push(at); at = above(at); }
    for (const one of path.reverse()) {
      const up = above(one), inherited = up === null ? null : stands.get(up)!, mine = said.get(one)!;
      stands.set(one, mine ?? inherited);
      own.set(one, mine === inherited ? null : mine);
      const task = rows.get(one)!;
      if (mine === null && inherited !== null && task.deletedAt === undefined) remarks.push({ is: "decided", says: says.project, field: "project", ...task.place, id: one });
    }
  }
  return own;
}

function toRecord(old: OldTask, project: ProjectKey | null, known: Known, remarks: Remark[]): TakenTask {
  const about = { ...old.place, id: old.id }, tell = (is: Remark["is"], sentence: Remark["says"], words: string, field: string) => { remarks.push({ is, says: sentence, words, field, ...about }); };
  const some = <T>(list: readonly T[], field: string): T[] => {
    const once = [...new Set(list)];
    if (once.length > limits.members) tell("value", says.many, JSON.stringify(once.slice(limits.members)), field);
    return once.slice(0, limits.members);
  };
  const people = (logins: readonly string[], field: string) => some(logins.flatMap(login => {
    if (!login) return [];
    const person = known.person(login);
    if (person === null) tell("link", says.person, login, field);
    return person ?? [];
  }), field);
  const files = (paths: readonly string[], field: string) => paths.flatMap(path => {
    const file = path && known.file(path, old.updatedAt || old.createdAt);
    if (path && !file) tell("link", says.file, path, field);
    return file || [];
  });
  const by = (login: string): By | undefined => { const person = login ? known.person(login) : null; return person === null ? undefined : { person }; };
  const signed = (login: string, at: string) => { const who = by(login); return { ...(who && { by: who }), ...(at && { at: new Date(at).toISOString() }) }; };

  const repeat = repeatOf(old.cycle, old.due !== ""), cycle = repeat ? "" : old.cycle.trim(), labels = [...old.labels, ...(cycle ? [cycle] : [])];
  if (repeat) tell("later", says.repeat, old.cycle, "cycle");
  if (cycle) tell("decided", says.cycle, cycle, "cycle");
  for (const label of labels) if (label.length > 100) tell("value", says.tag, label, "labels");
  const passages = [...(old.sourceId ? [{ id: old.sourceId, path: old.note, heading: old.sourceHeading, block: old.sourceBlock }] : []), ...old.mentions.filter(id => id !== old.sourceId).map(id => ({ id, path: "", heading: "", block: "" }))];
  if (passages.length) tell("later", says.passage, JSON.stringify(passages), "sourceId");
  if (old.description.length > limits.description) tell("value", says.long, old.description, "description");

  const homeFile = old.kind === "document" || old.kind === "line" ? known.file(old.place.path, old.updatedAt) : null;
  const values: Values<typeof collection> = {
    title: old.title, description: shorten(old.description, limits.description), names: {},
    status: Object.hasOwn(statuses, old.status) ? old.status : "backlog", accepted: null, priority: Object.hasOwn(priorities, old.priority) ? old.priority : "none",
    tags: some(labels.filter(label => label.length <= 100), "labels"), parent: old.parentId && old.parentId !== old.id ? taskKey(old.parentId) : null, project, beforeMove: null, rank: rankKey(old.rank, old.id),
    prerequisites: some(old.blockedBy.map(taskKey), "blockedBy"), related: some([...(old.decisionId ? [`decision:${old.decisionId}` as const] : []), ...old.related.map(taskKey)], "related"),
    files: some([...files(old.links, "links"), ...files([old.note], "note")], "links"),
    home: homeFile ? { file: homeFile, as: old.kind === "line" ? "line" : "note", at: old.at ?? "", words: old.title } : null,
    start: null, due: old.due ? old.due as Day : null, estimate: null,
    assignees: people(old.assignees, "assignees").map(person => ({ to: "person" as const, person })), askedBy: people([old.owner], "owner")[0] ?? null, acceptor: null,
    editing: editing[old.permission], editors: people(old.editors, "editors"), archived: old.archived,
  };
  const made = signed(old.createdBy, old.createdAt), last = signed(old.updatedBy, old.updatedAt);
  return {
    key: taskKey(old.id), later: { passages, repeat }, ...(old.deletedAt !== undefined && { deletedAt: old.deletedAt }),
    record: { from: sourceOf[old.edition], place: old.place.path, ...last, ...((made.by || made.at) && { made }), values },
  };
}
