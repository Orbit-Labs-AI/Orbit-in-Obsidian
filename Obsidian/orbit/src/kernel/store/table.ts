import { canonical, digest, namedAuthor, parents, type AboutPaths, type Act, type ActId, type Change, type Origin } from "./act.ts";
import type { Stamp } from "../declare.ts";
import type { AnyCollection, Open, Rec, Revision } from "./record.ts";
import type { Fields, Json, Solid, Type } from "./schema.ts";
import { created, Order, stampOf } from "./seen.ts";

export { created };
export interface Head { readonly stamp: Stamp; readonly value: unknown; readonly about?: AboutPaths; readonly length?: number; readonly unreadable?: true; readonly unverified?: true }
interface Snapshot { origin: Origin; stamp: Stamp; values: Record<string, Head>; replaced?: true; joined?: Record<string, Stamp[]> }
export interface Row {
  snapshots?: Snapshot[];
  id: string; made?: Stamp; last: Stamp; tips: Stamp[]; heads: Map<string, Head[]>;
  first?: Map<string, Stamp>; holes?: Set<string>; shown?: Rec<any> | undefined; deleted?: boolean | undefined;
}
export interface DeviceAnswer { readonly op: string; readonly sum: string; readonly out?: unknown; readonly targets: readonly Pick<Change, "in" | "id">[] }
export interface Rival { readonly field: string; readonly value: unknown; readonly stamp: Stamp }

export const GONE = "$gone", ORDER = "$order/";
const NONE: readonly never[] = Object.freeze([]);
const first = (path: string) => path.slice(0, path.indexOf("/") < 0 ? path.length : path.indexOf("/"));
const under = (path: string, name: string) => path === name || path.startsWith(name + "/") || path === ORDER + name;
export const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === "object" && typeof b === "object" && canonical(a) === canonical(b));
export const freeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) for (const inner of Object.values(Object.freeze(value))) freeze(inner);
  return value;
};
const equal = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(id => b.has(id));
interface Standing { readonly paths: readonly (readonly [path: string, acts: readonly string[]])[]; readonly devices: readonly string[]; readonly holes: readonly string[]; readonly last: readonly string[] }
const members = (type?: Type<any>) => type?.merges && type.merges !== "words";
const EMPTY_DIGEST = digest("");
const long = (head?: Head, device = false) => ({ long: true, length: head?.length ?? 0, digest: typeof head?.value === "string" ? (device ? digest(head.value) : head.value) : EMPTY_DIGEST });

export class Table {
  readonly of: AnyCollection;
  readonly print: string;
  readonly rows = new Map<string, Row>();
  readonly answers = new Map<string, DeviceAnswer>();
  readonly dirty = new Set<string>();
  readonly #order: Order;
  readonly #fields: Map<string, Type<any>>;
  readonly #key: string;
  #ordered: string[] | undefined;
  #last: (Stamp & { read: number }) | undefined;
  #shared: Stamp | undefined | null;
  missing: (id: string) => readonly { device: string; since: string }[] = () => NONE;

