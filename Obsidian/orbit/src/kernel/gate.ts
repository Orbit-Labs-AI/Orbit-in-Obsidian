import { digest, type Act, type ActId, type By, type Change } from "./store/act.ts";
import type { Collection, Gesture, Operation } from "./declare.ts";
import type { Reach, Speaker } from "./orbit.ts";
import type { Host } from "./store/host.ts";
import { collection, type AnyCollection, type Archive, type Look, type Revision } from "./store/record.ts";
import { Refusal, text, type Words } from "./store/schema.ts";
import type { Store } from "./store/store.ts";
import { same } from "./store/table.ts";
import { Tx } from "./store/tx.ts";
import type { Work } from "./work.ts";

export interface Caller { readonly by: By; readonly via: string; readonly cause?: Act; readonly hops?: number; readonly automaticKey?: true; readonly signal: AbortSignal }
export interface Options {
  readonly key?: string;
  readonly expect?: Revision | readonly Revision[] | Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly plan?: string;
  readonly press?: Gesture;
  readonly dry?: boolean;
  readonly signal?: AbortSignal;
}
export interface Plan { readonly says: Words; readonly records: readonly Change[]; readonly destroys: boolean; readonly reaches: boolean; readonly seal: string }
export interface Done<O> { readonly out: O; readonly plan?: Plan; readonly act?: ActId; readonly would?: readonly Change[]; readonly again?: true }

export type Outcome<O> = { readonly is: "never" } | { readonly is: "uncertain" } | { readonly is: "done"; readonly out: O; readonly act: ActId | null };
const request = (by: By, key: string) => JSON.stringify([by.person, by.agent?.id ?? null, key]);
const reaches = collection({ id: "ops.reaches", feature: "ops.dispatch", place: "device", key: { id: text(80) },
  fields: { op: text(200), sum: text(80), answer: text(5_000_000) } });
export interface Eye extends Look, Archive {
  readonly signal: AbortSignal;
  readonly by: By;
}
export interface Doing<I = any, O = any, P = any, S = any> {
  look?(input: I, eye: Eye): Promise<S> | AsyncGenerator<P, S, void>;
  do(tx: Tx, input: I, seen: S): O;
}
export const looking = <I, O = void, P = never, S = unknown>(doing: { look(input: I, eye: Eye): Promise<S> | AsyncGenerator<P, S, void>; do(tx: Tx, input: I, seen: S): O }): Doing<I, O, P> => doing;

export interface Asked { readonly by: By; readonly via: string; readonly operation: Operation; readonly input: unknown; readonly changes?: readonly Change[] }
export type May = { readonly yes: true } | { readonly yes: false; readonly code: string; readonly says: Words; readonly decides?: string };
export interface Guard { may(asked: Asked): May; sees(by: By, of: Collection<any>, key: string): boolean }
export type Rule = (asked: Asked) => void;
const no = (code: string, en: string, zh: string): May => ({ yes: false, code, says: { en, zh } });
function allow(answer: May): void {
  if (!answer.yes) throw new Refusal(answer.code, answer.says, answer);
}

export interface Living { readonly signal: AbortSignal; readonly doing: ReadonlyMap<string, Doing>; readonly may?: Rule | undefined; readonly guard?: Guard | undefined }
export interface Home {
  readonly id: string;
  readonly on: boolean;
  readonly living: Living | undefined;
  start(): Promise<Living>;
  owns(of: Collection<any>): boolean;
  missing(operation: Operation): Words | undefined;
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

