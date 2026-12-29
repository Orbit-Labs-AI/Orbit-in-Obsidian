import { canonical, compare, isZoneDeciding, timeOf, uninterrupted, type Remark } from "../../../shared/old.ts";
import { uuidOf } from "../../../kernel/index.ts";
import { zoneSays, type Gone, type OldTasks } from "./events.ts";
import { oldFields, type OldTask } from "./fields.ts";
import { lineTask, sortPages, type OldBox, type OldPage } from "./note.ts";

const says = {
  other: { zh: "这项任务有几个版本，已采用较晚的一个。另一个版本中不同的内容附在这里。", en: "There were several versions of this task. The later one counts; what another said differently stands here." },
  copy: { zh: "这项任务只在同步软件留下的冲突副本里找到，请核对。", en: "This task was found only in a conflict copy left by a sync program. Check it." },
  twice: { zh: "两个人的任务用了同一个编号。两项都已保留，这一项换了新编号。", en: "Tasks created by two people had the same ID. Both are kept, and this one has a new ID." },
  deleted: { zh: "这项任务已在任务记录中删除，笔记里仍有内容。任务仍为已删除，内容附在这里。", en: "This task was deleted in the task log, but a note still shows it. It stays deleted; its content stands here." },
  nothing: { zh: "这项任务已删除，但它的内容还没有到达这台设备。内容到达后，任务仍为已删除。", en: "This task was deleted, but its content hasn't reached this device. When it arrives, the task stays deleted." },
  link: { zh: "这项任务指向的另一项任务不在旧数据中，编号已保留。", en: "This task names another one that isn't in the old data. The ID is kept." },
  unclear: { zh: "有几处内容可能是这项任务所指的，无法确定是哪一处，因此仍保留为未完成。这些位置附在这里。", en: "Several places could match what this task refers to. Because it is unclear which one applies, the task remains open. The candidate locations are listed below." },
  both: { zh: "这项任务指向的编号属于几项任务，已全部保留，请选择。", en: "The ID that this task names belongs to several tasks. All of them are kept; choose which one to keep." },
  self: { zh: "这项任务把自己写成了父任务、前置或相关任务，这条关系已略去。", en: "This task named itself as its parent, prerequisite or related task, so that link was left out." },
  circle: { zh: "几项任务互为父任务，关系按原样保留，请选择谁在上面。", en: "These tasks form a parent-child cycle. The links are kept as they are; choose which task should be on top." },
} as const;

export interface Earlier {
  removed?(deletion: Gone): void;
  made(id: string): { readonly by?: { readonly person: string }; readonly at?: string } | undefined;
  person(login: string): string | null;
}
interface Version { readonly task: OldTask; readonly isCopy: boolean }
type Names = Map<string, Map<string, Set<string>>>;

const content = oldFields.filter(field => !["createdAt", "createdBy", "updatedAt", "updatedBy", "rank"].includes(field));
const time = (moment: string) => timeOf(moment) || 0;
const sorted = (value: unknown) => canonical(Array.isArray(value) ? [...value].sort() : value);
const isMoved = (a: OldTask, b: OldTask) => a.rank !== b.rank && [a, b].every(one => one.kind !== "page" || one.rank !== one.place.line);
const isHome = (a: OldTask, b: OldTask) => a.note === b.home?.path || b.note === a.home?.path;
const differs = (a: OldTask, b: OldTask) => [...content.filter(field => sorted(a[field]) !== sorted(b[field]) && !(field === "note" && isHome(a, b))), ...(isMoved(a, b) ? ["rank" as const] : [])];
const inside = (one: OldTask) => canonical(content.map(field => one[field]));
const isDone = (one: OldTask) => Number(one.status === "done");
const isSecond = (isMention: boolean, ...signs: readonly (readonly [unknown, unknown])[]) => {
  const others = signs.filter(([a, b]) => a && b && a !== b).length;
  return isMention ? others > 0 : others === signs.length;
};
const madeTwice = (a: OldTask, b: OldTask) => isSecond(a.sourceId !== "" && a.sourceId === b.sourceId, [time(a.createdAt), time(b.createdAt)], [a.createdBy, b.createdBy]);

