import { canonical, compare, shorten, uuidOf, type Remark } from "../../../shared/old.ts";
import type { OldTasks } from "./events.ts";
import { missing, oldFields, type OldField, type OldTask } from "./fields.ts";
import { sortPages, type OldBox, type OldPage } from "./note.ts";

const says = {
  other: { zh: "这项任务有两个版本，已采用较晚的一个。另一个版本中不同的内容附在这里。", en: "There were two versions of this task. The later one counts; what the other said differently stands here." },
  copy: { zh: "这项任务只在同步软件留下的冲突副本里找到，请核对。", en: "This task was found only in a conflict copy left by a sync program. Check it." },
  twice: { zh: "两台设备把同一处提及各转成了一项任务，编号相同。两项都已保留，这一项换了新编号。", en: "Two devices turned one mention into a task each, with the same ID. Both are kept, and this one has a new ID." },
  page: { zh: "这项任务已在任务记录中删除，页面上仍有旧内容。任务仍为已删除，内容附在这里。", en: "This task was deleted in the task log, but a page still shows it. It stays deleted; its content stands here." },
  link: { zh: "这项任务指向的另一项任务不在旧数据中，编号已保留。", en: "This task names another one that isn't in the old data. The ID is kept." },
  self: { zh: "这项任务把自己写成了关联任务，这条关联已略去。", en: "This task named itself, so that link was left out." },
  circle: { zh: "几项任务互为父任务，关系按原样保留，请选择谁在上面。", en: "These tasks stand below one another in a circle. The links are kept as they are; choose which one is on top." },
} as const;

const content = oldFields.filter(field => !["createdAt", "createdBy", "updatedAt", "updatedBy", "rank"].includes(field));
const time = (moment: string) => Date.parse(moment) || 0;
const sorted = (value: unknown) => canonical(Array.isArray(value) ? [...value].sort() : value);
const differs = (a: OldTask, b: OldTask) => content.filter(field => sorted(a[field]) !== sorted(b[field]));
const madeTwice = (a: OldTask, b: OldTask) => a.sourceId !== "" && a.sourceId === b.sourceId && (a.createdAt !== b.createdAt || a.createdBy !== b.createdBy);
const inside = (one: OldTask) => canonical(content.map(field => one[field]));

export function settle(pages: readonly OldPage[], logs: OldTasks = { tasks: [], remarks: [] }): OldTasks {
  const remarks: Remark[] = [...logs.remarks], tasks = new Map<string, OldTask>(), versions = new Map<string, { readonly task: OldTask; readonly isCopy: boolean }[]>(), renamed = new Map<string, Map<string, string>>();
  const ordered = sortPages(pages);
  for (const page of ordered) {
    remarks.push(...page.remarks);
    for (const task of page.tasks) versions.set(task.id, [...versions.get(task.id) ?? [], { task, isCopy: page.copyOf !== null }]);
  }
  const isOlder = (task: OldTask) => task.kind === "journal" && versions.has(task.id);
  for (const task of logs.tasks) if (!isOlder(task)) tasks.set(task.id, task);
  const taken = new Set([...versions.keys(), ...tasks.keys()]);
  const about = (task: OldTask) => ({ ...task.place, id: task.id });
  const offer = (kept: OldTask, other: OldTask) => {
    const fields = differs(kept, other);
    if (fields.length) remarks.push({ is: "version", says: says.other, words: JSON.stringify(Object.fromEntries(fields.map(field => [field, other[field]])), null, 2), field: fields.join(", "), ...about(other), id: kept.id });
  };
  for (const id of [...versions.keys()].sort()) {
    const all = versions.get(id)!.sort((a, b) => time(b.task.updatedAt) - time(a.task.updatedAt) || Number(a.isCopy) - Number(b.isCopy) || compare(inside(a.task), inside(b.task)) || compare(a.task.place.path, b.task.place.path) || a.task.place.line - b.task.place.line);
    const stored = tasks.get(id), first = all[0]!;
    if (stored) {
      const isLater = time(first.task.updatedAt) > time(stored.deletedAt ?? stored.updatedAt);
      if (stored.deletedAt === undefined) { if (isLater) offer(stored, first.task); continue; }
      if (!isLater) { remarks.push({ is: "decided", says: says.page, words: canonical({ title: first.task.title, description: first.task.description }), ...about(first.task) }); continue; }
    }
    const kinds: OldTask[][] = [];
    for (const { task } of all) {
      const same = kinds.find(one => !madeTwice(one[0]!, task));
      if (same) same.push(task); else kinds.push([task]);
    }
    kinds.sort(([a], [b]) => time(a!.createdAt) - time(b!.createdAt) || compare(a!.createdBy, b!.createdBy));
    for (const [n, [kept, ...others]] of kinds.entries()) {
      let own = id;
      if (n > 0) {
        do own = uuidOf(`${own}\0${kept!.owner}`); while (taken.has(own));
        taken.add(own);
        for (const one of [kept!, ...others]) renamed.set(one.place.path, (renamed.get(one.place.path) ?? new Map()).set(id, own));
        remarks.push({ is: "decided", says: says.twice, words: kept!.title, ...about(kept!), id: own });
      }
      tasks.set(own, { ...kept!, id: own });
      for (const other of others) offer({ ...kept!, id: own }, other);
    }
    for (const other of logs.tasks) if (other.id === id && isOlder(other) && time(other.updatedAt) > time(first.task.updatedAt)) offer(tasks.get(id)!, other);
    if (all.every(one => one.isCopy)) remarks.push({ is: "guess", says: says.copy, words: first.task.title, ...about(first.task) });
  }
  relate(tasks, ordered, renamed, remarks);
  return { tasks: [...tasks.values()].sort((a, b) => compare(a.id, b.id)), remarks };
}

