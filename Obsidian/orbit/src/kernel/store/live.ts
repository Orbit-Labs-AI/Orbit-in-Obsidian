import type { Rec } from "../declare.ts";
import { slot } from "../slot.ts";
import type { Work } from "../work.ts";
import type { Act } from "./act.ts";
import type { AnyCollection, Difference, KeyOf } from "./record.ts";
import { Refusal } from "./schema.ts";
import { created } from "./seen.ts";
import type { Table } from "./table.ts";

export interface Query<T> { readonly where?: (row: T) => boolean; readonly order?: (a: T, b: T) => number; readonly limit?: number }
export interface LiveIndex<C extends AnyCollection> {
  rebuild(rows: Iterable<Rec<C>>): void;
  apply(rows: readonly Rec<C>[], removed: readonly KeyOf<C>[]): void;
}

export function pendingReceipt(previous?: Act, next?: Act): Act | undefined {
  if (previous?.via !== "module") return next?.via === "module" ? next : undefined;
  return next?.via === "module" && (next.hops ?? 0) > (previous.hops ?? 0) ? next : previous;
}

const MOST = 200;

class Live {
  readonly #query: Query<any>;
  readonly #show: (rows: readonly any[], act: Act | undefined, change: Difference<string>) => void;
  #cause: Act | undefined;
  readonly #dirty = new Set<string>();
  readonly #byId = new Map<string, Rec<any>>();
  #rows: Rec<any>[] = [];
  #page: readonly Rec<any>[] | undefined;
  #table: Table | undefined;
  #reset = false;
  constructor(query: Query<any>, show: (rows: readonly any[], act: Act | undefined, change: Difference<string>) => void) { this.#query = query; this.#show = show; }

  attach(table: Table | undefined, act?: Act): void {
    this.#table = table;
    if (table) this.#key = row => table.key(row);
    if (act) this.#cause = pendingReceipt(this.#cause, act) ?? act;
    this.#reset = true;
  }
  touch(id: string, act: Act): void { this.#dirty.add(id); this.#cause = act; }
  #key = (row: Rec<any>): string => row.id as string;
  #order = (a: Rec<any>, b: Rec<any>): number => this.#key(a) === this.#key(b) ? 0 : this.#query.order?.(a, b) || Number(a.$.private) - Number(b.$.private) || created(a.$.made, b.$.made) || (this.#key(a) < this.#key(b) ? -1 : 1);
  #at(row: Rec<any>): number {
    let lo = 0, hi = this.#rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.#order(this.#rows[mid]!, row) < 0) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  show(): void {
    const change = this.#reset ? this.#rebuild() : this.#take(), cause = this.#cause;
    this.#cause = undefined;
    if (change) this.#show(this.#page!, cause, change);
  }
  #rebuild(): Difference<string> | undefined {
    this.#reset = false;
    this.#dirty.clear();
    this.#byId.clear();
    for (const row of this.#table?.all() ?? []) if (this.#query.where?.(row) ?? true) this.#byId.set(this.#key(row), row);
    this.#rows = [...this.#byId.values()].sort(this.#order);
    return this.#compare();
  }
  /** Only the touched records are looked at. */
  #take(): Difference<string> | undefined {
    const came: Rec<any>[] = [], went: Rec<any>[] = [], changed: Rec<any>[] = [];
    for (const id of this.#dirty) {
      const before = this.#byId.get(id), found = this.#table?.get(id), now = found && (this.#query.where?.(found) ?? true) ? found : undefined;
      if (before === now) continue;
      if (before) { this.#rows.splice(this.#at(before), 1); this.#byId.delete(id); }
      if (now) { this.#byId.set(id, now); this.#rows.splice(this.#at(now), 0, now); }
      (!before ? came : now ? changed : went).push(now ?? before!);
    }
    this.#dirty.clear();
    if (this.#query.limit !== undefined || !this.#page) return this.#compare();
    const count = came.length + went.length + changed.length, ids = (rows: Rec<any>[]) => rows.sort(this.#order).map(this.#key);
    if (!count) return undefined;
    this.#page = Object.freeze([...this.#rows]);
    return count <= MOST ? { came: ids(came), went: ids(went), changed: ids(changed) } : { all: true };
  }
  #compare(): Difference<string> | undefined {
    const before = this.#page, page = this.#page = Object.freeze(this.#rows.slice(0, this.#query.limit));
    if (!before) return { all: true };
    if (before.length === page.length && page.every((row, i) => row === before[i])) return undefined;
    const was = new Map(before.map(row => [this.#key(row), row])), now = new Set(page.map(this.#key));
    const came = page.map(this.#key).filter(id => !was.has(id)), went = [...was.keys()].filter(id => !now.has(id));
    const changed = page.filter(row => was.has(this.#key(row)) && was.get(this.#key(row)) !== row).map(this.#key);
    return came.length + went.length + changed.length <= MOST ? { came, went, changed } : { all: true };
  }
}

interface Indexed { table: Table; readonly index: LiveIndex<any>; readonly dirty: Set<string>; readonly publish: (act?: Act) => void }

/** Who follows the records of a collection: the rows that somebody watches, and the index of the module that owns them. */
export class Lives {
  readonly #work: Work;
  readonly #tables: ReadonlyMap<string, Table>;
  readonly #rows = new Map<string, Set<Live>>();
  readonly #indexes = new Map<string, Indexed>();

  constructor(work: Work, tables: ReadonlyMap<string, Table>) { this.#work = work; this.#tables = tables; }

  get size(): number { return [...this.#rows.values()].reduce((sum, rows) => sum + rows.size, 0); }

  index<C extends AnyCollection>(table: Table, index: LiveIndex<C>, publish: (act?: Act) => void, signal: AbortSignal): void {
    const { id } = table.of;
    if (this.#indexes.has(id)) throw new Refusal("failed", "the collection already has a live index");
    index.rebuild(table.all() as Iterable<Rec<C>>);
    this.#indexes.set(id, { table, index, dirty: new Set(), publish });
    signal.addEventListener("abort", () => this.#indexes.delete(id), { once: true });
  }

  watch<C extends AnyCollection>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[], act: Act | undefined, change: Difference<string>) => void, signal: AbortSignal): void {
    if (signal.aborted) return;
    const live = new Live(query, show), rows = slot(this.#rows, of.id, () => new Set());
    rows.add(live);
    signal.addEventListener("abort", () => { rows.delete(live); if (!rows.size) this.#rows.delete(of.id); }, { once: true });
    const table = this.#tables.get(of.id);
    if (table) { live.attach(table); this.#show(of.id, live); }
  }

  /** The records were loaded, replaced or put away. */
  attach(name: string, act?: Act): void {
    const table = this.#tables.get(name), indexed = this.#indexes.get(name);
    if (indexed && table && indexed.table !== table) {
      indexed.table = table;
      indexed.dirty.clear();
      indexed.index.rebuild(table.all());
      indexed.publish(act);
    }
    for (const live of this.#rows.get(name) ?? []) { live.attach(table, act); this.#show(name, live); }
  }
  refresh(only?: string): void { for (const name of only ? [only] : this.#rows.keys()) this.attach(name); }
  flush(name: string): void { for (const live of this.#rows.get(name) ?? []) live.show(); }

  touch(name: string, id: string, act: Act): void {
    this.#indexes.get(name)?.dirty.add(id);
    for (const live of this.#rows.get(name) ?? []) { live.touch(id, act); this.#show(name, live); }
  }

  /** The indexes take in what an act touched, all of it at once. */
  settle(act: Act): void {
    for (const [name, { table, index, dirty, publish }] of this.#indexes) {
      if (!dirty.size) continue;
      const changed: Rec<any>[] = [], removed: string[] = [];
      for (const id of dirty) {
        const row = table.get(id);
        if (row) changed.push(row);
        else removed.push(id);
      }
      dirty.clear();
      try { index.apply(changed, removed); publish(act); } catch (error) { this.#work.report(name, error); }
    }
  }

  #show(name: string, live: Live): void {
    this.#work.frame(live, () => {
      void Promise.resolve().then(() => this.#rows.get(name)?.has(live) && live.show()).catch(error => {
        this.#rows.get(name)?.delete(live);
        this.#work.report(name, error);
      });
    });
  }
}
