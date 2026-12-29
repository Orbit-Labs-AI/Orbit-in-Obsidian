import { localRights, type Actor as GuardActor, type Known, type RecordChange } from "../../contracts/access.ts";
import { noPerson } from "../../contracts/project.ts";
import { nameOfAssignee, restoreTask, solo as soloWords, stepBetween, taskRights, tasks, type Assignee, type StoredAssignee, type Task, type TaskAction, type TaskField, type TaskKey, type TaskRole } from "../../contracts/task.ts";
import { Refusal, type By, type Context, type Look, type May } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { accepted, acceptorOf, address, assigned, heldOf, identities, type Held as HeldBy, type Who, type WroteOf } from "../../shared/held.ts";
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
  return eligibleByRole(action, actor, task.editing, () => task, removed);
}

function eligibleByRole(action: TaskAction, actor: Actor, editing: Held["editing"], read: () => Held, removed: readonly Assignee[] = []): boolean {
  const row = taskRights[action];
  if (actor.agent && row.agent === "never") return false;
  const { person, agent } = actor;
  const own = removed.length > 0 && removed.every(one => one.person === person && (!agent || one.to === "agent" && one.agent === agent));
  if (agent && removed.length && !own) return false;
  const roles = new Set<TaskRole>(["member"]);
  if (actor.maintains) roles.add("maintains");
  if (actor.solo && !agent) roles.add("solo");
  const granted = () => row.roles.some(role => role === "edits"
    ? taskRights.policy[editing ?? "team"].some(role => roles.has(role))
    : roles.has(role));
  if ((action === "archive" || action === "delete") && granted()) return true;
  const task = read();
  if ((task.askedBy ?? task.madeBy) === person) roles.add("asked");
  if (task.submitted?.person === person && (!agent || task.submitted.agent?.id === agent)) roles.add("submitted");
  const assigned = task.assignees.some(one => one.person === person && (!agent || one.to === "agent" && one.agent === agent));
  if (agent && action === "pause" && !assigned) return false;
  if (task.madeBy === person) roles.add("made");
  if (!agent && acceptorOf(task) === person) roles.add("accepts");
  if (assigned) roles.add("has");
  if (task.editors.includes(person)) roles.add("editor");
  if (own && roles.has("has")) roles.add("self");
  return granted();
}
export const unknownPerson = () => new Refusal("unknown-person", noPerson);
export const denied = () => new Refusal("not-allowed", { en: "You cannot change this task.", zh: "没有权限修改这个任务。" });

export const actorOf = (by: By): Actor => ({ person: by.person, ...(by.agent && { agent: by.agent.id }) });
export const ownAssignees = (assignees: readonly Assignee[], by: By): readonly Assignee[] =>
  assignees.filter(one => one.person === by.person && (!by.agent || one.to === "agent" && one.agent === by.agent.id));

function authority(by: By, device: string, solo: boolean, maintains: boolean) {
  const who = identities(solo ? "solo" : "team", by.person, device);
  const actor = { ...actorOf(by), maintains, solo };
  const stood = (wrote: KnownTask["wrote"]): By | undefined => {
    const now = wrote("status"), author = authorOf(now), person = now && author ? who(author.person, now, "writer") : null;
    return author && person ? { ...author, person } : undefined;
  };
  const heldBy = ({ before, wrote }: KnownTask): Held => ({
    ...heldOf(before, who, wrote, nameOfAssignee), submitted: before.status === "in-review" ? stood(wrote) : undefined,
  });
  return { who, actor, stood, heldBy };
}

export function rights(context: Context, look: Look, by: By, row: Task, deleted = false) {
  const { solo, maintains } = localRights(context, by);
  const { who, actor, heldBy } = authority(by, context.device, solo, maintains);
  const wrote: KnownTask["wrote"] = (field, member) => look.wrote(tasks, row.key, field, member);
  const held = { ...heldBy({ before: row, wrote }), deleted };
  const may = (action: TaskAction, remove?: readonly Assignee[]) => allows(action, actor, held, remove);
  const refusal = (action: TaskAction, remove?: readonly Assignee[]) =>
    eligible(action, actor, held, remove) ? new Refusal("unavailable", soloWords.unavailable) : denied();
  return { held, may, refusal, change: (add?: readonly Assignee[], remove?: readonly Assignee[]) =>
    assignments(row.assignees, who, wrote, solo).change(context.device, add, remove) };
}

export type { GuardActor };
type KnownTask = Known<typeof tasks>;
export type TaskRecordChange = RecordChange<typeof tasks>;

const yes: May = { yes: true };
const notYours: May = { yes: false, code: "not-allowed", says: { en: "You cannot change this task.", zh: "没有权限修改这个任务。" } };
export function fileRights(context: Context, look: Look, action: "archive" | "delete") {
  const { solo, maintains } = localRights(context, look.by);
  const { actor, heldBy } = authority(look.by, context.device, solo, maintains);
  return (before: Task): May => eligibleByRole(action, actor, before.editing, () => heldBy({
    before, wrote: (field, member) => look.wrote(tasks, before.key, field, member),
  })) ? yes : notYours;
}

const byField = {
  parent: "move", project: "move", assignees: "assign", acceptor: "acceptor", editing: "permission", editors: "permission", askedBy: "permission", accepted: "accept", repeat: "repeat", repeatedFrom: "permission",
} as const satisfies Partial<Record<TaskField, TaskAction>>;

export function checkTaskRestoreParent(row: Task, parent: Task | null | undefined, solo: boolean): May {
  if (row.archived || closed(row) || !parent || (!parent.archived && !closed(parent))) return yes;
  const code = parent.archived ? "parent-archived" : "parent-closed";
  const words = solo ? soloWords[code] : restoreTask.refuses![code]!;
  return {
    yes: false, code,
    says: { zh: words.zh.replace("{parent}", () => parent.title), en: words.en.replace("{parent}", () => parent.title) },
  };
}

export const wasAccepted = (row: Task) => row.status === "done" && accepted(row, false) !== null;

export function mayChangeTask(change: TaskRecordChange, by: GuardActor): May {
  const { who, actor, stood, heldBy } = authority(by, by.device, by.solo, by.maintains);
  const under = (parent: TaskKey | null | undefined): boolean => {
    if (!parent) return true;
    const at = change.other(tasks, parent);
    return at === "new" || (at ? eligible("attach", actor, heldBy(at)) : by.solo);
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
  if (by.agent && (change.field === "status" || change.field === "accepted") && wasAccepted(before)) return notYours;
  if (change.field === "accepted" && !change.new) return may("reopen") ? yes : notYours;
  if (change.field === "files" && may("submit")) return yes;
  const action = change.field === "status" ? stepBetween(change.old, change.new) ?? stepBetween("todo", change.new)! : (byField as Partial<Record<TaskField, TaskAction>>)[change.field] ?? "update";
  return may(action) ? yes : notYours;
}
