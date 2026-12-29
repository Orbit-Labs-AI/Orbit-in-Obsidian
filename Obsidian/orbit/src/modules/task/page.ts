import { watchPoint } from "../../shared/points.ts";
import type { Choice, ItemCode, ItemNow, ItemTool, Line, Mark, Row, Seen, Step, Told } from "../../contracts/detail.ts";
import { act } from "../../contracts/detail.ts";
import { fileRegister, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { archiveFolder, inArchive } from "../../contracts/lifecycle.ts";
import { projects } from "../../contracts/project.ts";
import { clipboard } from "../../contracts/services.ts";
import {
  archiveTask, assignTask, cancelTask, createTask, defaultDue, deleteTask, finishTask, limits, moveTask, reopenTask, restoreTask, skipTask, statuses, steps, submitTask, taskFields, tasks, updateTask,
  type Assignee, type Prerequisite, type Related, type Status, type Task, type TaskAction, type TaskKey,
} from "../../contracts/task.ts";
import type { Face } from "../../contracts/ui.ts";
import type { Day, Key, LongText, Name, Stay, Stop } from "../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt, type AuthorInput } from "../../shared/author.ts";
import { addDays, localDay } from "../../shared/day.ts";
import type { Refusal as GraphRefusal } from "../../shared/graph/relations.ts";
import { noteTitle } from "../../shared/path.ts";
import { rankKey } from "../../shared/rank.ts";
import { holidayWarning, previewRepeat } from "../../shared/days/repeat.ts";
import { closed, stayedInTrash, type TaskIndex } from "../../shared/tasks.ts";
import { accepted, acceptorOf } from "../../shared/held.ts";
import { ownAssignees, rights, whyNotTask } from "./rights.ts";
import { Trash } from "./trash.ts";
import { report } from "./read.ts";
import type { Work } from "./work.ts";

type Index = TaskIndex<Task, Task>;
type Held = ReturnType<typeof rights>;
type Doing = keyof typeof steps;

const seen = ({ key, title, $ }: Task): Seen<TaskKey> => ({ key, title, revision: $.revision });
const inOrder = (rows: readonly Task[]) => rows.map(row => ({ row, at: rankKey(row.rank, row.key) })).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.row.key < b.row.key ? -1 : 1).map(one => one.row);
const ends = <T extends string>(...keys: readonly (T | undefined | null)[]) => keys.filter(key => key !== undefined && key !== null);
const damaged = (row: Task) => row.$.open.some(one => one.is === "unreadable");

