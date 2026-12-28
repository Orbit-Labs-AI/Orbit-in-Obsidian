import { digest, type ActId, type Change } from "./act.ts";
import type { Operation } from "../declare.ts";
import type { AnyCollection, Collection, FieldOf, KeyOf, Patch, Rec, Revision, Values } from "./record.ts";
import { Refusal, type Each, type Fields, type ListChange } from "./schema.ts";
import type { Store } from "./store.ts";
import { GONE, hidden, same, standing } from "./table.ts";
import type { By } from "./act.ts";

type LegacyPatch<C> = { readonly [K in keyof Values<C>]?: Values<C>[K] | null };
interface Edit { readonly of: Collection<any>; readonly id: string; readonly values: Map<string, unknown>; readonly raw: Map<string, { value: unknown; only?: ActId }>; gone: boolean; shown: Rec<any> | undefined }
export type Within = (tx: Tx, operation: Operation, input: unknown) => unknown;

export class Tx {
  readonly by: By;
  readonly now: string;
  words = "";
  readonly #expect = new Map<string, Revision>();
  readonly #orders = new Map<string, string[]>();
  readonly #store: Store;
  #owned: (of: Collection<any>) => boolean;
  readonly #seed: string | undefined;
  readonly #random: (length: number) => string;
  readonly #within: Within;
  readonly #edits = new Map<string, Edit>();
  #made = 0;
  #open = true;

  constructor(store: Store, by: By, now: number, seed: string | undefined, random: (length: number) => string, owned: (of: Collection<any>) => boolean, within: Within) {
    this.#store = store;
    this.by = by;
    this.now = new Date(Math.min(8.64e15, Math.max(-8.64e15, Number.isFinite(now) ? now : 0))).toISOString();
    this.#seed = seed;
    this.#random = random;
    this.#owned = owned;
    this.#within = within;
  }