export const settle = uninterrupted(settleSteps);
export function *settleSteps(pages: readonly OldPage[], logs: OldTasks = { tasks: [], remarks: [] }, earlier?: Earlier): Generator<void, { tasks: OldTask[]; remarks: Remark[] }> {
  const remarks: Remark[] = [...logs.remarks], tasks = new Map<string, OldTask>(), versions = new Map<string, Version[]>(), names: Names = new Map(), ordered = sortPages(pages);
  for (const page of ordered) {
    remarks.push(...page.remarks);
    for (const task of page.tasks) {
      yield;
      if (!versions.has(task.id)) versions.set(task.id, []);
      versions.get(task.id)!.push({ task, isCopy: page.copyOf !== null });
    }
  }
  const journal = new Map(logs.tasks.filter(one => one.kind === "journal" && versions.has(one.id)).map(one => [one.id, one])), gone = new Map(logs.gone?.map(one => [one.id, one]));
  for (const task of logs.tasks) if (!journal.has(task.id)) tasks.set(task.id, task);
  const taken = new Set([...versions.keys(), ...tasks.keys()]), about = (task: OldTask) => ({ ...task.place, id: task.id });
  const compared = (a: string, b: string, task: OldTask) => { if (isZoneDeciding(a, b)) remarks.push({ is: "guess", says: zoneSays, words: `${a}\n${b}`, field: "updatedAt", ...about(task) }); };
  const offer = (kept: OldTask, others: readonly OldTask[], sentence: Remark["says"] = says.other) => {
    const told = new Set<string>();
    for (const other of others) {
      const fields = differs(kept, other), words = JSON.stringify(Object.fromEntries(fields.map(field => [field, other[field]])), null, 2);
      if (!fields.length || told.has(words)) continue;
      told.add(words);
      remarks.push({ is: "version", says: sentence, words, field: fields.join(", "), ...about(other), id: kept.id });
    }
  };
  const isMaker = (id: string, task: OldTask) => {
    const made = earlier?.made(id);
    return !made || !isSecond(task.sourceId !== "", [time(made.at ?? ""), time(task.createdAt)], [made.by?.person, task.createdBy && earlier!.person(task.createdBy)]);
  };
  for (const [id, deletion] of gone) if (!versions.has(id)) {
    if (earlier?.removed) earlier.removed(deletion);
    else remarks.push({ is: "link", says: says.nothing, words: deletion.at, ...deletion.place, id });
  }

  for (const id of [...versions.keys()].sort()) {
    yield;
    const all = versions.get(id)!.sort((a, b) => time(b.task.updatedAt) - time(a.task.updatedAt) || Number(a.isCopy) - Number(b.isCopy) || isDone(a.task) - isDone(b.task) || compare(inside(a.task), inside(b.task)) || compare(a.task.place.path, b.task.place.path) || a.task.place.line - b.task.place.line);
    const stored = tasks.get(id), first = all[0]!.task, home = all.find(one => one.task.home)?.task.home, found = all.map(one => one.task), deletedAt = stored ? stored.deletedAt : gone.get(id)?.at;
    if (deletedAt !== undefined) compared(first.updatedAt, deletedAt, first);
    if (deletedAt !== undefined && time(first.updatedAt) <= time(deletedAt)) {
      const kept: OldTask = { ...stored ?? first, deletedAt, ...(home && { home }) };
      tasks.set(id, kept);
      if (!stored) remarks.push({ is: "decided", says: says.deleted, words: canonical({ title: first.title, description: first.description }), ...about(first) });
      offer(kept, found, says.deleted);
      continue;
    }
    if (stored && deletedAt === undefined) {
      tasks.set(id, home ? { ...stored, home } : stored);
      offer(stored, found);
      continue;
    }
    const kinds: OldTask[][] = [];
    for (const task of found) {
      const same = kinds.find(one => !madeTwice(one[0]!, task));
      if (same) same.push(task); else kinds.push([task]);
    }
    kinds.sort(([a], [b]) => time(a!.createdAt) - time(b!.createdAt) || compare(a!.createdBy, b!.createdBy));
    const holder = kinds.findIndex(([one]) => isMaker(id, one!));
    if (kinds[1]) compared(kinds[0]![0]!.createdAt, kinds[1][0]!.createdAt, first);
    for (const [n, [kept, ...others]] of kinds.entries()) {
      let own = id;
      if (n !== holder) {
        do own = uuidOf(`${own}\0${kept!.owner}`); while (taken.has(own) || !isMaker(own, kept!));
        taken.add(own);
        remarks.push({ is: "decided", says: says.twice, words: kept!.title, ...about(kept!), id: own });
      }
      if (kinds.length > 1 || own !== id) for (const { place: { path } } of [kept!, ...others]) {
        const here = names.get(path) ?? new Map<string, Set<string>>();
        names.set(path, here.set(id, (here.get(id) ?? new Set()).add(own)));
      }
      tasks.set(own, { ...kept!, id: own });
      if (others[0] && others[0].updatedAt !== kept!.updatedAt) compared(kept!.updatedAt, others[0].updatedAt, kept!);
      offer(tasks.get(own)!, others);
    }
    const early = journal.get(id), now = tasks.get(id);
    if (early && now) offer(now, [early]);
    if (stored && now) offer(now, [stored]);
    if (all.every(one => one.isCopy)) remarks.push({ is: "guess", says: says.copy, words: first.title, ...about(first) });
  }
  yield* relate(tasks, ordered, names, remarks);
  return { tasks: [...tasks.values()].sort((a, b) => compare(a.id, b.id)), remarks };
}

