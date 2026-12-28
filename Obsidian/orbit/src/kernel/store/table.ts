import { digest, type ActId, type Change } from "./act.ts";
import type { Rec, Stamp } from "../declare.ts";
import type { AnyCollection, Open, Revision } from "./record.ts";
import type { Fields, Json, Solid, Type } from "./schema.ts";

export interface Head { readonly stamp: Stamp; readonly value: unknown; readonly seen?: readonly ActId[]; readonly length?: number; readonly unreadable?: true }
export interface Row {
  readonly id: string;
  readonly heads: Map<string, readonly Head[]>;
  gone?: Map<ActId, { stamp: Stamp; seen: readonly ActId[] }>;
  made: Stamp;
  last: Stamp;
  shown?: Rec<any> | null | undefined;
}
export interface Rival { readonly field: string; readonly value: unknown; readonly stamp: Stamp }

export const GONE = "$gone";
export const APART = "$apart";
const NONE: readonly never[] = Object.freeze([]);
const EMPTY = Object.freeze({});
const newer = (a: Stamp, b: Stamp): number => b.n - a.n || (a.act < b.act ? 1 : -1);
export const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const freeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) for (const inner of Object.values(Object.freeze(value))) freeze(inner);
  return value;
};

// A deletion lists the acts it had seen. A record lives while one of its values is not on such a list.
export const hidden = (row: Row, id: ActId): boolean => !!row.gone?.size && [...row.gone.values()].some(mark => mark.seen.includes(id));
const alive = (row: Row): boolean => !row.gone?.size || [...row.heads.values()].some(heads => heads.some(head => !hidden(row, head.stamp.act)));
export const created = (a: Stamp, b: Stamp): number => a.n - b.n || (a.act < b.act ? -1 : a.act === b.act ? 0 : 1);
export const standing = (row: Row): ActId[] => [...new Set([...row.heads.values()].flatMap(heads => heads.map(h => h.stamp.act)).concat([...row.gone?.keys() ?? []]))].sort();

export class Table {
  readonly of: AnyCollection;
  readonly print: string;
  readonly rows = new Map<string, Row>();
  readonly dirty = new Set<string>();
  #ordered: string[] | undefined;
  readonly #fields: readonly [name: string, type: Type<any>][];
  missing: (id: string) => readonly { device: string; since: string }[] = () => NONE;
  last: Stamp | undefined;
  refused = 0;
  newer = 0;