  nameOf(key: string): string { this.#check(); return this.#store.nameOf(key); }
  say(words: string): void { this.#check(); if (words.length > 20_000) throw new Refusal("invalid", "the report is too long"); this.words = words; }
  expect(revision: Revision): void {
    this.#check();
    let parts: unknown;
    try { parts = JSON.parse(revision); } catch { throw new Refusal("invalid", "a record revision was expected"); }
    if (!Array.isArray(parts) || parts.length !== 3 || !parts.every(item => typeof item === "string")) throw new Refusal("invalid", "a record revision was expected");
    this.#expect.set(parts[0] + "/" + parts[1], revision);
  }
  fate<C extends AnyCollection>(of: C, key: KeyOf<C>) { return this.#store.lookUp.fate(of, key); }
  wrote<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>, member?: string) { return this.#store.lookUp.wrote(of, key, field, member); }

  newId(): string { return this.#seed ? digest(`${this.#seed}/${++this.#made}`).slice(0, 16) : this.#random(16); }

  get<C extends Collection<any>>(of: C, id: string): Rec<C> | undefined {
    const edit = this.#edits.get(`${of.name}/${id}`);
    return (edit ? edit.shown : this.#store.table(of).get(id)) as Rec<C> | undefined;
  }

  need<C extends Collection<any>>(of: C, id: string): Rec<C> {
    const found = this.get(of, id);
    if (found) return found;
    const fate = this.#store.table(of).fate(id);
    throw new Refusal("missing", fate === "deleted" ? `${of.name}/${id} was deleted` : `${of.name}/${id} is not here yet`, { in: of.name, id, fate });
  }

  *all<C extends Collection<any>>(of: C): Iterable<Rec<C>> {
    for (const row of this.#store.table(of).all()) if (!this.#edits.has(`${of.name}/${row.id}`)) yield row as Rec<C>;
    for (const edit of this.#edits.values()) if (edit.of.name === of.name && edit.shown) yield edit.shown as Rec<C>;
  }

  create<C extends AnyCollection>(of: C, values: Values<C>, more: { readonly key?: KeyOf<C>; readonly private?: boolean } = {}): KeyOf<C> {
    if (more.private) throw new Refusal("off", "a private log is not available");
    const type = Object.values(of.key!)[0]!;
    const id = type.check(more.key ?? (type.prefix ? type.prefix + ":" : "") + this.newId(), "key");
    if (this.#store.table(of).rows.has(id)) throw new Refusal("conflict", "the record already exists or was deleted");
    return this.add(of, values, id) as KeyOf<C>;
  }
  change<C extends AnyCollection>(of: C, id: KeyOf<C>, patch: Patch<C>): void {
    const before = this.need(of, id) as Record<string, unknown>, values: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(patch)) {
      const type = of.fields[name];
      if (type?.merges === "each") {
        const { keyOf } = type as Each<any>, { add, remove, order } = value as ListChange<any>;
        const members = new Map((before[name] as any[]).map(v => [keyOf(v), v]));
        for (const v of remove ?? []) members.delete(keyOf(v));
        for (const v of add ?? []) members.set(keyOf(v), v);
        if (order) this.#orders.set(of.name + "/" + id + "/" + name, order.map(keyOf));
        values[name] = [...new Set([...(order ?? []).map(keyOf), ...members.keys()])].filter(k => members.has(k)).map(k => members.get(k));
      } else if (type?.merges === "persons" || type?.merges === "names") {
        const edits = type.merges === "persons" ? { [this.by.person]: value } : value;
        const next = { ...before[name] as object } as Record<string, unknown>;
        for (const [key, item] of Object.entries(edits as object)) if (item === null) delete next[key]; else Object.defineProperty(next, key, { value: item, enumerable: true, configurable: true });
        values[name] = next;
      } else values[name] = value;
    }
    this.#write(of, id, values, before);
  }
  delete(of: AnyCollection, id: string): void { this.remove(of, id); }

  add<C extends Collection<any>>(of: C, values: Values<C>, id = this.newId()): string {
    if (this.get(of, id)) throw new Refusal("invalid", `${of.name}/${id} exists already`, { in: of.name, id });
    const blank = this.#store.table(of).rows.has(id) ? Object.fromEntries(Object.keys(of.fields).map(name => [name, null])) : {};
    this.#write(of, id, { ...blank, ...values as Record<string, unknown> }, { id });
    return id;
  }

  put<C extends Collection<any>>(of: C, id: string, patch: LegacyPatch<C>): void {
    this.#write(of, id, patch as Record<string, unknown>, this.need(of, id));
  }

  remove(of: Collection<any>, id: string): void {
    this.need(of, id);
    const edit = this.#edit(of, id);
    edit.gone = true;
    edit.shown = undefined;
  }

  do<I, O>(operation: Operation<I, O>, input: I): O {
    this.#check();
    return this.#within(this, operation, input) as O;
  }

  inside<T>(owned: (of: Collection<any>) => boolean, work: () => T): T {
    const outer = this.#owned;
    this.#owned = owned;
    try { return work(); } finally { this.#owned = outer; }
  }

  resolve(of: AnyCollection, id: string, path: string, value: unknown, revision: Revision): void {
    if (this.#store.table(of).revision(id) !== revision) throw new Refusal("stale", "these are not the versions you saw");
    this.expect(revision);
    this.restore(of, id, path, value);
  }
  restore(of: Collection<any>, id: string, path = GONE, value: unknown = null, only?: ActId): void {
    const table = this.#store.table(of), row = table.rows.get(id), field = path.split("/")[0]!;
    if (of.fields[field]?.merges === "persons" && path !== field + "/" + this.by.person) throw new Refusal("forbidden", "only the author changes this entry");
    if (!row || (path === GONE ? !row.gone?.size || (only && !row.gone.has(only)) : only && !table.heads(id, path).some(h => h.stamp.act === only))) throw new Refusal("stale", "the version is no longer current");
    if (path !== GONE && !table.accepts(path, value)) throw new Refusal("invalid", "the choice is not a value of this field");
    this.#edit(of, id).raw.set(path, { value, ...(only && { only }) });
  }

  #check(): void { if (!this.#open) throw new Refusal("failed", "this step is over; a transaction ends with the function it was given to"); }

  #edit(of: Collection<any>, id: string): Edit {
    this.#check();
    if (!this.#owned(of)) throw new Refusal("failed", `only the module that owns "${of.name}" writes it`);
    if (typeof id !== "string" || id === "" || id.length > 200) throw new Refusal("invalid", "an ID has 1 to 200 characters");
    const key = `${of.name}/${id}`;
    let edit = this.#edits.get(key);
    if (!edit) this.#edits.set(key, edit = { of, id, values: new Map(), raw: new Map(), gone: false, shown: this.#store.table(of).get(id) });
    return edit;
  }

  #write(of: Collection<any>, id: string, patch: Record<string, unknown>, before: Record<string, unknown>): void {
    const fields = of.fields as Fields, after: Record<string, unknown> = { ...before };
    const values = new Map<string, unknown>();
    for (const [name, given] of Object.entries(patch)) {
      const type = Object.hasOwn(fields, name) ? fields[name]! : undefined;
      if (!type) throw new Refusal("invalid", `${of.name} has no field "${name}"`, { path: name });
      if (given === undefined) continue;
      const value = given === null ? null : type.check(given, name);
      values.set(name, value);
      if (value === null) delete after[name]; else after[name] = type.apart ? "+" : value;
    }
    for (const [name, type] of Object.entries(fields)) {
      if (type.each) after[name] ??= type.each === "set" || type.merges === "each" ? [] : {};
      else if (!type.optional && !Object.hasOwn(after, name)) throw new Refusal("invalid", `${name}: missing`, { path: name });
    }
    const edit = this.#edit(of, id);
    for (const [name, value] of values) edit.values.set(name, value);
    edit.gone = false;
    edit.shown = Object.freeze(after) as Rec<any>;
  }

  end(): Change[] {
    this.#open = false;
    const changes: Change[] = [];
    for (const { of, id, values, raw, gone } of this.#edits.values()) {
      const table = this.#store.table(of), row = table.rows.get(id);
      const set: Record<string, unknown> = Object.create(null), over: Record<string, ActId[]> = Object.create(null), off: string[] = [];
      const expected = this.#expect.get(of.name + "/" + id);
      if (expected && table.revision(id) !== expected) throw new Refusal("stale", "the record changed since it was shown");
      const write = (path: string, value: unknown, anyway = false, only?: ActId): void => {
        const field = path.split("/")[0]!, heads = row?.heads.get(path) ?? [];
        if (path === GONE) {
          off.push(path);
          over[path] = only ? [only] : [...row!.gone!.keys()];
          return;
        }
        if (!anyway && heads.length && same(heads[0]!.value, value) && !hidden(row!, heads[0]!.stamp.act) && !of.countsFor?.[field]) return;
        if (heads.length === 0 && value === null) return;
        if (!anyway && of.kind && !of.quiet?.includes(field) && !(field === path && of.fields[field]?.merges === "each") && heads.length > 1 && !expected) throw new Refusal("conflict", "review every value before replacing it");
        if (of.fields[field]?.merges === "persons" && path !== field + "/" + this.by.person) throw new Refusal("forbidden", "only the author changes this entry");
        if (only && heads.length > 1) off.push(path); else set[path] = value;
        if (heads.length) over[path] = only ? [only] : heads.map(head => head.stamp.act);
      };
      if (gone) {
        if (row) set[GONE] = [...new Set([...row.heads.values()].flatMap(heads => heads.map(head => head.stamp.act)))];
      } else {
        for (const [name, value] of values) {
          const { each } = of.fields[name]!;
          if (!each) { write(name, value); continue; }
          const items = of.fields[name]!.merges === "each" ? of.fields[name] as Each<any> : undefined;
          const wanted = new Map<string, unknown>(items ? (value as any[]).map(v => [items.keyOf(v), v]) : each === "set" ? ((value ?? []) as string[]).map(key => [key, true]) : Object.entries(value ?? {}));
          const order = this.#orders.get(of.name + "/" + id + "/" + name);
          if (items && (order || (!row && wanted.size))) write(name, order ?? [...wanted.keys()]);
          for (const [path, heads] of row?.heads ?? []) {
            const key = path.startsWith(`${name}/`) ? path.slice(name.length + 1) : undefined;
            if (key === undefined) continue;
            const held = each === "set" ? heads.some(head => head.value === true) : heads[0]?.value != null;
            if (each === "set" ? held === wanted.has(key) : !held && !wanted.has(key)) wanted.delete(key);
            else if (!wanted.has(key)) wanted.set(key, null);
          }
          for (const [key, item] of wanted) write(`${name}/${key}`, item);
        }
        for (const [path, { value, only }] of raw) write(path, value, true, only);
      }
      if (!Object.keys(set).length && !off.length && (row || !of.kind)) continue;
      const known = row && standing(row);
      changes.push({ in: of.name, id, ...(known ? { seen: known } : { made: true }), set: { ...set }, ...(off.length ? { off } : {}), ...(Object.keys(over).length ? { over: { ...over } } : {}), ...(of.version > 1 ? { v: of.version } : {}) });
    }
    return changes;
  }
}
