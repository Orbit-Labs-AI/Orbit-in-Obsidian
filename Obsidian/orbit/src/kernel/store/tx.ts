import { digest, type AboutPaths, type ActId, type By, type Change, type Origin } from "./act.ts";
import type { Operation, Writes } from "../declare.ts";
import type { AnyCollection, FieldOf, KeyOf, Look, OldRecord, Patch, Rec, Revision, Values } from "./record.ts";
import { plain, privateRead, Refusal, type Each, type Fields, type ListChange, type Type } from "./schema.ts";
import { personal, separate } from "./private.ts";
import type { Store } from "./store.ts";
import { freeze, GONE, ORDER, same, type Head, type Table } from "./table.ts";

interface Edit {
  table: Table; id: string; set: Record<string, unknown>; original: Record<string, AboutPaths>;
  shown: Rec<any> | undefined; force: Set<string>; changedAfterRestore?: true; made?: true; old?: Omit<Origin, "sum"> & { values: unknown };
}
export type Within = (tx: Tx, operation: Operation, input: unknown) => unknown;
type ImportField = (field: string, value: unknown, mark: string | undefined, current: Head | undefined, order: boolean, unresolved: boolean) => boolean;
type Viewed = [string, string, Record<string, string>, string];
const viewed = (revision: Revision): Viewed => {
  let parts: unknown;
  try { parts = JSON.parse(revision); } catch { throw new Refusal("invalid", "a record revision was expected"); }
  if (!Array.isArray(parts) || parts.length !== 4 || !plain(parts[2]) || ![parts[0], parts[1], parts[3]].every(x => typeof x === "string")) throw new Refusal("invalid", "a record revision was expected");
  return parts as Viewed;
};
const fieldOf = (path: string) => path.startsWith(ORDER) ? path.slice(ORDER.length) : path.split("/", 1)[0]!;
const differs = (a: Record<string, string>, b: Record<string, string>, key: string) => Object.hasOwn(a, key) !== Object.hasOwn(b, key) || a[key] !== b[key];

export function reviewed(rule: Writes, of: AnyCollection): string[] {
  const fields = new Set([...rule.fields ?? [], ...Object.keys(rule.only ?? {})]);
  const judged = [...fields].filter(field => {
    const only = rule.only?.[field];
    return Object.hasOwn(of.countsFor ?? {}, field) && !(only?.length === 1 && only[0] === null);
  });
  return rule.delete ? [...judged, GONE] : judged;
}

