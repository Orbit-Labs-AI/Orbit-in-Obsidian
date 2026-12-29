import { canonical, digest, LAST_N, namedAuthor, parents, splitId, written, type Act, type ActId } from "./act.ts";
import type { Rec, Stamp } from "../declare.ts";
import type { AnyCollection, Archive, Difference, Health, KeyOf, Look, PastAsk } from "./record.ts";
import { decoded, writeWhole, type Host } from "./host.ts";
import { Log } from "./log.ts";
import { Directory, page, type Index, type Pointer } from "./directory.ts";
import { personal, PRIVATE_FILE_RETENTION_MS, refers, separate, type FileRemoval } from "./private.ts";
import { collectPrivateFiles, hasPrivateFile, PRIVATE_FILE, Refusal, type Fields, type Type } from "./schema.ts";
import { created, Order, Seen, stampOf, type Receipt } from "./seen.ts";
import { GONE, ORDER, same, Table, type DeviceAnswer, type Recovery, type Row } from "./table.ts";
import type { Work } from "../work.ts";

export interface Query<T> { readonly where?: (row: T) => boolean; readonly order?: (a: T, b: T) => number; readonly limit?: number }
export interface LiveIndex<C extends AnyCollection> {
  rebuild(rows: Iterable<Rec<C>>): void;
  apply(rows: readonly Rec<C>[], removed: readonly KeyOf<C>[]): void;
}
export type News = (act: Act, past: boolean, local?: boolean) => void;
type Write = Omit<Act, "v" | "act" | "device" | "n" | "at" | "after" | "solo">;
interface Image { readonly print: string; readonly file: string; readonly since: string[]; readonly delta?: string }
type File = [name: string, holds: string | null, length: number, joined?: number | null, pointers?: Pointer[] | Index];
export interface Head {
  v: 1; owner?: string; author?: string; device: string; began: boolean; origins: string; seen: string; n: number; mine?: ActId; missing: ActId[];
  personal?: { owner: string; linked?: boolean; groups?: string[]; acts: string; ids: string; n: number; mine?: ActId };
  catalog?: string; files: File[]; unread: [string, string][]; incoming: [Act, boolean][]; blocked: [Act, boolean][];
  since: [ActId, string][]; skips: string[]; names: [string, string][]; first: [string, Stamp][]; keys: [string, Receipt][]; images: [string, Image][]; more: unknown;
}
const HEAD = "kernel/head.json";
export const IMAGES = "kernel:images";
const DELTA = 200;
const RETRY_LOAD = "kernel:retry-load";
const when = (ms: number) => new Date(Math.min(8.64e15, Math.max(0, Number.isFinite(ms) ? ms : 0))).toISOString();

function collectFieldPath(fields: ReadonlyMap<string, Type<any>>, path: string, value: unknown, out: Set<string>): void {
  if (value === null || value === undefined || path === GONE || path.startsWith(ORDER)) return;
  const slash = path.indexOf("/"), raw = fields.get(slash < 0 ? path : path.slice(0, slash));
  if (!raw) return;
  if (slash < 0) return collectPrivateFiles(raw, value, out);
  const type = raw.maybe && raw.of ? raw.of : raw, member = path.slice(slash + 1);
  if (type.names?.privateFile && PRIVATE_FILE.test(member)) out.add(member);
  if (type.plain && value === true) { if (type.of?.privateFile && PRIVATE_FILE.test(member)) out.add(member); }
  else if (type.of) collectPrivateFiles(type.of, value, out);
}

function collectRowPrivateFiles(table: Table, row: Row, fields: ReadonlyMap<string, Type<any>>, out: Set<string>): void {
  const shown = table.get(row.id) ?? table.deleted(row.id);
  if (shown) for (const [name, type] of fields) collectPrivateFiles(type, (shown as Record<string, unknown>)[name], out);
  for (const [path, heads] of row.heads) for (const head of heads) collectFieldPath(fields, path, head.value, out);
}

export async function memory(host: Host): Promise<Head | undefined> {
  const head = decoded(await host.local.read(HEAD));
  if (head?.v === 1 && typeof head.device === "string" && Array.isArray(head.files) && Array.isArray(head.images)) return head;
}

