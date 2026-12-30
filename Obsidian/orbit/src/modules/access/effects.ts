import { madeBy } from "../../shared/held.ts";
import { recordAccess, type Actor, type Known, type RecordChange, type RecordRule } from "../../contracts/access.ts";
import type { AnyCollection, Change, Each, Look, May, Solid } from "../../kernel/index.ts";

type Values = Readonly<Record<string, unknown>>;

function values(of: AnyCollection, set: Values, before?: Values): Values {
  const result: Record<string, unknown> = Object.create(null);
  const lists = new Map<string, Map<string, unknown>>();
  const named = new Map<string, Map<string, unknown>>();
  for (const [path, value] of Object.entries(set)) {
    const order = path.startsWith("$order/");
    const slash = path.indexOf("/");
    const field = order ? path.slice(slash + 1) : slash < 0 ? path : path.slice(0, slash);
    const type = of.fields[field];
    if (!type) throw new Error("Unknown field");
    if (type.merges === "each") {
      const { keyOf, plain } = type as Each<unknown>;
      let list = lists.get(field);
      if (!list) {
        const old = (before?.[field] ?? []) as readonly unknown[];
        lists.set(field, list = new Map(old.map(item => [keyOf(item), item])));
      }
      if (!order) {
        const member = path.slice(slash + 1);
        if (value === null) list.delete(member);
        else list.set(member, plain ? member : value);
      }
    } else if (type.merges === "names" || type.merges === "persons") {
      let entries = named.get(field);
      if (!entries) named.set(field, entries = new Map(Object.entries(before?.[field] ?? {})));
      const member = path.slice(slash + 1);
      if (value === null) entries.delete(member);
      else entries.set(member, value);
    } else result[field] = value ?? (type.maybe ? null : (type as Solid<unknown>).empty);
  }
  for (const [field, entries] of named) result[field] = Object.fromEntries(entries);
  for (const [field, list] of lists) {
    const order = set["$order/" + field] as readonly string[] | undefined;
    const keys = order ? new Set([...order, ...list.keys()]) : list.keys();
    result[field] = [...keys].filter(key => list.has(key)).map(key => list.get(key));
  }
  return result;
}

export function known(look: Look, of: AnyCollection, key: string, deleted = false): Known<AnyCollection> | null {
  const before = look.get(of, key) ?? (deleted ? look.deleted(of, key) : undefined);
  return before ? { before, wrote: (field, member) => look.wrote(of, key, field, member) } : null;
}

export function mayRevertOwnWrite<C extends AnyCollection>(change: RecordChange<C>, by: Actor): May {
  if (!by.restores) return recordAccess(true);
  if (by.agent || change.is === "create") return recordAccess(false);
  if (change.is === "change") {
    const stamp = change.wrote(change.field);
    return recordAccess(!!stamp && madeBy(stamp, by));
  }
  const { made, last } = change.before.$;
  return recordAccess(madeBy(made, by) && madeBy(last, by));
}

export function effects(look: Look, changes: readonly Change[], actor: Actor, visible?: Look) {
  const entering = new Map<string, Map<string, "new" | "restoring">>();
  for (const change of changes) if (change.made || change.set.$gone === null) {
    let keys = entering.get(change.in);
    if (!keys) entering.set(change.in, keys = new Map());
    keys.set(change.id, change.made ? "new" : "restoring");
  }
  const peerCache = new Map<string, readonly (Known<AnyCollection> & { key: string })[]>();
  const peersFor = (of: AnyCollection) => {
    let list = peerCache.get(of.id);
    if (!list) {
      list = [...look.all(of)].flatMap(row => {
        const id = row[Object.keys(of.key)[0]!] as string;
        const item = known(look, of, id);
        return item ? [{ key: id, ...item }] : [];
      });
      peerCache.set(of.id, list);
    }
    return list;
  };
  return ({ of, reads, may }: RecordRule, { id: key, made, set }: Change): May => {
    const other = (collection: AnyCollection, id: string, include?: "restoring") => {
      if (of !== collection && !reads.includes(collection)) throw new Error("Undeclared collection");
      const state = entering.get(collection.id)?.get(id);
      return state === "new" ? state : known(look, collection, id, include === "restoring" && state === include);
    };
    const base = { key, other, ...visible && { visible } };
    if (Object.hasOwn(set, "$gone") && Object.keys(set).length !== 1) {
      return { yes: false, code: "invalid", says: { en: "Restore or delete separately from an edit.", zh: "请将恢复或删除与编辑分开操作。" } };
    }
    if (made) return may({ ...base, is: "create", set: values(of, set) }, actor);
    const current = known(look, of, key, true);
    if (!current) throw new Error("Record unavailable");
    if (Object.hasOwn(set, "$gone")) return may({ ...base, ...current, is: set.$gone ? "delete" : "restore" }, actor);
    const after = values(of, set, current.before);
    for (const [field, next] of Object.entries(after)) {
      const allowed = may({ ...base, ...current, after, batch: changes, get peers() { return peersFor(of); }, is: "change", field, old: current.before[field], new: next }, actor);
      if (allowed?.yes !== true) return allowed;
    }
    return { yes: true };
  };
}