const icons = {
  plan: "calendar-plus", start: "play", pause: "pause", submit: "send", finish: "check", accept: "check", "accept-again": "check", "send-back": "undo-2", "put-off": "archive", cancel: "circle-slash", reopen: "rotate-ccw",
} as const satisfies Record<Doing, string>;
const after = {
  plan: statuses.todo, start: statuses["in-progress"], pause: { zh: "已暂停", en: "Paused" }, submit: { zh: "已提交，等待验收", en: "Submitted for acceptance" }, finish: statuses.done, accept: { zh: "已验收", en: "Accepted" }, "accept-again": { zh: "已再次验收", en: "Accepted again" },
  "send-back": { zh: "已退回", en: "Sent back" }, "put-off": { zh: "已放回待规划", en: "Put off" }, cancel: statuses.canceled, reopen: { zh: "已重新打开", en: "Opened again" },
} as const satisfies Record<Doing, Name>;
const inSight: Readonly<Record<Status, readonly Doing[]>> = {
  backlog: ["plan", "start"], todo: ["start", "finish"], "in-progress": ["finish", "submit"], "in-review": ["accept", "send-back"], done: ["accept-again", "reopen"], canceled: ["reopen"],
};
const says = {
  withOne: { zh: "连同 1 个子任务", en: "with 1 subtask" }, with: { zh: "连同 {n} 个子任务", en: "with {n} subtasks" },
  report: { zh: "做了什么，怎么核对", en: "What was done and how to check it" },
  missing: { zh: "还缺什么", en: "What is missing" },
  reason: { zh: "原因", en: "The reason" },
  archive: { zh: "归档", en: "Archive" }, unarchive: { zh: "取消归档", en: "Take out of the archive" },
  delete: { zh: "删除", en: "Delete" }, restore: { zh: "恢复", en: "Restore" },
  giveBack: { zh: "退回分配", en: "Hand back" }, handedBack: { zh: "已退回分配", en: "Handed back" },
  staysOne: { zh: "子任务“{name}”留在上一级", en: "the subtask “{name}” stays, one level up" }, stays: { zh: "{n} 个子任务留在上一级", en: "{n} subtasks stay, one level up" },
  deletedOn: { zh: "{day}删除，这里是它最后的内容。", en: "Deleted: {day}. This is what it said last." }, deletedBy: { zh: "{person} 在{day}删除，这里是它最后的内容。", en: "Deleted by {person}: {day}. This is what it said last." },
  deletedNoDay: { zh: "已删除，这里是它最后的内容。", en: "Deleted. This is what it said last." }, deletedByNoDay: { zh: "{person} 删除，这里是它最后的内容。", en: "Deleted by {person}. This is what it said last." },
  deletedByUnknown: { zh: "未知作者在{day}删除，这里是它最后的内容。", en: "Deleted by unknown: {day}. This is what it said last." }, deletedUnknown: { zh: "未知作者删除，这里是它最后的内容。", en: "Deleted by unknown. This is what it said last." },
  orphan: { zh: "它的上级任务“{name}”已删除，所以它现在在最上层。", en: "Its parent “{name}” was deleted, so it now stands at the top level." }, orphanBelow: { zh: "它的上级任务“{name}”已删除，所以它现在归到“{up}”下面。", en: "Its parent “{name}” was deleted, so it now stands below “{up}”." },
  out: { zh: "移出这个任务", en: "Take it out of this task" }, off: { zh: "移除", en: "Remove" },
  gone: { zh: "已删除的任务", en: "A deleted task" }, away: { zh: "还没到这台设备的内容", en: "Something that isn’t on this device yet" },
  due: { zh: "{day}截止", en: "due {day}" }, finishedOn: { zh: "{day}完成", en: "finished {day}" }, canceledOn: { zh: "{day}取消", en: "canceled {day}" },
  isArchived: { zh: "已归档，不再出现在列表里。", en: "Archived: it no longer stands in the lists." },
  overdue: { zh: "已逾期 {days} 天。", en: "{days} days overdue." }, late: { zh: "已逾期 1 天。", en: "1 day overdue." },
  waits: { zh: "等“{name}”完成后才能继续。", en: "It waits until {name} is finished." },
  waitsMore: { zh: "等“{name}”和另外 {n} 项完成后才能继续。", en: "It waits until {name} and {n} more are finished." },
  until: { zh: "{day}起才能开始。", en: "It can begin on {day}." },
  notHere: { zh: "它等待的内容还没到这台设备。", en: "What it waits for isn’t on this device yet." },
  circle: { zh: "这些任务互相等待，或互相放到了对方下面。改动其中一处就能继续。", en: "These tasks wait for each other, or each was put below the other. Change one of them to go on." },
  yours: { zh: "等你验收。", en: "It waits for you to accept it." }, theirs: { zh: "等待 {person} 验收。", en: "It waits for {person} to accept it." }, unknownAcceptor: { zh: "等待验收，但验收人未知。", en: "It waits for acceptance; the acceptor is unknown." },
  again: { zh: "验收之后又有改动。", en: "It was changed after it was accepted." },
  partial: { zh: "它的一部分改动还没到这台设备。", en: "Some of its changes aren’t on this device yet." },
  broken: { zh: "这台设备读不出它的{fields}，所以只能查看。更新 Orbit 后再打开。", en: "This device can’t read its {fields}, so it can only be looked at. Update Orbit and open it again." },
  archivedNote: { zh: "已归档", en: "Archived" },
  deletedNote: { zh: "已删除的笔记", en: "Deleted note" },
  noteDeleted: { zh: "已删除", en: "Deleted" },
  copySource: { zh: "复制所在笔记链接", en: "Copy link to note line" },
  refuseSelf: { zh: "不能选择任务自身。", en: "A task can’t link to itself." },
  refuseConflicted: { zh: "这个任务有未解决的冲突，请先处理。", en: "This task has an unresolved conflict. Settle it first." },
  refuseFamily: { zh: "上下级任务之间不能这样关联。", en: "Cannot link a parent and its subtask this way." },
  refuseCycle: { zh: "这样会形成循环依赖。", en: "Would close a loop." },
  refuseClosed: { zh: "已关闭的任务不能选作此项。", en: "Closed tasks can’t be chosen here." },
  refuseTooDeep: { zh: "超过最大嵌套层级。", en: "Would exceed the maximum nesting depth." },
} as const satisfies Record<string, Name>;

const goingAlong = (all: readonly Task[]): Pick<Step, "along"> => {
  const n = String(all.length);
  return all.length ? { along: { name: all.length === 1 ? says.withOne : { zh: says.with.zh.replace("{n}", n), en: says.with.en.replace("{n}", n) }, items: all.map(seen) } } : {};
};

function under(index: Index, key: TaskKey, wanted: (row: Task) => boolean): Task[] {
  const found: Task[] = [], met = new Set([key]), below = (at: TaskKey) => inOrder((index.children.get(at) ?? []).map(child => index.rows.get(child)!)).reverse(), next = below(key);
  for (let row = next.pop(); row; row = next.pop()) {
    if (met.has(row.key)) continue;
    met.add(row.key);
    if (wanted(row)) found.push(row);
    next.push(...below(row.key));
  }
  return found;
}

function stepOf(id: Doing, row: Task, index: Index): Step {
  const { key, $: { revision } } = row, only = { tasks: [key] }, item = seen(row), expect = [revision];
  const status = (next: "todo" | "backlog" | "in-progress") => (): ReturnType<typeof act> => act(updateTask, { ...only, status: next }, expect);
  const finishing = (): Partial<Step> & Pick<Step, "act"> => {
    const left = new Set(index.omitted([key])), mine = Boolean(row.$.private);
    return {
      ...goingAlong(under(index, key, one => left.has(one.key) && Boolean(one.$.private) === mine)),
      act: ({ along }) => act(finishTask, { tasks: [key, ...along.map(one => one.key as TaskKey)] }, [revision, ...along.map(one => one.revision)]),
    };
  };
  const how: Record<Doing, () => Partial<Step> & Pick<Step, "act">> = {
    plan: () => ({ act: status("todo") }), start: () => ({ act: status("in-progress") }), pause: () => ({ act: status("todo") }), "put-off": () => ({ act: status("backlog") }),
    finish: finishing, accept: finishing, "accept-again": finishing,
    submit: () => ({ words: { name: says.report }, act: ({ words }) => act(submitTask, { ...only, ...(words && { report: words }) }, expect) }),
    "send-back": () => ({ words: { name: says.missing, needed: true }, act: ({ words }) => act(updateTask, { ...only, status: "in-progress", reason: words }, expect) }),
    cancel: () => ({ words: { name: says.reason }, act: ({ words }) => act(cancelTask, { ...only, ...(words && { reason: words }) }, expect) }),
    reopen: () => ({ act: () => act(reopenTask, only, expect) }),
  };
  const { zh, en } = steps[id];
  return { id, name: { zh, en }, after: after[id], icon: icons[id], item, ...how[id]() };
}

