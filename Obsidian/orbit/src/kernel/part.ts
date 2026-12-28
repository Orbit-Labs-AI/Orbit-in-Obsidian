import type { Collection, Contract, Module } from "./declare.ts";
import type { Doing, Home, Living, May } from "./gate.ts";
import type { Handlers } from "./orbit.ts";
import { Refusal } from "./store/schema.ts";

const PATIENCE = 3000;

export class Ends {
  readonly #ends: (() => void | Promise<void>)[] = [];
  defer(end: () => void | Promise<void>): void { this.#ends.push(end); }
  async run(report: (error: unknown) => void): Promise<void> {
    for (const end of this.#ends.splice(0).reverse()) try { await end(); } catch (error) { report(error); }
  }
}

export interface Alive extends Living { readonly handlers: Handlers; readonly end: Ends; readonly stop: AbortController; readonly jobs: Set<Promise<unknown>> }

export interface Around {
  part(id: string): Part;
  begin(id: string): Promise<void>;
  began(id: string): Promise<void>;
  open(of: Collection<any>, end: Pick<Ends, "defer">): Promise<void>;
  give(part: Part, alive: Alive): unknown;
  wait(ms: number, signal: AbortSignal): Promise<void>;
  report(where: string, error: unknown): void;
}

export class Part implements Home {
  readonly #around: Around;
  readonly of: Contract;
  readonly #load: Module["load"];
  readonly names: ReadonlySet<string>;
  on = false;
  living: Alive | undefined;
  failure: Refusal | undefined;
  #starting: Promise<Alive> | undefined;
  #stopping: Promise<void> | undefined;

  constructor(around: Around, module: Module) {
    this.#around = around;
    this.of = module.of;
    this.#load = () => module.load();
    this.names = new Set(module.of.collections?.map(one => one.name));
  }

  get id(): string { return this.of.id; }
  get state(): "off" | "idle" | "starting" | "running" | "failed" { return this.living ? "running" : this.#starting ? "starting" : !this.on ? "off" : this.failure ? "failed" : "idle"; }
  owns(of: Collection<any>): boolean { return this.names.has(of.name); }

  start(): Promise<Alive> {
    if (this.living) return Promise.resolve(this.living);
    if (!this.on) return Promise.reject(new Refusal("off", `"${this.id}" is switched off`, { module: this.id }));
    if (this.failure) return Promise.reject(this.failure);
    return this.#starting ??= this.#begin().finally(() => { this.#starting = undefined; });
  }

  async #begin(): Promise<Alive> {
    const around = this.#around, stop = new AbortController(), end = new Ends(), jobs = new Set<Promise<unknown>>();
    const doing = new Map<string, Doing>();
    const alive = { signal: stop.signal, stop, end, jobs, doing, handlers: {} as Handlers, may: undefined as May | undefined };
    try {
      await this.#stopping;
      for (const need of this.of.needs ?? []) await around.part(need.id).start();
      await around.begin(this.id);
      for (const used of [...this.of.collections ?? [], ...this.of.reads ?? []]) await around.open(used, end);
      alive.handlers = await (await this.#load()).default(around.give(this, alive) as any);
      for (const [name, operation] of Object.entries(this.of.operations ?? {})) {
        const found = alive.handlers.operations?.[name];
        if (!found) throw new Error(`${operation.name} is declared, but nothing does it`);
        doing.set(operation.name, found);
      }
      for (const name of Object.keys(this.of.follows ?? {})) if (!alive.handlers.follows?.[name]) throw new Error(`${name} is declared, but nothing follows`);
      if (this.of.guards && !alive.handlers.may) throw new Error("this part guards, but has no rule");
      alive.may = alive.handlers.may;
      await around.began(this.id);
      if (!this.on) throw new Refusal("off", `"${this.id}" was switched off`, { module: this.id });
      return this.living = alive;
    } catch (error) {
      stop.abort();
      await end.run(late => around.report(this.id, late));
      await around.began(this.id);
      if (error instanceof Refusal && error.reason === "off") throw error;
      this.failure = new Refusal("failed", `"${this.id}" could not start: ${error instanceof Error ? error.message : String(error)}`, { module: this.id });
      around.report(this.id, error);
      throw this.failure;
    }
  }

  async stop(): Promise<void> {
    if (this.#starting) await this.#starting.catch(() => undefined);
    const alive = this.living;
    if (!alive) return this.#stopping;
    this.living = undefined;
    return this.#stopping = (async () => {
      alive.stop.abort();
      const late = new AbortController();
      await Promise.race([Promise.allSettled(alive.jobs), this.#around.wait(PATIENCE, late.signal)]);
      late.abort();
      await alive.end.run(error => this.#around.report(this.id, error));
    })();
  }
}