  readonly id: string;
  constructor(outer: AbortSignal | undefined, id: string) { this.#outer = outer; this.id = id; }
  stop(): void { this.cancel(); }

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
  #next = 0;
  readonly #presses = new WeakMap<Gesture, string | undefined>();
  press(plan?: string): Gesture {
    const press = Object.freeze({}) as Gesture;
    this.#presses.set(press, plan);
    return press;
  }
  readonly #store: Store;
  readonly #host: Host;
  readonly #work: Work;
  readonly #find: (name: string) => Collection<any> | undefined;
  readonly #speak: (caller: Caller) => Speaker;
  readonly #aliases = new Map<string, Operation>();
  readonly #homes = new Map<string, { readonly operation: Operation; readonly home: Home }>();
  readonly #guards: Home[] = [];
  readonly #running = new Map<string, { readonly sum: string; readonly done: Promise<Done<any>> }>();
  readonly #report: (where: string, error: unknown) => void;

  constructor(store: Store, host: Host, work: Work, report: (where: string, error: unknown) => void, find: (name: string) => Collection<any> | undefined, speak: (caller: Caller) => Speaker) {
    this.#speak = speak;
    this.#find = find;
    this.#store = store;
    this.#host = host;
    this.#work = work;
    this.#report = report;
  }

  async open(): Promise<void> {
    if ([...this.#homes.values()].some(({ operation }) => operation.does === "reach" && !("legacy" in operation))) await this.#store.load(reaches);
  }

  add(home: Home, operations: readonly Operation[], guards: boolean): void {
    for (const operation of operations) {
      if (this.#homes.has(operation.id)) throw new Error(`two operations are called ${operation.id}`);
      this.#homes.set(operation.id, { operation, home });
      for (const old of operation.replaces ?? []) {
        const id = old.split("/").at(-1)!;
        if (this.#aliases.has(id) && this.#aliases.get(id) !== operation) throw new Error(`two operations replace ${id}`);
        this.#aliases.set(id, operation);
      }
    }
    if (guards) this.#guards.push(home);
  }

  named(name: string): Operation {
    const found = this.#homes.get(name)?.operation ?? this.#aliases.get(name);
    if (!found) throw new Refusal("unknown", `there is no operation "${name}"`);
    return found;
  }
  operations(): Operation[] { return [...this.#homes.values()].filter(({ home }) => home.on).map(({ operation }) => operation); }

  may({ by, via }: Pick<Caller, "by" | "via">, operation: Operation, input?: unknown, changes?: readonly Change[]): May {
    const found = this.#homes.get(operation.id);
    if (found?.operation !== operation || !found.home.on) return no("off", `${operation.id} is switched off`, "模块未开启");
    const missing = found.home.missing(operation);
    if (missing) return { yes: false, code: "off", says: missing };
    if (via === "note" && by.agent) return no("person-only", `${operation.id} is done by the person in the window, by nobody else`, "只有本人可以在窗口中操作");
    if (via === "note" && !("legacy" in operation) && (operation.does === "read" || !operation.inNotes)) return no("not-allowed", `${operation.id} cannot be started from a note`, "笔记中不可触发此操作");
    if (operation.agent === "never" && (by.agent || (via !== "window" && via !== "note"))) return no("legacy" in operation ? "person" : "person-only", `${operation.id} is done by the person in the window, by nobody else`, "只有本人可以在窗口中操作");
    for (const home of this.#guards) {
      if (!home.on) continue;
      const living = home.living;
      if (!living && operation.id === "runtime.switch-module" && (input as any)?.module === home.id && (input as any)?.on === false) continue;
      if (living) try {
        const asked = { by, via, operation, input, ...(changes ? { changes } : {}) };
        if (living.guard) {
          const result = living.guard.may(asked);
          if (result instanceof Promise) void result.catch(error => this.#report(home.id, error));
          if (result.yes === false) return result;
          if (result.yes === true) continue;
        } else if (living.may) { living.may(asked); continue; }
      } catch (error) {
        if (error instanceof Refusal) return no(error.reason, error.message, "没有权限");
        this.#report(home.id, error);
      }
      return no("forbidden", "rights cannot be checked", "无法检查权限");
    }
    return { yes: true };
  }

  sees(by: By, of: Collection<any>, id: string): boolean {
    return this.#guards.every(home => {
      if (!home.on) return true;
      try {
        if (home.living?.guard) {
          const result: unknown = home.living.guard.sees(by, of, id);
          if (result instanceof Promise) void result.catch(error => this.#report(home.id, error));
          return result === true;
        }
        return false;
      } catch (error) { if (!(error instanceof Refusal)) this.#report(home.id, error); return false; }
    });
  }

  look(by: By, signal: AbortSignal): Look & Archive {
    const { lookUp, archive } = this.#store;
    const allowed = (of: AnyCollection, id: string) => !signal.aborted && this.sees(by, of, id);
    return {
      travel: act => archive.travel(act),
      nameOf: key => this.#store.nameOf(key, allowed),
      get: (of, id) => allowed(of, id) ? lookUp.get(of, id) : undefined,
      all: function* (of) {
        const key = Object.keys(of.key ?? {})[0] ?? "id";
        for (const row of lookUp.all(of)) if (allowed(of, (row as Record<string, any>)[key])) yield row;
      },
      fate: (of, id) => allowed(of, id) ? lookUp.fate(of, id) : "unknown",
      wrote: (of, id, field, member) => allowed(of, id) ? lookUp.wrote(of, id, field, member) : null,
      text: async (of, id, field) => {
        if (!allowed(of, id)) throw new Refusal("not-allowed", "this text is private");
        const value = await archive.text(of, id, field);
        if (!allowed(of, id)) throw new Refusal("not-allowed", "this text is private");
        return value;
      },
      texts: async (of, ids, field) => {
        const found = await archive.texts(of, ids.filter(id => allowed(of, id)), field);
        return new Map([...found].filter(([id]) => allowed(of, id)));
      },
    };
  }

  #check(operation: Operation | undefined, changes: readonly Change[], reverse: boolean, personal: boolean): void {
    const resolving = operation?.id === "ops.resolve-conflict";
    if (resolving && (changes.length !== 1 || changes[0]!.made || Object.keys(changes[0]!.set).length + (changes[0]!.off?.length ?? 0) !== 1)) throw new Refusal("invalid", "choose exactly one disputed field");
    const permitted = operation && !resolving ? [operation, ...operation.with ?? []] : undefined;
    for (const change of changes) {
      if (change.made && permitted && !permitted.some(op => "legacy" in op || (op.does === "write" && op.writes.some(rule => rule.in === change.in && rule.create)))) throw new Refusal("forbidden", `${operation!.id} cannot create ${change.in}`);
      for (const path of [...Object.keys(change.set), ...change.off ?? []]) {
        const field = path.split("/")[0]!, value = change.set[path];
        const permits = (op: Operation, explicit = false): boolean => {
          if ("legacy" in op && !("writes" in op)) return !explicit && op.does !== "read";
          if (op.does !== "write") return false;
          return op.writes.some(rule => {
            if (rule.in !== change.in) return false;
            if (field === "$gone") return !!(rule.delete || (reverse && rule.create));
            if (!explicit && change.made && !rule.create) return false;
            const values = Object.hasOwn(rule.only ?? {}, field) ? rule.only![field] : undefined;
            return values ? (reverse && !explicit && personal && op.agent === "never") || values.some(wanted => same(wanted, value))
              : !!((!explicit && change.made) || rule.fields?.includes(field));
          });
        };
        if (permitted && !permitted.some(op => permits(op))) throw new Refusal("forbidden", `${operation!.id} cannot write ${change.in}.${path}`);
        if (!personal && (!permitted || change.made || permitted.length > 1)) {
          let restricted = false;
          for (const { operation: op } of this.#homes.values()) if (permits(op, true)) {
            restricted = op.agent === "never";
            if (!restricted) break;
          }
          if (restricted) throw new Refusal("person-only", `only a person may write ${change.in}.${path}`);
        }
      }
    }
  }

  admit(act: Act): true {
    const operation = this.#homes.get(act.op)?.operation ?? this.#aliases.get(act.op);
    const personal = (act.via === "window" || act.via === "note") && !act.by.agent;
    if (act.via === "note" && !personal) throw new Refusal("person-only", `only a person may do ${act.op} from a note`);
    if (act.via === "note" && operation && !("legacy" in operation) && (operation.does === "read" || !operation.inNotes)) throw new Refusal("not-allowed", `${act.op} cannot be started from a note`);
    if (operation?.agent === "never" && !personal) throw new Refusal("person-only", `only a person may do ${act.op}`);
    for (const change of act.do) {
      const of = this.#find(change.in);
      if (of?.place === "device") throw new Refusal("not-allowed", "this collection stays on its device");
      for (const path of [...Object.keys(change.set), ...change.off ?? []]) {
        const field = path.split("/")[0]!;
        if (of?.fields[field]?.merges === "persons" && path !== `${field}/${act.by.person}`) throw new Refusal("not-allowed", "only the author changes this entry");
      }
    }
    this.#check(operation, act.do, !!act.undoes, personal);
    return true;
  }

  async #access(caller: Caller, operation: Operation, id: ActId, input?: unknown): Promise<boolean> {
    const act = await this.#store.log.find(id);
    if (!act || caller.signal.aborted) return false;
    if (operation.id !== "ops.undo" ? operation.id !== act.op : !act.undoes) return false;
    const effective = this.named(act.op);
    if (!this.may(caller, effective, input, act.do).yes || (operation !== effective && !this.may(caller, operation, input).yes)) throw new Refusal("not-allowed", "this answer is private");
    if (this.#guards.length) for (const change of act.do) {
      const of = this.#find(change.in);
      if (!of || !this.sees(caller.by, of, change.id)) throw new Refusal("not-allowed", "this answer is private");
    }
    return true;
  }

  async became<O>(caller: Caller, operation: Operation<any, O, any>, token: string): Promise<Outcome<O>> {
    if (caller.signal.aborted) throw new Refusal("over", "the callback is over");
    const key = request(caller.by, token), had = this.#store.keys.get(key);
    const local = operation.does === "reach" && this.#store.has(reaches) ? this.#store.lookUp.get(reaches, digest(key)) : undefined;
    if (local && local.op === operation.id && !local.answer) return { is: "uncertain" };
    if (!had?.act || !await this.#access(caller, operation, had.act)) return { is: "never" };
    if (operation.does === "reach" && !("legacy" in operation) && !local) throw new Refusal("not-allowed", "the answer stayed on the other device");
    return { is: "done", out: local ? JSON.parse(local.answer).out : had.out, act: had.act };
  }

  call<I, O, P>(operation: Operation<I, O, P>, input: I, caller: Caller, options: Options = {}): Call<O, P> {
    const call = new Call<O, P>(options.signal ? AbortSignal.any([options.signal, caller.signal]) : caller.signal, String(++this.#next));
    return call.run(this.#once(operation, input, caller, options, call));
  }

  async #once<O>(operation: Operation, given: unknown, caller: Caller, options: Options, call: Call<O, any>): Promise<Done<O>> {
    if (caller.signal.aborted) throw new Refusal("over", "the callback is over");
    const found = this.#homes.get(operation.id);
    if (found?.operation !== operation) throw new Refusal("unknown", `there is no operation "${operation.id}"`);
    if ((caller.hops ?? 0) >= HOPS) throw new Refusal("loop", `${HOPS} automatic steps followed each other; the chain ends here`);
    const input = operation.input.check(given, "");
    allow(this.may(caller, operation, input));
    const pressed = caller.via === "note";
    if (pressed && (!options.press || !this.#presses.delete(options.press))) throw new Refusal("person-only", "a personal confirmation is required");
    if (!options.key) return this.#run(found.home, operation, input, caller, options, call, undefined, undefined, pressed);

    const key = request(caller.by, options.key), sum = digest(JSON.stringify([operation.id, input]));
    const differs = (): never => { throw new Refusal("reused", "this key was used for another call", { key: options.key }); };
    if (!this.#store.ready) await this.#store.look();
    const replay = async (done: Done<O>): Promise<Done<O>> => {
      if (done.act && !await this.#access(caller, operation, done.act, input)) throw new Refusal("missing", "the saved answer is not available");
      if (call.stopped) throw new Refusal("cancelled", "stopped");
      return { ...done, again: true, ...(options.dry ? { would: [] } : {}) };
    };
    for (let before; (before = this.#running.get(key));) {
      if (before.sum !== sum) differs();
      let done;
      try { done = await before.done; } catch (error) { if (call.stopped) throw error; continue; }
      return replay(done);
    }
    const had = this.#store.keys.get(key);
    if (had && had.sum !== sum) differs();
    if (this.#store.has(reaches)) {
      const local = this.#store.lookUp.get(reaches, digest(key));
      if (local && (local.sum !== sum || local.op !== operation.id)) differs();
      if (local && (!local.answer || !had)) throw new Refusal("uncertain", "this call may have been sent; check before trying again");
      if (had && operation.does === "reach" && !("legacy" in operation)) {
        if (!local) throw new Refusal("not-allowed", "the answer stayed on the other device");
        return replay({ out: JSON.parse(local.answer).out as O, act: had.act });
      }
    }
    if (had) return replay({ out: had.out as O, act: had.act });
    const done = this.#run<O>(found.home, operation, input, caller, options, call, key, sum, pressed);
    if (options.dry) return done;
    this.#running.set(key, { sum, done });
    try { return await done; } finally { this.#running.delete(key); }
  }

  async #run<O>(home: Home, operation: Operation, input: unknown, caller: Caller, options: Options, call: Call<O, any>, key?: string, sum?: string, pressed = false): Promise<Done<O>> {
    const { by, via, cause } = caller;
    const stopped = (): void => { if (call.stopped) throw new Refusal("cancelled", "cancelled; nothing was changed"); };
    for (const used of operation.with ?? []) {
      const other = this.#homes.get(used.id)?.home;
      if (!other?.on) throw new Refusal("off", `${used.id} is not available, because its part is switched off`, { module: other?.id });
      if (!other.living) await other.start();
    }
    if (!home.living) await home.start();
    const living = home.living!, doing = living.doing.get(operation.id)!;
    stopped();
    const step = <T>(work: () => T): T => {
      try { return work(); } catch (error) {
        if (error instanceof Refusal) throw error;
        this.#report(operation.id, error);
        throw new Refusal("failed", error instanceof Error ? error.message : String(error));
      }
    };
    let seen: unknown;
    if (doing.look) {
      allow(this.may(caller, operation, input));
      const signal = AbortSignal.any([call.signal, living.signal]);
      let last = this.#host.clock.now();
      try { seen = await this.#work.limit(60_000, signal, turn => this.#look(doing.look!(input, { signal: turn, by, ...this.look(by, turn) }), call, () => { last = this.#host.clock.now(); }), () => last); }
      catch (error) { stopped(); if (living.signal.aborted) throw new Refusal("off", `"${home.id}" was switched off`); step(() => { throw error; }); }
      stopped();
      if (home.living !== living) throw new Refusal("off", `"${home.id}" was switched off`, { module: home.id });
    }

    const resolving = operation.id === "ops.resolve-conflict";
    if (resolving && options.expect !== (seen as { revision: Revision }).revision) throw new Refusal("changed", "the alternatives have changed or haven't been reviewed");
    const undoing: Act | undefined = operation.id === "ops.undo" ? (seen as { act: Act }).act : undefined;
    const effective = undoing ? this.named(undoing.op) : operation;
    if (undoing) allow(this.may(caller, effective, input));
    const reaching = operation.does === "reach" && !("legacy" in operation);
    const asks = by.agent && effective.agent === "asks";
    if (!pressed && !options.dry && !("legacy" in effective) && effective.agent === "never" && (!options.press || !this.#presses.delete(options.press))) throw new Refusal("person-only", "a personal confirmation is required");
    const salt = options.plan?.split(".")[0] ?? (options.dry ? this.#host.random(16) : "");
    const tx = new Tx(this.#store, by, this.#host.clock.now(), key ?? (salt || undefined), length => this.#host.random(length), of => home.owns(of) || !!undoing || resolving,
      (inner, used, value) => this.#within(inner, operation, used, value, caller));
    this.#expect(options.expect, tx);
    let out = (reaching ? undefined : step(() => doing.do(tx, input, seen))) as O;
    if (typeof (out as any)?.then === "function") {
      void Promise.resolve(out).catch(error => this.#report(operation.id, error));
      throw new Refusal("failed", `${operation.id} has to decide in one step, without waiting`);
    }
    if (!reaching && operation.output && !("legacy" in operation)) out = operation.output.check(out, "out") as O;
    const changes = tx.end();
    if (operation.does === "read" && changes.length) throw new Refusal("failed", `${operation.id} says that it only reads`);
    this.#check(effective, changes, !!undoing, !by.agent && (via === "window" || via === "note"));
    allow(this.may(caller, effective, input, changes));
    for (const used of effective.with ?? []) {
      const own = changes.filter(change => this.#homes.get(used.id)?.home.owns(this.#find(change.in)!));
      if (own.length) allow(this.may(caller, used, undefined, own));
    }
    if (options.dry || options.plan !== undefined || asks) {
      const say = (language: keyof Words) => operation.does === "read" || !("says" in operation) || !operation.says ? operation.name[language] : operation.says(input, language, key => this.#store.nameOf(key, (of, id) => this.sees(by, of, id)));
      const says = { en: say("en"), zh: say("zh") };
      const seal = salt + "." + digest(JSON.stringify([salt, by, via, key, operation.id, input, says, changes, out]));
      if (options.plan !== undefined && options.plan !== seal) throw new Refusal("plan-changed", { en: "The plan changed; review it again.", zh: "方案有变化，请重新确认。" });
      const records = structuredClone(changes);
      const plan = { says, records, seal, destroys: records.some(c => "$gone" in c.set), reaches: operation.does === "reach" };
      if (options.dry) return { out, would: records, plan };
      if (asks) {
        const press = options.press;
        if (!key || !press || this.#presses.get(press) !== seal || options.plan !== seal) throw new Refusal("ask-first", "a personal confirmation is required", plan);
        this.#presses.delete(press);
      }
    }
    const signal = AbortSignal.any([call.signal, living.signal]);
    if (reaching) {
      const id = key && digest(key);
      const record = async (answer: string) => {
        if (!id || !sum) return;
        const pending = this.#store.lookUp.get(reaches, id);
        const change = pending ? { seen: [pending.$.last.act], over: { answer: [pending.$.last.act] }, set: { answer } } : { made: true as const, set: { op: operation.id, sum, answer } };
        await this.#store.commit({ by, via, op: operation.id, do: [{ in: reaches.id, id, ...change }] }, signal).saved;
      };
      await record("");
      stopped();
      allow(this.may(caller, operation, input, changes));
      const end = new AbortController(), scope = AbortSignal.any([signal, end.signal]);
      try {
        const reach = doing as unknown as Reach<unknown, O, any>;
        let last = this.#host.clock.now();
        const result = await this.#work.limit(60_000, scope, turn => this.#look(reach.run(input, { ...this.#speak({ ...caller, signal: turn, hops: (caller.hops ?? 0) + 1 }), ...this.look(by, turn) }), call, () => { last = this.#host.clock.now(); }), () => last);
        stopped();
        out = (operation.output ? operation.output.check(result, "out") : result) as O;
        await record(JSON.stringify({ out }));
      } finally { end.abort(); }
    }
    if (!changes.length && (!key || operation.does === "read" || (caller.automaticKey && !reaching && out === undefined))) return { out };
    const deviceOnly = changes.length > 0 && changes.every(change => this.#find(change.in)?.place === "device");
    const { act, saved } = this.#store.commit({ by, via, op: effective.id, do: changes, ...(undoing ? { undoes: undoing.act } : {}),
      ...(tx.words ? { words: tx.words } : {}), ...(key && sum ? { key, sum, ...(!reaching && { out }) } : {}), ...(cause ? { cause: cause.act } : {}),
      ...(caller.hops !== undefined ? { hops: caller.hops + 1 } : {}) }, signal);
    await saved;
    return deviceOnly ? { out } : { out, act: act.act };
  }

  #within(tx: Tx, outer: Operation, used: Operation, value: unknown, caller: Caller): unknown {
    const found = this.#homes.get(used.id), doing = found?.home.living?.doing.get(used.id);
    if (!outer.with?.includes(used) || !doing || doing.look || used.does !== "write") throw new Refusal("failed", `${outer.id} has to name ${used.id} in "with"`);
    if (used.agent === "never" && outer.agent !== "never") throw new Refusal("person", `${used.id} is done by the person in the window, by nobody else`);
    if (caller.by.agent && used.agent === "asks" && outer.agent === "may") throw new Refusal("ask-first", "the outer operation must ask for confirmation too");
    const checked = used.input.check(value, "");
    allow(this.may(caller, used, checked));
    return tx.inside(of => found!.home.owns(of), () => doing.do(tx, checked, undefined));
  }

  async #look(work: Promise<unknown> | AsyncGenerator<unknown, unknown, void>, call: Call<any, any>, alive?: () => void): Promise<unknown> {
    if (!work || typeof work !== "object" || !(Symbol.asyncIterator in work)) return work;
    for (;;) {
      const { done, value } = await work.next();
      if (done) return value;
      if (call.stopped) { await work.return(undefined); return undefined; }
      alive?.();
      call.step(value);
    }
  }

  #expect(expect: Options["expect"], tx: Tx): void {
    if (typeof expect === "string") return tx.expect(expect);
    if (Array.isArray(expect)) { for (const revision of expect) tx.expect(revision); return; }
    for (const [ref, saw] of Object.entries(expect ?? {})) {
      const cut = ref.indexOf("/"), table = this.#store.table({ id: ref.slice(0, cut) } as Collection), id = ref.slice(cut + 1);
      const now = table.get(id) as Record<string, unknown> | undefined;
      const changed = Object.keys(saw).filter(field => table.heads(id, field).length > 1 || !same(now?.[field] ?? null, saw[field] ?? null))
        .map(field => ({ field, saw: saw[field], now: now?.[field], by: table.heads(id, field)[0]?.stamp.by, at: table.heads(id, field)[0]?.stamp.at }));
      if (changed.length) throw new Refusal("stale", `${changed.map(one => one.field).join(", ")} of ${ref} changed meanwhile`, changed);
    }
  }
}