/** Open subtasks go as long as they hang together with the task and Restore can put them back below it; under one that stays, all stay. */
function goingWith(row: Task, index: Index, may: (row: Task, action: TaskAction) => boolean) {
  const along: Task[] = [], stays: Task[] = [], met = new Set([row.key]), next = [row];
  for (let above = next.pop(); above; above = next.pop()) {
    if (above !== row) along.push(above);
    const takes = may(above, "attach"), goes: Task[] = [];
    for (const one of inOrder((index.children.get(above.key) ?? []).map(child => index.rows.get(child)!))) {
      if (met.has(one.key)) continue;
      met.add(one.key);
      (takes && !one.archived && !closed(one) && Boolean(one.$.private) === Boolean(row.$.private) && may(one, "delete") ? goes : stays).push(one);
    }
    next.push(...goes.reverse());
  }
  return { along, stays };
}

function deleting(row: Task, index: Index, may: (row: Task, action: TaskAction) => boolean): Step {
  const { key, $: { revision } } = row, { along, stays } = goingWith(row, index, may);
  return {
    id: "delete", name: says.delete, after: { zh: "已移到回收站", en: "Moved to the trash" }, icon: "trash-2", item: seen(row), rare: true, destroys: true,
    ...stays.length && { says: [{ words: stays.length === 1 ? says.staysOne : says.stays, with: { name: stays[0]!.title, n: stays.length } }] },
    ...goingAlong(along),
    act: ({ along }) => act(deleteTask, { tasks: [key, ...along.map(one => one.key as TaskKey)] }, [revision, ...along.map(one => one.revision)]),
  };
}

const states = (row: Task) => (Object.keys(steps) as Doing[]).filter(id => (steps[id].from as readonly string[]).includes(row.status));

function stepsOf(row: Task, index: Index, held: (row: Task) => Held, solo: boolean, stay: Stay, waits: boolean): Step[] {
  const { key, $: { revision } } = row, only = { tasks: [key] }, item = seen(row), current = held(row), { may } = current;
  const allowed = (step: Step) => {
    const call = step.act({ words: "", along: step.along?.items ?? [] });
    return stay.may(call.by, call.input).yes;
  };
  const own = ownAssignees(current.held.assignees, stay.by);
  const giveBack: Step[] = !solo && !may("assign") && own.length > 0 && may("giveBack", own)
    ? [{ id: "give-back", name: says.giveBack, after: says.handedBack, icon: "user-minus", item, rare: true, act: () => act(assignTask, { tasks: [key], remove: own }, []) }]
    : [];
  const last = may("delete") ? [deleting(row, index, (one, action) => held(one).may(action))] : [];
  if (row.archived) return [...may("unarchive") ? [{ id: "unarchive", name: says.unarchive, after: { zh: "已取消归档", en: "Out of the archive" }, icon: "archive-restore", item, act: () => act(restoreTask, only, [revision]) }] : [], ...giveBack, ...last].filter(allowed);
  const shown = inSight[row.status], place = (id: Doing) => { const at = shown.indexOf(id); return at < 0 ? shown.length : at; };
  const found = states(row).filter(id => may(id) && !(id === "start" && waits && !!stay.by.agent) && !(id === "submit" && ((solo && !stay.by.agent) || row.status === "in-review")) && !(id === "accept-again" && accepted(row, index.openBelow(key)) !== "again"));
  const all: Step[] = found.sort((a, b) => place(a) - place(b)).map(id => ({ ...stepOf(id, row, index), ...(!shown.includes(id) && { rare: true as const }) }));
  if (row.repeat && may("cancel")) all.push({
    id: "skip", name: { zh: "跳过本次", en: "Skip this occurrence" }, after: { zh: "已跳过本次", en: "Occurrence skipped" }, icon: "skip-forward", item, rare: true,
    act: () => act(skipTask, only, [revision]),
  });
  if (may("archive")) {
    all.push({
      id: "archive", name: says.archive, after: { zh: "已归档", en: "Archived" }, icon: "archive", item, rare: true, ...goingAlong(under(index, key, one => !one.archived && Boolean(one.$.private) === Boolean(row.$.private))),
      act: ({ along }) => act(archiveTask, { tasks: [key, ...along.map(one => one.key as TaskKey)] }, [revision, ...along.map(one => one.revision)]),
    });
  }
  return [...all, ...giveBack, ...last].filter(allowed);
}

function restoring(row: Task, trash: Trash, stay: Stay): Step[] {
  if (!trash.may(row)) return [];
  const { along, stays } = trash.plan(row), left = stays.length ? stayedInTrash(stays).names : null;
  return [{
    id: "restore", name: says.restore, icon: "archive-restore", item: seen(row), after: { zh: "已恢复", en: "Restored" }, ...goingAlong(along),
    ...left && { says: [{ words: { zh: "{names}留在回收站", en: "{names} stayed in the trash" }, with: { names: stay.say(left) } }] },
    act: () => act(restoreTask, { tasks: [row.key, ...along.map(one => one.key)] }, [row, ...along].map(one => one.$.revision)),
  }];
}

