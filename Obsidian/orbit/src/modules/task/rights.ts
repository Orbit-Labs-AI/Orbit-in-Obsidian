import { noPerson } from "../../contracts/project.ts";
import { nameOfAssignee, restoreTask, solo as soloWords, taskRights, tasks, type Assignee, type StoredAssignee, type Task, type TaskAction, type TaskField, type TaskKey, type TaskRole } from "../../contracts/task.ts";
import { Refusal, type By, type Context, type Look, type LongText, type May, type Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { acceptorOf, address, assigned, heldOf, identities, type Held as HeldBy, type Who, type WroteOf } from "../../shared/held.ts";
import { closed } from "../../shared/tasks.ts";

export interface Held extends HeldBy { readonly submitted?: By | undefined; readonly deleted?: boolean }

export function stored(one: Assignee, device: string, who: Who, solo = false): StoredAssignee {
  const person = who(one.person, { device });
  if (!person) throw solo ? denied() : unknownPerson();
  return solo || person === "me" ? { ...one, person: "me", device } : { ...one, person };
}
export function assignments(current: readonly StoredAssignee[], who: Who, wrote: WroteOf, solo = false) {
  const entries = assigned(current, who, wrote, nameOfAssignee);
  return {
    visible: [...entries.values()].map(entry => entry.one),
    change(device: string, add: readonly Assignee[] = [], remove: readonly Assignee[] = []) {
      const keys = (items: readonly Assignee[]) => new Map(items.map(item => {
        const one = stored(item, device, who, solo);
        return [nameOfAssignee(address(one, who, { device })!), one];
      }));
      const plus = keys(add), minus = keys(remove);
      return {
        add: [...plus].flatMap(([key, one]) => entries.has(key) ? [] : [one]),
        remove: [...minus.keys()].flatMap(key => plus.has(key) ? [] : entries.get(key)?.raw ?? []),
      };
    },
  };
}
export interface Actor { person: string; agent?: string; maintains?: boolean; solo?: boolean }
export function allows(action: TaskAction, actor: Actor, task: Held, removed: readonly Assignee[] = []): boolean {
  const state = task.deleted ? "deleted" : task.archived ? "archived" : task.status;
  return taskRights[action].from.includes(state) && eligible(action, actor, task, removed);
}

export function eligible(action: TaskAction, actor: Actor, task: Held, removed: readonly Assignee[] = []): boolean {
  const row = taskRights[action];
  if (actor.agent && row.agent === "never") return false;
  const { person, agent } = actor;
  const own = removed.length > 0 && removed.every(one => one.person === person && (!agent || one.to === "agent" && one.agent === agent));
  if (agent && removed.length && !own) return false;
  const roles = new Set<TaskRole>(["member"]);
  if (actor.maintains) roles.add("maintains");
  if (actor.solo && !agent) roles.add("solo");
  if ((task.askedBy ?? task.madeBy) === person) roles.add("asked");
  if (task.submitted?.person === person && (!agent || task.submitted.agent?.id === agent)) roles.add("submitted");
  const assigned = task.assignees.some(one => one.person === person && (!agent || one.to === "agent" && one.agent === agent));
  if (agent && action === "pause" && !assigned) return false;
  if (task.madeBy === person) roles.add("made");
  if (!agent && acceptorOf(task) === person) roles.add("accepts");
  if (assigned) roles.add("has");
  if (task.editors.includes(person)) roles.add("editor");
  if (own && roles.has("has")) roles.add("self");
  if (taskRights.policy[task.editing ?? "team"].some(role => roles.has(role))) roles.add("edits");
  return row.roles.some(role => roles.has(role));
}
export const unknownPerson = () => new Refusal("unknown-person", noPerson);
export const denied = () => new Refusal("not-allowed", { en: "You cannot change this task.", zh: "没有权限修改这个任务。" });

export const actorOf = (by: By): Actor => ({ person: by.person, ...(by.agent && { agent: by.agent.id }) });
export const ownAssignees = (assignees: readonly Assignee[], by: By): readonly Assignee[] =>
  assignees.filter(one => one.person === by.person && (!by.agent || one.to === "agent" && one.agent === by.agent.id));

export function rights(context: Context, look: Look, by: By, row: Task, deleted = false) {
  const who = identities(context.workspace.kind, context.me, context.device);
  const wrote: WroteOf = (field, member) => look.wrote(tasks, row.key, field, member);
  const stamp = row.status === "in-review" ? look.wrote(tasks, row.key, "status") : null;
  const author = authorOf(stamp);
  const person = stamp && author ? who(author.person, stamp) : null;
  const submitted = author && person ? { ...author, person } : undefined;
  const held = { ...heldOf(row, who, wrote, nameOfAssignee), deleted, submitted };
  const solo = context.workspace.kind === "solo";
  const owner = solo && by.person === context.me;
  const actor = { ...actorOf(by), maintains: owner, solo: owner };
  const may = (action: TaskAction, remove?: readonly Assignee[]) => allows(action, actor, held, remove);
  const refusal = (action: TaskAction, remove?: readonly Assignee[]) =>
    eligible(action, actor, held, remove) ? new Refusal("unavailable", soloWords.unavailable) : denied();
  return { held, may, refusal, change: (add?: readonly Assignee[], remove?: readonly Assignee[]) =>
    assignments(row.assignees, who, wrote, solo).change(context.device, add, remove) };
}

type Written<T> = T extends LongText ? string : T;
interface KnownTask {
  readonly before: Task;
  readonly wrote: (field: TaskField, member?: string) => Stamp | null;
}
export interface GuardActor extends By {
  readonly device: string;
  readonly maintains: boolean;
  readonly solo: boolean;
}
export type TaskRecordChange = {
  readonly key: TaskKey;
  readonly other: (of: typeof tasks, key: TaskKey) => KnownTask | "new" | null;
  readonly who: (id: By["person"], written: Pick<Stamp, "device"> & { readonly old?: unknown }) => By["person"] | null;
} & (
  | { readonly is: "create"; readonly set: { readonly [F in TaskField]?: Written<Task[F]> } }
  | KnownTask & { readonly is: "delete" | "restore" }
  | KnownTask & { [F in TaskField]: { readonly is: "change"; readonly field: F; readonly old: Task[F]; readonly new: Written<Task[F]> } }[TaskField]
);

const yes: May = { yes: true };
const notYours: May = { yes: false, code: "not-allowed", says: { en: "You cannot change this task.", zh: "没有权限修改这个任务。" } };
const byField = {
  parent: "move", project: "move", assignees: "assign", acceptor: "acceptor", editing: "permission", editors: "permission", askedBy: "permission", accepted: "accept", repeat: "repeat", repeatedFrom: "permission",
} as const satisfies Partial<Record<TaskField, TaskAction>>;
const step = (from: string, to: string): TaskAction => to === "done" ? "finish" : to === "canceled" ? "cancel" : from === "done" || from === "canceled" ? "reopen"
  : to === "in-review" ? "submit" : from === "in-review" ? "send-back" : to === "in-progress" ? "start" : from === "in-progress" && to === "todo" ? "pause" : "update";

export function checkTaskRestoreParent(row: Task, parent: Task | null | undefined, solo: boolean): May {
  if (row.archived || closed(row) || !parent || (!parent.archived && !closed(parent))) return yes;
  const code = parent.archived ? "parent-archived" : "parent-closed";
  const words = solo ? soloWords[code] : restoreTask.refuses![code]!;
  return {
    yes: false, code,
    says: { zh: words.zh.replace("{parent}", () => parent.title), en: words.en.replace("{parent}", () => parent.title) },
  };
}

export function mayChangeTask(change: TaskRecordChange, by: GuardActor): May {
  const { who } = change;
  const actor: Actor = { person: by.person, maintains: by.maintains, solo: by.solo && !by.agent, ...(by.agent && { agent: by.agent.id }) };
  const stood = (wrote: KnownTask["wrote"]): By | undefined => {
    const now = wrote("status"), author = authorOf(now), person = now && author ? who(author.person, now) : null;
    return author && person ? { ...author, person } : undefined;
  };
  const heldBy = ({ before, wrote }: KnownTask): Held => ({ ...heldOf(before, who, wrote, nameOfAssignee), submitted: before.status === "in-review" ? stood(wrote) : undefined });
  const under = (parent: TaskKey | null | undefined): boolean => {
    if (!parent) return true;
    const at = change.other(tasks, parent);
    return at === "new" || at !== null && allows("attach", actor, heldBy(at));
  };
  if (change.is === "create") return under(change.set.parent) ? yes : notYours;
  const { before, wrote } = change, held = heldBy(change);
  const may = (action: TaskAction, removed?: readonly Assignee[]) => eligible(action, actor, held, removed);
  if (change.is !== "change") {
    if (!may(change.is)) return notYours;
    if (change.is === "restore" && !before.archived && !closed(before) && before.parent) {
      const at = change.other(tasks, before.parent);
      if (at && at !== "new") {
        const parentCheck = checkTaskRestoreParent(before, at.before, by.solo);
        if (!parentCheck.yes) return parentCheck;
        if (!eligible("attach", actor, heldBy(at))) return notYours;
      }
    }
    return yes;
  }
  if (change.field === "assignees") {
    const now = new Set(change.new.map(nameOfAssignee)), gone = change.old.filter(one => !now.has(nameOfAssignee(one)));
    const removed = gone.flatMap(one => address(one, who, wrote("assignees", nameOfAssignee(one))) ?? []);
    const only = gone.length > 0 && gone.length === removed.length && change.new.every(one => change.old.some(old => nameOfAssignee(old) === nameOfAssignee(one)));
    if (by.agent && removed.length < gone.length) return notYours;
    return may("assign", removed) || only && may("giveBack", removed) ? yes : notYours;
  }
  if (change.field === "parent" && !under(change.new)) return notYours;
  if (change.field === "archived") return may(change.new ? "archive" : "unarchive") ? yes : notYours;
  const takesBack = (change.field === "status" || change.field === "accepted") && before.status === "done" && !by.agent && acceptorOf(held) === by.person && stood(wrote)?.person === by.person;
  if (takesBack) return yes;
  if (change.field === "accepted" && !change.new) return may("reopen") ? yes : notYours;
  if (change.field === "files" && may("submit")) return yes;
  const action = change.field === "status" ? step(change.old, change.new) : (byField as Partial<Record<TaskField, TaskAction>>)[change.field] ?? "update";
  return may(action) ? yes : notYours;
}
