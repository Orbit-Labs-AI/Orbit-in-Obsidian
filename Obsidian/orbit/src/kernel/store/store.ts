import { digest, LAST_N, parents, readLine, splitId, type Act, type ActId, type By, type Change } from "./act.ts";
import type { Collection, Rec, Stamp } from "../declare.ts";
import { writeWhole, type Host } from "./host.ts";
import { Log } from "./log.ts";
import { Refusal } from "./schema.ts";
import { Seen } from "./seen.ts";
import { Table } from "./table.ts";
import type { Work } from "../work.ts";

export interface Query<T> { readonly where?: (row: T) => boolean; readonly order?: (a: T, b: T) => number; readonly limit?: number }
export interface Receipt { readonly act: ActId; readonly sum: string; readonly out: unknown }
export type News = (act: Act, past: boolean) => void;
interface Image { readonly print: string; readonly file: string; readonly since: Act[] }
export interface Head {
  readonly v: 1; readonly device: string; readonly began: boolean; readonly seen: string; readonly n: number; readonly mine?: ActId; readonly missing: ActId[];
  readonly files: [name: string, holds: string, length: number][]; readonly unread: [string, string][]; readonly incoming: [Act, boolean][];
  readonly blocked: [Act, boolean][];
  readonly keys: [string, Receipt][]; readonly images: [string, Image][]; readonly more: unknown;
}

