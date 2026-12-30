import type { IdentityReads } from "../contracts/identity.ts";
import type { Assignee, Status, StoredAssignee, Task, TaskField } from "../contracts/task.ts";
import { authorOf, type Stamped } from "./author.ts";

export type Wrote = Stamped & { readonly device: string | null };
export function madeBy(stamp: Wrote, by: { readonly person: string; readonly device: string; readonly solo: boolean }): boolean {
  return !!stamp.by && identities(by.solo ? "solo" : "team", by.person, by.device)(stamp.by.person, stamp) === by.person;
}

export type Who = (id: string, wrote: Wrote, role?: "writer" | "address") => string | null;
export type WroteOf = (field: TaskField, member?: string) => Wrote | null;
export type NameOf = (one: StoredAssignee) => string;
export type Acceptance = "asked" | "accepted" | "again" | null;
export interface Held {
  readonly askedBy: string | null; readonly acceptor: string | null; readonly madeBy: string | null;
  readonly assignees: readonly Assignee[]; readonly editing: "participants" | "asker" | null; readonly editors: readonly string[];
  readonly status: Status; readonly archived?: boolean;
}

export const address = (one: StoredAssignee, who: Who, wrote: Wrote | null): Assignee | null => {
  const person = wrote && who(one.person, wrote, "address");
  return !person ? null : one.to === "person" ? { to: "person", person } : { to: "agent", person, agent: one.agent };
};

export function assigned(current: readonly StoredAssignee[], who: Who, wrote: WroteOf, nameOf: NameOf) {
  const entries = new Map<string, { one: Assignee; raw: StoredAssignee[] }>();
  for (const raw of current) {
    const one = address(raw, who, wrote("assignees", nameOf(raw)));
    if (!one) continue;
    const key = nameOf(one), found = entries.get(key);
    if (found) found.raw.push(raw); else entries.set(key, { one, raw: [raw] });
  }
  return entries;
}

export function heldOf(row: Task, who: Who, wrote: WroteOf, nameOf: NameOf): Held {
  const made = row.$.made, maker = authorOf(made), resolve = (id: string | null, by: Wrote | null, role?: "address") => id && by ? who(id, by, role) : null;
  return {
    askedBy: resolve(row.askedBy, wrote("askedBy") ?? made),
    madeBy: row.repeatedFrom ? resolve(row.repeatedFrom.maker, wrote("repeatedFrom")) : maker ? who(maker.person, made, "writer") : null,
    acceptor: resolve(row.acceptor, wrote("acceptor"), "address"), assignees: [...assigned(row.assignees, who, wrote, nameOf).values()].map(entry => entry.one),
    editors: row.editors.flatMap(id => resolve(id, wrote("editors", id)) ?? []), editing: row.editing, status: row.status, archived: row.archived,
  };
}

export const acceptorOf = (task: Pick<Held, "askedBy" | "acceptor" | "madeBy">) => task.acceptor ?? task.askedBy ?? task.madeBy;

export function concerns(task: Pick<Held, "askedBy" | "madeBy" | "acceptor" | "assignees" | "archived"> & { readonly acceptance: Acceptance }): string[] {
  if (task.archived) return [];
  const people = new Set(task.assignees.map(one => String(one.person))), accepts = acceptorOf(task);
  if (accepts && (task.acceptance === "asked" || task.acceptance === "again" || !people.size)) people.add(accepts);
  return [...people];
}

export const acceptance = (status: Status | null, accepted: boolean | null, since: readonly string[], openBelow = false): Acceptance =>
  status === "in-review" ? "asked" : status !== "done" || !accepted ? null : since.length || openBelow ? "again" : "accepted";

export function accepted(row: Task, openBelow: boolean) {
  const question = row.$.open.find(one => one.is === "in-question" && one.field === "accepted");
  return acceptance(row.status, row.accepted || !!question, question?.is === "in-question" ? question.since : [], openBelow);
}

export function people(current: readonly string[], who: Who, device: string, wrote: (member: string) => Wrote | null, set: { readonly [how in "add" | "remove" | "order"]?: readonly string[] | undefined }) {
  const raw = new Map<string, string[]>();
  for (const one of current) {
    const by = wrote(one), person = by && who(one, by);
    if (person) raw.set(person, [...raw.get(person) ?? [], one]);
  }
  const read = (ids: readonly string[] = []) => {
    const known = ids.flatMap(id => who(id, { device }) ?? []);
    return known.length === ids.length ? [...new Set(known)] : null;
  };
  const add = read(set.add), remove = read(set.remove), order = read(set.order);
  if (!add || !remove || !order) return null;
  const legacy = (id: string) => (raw.get(id) ?? []).filter(one => one !== id);
  const replaced = new Set(add.filter(id => !(raw.get(id)?.includes(id) ?? false)));
  return {
    add: [...replaced],
    remove: [
      ...remove.flatMap(id => add.includes(id) ? [] : raw.get(id) ?? []),
      ...[...replaced].flatMap(legacy),
    ],
    ...(set.order && { order: order.flatMap(id => replaced.has(id) ? [id] : raw.get(id) ?? [id]) }),
  };
}

export interface IdentityOptions {
  readonly old?: boolean;
  readonly listed?: IdentityReads["listed"];
}

export const identities = (workspace: "solo" | "team", me: string, device: string, options?: IdentityOptions): Who => (id, wrote, role) => {
  const trimmed = id.trim();
  if (!trimmed || trimmed !== id || id === "unknown") return null;
  if (wrote.old) {
    if (!options?.old) return null;
    if (workspace === "solo") return role === "writer" || id === "me" || id === me ? me : null;
    return id === "me" ? null : id;
  }
  if (!wrote.device) return null;
  if (workspace === "solo" && role === "writer") return me;
  if (id === "me") return workspace === "solo" || wrote.device === device ? me : null;
  if (workspace === "team" && role === "address" && wrote.act) {
    return options?.listed?.({ ...wrote, act: wrote.act })?.get(id) ?? id;
  }
  return workspace === "team" || id === me ? id : null;
};
