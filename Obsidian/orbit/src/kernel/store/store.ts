import { digest, LAST_N, parents, readLine, splitId, type Act, type ActId, type By, type Change } from "./act.ts";
import type { Rec, Stamp } from "../declare.ts";
import type { Archive, Collection, Difference, Health, Look } from "./record.ts";
import { writeWhole, type Host } from "./host.ts";
import { Log } from "./log.ts";
import { Refusal } from "./schema.ts";
import { Seen } from "./seen.ts";
import { Table, created } from "./table.ts";
import type { Work } from "../work.ts";

export interface Query<T> { readonly where?: (row: T) => boolean; readonly order?: (a: T, b: T) => number; readonly limit?: number }
export interface Receipt { readonly act: ActId; readonly sum: string; readonly out: unknown; readonly source?: string }
export type News = (act: Act, past: boolean) => void;
interface Image { readonly print: string; readonly file: string; readonly since: Act[]; readonly delta?: string }
export interface Head {
  readonly v: 1; readonly device: string; readonly began: boolean; readonly origins: string; readonly seen: string; readonly n: number; readonly mine?: ActId; readonly missing: ActId[];
  readonly files: [name: string, holds: string, length: number][]; readonly unread: [string, string][]; readonly incoming: [Act, boolean][];
  readonly blocked: [Act, boolean][];
  readonly denied: [ActId, string][];
  readonly since: [ActId, string][];
  readonly keys: [string, Receipt][]; readonly images: [string, Image][]; readonly more: unknown;
}

const HEAD = "kernel/head.json";
export const IMAGES = "kernel:images";
const DELTA_ROWS = 200;
const SAVE_QUIET = 300_000;
const source = (act: Act): string => act.n.toString().padStart(16, "0") + ":" + act.device + ":" + (act.writer ?? "");
const when = (ms: number) => new Date(Math.min(8.64e15, Math.max(0, Number.isFinite(ms) ? ms : 0))).toISOString();
const byOrder = (a: Act, b: Act): number => a.n - b.n || (a.act < b.act ? -1 : 1);
const stampOf = ({ act, n, at, by, device }: Act): Stamp => ({ act, n, at, by, device });

