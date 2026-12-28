import { digest, type ActId, type Change } from "./act.ts";
import type { Collection, Rec, Stamp } from "../declare.ts";
import type { Fields, Type } from "./schema.ts";

export interface Head { readonly stamp: Stamp; readonly value: unknown }
export interface Row {
  readonly id: string;
  readonly heads: Map<string, readonly Head[]>;
  late?: Map<string, ActId[]>;
  gone?: Set<ActId>;
  made: Stamp;
  last: Stamp;
  shown?: Rec<any> | null | undefined;
}
export interface Rival { readonly field: string; readonly value: unknown; readonly stamp: Stamp }

export const GONE = "$gone";
export const APART = "$apart";
const NONE: readonly never[] = [];
const newer = (a: Stamp, b: Stamp): number => b.n - a.n || (a.act < b.act ? 1 : -1);
export const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const freeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) for (const inner of Object.values(Object.freeze(value))) freeze(inner);
  return value;
};

// A deletion lists the acts it had seen. A record lives while one of its values is not on such a list.
const alive = (row: Row): boolean => !row.gone || [...row.heads.values()].some(heads => heads.some(head => !row.gone!.has(head.stamp.act)));

export class Table {
  readonly of: Collection<any>;
  readonly print: string;
  readonly rows = new Map<string, Row>();
  #ordered: string[] | undefined;
  readonly #fields: readonly [name: string, type: Type<any>][];
  incomplete: (id: string) => boolean = () => false;
  last: Stamp | undefined;
  refused = 0;
  newer = 0;