function nextOf(row: Task, { held }: Held, solo: boolean, me: string, waits: boolean, again: boolean): string | undefined {
  const mine = solo || acceptorOf(held) === me, his = held.assignees.length ? held.assignees.some(one => one.to === "person" && one.person === me) : mine;
  if (row.status === "in-review") return mine ? "accept" : undefined;
  if (row.status === "done") return mine && again ? "accept-again" : undefined;
  if (!his || waits || row.status === "canceled") return undefined;
  return row.status === "in-progress" ? mine ? "finish" : "submit" : "start";
}

const actionOf: Readonly<Record<string, TaskAction>> = {
  title: "update", description: "update", due: "update", priority: "update", tags: "update", start: "update", estimate: "update", repeat: "repeat", prerequisites: "update", related: "update", files: "update",
  project: "move", parent: "move", assignees: "assign", acceptor: "acceptor", editing: "permission", editors: "permission", subtasks: "attach",
};
const daysBetween = (from: Day, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function linesOf(row: Task, index: Index, work: Work, held: Held, me: string, overdue: boolean, again: boolean): Line[] {
  const lines: Line[] = [], waits = closed(row) ? [] : index.waiting(row.key), solo = work.context.workspace.kind === "solo";
  if (row.archived) lines.push({ words: says.isArchived });
  const above = index.goneAbove(row.key), up = index.parents(row.key).at(-1);
  if (above) lines.push({ words: up ? says.orphanBelow : says.orphan, with: { name: { item: above.key, title: above.title }, ...up && { up: index.rows.get(up)!.title } } });
  if (index.circles.has(row.key) || waits.some(one => one.on === "circle") || waits.length > 0 && index.graph.task(row.key)?.issues.some(one => one.code === "cycle")) lines.push({ tone: "warn", words: says.circle });
  if (overdue) { const days = daysBetween(row.due!, work.today); lines.push({ tone: "crit", words: days === 1 ? says.late : says.overdue, with: { days } }); }
  const named = waits.filter(one => one.on === "prerequisite"), first = named[0];
  if (first) {
    const name = { item: first.key, title: first.title };
    lines.push({ tone: "warn", words: named.length === 1 ? says.waits : says.waitsMore, with: { name, n: named.length - 1 } });
  } else if (waits.some(one => one.on === "not-here")) lines.push({ tone: "warn", words: says.notHere });
  const start = waits.find(one => one.on === "start");
  if (start) lines.push({ words: says.until, with: { day: { day: start.day } } });
  if (row.status === "in-review") {
    const acceptor = acceptorOf(held.held);
    if (solo || acceptor === me) lines.push({ words: says.yours });
    else if (acceptor) lines.push({ words: says.theirs, with: { person: { person: acceptor } } });
    else lines.push({ words: says.unknownAcceptor });
  }
  if (again) lines.push({ tone: "warn", words: says.again });
  if (row.$.open.some(one => one.is === "incomplete")) lines.push({ words: says.partial });
  if (!closed(row) && row.repeat?.rule.onNonWorking && row.repeat.rule.onNonWorking !== "none") {
    const warning = holidayWarning(previewRepeat(row.repeat, row.due, work.today).missingYears);
    if (warning) lines.push({ words: warning });
  }
  return lines;
}

class Source {
  readonly stay: Stay;
  readonly work: Work;
  readonly #shows = new Set<() => void>();
  #stops: readonly Stop[] = [];
  #index: Index | undefined;

  constructor(work: Work, stay: Stay) { this.work = work; this.stay = stay; }

  get index() { return this.#index ??= this.work.index(this.stay); }

  once<T>(run: () => T): T {
    if (this.#shows.size) return run();
    try { return run(); } finally { this.#index = undefined; }
  }

  follow(show: () => void): Stop {
    this.#shows.add(show);
    if (this.#shows.size > 1) show();
    else {
      const tell = () => { this.#index = undefined; for (const each of [...this.#shows]) each(); };
      const stops: Stop[] = [this.stay.live(tasks, {}, tell), this.stay.live(projects, {}, tell), this.stay.rights(tell), this.work.sources.watch(this.stay, tell)];
      try { stops.push(this.stay.live(registeredFiles, {}, tell)); } catch {}
      if (typeof this.stay.on === "function") this.stay.on(identityChanged, tell);
      if (this.#register) stops.push(this.#register.watch(tell));
      this.#stops = stops;
    }
    return () => {
      if (!this.#shows.delete(show) || this.#shows.size) return;
      for (const stop of this.#stops) stop();
      this.#stopRegister?.();
      this.#stopRegister = undefined;
      this.#stops = [];
      this.#index = undefined;
    };
  }

  #identity: IdentityReads | undefined;
  #register: FileRegister | undefined;
  #stopRegister: Stop | undefined;
  setIdentity(identity: IdentityReads | undefined) {
    if (this.#identity === identity) return;
    this.#identity = identity;
    this.#index = undefined;
    for (const each of [...this.#shows]) each();
  }
  setRegister(register: FileRegister | undefined) {
    if (this.#register === register) return;
    this.#stopRegister?.();
    this.#stopRegister = undefined;
    this.#register = register;
    const tell = () => { this.#index = undefined; for (const each of [...this.#shows]) each(); };
    if (register && this.#shows.size) this.#stopRegister = register.watch(tell);
    tell();
  }
  archiveDir(): string {
    try { return this.stay.setting(archiveFolder) ?? archiveFolder.normal; } catch { return archiveFolder.normal; }
  }
  fileInfo(key: FileKey): { readonly state: "here" | "deleted" | "away"; readonly path: string | null } {
    if (this.#register) {
      const about = this.#register.about(key, this.stay);
      if (about.is === "here") return { state: "here", path: about.path };
      if (about.is === "deleted") return { state: "deleted", path: about.path };
      return { state: "away", path: null };
    }
    try {
      const rec = this.stay.get(registeredFiles, key);
      if (rec) return { state: rec.gone ? "deleted" : "here", path: rec.path || rec.missingAt || null };
    } catch {}
    const named = this.stay.nameOf(key);
    return named && named !== key ? { state: "here", path: named } : { state: "away", path: null };
  }
  named(input: AuthorInput) {
    return nameAuthor(input, {
      me: this.stay.me,
      workspace: this.stay.workspace.kind,
      device: this.work.context.device,
      identity: this.#identity,
      nameOf: id => this.stay.nameOf(id),
    });
  }
  authorText(input: AuthorInput): string {
    const [zh, en] = authorLabel(this.named(input));
    return this.stay.say({ zh, en });
  }
  find(key: TaskKey) { return this.stay.get(tasks, key) ? this.index.rows.get(key) : this.work.deleted(this.stay, key); }
  name(project: Key<"project"> | null) { return project && this.stay.get(projects, project)?.name; }
  held(row: Task) { return rights(this.work.context, this.stay, this.stay.by, row); }

  now(key: TaskKey, text: { readonly text: string; readonly revision: Task["$"]["revision"] } | undefined): ItemNow {
    const { index, stay, work } = this, row = this.find(key);
    if (!row) { const fate = stay.fate(tasks, key); return { fate: fate === "on-its-way" ? fate : "unknown" }; }
    const held = this.held(row), solo = work.context.workspace.kind === "solo", project = index.project(key), projectName = this.name(project);
    const overdue = !closed(row) && !!row.due && row.due < work.today, again = accepted(row, index.openBelow(key)) === "again", waits = index.waiting(key).length > 0;
    const { title, status, due, priority, tags, start, estimate, prerequisites, related, editing } = row;
    const closedAt = closed(row) ? writtenAt(stay.wrote(tasks, key, "status")) : null, closedDay = closedAt ? localDay(closedAt) as Day : null;
    const copyProject = row.project && stay.get(projects, row.project);
    const shown = {
      ...(row.$.private && { private: true as const }),
      ...(!solo && !row.$.private && index.rows.has(key) && stay.may(createTask).yes && {
        privateCopy: {
          act: () => act(createTask, {
            title: row.title, private: true,
            ...(text?.text && { description: text.text }),
            status: row.status === "backlog" || row.status === "in-progress" ? row.status : "todo",
            priority: row.priority, ...(row.tags.length && { tags: [...row.tags] }),
            ...(copyProject && !copyProject.archived && { project: copyProject.key }),
            ...(row.start !== null && { start: row.start }), due: row.due,
            ...(row.estimate !== null && { estimate: row.estimate }),
            ...(row.repeat && { repeat: { rule: row.repeat.rule, from: row.repeat.from } }),
          }, []),
          made: (out: unknown) => (out as { readonly tasks: readonly TaskKey[] }).tasks[0]!,
        },
      }),
      item: seen(row), texts: text ? { description: text } : {},
      values: {
        title, project: row.project, parent: row.parent, assignees: held.held.assignees, due, finished: status === "done" ? closedDay : null, canceled: status === "canceled" ? closedDay : null, closed: closed(row) || null, priority: priority === "none" ? null : priority, tags, start, estimate, repeat: row.repeat,
        prerequisites, related, askedBy: held.held.askedBy, acceptor: acceptorOf(held.held), editing, editors: held.held.editors, description: (row.description as LongText).length > 0,
      },
      path: [...projectName ? [{ title: projectName }] : [], ...index.parents(key).map(at => ({ title: index.rows.get(at)!.title, item: at }))],
      state: { words: statuses[status], mark: overdue ? "overdue" as Mark : waits && !closed(row) && status !== "in-review" ? "waiting" as Mark : status },
    };
    if (!index.rows.has(key)) {
      const by = authorOf(row.$.last), at = writtenAt(row.$.last), day = at ? { day: localDay(at) as Day } : undefined;
      const who = by?.agent
        ? this.authorText(row.$.last)
        : solo
          ? (by && this.named(row.$.last).otherDevice ? this.authorText(row.$.last) : undefined)
          : by ? { person: by.person } : undefined;
      const line: Line = day
        ? { words: who ? says.deletedBy : !solo && !by ? says.deletedByUnknown : says.deletedOn, with: { day, ...who && { person: who } } }
        : { words: who ? says.deletedByNoDay : !solo && !by ? says.deletedUnknown : says.deletedNoDay, with: { ...who && { person: who } } };
      return { ...shown, fate: "deleted", steps: restoring(row, new Trash(work, stay, work.context.deletedOf(tasks)), stay), lines: [line] };
    }
    const unreadable = row.$.open.flatMap(one => one.is === "unreadable" ? [one.field] : []);
    if (unreadable.length) {
      const names = unreadable.map(field => (taskFields as Record<string, Name>)[field] ?? { zh: field, en: field });
      return { ...shown, fate: "damaged", lines: [{ tone: "crit", words: says.broken, with: { fields: stay.say({ zh: names.map(one => one.zh).join("、"), en: names.map(one => one.en).join(", ") }) } }] };
    }
    const all = stepsOf(row, index, one => one === row ? held : this.held(one), solo, stay, waits), next = nextOf(row, held, solo, stay.me, waits, again);
    const mayNot: string[] = [], whyNot: Record<string, Name> = {};
    for (const [fieldName, action] of Object.entries(actionOf)) {
      if (!held.may(action)) {
        mayNot.push(fieldName);
        whyNot[fieldName] = whyNotTask(action, row, held.held, solo, id => this.authorText({ person: id }));
      }
    }
    const tools: ItemTool[] = [];
    if (row.home && !row.$.private && work.context.has(clipboard)) {
      const info = this.fileInfo(row.home.file);
      if (info.state === "here" && info.path) {
        const at = row.home.at, path = info.path;
        const vault = encodeURIComponent(work.context.workspace.name);
        const fileTarget = encodeURIComponent(at.startsWith("^") ? `${path}#${at}` : path);
        const link = `obsidian://open?vault=${vault}&file=${fileTarget}`;
        tools.push({ id: "task.copy-source-link", icon: "link-2", name: says.copySource, run: () => work.context.use(clipboard).write({ text: link }) });
      }
    }
    return {
      ...shown, ...(tools.length && { tools }), fate: "here", steps: all, lines: linesOf(row, index, work, held, stay.me, overdue, again), open: row.$.open,
      ...(next && all.some(step => step.id === next) && { next }), mayNot, ...(mayNot.length && { whyNot }),
    };
  }

  row(key: TaskKey, more: Partial<Row> = {}, page?: TaskKey, readOnly = false): Row {
    const { index, stay } = this, row = stay.get(tasks, key) && index.rows.get(key), known = new Set(page && [page, ...index.parents(page)]);
    if (!row) return { key, title: stay.say(this.work.deleted(stay, key) ? says.gone : says.away), ...more };
    const { may } = this.held(row), { title, status, rank, due } = row, id = status === "done" ? "reopen" : status === "in-review" ? "accept" : "finish";
    return {
      key, title, item: seen(row), mark: status !== "in-review" && index.waiting(key).some(one => !("through" in one && one.through && known.has(one.through as TaskKey))) ? "waiting" : status, rank, ...(closed(row) && { over: true }),
      ...(closed(row) ? (() => { const at = writtenAt(stay.wrote(tasks, key, "status")); return at ? { under: { words: status === "done" ? says.finishedOn : says.canceledOn, with: { day: { day: localDay(at) as Day } } } } : {}; })() : due ? { under: { words: says.due, with: { day: { day: due } } } } : {}),
      ...(!readOnly && status !== "canceled" && !row.archived && { tick: { done: status === "done", ...(!damaged(row) && may(id) && { step: stepOf(id, row, index) }) } }), ...more,
    };
  }

  other(key: Prerequisite | Related, more: Partial<Row>, readOnly = false): Row {
    if (key.startsWith("task:")) return this.row(key as TaskKey, more, undefined, readOnly);
    const found = this.work.other(key, this.stay), title = found?.title || this.work.sources.address(key);
    return { key, title: title ?? this.stay.say(says.away), ...(title && { to: key }), ...(found && found.state !== "open" && { over: true, mark: found.state === "finished" ? "done" : "canceled" }), ...more };
  }

  fileRow(key: FileKey, more: Partial<Row>): Row {
    const info = this.fileInfo(key);
    if (info.state === "here" && info.path) {
      const archived = inArchive(info.path, this.archiveDir()), slash = info.path.lastIndexOf("/"), folder = slash > 0 ? info.path.slice(0, slash) : "";
      return {
        key, title: noteTitle(info.path), path: info.path,
        ...(archived ? { mark: "canceled" as Mark, under: { words: says.archivedNote } } : folder ? { under: { words: { zh: folder, en: folder } } } : {}),
        ...more,
      };
    }
    if (info.state === "deleted") {
      return {
        key, title: info.path ? noteTitle(info.path) : this.stay.say(says.deletedNote),
        over: true, mark: "canceled", under: { words: says.noteDeleted }, ...more,
      };
    }
    return { key, title: this.stay.say(says.away), ...more };
  }
}

export function page(work: Work): ItemCode {
  let identityNow: IdentityReads | undefined;
  let registerNow: FileRegister | undefined;
  const sources = new WeakMap<Stay, Source>();
  watchPoint(work.context, identityReads, identity => { identityNow = identity; });
  watchPoint(work.context, fileRegister, reg => { registerNow = reg; });
  const of = (stay: Stay) => {
    let source = sources.get(stay);
    if (!source) {
      const made = source = new Source(work, stay);
      made.setIdentity(identityNow);
      made.setRegister(registerNow);
      sources.set(stay, made);
      if (typeof stay.items === "function") {
        watchPoint(stay, identityReads, identity => { made.setIdentity(identity); });
        watchPoint(stay, fileRegister, reg => { made.setRegister(reg); });
      }
    }
    return source;
  };
  const rows = (draw: (row: Task, source: Source, readOnly: boolean) => readonly Row[]) => ({
    rows: (item: Key, stay: Stay, show: (rows: readonly Row[]) => void) => {
      const source = of(stay);
      let last = "";
      return source.follow(() => {
        const row = source.index.rows.get(item as TaskKey), next = row ? draw(row, source, damaged(row)) : [], now = JSON.stringify(next, (name, value) => name === "act" ? undefined : value);
        if (now === last) return;
        last = now;
        show(next);
      });
    },
  });
  const conflicted = (row: Task) => damaged(row) || row.$.open.some(one => one.is === "other-value");
  const subtreeDepth = (index: Index, key: TaskKey, met = new Set<TaskKey>()): number => {
    if (met.has(key)) return 0;
    met.add(key);
    let best = 0;
    for (const child of index.children.get(key) ?? []) best = Math.max(best, 1 + subtreeDepth(index, child, met));
    return best;
  };
  const explainGraph = (refusal: GraphRefusal, source: Source): Name => {
    if (refusal.code === "self") return says.refuseSelf;
    if (refusal.code === "conflicted") return says.refuseConflicted;
    if (refusal.code === "family") return says.refuseFamily;
    if (refusal.code === "cycle") {
      const visible = refusal.path.length > 1 && refusal.path.every(id => source.index.rows.has(id as TaskKey));
      if (visible) {
        const chain = refusal.path.map(id => source.index.rows.get(id as TaskKey)!.title).join(" → ");
        return { zh: `会形成循环：${chain}`, en: `Would close a loop: ${chain}` };
      }
      return says.refuseCycle;
    }
    return says.refuseCycle;
  };
  const taskChoice = (source: Source, row: Task, refused?: Name): Choice => ({
    value: seen(row), title: row.title, mark: row.status,
    ...(source.index.parents(row.key).length && { under: source.index.parents(row.key).map(key => source.index.rows.get(key)!.title).join(" › ") }),
    ...(refused && { refused }),
  });
  const orderedChoices = (all: readonly Choice[]): Choice[] => [...all.filter(one => !one.refused), ...all.filter(one => one.refused)];
  const known = (source: Source, solo: boolean): Assignee[] => {
    const found = new Map<string, Assignee>();
    const add = (one: Assignee) => { if (!(solo && one.to === "person")) found.set(JSON.stringify(one), one); };
    if (!solo) add({ to: "person", person: source.stay.me });
    for (const row of source.index.rows.values()) for (const one of source.held(row).held.assignees) add(one);
    return [...found.values()];
  };
  const sayAuthor = (input: AuthorInput, stay: Stay): string => {
    const [zh, en] = authorLabel(nameAuthor(input, {
      me: stay.me,
      workspace: stay.workspace.kind,
      device: work.context.device,
      identity: identityNow,
      nameOf: id => stay.nameOf(id),
    }));
    return stay.say({ zh, en });
  };
  const nameOf = (of: string, value: unknown, stay: Stay): string => {
    if (of === "project") return stay.get(projects, value as Key<"project">)?.name ?? stay.say(says.away);
    if (of === "parent") return stay.get(tasks, value as TaskKey)?.title ?? stay.say(says.away);
    if (of === "assignees") {
      const one = value as Assignee;
      return one.to === "agent"
        ? sayAuthor({ person: one.person, agent: one.agent }, stay)
        : sayAuthor({ person: one.person }, stay);
    }
    if (of === "person" || of === "askedBy" || of === "acceptor" || of === "editors") {
      return sayAuthor({ person: String(value) }, stay);
    }
    return String(value);
  };

  return {
    now(item, stay) { const source = of(stay); return source.once(() => source.now(item as TaskKey, undefined)); },
    report: (item, stay) => report(work, item, stay),
    watch(item, stay, show) {
      const key = item as TaskKey, source = of(stay);
      let text: { readonly text: string; readonly revision: Task["$"]["revision"] } | undefined, last = "", asked = "", over = false;
      const tell = () => {
        if (over) return;
        const row = source.find(key);
        if (row && row.$.revision !== text?.revision) {
          if ((row.description as LongText).length === 0) text = { text: "", revision: row.$.revision };
          else if (asked !== row.$.revision) {
            asked = row.$.revision;
            void stay.text(tasks, key, "description").then(found => { if (found.revision === asked) { text = { text: found.text, revision: found.revision }; tell(); } });
          }
        }
        const now = source.now(key, text), sign = JSON.stringify(now, (name, value) => name === "act" ? undefined : value);
        if (sign === last) return;
        last = sign;
        show(now);
      };
      const stop = source.follow(tell);
      return () => { over = true; stop(); };
    },
    parts: {
      subtasks: rows((row, source, readOnly) => inOrder((source.index.children.get(row.key) ?? []).map(key => source.index.rows.get(key)!)).map(child =>
        source.row(child.key, !readOnly && !damaged(child) && source.held(child).may("move") ? { remove: { name: says.out, act: act(moveTask, { tasks: [child.key], parent: null }, [child.$.revision]) } } : {}, row.key, readOnly))),
      prerequisites: rows((row, source, readOnly) => row.prerequisites.map(key => source.other(key, !readOnly && source.held(row).may("update") ? { remove: { name: says.off, act: act(updateTask, { tasks: [row.key], set: { prerequisites: { remove: [key] } } }, []) } } : {}, readOnly))),
      dependents: rows((row, source, readOnly) => (source.index.dependents.get(row.key) ?? []).map(key => source.row(key, {}, undefined, readOnly))),
      related: rows((row, source, readOnly) => ends(...source.index.related.get(row.key) ?? []).map(key => source.other(key as Related, !readOnly && source.held(row).may("update") ? { remove: { name: says.off, act: act(updateTask, { tasks: [row.key], set: { related: { remove: [key as Related] } } }, []) } } : {}, readOnly))),
      files: {
        ...rows((row, source, readOnly) => row.files.map(key => source.fileRow(key, !readOnly && source.held(row).may("update") ? { remove: { name: says.off, act: act(updateTask, { tasks: [row.key], set: { files: { remove: [key] } } }, [row.$.revision]) } } : {}))),
        notes(item, stay) {
          const source = of(stay), folder = source.archiveDir();
          const current = () => source.once(() => source.index.rows.get(item as TaskKey)?.files ?? []);
          return {
            linked: () => current().flatMap(key => { const info = source.fileInfo(key); return info.path ? [info.path] : []; }),
            archived: path => inArchive(path, folder),
            most: Math.max(0, limits.members - current().length),
          };
        },
      },
    },
    hasPrivate: stay => [...stay.all(tasks)].some(row => row.$.private) || [...work.context.deletedOf(tasks)].some(row => row.$.private && Boolean(work.deleted(stay, row.key))),
    isPrivate: (item, stay) => stay.get(tasks, item as TaskKey)?.$.private === true,
    choices(name, item, stay, values) {
      const source = of(stay);
      return source.once(() => {
        const row = item ? source.index.rows.get(item as TaskKey) : undefined, solo = work.context.workspace.kind === "solo";
        const parentPrivate = typeof values?.["parent"] === "string" && stay.get(tasks, values["parent"] as TaskKey)?.$.private === true;
        const isPrivate = row ? Boolean(row.$.private) : values?.["private"] === true || parentPrivate;
        const allTasks = [...source.index.rows.values()].filter(one => !one.archived);
        const relations = source.index.graph.relations;
        const faceOf = (one: Assignee): Face => one.to === "agent"
          ? { kind: "agent", ...(one.person !== stay.me && { of: sayAuthor({ person: one.person }, stay) }) }
          : { kind: one.person === stay.me ? "me" : "person" };
        if (name === "project") return [...stay.all(projects, isPrivate ? undefined : "shared")].filter(one => !one.archived).map(one => ({ value: one.key, title: one.name }));
        if (name === "parent") {
          const myDepth = item ? subtreeDepth(source.index, item as TaskKey) : 0;
          return orderedChoices(allTasks.filter(one => isPrivate || !one.$.private).map(one => {
            let refused: Name | undefined;
            if (one.key === item) refused = says.refuseSelf;
            else if (closed(one)) refused = says.refuseClosed;
            else if (conflicted(one) || (row && conflicted(row))) refused = says.refuseConflicted;
            else if (item) {
              const bad = relations.refusal("parent", one.key, item);
              if (bad) refused = explainGraph(bad, source);
              else if (source.index.parents(one.key).length + 1 + myDepth >= limits.levels) refused = says.refuseTooDeep;
            }
            const choice = taskChoice(source, one, refused);
            return { ...choice, value: one.key };
          }));
        }
        if (name === "subtasks") {
          const parentDepth = item ? source.index.parents(item as TaskKey).length : 0;
          return orderedChoices(allTasks.filter(one => one.parent !== item && (!isPrivate || Boolean(one.$.private))).map(one => {
            let refused: Name | undefined;
            if (one.key === item) refused = says.refuseSelf;
            else if (conflicted(one) || (row && conflicted(row))) refused = says.refuseConflicted;
            else if (!source.held(one).may("move")) refused = whyNotTask("move", one, source.held(one).held, solo, id => source.authorText({ person: id }));
            else if (item) {
              const bad = relations.refusal("parent", item, one.key);
              if (bad) refused = explainGraph(bad, source);
              else if (parentDepth + 1 + subtreeDepth(source.index, one.key) >= limits.levels) refused = says.refuseTooDeep;
            }
            return taskChoice(source, one, refused);
          }));
        }
        if (name === "prerequisites") {
          return orderedChoices(allTasks.filter(one => !row?.prerequisites.includes(one.key) && (isPrivate || !one.$.private)).map(one => {
            let refused: Name | undefined;
            if (one.key === item) refused = says.refuseSelf;
            else if (closed(one)) refused = says.refuseClosed;
            else if (conflicted(one) || (row && conflicted(row))) refused = says.refuseConflicted;
            else if (item) {
              const bad = relations.refusal("blocks", one.key, item);
              if (bad) refused = explainGraph(bad, source);
            }
            return taskChoice(source, one, refused);
          }));
        }
        if (name === "related") {
          return orderedChoices(allTasks.filter(one => one.key !== item && !source.index.related.get(item as TaskKey)?.has(one.key) && (isPrivate || !one.$.private)).map(one => {
            const refused = conflicted(one) || (row && conflicted(row)) ? says.refuseConflicted : undefined;
            return taskChoice(source, one, refused);
          }));
        }
        if (name === "tags") return [...new Set([...source.index.rows.values()].flatMap(one => one.tags))].sort().map(value => ({ value, title: value }));
        if (name === "assignees") return known(source, solo).map(value => ({ value, title: nameOf("assignees", value, stay), face: faceOf(value) }));
        return known(source, false).filter(one => one.to === "person").map(one => ({ value: one.person, title: nameOf("person", one.person, stay), face: faceOf(one) }));
      });
    },
    nameOf,
    begins(stay, known) {
      if (known?.["parent"]) return {};
      const days = stay.setting(defaultDue);
      return days > 0 ? { due: addDays(work.today, days) } : {};
    },
  };
}
