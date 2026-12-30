import { canonical, digest, namedAuthor, parents, type AboutPaths, type Act, type ActId, type Change, type Origin } from "./act.ts";
import type { Stamp } from "../declare.ts";
import type { AnyCollection, Open, Rec, Revision } from "./record.ts";
import type { Fields, Json, Solid, Type } from "./schema.ts";
import { created, Order, stampOf } from "./seen.ts";

export { created };
export interface Recovery { readonly schema: unknown; accepts(path: string, value: unknown): boolean }
export interface Head { readonly stamp: Stamp; readonly value: unknown; readonly prior?: Pick<Head, "stamp" | "value">; readonly about?: AboutPaths; readonly length?: number; readonly unreadable?: true; readonly unverified?: true }
interface Snapshot { origin: Origin; stamp: Stamp; values: Record<string, Head>; replaced?: true; joined?: Record<string, Stamp[]> }
type PackedHead = [number, Omit<Head, "stamp">];
type PackedSnapshot = [Omit<Snapshot, "stamp" | "values">, number, [string, number | PackedHead][]];
type PackedRow = [string, number | null, number, number[], [string, PackedHead[]][], [string, number][] | null, string[] | null, (Snapshot | PackedSnapshot)[] | null];
export interface Row {
  snapshots?: Snapshot[];
  id: string; made?: Stamp; last: Stamp; tips: Stamp[]; heads: Map<string, Head[]>;
  first?: Map<string, Stamp>; holes?: Set<string>; shown?: Rec<any> | undefined; deleted?: boolean | undefined;
}
export interface DeviceAnswer { readonly op: string; readonly sum: string; readonly out?: unknown; readonly targets: readonly Pick<Change, "in" | "id">[] }
export interface Rival { readonly field: string; readonly value: unknown; readonly stamp: Stamp }

export const GONE = "$gone";
export const ORDER = "$order/";
const NONE: readonly never[] = Object.freeze([]);
const first = (path: string) => path.slice(0, path.indexOf("/") < 0 ? path.length : path.indexOf("/"));
const under = (path: string, name: string) => path === name || path.startsWith(name + "/") || path === ORDER + name;
export const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === "object" && typeof b === "object" && canonical(a) === canonical(b));
export const freeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) for (const inner of Object.values(Object.freeze(value))) freeze(inner);
  return value;
};
const equal = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(id => b.has(id));
const members = (type: Type<any>): type is Type<any> & { readonly member: Type<any> } =>
  !!type.merges && type.merges !== "words";
const EMPTY_DIGEST = digest("");
const long = (head?: Head, device = false) => ({ long: true, length: head?.length ?? 0, digest: typeof head?.value === "string" ? (device ? digest(head.value) : head.value) : EMPTY_DIGEST });

export class Table {
  readonly of: AnyCollection;
  readonly print: string;
  readonly rows = new Map<string, Row>();
  readonly answers = new Map<string, DeviceAnswer>();
  readonly dirty = new Set<string>();
  readonly #order: Order;
  #captured: Map<string, Row> | undefined;
  readonly #fields: Map<string, Type<any>>;
  readonly #key: string;
  #ordered: string[] | undefined;
  #last: (Stamp & { read: number }) | undefined;
  #shared: Stamp | undefined | null;
  #ruling?: { act: ActId; allowed: boolean };
  missing: (id: string) => readonly { device: string; since: string }[] = () => NONE;

