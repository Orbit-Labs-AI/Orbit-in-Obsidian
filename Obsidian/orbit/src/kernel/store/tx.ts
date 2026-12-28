import { digest, type ActId, type Change } from "./act.ts";
import type { Collection, Operation, Rec, Values } from "../declare.ts";
import { Refusal, type Fields } from "./schema.ts";
import type { Store } from "./store.ts";
import { GONE, same } from "./table.ts";
import type { By } from "./act.ts";

type Patch<C> = { readonly [K in keyof Values<C>]?: Values<C>[K] | null };
interface Edit { readonly of: Collection<any>; readonly id: string; readonly values: Map<string, unknown>; readonly raw: Map<string, unknown>; gone: boolean; shown: Rec<any> | undefined }
export type Within = (tx: Tx, operation: Operation, input: unknown) => unknown;

export class Tx {
  readonly by: By;
  readonly now: number;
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
    this.now = now;
    this.#seed = seed;
    this.#random = random;
    this.#owned = owned;
    this.#within = within;
  }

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

  add<C extends Collection<any>>(of: C, values: Values<C>, id = this.newId()): string {
    if (this.get(of, id)) throw new Refusal("invalid", `${of.name}/${id} exists already`, { in: of.name, id });
    const blank = this.#store.table(of).rows.has(id) ? Object.fromEntries(Object.keys(of.fields).map(name => [name, null])) : {};
    this.#write(of, id, { ...blank, ...values as Record<string, unknown> }, { id });
    return id;
  }

  put<C extends Collection<any>>(of: C, id: string, patch: Patch<C>): void {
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

  restore(of: Collection<any>, id: string, path: string, value: unknown): void { this.#edit(of, id).raw.set(path, value); }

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
      if (type.each) after[name] ??= type.each === "set" ? [] : {};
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
      const set: Record<string, unknown> = {}, over: Record<string, ActId[]> = {};
      const write = (path: string, value: unknown, anyway = false): void => {
        const heads = row?.heads.get(path) ?? [];
        if (!anyway && heads.length && same(heads[0]!.value, value) && !row!.gone?.has(heads[0]!.stamp.act)) return;
        if (heads.length === 0 && value === null) return;
        set[path] = value;
        if (heads.length) over[path] = heads.map(head => head.stamp.act);
      };
      if (gone) {
        if (row) set[GONE] = [...new Set([...row.heads.values()].flatMap(heads => heads.map(head => head.stamp.act)))];
      } else {
        for (const [name, value] of values) {
          const { each } = of.fields[name]!;
          if (!each) { write(name, value); continue; }
          const wanted = new Map<string, unknown>(each === "set" ? ((value ?? []) as string[]).map(key => [key, true]) : Object.entries(value ?? {}));
          for (const [path, heads] of row?.heads ?? []) {
            const key = path.startsWith(`${name}/`) ? path.slice(name.length + 1) : undefined;
            if (key === undefined) continue;
            const held = each === "set" ? heads.some(head => head.value === true) : heads[0]?.value != null;
            if (each === "set" ? held === wanted.has(key) : !held && !wanted.has(key)) wanted.delete(key);
            else if (!wanted.has(key)) wanted.set(key, null);
          }
          for (const [key, item] of wanted) write(`${name}/${key}`, item);
        }
        for (const [path, value] of raw) write(path, value, true);
      }
      if (!Object.keys(set).length) continue;
      const known = row && [...new Set([...row.heads.values()].flatMap(heads => heads.map(head => head.stamp.act)))];
      changes.push({ in: of.name, id, ...(known ? { seen: known } : { made: true }), set, ...(Object.keys(over).length ? { over } : {}), ...(of.version > 1 ? { v: of.version } : {}) });
    }
    return changes;
  }
}