  constructor(of: Collection<any>) {
    this.of = of;
    this.#fields = Object.entries(of.fields as Fields);
    this.print = digest(JSON.stringify([of.version, this.#fields.map(([name, type]) => [name, type.json, type.each, type.optional])]));
  }

  #accepts(path: string, value: unknown): boolean {
    const cut = path.indexOf("/");
    const name = cut < 0 ? path : path.slice(0, cut);
    const type: Type<any> | undefined = Object.hasOwn(this.of.fields, name) ? this.of.fields[name] : undefined;
    if (!type || (cut >= 0) !== (type.each !== undefined)) return false;
    try {
      if (type.each === "set") {
        type.of!.check(path.slice(cut + 1), path);
        return value === null || value === true;
      }
      if (value !== null) (type.each ? type.of! : type).check(value, path);
      return true;
    } catch { return false; }
  }

  fold(stamp: Stamp, given: Change, has: (id: ActId) => boolean): void {
    const from = given.v ?? 1;
    if (from > this.of.version) return void this.newer++;
    const change = from < this.of.version && this.of.upgrade ? this.of.upgrade(given, from) : given;
    if (!this.last || newer(stamp, this.last) < 0) this.last = stamp;
    let row = this.rows.get(change.id);
    if (!row) { this.#ordered = undefined; this.rows.set(change.id, row = { id: change.id, heads: new Map(), made: stamp, last: stamp }); }
    if (newer(stamp, row.made) > 0) row.made = stamp;
    if (newer(stamp, row.last) < 0) row.last = stamp;
    for (const path of Object.keys(change.set)) {
      const value = change.set[path];
      if (path === GONE) { row.gone = new Set([...row.gone ?? NONE, ...value as ActId[]]); continue; }
      if (!this.#accepts(path, value)) { this.refused++; continue; }
      const over = change.over && Object.hasOwn(change.over, path) ? change.over[path]! : NONE;
      const heads = row.heads.get(path) ?? NONE;
      const left = over.length ? heads.filter(head => !over.includes(head.stamp.act)) : heads;
      const late = row.late?.get(path);
      const replaced = late?.includes(stamp.act) ?? false;
      const waiting = [...(late ?? NONE).filter(id => id !== stamp.act), ...over.filter(id => !has(id))];
      if (waiting.length) (row.late ??= new Map()).set(path, waiting);
      else if (late) row.late!.delete(path);
      const head: Head = { stamp, value: value !== null && this.of.fields[path]?.apart ? APART : value };
      row.heads.set(path, replaced ? left : left.length ? [...left, head].sort((a, b) => newer(a.stamp, b.stamp)) : [head]);
    }
    row.shown = undefined;
  }

  heads(id: string, path: string): readonly Head[] { return this.rows.get(id)?.heads.get(path) ?? NONE; }

  fate(id: string): "here" | "deleted" | "travelling" {
    const row = this.rows.get(id);
    return this.incomplete(id) ? "travelling" : this.get(id) ? "here" : row?.gone && !alive(row) ? "deleted" : "travelling";
  }

  get(id: string): Rec<any> | undefined {
    const row = this.rows.get(id);
    if (!row) return undefined;
    if (row.shown === undefined) row.shown = this.#show(row);
    return row.shown ?? undefined;
  }

  #show(row: Row): Rec<any> | null {
    if (!alive(row)) return null;
    const inner = new Map<string, [key: string, heads: readonly Head[]][]>();
    for (const [path, heads] of row.heads) {
      const cut = path.indexOf("/");
      if (cut < 0 || heads.length === 0) continue;
      const name = path.slice(0, cut), all = inner.get(name);
      if (all) all.push([path.slice(cut + 1), heads]); else inner.set(name, [[path.slice(cut + 1), heads]]);
    }
    const found: Record<string, unknown> = { id: row.id, made: row.made, last: row.last };
    for (const [name, type] of this.#fields) {
      const head = row.heads.get(name)?.[0];
      if (type.each) {
        const held = (inner.get(name) ?? []).filter(([, heads]) => type.each === "set" ? heads.some(one => one.value === true) : heads[0]!.value !== null).sort(([x], [y]) => x < y ? -1 : 1);
        found[name] = type.each === "set" ? held.map(([key]) => key) : Object.fromEntries(held.map(([key, heads]) => [key, heads[0]!.value]));
      } else if (head && head.value !== null) found[name] = type.apart ? head.stamp.act : head.value;
      else if (!type.optional) return null;
    }
    return freeze(found) as Rec<any>;
  }

  *all(): Iterable<Rec<any>> {
    for (const id of this.#ordered ??= [...this.rows.keys()].sort()) { const found = this.get(id); if (found) yield found; }
  }

  rivals(id: string): Rival[] {
    const row = this.rows.get(id);
    if (!row) return [];
    return [...row.heads].flatMap(([field, heads]) => {
      const set = this.of.fields[field.split("/")[0]!]?.each === "set";
      if (set || heads.length < 2 || row.late?.has(field)) return [];
      return heads.slice(1).filter(head => head.value === APART || !same(head.value, heads[0]!.value)).map(head => ({ field, value: head.value, stamp: head.stamp }));
    }).sort((a, b) => a.field < b.field ? -1 : a.field > b.field ? 1 : newer(a.stamp, b.stamp));
  }

  toText(): string {
    const stamps: Stamp[] = [], paths: string[] = [];
    const place = <T>(list: T[], known: Map<T, number>, item: T): number => {
      let at = known.get(item);
      if (at === undefined) { known.set(item, at = list.length); list.push(item); }
      return at;
    };
    const stampAt = new Map<Stamp, number>(), pathAt = new Map<string, number>();
    const rows = [...this.rows.values()].map(row => [
      row.id, place(stamps, stampAt, row.made), place(stamps, stampAt, row.last),
      [...row.heads].flatMap(([path, heads]) => [place(paths, pathAt, path), heads.flatMap(head => [place(stamps, stampAt, head.stamp), head.value])]),
      [...row.late ?? NONE], [...row.gone ?? NONE],
    ]);
    return JSON.stringify({ paths, newer: this.newer, refused: this.refused, last: this.last && place(stamps, stampAt, this.last), stamps, rows });
  }

  static from(of: Collection<any>, text: string): Table {
    const table = new Table(of);
    const { newer = 0, refused = 0, paths, last: newest, stamps, rows } = JSON.parse(text) as { newer?: number; refused?: number; paths: string[]; last?: number; stamps: Stamp[]; rows: [string, number, number, (number | unknown[])[], [string, ActId[]][], ActId[]][] };
    table.newer = newer;
    table.refused = refused;
    if (newest !== undefined) table.last = stamps[newest];
    for (const [id, made, last, flat, late, gone] of rows) {
      const heads = new Map<string, Head[]>();
      for (let i = 0; i < flat.length; i += 2) {
        const pairs = flat[i + 1] as unknown[], list: Head[] = [];
        for (let k = 0; k < pairs.length; k += 2) list.push({ stamp: stamps[pairs[k] as number]!, value: pairs[k + 1] });
        heads.set(paths[flat[i] as number]!, list);
      }
      table.rows.set(id, { id, heads, made: stamps[made]!, last: stamps[last]!, ...(late.length ? { late: new Map(late) } : {}), ...(gone.length ? { gone: new Set(gone) } : {}) });
    }
    return table;
  }
}
