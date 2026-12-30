import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { net, notes, type Notes } from "./contracts/platform.ts";
import type { Clock, Disk, Host, Module, Screen, Setup } from "../../../src/kernel/index.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class World {
  readonly random: () => number;
  now = Date.UTC(2026, 11, 29);
  steps = 0;
  #standing = false;
  readonly #due: { at: number; order: number; run(): void }[] = [];
  standing(): void { this.#standing = true; }

  constructor(seed = 1) { this.random = seeded(seed); }

  pick<T>(from: readonly T[]): T { return from[Math.floor(this.random() * from.length)]!; }
  below(limit: number): number { return Math.floor(this.random() * limit); }
  later(ms: number, run: () => void): () => void {
    const item = { at: this.now + ms, order: this.random(), run };
    this.#due.push(item);
    return () => { const at = this.#due.indexOf(item); if (at >= 0) this.#due.splice(at, 1); };
  }
  pause(ms: number): Promise<void> { return new Promise(resolve => this.later(ms, resolve)); }

  // Between two steps some promises go on, but not necessarily all: a slow processor is a legal order too.
  // Only before the end a real turn of the event loop makes sure that nothing is left.
  async run(until?: number): Promise<void> {
    const limit = until ?? (this.#standing ? this.now + 3_600_000 : Infinity), last = this.steps + 60_000;
    for (let sure = false; ;) {
      if (this.steps > last) throw new Error("this goes on for ever: 60,000 steps and still something is due");
      if (sure) await new Promise(resolve => setImmediate(resolve)); else for (let i = 0; i < 24; i++) await null;
      let next = -1;
      for (const [i, item] of this.#due.entries()) {
        if (item.at <= limit && (next < 0 || item.at < this.#due[next]!.at || (item.at === this.#due[next]!.at && item.order < this.#due[next]!.order))) next = i;
      }
      if (next < 0 && sure) break;
      sure = next < 0 || (!sure && this.#due[next]!.at > this.now + 8);
      if (sure) continue;
      const [item] = this.#due.splice(next, 1);
      this.now = Math.max(this.now, item!.at);
      this.steps++;
      item!.run();
    }
    if (until !== undefined && until !== Infinity) this.now = Math.max(this.now, until);
  }
  get waiting(): number { return this.#due.length; }
  protected get soonest(): number {
    let soonest = Infinity;
    for (const item of this.#due) if (item.at < soonest) soonest = item.at;
    return soonest;
  }

  async finish<T>(work: PromiseLike<T>): Promise<T> {
    let result: { value: T } | { error: unknown } | undefined;
    work.then(value => { result = { value }; }, (error: unknown) => { result = { error }; });
    await this.run();
    const last = this.steps + 60_000;
    while (!result && this.#due.length) {
      if (this.steps > last) throw new Error("this goes on for ever: 60,000 steps and still something is due");
      await this.run(this.soonest);
    }
    if (!result) throw new Error("nothing is due any more, but the work has not ended");
    if ("error" in result) throw result.error;
    return result.value;
  }
}

/** Standing alarms always schedule another turn. Drain only nearby work unless the test advances to a particular moment. */
export class ActiveWorld extends World {
  override run(until = this.now + 1_000) { return super.run(until); }
}

export type Cut = "killed" | "power";
interface Node { text: string; safe: string | undefined }
export class Fuse { left = Infinity; dead = false; used = 0 }

export class MemoryDisk implements Disk {
  readonly #world: World;
  readonly #fuse: Fuse;
  readonly #names = new Map<string, Node>();
  #kept = new Map<string, Node>();
  #moves: ((names: Map<string, Node>) => void)[] = [];
  readonly #looks = new Set<() => void>();
  readonly count = { list: 0, read: 0, write: 0, flush: 0, rename: 0, remove: 0, characters: 0 };
  readonly #leaving = new Set<(signal: AbortSignal) => Promise<unknown>>();
  slow = 1;
  fails = 0;

  constructor(world: World, fuse = new Fuse()) { this.#world = world; this.#fuse = fuse; }

  #step<T>(kind: Exclude<keyof MemoryDisk["count"], "characters">, work: () => T, torn?: () => void): Promise<T> {
    this.count[kind]++;
    return new Promise((resolve, reject) => this.#world.later(this.#world.random() * this.slow, () => {
      if (this.#fuse.dead) return;
      if (torn) {
        this.#fuse.used++;
        if (this.#fuse.left-- <= 0) { this.#fuse.dead = true; torn(); return; }
        if (this.fails > 0) { this.fails--; reject(new Error("ENOSPC: no space left on the disk")); return; }
      }
      try { resolve(work()); } catch (error) { reject(error as Error); }
    }));
  }
  #move(change: (names: Map<string, Node>) => void): void { change(this.#names); this.#moves.push(change); }

  leaving(prepare: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal): void {
    if (signal.aborted) return;
    this.#leaving.add(prepare);
    signal.addEventListener("abort", () => this.#leaving.delete(prepare), { once: true });
  }
  async leave(signal = new AbortController().signal): Promise<void> { for (const prepare of [...this.#leaving]) await prepare(signal); }
  logs(): Promise<string[]> { return this.list("log", "private/log"); }
  list(...folders: string[]): Promise<string[]> { return this.#step("list", () => folders.flatMap(folder => this.names(folder)).map(name => ({ name, order: this.#world.random() })).sort((a, b) => a.order - b.order).map(({ name }) => name)); }
  read(path: string): Promise<string | undefined> {
    return this.#step("read", () => {
      const node = this.#names.get(path);
      if (!node) return undefined;
      this.count.characters += node.text.length;
      return node.text;
    });
  }
  writeMany(put: ReadonlyMap<string, string>, remove: readonly string[]): Promise<void> {
    return this.#step("write", () => {
      for (const path of remove) this.drop(path);
      for (const [path, text] of put) this.put(path, text);
    }, () => undefined);
  }
  write(path: string, text: string): Promise<void> {
    const put = (some: string): void => { const node: Node = { text: some, safe: undefined }; this.#move(names => names.set(path, node)); };
    return this.#step("write", () => put(text), () => put(text.slice(0, this.#world.below(text.length + 1))));
  }
  flush(path: string): Promise<void> {
    return this.#step("flush", () => {
      const node = this.#names.get(path);
      if (node) node.safe = node.text;
      else { for (const move of this.#moves) move(this.#kept); this.#moves = []; }
    }, () => undefined);
  }
  rename(from: string, to: string): Promise<void> {
    const move = (): void => {
      const node = this.#names.get(from);
      if (!node) throw new Error(`ENOENT: ${from}`);
      this.#move(names => { names.delete(from); names.set(to, node); });
      this.tell();
    };
    return this.#step("rename", move, () => { if (this.#world.random() < 0.5) move(); });
  }
  remove(path: string): Promise<void> {
    const drop = (): void => { this.#move(names => names.delete(path)); this.tell(); };
    return this.#step("remove", drop, () => { if (this.#world.random() < 0.5) drop(); });
  }
  watch(look: () => void, signal: AbortSignal): void {
    this.#looks.add(look);
    signal.addEventListener("abort", () => this.#looks.delete(look), { once: true });
  }
  get watchers(): number { return this.#looks.size; }

  tell(): void { for (const look of this.#looks) this.#world.later(0, look); }
  names(folder = ""): string[] { return [...this.#names.keys()].filter(name => name.startsWith(folder)).sort(); }
  peek(path: string): string | undefined { return this.#names.get(path)?.text; }
  put(path: string, text: string): void { const node = { text, safe: text }; this.#names.set(path, node); this.#kept.set(path, node); this.tell(); }
  drop(path: string): void { this.#names.delete(path); this.#kept.delete(path); this.tell(); }

  after(cut: Cut, fuse: Fuse): MemoryDisk {
    const disk = new MemoryDisk(this.#world, fuse);
    if (cut === "killed") { for (const [name, node] of this.#names) disk.put(name, node.text); return disk; }
    const names = new Map(this.#kept);
    for (const move of this.#moves.slice(0, this.#world.below(this.#moves.length + 1))) move(names);
    for (const [name, node] of names) {
      const { text } = node;
      disk.put(name, node.safe ?? this.#world.pick([text, text.slice(0, this.#world.below(text.length + 1)), "", "\0".repeat(text.length)]));
    }
    return disk;
  }
}

const require = createRequire(import.meta.url);

/** The given modules and those of the package that they need, so that a test names only what it is about. What it brings itself stays. */
export function withNeeds(given: readonly Module[]): readonly Module[] {
  const all = [...given], known = new Set(given.map(({ of }) => of.id));
  for (const { of } of all) for (const { id } of of.needs ?? []) {
    if (known.has(id)) continue;
    const { modules } = require("../../../src/modules/index.ts") as typeof import("../../../src/modules/index.ts");
    const needed = modules.find(module => module.of.id === id);
    if (!needed) continue;
    known.add(id);
    all.push(needed);
  }
  return all;
}

export class Device {
  readonly world: World;
  readonly person: string;
  #given: readonly Module[];
  get modules(): readonly Module[] { return withNeeds(this.#given); }
  set modules(modules: readonly Module[]) { this.#given = modules; }
  disk: MemoryDisk;
  local: MemoryDisk;
  fuse = new Fuse();
  orbit!: Orbit;
  skew = 0;
  web: (url: string, signal: AbortSignal) => Promise<string> = async () => { throw new Error("there is no network here"); };
  readonly #wakes = new Set<() => void>();
  readonly #more: Partial<Host>;

  constructor(world: World, modules: readonly Module[], person = "me", more: Partial<Host> = {}) {
    this.world = world;
    if (modules.some(module => module.of.id === "calendar" && module.of.alarms)) world.standing();
    this.person = person;
    this.#given = modules;
    this.disk = new MemoryDisk(world, this.fuse);
    this.local = new MemoryDisk(world, this.fuse);
    this.#more = more;
  }

  get clock(): Clock {
    const { world, fuse } = this;
    return {
      now: () => world.now + this.skew,
      wait: (ms, signal) => new Promise(resolve => {
        const cancel = world.later(ms, () => { if (!fuse.dead) resolve(); });
        signal.addEventListener("abort", () => { cancel(); resolve(); }, { once: true });
      }),
      woke: (run, signal) => { this.#wakes.add(run); signal.addEventListener("abort", () => this.#wakes.delete(run), { once: true }); },
      frame: () => world.pause(1),
      idle: () => world.pause(2),
    };
  }
  wake(): void { for (const run of [...this.#wakes]) run(); }

  host(): Host {
    return {
      disk: this.disk, local: this.local, clock: this.clock,
      random: length => Array.from({ length }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[this.world.below(36)]).join(""),
      hash: async text => createHash("sha256").update(text).digest("hex"),
      ...this.#more,
    };
  }

  readonly reviews: string[] = [];
  replaceEdited = false;
  get notes(): Notes {
    const { disk } = this;
    return {
      read: async path => { await this.world.pause(0); return disk.peek(path); },
      review: async path => { this.reviews.push(path); return this.replaceEdited; },
      replace: async (path, seen, text) => { await this.world.pause(0); if (disk.peek(path) !== seen) return false; await disk.write(path, text); await disk.flush(path); disk.tell(); return true; },
      watch: (path, look, signal) => { let seen = disk.peek(path); disk.watch(() => { const now = disk.peek(path); if (now !== seen) { seen = now; look(); } }, signal); },
    };
  }

  setup(): Setup { return { workspace: { kind: "solo", name: "" }, person: this.person, services: [offer(notes, this.notes), offer(net, { text: (url, signal) => this.web(url, signal) })] }; }

  async open(): Promise<Orbit> {
    this.orbit = await this.world.finish(Orbit.open(this.host(), this.modules, this.setup()));
    await this.world.finish(this.orbit.caughtUp());
    return this.orbit;
  }
  cut(how: Cut): void {
    this.fuse.dead = true;
    this.fuse = new Fuse();
    this.disk = this.disk.after(how, this.fuse);
    this.local = this.local.after(how, this.fuse);
  }
  async close(): Promise<void> { await this.world.finish(this.orbit.close()); }
}