type Spot = readonly [OldPage, OldBox];
function *spotsOf(pages: readonly OldPage[]) {
  const spots = new Map<string, Spot[]>();
  for (const page of pages) for (const box of page.boxes) for (const id of box.id ? [box.id] : [box.former, ...box.others]) {
    yield;
    if (!spots.has(id)) spots.set(id, []);
    spots.get(id)!.push([page, box]);
  }
  return (id: string): readonly Spot[] => {
    const all = spots.get(id) ?? [], isSame = (a: OldBox, b: OldBox) => a.title === b.title && a.status === b.status;
    return all.filter(([page, box], at) => page.copyOf === null || !all.some(([other, one], n) => n !== at && (other.copyOf === null || n < at) && isSame(one, box)));
  };
}

function *relate(tasks: Map<string, OldTask>, pages: readonly OldPage[], names: Names, remarks: Remark[]) {
  const spots = yield* spotsOf(pages), owners = new Map<string, Set<string>>(), waiting = [...tasks.keys()];
  for (const here of names.values()) for (const [id, own] of here) owners.set(id, new Set([...owners.get(id) ?? [], ...own]));
  const promote = (id: string, field: string, about: Pick<Remark, "path" | "line" | "endLine" | "id">) => {
    if (tasks.has(id)) return true;
    const [spot, ...others] = spots(id);
    if (spot && !others.length && !spot[1].others.length) {
      const [page, box] = spot, up = box.parent === null ? undefined : page.boxes[box.parent]!, above = up && !up.others.length ? up.id ?? up.former : "";
      const isWithin = above !== "" && promote(above, "parentId", { path: page.path, line: box.line, endLine: box.endLine, id }), whole = page.edition === "team" ? page.tasks.find(one => one.kind === "document") : undefined;
      tasks.set(id, lineTask(page, box, id, isWithin ? above : whole?.id ?? "", remarks));
      waiting.push(id);
      return true;
    }
    remarks.push(spot ? { is: "link", says: says.unclear, words: [spot, ...others].map(([{ path }, box]) => `${path}:${box.line + 1} [${box.mark}] ${box.title}`).join("\n"), field, ...about } : { is: "link", says: says.link, words: id, field, ...about });
    return false;
  };
  for (const at of waiting) {
    yield;
    const task = tasks.get(at)!, about = { ...task.place, id: at };
    const now = (id: string, field: string): readonly string[] => {
      const all = [...names.get(task.place.path)?.get(id) ?? owners.get(id) ?? [id]];
      if (all.length > 1) remarks.push({ is: "link", says: says.both, words: all.join("\n"), field, ...about });
      return all.filter(one => { if (one === at) remarks.push({ is: "decided", says: says.self, words: one, field, ...about }); return one !== at; });
    };
    const links = (field: "blockedBy" | "related") => [...new Set(task[field].flatMap(id => now(id, field)))];
    const next: OldTask = { ...task, parentId: task.parentId ? now(task.parentId, "parentId").toSorted((a, b) => Number(b === task.parentId) - Number(a === task.parentId))[0] ?? "" : "", blockedBy: links("blockedBy"), related: links("related") };
    tasks.set(at, next);
    if (next.deletedAt === undefined) for (const field of ["parentId", "blockedBy", "related"] as const) for (const id of [next[field]].flat()) if (id) promote(id, field, about);
  }
  for (const circle of yield* circlesOf(tasks)) {
    const first = tasks.get(circle[0]!)!;
    remarks.push({ is: "decided", says: says.circle, words: circle.map(id => tasks.get(id)!.title).join("\n"), field: "parentId", ...first.place, id: first.id });
  }
}

export function *circlesOf(tasks: ReadonlyMap<string, Pick<OldTask, "parentId">>): Generator<void, string[][]> {
  const settled = new Set<string>(), circles: string[][] = [];
  for (const id of [...tasks.keys()].sort()) {
    yield;
    const path: string[] = [], on = new Set<string>();
    let at = id;
    while (at && tasks.has(at) && !settled.has(at) && !on.has(at)) { path.push(at); on.add(at); at = tasks.get(at)!.parentId; }
    if (on.has(at)) circles.push(path.slice(path.indexOf(at)).sort());
    for (const one of path) settled.add(one);
  }
  return circles;
}