export class Tx {
  readonly by: By;
  readonly now: string;
  readonly via: string;
  readonly importing: boolean;
  words = "";
  old?: string;
  readonly #expect = new Map<string, Viewed>();
  readonly #required: Writes[] = [];
  readonly #store: Store;
  #owned: (of: AnyCollection) => boolean;
  readonly #seed: string | undefined;
  readonly #random: (length: number) => string;
  readonly #within: Within;
  readonly #authorize: ((operation: Operation, input?: unknown) => void) | undefined;
  readonly #visible: (() => Look) | undefined;
  readonly #read: Omit<Look, "by">;
  readonly #edits = new Map<string, Edit>();
  #made = 0;
  #open = true;
  #settling = false;
  #private: boolean | undefined;
  #sharedCreated = false;
  get private(): boolean { return this.#private ?? false; }
  readonly #shared: boolean;
  readonly #saved: (() => void)[];
  readonly #shown: (() => Tx["shown"]) | undefined;

  constructor(store: Store, by: By, now: number, seed: string | undefined, random: (length: number) => string, owned: (of: AnyCollection) => boolean, within: Within, visible?: () => Look, read: Omit<Look, "by"> = store.lookUp, shared = false, saved: (() => void)[] = [], shown?: () => Tx["shown"], via = "window", authorize?: (operation: Operation, input?: unknown) => void, importing = false) {
    this.#shared = shared;
    this.#saved = saved;
    this.#shown = shown;
    this.#store = store;
    this.by = by;
    this.via = via;
    this.importing = importing;
    this.now = new Date(Math.min(8.64e15, Math.max(-8.64e15, Number.isFinite(now) ? now : 0))).toISOString();
    this.#seed = seed;
    this.#random = random;
    this.#owned = owned;
    this.#within = within;
    this.#authorize = authorize;
    this.#visible = visible;
    this.#read = read;
  }

  get shown(): { readonly id: string; readonly preview: boolean } | undefined { this.#check(); return this.#shown?.(); }
  onSaved(fn: () => void): void { this.#check(); this.#saved.push(fn); }
  readPrivate(): boolean { this.#check(); return this.#read.readPrivate(); }
  get visible(): Look {
    this.#check();
    if (!this.#visible) throw new Refusal("failed", "a caller is required");
    return this.#visible();
  }

  #check(): void { if (!this.#open) throw new Refusal("failed", "this step ended with the function it was given to"); }
  nameOf(key: string): string { this.#check(); return this.visible.nameOf(key); }
  say(words: string): void { this.#check(); if (words.length > 20_000) throw new Refusal("invalid", "the report is too long"); this.words = words; }
  expect(revision: Revision): readonly [string, string] {
    this.#check();
    const parts = viewed(revision);
    this.#expect.set(parts[0] + "/" + parts[1], parts);
    return [parts[0], parts[1]];
  }
  authorize<I>(operation: Operation<I, any, any>, input?: I): void {
    this.#check();
    if (!this.#authorize) throw new Refusal("failed", "a caller is required");
    this.#authorize(operation, input);
  }
  require(operation: Operation): void {
    if (operation.does !== "write") return;
    this.#settling ||= operation.id === "ops.resolve-conflict";
    this.#required.push(...operation.writes ?? []);
  }
  fate<C extends AnyCollection>(of: C, key: KeyOf<C>) { return this.#read.fate(of, key); }
  deleted<C extends AnyCollection>(of: C, key: KeyOf<C>) { return this.#read.deleted(of, key); }
  deletedOf<C extends AnyCollection>(of: C) { return this.#read.deletedOf(of); }
  wrote<C extends AnyCollection>(of: C, key: KeyOf<C>, field: FieldOf<C>, member?: string) { return this.#read.wrote(of, key, field, member); }
  get<C extends AnyCollection>(of: C, id: KeyOf<C>): Rec<C> | undefined {
    this.#check();
    const edit = this.#edits.get(of.id + "/" + id);
    return edit ? (this.#sharedCreated ? undefined : edit.shown as Rec<C> | undefined) : this.#read.get(of, id);
  }
  need<C extends AnyCollection>(of: C, id: KeyOf<C>): Rec<C> {
    const found = this.get(of, id);
    if (found) return found;
    throw privateRead();
  }
  *all<C extends AnyCollection>(of: C, scope?: "shared"): Iterable<Rec<C>> {
    this.#check();
    const table = this.#store.table(of);
    for (const row of this.#read.all(of, scope)) if (!this.#edits.has(of.id + "/" + table.key(row))) yield row as Rec<C>;
    if ((scope && this.private) || this.#sharedCreated) return;
    for (const edit of this.#edits.values()) if (edit.table === table && edit.shown) yield edit.shown as Rec<C>;
  }
  #edit(of: AnyCollection, id: string, mine = this.#store.privateRecord(id), creating = false): Edit {
    this.#check();
    if (!this.#owned(of)) throw new Refusal("failed", `only the module that owns "${of.id}" writes it`);
    if (typeof id !== "string" || !id || id.length > 200) throw new Refusal("invalid", "an ID has 1 to 200 characters");
    const key = of.id + "/" + id, table = this.#store.table(of);
    let edit = this.#edits.get(key);
    if (edit?.old) throw new Refusal("forbidden", "an old record must stand as it was");
    if (!edit && of.place !== "device") {
      const sharedCreate = mine && this.#shared && creating && of.fromShared !== undefined
        && this.by.person === this.#store.person && this.#edits.size === 0 && !this.#sharedCreated;
      if (this.#sharedCreated || (mine && (this.by.person !== this.#store.person || (this.#shared && !sharedCreate)))) separate();
      if (sharedCreate) this.#sharedCreated = true;
      if ((this.#private ??= mine) !== mine) separate();
    }
    if (!edit) this.#edits.set(key, edit = { table, id, set: Object.create(null), original: Object.create(null), shown: this.#read.get(of, id), force: new Set() });
    return edit;
  }
  fresh<K extends string>(type: Type<K>): K {
    this.#check(); const id = this.#seed ? this.#seed + (++this.#made > 1 ? "-" + this.#made : "") : this.#random(16);
    return type.check((type.prefix ? type.prefix + ":" : "") + id, "key");
  }
  create<C extends AnyCollection>(of: C, values: Values<C>, more: { readonly key?: KeyOf<C>; readonly private?: boolean } = {}): KeyOf<C> {
    if (more.private && of.place === "device") separate();
    const fromShared = !!more.private && this.#shared;
    if (fromShared) {
      if (more.key !== undefined || !of.fromShared) separate();
      if (of.lends && (values as Record<string, unknown>)[of.lends] === true) {
        throw new Refusal("person-only", {
          en: "Only the owner pressing in the window can lend a private record.",
          zh: "只有本人在窗口中亲自确认，才能出借私密记录。",
        });
      }
    }
    const type = Object.values(of.key)[0]!;
    const next = () => fromShared ? this.#random(16) : (this.#seed ? this.#seed + (++this.#made > 1 ? "-" + this.#made : "") : this.#random(16));
    const id = type.check(more.key ?? (type.prefix ? type.prefix + ":" : "") + next(), "key");
    if (this.#store.table(of).rows.has(id) || this.#edits.has(of.id + "/" + id)) throw new Refusal("conflict", "the record already exists or was deleted");
    if (of.place !== "device" && this.#store.privateRecord(id) && !more.private) separate();
    const edit = this.#edit(of, id, more.private ?? false, true);
    edit.made = true;
    this.#write(edit, values, true);
    return id as KeyOf<C>;
  }
  change<C extends AnyCollection>(of: C, id: KeyOf<C>, patch: Patch<C>): void {
    this.need(of, id);
    const edit = this.#edit(of, id);
    if (edit.set[GONE] === null) {
      if (!this.#read.deleted(of, id)) throw new Refusal("stale", "the record is already visible");
      edit.changedAfterRestore = true;
    }
    this.#write(edit, patch, false);
  }
  delete(of: AnyCollection, id: string): void {
    this.need(of, id);
    const edit = this.#edit(of, id);
    edit.set = { [GONE]: true };
    edit.shown = undefined;
  }

  #write(edit: Edit, patch: object, full: boolean): void {
    const { table, id, set } = edit, of = table.of, fields = of.fields as Fields;
    const after: Record<string, unknown> = { ...edit.shown, [Object.keys(of.key)[0]!]: id };
    const put = (path: string, value: unknown) => {
      if (!table.accepts(path, value)) throw new Refusal("invalid", "invalid value or member key", { path });
      set[path] = value;
    };
    for (const name of Object.keys(patch)) if (!Object.hasOwn(fields, name)) throw new Refusal("invalid", `${of.id} has no field "${name}"`, { path: name });
    for (const [name, type] of Object.entries(fields)) {
      const input = Object.hasOwn(patch, name) ? (patch as Record<string, unknown>)[name] : undefined;
      if (input === undefined && !full) continue;
      const given = input == null ? null : full ? type.check(input, name) : input;
      if (given === null && full && !type.maybe && !type.merges) throw new Refusal("invalid", `${name}: missing`, { path: name });
      const member = (key: string, value: unknown) => put(name + "/" + key, value);
      if (type.merges === "each") {
        const { keyOf } = type as Each<any>;
        const { add = [], remove = [], order } = full ? { add: given ?? [], remove: [], order: given } : given as ListChange<any>;
        const items = new Map<string, unknown>(((after[name] ?? []) as unknown[]).map(v => [keyOf(v), v]));
        const before = items.size;
        for (const v of remove) { const key = keyOf(v); if (items.delete(key)) member(key, null); }
        for (const v of add) { const key = keyOf(v); items.set(key, v); member(key, type.plain ? true : v); }
        if (items.size > Number(type.json.maxItems) && items.size >= before) throw new Refusal("too-many", "remove members before adding more");
        const keys: string[] = order?.map(keyOf) ?? [];
        if (order && (!full || keys.length)) put(ORDER + name, keys);
        after[name] = [...new Set([...keys, ...items.keys()])].filter(k => items.has(k)).map(k => items.get(k));
      } else if (type.merges === "persons" || type.merges === "names") {
        const edits = type.merges === "persons" && !full ? { [this.by.person]: given } : given ?? {};
        const next = new Map(Object.entries(after[name] ?? {})), before = next.size;
        for (const [key, value] of Object.entries(edits)) {
          if (!edit.old && type.merges === "persons" && key !== this.by.person) throw new Refusal("forbidden", "only the author changes this entry");
          member(key, value);
          if (value === null) next.delete(key); else next.set(key, value);
        }
        if (next.size > Number(type.json.maxProperties) && next.size >= before) throw new Refusal("too-many", "remove names before adding more");
        after[name] = Object.fromEntries(next);
      } else {
        if (given === null && !type.maybe && !type.apart) throw new Refusal("invalid", "this field cannot be empty", { path: name });
        if (input !== undefined) put(name, given === null ? null : type.check(given, name));
        after[name] = type.apart ? { long: true, length: String(given ?? "").length, digest: digest(String(given ?? "")) } : given;
      }
    }
    edit.shown = freeze(after) as Rec<any>;
  }

  oldSums<C extends AnyCollection>(of: C, key: KeyOf<C>, from: string, mine = false): readonly string[] {
    const view = this.visible;
    if (!this.#owned(of) || (view.get(of, key) ?? view.deleted(of, key))?.$.private !== mine) return [];
    return this.#store.table(of).history(key, from).map(s => s.origin.sum);
  }

  oldOrigin<C extends AnyCollection>(of: C, key: KeyOf<C>, from: string, mine = false): Origin | null {
    const view = this.visible;
    if (!this.#owned(of) || (view.get(of, key) ?? view.deleted(of, key))?.$.private !== mine) return null;
    const snapshots = this.#store.table(of).history(key, from);
    const latest = snapshots.findLast(s => !s.replaced && !s.values[GONE]);
    if (!latest) return null;
    let rev: number | undefined;
    for (const { origin } of snapshots) if (origin.rev && (!rev || origin.rev > rev)) rev = origin.rev;
    let at: string | undefined;
    for (const { origin } of snapshots) {
      if ((rev === undefined || origin.rev === rev || origin.rev === undefined) && origin.at && (!at || Date.parse(origin.at) > Date.parse(at))) at = origin.at;
    }
    return {
      from: latest.origin.from, place: latest.origin.place, sum: latest.origin.sum,
      ...(latest.origin.by && { by: latest.origin.by }),
      ...(latest.origin.edition && { edition: latest.origin.edition }),
      ...(latest.origin.bound && { bound: latest.origin.bound }),
      ...(latest.origin.marks && { marks: latest.origin.marks }),
      ...(latest.origin.unresolved && { unresolved: latest.origin.unresolved }),
      ...(latest.origin.made && { made: latest.origin.made }),
      ...(rev !== undefined && { rev }),
      ...(at !== undefined && { at }),
    };
  }

  takeOver<C extends AnyCollection>(of: C, key: KeyOf<C>, old: OldRecord<C>, importing?: ImportField, mine = false): "taken" | "nothing-new" | "deleted-here" | "earlier" {
    const all = this.#store.table(of), deleted = all.fate(key) === "deleted";
    if (this.#store.privateRecord(key) !== mine && (all.rows.has(key) || !mine)) throw privateRead();
    if (mine && (of.place === "device" || !this.#store.visible(this.by, key))) separate();
    if (deleted && !importing) return "deleted-here";
    if (this.#edits.size) throw new Refusal("invalid", "one old record belongs in one act");
    const { previous, values, ...source } = old, snapshots = all.history(key, source.from);
    if (importing && snapshots.some(({ origin }) => {
      if (source.rev && origin.rev && source.rev !== origin.rev) return source.rev < origin.rev;
      return source.at && origin.at && Date.parse(source.at) < Date.parse(origin.at);
    })) return "nothing-new";
    const candidates = importing ? snapshots.filter(s => !s.replaced && !s.values[GONE]) : snapshots.filter(s => s.origin.sum === previous);
    if (deleted && importing && !candidates.length) {
      const live = snapshots.findLast(s => !s.values[GONE]);
      if (live) candidates.push(live);
    }
    const bases = importing || candidates.length === 1 ? candidates : [], prior = bases.at(-1);
    if (values === null && !prior || importing && values && prior?.origin.bound && !source.bound) return "nothing-new";
    const edit = this.#edit(of, key, mine);
    edit.table = all.source(key, bases);
    edit.old = { ...source, values };
    edit.shown = undefined;
    if (values === null) edit.set[GONE] = true;
    else this.#write(edit, values, true);
    const active = (path: string, value: unknown) => Boolean(of.fields[fieldOf(path)]?.apart && typeof value === "string") ? digest(String(value)) : value;
    const matches = (snapshot: typeof snapshots[number]) => {
      const paths = new Set([...Object.keys(snapshot.values), ...Object.keys(edit.set)]);
      return [...paths].every(p => {
        const field = fieldOf(p), mark = source.marks?.[field];
        return mark ? snapshot.origin.marks?.[field] === mark : same(snapshot.values[p]?.value ?? null, active(p, edit.set[p] ?? null));
      });
    };
    if (!importing) {
      for (const snapshot of prior ? [prior] : snapshots) {
        const { sum, ...known } = snapshot.origin;
        if (same(known, source) && matches(snapshot)) {
          this.#edits.delete(of.id + "/" + key);
          return "nothing-new";
        }
      }
    } else if (!deleted && values && !source.at && !source.rev && prior && prior.stamp.device !== this.#store.device &&
        !matches(prior) && snapshots.some(s => s.replaced && matches(s))) {
      this.#edits.delete(of.id + "/" + key);
      return "earlier";
    }
    if (!prior) edit.made = true;
    else if (values !== null) {
      for (const base of bases) for (const path of Object.keys(base.values)) if (!Object.hasOwn(edit.set, path)) edit.set[path] = null;
      for (const [path, value] of Object.entries(edit.set)) {
        const stored = active(path, value);
        if (bases.every(base => same(stored, base.values[path]?.value ?? null))) delete edit.set[path];
      }
    }
    if (importing && values && all.rows.has(key)) for (const [path, value] of Object.entries(edit.set)) {
      const field = fieldOf(path);
      const unresolved = !!prior?.origin.unresolved?.includes(field) && !all.locallySet(key, field);
      const here = unresolved || of.oldRights?.[field] ? all.heads(key, path)[0] : undefined;
      if (!importing(field, value, prior?.origin.marks?.[field], here, path.startsWith(ORDER), unresolved)) delete edit.set[path];
    }
    const paths = Object.keys(edit.set);
    if (importing && prior && !deleted && !paths.length && (bases.length > 1 || source.bound && source.bound !== prior.origin.bound ||
        source.rev && source.rev > (prior.origin.rev ?? 0) ||
        source.at && (!prior.origin.at || Date.parse(source.at) > Date.parse(prior.origin.at)))) return "nothing-new";
    if (importing && (deleted || !edit.made && !paths.length)) {
      this.#edits.delete(of.id + "/" + key);
      return edit.made || paths.length ? "deleted-here" : "nothing-new";
    }
    const imported = edit.table.rows.get(key);
    if (importing && imported && values) for (const state of of.oldStates ?? []) {
      if (of.fields[state]?.merges !== "persons" || !paths.some(path => fieldOf(path) === state)) continue;
      for (const field of of.countsFor?.[state] ?? []) {
        const rivals = imported.heads.get(field);
        if (!rivals || rivals.length < 2 || paths.some(path => fieldOf(path) === field)) continue;
        const [settled, other] = all.heads(key, field);
        if (!settled || other || settled.stamp.old || settled.unreadable || !same(settled.value, (values as Readonly<Record<string, unknown>>)[field])) continue;
        if (rivals.some(head => !head.unreadable && same(head.value, settled.value))) imported.heads.set(field, [settled]);
      }
    }
    for (const path of paths) edit.force.add(path);
    return "taken";
  }
  do<I, O>(operation: Operation<I, O>, input: I): O {
    this.#check();
    this.require(operation);
    return this.#within(this, operation, input) as O;
  }
  inside<T>(owned: (of: AnyCollection) => boolean, work: () => T): T {
    const outer = this.#owned;
    this.#owned = owned;
    try { return work(); } finally { this.#owned = outer; }
  }
  resolve(of: AnyCollection, id: string, path: string, value: unknown, revision: Revision): void {
    if (this.#store.table(of).revision(id) !== revision) throw new Refusal("changed", "these are not the versions you saw", { in: of.id, id });
    this.expect(revision);
    this.#settling = true;
    this.restore(of, id, path, value);
  }
  restore(of: AnyCollection, id: string, path = GONE, value: unknown = null, only?: ActId, about?: AboutPaths): void {
    const table = this.#store.table(of), heads = table.heads(id, path), field = fieldOf(path);
    if (of.fields[field]?.merges === "persons" && path !== field + "/" + this.by.person) throw new Refusal("forbidden", "only the author changes this entry");
    if (!heads.length || (only && (heads.length !== 1 || table.name(heads[0]!.stamp.act) !== table.name(only)))) throw new Refusal("stale", "the version is no longer current");
    if (!table.accepts(path, value)) throw new Refusal("invalid", "the choice is not a value of this field");
    const edit = this.#edit(of, id);
    if (path === GONE && value === null) {
      if (!heads.some(h => h.value === true)) throw new Refusal("stale", "the deletion is no longer current");
      edit.shown ??= this.#read.deleted(of, id);
    }
    edit.set[path] = value;
    if (about) edit.original[path] = about;
    edit.force.add(path);
  }

  #verify({ table, id, made, set, old }: Edit): boolean {
    const of = table.of, expected = this.#expect.get(of.id + "/" + id);
    const fields = new Set(Object.keys(set).map(fieldOf));
    const required = this.#required.filter(rule => rule.in === of.id).flatMap(rule => reviewed(rule, of));
    if (set[GONE] === null && this.#required.some(rule => rule.in === of.id && rule.restore)) required.push(GONE);
    for (const field of required) fields.add(field);
    const covered = new Set<string>();
    for (const name of new Set([...required, ...Object.keys(set).filter(path => set[path] !== null).map(fieldOf)])) {
      if (Object.hasOwn(of.countsFor ?? {}, name)) for (const key of of.countsFor![name]!) covered.add(key);
    }
    const judges = covered.size > 0 || this.#settling;
    const row = table.rows.get(id);
    if (judges && (table.missing(id).length || row?.holes?.size)) throw new Refusal("incomplete", {
      en: "Part of this record is missing. Wait for it before deciding.", zh: "这条记录尚不完整，请等缺失的内容到达后再决定。",
    }, { in: of.id, id });
    if (row) for (const [path, heads] of covered.size ? row.heads : Object.keys(set).map(path => [path, row.heads.get(path)] as const)) {
      if ((Object.hasOwn(set, path) || covered.has(fieldOf(path))) && heads?.some(h => h.unreadable)) throw new Refusal("unreadable", {
        en: "A newer Orbit wrote this field. Update Orbit to read it before deciding.", zh: "这个字段由更新版本的 Orbit 写入，请更新后先阅读内容再决定。",
      }, { in: of.id, id, field: path });
    }
    if (covered.size && table.rivals(id).some(r => covered.has(fieldOf(r.field)))) throw new Refusal("conflict", {
      en: "Choose between the competing values before approving this record.", zh: "请先处理相互冲突的内容，再确认这条记录。",
    }, { in: of.id, id });
    if (!expected) {
      if (required.length && !made && !old) throw new Refusal("unseen", "review this record before deciding", { in: of.id, id });
      return false;
    }
    const current = viewed(table.revision(id));
    for (const key of covered) fields.add(key);
    if (judges || fields.has(GONE)) fields.add("$incomplete");
    const changed = [...fields].filter(field => {
      const member = of.fields[field]?.merges === "persons" && !covered.has(field);
      return differs(expected[2], current[2], member ? field + "/" + this.by.person : field);
    });
    if (changed.length || (fields.has(GONE) && expected[3] !== current[3])) throw new Refusal("changed", "the record changed since it was shown", { in: of.id, id, fields: changed });
    return true;
  }

  get device(): string | undefined {
    const first = this.#edits.values().next().value?.table.of, declared = this.#required[0];
    if (!first && declared?.place === "device" && this.#required.every(rule => rule.in === declared.in)) return declared.in;
    return first?.place === "device" && [...this.#edits.values()].every(e => e.table.of === first) ? first.id : undefined;
  }

  retryShared(readPrivate: boolean): boolean {
    if (this.#private !== false || !readPrivate) return false;
    this.#open = false;
    return true;
  }

  async end(readPrivate = false, slice?: { readonly size: number; pause(): Promise<void> }): Promise<Change[]> {
    this.#check();
    this.#open = false;
    if (readPrivate && this.#private === false) separate();
    this.#private ??= readPrivate;
    const changes: Change[] = [];
    let count = 0;
    for (const edit of this.#edits.values()) {
      if (slice && count++ % slice.size === 0) await slice.pause();
      const { table, id, made, set, original, old, force } = edit, seen = this.#verify(edit);
      if (old && this.#edits.size !== 1) throw new Refusal("invalid", "one old record belongs in one act");
      for (const [path, value] of Object.entries(set)) {
        if (force.has(path) || path === GONE) continue;
        const heads = table.heads(id, path), field = fieldOf(path), type = table.of.fields[field];
        if (!heads.length && value === null || (heads.length && !table.of.countsFor?.[field] && !table.of.signed?.includes(field) && same(heads[0]!.value, type?.apart && value !== null && table.of.place !== "device" ? digest(String(value)) : value))) { delete set[path]; continue; }
        if (!seen && heads.length > 1 && table.rivals(id).some(r => r.field === path)) throw new Refusal("conflict", "review every value before replacing it", { in: table.of.id, id, field: path, values: heads.map(h => h.stamp.act) });
      }
      if (!made && !old && !Object.keys(set).length) {
        if (this.#visible?.().fate(table.of, id) === "unknown") throw privateRead();
        continue;
      }
      if (made && set[GONE]) continue;
      if (edit.changedAfterRestore && set[GONE] === null && Object.keys(set).length > 1) {
        changes.push(table.change(id, { [GONE]: null }));
        delete set[GONE];
      }
      const change = table.change(id, set, made, original);
      if (old) {
        const { values, ...source } = old, sum = await this.#store.hash([old.place, old.by ?? null, old.at ?? null, old.made ?? null, values]);
        this.old = "old:" + old.from + ":" + id + ":" + sum;
        changes.push({ ...change, old: { ...source, sum } });
      } else changes.push(slice ? freeze(change) : change);
    }
    if (this.private) for (const change of changes) personal.add(change);
    return changes;
  }
}
