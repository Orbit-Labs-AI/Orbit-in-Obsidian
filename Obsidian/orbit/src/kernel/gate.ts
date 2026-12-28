import { digest, type Act, type ActId, type By, type Change } from "./store/act.ts";
import type { Collection, Operation, Rec } from "./declare.ts";
import type { Host } from "./store/host.ts";
import { Refusal } from "./store/schema.ts";
import type { Store } from "./store/store.ts";
import { same } from "./store/table.ts";
import { Tx } from "./store/tx.ts";

export interface Caller { readonly by: By; readonly via: string; readonly cause?: Act; readonly hops?: number; readonly signal: AbortSignal }
export interface Options {
  readonly key?: string;
  readonly expect?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly dry?: boolean;
  readonly signal?: AbortSignal;
}
export interface Done<O> { readonly out: O; readonly act?: ActId; readonly would?: readonly Change[]; readonly again?: true }

export interface Eye {
  readonly signal: AbortSignal;
  readonly by: By;
  get<C extends Collection<any>>(of: C, id: string): Rec<C> | undefined;
}
export interface Doing<I = any, O = any, P = any, S = any> {
  look?(input: I, eye: Eye): Promise<S> | AsyncGenerator<P, S, void>;
  do(tx: Tx, input: I, seen: S): O;
}
export const looking = <I, O, P, S>(doing: { look(input: I, eye: Eye): Promise<S> | AsyncGenerator<P, S, void>; do(tx: Tx, input: I, seen: S): O }): Doing<I, O, P> => doing;

export interface Asked { readonly by: By; readonly via: string; readonly operation: Operation; readonly input: unknown; readonly changes?: readonly Change[] }
export type May = (asked: Asked) => void;

export interface Living { readonly signal: AbortSignal; readonly doing: ReadonlyMap<string, Doing>; readonly may?: May | undefined }
export interface Home {
  readonly id: string;
  readonly on: boolean;
  readonly living: Living | undefined;
  start(): Promise<Living>;
  owns(of: Collection<any>): boolean;
}

export const HOPS = 8;
const STEPS = 1000;

export class Call<O, P = never> implements PromiseLike<Done<O>>, AsyncIterable<P> {
  readonly #outer: AbortSignal | undefined;
  #stop: AbortController | undefined;
  #done!: Promise<Done<O>>;
  #over = false;
  readonly #steps: P[] = [];
  #wake: (() => void) | undefined;

