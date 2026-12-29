import type { Collection, Contract, Module, Operation } from "./declare.ts";
import type { Doing, Guard, Home, Living, Rule } from "./gate.ts";
import type { Context, Handlers, Speaker } from "./orbit.ts";
import { Refusal, type Words } from "./store/schema.ts";
import type { Work } from "./work.ts";

const START = 10_000;

export class Ends {
  readonly #ends: (() => void | Promise<void>)[] = [];
  defer(end: () => void | Promise<void>): void { this.#ends.push(end); }
  async run(around: Around, id: string): Promise<void> {
    const until = around.now() + around.cleanup;
    for (const end of this.#ends.splice(0).reverse()) try {
      await around.work.limit(Math.max(0, until - around.now()), undefined, end);
    } catch (error) { around.report(id, error); }
  }
}

export interface Alive extends Living { readonly handlers: Handlers; readonly end: Ends; readonly stop: AbortController }

export interface Around {
  part(id: string): Part;
  missing(id: string, operation: Operation): Words | undefined;
  changed(): void;
  begin(id: string): Promise<void>;
  began(id: string): Promise<void>;
  open(of: Collection<any>, end: Pick<Ends, "defer">): Promise<void>;
  give(part: Part, alive: Alive, signal: AbortSignal): [Context, Speaker];
  readonly work: Work;
  readonly cleanup: number;
  now(): number;
  report(where: string, error: unknown): void;
}

export class Part implements Home {
  readonly #around: Around;
  readonly of: Contract;
  readonly #load: Module["load"];
  readonly #owned: ReadonlyMap<string, Collection<any>>;
  on = false;
  living: Alive | undefined;
  failure: Refusal | undefined;
  readonly dependants: Part[] = [];
  #starting: Promise<Alive> | undefined;
  #pending: AbortController | undefined;
  #stopping: Promise<void> | undefined;

  constructor(around: Around, module: Module) {
    this.#around = around;
    this.of = module.of;
    this.#load = () => module.load();
    this.#owned = new Map(module.of.collections?.map(one => [one.id, one]));
  }

  get id(): string { return this.of.id; }
  get state(): "off" | "idle" | "starting" | "running" | "failed" { return this.living ? "running" : this.#starting ? "starting" : !this.on ? "off" : this.failure ? "failed" : "idle"; }
  owns(of: Collection<any>): boolean { return this.#owned.has(of.id); }
  ownsDevice(name: string): boolean { return this.#owned.get(name)?.place === "device"; }
  missing(op: Operation): Words | undefined { return this.#around.missing(this.id, op); }

  start(): Promise<Alive> {
    if (!this.on) return Promise.reject(new Refusal("off", `"${this.id}" is switched off`, { module: this.id }));
    if (this.living) return Promise.resolve(this.living);
    if (this.failure) return Promise.reject(this.failure);
    if (!this.#starting) {
      this.#starting = this.#begin().finally(() => { this.#starting = undefined; this.#around.changed(); });
      this.#around.changed();
    }
    return this.#starting;
  }

  async #begin(): Promise<Alive> {
    const around = this.#around, stop = this.#pending = new AbortController(), end = new Ends();
    const doing = new Map<string, Doing>();
    const alive = { signal: stop.signal, stop, end, doing, handlers: {} as Handlers, may: undefined as Rule | undefined, guard: undefined as Guard | undefined };
    try {
      alive.handlers = await around.work.limit(START, stop.signal, async signal => {
        await this.#stopping;
        for (const need of this.of.needs ?? []) await around.part(need.id).start();
        signal.throwIfAborted();
        await around.begin(this.id);
        for (const used of [...this.of.collections ?? [], ...this.of.reads ?? []]) {
          signal.throwIfAborted();
          await around.open(used, end);
        }
        const code = await this.#load();
        signal.throwIfAborted();
        return code.default(...around.give(this, alive, signal));
      });
      for (const [name, operation] of Object.entries(this.of.operations ?? {})) {
        const found = alive.handlers.operations?.[name];
        if (!found) throw new Error(`${operation.id} is declared, but nothing does it`);
        if (typeof found === "function") {
          const call: Function = found;
          doing.set(operation.id, operation.does === "read"
            ? { look: (input, eye) => call(input, eye), do: (_, __, seen) => seen }
            : { do: (tx, input) => call(tx, input) });
        } else doing.set(operation.id, found);
      }
      for (const name of Object.keys(this.of.follows ?? {})) if (!alive.handlers.follows?.[name]) throw new Error(`${name} is declared, but nothing follows`);
      if (this.of.guards && !alive.handlers.guard && (this.of.guards === "shared" || !alive.handlers.may)) throw new Error("this part guards, but has no rule");
      alive.may = alive.handlers.may;
      alive.guard = alive.handlers.guard;
      await around.began(this.id);
      if (!this.on || stop.signal.aborted) throw new Refusal("off", `"${this.id}" was switched off`, { module: this.id });
      return this.living = alive;
    } catch (error) {
      stop.abort();
      await end.run(around, this.id);
      await around.began(this.id);
      if (error instanceof Refusal && error.reason === "off") throw error;
      this.failure = new Refusal("failed", `"${this.id}" could not start: ${error instanceof Error ? error.message : String(error)}`, { module: this.id });
      around.report(this.id, error);
      throw this.failure;
    } finally { this.#pending = undefined; }
  }

  stop(): Promise<void> {
    const alive = this.living, starting = this.#starting;
    if (!alive && !starting) return this.#stopping ?? Promise.resolve();
    this.living = undefined;
    this.#around.changed();
    this.#pending?.abort();
    return this.#stopping ??= (async () => {
      await Promise.all(this.dependants.map(part => part.stop()));
      if (starting) await Promise.allSettled([starting]);
      if (alive) {
        alive.stop.abort();
        await alive.end.run(this.#around, this.id);
      }
    })().finally(() => { this.#stopping = undefined; });
  }
}