  readonly recovery: Recovery | undefined;
  readonly review: ((act: Act, change: Change) => boolean) | undefined;
  readonly #proof: ((act: Act) => boolean) | undefined;
  readonly #stampFor: (act: Act) => Stamp;
  readonly #rank: ((act: Act) => number) | undefined;
  readonly #teamProof: boolean;
  constructor(
    of: AnyCollection,
    order = new Order(),
    recovery?: Recovery,
    review?: (act: Act, change: Change) => boolean,
    proof?: (act: Act) => boolean,
    stampFor: (act: Act) => Stamp = stampOf,
    rank?: (act: Act) => number,
    teamProof = false,
  ) {
    this.review = review;
    this.#proof = proof;
    this.#stampFor = stampFor;
    this.#rank = rank;
    this.#teamProof = teamProof;
    this.of = of;
    this.recovery = recovery;
    this.#order = order;
    this.#fields = new Map(Object.entries(of.fields as Fields));
    this.#key = Object.keys(of.key)[0]!;
    this.print = digest(JSON.stringify([
      teamProof ? "packed-snapshots-v2-stamp-key-team" : "packed-snapshots-v2-stamp-key",
      ...(recovery ? [recovery.schema] : []), of.key, of.countsFor, of.furthest, of.quiet,
      ...(of.authorOnly ? ["author-only-by-log", of.authorOnly] : []),
      ...(of.oldRights || of.countsFor ? ["import-heads", of.oldRights, of.oldStates] : []),
      [...this.#fields].map(([name, t]) => [name, t.json, t.maybe, t.merges]),
    ]));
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
    return {
      act: stamp.act, n: stamp.n, device: null,
      ...(stamp.key ? { key: stamp.key } : stamp.group ? { group: stamp.group } : undefined),
      old: { from, place, ...(bound && { bound }), ...(edition && { edition }), ...(namedAuthor(stamp.by) && { broughtBy: stamp.by }) },
      ...(namedAuthor(by) && { by }), ...(at !== undefined && { at }),
    };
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
    if (!type) return false;
    if (!members(type)) return path === field && (value === null || type.check(value).ok);
    const key = path.slice(field.length + 1);
    return !!key && key.length <= 200 && (!type.names || type.names.check(key).ok) && (value === null || (type.plain && value === true) || type.member.check(value).ok);
  }

  #isPrivate(row: Row): boolean { return this.#order.personal.has(row.last.act); }

  erase(id: string, mine?: boolean): boolean {
    const row = this.rows.get(id);
    if (!row || (mine !== undefined && this.#isPrivate(row) !== mine)) return false;
    this.rows.delete(id);
    this.dirty.add(id);
    this.#ordered = undefined;
    return true;
  }

  #prior(id: string, path: string, value: unknown, removed: readonly string[]): Head["prior"] {
    if (!this.recovery || !removed.length || value === null || this.recovery.accepts(path, value)) return;
    for (const head of this.heads(id, path)) {
      if (!removed.includes(this.name(head.stamp.act))) continue;
      if (head.value === null) return;
      if (!head.unreadable && this.recovery.accepts(path, head.value)) return { value: head.value, stamp: head.stamp };
      if (head.prior && this.recovery.accepts(path, head.prior.value)) return head.prior;
    }
  }

  #rivals(a: Stamp, b: Stamp): boolean {
    if (!this.#order.reused.size) return false;
    const key = this.#order.reused.get(this.name(a.act));
    return !!key && key === this.#order.reused.get(this.name(b.act));
  }

  #wholeCreations(row: Row): void {
    const first = row.made;
    if (!first || !this.#order.reused.size || !this.#order.reused.has(this.name(first.act))) return;
    const choices = new Map([[this.name(first.act), first]]);
    for (const stamp of row.tips) if (this.#rivals(first, stamp)) choices.set(this.name(stamp.act), stamp);
    for (const heads of row.heads.values()) for (const { stamp } of heads) {
      if (this.#rivals(first, stamp)) choices.set(this.name(stamp.act), stamp);
    }
    if (choices.size < 2) return;
    for (const heads of row.heads.values()) {
      const present = new Set(heads.map(head => this.name(head.stamp.act)));
      if (!heads.some(head => choices.has(this.name(head.stamp.act)))) continue;
      for (const [name, stamp] of choices) if (!present.has(name)) heads.push({ stamp, value: null });
    }
  }
  fold(stamp: Stamp, change: Change, twin = false): void {
    const mine = this.#order.personal.has(stamp.act);
    if (this.#order.erasedScope(mine).has(this.of.id + "/" + change.id)) {
      this.erase(change.id, mine);
      return;
    }
    const { id, made, set, old } = change;
    const chosen = this.#order.stamp(stamp);
    let row = this.rows.get(id);
    if (!row) this.rows.set(id, row = { id, heads: new Map(), tips: [], last: chosen });
    else if (this.#captured?.get(id) === row) this.#captured.set(id, structuredClone({ ...row, shown: undefined }));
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
      const prior = this.#prior(id, path, value, removed);
      heads.push({ stamp: chosen, ...(prior && { prior }), value: keep && this.of.place !== "device" ? digest(value) : value, ...(keep && { length: value.length }), ...(about && { about }), ...(about && old && path !== GONE && !this.of.oldStates?.includes(first(path)) && { unverified: true }), ...(!valid && { unreadable: true }) });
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
    if (made) this.#wholeCreations(row);
    this.#track(this.#shown(row, chosen));
  }

  admits(act: Act): boolean {
    if (this.#proof && !this.#proof(act)) return false;
    const fields = this.of.authorOnly;
    if (!fields || this.#order.personal.has(act.act)) return true;
    if (this.#ruling?.act === act.act) return this.#ruling.allowed;
    const allowed = act.do.every(change => {
      if (change.in !== this.of.id || !Object.keys(change.set).some(path => fields.some(field => under(path, field)))) return true;
      const row = this.rows.get(change.id);
      if (!row?.made) return !!change.made;
      return !act.by.agent && this.#shown(row, row.made, true).by?.person === act.by.person;
    });
    this.#ruling = { act: act.act, allowed };
    return allowed;
  }
  replay(acts: Iterable<Act>, authors: Table = this): void {
    const rank = (line: Act) => !authors.admits(line) ? 0 : authors.#rank ? authors.#rank(line) : this.#stampFor(line).key ? 2 : 1;
    for (const line of this.#order.replay(acts, rank)) if (authors.admits(line)) for (const c of line.do) if (c.in === this.of.id && authors.review?.(line, c) !== false) this.fold(this.#stampFor(line), c);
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
    if (this.#rivals(a.stamp, b.stamp)) return this.#order.compare(b.stamp, a.stamp);
    const field = first(path), far = this.of.furthest?.[field];
    const person = this.#fields.get(field)?.merges === "persons", member = field !== path && !person;
    if (a.stamp.old || b.stamp.old) {
      if (!a.stamp.old || !b.stamp.old) return a.stamp.old ? 1 : -1;
      const order = this.of.oldRights?.[field];
      if (Array.isArray(order)) return order.indexOf(b.value) - order.indexOf(a.value) || this.#order.compare(a.stamp, b.stamp);
      if (order === "remove" && member) return Number(b.value === null) - Number(a.value === null);
    }
    const left = a.stamp.at ?? "", right = b.stamp.at ?? "";
    return (Array.isArray(far) ? far.indexOf(b.value) - far.indexOf(a.value) : 0)
      || (member ? Number(a.value === null) - Number(b.value === null) : 0)
      || Number(!!a.stamp.by?.agent) - Number(!!b.stamp.by?.agent)
      || (person && left !== right ? left > right ? -1 : 1 : 0)
      || this.#order.compare(b.stamp, a.stamp);
  }
  #stands(id: string, head: Head): boolean { return !head.unreadable && !this.#since(id, head).length; }
  standing(id: string, path: string): Head | undefined { return this.heads(id, path).find(head => this.#stands(id, head)); }

  heads(id: string, path: string): readonly Head[] {
    const row = this.rows.get(id), list = row?.heads.get(path);
    if (!list) return NONE;
    if (list.length === 1) {
      const head = list[0]!, stamp = this.#shown(row!, this.#order.stamp(head.stamp));
      return stamp === head.stamp ? list : [{ ...head, stamp }];
    }
    let all = list.map(head => ({ ...head, stamp: this.#shown(row!, this.#order.stamp(head.stamp)) }));
    if (all.some(h => !h.stamp.old)) for (const snapshot of row!.snapshots ?? []) {
      const peers = snapshot.joined?.[path];
      if (!peers || snapshot.replaced) continue;
      const known = peers.map(s => this.name(s.act));
      if (known.some(name => !all.some(h => this.name(h.stamp.act) === name))) all = all.filter(h => !known.includes(this.name(h.stamp.act)));
    }
    all.sort((a, b) => Number(!!this.#since(id, a).length) - Number(!!this.#since(id, b).length) || this.compare(path, a, b));
    return all;
  }
  #revisionOf(id: string): () => Revision {
    const row = this.rows.get(id), of = this.of.id, schema = this.#fields, last = this.lastChanges(id);
    const versions: string[][] = [];
    for (const [path, heads] of row?.heads ?? []) versions.push(heads.length === 1
      ? [path, this.#order.stamp(heads[0]!.stamp).act]
      : [path, ...heads.map(h => this.#order.stamp(h.stamp).act).sort()]);
    const pending = this.missing(id), holes = row?.holes;
    const incomplete = pending.length || holes?.size ? digest(JSON.stringify([pending.map(p => p.device).sort(), [...holes ?? []].sort()])) : undefined;
    let value: Revision | undefined;
    return () => {
      if (value) return value;
      const fields = new Map<string, string[]>();
      for (const version of versions) {
        const path = version[0]!, key = path.startsWith(ORDER) ? path.slice(ORDER.length) : first(path);
        if (!fields.has(key)) fields.set(key, []);
        const mark = JSON.stringify(version);
        fields.get(key)!.push(mark);
        if (path !== key && schema.get(key)?.merges === "persons") fields.set(path, [mark]);
      }
      const marks = Object.fromEntries([...fields.keys()].sort().map(k => [k, digest(fields.get(k)!.sort().join())]));
      if (incomplete) marks.$incomplete = incomplete;
      return value = JSON.stringify([of, id, marks, digest(last.sort().join())]) as Revision;
    };
  }
  revision(id: string): Revision {
    return this.rows.get(id)?.shown?.$.revision ?? this.#revisionOf(id)();
  }
  #hidden(row: Row): boolean {
    if (row.deleted !== undefined) return row.deleted;
    const gone = row.heads.get(GONE);
    return row.deleted = !!gone?.length && gone.every(h => h.value) && gone.some(h => !this.#since(row.id, h).length);
  }
  fate(id: string): "here" | "deleted" | "travelling" | "erased" {
    const row = this.rows.get(id), key = this.of.id + "/" + id;
    if (row) {
      if (this.#order.erasedScope(this.#isPrivate(row)).has(key)) return "erased";
      return this.missing(id).length ? "travelling" : this.#hidden(row) ? "deleted" : "here";
    }
    return this.#order.isErased(key) ? "erased" : "travelling";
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
      const good = settled ? all : all.filter(h => this.#stands(id, h)), top = good[0];
      if (!settled) {
        if (all.some(h => h.unreadable)) open.push({ is: "unreadable", field: path });
        if (!good.some(h => h.value !== null)) for (const h of all) if (h.value !== null && h.about && !h.unreadable)
          open.push({ is: "in-question", field: path, value: h.value as Json, wrote: h.stamp, since: this.#since(id, h) });
      }
      if (!type || !top) continue;
      for (const h of good.slice(1)) {
        if ((type.merges === "persons" || type.plain || this.of.quiet?.includes(field)) && !this.#rivals(top.stamp, h.stamp)) continue;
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
    const revision = this.#revisionOf(id);
    const about = Object.freeze({ of: this.of.id, get revision() { return revision(); }, made: freeze(this.#shown(row, row.made ?? row.last, true)),
      last: freeze(this.#shown(row, row.last)), private: this.#isPrivate(row), open: freeze(open) });
    return row.shown = freeze({ [this.#key]: id, ...found, $: about }) as Rec<any>;
  }
  #ids(): string[] {
    return this.#ordered ??= [...this.rows.values()].sort((a, b) => Number(this.#isPrivate(a)) - Number(this.#isPrivate(b)) || created(a.made ?? a.last, b.made ?? b.last) || (a.id < b.id ? -1 : 1)).map(row => row.id);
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

  *#pieces(rows: Iterable<Row>, batch: number, withAnswers = true): Generator<string> {
    const stamps: (Stamp | (Omit<Stamp, "key"> & { readonly key: number }))[] = [], at = new Map<string, number>();
    const keys: string[] = [], keyAt = new Map<string, number>();
    const keyIndex = (k: string) => {
      let idx = keyAt.get(k);
      if (idx === undefined) { idx = keys.push(k) - 1; keyAt.set(k, idx); }
      return idx;
    };
    const index = (s: Stamp) => {
      let idx = at.get(s.act);
      if (idx === undefined) {
        const packed = s.key !== undefined ? { ...s, key: keyIndex(s.key) } : s;
        idx = stamps.push(packed) - 1;
        at.set(s.act, idx);
      }
      return idx;
    };
    const pack = ({ stamp, ...head }: Head): PackedHead => [index(stamp), head];
    let prefix = '{"rows":[', chunk: unknown[] = [];
    for (const r of rows) {
      const snapshots = r.snapshots?.map(({ stamp, values, ...source }): PackedSnapshot => [source, index(stamp), Object.entries(values).map(([path, head]) => {
        const position = r.heads.get(path)?.indexOf(head) ?? -1;
        return [path, position < 0 ? pack(head) : position];
      })]);
      chunk.push([r.id, r.made ? index(r.made) : null, index(r.last), r.tips.map(index), [...r.heads].map(([p, hs]) => [p, hs.map(pack)]),
        r.first && [...r.first].map(([p, s]) => [p, index(s)]), r.holes && [...r.holes], snapshots]);
      if (chunk.length === batch) {
        yield prefix + JSON.stringify(chunk).slice(1, -1);
        prefix = ",";
        chunk = [];
      }
    }
    if (prefix !== "," || chunk.length) yield prefix + JSON.stringify(chunk).slice(1, -1);
    yield '],"stamps":[';
    for (let i = 0; i < stamps.length; i += batch * 8) yield (i ? "," : "") + JSON.stringify(stamps.slice(i, i + batch * 8)).slice(1, -1);
    yield "]";
    if (keys.length) yield ',"keys":' + JSON.stringify(keys);
    if (withAnswers && this.answers.size) yield ',"answers":' + JSON.stringify([...this.answers]);
    yield "}";
  }

  toText(ids?: ReadonlySet<string>): string {
    const rows = ids ? [...ids].flatMap(id => this.rows.get(id) ?? []) : this.rows.values();
    return [...this.#pieces(rows, Infinity)].join("");
  }

  rowText(id: string): string {
    const row = this.rows.get(id);
    return row ? [...this.#pieces([row], Infinity, false)].join("") : "";
  }

  capture() {
    const rows = this.#captured = new Map(this.rows);
    return {
      text: async (breathe: () => Promise<void>) => {
        const pieces = [];
        for (const piece of this.#pieces(rows.values(), 128)) {
          pieces.push(piece);
          await breathe();
        }
        return pieces.join("");
      },
      release: () => { this.#captured = undefined; },
    };
  }

  overlay(text: string, delta = false, rowId?: string): void {
    const { stamps: rawStamps, rows, answers, keys } = JSON.parse(text) as {
      answers?: [string, DeviceAnswer][];
      keys?: string[];
      stamps: (Stamp | (Omit<Stamp, "key"> & { readonly key: number }))[];
      rows: PackedRow[];
    };
    if (rowId !== undefined) {
      const last = rawStamps?.[rows?.[0]?.[2] ?? -1];
      if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.[0] !== rowId || answers !== undefined
        || !Array.isArray(rawStamps) || !last || !Number.isSafeInteger(last.n) || typeof last.act !== "string") throw new Error("malformed draft row");
      const prior = this.rows.get(rowId);
      if (prior && created(prior.last, last) >= 0) return;
    }
    const stamps: Stamp[] = keys
      ? rawStamps.map(s => typeof s.key === "number" ? { ...s, key: keys[s.key]! } : s as Stamp)
      : rawStamps as Stamp[];
    const unpack = ([i, head]: PackedHead): Head => ({ ...head, stamp: stamps[i]! });
    for (const [id, made, last, tips, heads, first, holes, snapshots] of rows) {
      const fields = new Map(heads.map(([p, hs]) => [p, hs.map(unpack)]));
      const restore = (snapshot: Snapshot | PackedSnapshot): Snapshot => {
        if (!Array.isArray(snapshot)) return snapshot;
        const [source, i, values] = snapshot;
        return { ...source, stamp: stamps[i]!, values: Object.fromEntries(values.map(([p, h]) => [p, typeof h === "number" ? fields.get(p)![h]! : unpack(h)])) };
      };
      this.rows.set(id, {
        ...(snapshots && { snapshots: snapshots.map(restore) }),
        id, ...(made !== null && { made: stamps[made]! }), last: stamps[last]!, tips: tips.map(i => stamps[i]!), heads: fields,
        ...(first && { first: new Map(first.map(([p, i]) => [p, stamps[i]!])) }), ...(holes && { holes: new Set(holes) }),
      });
    }
    if (answers) for (const [key, answer] of answers) this.answers.set(key, answer);
    if (delta) for (const [id] of rows) this.dirty.add(id);
    for (const [id] of rows) {
      const row = this.rows.get(id)!;
      this.#wholeCreations(row);
      const stamp = this.#shown(row, row.last);
      this.#track(rowId !== undefined && this.#last && created(this.#last, stamp) > 0 ? this.#last : stamp);
    }
    this.#ordered = undefined;
  }
  copy(ids: Iterable<string>, scope: "all" | "changed" = "all"): Table {
    const table = new Table(this.of, this.#order, this.recovery, undefined, this.#proof, this.#stampFor, this.#rank, this.#teamProof);
    if (scope === "all") {
      for (const [id, row] of this.rows) table.rows.set(id, row);
      for (const [key, answer] of this.answers) table.answers.set(key, answer);
    }
    for (const id of ids) {
      const row = this.rows.get(id);
      if (row) table.rows.set(id, {
        ...row, tips: [...row.tips], heads: new Map(row.heads), ...(row.first && { first: new Map(row.first) }), ...(row.holes && { holes: new Set(row.holes) }),
        ...(row.snapshots && { snapshots: row.snapshots.map(one => ({ ...one })) }),
      });
    }
    table.#last = this.#last;
    table.#shared = this.#shared;
    return table;
  }
  applyRows(changed: Table): void {
    for (const [id, row] of changed.rows) this.rows.set(id, row);
    this.#ordered = undefined;
    this.#last = changed.#last;
    this.#shared = changed.#shared;
  }

  static from(of: AnyCollection, text: string, order?: Order, recovery?: Recovery): Table {
    const table = new Table(of, order, recovery);
    table.overlay(text);
    return table;
  }
}