function relate(tasks: Map<string, OldTask>, pages: readonly OldPage[], renamed: ReadonlyMap<string, ReadonlyMap<string, string>>, remarks: Remark[]) {
  const boxes = new Map<string, readonly [OldPage, OldBox]>();
  for (const page of pages) for (const box of page.boxes) for (const id of [box.id, box.former]) if (id && !boxes.has(id)) boxes.set(id, [page, box]);
  for (const task of [...tasks.values()]) {
    const names = renamed.get(task.place.path), now = (id: string) => names?.get(id) ?? id, about = { ...task.place, id: task.id };
    const keep = (field: "blockedBy" | "related") => task[field].map(now).filter(id => { if (id === task.id) remarks.push({ is: "decided", says: says.self, words: id, field, ...about }); return id !== task.id; });
    if (task.parentId === task.id) remarks.push({ is: "decided", says: says.self, words: task.id, field: "parentId", ...about });
    const next: OldTask = { ...task, parentId: task.parentId === task.id ? "" : now(task.parentId), blockedBy: keep("blockedBy"), related: keep("related") };
    tasks.set(task.id, next);
    if (next.deletedAt !== undefined) continue;
    for (const field of ["parentId", "blockedBy", "related"] as const) for (const id of [next[field]].flat()) {
      if (!id || tasks.has(id)) continue;
      const box = boxes.get(id);
      if (box) tasks.set(id, lineTask(id, ...box));
      else remarks.push({ is: "link", says: says.link, words: id, field, ...about });
    }
  }
  for (const circle of circlesOf(tasks)) {
    const first = tasks.get(circle[0]!)!;
    remarks.push({ is: "decided", says: says.circle, words: circle.map(id => tasks.get(id)!.title).join("\n"), field: "parentId", ...first.place, id: first.id });
  }
}
function lineTask(id: string, { path, edition }: OldPage, box: OldBox): OldTask {
  const none = Object.fromEntries(oldFields.map(field => [field, missing(field)])) as unknown as Pick<OldTask, OldField>;
  return { ...none, id, edition, kind: "line", place: { path, line: box.line, endLine: box.endLine }, at: box.at, title: shorten(box.title, 300), status: box.status, rank: box.line };
}

export function circlesOf(tasks: ReadonlyMap<string, Pick<OldTask, "parentId">>): string[][] {
  const settled = new Set<string>(), circles: string[][] = [];
  for (const id of [...tasks.keys()].sort()) {
    const path: string[] = [], on = new Set<string>();
    let at = id;
    while (at && tasks.has(at) && !settled.has(at) && !on.has(at)) { path.push(at); on.add(at); at = tasks.get(at)!.parentId; }
    if (on.has(at)) circles.push(path.slice(path.indexOf(at)).sort());
    for (const one of path) settled.add(one);
  }
  return circles;
}
