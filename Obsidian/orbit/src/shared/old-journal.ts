import { canonical, compare, timeOf } from "./old.ts";

export interface OldEvent {
  readonly id: string; readonly entityId: string; readonly at: string; readonly actor?: string;
  readonly parents: readonly string[]; readonly patch: Readonly<Record<string, unknown>>;
  readonly path: string; readonly text: string;
}

export function oldVersions(events: readonly OldEvent[]) {
  const children = new Map<string, OldEvent[]>(), left = new Map<string, number>();
  const ordered = events.filter(e => !e.parents.length).sort((a, b) => compare(a.id, b.id));
  const roots = ordered.slice();
  for (const event of events) {
    left.set(event.id, event.parents.length);
    for (const id of event.parents) {
      if (!children.has(id)) children.set(id, []);
      children.get(id)!.push(event);
    }
  }
  for (const event of ordered) for (const child of children.get(event.id) ?? []) {
    const n = left.get(child.id)! - 1;
    left.set(child.id, n);
    if (!n) ordered.push(child);
  }
  if (!roots.length || ordered.length !== events.length) return null;
  const byTime = (a: OldEvent, b: OldEvent) => timeOf(b.at) - timeOf(a.at) || compare(a.id, b.id);
  const heads = events.filter(event => !children.has(event.id)).sort(byTime);
  const writers = new Map<string, OldEvent[]>(), below = new Map<string, Set<string>>();
  for (const event of ordered.reverse()) {
    const replaced = below.get(event.id) ?? new Set<string>();
    for (const field of Object.keys(event.patch)) if (!replaced.has(field)) {
      if (!writers.has(field)) writers.set(field, []);
      writers.get(field)!.push(event);
      replaced.add(field);
    }
    for (const parent of event.parents) {
      if (!below.has(parent)) below.set(parent, new Set());
      for (const field of replaced) below.get(parent)!.add(field);
    }
    below.delete(event.id);
  }
  const conflicts = new Map<string, OldEvent[]>(), values: Record<string, unknown> = Object.create(null);
  for (const [field, all] of writers) {
    values[field] = all.sort(byTime)[0]!.patch[field];
    if (all.some(event => canonical(event.patch[field]) !== canonical(values[field]))) conflicts.set(field, all);
  }
  return { roots, heads, values, conflicts };
}

export async function histories(source: import("../contracts/old-records.ts").OldSource, entity: string) {
  const groups = new Map<string, OldEvent[]>();
  for await (const { path, text } of source.files((_, kind) => kind === entity)) {
    const event: OldEvent = { ...JSON.parse(text), path, text };
    const group = groups.get(event.entityId) ?? [];
    group.push(event);
    groups.set(event.entityId, group);
  }
  return groups;
}

export function oldAuthor(source: import("../contracts/old-records.ts").OldSource, event: OldEvent) {
  const person = event.actor && source.person(event.actor);
  return { ...(person && { by: { person } }), ...(timeOf(event.at) > 0 && { at: event.at }) };
}
