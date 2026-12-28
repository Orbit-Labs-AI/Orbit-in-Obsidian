import type { Act, By } from "./store/act.ts";
import { Follows, type KeptFollows } from "./follow.ts";
import { views, type Collection, type Contract, type Follow, type Gift, type Happened, type Module, type Operation, type Point, type Rec, type Service, type Signal, type Stamp } from "./declare.ts";
import { Gate, HOPS, type Call, type Caller, type Doing, type Guard, type May, type Options, type Rule } from "./gate.ts";
import { writeWhole, type Host } from "./store/host.ts";
import { doings, own, settings } from "./own.ts";
import { Part, type Alive, type Around, type Ends } from "./part.ts";
import { Refusal } from "./store/schema.ts";
import { memory, Store, type Head, type Query } from "./store/store.ts";
import { Work, type Lane } from "./work.ts";

export interface Speaker {
  readonly signal: AbortSignal;
  readonly by: By;
  readonly via: string;
  may<I>(operation: Operation<I, any, any>, input?: I): May;
  call<I, O, P>(operation: Operation<I, O, P>, input: I, options?: Options): Call<O, P>;
}
export interface Stay extends Speaker {
  readonly signal: AbortSignal;
  live<C extends Collection<any>>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[]) => void): void;
  items<T>(point: Point<T>, show: (items: readonly T[]) => void): void;
  on<T>(signal: Signal<T>, hear: (value: T) => void): void;
}
export interface Context extends Pick<Stay, "signal" | "live" | "items"> {
  readonly device: string;
  now(): number;
  use<T>(service: Service<T>): T;
  newest(of: Collection<any>): Stamp | undefined;
  after(ms: number, key: string, run: () => void): void;
  emit<T>(signal: Signal<T>, value: T, from?: Speaker): void;
  hear<T>(signal: Signal<T>, heard: (value: T, caller: Speaker) => void | Promise<void>): void;
  give<T>(point: Point<T>, item: T): void;
  setting(name: string): any;
  isOn(module: string): boolean;
  texts(of: Collection<any>, ids: readonly string[], field: string): Promise<ReadonlyMap<string, string>>;
  run<T>(keys: readonly string[], lane: Lane, work: () => Promise<T>): Promise<T>;
  at(moment: number, key: string, run: () => void): void;
  defer(undo: () => void | Promise<void>): void;
}
export type FollowDoing = (happened: Happened<any>, speaker: Speaker) => void | Promise<void>;
export interface Handlers {
  readonly operations?: Readonly<Record<string, Doing>>;
  readonly follows?: Readonly<Record<string, FollowDoing>>;
  readonly views?: Readonly<Record<string, (screen: any, stay: Stay) => void | Promise<void>>>;
  readonly may?: Rule;
  readonly guard?: Guard;
}
type Doings<C extends Contract> = { readonly [K in keyof NonNullable<C["operations"]>]: NonNullable<C["operations"]>[K] extends Operation<infer I, infer O, infer P> ? Doing<I, O, P> : never };
type Heard<F> = F extends Follow<infer C> ? C : never;
type Hearings<C extends Contract> = { readonly [K in keyof NonNullable<C["follows"]>]: (happened: Happened<Heard<NonNullable<C["follows"]>[K]>>, speaker: Speaker) => void | Promise<void> };
export type HandlersOf<C extends Contract> = Pick<Handlers, "views" | "may" | "guard">
  & (C["operations"] extends object ? { readonly operations: Doings<C> } : unknown)
  & (C["follows"] extends object ? { readonly follows: Hearings<C> } : unknown);
export const implement = <C extends Contract>(_: C, code: (context: Context) => HandlersOf<C> | Promise<HandlersOf<C>>): ((context: Context) => Promise<Handlers>) =>
  async context => await code(context) as Handlers;

interface Kept { readonly follows: KeptFollows; readonly sound: string[] }

export interface Setup { readonly person?: string; readonly services?: readonly (readonly [Service, unknown])[] }
export const offer = <T>(service: Service<T>, it: T): readonly [Service, unknown] => [service, it];

