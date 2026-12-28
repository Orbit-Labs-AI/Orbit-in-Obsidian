import { noPerson } from "../../contracts/project.ts";
import { nameOfAssignee, solo as soloWords, taskRights, tasks, type Assignee, type StoredAssignee, type Task, type TaskAction, type TaskRole } from "../../contracts/task.ts";
import { Refusal, type By, type Context, type Look } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { acceptorOf, address, assigned, heldOf, identities, type Held as HeldBy, type Who, type WroteOf } from "../../shared/held.ts";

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