  constructor(of: AnyCollection, order = new Order()) {
    this.of = of;
    this.#order = order;
    this.#fields = new Map(Object.entries(of.fields as Fields));
    this.#key = Object.keys(of.key)[0]!;
    this.print = digest(JSON.stringify([of.key, of.countsFor, of.furthest, of.quiet, ...(of.oldRights || of.countsFor ? ["import-heads", of.oldRights, of.oldStates] : []), [...this.#fields].map(([name, t]) => [name, t.json, t.maybe, t.merges])]));
  }

  #earlier = (a: Stamp, b: Stamp) => this.#order.compare(a, b) < 0 ? a : b;
  #later = (a: Stamp, b: Stamp) => this.#order.compare(a, b) > 0 ? a : b;
  name = (id: string) => this.#order.name(id);
  key(row: Rec<any>): string { return row[this.#key] as string; }
  history(id: string, from: string) {
    return this.rows.get(id)?.snapshots?.filter(s => s.origin.from === from)
      .sort((a, b) => this.#order.compare(this.#order.stamp(a.stamp), this.#order.stamp(b.stamp))) ?? [];
  }
  locallySet(id: string, field: string): boolean {
    for (const path of this.rows.get(id)?.heads.keys() ?? []) {
      if (under(path, field) && this.heads(id, path).some(head => !head.stamp.old)) return true;
    }
    return false;
  }
  source(id: string, bases: readonly Snapshot[]): Table {
    const table = new Table(this.of, this.#order), last = bases.at(-1)?.stamp;
    if (!last) return table;
    const heads = new Map<string, Head[]>(), first = new Map<string, Stamp>();
    for (const base of bases) for (const [path, head] of Object.entries(base.values)) {
      const list = heads.get(path) ?? [];
      for (const stamp of base.joined?.[path] ?? [head.stamp]) {
        if (!list.some(h => h.stamp.act === stamp.act)) list.push({ ...head, stamp });
      }
      first.set(path, head.stamp);
      heads.set(path, list);
    }
    table.rows.set(id, { id, made: last, last, tips: bases.map(s => s.stamp), heads, first });
    return table;
  }
  #shown(row: Row, stamp: Stamp, made = false): Stamp {
    const origin = row.snapshots?.find(s => this.name(s.stamp.act) === this.name(stamp.act))?.origin;
    if (!origin) {
      if (namedAuthor(stamp.by)) return stamp;
      const { by, ...unknown } = stamp;
      return unknown;
    }
    const bound = made ? row.snapshots?.findLast(s => s.origin.bound)?.origin.bound : origin.bound;
    const { from, place, edition } = origin, { by, at } = (made ? origin.made : origin) ?? {};
    return { act: stamp.act, n: stamp.n, device: null, old: { from, place, ...(bound && { bound }), ...(edition && { edition }), ...(namedAuthor(stamp.by) && { broughtBy: stamp.by }) },
      ...(namedAuthor(by) && { by }), ...(at !== undefined && { at }) };
  }
  #track(stamp: Stamp): void {
    this.#last = { ...stamp, read: (this.#last?.read ?? 0) + 1 };
    if (this.#shared !== null) this.#trackShared(stamp);
  }
  #trackShared(stamp: Stamp): void {
    if (!this.#order.personal.has(stamp.act) && (!this.#shared || created(this.#shared, stamp) < 0)) this.#shared = stamp;
  }
  get last(): Stamp | undefined { return this.newest(); }
  newest(scope?: "shared"): Stamp | undefined {
    if (!scope) return this.#last;
    if (this.#shared === null) {
      this.#shared = undefined;
      for (const row of this.rows.values()) this.#trackShared(this.#shown(row, row.last));
    }
    return this.#shared;
  }
  accepts(path: string, value: unknown): boolean {
    if (path === GONE) return value === true || value === null;
    if (path.startsWith(ORDER)) return this.#fields.get(path.slice(ORDER.length))?.merges === "each" && (value === null || (Array.isArray(value) && value.every(k => typeof k === "string")));
    const field = first(path), type = this.#fields.get(field);
    if (!type || Boolean(members(type)) !== (path !== field)) return false;
    if (path === field) return value === null || type.check(value).ok;
    const key = path.slice(field.length + 1);
    return !!key && key.length <= 200 && (!type.names || type.names.check(key).ok) && (value === null || (type.plain && value === true) || type.of!.check(value).ok);
  }

  fold(stamp: Stamp, change: Change, twin = false): void {
    const { id, made, set, old } = change;
    const chosen = this.#order.stamp(stamp);
    let row = this.rows.get(id);
    if (!row) this.rows.set(id, row = { id, heads: new Map(), tips: [], last: chosen });
    if (made) row.made = row.made ? this.#earlier(row.made, chosen) : chosen;
    if (made || twin || !row.made) this.#ordered = undefined;
    this.dirty.add(id);
    row.shown = row.deleted = undefined;
    let snapshot: Snapshot | undefined;
    if (old && !twin) {
      const bases = this.history(id, old.from).filter(one => change.seen.some(parent => this.name(parent) === this.name(one.stamp.act)));
      const base = bases.at(-1);
      snapshot = { origin: old, stamp: chosen, values: Object.assign(Object.create(null), base?.values) };
      for (const prior of bases) prior.replaced = true;
      if (base?.joined) snapshot.joined = Object.assign(Object.create(null), base.joined);
      if (bases.length > 1) for (const [path, head] of Object.entries(snapshot.values)) {
        if (Object.hasOwn(set, path) || !bases.every(one => same(one.values[path]?.value, head.value))) continue;
        const peers = bases.flatMap(one => one.joined?.[path] ?? [one.values[path]!.stamp]);
        if (peers.some(s => this.name(s.act) !== this.name(head.stamp.act))) (snapshot.joined ??= Object.create(null))[path] = peers;
      }
    }
    for (const [path, value] of Object.entries(set)) {
      const type = this.#fields.get(first(path));
      if (type?.merges === "each" && value !== null && path.includes("/")) {
        const seen = row.first?.get(path);
        (row.first ??= new Map()).set(path, seen ? this.#earlier(seen, chosen) : chosen);
      }
      if (twin) continue;
      const removed: readonly string[] = change.over && Object.hasOwn(change.over, path) ? change.over[path]!.map(this.name) : NONE;
      const heads = (row.heads.get(path) ?? []).filter(h => !removed.includes(this.name(h.stamp.act)) && this.name(h.stamp.act) !== this.name(stamp.act));
      const about = change.for && Object.hasOwn(change.for, path) ? change.for[path] : undefined;
      const keep = type?.apart && typeof value === "string", valid = this.accepts(path, value);
      heads.push({ stamp: chosen, value: keep && this.of.place !== "device" ? digest(value) : value, ...(keep && { length: value.length }), ...(about && { about }), ...(about && old && path !== GONE && !this.of.oldStates?.includes(first(path)) && { unverified: true }), ...(!valid && { unreadable: true }) });
      row.heads.set(path, heads);
      if (snapshot) {
        snapshot.values[path] = heads.at(-1)!;
        if (snapshot.joined) delete snapshot.joined[path];
      }
    }
    if (snapshot) (row.snapshots ??= []).push(snapshot);
    if (this.#order.skipped.size) for (const parent of parents(change)) if (!this.#order.seen.has(parent)) (row.holes ??= new Set()).add(parent);
    if (!twin && (made || old && !set[GONE] || Object.keys(set).some(path => path !== GONE))) {
      const seen = change.seen.map(this.name);
      row.tips = row.tips.filter(s => !seen.includes(this.name(s.act)) && this.name(s.act) !== this.name(stamp.act));
      row.tips.push(chosen);
    }
    if (twin) {
      if (this.#shared && this.name(this.#shared.act) === this.name(chosen.act)) this.#shared = null;
      row.last = [...row.tips, ...row.heads.get(GONE)?.map(h => h.stamp) ?? []].map(this.#order.stamp).reduce(this.#later, chosen);
    } else row.last = this.#later(row.last, chosen);
    this.#track(this.#shown(row, chosen));
  }

  replay(acts: Iterable<Act>): void {
    for (const line of this.#order.replay(acts)) for (const c of line.do) if (c.in === this.of.id) this.fold(stampOf(line), c);
  }
  lastChanges(id: string): string[] {
    const row = this.rows.get(id);
    return row ? [...row.tips.map(s => this.#order.stamp(s).act), ...[...row.holes ?? []].map(name => "?" + name)] : [];
  }
  #standing(id: string, key: string, set?: Change["set"]): string[] {
    if (key === "*") return this.lastChanges(id);
    const ids = new Set<string>();
    for (const [path, heads] of this.rows.get(id)?.heads ?? []) if (under(path, key) && (!set || !Object.hasOwn(set, path))) {
      for (const head of heads) ids.add(this.#order.stamp(head.stamp).act);
    }
    if (set && Object.keys(set).some(p => under(p, key))) ids.add("this");
    return [...ids];
  }
  change(id: string, set: Change["set"], made = false, original: NonNullable<Change["for"]> = {}): Change {
    const row = this.rows.get(id), over: Record<string, string[]> = Object.create(null), about: Record<string, AboutPaths> = Object.create(null);
    const seen = [...row?.tips.map(s => this.#order.stamp(s).act) ?? [], ...this.heads(id, GONE).map(h => h.stamp.act)];
    for (const [path, value] of Object.entries(set)) {
      const heads = this.heads(id, path);
      if (heads.length) over[path] = heads.map(h => h.stamp.act);
      const fields = path === GONE ? ["*"] : this.of.countsFor?.[first(path)];
      if (Object.hasOwn(original, path)) about[path] = original[path]!;
      else if (value !== null && Array.isArray(fields)) about[path] = Object.fromEntries(fields.map(key => [key, this.#standing(id, key, set)]));
    }
    return { in: this.of.id, id, ...(made && { made }), seen, set: { ...set }, ...(Object.keys(over).length && { over: { ...over } }), ...(Object.keys(about).length && { for: { ...about } }) };
  }

  #since(id: string, head: Head): readonly string[] {
    if (!head.about) return NONE;
    if (head.unverified) return Object.keys(head.about);
    return Object.entries(head.about).filter(([key, then]) => !equal(new Set(this.#standing(id, key).map(this.name)),
      new Set(then.map(one => this.name(one === "this" ? head.stamp.act : one))))).map(([key]) => key).sort();
  }
  compare(path: string, a: Head, b: Head): number {
    const field = first(path), far = this.of.furthest?.[field], member = field !== path && this.#fields.get(field)?.merges !== "persons";
    if (a.stamp.old || b.stamp.old) {
      if (!a.stamp.old || !b.stamp.old) return a.stamp.old ? 1 : -1;
      const order = this.of.oldRights?.[field];
      if (Array.isArray(order)) return order.indexOf(b.value) - order.indexOf(a.value) || this.#order.compare(a.stamp, b.stamp);
      if (order === "remove" && member) return Number(b.value === null) - Number(a.value === null);
    }
    return (Array.isArray(far) ? far.indexOf(b.value) - far.indexOf(a.value) : 0)
      || (member ? Number(a.value === null) - Number(b.value === null) : 0)
      || Number(!!a.stamp.by?.agent) - Number(!!b.stamp.by?.agent) || this.#order.compare(b.stamp, a.stamp);
  }
  heads(id: string, path: string): readonly Head[] {
    const row = this.rows.get(id), list = row?.heads.get(path);
    if (!list) return NONE;
    if (list.length === 1 && !row!.snapshots && !this.#order.first.size && namedAuthor(list[0]!.stamp.by)) return list;
    let all = list.map(head => ({ ...head, stamp: this.#shown(row!, this.#order.stamp(head.stamp)) }));
    if (all.length > 1 && all.some(h => !h.stamp.old)) for (const snapshot of row!.snapshots ?? []) {
      const peers = snapshot.joined?.[path];
      if (!peers || snapshot.replaced) continue;
      const known = peers.map(s => this.name(s.act));
      if (known.some(name => !all.some(h => this.name(h.stamp.act) === name))) all = all.filter(h => !known.includes(this.name(h.stamp.act)));
    }
    all.sort((a, b) => Number(!!this.#since(id, a).length) - Number(!!this.#since(id, b).length) || this.compare(path, a, b));
    return all;
  }
  #stands(id: string, pending = this.missing(id)): Standing {
    const row = this.rows.get(id);
    return {
      paths: row ? Array.from(row.heads, ([path, heads]) => [path, heads.map(h => this.#order.stamp(h.stamp).act)]) : [],
      devices: pending.map(p => p.device), holes: [...row?.holes ?? []], last: this.lastChanges(id),
    };
  }
  revision(id: string): Revision { return this.#seal(id, this.#stands(id)); }
  #seal(id: string, { paths, devices, holes, last }: Standing): Revision {
    const fields = new Map<string, string[]>();
    for (const [path, acts] of paths) {
      const key = path.startsWith(ORDER) ? path.slice(ORDER.length) : first(path);
      if (!fields.has(key)) fields.set(key, []);
      const mark = JSON.stringify([path, ...acts.toSorted()]);
      fields.get(key)!.push(mark);
      if (path !== key && this.#fields.get(key)?.merges === "persons") fields.set(path, [mark]);
    }
    const marks = Object.fromEntries([...fields.keys()].sort().map(k => [k, digest(fields.get(k)!.sort().join())]));
    if (devices.length || holes.length) marks.$incomplete = digest(JSON.stringify([devices.toSorted(), holes.toSorted()]));
    return JSON.stringify([this.of.id, id, marks, digest(last.toSorted().join())]) as Revision;
  }
  #hidden(row: Row): boolean {
    if (row.deleted !== undefined) return row.deleted;
    const gone = row.heads.get(GONE);
    return row.deleted = !!gone?.length && gone.every(h => h.value) && gone.some(h => !this.#since(row.id, h).length);
  }
  fate(id: string): "here" | "deleted" | "travelling" {
    const row = this.rows.get(id);
    return !row || this.missing(id).length ? "travelling" : this.#hidden(row) ? "deleted" : "here";
  }
  get(id: string): Rec<any> | undefined {
    const row = this.rows.get(id);
    return row && !this.#hidden(row) ? row.shown ?? this.#record(id) : undefined;
  }
  deleted(id: string): Rec<any> | undefined {
    const row = this.rows.get(id);
    return row && this.#hidden(row) ? this.#record(id) : undefined;
  }
  #record(id: string): Rec<any> | undefined {
    const row = this.rows.get(id);
    if (!row) return undefined;
    if (row.shown) return row.shown;
    const open: Open[] = [], from = this.missing(id), found: Record<string, unknown> = Object.create(null);
    if (from.length || row.holes?.size) open.push({ is: "incomplete", waiting: from.length, since: from.map(x => x.since).sort()[0] ?? row.last.at!, from: [...new Set(from.map(x => x.device))].sort() });
    const gone = this.heads(id, GONE);
    if (!this.#hidden(row)) for (const h of gone) if (h.value) open.push({ is: "deleted-unseen", wrote: h.stamp, since: this.#since(id, h) });
    const lists = new Map<string, [string, unknown][]>();
    for (const path of [...row.heads.keys()].sort()) {
      if (path === GONE) continue;
      const field = first(path), type = this.#fields.get(field), all = this.heads(id, path);
      const settled = all.length === 1 && !all[0]!.about && !all[0]!.unreadable;
      const good = settled ? all : all.filter(h => !h.unreadable && !this.#since(id, h).length), top = good[0];
      if (!settled) {
        if (all.some(h => h.unreadable)) open.push({ is: "unreadable", field: path });
        if (!good.some(h => h.value !== null)) for (const h of all) if (h.value !== null && h.about && !h.unreadable)
          open.push({ is: "in-question", field: path, value: h.value as Json, wrote: h.stamp, since: this.#since(id, h) });
      }
      if (!type || !top) continue;
      if (type.merges !== "persons" && !type.plain && !this.of.quiet?.includes(field)) for (const h of good.slice(1)) {
        if (!same(h.value, top.value)) open.push({ is: "other-value", field: path, value: (type.apart ? long(h, this.of.place === "device") : h.value) as Json, wrote: h.stamp });
      }
      if (top.value === null) continue;
      if (top.stamp.old && this.of.oldRights?.[field] === "remove" && row.snapshots?.some(s => !s.replaced && !s.values[path]?.value)) {
        open.push({ is: "other-value", field: path, value: top.value as Json, wrote: top.stamp });
        continue;
      }
      if (path === field) found[field] = type.apart ? long(top, this.of.place === "device") : top.value;
      else {
        if (!lists.has(field)) lists.set(field, []);
        const key = path.slice(field.length + 1);
        lists.get(field)!.push([key, type.plain && top.value === true ? key : top.value]);
      }
    }
    for (const [field, type] of this.#fields) {
      if (!members(type)) { found[field] ??= type.apart ? long() : type.maybe ? null : (type as Solid<unknown>).empty; continue; }
      const held = lists.get(field) ?? [], most = Number(type.json.maxItems ?? type.json.maxProperties);
      if (held.length > most) open.push({ is: "too-many", field, has: held.length, most });
      if (type.merges === "each") {
        const order = this.heads(id, ORDER + field).find(h => !h.unreadable)?.value as string[] | undefined;
        const at = new Map(order?.map((key, i) => [key, i]));
        const earliest = (key: string) => row.first!.get(field + "/" + key)!;
        held.sort(([a], [b]) => (at.get(a) ?? Infinity) - (at.get(b) ?? Infinity) || this.#order.compare(earliest(a), earliest(b)) || (a < b ? -1 : 1));
        found[field] = held.map(([, value]) => value);
      } else found[field] = Object.fromEntries(held);
    }
    const stands = this.#stands(id, from), seal = () => this.#seal(id, stands);
    let revision: Revision | undefined;
    const about = Object.freeze({
      of: this.of.id, get revision() { return revision ??= seal(); },
      made: freeze(this.#shown(row, row.made ?? row.last, true)), last: freeze(this.#shown(row, row.last)), private: this.#order.privateIds.has(id), open: freeze(open),
    });
    return row.shown = freeze({ [this.#key]: id, ...found, $: about }) as Rec<any>;
  }
  #ids(): string[] {
    return this.#ordered ??= [...this.rows.values()].sort((a, b) => Number(this.#order.privateIds.has(a.id)) - Number(this.#order.privateIds.has(b.id)) || created(a.made ?? a.last, b.made ?? b.last) || (a.id < b.id ? -1 : 1)).map(row => row.id);
  }
  *deletedOf(): Iterable<Rec<any>> {
    for (const id of this.#ids()) {
      const found = this.deleted(id); if (found) yield found;
    }
  }
  *all(scope?: "shared"): Iterable<Rec<any>> {
    for (const id of this.#ids()) {
      const found = this.get(id); if (found && !(scope && found.$.private)) yield found;
    }
  }
  rivals(id: string): Rival[] {
    return this.get(id)?.$.open.flatMap(o => o.is === "other-value" ? [{ field: o.field, value: o.value, stamp: o.wrote }] : []) ?? [];
  }

  toText(ids?: ReadonlySet<string>): string {
    const stamps: Stamp[] = [], at = new Map<string, number>();
    const index = (s: Stamp) => { if (!at.has(s.act)) at.set(s.act, stamps.push(s) - 1); return at.get(s.act)!; };
    const rows = [...ids ?? this.rows.keys()].flatMap(id => {
      const r = this.rows.get(id);
      return r ? [[id, r.made ? index(r.made) : null, index(r.last), r.tips.map(index), [...r.heads].map(([p, hs]) => [p, hs.map(({ stamp, ...h }) => [index(stamp), h])]),
        r.first && [...r.first].map(([p, s]) => [p, index(s)]), r.holes && [...r.holes], r.snapshots]] : [];
    });
    return JSON.stringify({ rows, stamps, ...(this.answers.size && { answers: [...this.answers] }) });
  }
  overlay(text: string, delta = false): void {
    const { stamps, rows, answers } = JSON.parse(text) as { answers?: [string, DeviceAnswer][]; stamps: Stamp[]; rows: [string, number | null, number, number[], [string, [number, Omit<Head, "stamp">][]][], [string, number][] | null, string[] | null, Snapshot[] | null][] };
    for (const [id, made, last, tips, heads, first, holes, snapshots] of rows) this.rows.set(id, {
      ...(snapshots && { snapshots }),
      id, ...(made !== null && { made: stamps[made]! }), last: stamps[last]!, tips: tips.map(i => stamps[i]!),
      heads: new Map(heads.map(([p, hs]) => [p, hs.map(([i, h]) => ({ ...h, stamp: stamps[i]! }))])),
      ...(first && { first: new Map(first.map(([p, i]) => [p, stamps[i]!])) }), ...(holes && { holes: new Set(holes) }),
    });
    if (answers) for (const [key, answer] of answers) this.answers.set(key, answer);
    if (delta) for (const [id] of rows) this.dirty.add(id);
    for (const [id] of rows) {
      const row = this.rows.get(id)!;
      this.#track(this.#shown(row, row.last));
    }
    this.#ordered = undefined;
  }
  /** The same records, of which only `ids` can be changed: all others stay the objects that they are, in both tables. */
  copy(ids: Iterable<string>): Table {
    const table = new Table(this.of, this.#order);
    for (const [id, row] of this.rows) table.rows.set(id, row);
    for (const id of ids) {
      const row = this.rows.get(id);
      if (row) table.rows.set(id, {
        ...row, tips: [...row.tips], heads: new Map(row.heads), ...(row.first && { first: new Map(row.first) }), ...(row.holes && { holes: new Set(row.holes) }),
        ...(row.snapshots && { snapshots: row.snapshots.map(one => ({ ...one })) }),
      });
    }
    for (const [key, answer] of this.answers) table.answers.set(key, answer);
    table.#last = this.#last;
    table.#shared = this.#shared;
    return table;
  }
  static from(of: AnyCollection, text: string, order?: Order): Table {
    const table = new Table(of, order);
    table.overlay(text);
    return table;
  }
}
