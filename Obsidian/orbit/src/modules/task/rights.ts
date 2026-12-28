import { nameOfAssignee, taskRights, tasks, type Assignee, type Status, type StoredAssignee, type Task, type TaskAction, type TaskField, type TaskRole } from "../../contracts/task.ts";
import { Refusal, type By, type Context, type Look, type Stamp } from "../../kernel/index.ts";

export type Who = (id: string, wrote: Pick<Stamp, "device">) => string | null;
type Wrote = (field: TaskField, member?: string) => Pick<Stamp, "device"> | null;
export interface Held {
  readonly askedBy: string | null; readonly acceptor: string | null; readonly madeBy: string | null;
  readonly assignees: readonly Assignee[]; readonly editing: "participants" | "asker" | null; readonly editors: readonly string[];
  readonly submitted?: By | undefined;
  readonly status: Status; readonly archived?: boolean; readonly deleted?: boolean;
}
export function stored(one: Assignee, device: string, who: Who): StoredAssignee {
  const person = who(one.person, { device });
  if (!person) throw denied();
  return person === "me" ? { ...one, person, device } : { ...one, person };
}
const address = (one: StoredAssignee, who: Who, stamp: Pick<Stamp, "device"> | null): Assignee | null => {
  const person = stamp && who(one.person, stamp);
  return !person ? null : one.to === "person" ? { to: "person", person } : { to: "agent", person, agent: one.agent };
};
export function assignments(current: readonly StoredAssignee[], who: Who, wrote: Wrote) {
  const entries = new Map<string, { one: Assignee; raw: StoredAssignee[] }>();
  for (const raw of current) {
    const one = address(raw, who, wrote("assignees", nameOfAssignee(raw)));
    if (!one) continue;
    const key = nameOfAssignee(one), found = entries.get(key);
    if (found) found.raw.push(raw); else entries.set(key, { one, raw: [raw] });
  }
  return {
    visible: [...entries.values()].map(entry => entry.one),
    change(device: string, add: readonly Assignee[] = [], remove: readonly Assignee[] = []) {
      const keys = (items: readonly Assignee[]) => new Map(items.map(item => {
        const one = stored(item, device, who);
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
export function heldOf(row: Task, who: Who, wrote: Wrote): Held {
  const made = row.$.made, resolve = (id: string | null, stamp: Pick<Stamp, "device"> | null) => id && stamp ? who(id, stamp) : null;
  return {
    askedBy: resolve(row.askedBy, wrote("askedBy") ?? made), madeBy: who(made.by.person, made),
    acceptor: resolve(row.acceptor, wrote("acceptor")), assignees: assignments(row.assignees, who, wrote).visible,
    editors: row.editors.flatMap(id => resolve(id, wrote("editors", id)) ?? []), editing: row.editing, status: row.status, archived: row.archived,
  };
}
export const acceptorOf = (task: Pick<Held, "askedBy" | "acceptor" | "madeBy">) => task.acceptor ?? task.askedBy ?? task.madeBy;
export interface Actor { person: string; agent?: string; maintains?: boolean }
export function allows(action: TaskAction, actor: Actor, task: Held, removed: readonly Assignee[] = []): boolean {
  const row = taskRights[action], state = task.deleted ? "deleted" : task.archived ? "archived" : task.status;
  if (!row.from.includes(state) || actor.agent && row.agent === "never") return false;
  const { person, agent } = actor;
  const self = removed.length > 0 && removed.every(one => one.person === person && (!agent || one.to === "agent" && one.agent === agent));
  if (agent && removed.length && !self) return false;
  const roles = new Set<TaskRole>(["member"]);
  if (actor.maintains) roles.add("maintains");
  if ((task.askedBy ?? task.madeBy) === person) roles.add("asked");
  if (task.submitted?.person === person && (!agent || task.submitted.agent?.id === agent)) roles.add("submitted");
  if (agent && action === "pause" && !task.assignees.some(one => one.to === "agent" && one.person === person && one.agent === agent)) return false;
  if (task.madeBy === person) roles.add("made");
  if (acceptorOf(task) === person) roles.add("accepts");
  if (task.assignees.some(one => one.person === person)) roles.add("has");
  if (task.editors.includes(person)) roles.add("editor");
  if (self && roles.has("has")) roles.add("self");
  if (taskRights.policy[task.editing ?? "team"].some(role => roles.has(role))) roles.add("edits");
  return row.roles.some(role => roles.has(role));
}
export type Acceptance = "asked" | "accepted" | "again" | null;
export function concerns(task: Pick<Held, "askedBy" | "madeBy" | "acceptor" | "assignees" | "archived"> & { readonly acceptance: Acceptance }): string[] {
  if (task.archived) return [];
  const people = new Set(task.assignees.map(one => String(one.person))), accepts = acceptorOf(task);
  if (accepts && (task.acceptance === "asked" || task.acceptance === "again" || !people.size)) people.add(accepts);
  return [...people];
}
export const acceptance = (status: Status | null, accepted: boolean | null, since: readonly string[], openBelow = false): Acceptance =>
  status === "in-review" ? "asked" : status !== "done" || !accepted ? null : since.length || openBelow ? "again" : "accepted";

export const denied = () => new Refusal("not-allowed", { en: "You cannot change this task.", zh: "没有权限修改这个任务。" });

export const actorOf = (by: By): Actor => ({ person: by.person, ...(by.agent && { agent: by.agent.id }) });

export function identities(context: Context): Who {
  return (id, { device }) => {
    if (!id.trim() || id === "me" && device !== context.device) return null;
    return context.workspace.kind === "team" || id === context.me ? id : null;
  };
}

export function rights(context: Context, look: Look, by: By, row: Task, deleted = false) {
  const who = identities(context);
  const wrote: Wrote = (field, member) => look.wrote(tasks, row.key, field, member);
  const submitted = row.status === "in-review" ? look.wrote(tasks, row.key, "status")?.by : undefined;
  const held = { ...heldOf(row, who, wrote), deleted, submitted };
  const actor = actorOf(by);
  const may = (action: TaskAction, remove?: readonly Assignee[]) => allows(action, actor, held, remove);
  return { held, may, change: (add?: readonly Assignee[], remove?: readonly Assignee[]) =>
    assignments(row.assignees, who, wrote).change(context.device, add, remove) };
}

export function accepted(row: Task, openBelow: boolean) {
  const question = row.$.open.find(one => one.is === "in-question" && one.field === "accepted");
  return acceptance(row.status, row.accepted || !!question, question?.is === "in-question" ? question.since : [], openBelow);
}