const HEAD = "kernel/head.json";
export const IMAGES = "kernel:images";
const SAVE_ACTS = 200;
const SAVE_QUIET = 300_000;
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
  readonly #show: (rows: readonly any[]) => void;
  readonly #ids = new Set<string>();
  #table: Table | undefined;
  constructor(query: Query<any>, show: (rows: readonly any[]) => void) { this.#query = query; this.#show = show; }

  attach(table: Table | undefined): void {
    this.#table = table;
    this.#ids.clear();
    for (const row of table?.all() ?? []) if (this.#query.where?.(row) ?? true) this.#ids.add(row.id);
  }
  touch(id: string): boolean {
    const before = this.#ids.has(id), row = this.#table?.get(id), now = row !== undefined && (this.#query.where?.(row) ?? true);
    if (now) this.#ids.add(id); else this.#ids.delete(id);
    return before || now;
  }
  show(): void {
    const rows = [...this.#ids].map(id => this.#table!.get(id)!);
    if (this.#query.order) rows.sort(this.#query.order);
    this.#show(this.#query.limit === undefined ? rows : rows.slice(0, this.#query.limit));
  }
}

export class Store {
  readonly #host: Host;
  readonly #work: Work;
  readonly #news: News;
  readonly device: string;
  readonly log: Log;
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
  readonly #blocked = new Map<ActId, [Act, boolean]>();
  readonly #waiting = new Map<ActId, Set<ActId>>();
  readonly #partial = new Map<string, Set<ActId>>();
  #scan = false;
  #audit = false;
  readonly #missing = new Set<ActId>();
  readonly #tables = new Map<string, Table>();
  readonly #images = new Map<string, Image>();
  readonly #changed = new Set<string>();
  readonly #lives = new Map<string, Set<Live>>();
  #more: () => unknown = () => undefined;

  constructor(host: Host, work: Work, device: string, stop: AbortSignal, news: News) {
    this.#host = host;
    this.#work = work;
    this.#news = news;
    this.device = device;
    this.log = new Log(host, device, stop);
  }

  async open(head: Head | undefined, more: () => unknown): Promise<void> {
    this.#more = more;
    if (!head) return this.saveNow();
    this.#began = head.began;
    this.#seen = Seen.from(head.seen);
    this.#n = head.n;
    this.#mine = head.mine;
    for (const id of head.missing) this.#missing.add(id);
    for (const [name, holds, length] of head.files) this.log.files.set(name, { holds: Seen.from(holds), length });
    for (const [name, reason] of head.unread ?? []) this.log.unread.set(name, reason);
    for (const one of head.incoming ?? []) this.#incoming.push(one);
    for (const [key, receipt] of head.keys) this.keys.set(key, receipt);
    for (const [name, image] of head.images) this.#images.set(name, image);
    for (const [act, past] of head.blocked ?? []) this.#receive(act, past);
  }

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
      for await (const acts of this.log.look(paths, verify)) {
        for (const act of acts) this.#receive(act, first && act.device !== this.device);
        await this.#work.breathe();
      }
      this.#began = this.ready = true;
      const news = this.#incoming.splice(0);
      for (const [act, past] of news) this.#tell(act, past);
      if (first) this.#unsaved = SAVE_ACTS;
      if (news.length || first) this.keep();
    });
  }

  #tell(act: Act, past: boolean): void {
    try { this.#news(act, past); } catch (error) { this.#work.report(act.op, error); }
  }

  #receive(act: Act, past: boolean): void {
    const queue: [Act, boolean][] = [[act, past]];
    for (const [current, old] of queue) {
      if (this.#seen.has(current.act) || this.#blocked.has(current.act)) continue;
      const need = current.do.flatMap(parents).filter(id => !this.#seen.has(id));
      if (need.length) {
        this.#blocked.set(current.act, [current, old]);
        for (const id of need) this.#waiting.set(id, (this.#waiting.get(id) ?? new Set()).add(current.act));
        for (const { in: name, id } of current.do) {
          const ref = name + "/" + id;
          this.#partial.set(ref, (this.#partial.get(ref) ?? new Set()).add(current.act));
        }
        continue;
      }
      this.#take(current);
      this.#incoming.push([current, old]);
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
    }
  }

  #take(act: Act): void {
    this.#n = Math.max(this.#n, act.n);
    const stamp = stampOf(act);
    for (const change of act.do) {
      const table = this.#tables.get(change.in);
      if (table) {
        table.fold(stamp, change, id => this.#seen.has(id));
        this.#touch(change.in, change.id);
      } else this.#images.get(change.in)?.since.push(act);
      this.#changed.add(change.in);
    }
    this.#seen.add(...splitId(act.act));
    this.#missing.delete(act.act);
    if (act.after && !this.#seen.has(act.after)) this.#missing.add(act.after);
    if (act.device === this.device) this.#mine = act.act;
    if (act.key) {
      const had = this.keys.get(act.key);
      this.keys.set(act.key, had && had.act !== act.act ? { act: "", sum: "", out: null } : { act: act.act, sum: act.sum ?? "", out: act.out });
    }
  }

  commit(what: { by: By; via: string; op: string; do: readonly Change[]; key?: string; sum?: string; out?: unknown; cause?: ActId; hops?: number }, signal?: AbortSignal): { act: Act; saved: Promise<void> } {
    const said = this.#host.clock.now(), now = Number.isFinite(said) ? Math.min(Math.max(Math.trunc(said), 0), 8.64e15) : 0;
    const records = what.do.map(change => `${change.in}/${change.id}`);
    if (records.some(id => this.#reserved.has(id))) throw new Refusal("stale", "an earlier change is being saved");
    const n = this.#n + 1;
    if (n > LAST_N) throw new Refusal("failed", "no later act is possible in this space");
    const first = what.key ? digest(JSON.stringify([what.key, what.sum, what.do, what.out])) + ".1" : this.log.nextId();
    const line = JSON.stringify({ v: 1, act: first, n, at: new Date(now).toISOString(), device: this.device, ...what, ...(first.endsWith(".1") && this.#mine ? { after: this.#mine } : {}) });
    const act = readLine(line);
    if (typeof act === "string" || !("act" in act)) throw new Refusal("failed", "this act could not be read again");
    const write = this.log.append(act, line, signal);
    for (const id of records) this.#reserved.add(id);
    this.#n = n;
    const saved = write.finally(() => { for (const id of records) this.#reserved.delete(id); }).then(() => {
      if (!this.#seen.has(act.act)) { this.#take(act); this.#tell(act, false); }
      this.keep();
    });
    return { act, saved };
  }

  table(of: Collection<any>): Table {
    const table = this.#tables.get(of.name);
    if (!table) throw new Refusal("failed", `the records "${of.name}" are not open here; name them in "reads"`);
    return table;
  }

  has(of: Collection<any>): boolean { return this.#tables.has(of.name); }
  knows(id: ActId): boolean { return this.#seen.has(id); }
  get known(): string { return this.#seen.toString(); }

  load(of: Collection<any>): Promise<void> {
    if (this.#tables.has(of.name)) return Promise.resolve();
    return this.#work.do([IMAGES], "now", async () => {
      if (this.#tables.has(of.name)) return;
      const image = this.#images.get(of.name), empty = new Table(of);
      const text = image?.print === empty.print ? await this.#host.local.read(image.file).catch(() => undefined) : undefined;
      let table = empty, acts: Act[] = [], since = image?.since ?? [];
      if (text !== undefined) table = Table.from(of, text);
      else {
        this.#images.set(of.name, { print: "", file: "", since: since = [] });
        for await (const some of this.log.all()) acts.push(...some.filter(act => act.do.some(change => change.in === of.name)));
        acts = acts.filter(act => this.#seen.has(act.act));
        this.#changed.add(of.name);
      }
      acts = [...new Map([...acts, ...since].map(act => [act.act, act])).values()].sort(byOrder);
      const left = new Set(acts.map(act => act.act));
      for (const act of acts) {
        left.delete(act.act);
        const stamp = stampOf(act);
        for (const change of act.do) if (change.in === of.name) table.fold(stamp, change, id => !left.has(id) && this.#seen.has(id));
      }
      table.incomplete = id => this.#partial.has(of.name + "/" + id);
      this.#tables.set(of.name, table);
      this.#attach(of.name, table);
    });
  }

  unload(of: Collection<any>): Promise<void> {
    return this.#work.do([IMAGES], "now", async () => {
      const table = this.#tables.get(of.name);
      if (!table) return;
      const file = `kernel/${of.name}.${this.#host.random(8)}.json`, text = table.toText();
      this.#tables.delete(of.name);
      this.#attach(of.name, undefined);
      this.#images.set(of.name, { print: table.print, file, since: [] });
      await writeWhole(this.#host.local, file, text).catch(() => this.#images.delete(of.name));
    });
  }

  live<C extends Collection<any>>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[]) => void, signal: AbortSignal): void {
    if (signal.aborted) return;
    const live = new Live(query, show);
    const lives = this.#lives.get(of.name) ?? new Set();
    this.#lives.set(of.name, lives.add(live));
    signal.addEventListener("abort", () => { lives.delete(live); if (!lives.size) this.#lives.delete(of.name); }, { once: true });
    const table = this.#tables.get(of.name);
    if (table) { live.attach(table); this.#work.frame(live, () => { if (!signal.aborted) live.show(); }); }
  }

  get watched(): number { return [...this.#lives.values()].reduce((sum, lives) => sum + lives.size, 0); }

  #attach(name: string, table: Table | undefined): void {
    for (const live of this.#lives.get(name) ?? []) { live.attach(table); this.#show(name, live); }
  }
  #touch(name: string, id: string): void {
    for (const live of this.#lives.get(name) ?? []) if (live.touch(id)) this.#show(name, live);
  }
  #show(name: string, live: Live): void { this.#work.frame(live, () => { if (this.#lives.get(name)?.has(live)) live.show(); }); }

  // The image only shortens the next start; without it the same acts are read from their files.
  keep(): void {
    const save = (): void => { this.#unsaved = 0; this.#work.forget("kernel:save"); void this.#work.once("kernel:save", "idle", () => this.#save(), [IMAGES]); };
    if (++this.#unsaved >= SAVE_ACTS) save(); else this.#work.after(SAVE_QUIET, "kernel:save", save);
  }

  async #save(): Promise<void> {
    await this.log.settle();
    await this.log.tidy();
    if (this.log.waiting) return;
    const { local } = this.#host, old = [...this.#images.values()].map(image => image.file), fresh = new Map<string, { image: Image; text: string }>();
    for (const [name, table] of this.#tables) if (this.#changed.has(name) || !this.#images.get(name)?.file) {
      fresh.set(name, { image: { print: table.print, file: `kernel/${name}.${this.#host.random(8)}.json`, since: [] }, text: table.toText() });
    }
    const images = [...this.#images].filter(([name]) => !fresh.has(name)).concat([...fresh].map(([name, { image }]) => [name, image]));
    const head: Head = {
      v: 1, device: this.device, began: this.#began, seen: this.#seen.toString(), n: this.#n, ...(this.#mine ? { mine: this.#mine } : {}), missing: [...this.#missing],
      files: [...this.log.files].map(([name, file]) => [name, file.holds.toString(), file.length]), unread: [...this.log.unread], incoming: this.#incoming,
      keys: [...this.keys], blocked: [...this.#blocked.values()], images, more: this.#more(),
    };
    const text = JSON.stringify(head), changed = [...this.#changed];
    this.#changed.clear();
    try {
      for (const { image, text: rows } of fresh.values()) await writeWhole(local, image.file, rows);
      await writeWhole(local, HEAD, text);
    } catch (error) {
      for (const name of changed) this.#changed.add(name);
      throw error;
    }
    for (const [name, { image }] of fresh) this.#images.set(name, image);
    const used = new Set(images.map(([, image]) => image.file));
    for (const file of old) if (file && !used.has(file)) await local.remove(file).catch(() => undefined);
  }

  async saveNow(): Promise<void> { await this.#work.do([IMAGES], "now", () => this.#save()); }

  async history(of: Collection<any>, id: string): Promise<Act[]> {
    const found = new Map<ActId, Act>();
    for await (const acts of this.log.all()) for (const act of acts) if (this.#seen.has(act.act) && act.do.some(change => change.in === of.name && change.id === id)) found.set(act.act, act);
    return [...found.values()].sort(byOrder);
  }

  state(): string {
    return digest([...this.#tables].sort(([a], [b]) => a < b ? -1 : 1).map(([name, table]) => JSON.stringify([name, [...table.all()].sort((a, b) => a.id < b.id ? -1 : 1).map(row => [row, table.rivals(row.id)])])).join());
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