export function pendingReceipt(previous?: Act, next?: Act): Act | undefined {
  if (previous?.via !== "module") return next?.via === "module" ? next : undefined;
  return next?.via === "module" && (next.hops ?? 0) > (previous.hops ?? 0) ? next : previous;
}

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
    if (this.#reset) {
      this.#byId.clear();
      for (const row of this.#table?.all() ?? []) if (this.#query.where?.(row) ?? true) this.#byId.set(this.#key(row), row);
      this.#rows = [...this.#byId.values()].sort(this.#order);
      this.#reset = false;
    } else for (const id of this.#dirty) {
      const before = this.#byId.get(id), now = this.#table?.get(id);
      if (before) { this.#rows.splice(this.#at(before), 1); this.#byId.delete(id); }
      if (now && (this.#query.where?.(now) ?? true)) {
        this.#byId.set(id, now);
        this.#rows.splice(this.#at(now), 0, now);
      }
    }
    this.#dirty.clear();
    const page = this.#rows.slice(0, this.#query.limit);
    const cause = this.#cause;
    this.#cause = undefined;
    if (this.#page?.length === page.length && page.every((row, i) => row === this.#page![i])) return;
    let change: Difference<string> = { all: true };
    if (this.#page) {
      const was = new Map(this.#page.map(row => [this.#key(row), row])), now = new Set(page.map(row => this.#key(row)));
      const came = page.filter(row => !was.has(this.#key(row))).map(row => this.#key(row));
      const went = [...was.keys()].filter(id => !now.has(id));
      const changed = page.filter(row => was.has(this.#key(row)) && was.get(this.#key(row)) !== row).map(row => this.#key(row));
      if (came.length + went.length + changed.length <= 200) change = { came, went, changed };
    }
    return this.#show(this.#page = Object.freeze(page), cause, change);
  }
}

export class Unopened extends Refusal {
  readonly collection: string;
  constructor(collection: string) {
    super("failed", `the records "${collection}" are not open here; name them in "reads"`);
    this.collection = collection;
  }
}

export class Store {
  readonly #host: Host;
  readonly #work: Work;
  readonly #news: News;
  readonly #stop: AbortSignal;
  readonly device: string;
  readonly log: Log;
  readonly lookUp: Omit<Look, "by"> = {
    readPrivate: () => true,
    nameOf: key => this.nameOf(key),
    get: (of, id) => this.table(of).get(id) as any,
    deleted: (of, id) => this.table(of).deleted(id) as any,
    deletedOf: of => this.table(of).deletedOf() as any,
    all: (of, scope) => this.table(of).all(scope) as any,
    fate: (of, id) => {
      const table = this.table(of), fate = table.fate(id);
      return fate !== "travelling" ? fate : table.missing(id).length ? "on-its-way" : "unknown";
    },
    wrote: (of, id, field, member) => this.table(of).heads(id, member === undefined ? field : field + "/" + member)[0]?.stamp ?? null,
  };
  async past(ask: PastAsk, personal: boolean, visible: (targets: [string, string][]) => Promise<boolean>) {
    const most = Math.max(1, Math.min(100, Math.floor(ask.most) || 1));
    const selected = new Set<ActId>(), wanted = ask.acts && new Set(ask.acts);
    const arrived = new Seen(), included = (id: string) => personal || !this.#order.personal.hasWriter(id);
    for (const run of this.#order.seen.runs()) if (included(run[0])) arrived.add(...run);
    const known = ask.arrived ? Seen.from(ask.arrived) : undefined;
    let more = false, partial = !this.ready;
    for await (const [key, targets] of page(this.#host.local, this.log.files, ask, async name => {
      const directory = await this.log.reindex(name);
      if (!directory) partial = true;
      else this.keep();
      return directory;
    })) {
      const act = key.slice(key.lastIndexOf("/") + 1);
      if (wanted && !wanted.has(act) || !arrived.has(act)) continue;
      const first = this.#order.first.get(this.#order.name(act));
      if (first && first.act !== act || !await visible(targets)) continue;
      if (selected.size === most) { more = true; break; }
      selected.add(act);
    }
    const found = selected.size ? await this.log.findAll(selected) : new Map<ActId, Act>();
    const acts = [...selected].flatMap(id => {
      const act = found.get(id);
      return act ? [{ act, fresh: !!known && !known.has(id) }] : [];
    });
    const held = this.#held();
    partial ||= found.size !== selected.size || arrived.gaps().length > 0
      || [...arrived.runs()].some(run => !held.covers(...run)) || [...this.#missing, ...this.#order.blocked.keys()].some(included)
      || this.log.reported.some(([name]) => personal || !name.startsWith("private/"));
    return { acts, more, arrived: arrived.toString(), since: partial ? when(this.#host.clock.now()) : null };
  }
  async said(of: AnyCollection, id: string, field: string) {
    const stamp = this.table(of).standing(id, field)?.stamp;
    if (!stamp || stamp.old || of.place === "device") return;
    const target = (act: Act) => act.do.find(c => c.in === of.id && c.id === id && Object.hasOwn(c.set, field));
    const chain = new Map<ActId, Act>();
    let act = await this.log.find(stamp.act);
    while (act && !chain.has(act.act)) {
      const change = target(act);
      if (!change || change.old) return;
      chain.set(act.act, act);
      if (!act.undoes && act.op !== "ops.resolve-conflict") {
        return act.words ? { stamp, chain, act, words: act.words } : undefined;
      }
      const prior = act.undoes ? await this.log.find(act.undoes) : act;
      if (!prior) return;
      chain.set(prior.act, prior);
      const replaced = target(prior)?.over?.[field];
      if (!replaced?.length) return;
      const before = await this.log.findAll(new Set(replaced));
      const choices = [...before.values()].filter(candidate => same(target(candidate)?.set[field], change.set[field]));
      if (choices.length !== 1) return;
      act = choices[0];
    }
  }
  readonly archive: Pick<Archive, "asOf" | "travel" | "text" | "texts"> = {
    asOf: async (of, id, at) => {
      const log = await this.history(of, id), wanted = new Set([this.#order.name(at)]), table = new Table(of, this.#order);
      for (const act of [...this.#order.replay(log)].reverse()) if (wanted.has(this.#order.name(act.act))) {
        for (const c of act.do) if (c.in === of.id && c.id === id) for (const parent of parents(c)) wanted.add(this.#order.name(parent));
      }
      table.replay(log.filter(act => wanted.has(this.#order.name(act.act))));
      return table.get(id) as any;
    },
    travel: async act => this.log.travel(act),
    text: async (of, id, field) => {
      const table = this.table(of), heads = table.heads(id, field), revision = table.revision(id);
      if (of.place === "device") return { text: String(heads[0]?.value ?? ""), revision, clashes: [] };
      const all = await this.log.findAll(new Set(heads.map(h => h.stamp.act)));
      const values = heads.map(head => {
        const value = written(all.get(head.stamp.act), of.id, id, field);
        if (value === undefined) throw new Refusal("on-its-way", "a text is not here yet");
        return String(value ?? "");
      });
      const text = values[0] ?? "";
      return { text, revision, clashes: heads.slice(1).flatMap((h, i) => values[i + 1] === text ? [] : [{ mine: text, theirs: values[i + 1]!, wrote: h.stamp }]) };
    },
    texts: async (of, ids, field) => {
      const table = this.table(of), heads = ids.flatMap(id => table.heads(id, field).slice(0, 1).map(head => [id, head.stamp.act] as const));
      if (of.place === "device") return new Map(heads.map(([id]) => [id, String(table.heads(id, field)[0]?.value ?? "")]));
      const acts = await this.log.findAll(new Set(heads.map(([, act]) => act)));
      return new Map(heads.map(([id, act]) => {
        const value = written(acts.get(act), of.id, id, field);
        if (value === undefined) throw new Refusal("on-its-way", "a text is not here yet");
        return [id, String(value ?? "")];
      }));
    },
  };
  #order = new Order();
  get keys() { return this.#order.keys; }
  readonly deviceAnswers = new Map<string, DeviceAnswer>();
  #answersIndexed = false;
  async indexAnswers(): Promise<void> {
    if (this.#answersIndexed) return;
    await this.#work.do([IMAGES], "now", async () => {
      if (this.#answersIndexed) return;
      const local = this.#host.local, prefix = "kernel/device.";
      for (const path of await local.list("kernel")) if (path.startsWith(prefix) && !this.#tables.has(path.slice(prefix.length))) {
        try {
          const text = await local.read(path);
          if (!text) continue;
          const body = await this.#unwrapDevice(text);
          if (body.includes('"answers":')) for (const [key, answer] of JSON.parse(body).answers ?? []) this.deviceAnswers.set(key, answer);
        } catch { }
      }
      this.#answersIndexed = true;
    });
  }
  #n = 0;
  #personalN = 0;
  #linked = false;
  #index = "";
  #indexed = 0;
  get #privateIds() { return this.#order.privateIds; }
  readonly #pendingIds = new Set<string>();
  readonly person: string;
  get privateFiles() { return this.log.privacy; }
  privateAct(id?: string): boolean { return !!id && this.#order.personal.has(id); }
  privateEvent(act?: Act): boolean { return !!act && (this.privateAct(act.act) || act.do.some(c => this.privateRecord(c.id))); }
  privateRecord(id: string): boolean { return this.#privateIds.has(id) || this.#pendingIds.has(id); }
  privatePlace(id: string): boolean {
    if (!this.#privateIds.has(id)) return false;
    for (const table of this.#tables.values()) if (table.fate(id) === "deleted") return false;
    return true;
  }
  visible(by: Act["by"], id: string): boolean { return by.person === this.person || !this.privateRecord(id); }
  #began = false;
  ready = false;
  #unsaved = false;
  #catalog: string | undefined;
  readonly #directories = new Map<string, string>();
  #previous = "";
  readonly #paths = new Set<string>();
  readonly #reserved = new Map<string, Promise<Act>>();
  readonly #incoming: [Act, boolean][] = [];
  readonly #since = new Map<ActId, string>();
  readonly #partial = new Map<string, Set<ActId>>();
  #scan = false;
  #audit = false;
  #late = false;
  #during: Act[] | undefined;
  readonly #missing = new Set<ActId>();
  readonly #retry = new Set<string>();
  readonly #tables = new Map<string, Table>();
  readonly #images = new Map<string, Image>();
  readonly #obsolete = new Set<string>();
  readonly #lives = new Map<string, Set<Live>>();
  readonly #deviceUnread = new Map<string, string>();
  readonly #unavailable = new Set<string>();
  readonly #indexes = new Map<string, { table: Table; index: LiveIndex<any>; dirty: Set<string>; publish: (act?: Act) => void }>();
  #privateRevision = 0;
  readonly #schemas = new Map<string, AnyCollection>();
  readonly #privateFileCols = new Map<string, { readonly of: AnyCollection; readonly fields: ReadonlyMap<string, Type<any>> }>();
  #isHeld: (id: string) => boolean = () => false;
  #more: () => unknown = () => undefined;

  constructor(host: Host, work: Work, device: string, stop: AbortSignal, news: News, person: string, team: boolean) {
    this.person = person;
    this.#host = host;
    this.#work = work;
    this.#news = news;
    this.#stop = stop;
    this.device = device;
    this.log = new Log(host, device, stop, () => void work.watch("carrier", () => host.carrier?.nudge()), team ? person : undefined);
  }

  watchPrivateFiles(cols: readonly AnyCollection[], isHeld: (id: string) => boolean): void {
    this.#isHeld = isHeld;
    this.#privateFileCols.clear();
    this.#schemas.clear();
    for (const of of cols) {
      this.#schemas.set(of.id, of);
      const fields = new Map(Object.entries(of.fields as Fields).filter(([, t]) => hasPrivateFile(t)));
      if (fields.size) this.#privateFileCols.set(of.id, { of, fields });
    }
  }
  putPrivateFile(bytes: Uint8Array): Promise<string> { return this.log.privacy.putBytes(bytes); }
  getPrivateFile(name: string): Promise<Uint8Array | undefined> { return this.log.privacy.getBytes(name, hash => this.#ownsPrivateFileOnDisk(hash)); }

  #trashedAt(table: Table, row: Row): number | undefined {
    if (table.fate(row.id) !== "deleted" || row.holes?.size) return;
    const times = (row.heads.get(GONE) ?? []).map(h => h.stamp.at ? Date.parse(h.stamp.at) : NaN);
    return times.length && times.every(Number.isFinite) ? Math.max(...times) : undefined;
  }

  async #ownsPrivateFileOnDisk(name: string): Promise<boolean> {
    const now = this.#host.clock.now(), loaded: AnyCollection[] = [];
    const has = (table: Table | undefined, fields: ReadonlyMap<string, Type<any>>) => {
      if (!table) return false;
      for (const row of table.rows.values()) {
        const at = this.#trashedAt(table, row);
        if (at !== undefined && now - at >= PRIVATE_FILE_RETENTION_MS) continue;
        const found = new Set<string>();
        collectRowPrivateFiles(table, row, fields, found);
        if (found.has(name)) return true;
      }
      return false;
    };
    try {
      for (const { of, fields } of this.#privateFileCols.values()) if (this.has(of) && has(this.#tables.get(of.id), fields)) return true;
      for (const { of, fields } of this.#privateFileCols.values()) if (!this.has(of)) {
        await this.load(of);
        loaded.push(of);
        if (has(this.#tables.get(of.id), fields)) return true;
      }
      return false;
    } finally { for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id)); }
  }

  #base: File[] = [];
  async verified(head: Head | undefined): Promise<Head | undefined> {
    if (!head) return;
    const base = head.catalog ? decoded(await this.#host.local.read(head.catalog)) : [];
    const ids = head.personal ? decoded(await this.#host.local.read(head.personal.ids)) : [];
    if (!Array.isArray(base) || !base.every(row => Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string")) return;
    if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) return;
    this.#base = base;
    this.#order.privateIds = new Set(ids);
    return head;
  }

  async open(head: Head | undefined, more: () => unknown): Promise<void> {
    this.#more = more;
    if (!head) return this.saveNow();
    this.#began = head.began;
    const order = this.#order;
    this.log.origins = Seen.from(head.origins);
    this.#n = head.n;
    this.log.shared.mine = head.mine;
    if (head.personal) {
      for (const group of head.personal.groups ?? []) this.log.groups.add(group);
      order.personal = Seen.from(head.personal.acts);
      this.log.personal.mine = head.personal.mine;
      this.#personalN = head.personal.n;
      this.#linked = !!head.personal.linked;
      this.#index = head.personal.ids;
      this.#indexed = this.#privateIds.size;
    }
    order.seen = Seen.from(head.seen);
    this.#catalog = head.catalog;
    for (const id of head.missing) this.#missing.add(id);
    for (const [name, holds, length, joined, pointers] of [...this.#base, ...head.files]) {
      if (pointers && !Array.isArray(pointers)) this.#directories.set(name, pointers.image);
      else this.#directories.delete(name);
      if (holds === null) this.log.files.delete(name);
      else this.log.files.set(name, { holds: Seen.from(holds), length, ...(joined != null && { joined }), ...(pointers && { directory: new Directory(pointers) }) });
    }
    this.#base = [];
    for (const [name] of head.files) this.log.changed.add(name);
    for (const [name, reason] of head.unread) this.log.unread.set(name, reason);
    for (const one of head.incoming) this.#incoming.push(one);
    for (const [key, receipt] of head.keys) order.remember(key, receipt);
    for (const [name, image] of head.images) this.#images.set(name, image);
    for (const [id, since] of head.since) this.#since.set(id, since);
    for (const [name, root] of head.names) order.names.set(name, root);
    for (const [name, stamp] of head.first) order.first.set(name, stamp);
    for (const id of head.skips) order.skipped.add(id);
    for (const [act, past] of head.blocked) this.#receive(act, past);
    this.#previous = JSON.stringify(head);
  }
  origin(act: Act): boolean { return this.log.owns(act); }
  async hash(value: unknown): Promise<string> { return (await this.#host.hash(canonical(value))).slice(0, 20); }

  look(path?: string, audit = false): Promise<void> {
    if (path === undefined) this.#scan = true;
    else if (path.startsWith("log/") || path.startsWith("private/log/")) this.#paths.add(path);
    else return Promise.resolve();
    this.#audit ||= audit;
    return this.#work.once("kernel:look", "now", async () => {
      const startup = !this.ready;
      if (startup) await this.log.clean();
      const first = !this.#began, paths = !this.ready || this.#scan ? undefined : [...this.#paths], verify = this.#audit;
      this.#scan = this.#audit = false;
      this.#paths.clear();
      for await (const [name, acts] of this.log.look(paths, verify)) {
        for (const act of acts) try { this.#receive(act, first && !this.origin(act), name.startsWith("private/")); }
        catch (error) { this.log.unread.set(name, "invalid act " + act.act + ": " + String(error)); }
        await this.#work.breathe();
      }
      if (!this.ready && (this.log.shared.mine || this.log.personal.mine)) {
        const held = this.#held();
        this.#late ||= [...this.log.origins.runs()].some(run => this.#order.seen.covers(...run) && !held.covers(...run));
      }
      if (this.#late || this.#retry.size) await this.#rebuild();
      if (!this.ready && !this.#linked && this.log.linked && this.log.groups.size) {
        try {
          await this.commit({ by: { person: this.person }, via: "automatic", op: "identity.link", do: [],
            link: { author: this.log.linked, groups: [...this.log.groups] } }, undefined, undefined, true);
          this.#linked = true;
        } catch (error) {
          if (!(error instanceof Refusal && error.code === "private")) throw error;
          this.#host.privacy?.tell?.(error.says);
        }
      }
      this.#began = this.ready = true;
      this.#tell();
      if (first) void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]);
      if (startup) this.#schedulePrivateFileSweep();
    });
  }
  #tell(): void {
    for (const [act, past] of this.#incoming.splice(0)) try { this.#news(act, past); } catch (error) { this.#work.report(act.op, error); }
  }
  #mark = (act: Act, need: string[]): void => {
    for (const id of need) if (!this.#since.has(id)) this.#since.set(id, when(this.#host.clock.now()));
    for (const { in: name, id } of act.do) {
      const key = name + "/" + id, waiting = this.#partial.get(key) ?? new Set<string>();
      if (need.length) this.#partial.set(key, waiting.add(act.act));
      else if (waiting.delete(act.act) && !waiting.size) this.#partial.delete(key);
      const row = this.#tables.get(name)?.rows.get(id);
      if (row) { row.shown = undefined; this.#touch(name, id, act); }
    }
  };
  #receive(line: Act, history: boolean, mine = this.privateAct(line.act)): void {
    const order = this.#order;
    if (order.seen.has(line.act) || order.blocked.has(line.act)) return;
    if (mine) { order.notePrivate(line); this.#privateRevision++; }
    let deletedPrivateFile = false;
    for (const { act, past, twin } of order.take(line, history, this.#mark)) {
      if (this.privateAct(act.act)) this.#personalN = Math.max(this.#personalN, act.n);
      else this.#n = Math.max(this.#n, act.n);
      this.#since.delete(act.act);
      this.#missing.delete(act.act);
      if (act.after && order.absent(act.after)) this.#missing.add(act.after);
      if (order.skipped.has(act.act)) this.#late = true;
      this.#during?.push(act);
      const stamp = stampOf(act);
      for (const change of act.do) {
        if (this.ready && this.#dropsFiles(change)) deletedPrivateFile = true;
        const table = this.#tables.get(change.in);
        if (table && table.of.place !== "device") { table.fold(stamp, change, twin); this.#touch(change.in, change.id, act); }
        const tail = this.#images.get(change.in)?.since;
        if (!table && tail && tail.at(-1) !== act.act) tail.push(act.act);
      }
      if (!twin) this.#incoming.push([act, past]);
    }
    for (const [name, { table, index, dirty, publish }] of this.#indexes) {
      if (!dirty.size) continue;
      const changed: Rec<any>[] = [], removed: string[] = [];
      for (const id of dirty) {
        const row = table.get(id);
        if (row) changed.push(row);
        else removed.push(id);
      }
      dirty.clear();
      try { index.apply(changed, removed); publish(line); } catch (error) { this.#work.report(name, error); }
    }
    if (deletedPrivateFile) this.#schedulePrivateFileSweep();
    if (this.ready) this.keep();
  }
  missing(of: string, id: string): string[] {
    const waiting = [...this.#partial.get(of + "/" + id) ?? []];
    return [...new Set(waiting.flatMap(key => this.#order.blocked.get(key)![0].do.flatMap(parents).filter(id => this.#order.absent(id) && !this.#order.blocked.has(id))))];
  }
  busy(changes: Act["do"]): Promise<void> | undefined {
    const pending = changes.map(c => this.#reserved.get(c.in + "/" + c.id)).filter(p => p !== undefined);
    return pending.length ? Promise.allSettled(pending).then(() => undefined) : undefined;
  }
  commit(what: Write, signal?: AbortSignal, device?: string, privateOnly = false, onSaved?: () => void): Promise<Act> {
    if (!namedAuthor(what.by) || what.do.some(({ old }) => old && [old.by, old.made?.by].some(author => author !== undefined && !namedAuthor(author))))
      throw new Refusal("invalid", "an author needs a person and, for an agent, its ID");
    const local = what.do.find(c => this.#tables.get(c.in)?.of.place === "device")?.in ?? device;
    if (local && (this.#tables.get(local)?.of.place !== "device" || what.do.some(c => c.in !== local))) throw new Refusal("invalid", "a device change must stay in one device collection");
    if (this.busy(what.do)) throw new Refusal("stale", "an earlier change is being saved");
    const mine = !local && (privateOnly || this.privateAct(what.cause) || this.privateAct(what.undoes) || what.do.some(c => personal.has(c) || this.privateRecord(c.id)));
    if (mine) {
      if (what.by.person !== this.person || what.do.some(c => !c.made && !this.privateRecord(c.id))) separate();
      for (const c of what.do) this.#pendingIds.add(c.id);
    } else if (!local) {
      if (refers(what, this.#personalN || this.#pendingIds.size || this.#privateIds.size ? id => this.privateRecord(id) || this.privateAct(id) : undefined)) separate();
      for (const c of what.do) {
        const entry = this.#privateFileCols.get(c.in), found = new Set<string>();
        if (entry) for (const [path, value] of Object.entries(c.set)) collectFieldPath(entry.fields, path, value, found);
        if (found.size) separate();
      }
    }
    const n = mine ? this.#personalN = Math.min(LAST_N, this.#personalN + 1) : this.#n = Math.min(LAST_N, this.#n + 1);
    const solo = mine && this.log.privacy.owner === undefined;
    const draft = { v: 1 as const, n, at: when(this.#host.clock.now()), device: this.device, ...what, ...(solo && { solo: this.log.soloGroup() }),
      ...(solo && this.log.groups.size > 1 && { link: { author: this.person, groups: [...this.log.groups] } }) };
    const write = local ? this.#draft({ ...draft, act: this.#host.random(12) + ".1" }, local, signal, onSaved) : this.log.append(draft, mine ? this.log.personal : this.log.shared, signal);
    const saved = write.then(act => {
      if (!local) { onSaved?.(); this.#receive(act, false, mine); this.#tell(); }
      else try { this.#news(act, false, true); } catch (error) { this.#work.report(act.op, error); }
      return act;
    }).finally(() => {
      for (const c of what.do) { this.#reserved.delete(c.in + "/" + c.id); if (mine) this.#pendingIds.delete(c.id); }
    });
    for (const c of what.do) this.#reserved.set(c.in + "/" + c.id, saved);
    return saved;
  }
  async #draft(act: Act, name: string, signal?: AbortSignal, onSaved?: () => void): Promise<Act> {
    await this.#work.do([IMAGES], "now", async () => {
      if (this.#unavailable.has(name)) throw new Refusal("failed", {
        en: "Device settings could not be read. Reopen the workspace before changing them.",
        zh: "无法读取这台设备的设置。请重新打开工作空间后再修改。",
      });
      const table = this.#tables.get(name)!, of = table.of, next = Table.from(of, table.toText(), undefined, table.recovery);
      const stamp = act.via === "module" ? { act: act.act, n: act.n, at: act.at, device: act.device } : stampOf(act);
      for (const change of act.do) next.fold(stamp, change);
      for (const id of next.rows.keys()) if (next.fate(id) === "deleted") next.rows.delete(id);
      if (of.most && next.rows.size > of.most) for (const row of [...next.all()].slice(0, -of.most)) next.rows.delete(next.key(row));
      if (act.req) next.answers.set(act.req, { op: act.op, sum: act.sum!, out: act.out, targets: act.do.map(({ in: of, id }) => ({ in: of, id })) });
      const body = next.toText();
      const isSettings = name === "config.device-settings";
      const written = isSettings ? body.slice(0, -1) + `,"sum":"${(await this.#host.hash(body)).slice(0, 20)}"}` : body;
      await writeWhole(this.#host.local, "kernel/device." + name, written);
      onSaved?.();
      if (isSettings) {
        const backup = "kernel/backup/device." + name;
        await writeWhole(this.#host.local, backup, written).catch(error => this.#work.report(backup, error));
      }
      if (act.req) this.deviceAnswers.set(act.req, next.answers.get(act.req)!);
      this.#tables.set(name, next);
      this.#attach(name, next, act);
    }, signal);
    if (act.do.some(c => this.#dropsFiles(c))) this.#schedulePrivateFileSweep();
    return act;
  }

  nameOf(key: string, sees?: (of: AnyCollection, id: string) => boolean): string {
    for (const table of this.#tables.values()) {
      const of = table.of, field = of.shownAs, prefix = Object.values(of.key ?? {})[0]?.prefix;
      if (typeof field !== "string" || !prefix || !key.startsWith(prefix + ":") || (sees && !sees(of, key))) continue;
      const label = table.get(key)?.[field];
      if (typeof label === "string" && label) return label;
    }
    return this.#host.person?.id === key ? this.#host.person.name : key;
  }

  table(of: AnyCollection): Table {
    const table = this.#tables.get(of.id);
    if (!table) {
      const error = new Unopened(of.id);
      this.#work.report(of.id, error);
      throw error;
    }
    return table;
  }

  has(of: AnyCollection): boolean { return this.#tables.has(of.id); }
  knows(id: ActId): boolean { return this.#order.seen.has(id); }
  get known(): string { return this.#order.seen.toString(); }

  #publish(table: Table): void {
    const name = table.of.id;
    table.missing = id => [...this.#partial.get(name + "/" + id) ?? []].map(key => {
      const [act] = this.#order.blocked.get(key)!;
      const since = act.do.flatMap(parents).filter(this.#order.absent).map(one => this.#since.get(one)!).sort()[0]!;
      return { device: act.device, since };
    });
    this.#tables.set(name, table);
    this.#attach(name, table);
  }
  #held(): Seen {
    const held = new Seen();
    for (const file of this.log.files.values()) for (const run of file.holds.runs()) held.add(...run);
    return held;
  }
  #restore(acts: Act[]): void {
    const { personal, privateIds } = this.#order;
    this.#order = Object.assign(new Order(), { personal, privateIds });
    this.#partial.clear();
    this.#since.clear();
    this.#missing.clear();
    let shared: Act | undefined, mine: Act | undefined;
    for (const line of acts) for (const { act } of this.#order.take(line, true, this.#mark)) {
      if (act.after && this.#order.absent(act.after)) this.#missing.add(act.after);
      this.#missing.delete(act.act);
      this.#since.delete(act.act);
      if (!this.origin(act)) continue;
      if (this.privateAct(act.act)) { if (!mine || created(mine, act) < 0) mine = act; }
      else if (!shared || created(shared, act) < 0) shared = act;
    }
    this.log.shared.mine = shared?.act;
    this.log.personal.mine = mine?.act;
  }

  #pause = 1000;
  #again(): void {
    if (this.#work.hasTimer(RETRY_LOAD)) return;
    this.#work.after(this.#pause, RETRY_LOAD, () => this.#rebuild());
    this.#pause = Math.min(300_000, this.#pause * 4);
  }
  async prepareIndexRebuild(signal: AbortSignal) {
    const stale = () => new Refusal("stale", "the device indexes changed");
    const inspect = async (stop: AbortSignal) => {
      const known = this.known, files = new Map<string, string>(), names: string[] = [];
      const encoder = new TextEncoder();
      let bytes = 0;
      for (const [name, table] of this.#tables) {
        if (table.of.place === "device") continue;
        names.push(name);
        const path = this.#images.get(name)?.file;
        if (!path) continue;
        const prefix = "kernel/" + name + ".";
        if (!path.startsWith(prefix) || !/^[a-z0-9]{8}\.json$/.test(path.slice(prefix.length)) || path.startsWith("kernel/device.")) throw stale();
        const data = await this.#host.local.read(path);
        if (!data?.startsWith('{"rows":[')) throw stale();
        files.set(path, await this.#host.hash(data));
        bytes += encoder.encode(data).length;
        await this.#work.breathe();
        stop.throwIfAborted();
      }
      if (known !== this.known) throw stale();
      return { indexes: names.length, bytes, files, known, generation: JSON.stringify([names, [...files]]) };
    };
    const plan = await this.#work.do([IMAGES], "now", () => inspect(signal), signal);
    return { indexes: plan.indexes, bytes: plan.bytes, rebuild: async (stop: AbortSignal) => {
      stop.throwIfAborted();
      if (plan.known !== this.known) throw stale();
      const status = await this.check();
      if (status.unread.length || status.missing.length || status.unwritten) throw stale();
      let read = 0;
      await this.#rebuild({ stop, known: plan.known, approved: new Set(plan.files.keys()), verify: async acts => {
        const seen = new Seen();
        for (const act of acts) seen.add(...splitId(act.act));
        if (!this.#order.seen.within(seen) || (await inspect(stop)).generation !== plan.generation) throw stale();
        read = acts.length;
      } });
      return read;
    } };
  }

  async #rebuild(request?: { stop: AbortSignal; known: string; approved: ReadonlySet<string>; verify(acts: readonly Act[]): Promise<void> }): Promise<void> {
    await this.#work.do([IMAGES], "now", async () => {
      const acts: Act[] = this.#during = [];
      let failed = false;
      try {
        for await (const batch of this.log.all(() => { failed = true; })) {
          request?.stop.throwIfAborted();
          acts.push(...batch);
          await this.#work.breathe();
        }
      } finally { this.#during = undefined; }
      if (request) {
        await request.verify(acts);
        request.stop.throwIfAborted();
        if (failed || this.#late || this.#retry.size || this.log.waiting || request.known !== this.known) throw new Refusal("stale", "record replay is incomplete");
      }
      if (failed) return this.#again();
      if (this.#late) {
        if (!this.ready) this.#restore(acts);
        this.#order.repair(acts);
        for (const image of this.#images.values()) this.#obsolete.add(image.file);
        this.#images.clear();
      }
      const ready: Table[] = [];
      for (const [name, old] of this.#tables) if (old.of.place !== "device" && (request || this.#late || this.#retry.has(name))) {
        const table = new Table(old.of, this.#order, old.recovery);
        table.replay(acts);
        ready.push(table);
      }
      for (const table of ready) this.#publish(table);
      if (request) return this.#save(request.approved);
      this.#work.forget(RETRY_LOAD);
      this.#pause = 1000;
      this.#retry.clear();
      this.#late = false;
      this.keep();
    }, request?.stop);
  }

  load(of: AnyCollection, recovery?: Recovery): Promise<void> {
    if (this.has(of)) return Promise.resolve();
    return this.#work.do([IMAGES], "now", async () => {
      if (this.has(of)) return;
      const name = of.id, local = this.#host.local;
      if (of.place === "device") {
        const path = "kernel/device." + name, backupPath = "kernel/backup/device." + name, asidePath = "kernel/aside/device." + name;
        const files = await local.list("kernel");
        const listed = files.includes(path);
        let text: string | undefined, readFailed: unknown;
        if (listed) {
          try {
            text = await local.read(path);
            if (text === undefined) readFailed = new Error("missing listed file");
          }
          catch (error) { readFailed = error; }
        }
        let table: Table | undefined, reason: string | undefined;
        const deviceSettings = name === "config.device-settings";
        const empty = !deviceSettings && text !== undefined && /^[\0\s]*$/.test(text);
        if (readFailed !== undefined) {
          reason = `cannot be read: ${readFailed instanceof Error ? readFailed.message : String(readFailed)}`;
        } else if (text !== undefined && !empty) {
          try {
            table = Table.from(of, await this.#unwrapDevice(text), undefined, recovery);
          } catch (error) {
            reason = error instanceof Error && error.message === "checksum" ? "is cut or was changed" : "malformed device records";
          }
        }
        if (reason) {
          this.#deviceUnread.set(path, reason);
          if (readFailed !== undefined) this.#work.report(path, readFailed);
          else if (deviceSettings) this.#work.report(path, new Refusal("failed", `${path}: ${reason}`));
          if (text !== undefined) await writeWhole(local, asidePath, text).catch(error => this.#work.report(asidePath, error));
        }
        if (!table && (reason || files.includes(backupPath))) {
          try {
            const backupText = await local.read(backupPath);
            if (backupText !== undefined) {
              table = Table.from(of, await this.#unwrapDevice(backupText), undefined, recovery);
              if (!reason && !empty) {
                this.#deviceUnread.set(path, "missing primary file; recovered from backup");
                this.#work.report(path, new Refusal("failed", `${path}: recovered from backup`));
              }
            } else if (files.includes(backupPath)) throw new Error("missing listed backup");
          } catch (error) {
            this.#deviceUnread.set(backupPath, "cannot read the backup");
            this.#work.report(backupPath, error);
          }
        }
        if (deviceSettings && (readFailed !== undefined || !table && (listed || files.includes(backupPath)))) this.#unavailable.add(name);
        else this.#unavailable.delete(name);
        table ??= new Table(of, undefined, recovery);
        for (const [key, answer] of table.answers) this.deviceAnswers.set(key, answer);
        this.#publish(table);
        if (table.last) this.#n = Math.max(this.#n, table.last.n);
        return;
      }
      const image = this.#images.get(name);
      let table = new Table(of, this.#order, recovery), restored = false;
      if (image && image.print === table.print) try {
        const text = image.file ? await local.read(image.file) : "";
        if (text !== undefined) {
          if (text) table.overlay(text);
          if (image.delta) table.overlay(image.delta, true);
          for (let i = 0; i < image.since.length;) {
            const ids = image.since.slice(i), tail = await this.log.findAll(new Set(ids));
            if (ids.some(id => !tail.has(id))) throw new Error("missing image tail");
            for (const id of ids) {
              const act = tail.get(id)!;
              for (const c of act.do) if (c.in === name) table.fold(stampOf(act), c, this.#order.name(id) !== id);
            }
            i += ids.length;
          }
          restored = true;
        }
      } catch (error) { this.#work.report(image.file, error); }
      if (!restored) {
        if (image?.file) this.#obsolete.add(image.file);
        this.#images.delete(name);
        table = new Table(of, this.#order, recovery);
        const acts: Act[] = this.#during = [];
        try {
          for await (const batch of this.log.all(() => this.#retry.add(name))) {
            for (const act of batch) if (act.do.some(c => c.in === name)) acts.push(act);
            await this.#work.breathe();
          }
        } finally { this.#during = undefined; }
        table.replay(acts);
        if (this.#retry.has(name)) this.#again();
      }
      this.#publish(table);
    });
  }

  /** `isHeld` is asked when the turn comes: whoever holds the records again by then found them open and won't load them. */
  unload(of: AnyCollection, isHeld = () => false): Promise<void> {
    return this.#work.do([IMAGES], "now", async () => {
      const table = this.#tables.get(of.id), prior = this.#images.get(of.id);
      if (!table || isHeld()) return;
      if (of.place !== "device" && !this.#retry.has(of.id) && (!prior || table.dirty.size || prior.since.length)) {
        const file = this.#imageName(of.id);
        this.#images.set(of.id, { print: table.print, file, since: [] });
        const text = table.toText();
        this.#tables.delete(of.id);
        try { await writeWhole(this.#host.local, file, text); }
        catch (error) { this.#images.delete(of.id); throw error; }
        if (prior) this.#obsolete.add(prior.file);
      }
      this.#tables.delete(of.id);
      this.#attach(of.id, undefined);
    });
  }

  liveIndex<C extends AnyCollection>(of: C, index: LiveIndex<C>, signal: AbortSignal, publish: (act?: Act) => void): void {
    if (this.#indexes.has(of.id)) throw new Refusal("failed", "the collection already has a live index");
    const table = this.table(of);
    index.rebuild(table.all() as Iterable<Rec<C>>);
    this.#indexes.set(of.id, { table, index, dirty: new Set(), publish });
    signal.addEventListener("abort", () => this.#indexes.delete(of.id), { once: true });
  }
  live<C extends AnyCollection>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[], act: Act | undefined, change: Difference<string>) => void, signal: AbortSignal): void {
    if (signal.aborted) return;
    const live = new Live(query, show);
    const lives = this.#lives.get(of.id) ?? new Set();
    this.#lives.set(of.id, lives.add(live));
    signal.addEventListener("abort", () => { lives.delete(live); if (!lives.size) this.#lives.delete(of.id); }, { once: true });
    const table = this.#tables.get(of.id);
    if (table) { live.attach(table); this.#show(of.id, live); }
  }

  get watched(): number { return [...this.#lives.values()].reduce((sum, lives) => sum + lives.size, 0); }

  #attach(name: string, table: Table | undefined, act?: Act): void {
    const liveIndex = this.#indexes.get(name);
    if (liveIndex && table && liveIndex.table !== table) {
      liveIndex.table = table;
      liveIndex.dirty.clear();
      liveIndex.index.rebuild(table.all());
      liveIndex.publish(act);
    }
    for (const live of this.#lives.get(name) ?? []) { live.attach(table, act); this.#show(name, live); }
  }
  refresh(only?: string): void { for (const name of only ? [only] : this.#lives.keys()) this.#attach(name, this.#tables.get(name)); }
  #touch(name: string, id: string, act: Act): void {
    this.#indexes.get(name)?.dirty.add(id);
    for (const live of this.#lives.get(name) ?? []) { live.touch(id, act); this.#show(name, live); }
  }
  #show(name: string, live: Live): void {
    this.#work.frame(live, () => {
      void Promise.resolve().then(() => this.#lives.get(name)?.has(live) && live.show()).catch(error => {
        this.#lives.get(name)?.delete(live);
        this.#work.report(name, error);
      });
    });
  }

  keep(): void {
    if (this.#unsaved) return;
    this.#unsaved = true;
    this.#work.after(300_000, "kernel:save", () => void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]));
  }
  #imageName(name: string): string { return `kernel/${name}.${this.#host.random(8)}.json`; }
  async #save(replace?: ReadonlySet<string>): Promise<void> {
    this.#unsaved = false;
    this.#work.forget("kernel:save");
    await this.log.settle();
    if (!replace) await this.log.tidy();
    if (this.log.waiting || this.#late) {
      if (replace) throw new Refusal("stale", "a write is pending");
      return;
    }
    const local = this.#host.local, order = this.#order, fresh = new Map<string, string | Table>();
    for (const [name, table] of this.#tables) {
      if (table.of.place === "device" || this.#retry.has(name)) continue;
      const image = this.#images.get(name);
      if (replace || !image || table.dirty.size > DELTA) {
        if (image) this.#obsolete.add(image.file);
        const file = table.rows.size ? this.#imageName(name) : "";
        this.#images.set(name, { print: table.print, file, since: [] });
        if (file) fresh.set(file, table.rows.size > DELTA ? table : table.toText());
        table.dirty.clear();
      } else if (table.dirty.size || image.since.length) {
        this.#images.set(name, { ...image, delta: table.toText(table.dirty), since: [] });
      }
    }
    const captured = [...this.log.captured], changes = this.log.changed;
    const indexed = new Map<string, Directory | undefined>();
    const file = (name: string): File => {
      const one = this.log.files.get(name);
      const entry: File = [name, one?.holds.toString() ?? null, one?.length ?? 0];
      indexed.set(name, one?.directory);
      if (one?.directory) entry.push(one.joined ?? null, one.directory.save(fresh, () => this.#imageName("past"), DELTA));
      else if (one?.joined !== undefined) entry.push(one.joined);
      return entry;
    };
    if (changes.size > DELTA) {
      for (const name of changes) if (!this.log.files.has(name)) indexed.set(name, undefined);
      if (this.#catalog) this.#obsolete.add(this.#catalog);
      this.#catalog = this.#imageName("files");
      fresh.set(this.#catalog, JSON.stringify([...this.log.files.keys()].map(file)));
      changes.clear();
    }
    if (this.#indexed !== this.#privateIds.size || (!this.#index && this.#personalN)) {
      if (this.#index) this.#obsolete.add(this.#index);
      this.#index = this.#imageName("private");
      fresh.set(this.#index, JSON.stringify([...this.#privateIds]));
      this.#indexed = this.#privateIds.size;
    }
    const head: Head = {
      v: 1, owner: this.person, ...(this.log.linked && { author: this.log.linked }), device: this.device, began: this.#began, origins: this.log.origins.toString(), seen: this.known, n: this.#n, ...(this.log.shared.mine && { mine: this.log.shared.mine }),
      ...(this.#index && { personal: { owner: this.person, linked: this.#linked, groups: [...this.log.groups], acts: order.personal.toString(), ids: this.#index, n: this.#personalN, ...(this.log.personal.mine && { mine: this.log.personal.mine }) } }),
      missing: [...this.#missing], ...(this.#catalog && { catalog: this.#catalog }), files: [...changes].map(file), unread: [...this.log.unread], incoming: this.#incoming,
      since: [...this.#since], keys: [...this.keys], blocked: [...order.blocked.values()], skips: [...order.skipped], names: [...order.names], first: [...order.first],
      images: [...this.#images], more: this.#more(),
    };
    const text = JSON.stringify(head);
    const images = [...fresh].map(([name, rows]) => [name, typeof rows === "string" ? rows : rows.capture()] as const);
    try {
      for (const [name, rows] of images) await writeWhole(local, name, typeof rows === "string" ? rows : await rows.text(() => this.#host.clock.frame()));
      if (text !== this.#previous) await writeWhole(local, HEAD, text);
      this.#previous = text;
    } catch (error) {
      for (const dir of indexed.values()) if (dir?.index && fresh.has(dir.index.image)) dir.index = undefined;
      for (const [name, img] of this.#images) if (fresh.has(img.file)) this.#images.delete(name);
      if (fresh.has(this.#index)) { this.#index = ""; this.#indexed = 0; }
      if (this.#catalog && fresh.has(this.#catalog)) {
        this.#catalog = undefined;
        for (const name of this.log.files.keys()) changes.add(name);
      }
      throw error;
    } finally {
      for (const [, rows] of images) if (typeof rows !== "string") rows.release();
    }
    for (const [name, dir] of indexed) {
      const old = this.#directories.get(name), next = dir?.index?.image;
      if (old && old !== next) this.#obsolete.add(old);
      if (next) this.#directories.set(name, next);
      else this.#directories.delete(name);
    }
    if (!replace) await this.log.retire(captured);
    for (const name of this.#obsolete) if (!replace || replace.has(name)) {
      if (name) await local.remove(name);
      this.#obsolete.delete(name);
    }
  }
  async saveNow(): Promise<void> { await this.#work.do([IMAGES], "now", () => this.#save()); }

  async history(of: AnyCollection, id: string): Promise<Act[]> {
    const acts: Act[] = [];
    for await (const batch of this.log.all()) for (const act of batch) if (act.do.some(c => c.in === of.id && c.id === id)) acts.push(act);
    return [...this.#order.replay(acts)].sort(this.#order.compare);
  }
  state(): string {
    return digest([...this.#tables].sort(([a], [b]) => a < b ? -1 : 1).map(([name, table]) => JSON.stringify([name, [...table.all()]])).join());
  }
  async #unwrapDevice(text: string): Promise<string> {
    const signed = /^([\s\S]+),"sum":"([0-9a-f]{20})"\}$/.exec(text);
    if (signed) {
      const body = signed[1]! + "}";
      if ((await this.#host.hash(body)).slice(0, 20) !== signed[2]) throw new Error("checksum");
      const parsed = JSON.parse(body) as { rows?: unknown; stamps?: unknown };
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows) || !Array.isArray(parsed.stamps)) throw new Error("malformed");
      return body;
    }
    const parsed = JSON.parse(text) as { rows?: unknown; stamps?: unknown };
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows) || !Array.isArray(parsed.stamps)) throw new Error("malformed");
    return text;
  }

  async health(): Promise<Health> {
    const { unread, missing, unwritten } = await this.check();
    const aside: Health["aside"] = [...unread, ...this.#deviceUnread].flatMap(([path, reason]) => {
      const why = reason.startsWith("not-allowed:") ? "not-allowed" : reason.includes("newer") ? "newer" : reason.includes("unrecognised") ? "not-ours" : reason.includes("cut") ? "altered" : "malformed";
      const mine = path.startsWith("private/");
      const lines = /invalid lines: ([0-9, ]+)/.exec(reason)?.[1]?.split(",").map(Number) ?? [0];
      const says = mine ? { en: "A private file needs attention on this device.", zh: "这台设备上有私密文件需要检查。" } : { en: reason, zh: "记录无法读取，已单独保留。" };
      return lines.map(line => ({ path: mine ? "private/log/" : path, ...(line && { line }), why, says }));
    });
    const absent = [...new Set(missing)].map(act => {
      const waiting = this.#order.waiting.get(act);
      const child = waiting && this.#order.blocked.get(waiting.values().next().value!)?.[0];
      const mine = this.#order.personal.hasWriter(act) || this.privateAct(child?.act);
      return { act: mine ? "private" : act, device: mine ? null : child?.device ?? null, waiting: waiting?.size ?? 0, since: this.#since.get(act) ?? when(this.#host.clock.now()) };
    });
    const [damaged, heldFiles] = await Promise.all([this.log.privacy.damagedFiles(), this.log.privacy.heldFiles()]);
    return { aside: [...aside, ...damaged], missing: absent, unwritten, held: [...this.log.held(), ...heldFiles] };
  }

  #dropsFiles(change: Act["do"][number]): boolean {
    const fields = this.#privateFileCols.get(change.in)?.fields;
    return !!fields && (change.set[GONE] === true || Object.keys(change.over ?? {}).some(path => fields.has(path.split("/", 1)[0]!)));
  }

  #schedulePrivateFileSweep(): void {
    if (this.#privateFileCols.size && !this.#stop.aborted) void this.#work.once("kernel:private-files", "idle", () => this.#sweepPrivateFiles());
  }

  #hasUnloadedPrivateWork(): boolean {
    if (this.#stop.aborted || !this.ready || this.#late || this.#pendingIds.size || this.log.personal.queue.length || this.log.personal.writing || this.#order.personal.gaps().length) return true;
    if (this.log.reported.some(([path]) => path.startsWith("private/")) || [...this.#partial.keys()].some(key => this.privateRecord(key.slice(key.indexOf("/") + 1)))) return true;
    for (const act of new Set([...this.#missing, ...this.#order.waiting.keys()])) {
      const waiting = this.#order.waiting.get(act), child = waiting && this.#order.blocked.get(waiting.values().next().value!)?.[0];
      if (this.#order.personal.hasWriter(act) || this.privateAct(child?.act)) return true;
    }
    return false;
  }

  async #inspectPrivateHistory(drop: (name: string, at: number) => void): Promise<boolean> {
    const checked = new Seen(), schemas = new Map<string, Table>();
    const values = new Map<string, Set<string>>(), edits = new Map<string, number>();
    const paths = [...this.log.files.keys()].filter(path => path.startsWith("private/log/"));
    for await (const [, acts] of this.log.look(paths)) {
      for (const act of acts) {
        if (!this.privateAct(act.act) || !this.#order.seen.has(act.act)) return false;
        checked.add(...splitId(act.act));
        for (const change of act.do) {
          const of = this.#schemas.get(change.in);
          if (!of) return false;
          let table = this.#tables.get(change.in) ?? schemas.get(change.in);
          if (!table) schemas.set(change.in, table = new Table(of, this.#order));
          const fields = this.#privateFileCols.get(change.in)?.fields;
          for (const [path, value] of Object.entries(change.set)) {
            if (!table.accepts(path, value)) return false;
            if (!fields?.has(path.split("/", 1)[0]!)) continue;
            const cell = (act: string) => JSON.stringify([this.#order.name(act), change.in, change.id, path]);
            const names = new Set<string>();
            collectFieldPath(fields, path, value, names);
            if (names.size) values.set(cell(act.act), names);
            for (const id of change.over?.[path] ?? []) {
              const key = cell(id), at = Date.parse(act.at);
              if (!Number.isFinite(at)) return false;
              edits.set(key, Math.max(edits.get(key) ?? 0, at));
            }
          }
        }
      }
      await this.#work.breathe();
      if (this.#stop.aborted) return false;
    }
    if (!this.#order.personal.within(checked)) return false;
    for (const [key, at] of edits) for (const name of values.get(key) ?? []) drop(name, at);
    return true;
  }

  async #sweepPrivateFiles(): Promise<void> {
    if (!this.#privateFileCols.size || this.#stop.aborted) return;
    await this.log.settle();
    if (this.#hasUnloadedPrivateWork()) return;
    const files = await this.log.privacy.candidates();
    if (!files.length) return;
    const loaded: AnyCollection[] = [];
    try {
      const revision = this.#privateRevision;
      const current = () => revision === this.#privateRevision && !this.#stop.aborted && !this.#pendingIds.size && !this.#late;
      const keep = new Set<string>(), dropped = new Map<string, FileRemoval>();
      const drop = (name: string, at: number, trash = false) => {
        const previous = dropped.get(name);
        dropped.set(name, { at: Math.max(previous?.at ?? 0, at), trash: trash || !!previous?.trash });
      };
      if (!await this.#inspectPrivateHistory(drop)) return;
      for (const { of, fields } of this.#privateFileCols.values()) {
        if (!this.has(of)) { await this.load(of); loaded.push(of); }
        const table = this.#tables.get(of.id);
        if (!table || this.#retry.has(of.id)) return;
        for (const row of table.rows.values()) {
          const at = this.#trashedAt(table, row);
          if (at === undefined) collectRowPrivateFiles(table, row, fields, keep);
          else {
            const refs = new Set<string>();
            collectRowPrivateFiles(table, row, fields, refs);
            for (const name of refs) drop(name, at, true);
          }
        }
      }
      if (!current() || this.#hasUnloadedPrivateWork()) return;
      const foreign = [...this.log.unread.values()].some(why => why.startsWith("not-allowed:"));
      await this.log.privacy.sweepFiles(files, { keep, dropped, foreign, current });
    } finally { for (const of of loaded) await this.unload(of, () => this.#isHeld(of.id)); }
  }

  async check(): Promise<{ unread: [string, string][]; missing: string[]; unwritten: number }> {
    await this.look(undefined, true);
    const held = this.#held(), seen = this.#order.seen;
    const lost = [...seen.runs(), ...this.log.origins.runs()].filter(run => !held.covers(...run)).map(([writer, from, to]) => `${writer}:${from}-${to}`);
    const missing = [...new Set([...seen.gaps(), ...this.#missing, ...this.#order.waiting.keys(), ...lost])];
    return { unread: this.log.reported, missing, unwritten: this.log.waiting };
  }
}