// A device and its memory are one: where the memory is lost, the device is a new one, and all acts are its past.
export async function memory(host: Host): Promise<Head | undefined> {
  try {
    const head = JSON.parse(await host.local.read(HEAD)) as Head;
    return head.v === 1 && typeof head.device === "string" ? head : undefined;
  } catch { return undefined; }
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

  attach(table: Table | undefined): void { this.#table = table; this.#reset = true; }
  touch(id: string, act: Act): void { this.#dirty.add(id); this.#cause = act; }
  #order = (a: Rec<any>, b: Rec<any>): number => a.id === b.id ? 0 : this.#query.order?.(a, b) || created(a.made, b.made) || (a.id < b.id ? -1 : 1);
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
      for (const row of this.#table?.all() ?? []) if (this.#query.where?.(row) ?? true) this.#byId.set(row.id, row);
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
      const was = new Map(this.#page.map(row => [row.id, row])), now = new Set(page.map(row => row.id));
      const came = page.filter(row => !was.has(row.id)).map(row => row.id);
      const went = [...was.keys()].filter(id => !now.has(id));
      const changed = page.filter(row => was.has(row.id) && was.get(row.id) !== row).map(row => row.id);
      if (came.length + went.length + changed.length <= 200) change = { came, went, changed };
    }
    return this.#show(this.#page = Object.freeze(page), cause, change);
  }
}

export class Store {
  readonly #host: Host;
  readonly #work: Work;
  readonly #news: News;
  readonly device: string;
  readonly log: Log;
  readonly lookUp: Look = {
    nameOf: key => this.nameOf(key),
    get: (of, id) => this.table(of).get(id) as any,
    all: of => this.table(of).all() as any,
    fate: (of, id) => {
      const table = this.table(of), fate = table.fate(id);
      return fate !== "travelling" ? fate : table.missing(id).length ? "on-its-way" : "unknown";
    },
    wrote: (of, id, field, member) => this.table(of).heads(id, member === undefined ? field : field + "/" + member)[0]?.stamp ?? null,
  };
  readonly archive: Archive = {
    travel: async act => this.log.travel(act),
    text: async (of, id, field) => {
      const table = this.table(of), heads = table.heads(id, field), revision = table.revision(id);
      if (of.place === "device") return { text: String(heads[0]?.value ?? ""), revision, clashes: [] };
      const all = await this.log.findAll(new Set(heads.map(h => h.stamp.act)));
      const values = heads.map(head => {
        const value = all.get(head.stamp.act)?.do.find(c => c.in === of.name && c.id === id)?.set[field];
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
        const value = acts.get(act)?.do.find(c => c.in === of.name && c.id === id)?.set[field];
        if (value === undefined) throw new Refusal("on-its-way", "a text is not here yet");
        return [id, String(value ?? "")];
      }));
    },
  };
  readonly keys = new Map<string, Receipt>();
  #seen = new Seen();
  #n = 0;
  #mine: ActId | undefined;
  #began = false;
  ready = false;
  #unsaved = 0;
  readonly #paths = new Set<string>();
  readonly #reserved = new Set<string>();
  readonly #incoming: [Act, boolean][] = [];
  readonly #denied = new Map<ActId, string>();
  readonly #since = new Map<ActId, string>();
  readonly #blocked = new Map<ActId, [Act, boolean]>();
  readonly #waiting = new Map<ActId, Set<ActId>>();
  readonly #partial = new Map<string, Set<ActId>>();
  #scan = false;
  #audit = false;
  readonly #missing = new Set<ActId>();
  readonly #tables = new Map<string, Table>();
  readonly #images = new Map<string, Image>();
  #admit: (act: Act) => true | string = () => true;
  readonly #lives = new Map<string, Set<Live>>();
  #more: () => unknown = () => undefined;

  constructor(host: Host, work: Work, device: string, stop: AbortSignal, news: News) {
    this.#host = host;
    this.#work = work;
    this.#news = news;
    this.device = device;
    this.log = new Log(host, device, stop, () => void work.watch("carrier", () => host.carrier?.nudge()));
  }

  async open(head: Head | undefined, more: () => unknown): Promise<void> {
    this.#more = more;
    if (!head) return this.saveNow();
    this.#began = head.began;
    this.#seen = Seen.from(head.seen);
    this.log.origins = Seen.from(head.origins ?? "");
    this.#n = head.n;
    this.#mine = head.mine;
    for (const id of head.missing) this.#missing.add(id);
    for (const [name, holds, length] of head.files) this.log.files.set(name, { holds: Seen.from(holds), length });
    for (const [name, reason] of head.unread ?? []) this.log.unread.set(name, reason);
    for (const one of head.incoming ?? []) this.#incoming.push(one);
    for (const [key, receipt] of head.keys) this.keys.set(key, receipt);
    for (const [name, image] of head.images) this.#images.set(name, image);
    for (const [id, cause] of head.denied ?? []) this.#denied.set(id, cause);
    for (const [id, since] of head.since ?? []) this.#since.set(id, since);
    for (const [act, past] of head.blocked ?? []) this.#receive(act, past);
  }

  admit(rule: (act: Act) => true | string): void { this.#admit = rule; }
  origin(act: Act): boolean { return this.log.owns(act); }

  // Nobody acts on news before all that lies on the disk is read: the answer to it may lie there too.
  look(path?: string, audit = false): Promise<void> {
    if (path === undefined) this.#scan = true;
    else if (path.startsWith("log/")) this.#paths.add(path);
    else return Promise.resolve();
    this.#audit ||= audit;
    return this.#work.once("kernel:look", "now", async () => {
      const first = !this.#began, paths = this.#scan ? undefined : [...this.#paths], verify = this.#audit;
      this.#scan = this.#audit = false;
      this.#paths.clear();
      for await (const [name, acts] of this.log.look(paths, verify)) {
        for (const act of acts) {
          if (this.#seen.has(act.act) && !this.#denied.has(act.act)) { this.#twin(act); continue; }
          let allowed: true | string = this.#denied.get(act.act) ?? true;
          if (allowed === true) try { allowed = this.#admit(act); } catch (error) { allowed = String(error); }
          if (allowed !== true) {
            this.log.unread.set(name, "not-allowed: " + act.act + ": " + allowed);
            this.#denied.set(act.act, allowed);
          }
          this.#receive(act, first && !this.origin(act));
        }
        await this.#work.breathe();
      }
      this.#began = this.ready = true;
      const news = this.#incoming.splice(0);
      for (const [act, past] of news) this.#tell(act, past);
      if (first) void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]);
      else if (news.length) this.keep();
    });
  }

  #tell(act: Act, past: boolean): void {
    try { this.#news(act, past); } catch (error) { this.#work.report(act.op, error); }
  }

  #twin(act: Act): void {
    if (!act.key) return;
    const receipt = this.keys.get(act.key);
    if (receipt?.act !== act.act || (receipt.source && receipt.source <= source(act))) return;
    this.keys.set(act.key, { ...receipt, source: source(act) });
    for (const item of act.do) {
      const table = this.#tables.get(item.in);
      this.#images.delete(item.in);
      if (table) { table.restamp(item.id, stampOf(act)); this.#touch(item.in, item.id, act); }
    }
    this.keep();
  }

  #accepted(act: Act): boolean {
    const receipt = act.key && this.keys.get(act.key);
    return this.knows(act.act) && (!receipt || !receipt.source || receipt.source === source(act));
  }

  #receive(act: Act, past: boolean): void {
    const queue: [Act, boolean][] = [[act, past]];
    for (const [current, old] of queue) {
      if (this.#seen.has(current.act) || this.#blocked.has(current.act)) continue;
      const refused = this.#denied.has(current.act);
      const need = refused ? [] : current.do.flatMap(parents).filter(id => !this.#seen.has(id));
      if (need.length) {
        this.#blocked.set(current.act, [current, old]);
        for (const id of need) {
          this.#waiting.set(id, (this.#waiting.get(id) ?? new Set()).add(current.act));
          if (!this.#since.has(id)) this.#since.set(id, when(this.#host.clock.now()));
        }
        for (const { in: name, id } of current.do) {
          const ref = name + "/" + id;
          this.#partial.set(ref, (this.#partial.get(ref) ?? new Set()).add(current.act));
          const row = this.#tables.get(name)?.rows.get(id);
          if (row) { row.shown = undefined; this.#touch(name, id, current); }
        }
        continue;
      }
      if (refused) { this.#seen.add(...splitId(current.act)); this.#missing.delete(current.act); }
      else { this.#take(current); this.#incoming.push([current, old]); }
      for (const id of this.#waiting.get(current.act) ?? []) {
        const waiting = this.#blocked.get(id);
        if (!waiting || waiting[0].do.some(change => parents(change).some(dep => !this.#seen.has(dep)))) continue;
        this.#blocked.delete(id);
        for (const { in: name, id: row } of waiting[0].do) {
          const ref = name + "/" + row, rest = this.#partial.get(ref)!;
          rest.delete(id);
          if (!rest.size) this.#partial.delete(ref);
        }
        queue.push(waiting);
      }
      this.#waiting.delete(current.act);
      this.#since.delete(current.act);
    }
  }

  #take(act: Act): void {
    this.#n = Math.max(this.#n, act.n);
    const stamp = stampOf(act);
    for (const change of act.do) {
      const table = this.#tables.get(change.in);
      if (table) {
        table.fold(stamp, change);
        this.#touch(change.in, change.id, act);
      }
      const tail = this.#images.get(change.in)?.since;
      if (!table && tail && tail.at(-1) !== act) tail.push(act);
    }
    this.#seen.add(...splitId(act.act));
    this.#missing.delete(act.act);
    if (act.after && !this.#seen.has(act.after)) this.#missing.add(act.after);
    if (act.device === this.device) this.#mine = act.act;
    if (act.key) {
      const had = this.keys.get(act.key);
      this.keys.set(act.key, had && had.act !== act.act ? { act: "", sum: "", out: null } : { act: act.act, sum: act.sum ?? "", out: act.out, source: source(act) });
    }
  }

  commit(what: { by: By; via: string; op: string; do: readonly Change[]; key?: string; sum?: string; out?: unknown; cause?: ActId; hops?: number; undoes?: ActId; words?: string }, signal?: AbortSignal): { act: Act; saved: Promise<void> } {
    const said = this.#host.clock.now(), now = Number.isFinite(said) ? Math.min(Math.max(Math.trunc(said), 0), 8.64e15) : 0;
    const local = what.do.filter(change => this.#tables.get(change.in)?.of.place === "device");
    if (local.length && what.do.some(c => c.in !== local[0]!.in)) throw new Refusal("invalid", "a device change must stay in one device collection");
    const records = what.do.map(change => `${change.in}/${change.id}`);
    if (records.some(id => this.#reserved.has(id))) throw new Refusal("stale", "an earlier change is being saved");
    const n = Math.min(LAST_N, this.#n + 1);
    const first = local.length ? this.#host.random(16) + ".1" : what.key ? digest(JSON.stringify([what.key, what.sum, what.do, what.out])) + ".1" : this.log.nextId();
    const line = JSON.stringify({ v: 1, act: first, n, at: new Date(now).toISOString(), device: this.device, ...(what.key ? { writer: this.log.writer } : {}), ...what, ...(first.endsWith(".1") && this.#mine ? { after: this.#mine } : {}) });
    const act = readLine(line);
    if (typeof act === "string" || !("act" in act)) throw new Refusal("failed", "this act could not be read again");
    const write = local.length ? this.#draft(act, this.#tables.get(local[0]!.in)!, signal) : this.log.append(act, line, signal);
    for (const id of records) this.#reserved.add(id);
    this.#n = n;
    const saved = write.finally(() => { for (const id of records) this.#reserved.delete(id); }).then(() => {
      if (local.length) return;
      if (!this.#seen.has(act.act)) { this.#take(act); this.#tell(act, false); }
      this.keep();
    });
    return { act, saved };
  }

  #draft(act: Act, table: Table, signal?: AbortSignal): Promise<void> {
    return this.#work.do([IMAGES], "now", async () => {
      const of = table.of, next = Table.from(of, this.table(of).toText());
      for (const change of act.do) next.fold(stampOf(act), change);
      for (const [id] of next.rows) if (next.fate(id) === "deleted") next.rows.delete(id);
      if (of.most && next.rows.size > of.most) for (const row of [...next.all()].slice(0, -of.most)) next.rows.delete(row.id);
      await writeWhole(this.#host.local, "kernel/device." + of.name, next.toText());
      this.#tables.set(of.name, next);
      this.#attach(of.name, next);
    }, signal);
  }

  nameOf(key: string, sees?: (of: Collection<any>, id: string) => boolean): string {
    for (const table of this.#tables.values()) {
      const of = table.of, field = of.shownAs, prefix = Object.values(of.key ?? {})[0]?.prefix;
      if (typeof field !== "string" || !prefix || !key.startsWith(prefix + ":") || (sees && !sees(of, key))) continue;
      const label = table.get(key)?.[field];
      if (typeof label === "string" && label) return label;
    }
    return key;
  }

  table(of: Collection<any>): Table {
    const table = this.#tables.get(of.name);
    if (!table) throw new Refusal("failed", `the records "${of.name}" are not open here; name them in "reads"`);
    return table;
  }

  has(of: Collection<any>): boolean { return this.#tables.has(of.name); }
  knows(id: ActId): boolean { return this.#seen.has(id) && !this.#denied.has(id); }
  get known(): string { return this.#seen.toString(); }

  load(of: Collection<any>): Promise<void> {
    if (this.#tables.has(of.name)) return Promise.resolve();
    return this.#work.do([IMAGES], "now", async () => {
      if (this.#tables.has(of.name)) return;
      if (of.place === "device") {
        const path = "kernel/device." + of.name, disk = this.#host.local;
        const table = (await disk.list("kernel")).includes(path) ? Table.from(of, await disk.read(path)) : new Table(of);
        this.#tables.set(of.name, table);
        this.#attach(of.name, table);
        if (table.last) this.#n = Math.max(this.#n, table.last.n);
        return;
      }
      const image = this.#images.get(of.name), empty = new Table(of);
      let table: Table | undefined, acts: Act[] = [], since = image?.since ?? [];
      if (image?.print === empty.print) try {
        table = Table.from(of, await this.#host.local.read(image.file));
        if (image.delta) table.overlay(image.delta);
      } catch (error) { table = undefined; this.#work.report(image.file, error); }
      if (!table) {
        table = empty;
        this.#images.set(of.name, { print: "", file: "", since: since = [] });
        for await (const some of this.log.all()) acts.push(...some.filter(act => act.do.some(change => change.in === of.name)));
        acts = acts.filter(act => this.#accepted(act));
      }
      acts = [...new Map([...acts, ...since].map(act => [act.act, act])).values()].sort(byOrder);
      for (const act of acts) {
        const stamp = stampOf(act);
        for (const change of act.do) if (change.in === of.name) table.fold(stamp, change);
      }
      table.missing = id => [...this.#partial.get(of.name + "/" + id) ?? []].flatMap(key => {
        const [act] = this.#blocked.get(key)!;
        return act.do.flatMap(c => [...new Set(parents(c))].filter(parent => !this.#seen.has(parent)).map(parent => ({
          device: act.device, since: this.#since.get(parent)!,
        })));
      });
      this.#tables.set(of.name, table);
      this.#attach(of.name, table);
    });
  }

  unload(of: Collection<any>): Promise<void> {
    return this.#work.do([IMAGES], "now", async () => {
      const table = this.#tables.get(of.name);
      if (!table) return;
      if (of.place === "device") { this.#tables.delete(of.name); this.#attach(of.name, undefined); return; }
      const file = `kernel/${of.name}.${this.#host.random(8)}.json`, text = table.toText();
      this.#tables.delete(of.name);
      this.#attach(of.name, undefined);
      this.#images.set(of.name, { print: table.print, file, since: [] });
      await writeWhole(this.#host.local, file, text).catch(() => this.#images.delete(of.name));
    });
  }

  live<C extends Collection<any>>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[], act: Act | undefined, change: Difference<string>) => void, signal: AbortSignal): void {
    if (signal.aborted) return;
    const live = new Live(query, show);
    const lives = this.#lives.get(of.name) ?? new Set();
    this.#lives.set(of.name, lives.add(live));
    signal.addEventListener("abort", () => { lives.delete(live); if (!lives.size) this.#lives.delete(of.name); }, { once: true });
    const table = this.#tables.get(of.name);
    if (table) { live.attach(table); this.#show(of.name, live); }
  }

  get watched(): number { return [...this.#lives.values()].reduce((sum, lives) => sum + lives.size, 0); }

  #attach(name: string, table: Table | undefined): void {
    for (const live of this.#lives.get(name) ?? []) { live.attach(table); this.#show(name, live); }
  }
  refresh(): void { for (const name of this.#lives.keys()) this.#attach(name, this.#tables.get(name)); }
  #touch(name: string, id: string, act: Act): void {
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

  // The image only shortens the next start; without it the same acts are read from their files.
  keep(): void {
    const save = (): void => { this.#unsaved = 0; this.#work.forget("kernel:save"); void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]); };
    if (!this.#unsaved++) this.#work.after(SAVE_QUIET, "kernel:save", save);
  }

  async #save(): Promise<void> {
    await this.log.settle();
    await this.log.tidy();
    if (this.log.waiting) return;
    const { local } = this.#host, old = [...this.#images.values()].map(image => image.file), fresh = new Map<string, { image: Image; text: string }>();
    for (const [name, table] of this.#tables) {
      if (table.of.place === "device") continue;
      const image = this.#images.get(name);
      if (!image?.file || table.dirty.size > DELTA_ROWS) {
        fresh.set(name, { image: { print: table.print, file: `kernel/${name}.${this.#host.random(8)}.json`, since: [] }, text: table.toText() });
        table.dirty.clear();
      } else if (table.dirty.size || image.since.length) {
        this.#images.set(name, { ...image, delta: table.toText(table.dirty), since: [] });
      }
    }
    const images = [...this.#images].filter(([name]) => !fresh.has(name)).concat([...fresh].map(([name, { image }]) => [name, image]));
    const captured = [...this.log.captured];
    const head: Head = {
      v: 1, device: this.device, began: this.#began, origins: this.log.origins.toString(), seen: this.#seen.toString(), n: this.#n, ...(this.#mine ? { mine: this.#mine } : {}), missing: [...this.#missing],
      files: [...this.log.files].map(([name, file]) => [name, file.holds.toString(), file.length]), unread: [...this.log.unread], incoming: this.#incoming,
      denied: [...this.#denied], since: [...this.#since], keys: [...this.keys], blocked: [...this.#blocked.values()], images, more: this.#more(),
    };
    const text = JSON.stringify(head);
    for (const [name, { image }] of fresh) this.#images.set(name, image);
    try {
      for (const { image, text: rows } of fresh.values()) await writeWhole(local, image.file, rows);
      await writeWhole(local, HEAD, text);
    } catch (error) {
      for (const name of fresh.keys()) this.#images.delete(name);
      throw error;
    }
    await this.log.retire(captured);
    const used = new Set(images.map(([, image]) => image.file));
    for (const file of old) if (file && !used.has(file)) await local.remove(file).catch(() => undefined);
  }

  async saveNow(): Promise<void> { await this.#work.do([IMAGES], "now", () => this.#save()); }

  async history(of: Collection<any>, id: string): Promise<Act[]> {
    const found = new Map<ActId, Act>();
    for await (const acts of this.log.all()) for (const act of acts) if (this.#accepted(act) && act.do.some(change => change.in === of.name && change.id === id)) found.set(act.act, act);
    return [...found.values()].sort(byOrder);
  }

  state(): string {
    return digest([...this.#tables].sort(([a], [b]) => a < b ? -1 : 1).map(([name, table]) => JSON.stringify([name, [...table.all()].sort((a, b) => a.id < b.id ? -1 : 1).map(row => [row, table.rivals(row.id)])])).join());
  }

  async health(): Promise<Health> {
    const { unread, missing, unwritten } = await this.check();
    const aside: Health["aside"] = unread.flatMap(([path, reason]) => {
      const why = reason.startsWith("not-allowed:") ? "not-allowed" : reason.includes("newer") ? "newer" : reason.includes("unrecognised") ? "not-ours" : reason.includes("cut") ? "altered" : "malformed";
      const lines = /invalid lines: ([0-9, ]+)/.exec(reason)?.[1]?.split(",").map(Number) ?? [0];
      return lines.map(line => ({ path, ...(line && { line }), why, says: { en: reason, zh: "记录无法读取，已单独保留。" } }));
    });
    const absent = [...new Set(missing)].map(act => {
      const waiting = this.#waiting.get(act);
      const child = waiting && this.#blocked.get(waiting.values().next().value!)?.[0];
      const device = child?.device ?? null;
      return { act, device, waiting: waiting?.size ?? 0, since: this.#since.get(act) ?? when(this.#host.clock.now()) };
    });
    return { aside, missing: absent, unwritten, held: this.log.held() };
  }

  async check(): Promise<{ unread: [string, string][]; missing: string[]; unwritten: number; refused: number; newer: number }> {
    await this.look(undefined, true);
    const held = new Seen();
    for (const file of this.log.files.values()) for (const [writer, from, to] of file.holds.runs()) held.add(writer, from, to);
    const lost = [...this.#seen.runs()].filter(([writer, from, to]) => writer !== this.log.writer && !held.covers(writer, from, to)).map(([writer, from, to]) => `${writer}:${from}-${to}`);
    let refused = 0, newer = 0;
    for (const table of this.#tables.values()) { refused += table.refused; newer += table.newer; }
    return { unread: [...this.log.unread], missing: [...this.#seen.gaps(), ...this.#missing, ...this.#waiting.keys(), ...lost], unwritten: this.log.waiting, refused, newer };
  }
}