const PATIENCE = 3000;
const slot = <K, V>(all: { get(k: K): V | undefined; set(k: K, v: V): unknown }, key: K, make: () => V): V => {
  let found = all.get(key);
  if (found === undefined) all.set(key, found = make());
  return found;
};

export class Orbit {
  static readonly #homes = new WeakMap<Host["local"], Promise<Orbit>>();
  #owners = 0;
  readonly host: Host;
  readonly work: Work;
  readonly store: Store;
  readonly me: Speaker;
  readonly person: string;
  readonly problems: { where: string; error: unknown }[] = [];
  readonly #gate: Gate;
  readonly #stop = new AbortController();
  readonly #parts = new Map<string, Part>();
  readonly #follows: Follows;
  readonly #hears = new Map<Signal, Set<(value: any, from: Caller) => void>>();
  readonly #callers = new WeakMap<Speaker, Caller>();
  readonly #gifts = new Map<Point, Map<object, unknown>>();
  readonly #watching = new Map<Point, Set<() => void>>();
  readonly #holds = new Map<string, number>();
  readonly #services: ReadonlyMap<Service, unknown>;
  readonly #sound = new Set<string>();
  readonly #ended = new Map<string, number>();

  private constructor(host: Host, device: string, modules: readonly Module[], { person = "me", services = [] }: Setup) {
    this.host = host;
    this.person = person;
    this.#services = new Map(services);
    this.work = new Work(host.clock, (where, error) => this.report(where, error));
    this.store = new Store(host, this.work, device, this.#stop.signal, (act, past) => this.#follows.news(act, past));
    this.#follows = new Follows(this.store, this.work, (by, via, cause, signal, key) => this.#speaker({ by, via, cause, signal, hops: cause.hops ?? 0 }, key), (where, error) => this.report(where, error));
    const find = (name: string): Collection<any> | undefined => [...this.#parts.values()].flatMap(part => part.of.collections ?? []).find(of => of.name === name);
    this.#gate = new Gate(this.store, host, (where, error) => this.report(where, error), name => {
      const of = find(name);
      if (!of) throw new Refusal("unknown", `no collection "${name}"`);
      return of;
    });
    this.store.admit(act => this.#gate.admit(act));
    this.me = this.as({ person }, "window");
    const check = (module: string, name: string, value: unknown): unknown => {
      const setting = this.#parts.get(module)?.of.settings?.[name];
      if (!setting) throw new Refusal("invalid", `"${module}" has no setting "${name}"`);
      return value === null ? null : setting.type.check(value, name);
    };
    const kernel: Module = { of: own, load: async () => ({ default: () => ({ operations: Object.fromEntries(Object.entries(own.operations).map(([key, one]) => [key, doings(this.store, find, check).get(one.id)!])) }) }) };
    const around: Around = {
      part: id => this.part(id), begin: id => this.#begin(id), began: id => this.#began(id), report: (where, error) => this.report(where, error),
      open: (of, end) => { this.#hold(of, end); return this.store.load(of); },
      give: (part, alive) => this.#context(part, alive), work: this.work, now: () => host.clock.now(),
    };
    for (const module of [kernel, ...modules]) {
      if (this.#parts.has(module.of.id)) throw new Error(`two parts are called ${module.of.id}`);
      const part = new Part(around, module);
      this.#parts.set(module.of.id, part);
      this.#gate.add(part, Object.values(module.of.operations ?? {}), module.of.guards ?? false);
      this.#follows.add(part);
    }
    const seen = new Set<Part>(), checking = new Set<Part>();
    const visit = (part: Part): void => {
      if (seen.has(part)) return;
      if (checking.has(part)) throw new Refusal("loop", `cyclic dependency on ${part.id}`);
      checking.add(part);
      for (const need of part.of.needs ?? []) {
        const parent = this.part(need.id);
        parent.dependants.push(part);
        visit(parent);
      }
      checking.delete(part);
      seen.add(part);
    };
    for (const part of this.#parts.values()) visit(part);
  }

  static async open(host: Host, modules: readonly Module[], setup: Setup = {}): Promise<Orbit> {
    const opening = slot(Orbit.#homes, host.local, async () => {
      const head = await memory(host), orbit = new Orbit(host, head?.device ?? host.random(10), modules, setup);
      try { await orbit.#open(head); return orbit; } catch (error) { orbit.#stop.abort(); orbit.work.end(); throw error; }
    });
    const orbit = await opening.catch(error => { Orbit.#homes.delete(host.local); throw error; });
    if (orbit.person !== (setup.person ?? "me")) throw new Refusal("forbidden", "another person owns this local image");
    orbit.#owners++;
    return orbit;
  }

  async #open(head: Head | undefined): Promise<void> {
    const had = head?.more as Kept | undefined;
    this.#follows.restore(had?.follows);
    for (const id of had?.sound ?? []) this.#sound.add(id);
    await this.store.open(head, (): Kept => ({ follows: this.#follows.keep(), sound: [...this.#sound] }));
    for (const file of await this.host.local.list("kernel")) {
      const id = /^kernel\/starting\.(.+)$/.exec(file)?.[1], part = id === undefined ? undefined : this.#parts.get(id);
      if (id === undefined) continue;
      const times = Number(await this.host.local.read(file)) || 1;
      this.#ended.set(id, times);
      if (!part || times < 2) continue;
      part.failure = new Refusal("failed", `Orbit ended ${times} times while "${id}" was starting; it stays off until you start it again`, { module: id });
      await this.host.local.remove(file);
    }
    await this.store.load(settings);
    this.#apply();
    await Promise.allSettled([...this.#parts.values()].filter(part => part.on && part.of.guards).map(part => part.start()));
    this.store.live(settings, {}, () => this.#apply(), this.#stop.signal);
    this.host.disk.watch(path => void this.store.look(path), this.#stop.signal);
  }

  async caughtUp(): Promise<void> {
    await this.store.log.clean();
    await this.store.look();
    this.#follows.begin();
  }

  as(by: By, via: string, cause?: Act): Speaker {
    return this.#speaker({ by, via, signal: this.#stop.signal, ...(cause ? { cause, hops: cause.hops ?? 0 } : {}) });
  }

  #speaker(caller: Caller, effect?: string): Speaker {
    let step = 0;
    const { by, via, signal } = caller;
    const speaker: Speaker = { by, via, signal, may: (operation, input) => this.#gate.may(caller, operation, input), call: (operation, input, options) =>
      this.#gate.call(operation, input, caller, effect ? { ...options, key: JSON.stringify([effect, options?.key ?? step++]) } : options) };
    this.#callers.set(speaker, caller);
    return speaker;
  }
  named(name: string): Operation { return this.#gate.named(name); }
  operations(): Operation[] { return this.#gate.operations(); }
  parts(): { id: string; state: string; failure?: string }[] { return [...this.#parts.values()].map(part => ({ id: part.id, state: part.state, ...(part.failure ? { failure: part.failure.message } : {}) })); }
  retry(id: string): void { this.part(id).failure = undefined; this.#ended.delete(id); }

  part(id: string): Part {
    const part = this.#parts.get(id);
    if (!part) throw new Refusal("unknown", `there is no part "${id}"`);
    return part;
  }

  report(where: string, error: unknown): void {
    this.problems.push({ where, error });
    if (this.problems.length > 100) this.problems.shift();
  }

  async #begin(id: string): Promise<void> { if (!this.#sound.has(id)) await writeWhole(this.host.local, `kernel/starting.${id}`, String((this.#ended.get(id) ?? 0) + 1)); }
  async #began(id: string): Promise<void> {
    if (this.#sound.has(id)) return;
    this.#sound.add(id);
    await this.host.local.remove(`kernel/starting.${id}`).catch(() => undefined);
  }

  #value(module: string, name: string): unknown {
    const read = (id: string): unknown => (this.store.table(settings).get(id)?.["values"] as Record<string, unknown> | undefined)?.[name];
    return read(`${module}@${this.person}`) ?? read(module);
  }

  #apply(): void {
    const wanted = (part: Part): boolean => part.of.fixed === true || (this.#value("orbit", `on.${part.id}`) !== false && (part.of.needs ?? []).every(need => wanted(this.part(need.id))));
    for (const part of this.#parts.values()) {
      const on = wanted(part);
      if (on === part.on) continue;
      part.on = on;
      if (on) {
        for (const gift of part.of.gives ?? []) this.#place(gift.to, gift, { id: gift.id, ...gift.item });
        this.#follows.catchUp(part);
      } else {
        for (const gift of part.of.gives ?? []) this.#take(gift.to, gift);
        this.#follows.forget(part);
        part.failure = undefined;
        void part.stop();
      }
    }
  }

  #hold(of: Collection<any>, end: Pick<Ends, "defer">): void {
    this.#holds.set(of.name, (this.#holds.get(of.name) ?? 0) + 1);
    end.defer(() => {
      const left = this.#holds.get(of.name)! - 1;
      if (left) return void this.#holds.set(of.name, left);
      this.#holds.delete(of.name);
      if (!this.#stop.signal.aborted) void this.store.unload(of);
    });
  }

  rightsChanged(): void { this.store.refresh(); }

  stay(speaker: Speaker, signal: AbortSignal): Stay {
    const until = (end: () => void): void => { if (signal.aborted) end(); else signal.addEventListener("abort", end, { once: true }); };
    const bound = this.#speaker({ ...this.#callers.get(speaker)!, signal: AbortSignal.any([speaker.signal, signal]) });
    return {
      ...bound, signal,
      live: (of, query, show) => {
        this.#hold(of, { defer: until });
        const key = Object.keys(of.key ?? {})[0] ?? "id";
        this.store.live(of, { ...query, where: row => this.#gate.sees(speaker.by, of, (row as Record<string, any>)[key]) && (query.where?.(row) ?? true) }, show, signal);
        void this.store.load(of).catch(error => this.report(of.name, error));
      },
      items: (point, show) => {
        const tell = (): void => this.work.frame(tell, () => { if (!signal.aborted) return show([...this.#gifts.get(point)?.values() ?? []] as any[]); });
        const all = slot(this.#watching, point, () => new Set());
        all.add(tell);
        until(() => { all.delete(tell); if (!all.size) this.#watching.delete(point); });
        tell();
      },
      on: (heard, hear) => {
        const all = slot(this.#hears, heard, () => new Set());
        all.add(hear);
        until(() => { all.delete(hear); if (!all.size) this.#hears.delete(heard); });
      },
    };
  }

  #context(part: Part, alive: Pick<Alive, "signal" | "end" | "jobs">): Context {
    const { signal, end, jobs } = alive, prefix = `${part.id}:`;
    const living = (): void => { if (signal.aborted) throw new Refusal("off", `"${part.id}" is no longer running`, { module: part.id }); };
    const caller: Caller = { by: { person: this.person }, via: `module:${part.id}`, signal };
    const { live, items } = this.stay(this.#speaker(caller), signal);
    return {
      device: this.store.device,
      now: () => this.host.clock.now(),
      use: <T>(service: Service<T>): T => {
        if (!this.#services.has(service)) throw new Refusal("off", `"${service.name}" is not available on this device`);
        return this.#services.get(service) as T;
      },
      newest: of => this.store.table(of).last,
      after: (ms, key, run) => { living(); this.work.after(ms, prefix + key, run); end.defer(() => this.work.forget(prefix + key)); },
      live, items, signal,
      emit: (heard, value, from) => {
        living();
        const cause = from ? this.#callers.get(from) : caller;
        if (!cause || cause.signal.aborted) throw new Refusal("off", "the callback is over");
        if ((cause.hops ?? 0) >= HOPS) throw new Refusal("loop", `${HOPS} automatic steps followed each other`);
        for (const hear of this.#hears.get(heard) ?? []) void this.work.watch(heard.name, () => hear(value, cause));
      },
      hear: (heard, hear) => {
        living();
        const all = slot(this.#hears, heard, () => new Set());
        const tell = (value: any, from: Caller) => this.work.limit(60_000, signal, turn =>
          hear(value, this.#speaker({ ...from, via: caller.via, signal: turn, hops: (from.hops ?? 0) + 1 })));
        all.add(tell);
        end.defer(() => { all.delete(tell); if (!all.size) this.#hears.delete(heard); });
      },
      give: (point, item) => { living(); const token = {}; this.#place(point, token, item); end.defer(() => this.#take(point, token)); },
      setting: name => this.#value(part.id, name) ?? part.of.settings?.[name]?.normal,
      isOn: id => this.#parts.get(id)?.on ?? false,
      texts: async (of, ids, field) => {
        const heads = ids.flatMap(id => this.store.table(of).heads(id, field).slice(0, 1).map(head => [id, head.stamp.act] as const));
        const acts = await this.store.log.findAll(new Set(heads.map(([, act]) => act)));
        return new Map(heads.flatMap(([id, act]) => {
          const text = acts.get(act)?.do.find(change => change.in === of.name && change.id === id)?.set[field];
          return typeof text === "string" ? [[id, text] as const] : [];
        }));
      },
      run: (keys, lane, work) => {
        living();
        const job = this.work.do(keys, lane, work, signal);
        jobs.add(job);
        const done = (): void => { jobs.delete(job); };
        job.then(done, done);
        return job;
      },
      at: (moment, key, run) => { living(); this.work.at(moment, prefix + key, run); end.defer(() => this.work.forget(prefix + key)); },
      defer: undo => { living(); end.defer(undo); },
    };
  }

  #place(point: Point, token: object, item: unknown): void { slot(this.#gifts, point, () => new Map()).set(token, item); this.#tell(point); }
  #take(point: Point, token: object): void {
    const all = this.#gifts.get(point);
    all?.delete(token);
    if (all?.size === 0) this.#gifts.delete(point);
    this.#tell(point);
  }
  #tell(point: Point): void { for (const tell of this.#watching.get(point) ?? []) tell(); }

  async show(id: string, screen: unknown, signal: AbortSignal): Promise<void> {
    const part = [...this.#parts.values()].find(one => one.of.gives?.some((gift: Gift) => gift.to === views && gift.id === id));
    if (!part) throw new Refusal("unknown", `there is no view "${id}"`);
    const alive = await part.start(), view = alive.handlers.views?.[id];
    if (!view) throw new Refusal("failed", `the view "${id}" is declared, but nothing draws it`);
    await view(screen, this.stay(this.me, AbortSignal.any([signal, alive.signal])));
  }

  count(): Record<string, number> {
    const { jobs, timers, frames } = this.work.open, sum = (all: Iterable<{ size: number }>): number => [...all].reduce((total, one) => total + one.size, 0);
    return { jobs, timers, frames, lives: this.store.watched, hears: sum(this.#hears.values()), gifts: sum(this.#gifts.values()), watching: sum(this.#watching.values()), tables: this.#holds.size, todo: this.#follows.open };
  }

  async still(): Promise<void> { do { await this.work.rest(); await this.store.log.settle(); await this.host.clock.frame(); } while (this.work.open.jobs > 0 || this.work.open.frames > 0); }

  async close(): Promise<{ unwritten: number }> {
    if (--this.#owners > 0) return { unwritten: this.store.log.waiting };
    for (const part of this.#parts.values()) part.on = false;
    try {
      await this.work.limit(PATIENCE, undefined, async signal => {
        await Promise.all([...this.#parts.values()].map(part => part.stop()));
        await this.store.log.settle();
        if (!signal.aborted && !this.store.log.waiting) await this.store.saveNow();
      });
    } catch (error) { this.report("orbit", error); }
    finally { this.#stop.abort(); this.work.end(); Orbit.#homes.delete(this.host.local); }
    return { unwritten: this.store.log.waiting };
  }
}