  constructor(of: AnyCollection) {
    this.of = of;
    this.#fields = Object.entries(of.fields as Fields);
    this.print = digest(JSON.stringify([2, of.version, of.kind, of.countsFor, of.furthest, of.quiet, this.#fields.map(([name, type]) => [name, type.json, type.each, type.optional, type.merges])]));
  }

  accepts(path: string, value: unknown): boolean {
    const cut = path.indexOf("/");
    const name = cut < 0 ? path : path.slice(0, cut);
    const type: Type<any> | undefined = Object.hasOwn(this.of.fields, name) ? this.of.fields[name] : undefined;
    if (type?.merges === "each" && cut < 0) return Array.isArray(value) && value.every(key => typeof key === "string");
    if (!type || (cut >= 0) !== (type.each !== undefined)) return false;
    if (type.names && !type.names.check(path.slice(cut + 1)).ok) return false;
    try {
      if (type.each === "set") {
        type.of!.check(path.slice(cut + 1), path);
        return value === null || value === true;
      }
      if (value !== null) (type.each ? type.of! : type).check(value, path);
      return true;
    } catch { return false; }
  }

  fold(stamp: Stamp, given: Change): void {
    const from = given.v ?? 1;
    if (from > this.of.version) return void this.newer++;
    let change = given;
    if (from < this.of.version && this.of.upgrade) {
      try { change = this.of.upgrade(given, from); } catch { this.refused++; return; }
    }
    if (!this.last || newer(stamp, this.last) < 0) this.last = stamp;
    this.dirty.add(change.id);
    let row = this.rows.get(change.id);
    if (!row) { this.#ordered = undefined; this.rows.set(change.id, row = { id: change.id, heads: new Map(), made: stamp, last: stamp }); }
    if (change.made && newer(stamp, row.made) > 0) { row.made = stamp; this.#ordered = undefined; }
    if (newer(stamp, row.last) < 0) row.last = stamp;
    for (const path of [...Object.keys(change.set), ...change.off ?? NONE]) {
      const over = change.over?.[path] ?? NONE;
      const off = !Object.hasOwn(change.set, path), value = change.set[path];
      if (path === GONE) {
        for (const id of over) row.gone?.delete(id);
        if (!off) (row.gone ??= new Map()).set(stamp.act, { stamp, seen: value as ActId[] });
        continue;
      }
      const field = path.split("/")[0]!, type = this.of.fields[field];
      const heads = (row.heads.get(path) ?? NONE).filter(head => !over.includes(head.stamp.act));
      if (!off) {
        const valid = this.accepts(path, value);
        if (!valid) { this.refused++; if (!this.of.kind || !type) continue; }
        const apart = value !== null && type?.apart;
        const head: Head = { stamp, value: apart && this.of.place !== "device" ? APART : value, ...(apart && { length: String(value).length }),
          ...(this.of.countsFor?.[field] && { seen: change.seen ?? NONE }), ...(!valid && { unreadable: true }) };
        heads.push(head);
        if (heads.length > 1) this.#rank(field, heads);
      }
      if (heads.length) row.heads.set(path, heads); else row.heads.delete(path);
    }
    row.shown = undefined;
  }

  #rank(field: string, heads: Head[]): void {
    const ranks = this.of.furthest?.[field];
    heads.sort((a, b) => (ranks ? ranks.indexOf(b.value) - ranks.indexOf(a.value) : 0)
      || Number(!!a.stamp.by.agent) - Number(!!b.stamp.by.agent) || newer(a.stamp, b.stamp));
  }

  restamp(id: string, stamp: Stamp): void {
    const row = this.rows.get(id);
    if (!row) return;
    for (const [path, heads] of row.heads) if (heads.some(h => h.stamp.act === stamp.act)) {
      const current = heads.map(h => h.stamp.act === stamp.act ? { ...h, stamp } : h);
      this.#rank(path.split("/")[0]!, current);
      row.heads.set(path, current);
    }
    const mark = row.gone?.get(stamp.act);
    if (mark) row.gone!.set(stamp.act, { ...mark, stamp });
    if (row.made.act === stamp.act) { row.made = stamp; this.#ordered = undefined; }
    if (row.last.act === stamp.act) row.last = [...row.heads.values()].flatMap(heads => heads.map(h => h.stamp)).reduce((a, b) => newer(a, b) < 0 ? a : b, stamp);
    if (this.last?.act === stamp.act) this.last = row.last;
    row.shown = undefined;
  }

  revision(id: string): Revision {
    const row = this.rows.get(id);
    const basis = row ? [...row.heads].map(([path, heads]) => [path, ...heads.map(h => h.stamp.act).sort()]).sort(([a], [b]) => a! < b! ? -1 : 1) : [];
    return JSON.stringify([this.of.name, id, digest(JSON.stringify([basis, [...row?.gone?.keys() ?? []].sort()]))]) as Revision;
  }

  #since(row: Row, seen: readonly ActId[], fields?: readonly string[], own?: ActId): string[] {
    return [...new Set([...row.heads].flatMap(([path, heads]) => {
      const key = path.split("/")[0]!;
      return (!fields || fields.includes(key)) && heads.some(h => h.stamp.act !== own && !seen.includes(h.stamp.act)) ? [key] : [];
    }))].sort();
  }

  heads(id: string, path: string): readonly Head[] { return this.rows.get(id)?.heads.get(path) ?? NONE; }

  fate(id: string): "here" | "deleted" | "travelling" {
    const row = this.rows.get(id);
    return this.missing(id).length ? "travelling" : this.get(id) ? "here" : row?.gone && !alive(row) ? "deleted" : "travelling";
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
    const declared = !!this.of.kind, open: Open[] = [];
    const found: Record<string, unknown> = { id: row.id, made: row.made, last: row.last };
    if (declared) {
      const name = Object.keys(this.of.key!)[0]!;
      Object.defineProperties(found, { made: { enumerable: false }, last: { enumerable: false } });
      if (name !== "id") { Object.defineProperty(found, "id", { enumerable: false }); found[name] = row.id; }
      const from = this.missing(row.id);
      if (from.length) open.push({ is: "incomplete", waiting: from.length, since: from.map(x => x.since).sort()[0]!, from: [...new Set(from.map(x => x.device))].sort() });
      for (const mark of row.gone?.values() ?? []) open.push({ is: "deleted-unseen", wrote: mark.stamp, since: this.#since(row, mark.seen) });
      for (const rival of this.rivals(row.id)) open.push({ is: "other-value", field: rival.field, value: rival.value as Json, wrote: rival.stamp });
      found.$ = { of: this.of.name, revision: this.revision(row.id), made: row.made, last: row.last, private: this.of.place === "device", open };
    }
    for (const [name, type] of this.#fields) {
      const head = row.heads.get(name)?.[0];
      if (type.each) {
        const members = inner.get(name);
        if (!members) { found[name] = type.each === "set" || type.merges === "each" ? NONE : EMPTY; continue; }
        if (type.each === "set") {
          const keys: string[] = [];
          for (const [key, heads] of members) if (heads.some(one => one.value === true)) keys.push(key);
          found[name] = keys.sort();
          continue;
        }
        const held = members.filter(([, heads]) => heads[0]!.value !== null && !heads[0]!.unreadable).sort(([x], [y]) => x < y ? -1 : 1);
        if (type.merges === "each") held.sort(([a, first], [b, next]) => created(first[0]!.stamp, next[0]!.stamp) || (a < b ? -1 : 1));
        const values = new Map(held.map(([key, heads]) => [key, heads[0]!.value]));
        if (type.merges === "each") found[name] = [...new Set([...(head?.value as string[] ?? []), ...values.keys()])].filter(key => values.has(key)).map(key => values.get(key));
        else found[name] = Object.fromEntries(values);
      } else if (head && head.value !== null && !head.unreadable) {
        const since = head.seen && this.#since(row, head.seen, this.of.countsFor?.[name], head.stamp.act);
        if (since?.length) {
          found[name] = null;
          open.push({ is: "in-question", field: name, value: head.value as Json, wrote: head.stamp, since });
        } else found[name] = type.apart ? (declared ? { long: true, length: head.length } : head.stamp.act) : head.value;
      } else if (declared) {
        if (head?.unreadable) open.push({ is: "unreadable", field: name });
        found[name] = type.apart ? { long: true, length: 0 } : type.optional ? null : (type as Solid<unknown>).empty;
      } else if (!type.optional) return null;
    }
    return freeze(found) as Rec<any>;
  }

  *all(): Iterable<Rec<any>> {
    for (const id of this.#ordered ??= [...this.rows.values()].sort((a, b) => created(a.made, b.made) || (a.id < b.id ? -1 : 1)).map(row => row.id)) { const found = this.get(id); if (found) yield found; }
  }

  rivals(id: string): Rival[] {
    const row = this.rows.get(id);
    if (!row) return [];
    return [...row.heads].flatMap(([field, heads]) => {
      const set = this.of.fields[field.split("/")[0]!]?.each === "set";
      if (set || heads.length < 2 || this.of.quiet?.includes(field.split("/")[0]!) || this.of.fields[field]?.merges === "each") return [];
      return heads.slice(1).filter(head => head.value === APART || !same(head.value, heads[0]!.value)).map(head => ({ field, value: head.value, stamp: head.stamp }));
    }).sort((a, b) => a.field < b.field ? -1 : a.field > b.field ? 1 : newer(a.stamp, b.stamp));
  }

  toText(ids?: ReadonlySet<string>): string {
    const stamps: Stamp[] = [], paths: string[] = [];
    const place = <T>(list: T[], known: Map<T, number>, item: T): number => {
      let at = known.get(item);
      if (at === undefined) { known.set(item, at = list.length); list.push(item); }
      return at;
    };
    const stampAt = new Map<Stamp, number>(), pathAt = new Map<string, number>();
    const rows = (ids ? [...ids].map(id => this.rows.get(id)!) : [...this.rows.values()]).map(row => [
      row.id, place(stamps, stampAt, row.made), place(stamps, stampAt, row.last),
      [...row.heads].flatMap(([path, heads]) => [place(paths, pathAt, path), heads.flatMap(head => [place(stamps, stampAt, head.stamp), head.seen || head.unreadable || head.length !== undefined || Array.isArray(head.value) ? [head.value, head.seen, head.length, head.unreadable] : head.value])]),
      [...row.gone ?? NONE],
    ]);
    return JSON.stringify({ paths, newer: this.newer, refused: this.refused, last: this.last && place(stamps, stampAt, this.last), stamps, rows });
  }

  overlay(text: string): void {
    const delta = Table.from(this.of, text);
    for (const [id, row] of delta.rows) { this.rows.set(id, row); this.dirty.add(id); }
    this.last = delta.last;
    this.newer = delta.newer;
    this.refused = delta.refused;
    this.#ordered = undefined;
  }

  static from(of: AnyCollection, text: string): Table {
    const table = new Table(of);
    const { newer = 0, refused = 0, paths, last: newest, stamps, rows } = JSON.parse(text) as { newer?: number; refused?: number; paths: string[]; last?: number; stamps: Stamp[]; rows: [string, number, number, (number | unknown[])[], [string, { stamp: Stamp; seen: ActId[] }][]][] };
    table.newer = newer;
    table.refused = refused;
    if (newest !== undefined) table.last = stamps[newest];
    for (const [id, made, last, flat, gone] of rows) {
      const heads = new Map<string, Head[]>();
      for (let i = 0; i < flat.length; i += 2) {
        const pairs = flat[i + 1] as unknown[], list: Head[] = [];
        for (let k = 0; k < pairs.length; k += 2) {
          const stamp = stamps[pairs[k] as number]!, raw = pairs[k + 1];
          if (!Array.isArray(raw)) list.push({ stamp, value: raw });
          else list.push({ stamp, value: raw[0], ...(raw[1] && { seen: raw[1] }), ...(raw[2] != null && { length: raw[2] }), ...(raw[3] && { unreadable: true }) });
        }
        heads.set(paths[flat[i] as number]!, list);
      }
      table.rows.set(id, { id, heads, made: stamps[made]!, last: stamps[last]!, ...(gone.length ? { gone: new Map(gone) } : {}) });
    }
    return table;
  }
}