  constructor(outer: AbortSignal | undefined) { this.#outer = outer; }

  get stopped(): boolean { return (this.#outer?.aborted ?? false) || (this.#stop?.signal.aborted ?? false); }
  get signal(): AbortSignal {
    this.#stop ??= new AbortController();
    return this.#outer ? AbortSignal.any([this.#outer, this.#stop.signal]) : this.#stop.signal;
  }
  cancel(): void { (this.#stop ??= new AbortController()).abort(); }

  run(work: Promise<Done<O>>): this {
    this.#done = work;
    const end = (): void => { this.#over = true; this.#wake?.(); };
    work.then(end, end);
    return this;
  }
  step(step: P): void {
    if (this.#steps.length === STEPS) this.#steps.shift();
    this.#steps.push(step);
    this.#wake?.();
  }
  then<A = Done<O>, B = never>(yes?: ((done: Done<O>) => A | PromiseLike<A>) | null, no?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return this.#done.then(yes, no);
  }
  async *[Symbol.asyncIterator](): AsyncIterator<P> {
    for (;;) {
      while (this.#steps.length) yield this.#steps.shift()!;
      if (this.#over) return;
      await new Promise<void>(resolve => { this.#wake = resolve; });
    }
  }
}

export class Gate {
  readonly #store: Store;
  readonly #host: Host;
  readonly #homes = new Map<string, { readonly operation: Operation; readonly home: Home }>();
  readonly #guards: Home[] = [];
  readonly #running = new Map<string, { readonly sum: string; readonly done: Promise<Done<any>> }>();
  readonly #report: (where: string, error: unknown) => void;

  constructor(store: Store, host: Host, report: (where: string, error: unknown) => void) {
    this.#store = store;
    this.#host = host;
    this.#report = report;
  }

  add(home: Home, operations: readonly Operation[], guards: boolean): void {
    for (const operation of operations) {
      if (this.#homes.has(operation.name)) throw new Error(`two operations are called ${operation.name}`);
      this.#homes.set(operation.name, { operation, home });
    }
    if (guards) this.#guards.push(home);
  }

  named(name: string): Operation {
    const found = this.#homes.get(name);
    if (!found) throw new Refusal("unknown", `there is no operation "${name}"`);
    return found.operation;
  }
  operations(): Operation[] { return [...this.#homes.values()].filter(({ home }) => home.on).map(({ operation }) => operation); }

  call<I, O, P>(operation: Operation<I, O, P>, input: I, caller: Caller, options: Options = {}): Call<O, P> {
    const call = new Call<O, P>(options.signal ? AbortSignal.any([options.signal, caller.signal]) : caller.signal);
    return call.run(this.#once(operation, input, caller, options, call));
  }

  async #once<O>(operation: Operation, given: unknown, caller: Caller, options: Options, call: Call<O, any>): Promise<Done<O>> {
    if (caller.signal.aborted) throw new Refusal("off", "the callback is over");
    const found = this.#homes.get(operation.name);
    if (found?.operation !== operation) throw new Refusal("unknown", `there is no operation "${operation.name}"`);
    if (!found.home.on) throw new Refusal("off", `"${found.home.id}" is switched off`, { module: found.home.id });
    if (operation.who === "person" && (caller.by.agent || caller.via !== "window")) throw new Refusal("person", `${operation.name} is done by the person in the window, by nobody else`);
    if ((caller.hops ?? 0) >= HOPS) throw new Refusal("loop", `${HOPS} automatic steps followed each other; the chain ends here`);
    const input = operation.input.check(given, "");
    if (!options.key || options.dry) return this.#run(found.home, operation, input, caller, options, call);

    const key = `${caller.by.person}/${caller.by.agent?.id ?? ""}/${options.key}`, sum = digest(JSON.stringify([operation.name, input]));
    const differs = (): never => { throw new Refusal("reused", "this key was used for another call", { key: options.key }); };
    if (!this.#store.ready) await this.#store.look();
    for (let before; (before = this.#running.get(key));) {
      if (before.sum !== sum) differs();
      try { return { ...await before.done, again: true }; } catch { if (call.stopped) break; }
    }
    const had = this.#store.keys.get(key);
    if (had) return had.sum === sum ? { out: had.out as O, act: had.act, again: true } : differs();
    const turn = Promise.withResolvers<Done<O>>();
    turn.promise.catch(() => undefined);
    this.#running.set(key, { sum, done: turn.promise });
    try {
      const done = await this.#run(found.home, operation, input, caller, options, call, key, sum);
      turn.resolve(done);
      return done;
    } catch (error) { turn.reject(error); throw error; } finally { this.#running.delete(key); }
  }

  async #run<O>(home: Home, operation: Operation, input: unknown, caller: Caller, options: Options, call: Call<O, any>, key?: string, sum?: string): Promise<Done<O>> {
    const { by, via, cause } = caller;
    const stopped = (): void => { if (call.stopped) throw new Refusal("cancelled", "cancelled; nothing was changed"); };
    const guards = operation.name === "orbit.switch" ? [] : this.#guards.filter(guard => guard.on && guard !== home);
    for (const guard of guards) if (!guard.living) await guard.start().catch(error => { throw new Refusal("forbidden", `rights cannot be checked: ${error instanceof Error ? error.message : String(error)}`); });
    for (const used of operation.with ?? []) {
      const other = this.#homes.get(used.name)?.home;
      if (!other?.on) throw new Refusal("off", `${used.name} is not available, because its part is switched off`, { module: other?.id });
      if (!other.living) await other.start();
    }
    if (!home.living) await home.start();
    const living = home.living!, doing = living.doing.get(operation.name)!;
    stopped();
    const ask = (changes?: readonly Change[]): void => { for (const guard of guards) guard.living?.may?.({ by, via, operation, input, ...(changes ? { changes } : {}) }); };
    const step = <T>(work: () => T): T => {
      try { return work(); } catch (error) {
        if (error instanceof Refusal) throw error;
        this.#report(operation.name, error);
        throw new Refusal("failed", error instanceof Error ? error.message : String(error));
      }
    };
    let seen: unknown;
    if (doing.look) {
      ask();
      const signal = AbortSignal.any([call.signal, living.signal]);
      try { seen = await this.#look(doing.look(input, { signal, by, get: (of, id) => this.#store.table(of).get(id) as any }), call); }
      catch (error) { stopped(); if (living.signal.aborted) throw new Refusal("off", `"${home.id}" was switched off`); step(() => { throw error; }); }
      stopped();
      if (home.living !== living) throw new Refusal("off", `"${home.id}" was switched off`, { module: home.id });
    }

    const tx = new Tx(this.#store, by, this.#host.clock.now(), key, length => this.#host.random(length), of => home.owns(of) || operation.name === "orbit.undo", (inner, used, value) => this.#within(inner, operation, used, value));
    this.#expect(options.expect);
    const out = step(() => doing.do(tx, input, seen)) as O;
    if (typeof (out as any)?.then === "function") throw new Refusal("failed", `${operation.name} has to decide in one step, without waiting`);
    const changes = tx.end();
    if (operation.does === "read" && changes.length) throw new Refusal("failed", `${operation.name} says that it only reads`);
    ask(changes);
    if (options.dry) return { out, would: changes };
    if (!changes.length) return { out };
    const { act, saved } = this.#store.commit({ by, via, op: operation.name, do: changes, ...(key && sum ? { key, sum, out } : {}), ...(cause ? { cause: cause.act } : {}), ...(caller.hops !== undefined ? { hops: caller.hops + 1 } : {}) }, AbortSignal.any([call.signal, living.signal]));
    await saved;
    return { out, act: act.act };
  }

  #within(tx: Tx, outer: Operation, used: Operation, value: unknown): unknown {
    const found = this.#homes.get(used.name);
    const doing = found?.home.living?.doing.get(used.name);
    if (!outer.with?.includes(used) || !doing || doing.look) throw new Refusal("failed", `${outer.name} has to name ${used.name} in "with"`);
    if (used.who === "person" && outer.who !== "person") throw new Refusal("person", `${used.name} is done by the person in the window, by nobody else`);
    return tx.inside(of => found!.home.owns(of), () => doing.do(tx, used.input.check(value, ""), undefined));
  }

  async #look(work: Promise<unknown> | AsyncGenerator<unknown, unknown, void>, call: Call<any, any>): Promise<unknown> {
    if (!(Symbol.asyncIterator in work)) return work;
    for (;;) {
      const { done, value } = await work.next();
      if (done) return value;
      if (call.stopped) { await work.return(undefined); return undefined; }
      call.step(value);
    }
  }

  #expect(expect: Options["expect"]): void {
    for (const [ref, saw] of Object.entries(expect ?? {})) {
      const cut = ref.indexOf("/"), table = this.#store.table({ name: ref.slice(0, cut) } as Collection), id = ref.slice(cut + 1);
      const now = table.get(id) as Record<string, unknown> | undefined;
      const changed = Object.keys(saw).filter(field => !same(now?.[field] ?? null, saw[field] ?? null))
        .map(field => ({ field, saw: saw[field], now: now?.[field], by: table.heads(id, field)[0]?.stamp.by, at: table.heads(id, field)[0]?.stamp.at }));
      if (changed.length) throw new Refusal("stale", `${changed.map(one => one.field).join(", ")} of ${ref} changed meanwhile`, changed);
    }
  }
}
