import { namedAuthor, type Act, type ActId, type By, type Change } from "./store/act.ts";
import { pages, type Collection, type Contract, type Event, type Gesture, type Operation, type RequestVia, type Writes } from "./declare.ts";
import type { AgentEntry, Context, Reach, Speaker } from "./orbit.ts";
import type { Host } from "./store/host.ts";
import { collection, type AnyCollection, type Archive, type Look, type Rec, type Revision } from "./store/record.ts";
import { privateRead, reasons, Refusal, text, type Of, type Words } from "./store/schema.ts";
import type { Store } from "./store/store.ts";
import { agree, deviceSettings, expired, questions, resolveConflict, revivalPair, settings, stopWaiting, switchModule, undo, UNDO_CHUNK, updateSettings, type UndoPlan } from "./own.ts";
import { freeze, GONE, ORDER, same, type DeviceAnswer } from "./store/table.ts";
import { personal, separate } from "./store/private.ts";
import { matches } from "./follow.ts";
import { position } from "./store/directory.ts";
import { reviewed, Tx } from "./store/tx.ts";
import type { Work } from "./work.ts";
import type { Doing, Eye, May, Plan } from "./doing.ts";
export type { Plan } from "./doing.ts";

type Opening = Parameters<AgentEntry["open"]>[0];
interface AgentRun {
  readonly by: By;
  readonly id: string;
  readonly signal: AbortSignal;
  readonly bounds: readonly Opening["bounds"][];
  readonly reads: AbortController;
  readonly shared: boolean;
  readonly lent: Set<string>;
  readonly created: Map<string, number>;
  omitted(id: string, title: unknown): void;
}
const privateContent = Symbol("private content");
export interface Caller { readonly observing?: true; readonly pressed?: { owner: string; operation: string; take(): boolean } | undefined; readonly importing?: boolean; readonly own?: Home | "view"; readonly run?: AgentRun; readonly external?: boolean; readonly by: By; readonly via: string; readonly noteStep?: boolean; readonly cause?: Act; readonly hops?: number; readonly automaticKey?: true; readonly skipped?: Set<string>; readonly observe?: (of: string | typeof privateContent, id?: string, scope?: "shared") => false | void; readonly signal: AbortSignal }
export type OperationEnd = {
  readonly op: string;
  readonly who: "person" | "agent" | "module" | "automatic";
  readonly ms: number;
} & ({ readonly result: "done" | "failed" } | { readonly result: "refused"; readonly code: string });
export interface Options {
  readonly key?: string;
  readonly expect?: Revision | readonly Revision[] | Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly plan?: string;
  readonly press?: Gesture | undefined;
  readonly dry?: boolean;
  readonly signal?: AbortSignal;
}
export interface Done<O> { readonly out: O; readonly plan?: Plan; readonly act?: ActId; readonly would?: readonly Change[]; readonly again?: true; readonly notice?: Words }

export type Outcome<O> = { readonly is: "never" } | { readonly is: "uncertain" } | { readonly is: "done"; readonly out: O; readonly act: ActId | null };
const request = (store: Store, by: By, key: string) => store.hash([by.person, by.agent?.id ?? null, key]);
function undoInput(original: Operation, act: Act, mine: boolean): unknown {
  const edits = act.do.filter((c, i) => !c.made && !revivalPair(c, act.do[i + 1])), ids = edits.map(c => c.id);
  const inputs = Object.entries(original.input.fields ?? {}).flatMap(([name, type]) => {
    const value = type.prefix && ids.length === 1 ? ids[0] : type.of?.prefix ? ids : undefined;
    if (!ids.length || !value) return [];
    const key = original.input.check({ [name]: value });
    const input = key.ok || edits.length !== 1 ? key : original.input.check({ ...edits[0]!.set, [name]: value });
    return input.ok ? [input.value] : [];
  });
  if (inputs.length !== 1 && mine) throw new Refusal("private", {
    en: "Orbit cannot check access again. Change the record directly instead of undoing this action.",
    zh: "Orbit 无法重新核实访问权限。请直接修改记录，不要撤销此操作。",
  });
  return inputs.length === 1 ? inputs[0] : undefined;
}

const personOnly = (operation: Operation, caller: Pick<Caller, "own">) => operation.agent === "never" && !caller.own;
const stepCaller = (caller: Caller) => caller.own ? caller : { by: caller.by, via: caller.via, noteStep: true };

const changedPlan = () => new Refusal("plan-changed", { en: "The plan changed or expired. Check it again.", zh: "方案已修改或过期，请重新确认。" });
function requirePlan(operation: Operation, options: Options): void {
  if (operation.shown && !options.dry && (!options.plan || typeof options.plan !== "string")) throw new Refusal("plan-changed", { en: "Check the plan before continuing.", zh: "请先确认方案再继续。" });
}
function unknownOperation(name: string): never {
  throw new Refusal("unknown", `there is no operation "${name}"`);
}
const privateEvent = () => new Refusal("private", { en: "A private event cannot send anything outside this device.", zh: "私密事件不能向这台设备以外发送内容。" });
const onPages = ({ uses }: Operation): boolean => uses?.length === 1 && uses[0] === pages;
const leaves = (operation: Operation): boolean => operation.does === "reach" && !onPages(operation);
const privateRunSays = { en: "This run read a private record and cannot share its contents.", zh: "本次运行读取了私密记录，不能分享其中的内容。" };
const privateRun = () => new Refusal("private", privateRunSays);
const reaches = collection({ id: "ops.reaches", feature: "ops.dispatch", place: "device", key: { id: text(80) },
  fields: { op: text(200), sum: text(80), answer: text(5_000_000) } });
type Speak = (caller: Caller, eye: Look & Archive, key: string) => Speaker & Eye & { readonly key: string };

export interface Asked { readonly by: By; readonly via: string; readonly operation: Operation; readonly input: unknown; readonly changes?: readonly Change[]; readonly past?: true }
export interface Guard {
  reads?(of: AnyCollection, sight?: true): readonly AnyCollection[];
  may(asked: Asked, visible?: Look): May;
  sees(by: By, of: Collection<any>, key: string, sharedAnswer?: Rec<any>): boolean;
}
const no = (code: string, en: string, zh: string): Extract<May, { yes: false }> => ({ yes: false, code, says: { en, zh } });
const isWords = (x: unknown): x is Words => typeof x === "object" && x !== null && typeof (x as Words).en === "string" && typeof (x as Words).zh === "string";
function allow(answer: May): Words | undefined {
  if (!answer.yes) throw new Refusal(answer.code, answer.says, answer);
  return answer.notice;
}

export interface Living { readonly signal: AbortSignal; readonly doing: ReadonlyMap<string, Doing>; readonly guard?: Guard | undefined }
export interface Home {
  readonly id: string;
  readonly on: boolean;
  readonly living: Living | undefined;
  start(): Promise<Living>;
  owns(of: Collection<any>): boolean;
  ownsDevice(name: string): boolean;
  missing(operation: Operation): Words | undefined;
}

export const HOPS = 8;

export const settingAsks = (field: string, key: string, allowed: ReadonlySet<string>): boolean => field === "locks" || !allowed.has(key);
const STEPS = 1000;
const PROTECTED_MODULES = new Set(["guard", "access", "agent", "alphaino", "tool", "model", "auth", "context", "mention", "memory", "logs", "crew"]);

export class Call<O, P = never> implements PromiseLike<Done<O>>, AsyncIterable<P> {
  readonly #outer: AbortSignal | undefined;
  #stop: AbortController | undefined;
  #done!: Promise<Done<O>>;
  #over = false;
  #awaited = false;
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

  run(work: Promise<Done<O>>, report: (error: unknown) => void): this {
    this.#done = work;
    const end = (): void => { this.#over = true; this.#wake?.(); };
    work.then(end, error => { end(); queueMicrotask(() => { if (!this.#awaited) report(error); }); });
    return this;
  }
  step(step: P): void {
    if (this.#steps.length === STEPS) this.#steps.shift();
    this.#steps.push(step);
    this.#wake?.();
  }
  then<A = Done<O>, B = never>(yes?: ((done: Done<O>) => A | PromiseLike<A>) | null, no?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    this.#awaited = true;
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

export function requestOf(who: Caller, person: string): RequestVia | undefined {
  if (who.own || who.importing || who.external || who.cause || who.by.person !== person || who.signal.aborted) return;
  if (who.by.agent) return who.via === "agent" && who.run && !who.run.shared && !who.run.signal.aborted ? "agent" : undefined;
  return who.via === "window" || who.via === "note" ? who.via : undefined;
}

export class Gate {
  readonly #approvedAgentRequests = new WeakSet<Act>();

  localOperation(cause: Act): string | undefined {
    if (cause.device !== this.#store.device || cause.by.person !== this.#store.person) return;
    if (cause.by.agent) return this.#approvedAgentRequests.has(cause) ? cause.op : undefined;
    return !cause.cause && (cause.via === "window" || cause.via === "note") ? cause.op : undefined;
  }

  #next = 0;
  #deciding: Caller | undefined;
  #sightDepth = 0;
  #judging: Home | undefined;
  outside(): void { if (this.#deciding) throw new Refusal("forbidden", "a decision may use only its transaction"); }
  readonly #agreements = new Map<string, ActId>();
  readonly #creations = new Map<string, number>();
  readonly #confirming = new Map<string, { request: readonly unknown[]; done: Promise<Done<any>> }>();
  readonly #asking = new Set<string>();
  #waits(seal: string): boolean {
    const [at, , owner] = seal.split(".");
    return !expired(Number(at), this.#host.clock.now()) && (owner === this.#session || !!owner && this.#asking.has(owner));
  }
  readonly #deviceOnly = new Set<string>();
  readonly #maySetting = new Set<string>();
  readonly #protectedModules = new Set<string>();
  readonly #dependants = new Map<string, Set<string>>();
  readonly #rules = new Map<string, [Operation, Writes][]>();
  readonly #inspections = new WeakMap<Eye, Caller>();
  inspecting(eye: Eye): Caller | undefined { return this.#inspections.get(eye); }
  readonly #presses = new WeakMap<Gesture, string | { note: string } | undefined>();
  readonly #reachKeys = new WeakMap<Caller, { readonly req: string; readonly sum: string }>();
  reachRequest(caller: Caller): { readonly req: string; readonly sum: string } | undefined { return this.#reachKeys.get(caller); }
  press(plan?: string): Gesture {
    const press = Object.freeze({}) as Gesture;
    this.#presses.set(press, plan);
    return press;
  }
  readonly #store: Store;
  readonly #host: Host;
  readonly #session: string;
  readonly #work: Work;
  readonly #find: (name: string) => Collection | undefined;
  readonly #speak: Speak;
  readonly #enter: (owner: AbortSignal, caller: Caller, reach?: boolean) => Promise<void>;
  readonly #aliases = new Map<string, Operation>();
  readonly #homes = new Map<string, { readonly operation: Operation; readonly home: Home }>();
  readonly #owners = new Map<string, Home>();
  readonly #guards: Home[] = [];
  readonly #sightReads = new Set<string>();
  readonly #events = new Map<string, { event: Event<any>; home: Home }[]>();
  readonly #sharedGuards = new Map<string, Home>();
  readonly #running = new Map<string, { readonly operation: Operation; readonly sum: string; readonly done: Promise<Done<any>>; readonly run: AgentRun | undefined }>();
  readonly #report: (where: string, error: unknown, unheard?: Caller) => void;
  readonly #team: () => boolean;
  readonly #lentRuns = new Set<AgentRun>();
  readonly #sharedCreations = new Map<string, number[]>();
  readonly #pendingProposals = new Map<string, number>();

  constructor(store: Store, host: Host, work: Work, report: (where: string, error: unknown, unheard?: Caller) => void, find: (name: string) => Collection | undefined, speak: Speak, enter: (owner: AbortSignal, caller: Caller, reach?: boolean) => Promise<void>, team: () => boolean = () => true) {
    this.#speak = speak;
    this.#enter = enter;
    this.#find = find;
    this.#store = store;
    this.#host = host;
    this.#session = host.random(16);
    this.#work = work;
    this.#report = report;
    this.#team = team;
  }

  #isLent(of: Collection | undefined, row: Rec<AnyCollection> | undefined): boolean {
    if (!of?.lends || !row?.$.private) return false;
    return !this.#team() || row[of.lends] === true;
  }

  checkLent(run: AgentRun | undefined): void {
    if (!run || !run.shared || run.reads.signal.aborted || !run.lent.size) return;
    for (const entry of run.lent) {
      const cut = entry.indexOf("\0");
      const of = this.#find(entry.slice(0, cut));
      const id = entry.slice(cut + 1);
      const live = of && this.#store.has(of) ? this.#store.table(of).get(id) : undefined;
      if (!this.#isLent(of, live)) {
        run.reads.abort();
        return;
      }
    }
  }

  #recent(name: string, created?: number): number[] {
    const cutoff = this.#host.clock.now() - 86_400_000;
    const recent = (this.#sharedCreations.get(name) ?? []).filter(at => at > cutoff);
    if (created !== undefined && created > cutoff) recent.push(created);
    this.#sharedCreations.set(name, recent);
    return recent;
  }

  keepProposals() {
    const times = Array.from(this.#sharedCreations.keys(), name => [name, this.#recent(name)] as const).filter(([, at]) => at.length);
    return times.length ? { owner: this.#store.person, times } : undefined;
  }

  onChange(act?: Act): void {
    if (act?.proposal && act.do.length === 1 && act.do[0]?.made && act.device === this.#store.device &&
        act.by.person === this.#store.person && this.#store.privateAct(act.act) && this.#find(act.do[0].in)?.fromShared) {
      this.#recent(act.do[0].in, Date.parse(act.at));
    }
    for (const run of [...this.#lentRuns]) {
      this.checkLent(run);
      if (run.signal.aborted || run.reads.signal.aborted) this.#lentRuns.delete(run);
    }
  }

  async open(proposals?: ReturnType<Gate["keepProposals"]>): Promise<void> {
    if (proposals?.owner === this.#store.person) {
      for (const [name, times] of proposals.times) this.#sharedCreations.set(name, times);
    }
    await this.#store.load(questions);
    if ([...this.#homes.values()].some(({ operation }) => operation.does === "reach")) await this.#store.load(reaches);
  }

  add(home: Home, contract: Contract): void {
    for (const collection of contract.collections ?? []) this.#owners.set(collection.id, home);
    for (const setting of contract.settings ?? []) {
      if (setting.for === "device") {
        this.#deviceOnly.add("values/" + setting.id);
        this.#deviceOnly.add("locks/" + setting.id);
      }
      if (setting.agent === "may") this.#maySetting.add(setting.id);
    }
    if (PROTECTED_MODULES.has(contract.id) || contract.guards || contract.uses?.some(s => s.id === "agentEntry") || Object.values(contract.operations ?? {}).some(op => op.uses?.some(s => s.id === "agentEntry"))) this.#protectedModules.add(contract.id);
    for (const need of contract.needs ?? []) {
      const list = this.#dependants.get(need.id) ?? new Set<string>();
      list.add(contract.id);
      this.#dependants.set(need.id, list);
    }
    for (const operation of Object.values(contract.operations ?? {})) {
      if (this.#homes.has(operation.id)) throw new Error(`two operations are called ${operation.id}`);
      this.#homes.set(operation.id, { operation, home });
      if ("imports" in operation && operation.imports) {
        if (operation.agent !== "never" || operation.inNotes) throw new TypeError("an import needs a person in the window");
        if (operation.does === "write") for (const rule of operation.writes) {
          if (!contract.collections?.find(of => of.id === rule.in)?.oldRights) throw new TypeError(`${rule.in} must declare oldRights`);
        }
      } else if (operation.does === "write") for (const rule of operation.writes) {
        const rules = this.#rules.get(rule.in) ?? [];
        rules.push([operation, rule]);
        this.#rules.set(rule.in, rules);
      }
      for (const old of operation.replaces ?? []) {
        const id = old.split("/").at(-1)!;
        if (this.#aliases.has(id) && this.#aliases.get(id) !== operation) throw new Error(`two operations replace ${id}`);
        this.#aliases.set(id, operation);
      }
    }
    for (const event of contract.events ?? []) {
      const events = this.#events.get(event.of.id) ?? [];
      events.push({ event, home });
      this.#events.set(event.of.id, events);
    }
    if (contract.guards === true) this.#guards.push(home);
    if (contract.guards === "shared") for (const of of contract.collections ?? []) this.#sharedGuards.set(of.id, home);
  }

  named(name: string): Operation {
    return this.#homes.get(name)?.operation ?? unknownOperation(name);
  }

  #recorded(name: string): Operation | undefined {
    return this.#homes.get(name)?.operation ?? this.#aliases.get(name);
  }
  operations(): Operation[] { return [...this.#homes.values()].filter(({ home }) => home.on).map(({ operation }) => operation); }

  #available(caller: Pick<Caller, "by" | "via" | "noteStep" | "own">, operation: Operation): May {
    const { by, via, noteStep } = caller;
    if (!namedAuthor(by)) return no("invalid", "a named author is required", "需要有效的作者身份");
    const found = this.#homes.get(operation.id);
    if (found?.operation !== operation) return no("unknown", `there is no operation "${operation.id}"`, "找不到该操作");
    if (!found.home.on) return { ...no("off", `${operation.id} is switched off`, "模块未开启"), module: found.home.id };
    const missing = found.home.missing(operation);
    if (missing) return { yes: false, code: "off", says: missing };
    if (via === "note" && by.agent) return no("person-only", `${operation.id} is done by the person in the window, by nobody else`, "只有本人可以在窗口中操作");
    if (via === "note" && !noteStep && (operation.does === "read" || !operation.inNotes)) return no("not-allowed", `${operation.id} cannot be started from a note`, "笔记中不可触发此操作");
    if (via === "note" && operation.does !== "read" && operation.inNotes === false) return no("person-only", "Start this action directly in the window.", "请在窗口中直接执行此操作。");
    if (personOnly(operation, caller) && (by.agent || (via !== "window" && via !== "note"))) return no("person-only", `${operation.id} is done by the person in the window, by nobody else`, "只有本人可以在窗口中操作");
    return { yes: true };
  }

  #ownWrites(home: Home, operation: Operation): boolean {
    const steps = new Set([operation]);
    for (const step of steps) {
      const found = this.#homes.get(step.id);
      if (found?.home !== home || found.operation !== step || step.does !== "write" || !step.silent ||
        step.uses?.length || home.living?.doing.get(step.id)?.look || step.writes.some(rule => !home.ownsDevice(rule.in))) return false;
      for (const used of step.with ?? []) steps.add(used);
    }
    return true;
  }

  may(caller: Pick<Caller, "by" | "via"> & Partial<Caller>, operation: Operation, input?: unknown, changes?: readonly Change[], check?: "past" | "permission", visible?: Look): May {
    const { by, via, run, own, signal } = caller;
    const past = check === "past";
    if (via === "note" && signal?.aborted) return no("over", "This operation ended.", "本次操作已结束。");
    if (own && (signal?.aborted || own === "view" || !this.#ownWrites(own, operation))) return no("not-allowed", "Every step must be this module's silent device write without a look or service.", "每一步都必须是本模块在这台设备上的静默写入，且不能预读或调用服务。");
    if (run?.signal.aborted) return no("over", "the run is over", "本次运行已结束");
    const allowed = this.#available(caller, operation);
    if (!allowed.yes) return allowed;
    if (operation === switchModule && !own && typeof (input as any)?.module === "string" && this.#protectedModule((input as any).module, by) && (by.agent || (via !== "window" && via !== "note")))
      return no("person-only", `${operation.id} is done by the person in the window, by nobody else`, "只有本人可以在窗口中操作");
    let notice: Words | undefined;
    const owner = this.#homes.get(operation.id)?.home;
    const guards = owner?.living?.guard && !this.#guards.includes(owner) ? [...this.#guards, owner] : this.#guards;
    for (const home of guards) {
      if (!home.on) continue;
      const living = home.living;
      if (!living && operation.id === "runtime.switch-module" && (input as any)?.module === home.id && (input as any)?.on === false) continue;
      if (living) try {
        const asked = freeze({ by, via, operation, input, ...(changes ? { changes } : {}), ...(past && { past }) });
        if (living.guard) {
          const result = living.guard.may(asked, visible);
          if (result instanceof Promise) void result.catch(error => this.#report(home.id, error));
          if (result.yes === false) return result;
          if (result.yes === true && (result.notice === undefined || isWords(result.notice))) {
            notice ??= result.notice;
            continue;
          }
        }
      } catch (error) {
        if (error instanceof Refusal) return home === owner
          ? { yes: false, code: error.code, says: error.says }
          : no(error.reason, error.message, "没有权限");
        this.#report(home.id, error);
      }
      return no("forbidden", "rights cannot be checked", "无法检查权限");
    }
    if (run) for (const bound of run.bounds) {
      try {
        const result = bound(freeze({ operation, input, ...(changes && { changes }) }));
        if (result instanceof Promise) void result.catch(error => this.#report("agentEntry", error));
        if (result.yes === false) return result;
        if (result.yes === true && !run.signal.aborted && (result.notice === undefined || isWords(result.notice))) {
          notice ??= result.notice;
          continue;
        }
      } catch (error) { this.#report("agentEntry", error); }
      return no("not-allowed", "this run cannot do that", "本次运行不允许此操作");
    }
    this.checkLent(run);
    if (!check && run?.reads.signal.aborted && leaves(operation)) return { yes: false, code: "private", says: privateRunSays };
    return notice ? { yes: true, notice } : { yes: true };
  }

  #visible(by: By, of: AnyCollection, id: string): boolean {
    return (!by.agent || !of.personOnly) && this.#store.visible(by, id);
  }

  sees(by: By, of: Collection<any>, id: string, disabling?: string): boolean {
    if (!this.#visible(by, of, id)) return false;
    if (of === questions) {
      const key = questions.key.key.check(id);
      const row = key.ok && this.#store.lookUp.get(questions, key.value);
      if (!row || row.by.person !== by.person || (by.agent && by.agent.id !== row.by.agent?.id) || !this.#waits(row.plan.seal)) return false;
    }
    return this.#guards.every(home => !home.on || (!home.living && home.id === disabling) || this.#sight(home, by, of, id));
  }

  #sight(home: Home, by: By, of: Collection<any>, id: string, sharedAnswer?: Rec<any>): boolean {
    if (this.#sightDepth >= 4) return false;
    const guard = home.living?.guard;
    if (!guard) return false;
    this.#sightDepth++;
    const previous = this.#judging;
    this.#judging = home;
    try {
      const result: unknown = guard.sees(by, of, id, sharedAnswer);
      if (result instanceof Promise) void result.catch(() => this.#report(home.id, new Error("A visibility rule must answer synchronously")));
      return result === true;
    } catch (error) { if (!(error instanceof Refusal)) this.#report(home.id, new Error("A visibility rule failed")); return false; }
    finally { this.#judging = previous; this.#sightDepth--; }
  }

  answer(place: Opening["answer"]): Pick<AgentRun, "shared" | "reads" | "lent" | "created" | "omitted"> {
    const at = place?.at, asked = new Set(place?.asked);
    let tell = place?.omitted;
    return {
      shared: at !== "own-chat" && !(at && this.#store.privatePlace(at)),
      reads: new AbortController(),
      lent: new Set(),
      created: new Map(),
      omitted: (id, title) => {
        if (!tell || !asked.has(id) && !(typeof title === "string" && asked.has(title))) return;
        const show = tell;
        tell = undefined;
        try {
          show({ en: "Someone else may read this answer later, so it leaves out private material. To include it, ask in your own chat or in a private note.", zh: "以后可能有其他人看到这条回复，因此这里不包含私密内容。如需引用私密内容，请在自己的对话或私密笔记中提问。" });
        } catch (error) { this.#report("agentEntry", error); }
      },
    };
  }

  moduleReads(turns: () => Iterable<Caller>) {
    const observe: NonNullable<Caller["observe"]> = (name, id, scope) => {
      if (this.#deciding) return this.#deciding.observe?.(name, id, scope);
      let hidden = false, external = false;
      for (const turn of turns()) {
        if (turn.own) continue;
        if (!turn.run) {
          if (name === privateContent && (turn.by.agent || turn.by.person !== this.#store.person) || turn.observe?.(name, id, scope) === false) hidden = true;
        } else if (this.#private(name, id, turn.run, scope)) {
          if (scope || turn.run.shared) hidden = true;
          else external ||= !!turn.external;
        }
      }
      if (external) throw privateRun();
      if (hidden) return false;
    };
    const follow: typeof observe = (name, id) => {
      if (this.#deciding) return this.#deciding.observe?.(name, id);
      for (const turn of turns()) if (!turn.own && !turn.run) turn.observe?.(name, id);
    };
    const newest: Context["newest"] = (of, scope) => {
      const active = this.#deciding ? [this.#deciding] : turns();
      for (const turn of active) if (turn.run?.shared) {
        return this.#sharedGuard(of.id) ? undefined : this.#store.table(of).newest("shared");
      }
      const last = this.#store.table(of).newest(scope);
      if (!scope && last) for (const turn of active) {
        if (turn.run && this.#private("ops", last.act, turn.run) && turn.external) throw privateRun();
      }
      return last;
    };
    return { observe, follow, newest };
  }

  look(by: By, signal: AbortSignal, observe?: Caller["observe"], owns?: (of: AnyCollection) => boolean, source?: "internal" | Home): Look & Archive {
    const store = this.#store, { lookUp, archive } = store;
    const openRules = (name: string) => this.#openRules([{ in: name }]);
    const allowed = (of: AnyCollection, id: string, scope?: "shared") => {
      if (signal.aborted) return false;
      if (source && source === this.#judging) return this.#visible(by, of, id);
      if (observe?.(of.id, id, scope) === false) return false;
      return source === "internal" ? this.#visible(by, of, id) : this.sees(by, of, id);
    };
    const readPrivate = () => !signal.aborted && by.person === this.#store.person && (observe ? observe(privateContent) !== false : !by.agent);
    const metadata = (of: AnyCollection, id: string) => allowed(of, id) &&
      (source === "internal" || !this.#store.privateRecord(id) || readPrivate());
    const sees = (name: string, id: string, personal: boolean) => {
      if (!personal && this.#store.privateRecord(id)) return false;
      const of = this.#find(name);
      return !!of && allowed(of, id) && (source !== "internal" || this.sees(by, of, id));
    };
    return {
      by,
      readPrivate,
      past: async ask => {
        observe?.("*");
        const personal = !by.agent && readPrivate();
        const opened = new Set<string>(), records = ask.records && new Set(ask.records);
        const wanted = (id: string) => !records || records.has(id);
        const page = await this.#store.past(ask, personal, async targets => {
          const cold = [];
          for (const [name] of targets) if (!opened.has(name)) {
            cold.push({ in: name });
            opened.add(name);
          }
          if (cold.length) await this.#openRules(cold);
          return targets.some(([name, id]) => wanted(id) && sees(name, id, personal));
        });
        await this.#openRules(page.acts.flatMap(one => one.act.do));
        const acts = page.acts.flatMap(({ act, fresh, stamp }) => {
          if (!personal && this.#store.privateEvent(act)) return [];
          const changes = act.do.filter(change => sees(change.in, change.id, personal));
          if (!changes.some(change => wanted(change.id))) return [];
          const { v, n, at, by, device, via, op } = act;
          const shown = changes.length === act.do.length && !act.undoes ? act
            : { v, act: act.act, n, at, by, device, via, op, do: changes, ...act.undoes && { undoes: act.undoes } };
          return [{
            act: shown, fresh, stamp, happened: changes.flatMap(change => (this.#events.get(change.in) ?? [])
              .filter(({ home, event }) => home.on && matches(event, change)).map(({ event }) => ({ event, change }))),
          }];
        });
        return { acts, arrived: page.arrived, since: page.since, next: page.more && acts.length ? position(acts.at(-1)!.act) : null };
      },
      async *recordHistory(of, id) {
        const name = of.id, personal = !by.agent && readPrivate();
        const visible = () => sees(name, id, personal) && (!personal || readPrivate());
        await openRules(name);
        if (of.place === "device" || !visible()) {
          yield { changes: [], coverage: "incomplete" };
          return;
        }
        const batches = store.pastBatches({ records: [id], most: 100 }, personal,
          targets => targets.some(([collection, key]) => collection === name && key === id));
        let partial = false;
        for await (const page of batches) {
          await openRules(name);
          if (!visible()) {
            yield { changes: [], coverage: "incomplete" };
            return;
          }
          const changes = page.acts.flatMap(({ act, stamp }) => {
            const matches = !personal && store.privateEvent(act) ? [] : act.do.filter(c => c.in === name && c.id === id);
            if (!matches.length || matches.some(c => c.redacted)) partial = true;
            return matches.map(change => ({ stamp, change }));
          });
          yield { changes, coverage: page.more ? "more" : partial || page.since() ? "incomplete" : "complete" };
        }
      },
      said: async (of, id, field) => {
        const personal = !by.agent && readPrivate();
        if (!personal && this.#store.privateRecord(id) || !allowed(of, id)) return null;
        const found = await this.#store.said(of, id, field);
        if (!found) return null;
        const chain = [...found.chain.values()];
        await this.#openRules(chain.flatMap(one => one.do));
        if (chain.some(one => !personal && this.#store.privateEvent(one) || !one.do.every(c => sees(c.in, c.id, personal)))) return null;
        if (this.#store.table(of).standing(id, field)?.stamp.act !== found.stamp.act) return null;
        const { act, words } = found;
        return { act: act.act, did: act.op, by: act.by, at: act.at, device: act.device, words };
      },
      travel: act => {
        if (this.#store.privateAct(act) && (by.person !== this.#store.person || observe?.("ops", act) === false)) return archive.travel("");
        return archive.travel(act);
      },
      asOf: async (of, id, act) => {
        const row = allowed(of, id) ? await archive.asOf(of, id, act) : undefined;
        return allowed(of, id) ? row : undefined;
      },
      deleted: (of, id) => owns?.(of) && allowed(of, id) ? lookUp.deleted(of, id) : undefined,
      deletedOf: function* (of) {
        if (signal.aborted || !owns?.(of)) return;
        observe?.(of.id);
        const key = Object.keys(of.key)[0]!;
        for (const row of lookUp.deletedOf(of)) if (allowed(of, (row as Record<string, string>)[key]!)) yield row;
      },
      nameOf: key => this.#store.nameOf(key, allowed),
      get: (of, id) => allowed(of, id) ? lookUp.get(of, id) : undefined,
      all: function* (of, scope) {
        observe?.(of.id);
        const key = Object.keys(of.key ?? {})[0] ?? "id";
        for (const row of lookUp.all(of, scope)) if (allowed(of, (row as Record<string, any>)[key], scope)) yield row;
      },
      fate: (of, id) => metadata(of, id) ? lookUp.fate(of, id) : "unknown",
      wrote: (of, id, field, member) => metadata(of, id) ? lookUp.wrote(of, id, field, member) : null,
      text: async (of, id, field) => {
        if (!allowed(of, id) || lookUp.fate(of, id) === "unknown") throw privateRead();
        const value = await archive.text(of, id, field);
        if (!allowed(of, id)) throw privateRead();
        return value;
      },
      texts: async (of, ids, field) => {
        const found = await archive.texts(of, ids.filter(id => allowed(of, id)), field);
        return new Map([...found].filter(([id]) => allowed(of, id)));
      },
    };
  }

  #sharedGuard(name: string): Home | undefined {
    const home = this.#sharedGuards.get(name);
    if (home && (!home.on || !home.living?.guard || home.living.signal.aborted)) throw new Refusal("off", {
      en: "Orbit cannot check what may be shared yet.",
      zh: "Orbit 暂时无法核实哪些内容可以共享。",
    }, { module: home.id });
    return home;
  }

  #private(name: string | typeof privateContent, id?: string, run?: AgentRun, scope?: "shared"): boolean {
    if (name === privateContent) {
      if (run && !run.shared) run.reads.abort();
      return true;
    }
    const owner = run ? this.#sharedGuard(name) : undefined;
    if (!id) return false;
    const of = run || name === questions.id ? this.#find(name) : undefined;
    const table = of && this.#store.has(of) ? this.#store.table(of) : undefined;
    const row = table?.get(id) ?? table?.deleted(id);
    const plan = of === questions && (row?.plan as Plan | undefined)?.private;
    if (!plan && !row?.$.private && !this.#store.privateRecord(id) && !(name === "ops" && this.#store.privateAct(id))) {
      if (!owner || !run || !row || !of || this.#sight(owner, run.by, of, id, row)) return false;
    }
    if (scope === "shared") return true;
    if (run?.shared && of?.lends && id && this.#store.visible(run.by, id)) {
      const live = table?.get(id);
      if (this.#isLent(of, live)) {
        run.lent.add(of.id + "\0" + id);
        if (!run.signal.aborted && !run.reads.signal.aborted && !this.#lentRuns.has(run)) {
          this.#lentRuns.add(run);
          const drop = () => this.#lentRuns.delete(run);
          run.signal.addEventListener("abort", drop, { once: true });
          run.reads.signal.addEventListener("abort", drop, { once: true });
        }
        return false;
      }
    }
    if (run?.shared) {
      if (row) run.omitted(id, of?.shownAs && row[of.shownAs]);
    } else run?.reads.abort();
    return true;
  }

  readonly #inPrivate = new WeakSet<Caller>();
  confine(caller: Caller, readers: "private" | "shared" | "unknown"): void {
    const { run, cause } = caller;
    if (readers !== "private" && this.#store.privateEvent(cause)) throw privateEvent();
    if (readers === "private" ? run?.shared : run?.reads.signal.aborted) throw privateRun();
    if (readers === "private") this.#inPrivate.add(caller);
  }

  #sharedCreateCollection(caller: Caller, operation: Operation, changes: readonly Change[], key?: string): Collection | undefined {
    const { run } = caller;
    if (!run?.shared || run.reads.signal.aborted || operation.does !== "write" || changes.length !== 1) return undefined;
    const change = changes[0]!;
    const of = this.#find(change.in);
    if (!of?.fromShared || of.place === "device" || !change.made || !personal.has(change)) return undefined;
    if (of.lends && change.set[of.lends] === true) return undefined;
    if (caller.by.person !== this.#store.person) return undefined;
    if (key && !changes.length) return undefined;
    return of;
  }

  #protect(caller: Caller, operation: Operation, changes: readonly Change[], key?: string): string | undefined {
    const { run } = caller;
    if (!run) return;
    this.checkLent(run);
    const allowedShared = this.#sharedCreateCollection(caller, operation, changes, key);
    if (allowedShared) {
      const limits = allowedShared.fromShared!;
      const runCount = run.created.get(allowedShared.id) ?? 0;
      const count = this.#recent(allowedShared.id).length + (this.#pendingProposals.get(allowedShared.id) ?? 0);
      if (runCount >= limits.perRun || count >= limits.perDay) {
        throw new Refusal("too-many", {
          en: "This run has reached the limit for private proposals.",
          zh: "本次运行已达到私密提议的数量上限。",
        });
      }
      return allowedShared.id;
    }
    if (!run.reads.signal.aborted && !changes.some(c => this.#private(c.in, c.id, run))) return;
    if (run.shared || leaves(operation) || operation.does === "write" && key && !changes.length ||
      changes.some(c => this.#find(c.in)?.place === "device" || !personal.has(c) && !this.#store.privateRecord(c.id))) throw privateRun();
    return undefined;
  }

  async #propose(name: string, run: AgentRun, commit: () => Promise<Act>): Promise<Act> {
    this.#pendingProposals.set(name, (this.#pendingProposals.get(name) ?? 0) + 1);
    run.created.set(name, (run.created.get(name) ?? 0) + 1);
    try { return await commit(); }
    catch (error) {
      run.created.set(name, run.created.get(name)! - 1);
      throw error;
    } finally {
      const left = this.#pendingProposals.get(name)! - 1;
      if (left) this.#pendingProposals.set(name, left);
      else this.#pendingProposals.delete(name);
    }
  }

  #protectedModule(id: string, by: By): boolean {
    const seen = new Set<string>([id]);
    for (const current of seen) {
      if (this.#protectedModules.has(current) || PROTECTED_MODULES.has(current) || by.agent?.id === current) return true;
      for (const next of this.#dependants.get(current) ?? []) seen.add(next);
    }
    return false;
  }

  #effects(caller: Caller, invoked: Map<Operation, unknown[]>, changes: readonly Change[], reversing: Act | undefined, pressed: boolean, hasSeen: (name: string, key: string) => boolean, visible?: Look, onNotice?: (words: Words) => void): boolean {
    const personal = !caller.by.agent && (caller.via === "window" || caller.via === "note");
    const outer = invoked.keys().next().value;
    let asks = this.#team() && changes.some(c => c.in === settings.id && !c.id.includes("@"));
    const need = (op: Operation, input?: unknown, reversed = false) => {
      const note = allow(reversed ? this.#available(caller, op) : this.may(op === outer ? caller : stepCaller(caller), op, input, changes, undefined, visible));
      if (note) onNotice?.(note);
      if (op.agent === "asks") asks = true;
      if (personOnly(op, caller) && !pressed) throw new Refusal("person-only", "a personal confirmation is required");
    };
    const choosing = invoked.has(resolveConflict), special = !!reversing || choosing;
    const toggle = invoked.get(switchModule)?.[0] as { module: string; on: boolean } | undefined;
    if (toggle && !caller.own && this.#protectedModule(toggle.module, caller.by) && (!personal || !pressed)) throw new Refusal("person-only", "a personal confirmation is required");
    const checkConfig = (path: string) => {
      const cut = path.indexOf("/");
      if (cut < 0) return;
      const f = path.slice(0, cut), k = path.slice(cut + 1);
      if (f !== "values" && f !== "locks") return;
      if (f === "values" && k.startsWith("on.")) { if (!caller.own && this.#protectedModule(k.slice(3), caller.by) && (!personal || !pressed)) throw new Refusal("person-only", "a personal confirmation is required"); }
      else if (settingAsks(f, k, this.#maySetting)) asks = true;
    };
    const disabling = toggle?.on === false ? toggle.module : undefined;
    for (const change of changes) {
      const of = this.#find(change.in);
      if (!of) throw privateRead();
      if (of.lends && change.set[of.lends] === true) {
        if (reversing || !personal || !pressed || caller.by.person !== this.#store.person || caller.importing || change.old !== undefined) {
          throw new Refusal("person-only", {
            en: "Only the owner pressing in the window can lend a private record.",
            zh: "只有本人在窗口中亲自确认，才能出借私密记录。",
          });
        }
      }
      const old = change.old;
      if (change.made && (!old || !this.#store.table(of).rows.has(change.id))) continue;
      if (this.sees(caller.by, of, change.id, disabling)) continue;
      if (!old || special || !caller.importing || !pressed || !personal || invoked.size !== 1 ||
          outer?.does !== "write" || !("imports" in outer) || !outer.imports || outer.agent !== "never" ||
          !outer.writes.some(rule => rule.in === change.in) || this.#store.privateRecord(change.id)) throw privateRead();
      const prior = this.#store.table(of).history(change.id, old.from).at(-1);
      if (!prior || prior.stamp.device !== this.#store.device || !same(prior.stamp.by, caller.by) ||
          !old.by || !same(prior.origin.by, old.by) || !same(prior.origin.made, old.made) ||
          prior.origin.place !== old.place || prior.origin.edition !== old.edition) throw privateRead();
    }
    for (const [op, inputs] of invoked) for (const input of inputs) need(op, input, invoked.has(undo) && op !== undo);
    if (!special) for (const op of invoked.keys()) if (op.does === "write" && "imports" in op && op.imports) {
      if (invoked.size !== 1 || changes.some(c => !c.old || !op.writes.some(rule => rule.in === c.in))) throw new Refusal("forbidden", "only the declared old records may be taken over");
      return asks;
    }
    for (const change of changes) {
      const of = this.#find(change.in)!;
      const rules = this.#rules.get(change.in) ?? [], direct = rules.filter(([op]) => invoked.has(op));
      const allowed = (ok: boolean, path: string) => {
        if (!ok) throw new Refusal("forbidden", `cannot write ${change.in}.${path}`);
      };
      if (change.made) allowed(direct.some(([, rule]) => rule.create), "create");
      const requireOne = (options: typeof rules) => {
        const choices = options.map(([op]) => op);
        const open = choices.length < 2 ? choices : choices.filter(op => this.#available(op === outer ? caller : stepCaller(caller), op).yes);
        const eligible = open.length ? open : choices;
        const first = eligible.find(op => op.agent === "may") ?? eligible.find(op => op.agent === "asks") ?? eligible[0];
        const best = eligible.find(op => op.agent === first?.agent && invoked.has(op)) ?? first;
        if (best && (!invoked.has(best) || invoked.has(undo))) need(best);
      };
      for (const [path, value] of Object.entries(change.set)) {
        const field = path.startsWith(ORDER) ? path.slice(ORDER.length) : path.split("/")[0]!;
        if (of === settings && value !== null && this.#deviceOnly.has(path)) throw new Refusal("invalid", "this setting belongs only on this device");
        if (of === settings || of === deviceSettings) {
          if (field === GONE) { for (const p of reversing?.do ?? []) if (p.in === change.in && p.id === change.id) for (const k of Object.keys(p.set)) checkConfig(k); }
          else checkConfig(path);
        }
        if (!change.old && of.fields[field]?.merges === "persons" && path !== field + "/" + caller.by.person) throw new Refusal("not-allowed", "only the author changes this entry");
        const permits = (rule: Writes, v: unknown, creating = false) => field === GONE ? !!rule.delete || (v === null && !!rule.restore) :
          Object.hasOwn(rule.only ?? {}, field) ? rule.only![field]!.some(item => same(item, v)) : creating || !!rule.fields?.includes(field);
        const matching = (v: unknown) => rules.filter(([, rule]) => permits(rule, v));
        const writers = direct.filter(([, rule]) => (!change.made || rule.create) && permits(rule, value, !!change.made));
        if (special) {
          const choices = matching(value);
          if (field === GONE && !choices.length) {
            const own = reversing?.by.person === caller.by.person && reversing.do.find(c => c.in === change.in && c.id === change.id);
            allowed(!!own && direct.some(([, rule]) => !!own.made && !!rule.create || own.set[GONE] === null && !!rule.restore), path);
          }
          requireOne(choices);
        } else {
          allowed(writers.length > 0, path);
          if (change.made && !personal && value !== null && value !== false && value !== "" && !(Array.isArray(value) && !value.length)) requireOne(matching(value));
        }
        if ((personal && !choosing) || change.made || field === GONE) continue;
        const heads = this.#store.table(of).heads(change.id, path);
        for (const head of heads) {
          if (choosing && same(head.value, value)) continue;
          const previous = matching(head.value);
          const protectedValue = previous.length && previous.every(([op]) => personOnly(op, caller));
          if (!choosing && !protectedValue) continue;
          const candidates = choosing && matching(value).length ? rules : special ? matching(value) : writers;
          const takes = candidates.filter(([, rule]) => rule.takes?.[field]?.some(item => same(item, head.value)));
          if (!personal && protectedValue && !takes.length) throw new Refusal("person-only", `only a person may replace ${change.in}.${path}`);
          requireOne(takes);
        }
        if (caller.by.agent && !of.quiet?.includes(field) && heads.some(head => !head.stamp.by?.agent) && !hasSeen(of.id, change.id)) {
          const clears = value === null && Object.hasOwn(of.countsFor ?? {}, field) &&
            writers.some(([, rule]) => rule.only?.[field]?.length === 1 && rule.only[field]![0] === null);
          if (!clears) throw new Refusal("unseen", "review the person's change before replacing it", { in: of.id, id: change.id, field });
        }
      }
    }
    return asks;
  }

  changesSight(name: string): boolean { return this.#sightReads.has(name); }

  async openForSight(of: AnyCollection) {
    await this.#store.load(of);
    const opened = this.#openRules([{ in: of.id }], true);
    if (opened) { await opened; this.#store.refresh(); }
  }

  #openRules(changes: readonly Pick<Change, "in">[], warming = false) {
    if (!this.#guards.length || !changes.length) return;
    const cold = new Set<AnyCollection>();
    for (const name of new Set(changes.map(c => c.in))) {
      const of = this.#find(name);
      if (!of) continue;
      if (!this.#store.has(of)) cold.add(of);
      for (const home of this.#guards) if (home.on) try {
        const guard = home.living?.guard;
        if (!guard?.reads) continue;
        const reads: unknown = guard.reads(of, warming ? true : undefined);
        if (reads instanceof Promise) void reads.catch(error => this.#report(home.id, error));
        if (!Array.isArray(reads)) throw new Error("access reads must be a list");
        for (const read of reads) {
          if (!read || this.#find(read.id) !== read) throw new Error("unknown collection in access rule");
          if (warming) this.#sightReads.add(read.id);
          if (!this.#store.has(read)) cold.add(read);
        }
      } catch (error) {
        this.#report(home.id, error);
        if (!warming) throw new Refusal("forbidden", { en: "rights cannot be checked", zh: "无法检查权限" });
      }
    }
    if (cold.size) return Promise.all([...cold].map(of => this.#store.load(of)));
  }

  async #visibleAct(caller: Caller, id: ActId | DeviceAnswer): Promise<Act | DeviceAnswer | undefined> {
    if (typeof id === "string" && this.#store.privateAct(id)) {
      if (caller.by.person !== this.#store.person || caller.run?.shared) return undefined;
      caller.run?.reads.abort();
      if (caller.external) throw privateRun();
    }
    const act = typeof id === "string" ? await this.#store.log.find(id) : id;
    if (!act) return undefined;
    const targets = "targets" in act ? act.targets : act.do;
    if (caller.run) for (const change of targets) {
      const of = this.#find(change.in);
      if (of && !this.#store.has(of)) await this.#store.load(of);
      if (this.#private(change.in, change.id, caller.run)) {
        if (caller.run.shared) return undefined;
        if (caller.external) throw privateRun();
      }
    }
    return act;
  }
  async #access(caller: Caller, operation: Operation, id: ActId | DeviceAnswer, input?: unknown): Promise<boolean> {
    const act = await this.#visibleAct(caller, id);
    if (!act) return false;
    if (operation.id !== "ops.undo" ? operation.id !== act.op : !("undoes" in act && act.undoes)) return false;
    const targets = "targets" in act ? act.targets : act.do;
    await this.#openRules(targets);
    const effective = operation === undo ? undo : this.#recorded(act.op) ?? unknownOperation(act.op);
    if (!this.may(caller, effective, input, "do" in act ? act.do : undefined, "past").yes || (operation !== effective && !this.may(caller, operation, input, undefined, "past").yes)) throw new Refusal("not-allowed", "this answer is private");
    if (this.#guards.length) for (const change of targets) {
      const of = this.#find(change.in);
      if (!of || !this.sees(caller.by, of, change.id)) throw new Refusal("not-allowed", "this answer is private");
    }
    return true;
  }

  async became<O>(caller: Caller, operation: Operation<any, O, any>, token: string): Promise<Outcome<O>> {
    if (caller.signal.aborted) throw new Refusal("over", "the callback is over");
    if (caller.own) throw new Refusal("not-allowed", "a module cannot look up past calls");
    if (!namedAuthor(caller.by)) throw new Refusal("invalid", "a named author is required");
    if (caller.run) allow(this.may(caller, operation, undefined, undefined, "past"));
    if (!this.#store.ready) await this.#store.look();
    await this.#store.indexAnswers();
    const key = await request(this.#store, caller.by, token), had = this.#store.keys.get(key), device = this.#store.deviceAnswers.get(key);
    if (caller.run?.signal.aborted) throw new Refusal("over", "the run is over");
    const running = this.#running.get(key);
    if (running?.operation === operation) return { is: caller.run?.shared && running.run && !running.run.shared ? "never" : "uncertain" };
    if (device && await this.#access(caller, operation, device)) return { is: "done", out: device.out as O, act: null };
    const local = operation.does === "reach" && this.#store.has(reaches) ? this.#store.lookUp.get(reaches, key) : undefined;
    if (local && local.op === operation.id && (!local.answer || !had?.act)) return { is: "uncertain" };
    if (!had?.act || !await this.#access(caller, operation, had.act)) return { is: "never" };
    if (operation.does === "reach" && !local) throw new Refusal("not-allowed", "the answer stayed on the other device");
    return { is: "done", out: local ? JSON.parse(local.answer).out : had.out, act: had.act };
  }

  ended: ((value: OperationEnd) => void) | undefined;

  call<I, O, P>(operation: Operation<I, O, P>, input: I, caller: Caller, options: Options = {}): Call<O, P> {
    const run = caller.run, until = caller.own ? caller.signal : run?.signal;
    if (run && leaves(operation)) caller = { ...caller, external: true };
    const call = new Call<O, P>(until && options.signal ? AbortSignal.any([until, options.signal]) : until ?? options.signal, String(++this.#next));
    const release = this.#work.hold(operation.id);
    const ended = caller.observing ? undefined : this.ended, start = ended ? this.#host.clock.now() : 0;
    const work = this.#once<O>(operation, input, caller, { ...options }, call);
    if (ended && this.#homes.get(operation.id)?.operation === operation) {
      const who = caller.own ? "module" : caller.by.agent || ["agent", "mcp", "another-device"].includes(caller.via) ? "agent" : caller.via === "automatic" ? "automatic" : "person";
      const finish = (result: "done" | "failed", error?: unknown) => {
        const row = { op: operation.id, who, ms: Math.max(0, this.#host.clock.now() - start) } as const;
        if (error instanceof Refusal && error.code !== "failed") {
          const known = (reasons as readonly string[]).includes(error.code) || Object.hasOwn(operation.refuses ?? {}, error.code);
          ended({ ...row, result: "refused", code: known ? error.code : "unknown" });
        } else ended({ ...row, result });
      };
      void work.then(() => finish("done"), error => finish("failed", error));
    }
    return call.run(work.finally(release), error => this.#report(operation.id, error, caller));
  }

  async #once<O>(operation: Operation, given: unknown, caller: Caller, options: Options, call: Call<O, any>): Promise<Done<O>> {
    if (caller.signal.aborted) throw new Refusal("over", "the callback is over");
    if (caller.own && options.key) throw new Refusal("not-allowed", "a module cannot use a personal request key");
    this.outside();
    const found = this.#homes.get(operation.id);
    if (found?.operation !== operation) throw new Refusal("unknown", `there is no operation "${operation.id}"`);
    if (leaves(operation) && this.#store.privateEvent(caller.cause)) throw privateEvent();
    requirePlan(operation, options);
    if (options.plan !== undefined) {
      const [at, , owner] = typeof options.plan === "string" ? options.plan.split(".") : [];
      if (owner !== (caller.run?.id ?? this.#session) || expired(Number(at), this.#host.clock.now())) throw changedPlan();
    }
    if ((caller.hops ?? 0) >= HOPS) throw new Refusal("loop", `${HOPS} automatic steps followed each other; the chain ends here`);
    const input = freeze(operation.input.check(given, ""));
    const firstNotice = allow(this.may(caller, operation, input));
    if (options.press && !this.#presses.has(options.press)) throw new Refusal("person-only", "this click is not valid");
    const binding = options.press && this.#presses.get(options.press);
    const pressed = options.press ? typeof binding !== "string" && this.#presses.delete(options.press) &&
      (!binding || (caller.via === "note" && !options.dry && options.plan === binding.note)) :
      !!caller.importing && operation.does === "write" && "imports" in operation && !!operation.imports;
    if ("imports" in operation && operation.imports && caller.by.person !== this.#store.person) throw privateRead();
    const protectedSwitch = operation === switchModule && !caller.own && this.#protectedModule((input as { module: string }).module, caller.by);
    if (!pressed && (caller.via === "note" && !caller.noteStep || ((personOnly(operation, caller) || protectedSwitch) && (!options.dry || "imports" in operation && operation.imports)))) throw new Refusal("person-only", "a personal confirmation is required");
    if (operation === resolveConflict && !options.expect) throw new Refusal("unseen", "review the alternatives first");
    const seal = !options.dry && operation.does !== "read" ? options.plan : undefined;
    const request = seal ? [operation.id, caller.by, caller.via, caller.cause?.act, !!caller.own, input, options.key, options.expect, pressed] : undefined;
    const pending = seal && this.#confirming.get(seal);
    if (pending) {
      if (!same(pending.request, request)) throw changedPlan();
      const answer = await pending.done;
      if (call.stopped) throw new Refusal("cancelled", "stopped");
      return answer;
    }
    const done = this.#dispatch<O>(found.home, operation, input, caller, options, call, pressed)
      .then(result => firstNotice && !result.notice ? { ...result, notice: firstNotice } : result);
    if (!seal || !request) return done;
    this.#confirming.set(seal, { request, done });
    try { return await done; } finally { this.#confirming.delete(seal); }
  }

  async #dispatch<O>(home: Home, operation: Operation, input: unknown, caller: Caller, options: Options, call: Call<O, any>, pressed: boolean): Promise<Done<O>> {
    if (!this.#store.ready && (operation.does === "write" || options.key)) await this.#store.look();
    if (!options.key) return this.#run(home, operation, input, caller, options, call, undefined, undefined, pressed);

    const [key, sum] = await Promise.all([request(this.#store, caller.by, options.key), this.#store.hash(operation.shown ? [operation.id, input, options.plan ?? null] : [operation.id, input]), this.#store.indexAnswers()]);
    if (operation.does === "read") return this.#run(home, operation, input, caller, options, call, key, sum, pressed);
    if (caller.skipped?.has(key)) return { out: undefined as O, again: true };
    const differs = (): never => { throw new Refusal("reused", "this key was used for another call", { key: options.key }); };
    const unavailable = (): never => { throw new Refusal("missing", "the saved answer is not available"); };
    const replay = async (done: Done<O>): Promise<Done<O>> => {
      const saved = done.act ?? this.#store.deviceAnswers.get(key);
      if (saved && !await this.#access(caller, operation, saved, input)) unavailable();
      if (call.stopped) throw new Refusal("cancelled", "stopped");
      return { ...done, again: true, ...(options.dry ? { would: [] } : {}) };
    };
    for (let before; (before = this.#running.get(key));) {
      const restricted = caller.run?.shared && before.run && !before.run.shared;
      if (restricted && before.run?.reads.signal.aborted) unavailable();
      if (!restricted && before.sum !== sum) differs();
      let done;
      try { done = await before.done; } catch (error) { if (call.stopped) throw error; continue; }
      if (caller.run) {
        if (before.run?.reads.signal.aborted) {
          if (caller.run.shared) unavailable();
          caller.run.reads.abort();
        }
        if (!done.act) allow(this.may(caller, operation, input, [], "past"));
      }
      const result = await replay(done);
      if (before.sum !== sum) differs();
      return result;
    }
    const had = this.#store.keys.get(key), device = this.#store.deviceAnswers.get(key);
    if ((had && had.sum !== sum) || (device && device.sum !== sum)) {
      const saved = had?.act ?? device;
      if (saved && caller.run && !await this.#visibleAct(caller, saved)) unavailable();
      differs();
    }
    if (device) return replay({ out: device.out as O });
    if (this.#store.has(reaches)) {
      const local = this.#store.lookUp.get(reaches, key);
      if (local && (local.sum !== sum || local.op !== operation.id)) differs();
      const resumes = operation.does === "reach" && operation.resumes && !had;
      if (local && (!local.answer || !had) && !resumes) throw new Refusal("uncertain", "this call may have been sent; check before trying again");
      if (had && operation.does === "reach") {
        if (!local) throw new Refusal("not-allowed", "the answer stayed on the other device");
        return replay({ out: JSON.parse(local.answer).out as O, act: had.act });
      }
    }
    if (had) return replay({ out: had.out as O, act: had.act });
    const done = this.#run<O>(home, operation, input, caller, options, call, key, sum, pressed);
    if (options.dry) return done;
    this.#running.set(key, { operation, sum, done, run: caller.run });
    try { return await done; } finally { this.#running.delete(key); }
  }

  async #run<O>(home: Home, operation: Operation, input: unknown, caller: Caller, options: Options, call: Call<O, any>, key?: string, sum?: string, pressed = false, shared = caller.run?.shared ?? false): Promise<Done<O>> {
    const { by, via, cause } = caller;
    const stopped = (): void => {
      if (caller.run?.signal.aborted) throw new Refusal("over", "the run is over");
      if (call.stopped) throw new Refusal("cancelled", "cancelled; nothing was changed");
    };
    for (const used of operation.with ?? []) {
      const other = this.#homes.get(used.id)?.home;
      if (other?.on && !other.living) await other.start();
    }
    const living = home.living ?? await home.start(), doing = living.doing.get(operation.id)!;
    let taken = false;
    const press = !options.dry && pressed && options.press ? {
      owner: home.id, operation: operation.id,
      take() { if (taken) return false; taken = true; return true; },
    } : undefined;
    stopped();
    if (caller.own || caller.run && !doing.look) allow(this.may(caller, operation, input));
    const step = <T>(work: () => T): T => {
      try { return work(); } catch (error) {
        if (error instanceof Refusal) throw error;
        this.#report(operation.id, error, caller.observing ? caller : undefined);
        if (shared) separate();
        throw new Refusal("failed", error instanceof Error ? error.message : String(error));
      }
    };
    let readPrivate = false;
    const observe: NonNullable<Caller["observe"]> = (of, id, scope) => {
      if (of === privateContent && by.agent && !caller.run) return false;
      if (this.#private(of, id, caller.run, scope)) {
        if (scope || shared) return false;
        readPrivate = true;
        if (caller.external) throw privateRun();
      }
      return caller.observe?.(of, id, scope);
    };
    const resolving = operation === resolveConflict;
    if (resolving || operation === stopWaiting) {
      const { of, key } = input as { of: string; key: string }, collection = this.#find(of);
      if (!collection) throw privateRead();
      if (resolving) await this.#owners.get(of)?.start();
      await this.#openRules([{ in: of }]);
      if (!this.sees(by, collection, key) || observe(of, key) === false) throw privateRead();
    }
    const stillOn = (owner: Home, instance: Living) => {
      if (owner.living !== instance || instance.signal.aborted) throw new Refusal("off", `"${owner.id}" was switched off`, { module: owner.id });
    };
    const inspect = async (owner: Home, instance: Living, look: NonNullable<Doing["look"]>, value: unknown, used?: Operation) => {
      const signal = AbortSignal.any(used ? [call.signal, living.signal, instance.signal] : [call.signal, instance.signal]);
      let last = this.#host.clock.now(), seen: unknown;
      try {
        seen = await this.#work.limit(60_000, signal, async turn => {
          const active = { ...caller, observe, signal: turn, pressed: press };
          await this.#enter(instance.signal, active);
          stopped();
          if (used) {
            stillOn(home, living);
            stillOn(owner, instance);
          }
          allow(this.may(caller, operation, input));
          if (used) allow(this.may(stepCaller(caller), used, value));
          const eye = Object.freeze({ signal: turn, ...this.look(by, turn, observe, of => owner.owns(of)), may: (other: Operation) => this.may(caller, other) });
          this.#inspections.set(eye, active);
          return this.#look(look(value, eye), call, () => { last = this.#host.clock.now(); });
        }, () => last);
      }
      catch (error) {
        stopped();
        if (used) stillOn(home, living);
        if (instance.signal.aborted) throw new Refusal("off", `"${owner.id}" was switched off`);
        step(() => { throw error; });
      }
      stopped();
      stillOn(owner, instance);
      return seen;
    };
    const seen = doing.look ? await inspect(home, living, doing.look.bind(doing), input) : undefined;
    const ahead = step(() => {
      const plan = doing.prepare?.(input);
      return plan && { used: plan.operation, input: plan.input };
    });
    let prepared: { used: Operation; active: Living; given: unknown; seen: unknown } | undefined;
    if (ahead) {
      const { used } = ahead, entry = this.#homes.get(used.id), active = entry?.home.living;
      const action = active?.doing.get(used.id);
      if (!operation.with?.includes(used) || used.does !== "write" || entry?.operation !== used || !active || !action?.look) throw new Refusal("failed", `${operation.id} cannot prepare ${used.id}`);
      const given = freeze(used.input.check(ahead.input, ""));
      requirePlan(used, options);
      allow(this.may(stepCaller(caller), used, given));
      if (!pressed && !options.dry && personOnly(used, caller)) throw new Refusal("person-only", "a personal confirmation is required");
      const inspected = await inspect(entry.home, active, action.look.bind(action), given, used);
      stillOn(home, living);
      prepared = { used, active, given, seen: inspected };
    }

    const reversing = operation === undo ? seen as UndoPlan : undefined;
    const undoing = reversing?.act;
    if (undoing && observe("ops", undoing.act) === false) throw privateRead();
    if (undoing && (undoing.op === resolveConflict.id || undoing.op === undo.id)) {
      for (const owner of new Set(undoing.do.map(change => this.#owners.get(change.in)))) await owner?.start();
    }
    if (undoing) await this.#openRules(undoing.do);
    if (undoing) for (const c of undoing.do) {
      if (observe(c.in, c.id) === false) throw privateRead();
      const of = this.#find(c.in);
      if (!of || !this.sees(by, of, c.id)) throw privateRead();
    }
    const source = undoing?.op ?? (resolving ? (seen as { source?: string }).source : undefined);
    const invoked = new Map<Operation, unknown[]>([[operation, [input]]]);
    const shown: [Operation, unknown][] = [];
    if (source) {
      const original = this.#recorded(source);
      if (undoing && by.agent && (undoing.by.person !== by.person || undoing.by.agent?.id !== by.agent.id)) {
        throw new Refusal("person-only", { en: "An agent may only undo its own work.", zh: "Agent 只能撤销自己的修改。" });
      }
      if (original) {
        invoked.set(original, [undefined]);
        const owner = this.#homes.get(original.id)!.home;
        if (undoing && original !== resolveConflict && original.does === "write") {
          const active = owner.living ?? await owner.start(), action = active.doing.get(original.id);
          if (!action) throw privateRead();
          if (action.look || action.checkUndo) {
            const checked = undoing.do.map(c => {
              const of = this.#find(c.in), table = of && this.#store.table(of), row = table?.get(c.id) ?? table?.deleted(c.id);
              if (!table || !row) throw privateRead();
              return { table, row, id: c.id };
            });
            if (action.checkUndo) await inspect(owner, active, action.checkUndo.bind(action), undoing);
            else {
              const value = undoInput(original, undoing, this.#store.privateAct(undoing.act));
              if (value !== undefined) await inspect(owner, active, action.look!.bind(action), value);
            }
            if (checked.some(c => c.row !== (c.table.get(c.id) ?? c.table.deleted(c.id)))) throw new Refusal("changed", "the record changed during review");
          }
        }
        if (reversing && original.with?.length) for (const change of reversing.act.do) {
          const of = this.#find(change.in);
          if (!change.made || !of || owner.owns(of)) continue;
          const rules = this.#rules.get(of.id);
          if (rules?.some(([, rule]) => rule.create) && !rules.some(([, rule]) => rule.delete)) reversing.keep.add(of.id);
        }
      }
      else if (undoing) throw privateRead();
      else if (by.agent || via !== "window") throw new Refusal("person-only", "only a person may settle a change from an unknown operation");
    }
    const reaching = operation.does === "reach";
    const now = options.plan ? Number(options.plan.split(".")[0]) : Math.floor(this.#host.clock.now());
    if (!Number.isSafeInteger(now) || Math.abs(now) > 8.64e15) throw changedPlan();
    let outer = operation;
    const salt = options.plan?.split(".")[1] ?? (options.dry || by.agent ? this.#host.random(16) : "");
    const checked = (op: Operation) => {
      if (op.does !== "write") return;
      for (const rule of op.writes) {
        const of = this.#find(rule.in);
        if (of && reviewed(rule, of).length && !hasSeen(rule.in)) throw new Refusal("unseen", "review the record before deciding");
      }
    };
    const saved: (() => void)[] = [];
    const tx = new Tx(this.#store, by, now, key ?? (salt || undefined), length => this.#host.random(length),
      of => home.owns(of) || !!undoing || resolving, (inner, used, value) => {
        const found = this.#homes.get(used.id), doing = found?.home.living?.doing.get(used.id);
        if (!outer.with?.includes(used) || !doing || used.does !== "write") throw new Refusal("failed", `${outer.id} must name an available write in "with"`);
        requirePlan(used, options);
        const given = freeze(used.input.check(value, ""));
        let inspected: unknown;
        if (doing.look && !doing.direct?.(given)) {
          if (outer !== operation || !prepared || used !== prepared.used || prepared.active !== found?.home.living || !same(prepared.given, given)) throw new Refusal("failed", `${used.id} needs a matching inspection`);
          inspected = prepared.seen;
          prepared = undefined;
        }
        allow(this.may(stepCaller(caller), used, given));
        if (used.shown) shown.push([used, given]);
        const inputs = invoked.get(used);
        if (inputs) inputs.push(given); else invoked.set(used, [given]);
        checked(used);
        const previous = outer;
        outer = used;
        try { return inner.inside(of => found!.home.owns(of), () => doing.do(inner, given, inspected)); }
        finally { outer = previous; }
      }, () => {
        const owner = this.#homes.get(outer.id)!.home;
        return this.look(by, call.signal, observe, of => owner.owns(of));
      }, this.look(by, call.signal, observe, () => true, "internal"), shared, saved,
      () => outer.shown ? Object.freeze({ id: salt, preview: options.plan === undefined }) : undefined,
      via, (operation, input) => allow(this.may(caller, operation, input)), caller.importing);
    const { hasSeen, revisions } = this.#expect(options.expect, tx, by);
    if (resolving || operation === stopWaiting) {
      const { of, key } = input as { of: string; key: string };
      const collection = this.#find(of);
      if (!collection || !this.sees(by, collection, key)) throw privateRead();
      if (observe(of, key) === false) throw privateRead();
      if (resolving && !hasSeen(of, key)) throw new Refusal("unseen", "review the alternatives first");
    }
    checked(operation);
    tx.require(operation);
    const decide = <T>(run: () => T): T => {
      this.#deciding = { ...caller, observe };
      try { return step(run); }
      finally { this.#deciding = undefined; }
    };
    const retry = () => this.#run<O>(home, operation, input, caller, options, call, key, sum, pressed, shared);
    const known = reversing && reversing.steps.length > UNDO_CHUNK ? this.#store.known : undefined;
    const moved = () => known !== undefined && known !== this.#store.known;
    const slice = known === undefined ? undefined : {
      size: UNDO_CHUNK,
      pause: async () => {
        await this.#work.breathe();
        stopped();
        if (moved()) throw new Refusal("changed", "the records changed while preparing undo");
      },
    };
    const decision = reaching ? undefined : decide(() => doing.do(tx, input, seen));
    let out: O, changes: readonly Change[];
    try {
      if (undoing) {
        const parts: Generator<void, O> = decision;
        for (;;) {
          const part = decide(() => parts.next());
          if (part.done) { out = part.value; break; }
          if (slice) await slice.pause();
        }
      } else out = decision;
      if (typeof (out as { then?: unknown } | undefined)?.then === "function") {
        void Promise.resolve(out).catch(error => this.#report(operation.id, error, caller.observing ? caller : undefined));
        throw new Refusal("failed", `${operation.id} has to decide in one step, without waiting`);
      }
      if (!reaching) out = freeze(operation.output.check(out, "out")) as O;
      if (!shared && tx.retryShared(readPrivate)) {
        if (caller.run) throw privateRun();
        return this.#run(home, operation, input, caller, options, call, key, sum, pressed, true);
      }
      changes = freeze(await tx.end(readPrivate, slice));
      if (slice) await slice.pause();
    } catch (error) {
      if (moved()) { stopped(); return retry(); }
      if (error instanceof Refusal && error.detail && typeof error.detail === "object" && "in" in error.detail) {
        const { in: name, id, fields } = error.detail, of = this.#find(String(name));
        if (!of || !this.sees(by, of, String(id))) throw privateRead();
        if (observe(of.id, String(id)) === false) throw privateRead();
        if (error.code === "changed" && Array.isArray(fields)) {
          const row = this.#store.lookUp.get(of, String(id)) as Record<string, unknown>;
          throw new Refusal("changed", error.says, { ...error.detail, fields: fields.map(field => ({ field, now: row?.[field], wrote: this.#store.table(of).heads(String(id), field)[0]?.stamp })) });
        }
      }
      throw error;
    }
    if (moved()) return retry();
    const busy = this.#store.busy(changes) ?? step(() => this.#openRules(changes));
    if (busy) { await busy; return retry(); }
    stopped();
    if (operation.does === "read" && changes.length) throw new Refusal("failed", `${operation.id} says that it only reads`);
    this.#protect(caller, operation, changes, key);
    const visible = changes.length ? this.look(by, call.signal, observe) : undefined;
    let notice: Words | undefined;
    const takeNotice = (words: Words) => { notice ??= words; };
    const asks = this.#effects(caller, invoked, changes, undoing, pressed || !!options.dry, hasSeen, visible, takeNotice);
    const signal = AbortSignal.any([call.signal, living.signal, ...(leaves(operation) && caller.run ? [caller.run.reads.signal] : [])]);
    let because = cause?.act, teamApproval = false;
    if (options.dry || options.plan !== undefined || (by.agent && asks) || (undoing && tx.words)) {
      const list = changes.flatMap(c => Object.entries(c.set).map(([path, value]) => ({ what: `${c.in}/${c.id}/${path}`, after: JSON.stringify(value) })));
      const say = (language: keyof Words) => {
        const describe = (op: Operation, value: unknown) => op.does === "read" || !op.says ? op.name[language] :
          op.says(value, language, id => this.#store.nameOf(id, (of, key) => observe(of.id, key) !== false && this.sees(by, of, key)));
        const title = [describe(operation, input), ...shown.map(([op, value]) => describe(op, value))].join("\n");
        if (undoing && tx.words) return (language === "en" ? "Choose again: " : "请重新选择：") + tx.words;
        return undoing || resolving ? title + ": " + list.map(c => c.what + " = " + c.after).join(", ") : title;
      };
      const says = { en: say("en"), zh: say("zh") };
      const owner = caller.run?.id ?? this.#session;
      const seal = [now, salt, owner, await this.#store.hash([this.#store.device, owner, now, salt, by, via, key ?? null, operation.id, input, options.expect ?? null, says, changes, out ?? null, ...shown.map(([op, value]) => [op.id, value])])].join(".");
      if (ahead && options.dry) stillOn(home, living);
      if (options.plan !== undefined && (options.plan !== seal || expired(now, this.#host.clock.now()))) throw changedPlan();
      const creates = changes.some(c => c.made);
      if (creates && !options.plan) {
        for (const [old, at] of this.#creations) { if (!expired(at, now)) break; this.#creations.delete(old); }
        this.#creations.set(seal, now);
      }
      const plan = freeze({ ...(tx.private && { private: true as const }), says, changes: list, records: structuredClone(changes), seal, destroys: changes.some(c => c.set[GONE] === true), reaches: reaching, exact: !reaching });
      if (options.dry) {
        if (via === "note" && options.press) this.#presses.set(options.press, { note: seal });
        return { out, would: plan.records, plan, ...(notice && { notice }) };
      }
      if (asks && by.agent) {
        const yes = this.#agreements.get(seal);
        const click = options.press && this.#presses.get(options.press) === seal && this.#presses.delete(options.press);
        if (!key || !options.plan || (!click && !yes)) {
          if (key && (caller.run || via !== "automatic" || !cause)) await this.#question(caller, operation, plan, now, signal);
          throw new Refusal("ask-first", "a personal confirmation is required", plan);
        }
        if (yes) { this.#agreements.delete(seal); because = yes; }
        teamApproval = this.#team() && operation === updateSettings && changes.some(c => c.in === settings.id && !c.id.includes("@"));
      }
      if (!changes.length && undoing && tx.words) return { out, plan };
      this.#effects(caller, invoked, changes, undoing, pressed, hasSeen, visible, takeNotice);
      if (creates && !this.#creations.delete(seal)) throw changedPlan();
    }
    if (reaching) {
      const record = async (answer: string) => {
        if (!key || !sum) return;
        const table = this.#store.table(reaches);
        await this.#store.commit({ by, via, op: operation.id, do: [table.change(key, answer ? { answer } : { op: operation.id, sum, answer }, !answer)] }, signal);
      };
      const admit = (turn: AbortSignal) => {
        stopped();
        this.#protect(caller, operation, changes, key);
        if (turn.aborted) throw new Refusal("over", { en: "This operation ended.", zh: "本次操作已结束。" });
        if (living.signal.aborted) throw new Refusal("off", "the module was switched off");
        for (const { of, id, revision } of revisions) {
          const collection = this.#find(of);
          if (!collection || !this.sees(by, collection, id) || observe(of, id) === false) throw privateRead();
          if (this.#store.table(collection).revision(id) !== revision) throw new Refusal("changed", "the record changed since it was shown", { in: of, id });
        }
        const note = allow(this.may(caller, operation, input, changes, undefined, visible));
        if (note) takeNotice(note);
      };
      const reach = doing as unknown as Reach<unknown, O, any>;
      let last = this.#host.clock.now(), began = false;
      try {
        const result = await this.#work.limit(60_000, signal, async turn => {
          const active = { ...caller, pressed: press, importing: pressed && !!operation.imports, signal: turn, noteStep: via === "note", hops: (caller.hops ?? 0) + 1 };
          if (key && sum) this.#reachKeys.set(active, { req: key, sum });
          await this.#enter(living.signal, active, true);
          admit(turn);
          if (key && !this.#store.lookUp.get(reaches, key)) {
            await record("");
            try { admit(turn); } catch (error) {
              await this.#store.commit({ by, via, op: operation.id, do: [this.#store.table(reaches).change(key, { [GONE]: true })] });
              throw error;
            }
          }
          began = true;
          const alive = (count?: unknown) => {
            last = this.#host.clock.now();
            if (count && operation.progress) call.step(operation.progress.check(count, "progress"));
          };
          const eye = { ...this.look(by, turn, observe), ...(active.importing && { importProgress: alive }) };
          const speaker = this.#speak(active, eye, key ?? this.#host.random(16));
          const answer = await this.#look(reach.run(input, speaker), call, alive);
          readPrivate ||= this.#inPrivate.has(active);
          return answer;
        }, () => last);
        out = freeze(operation.output.check(result, "out")) as O;
        await record(JSON.stringify({ out }));
      } catch (error) {
        if (leaves(operation) && caller.run?.reads.signal.aborted) throw privateRun();
        if (!began || (!signal.aborted && !(error instanceof Refusal && error.code === "too-long"))) throw error;
        throw new Refusal("uncertain", { en: "This may have happened; check before trying again.", zh: "操作可能已经完成，请在重试前检查。" });
      }
    }
    if (operation === agree) {
      const decided = await this.#approve(caller, out as Of<typeof agree.output>, signal);
      out = decided as O;
      if ("question" in (input as Of<typeof agree.input>)) {
        const first = decided.answers[0];
        if (!first?.act) throw changedPlan();
        if (!key) return { out, act: first.act };
      }
    }
    const skips = operation === stopWaiting ? (out as { without: string[] }).without : undefined;
    if (tx.old) [key, sum] = await Promise.all([request(this.#store, { person: "" }, tx.old), this.#store.hash([operation.id, input])]);
    if (caller.automaticKey && key && !changes.length && !reaching && out === undefined) {
      caller.skipped?.add(key);
      return { out };
    }
    if (operation.id === "store.erase" && key && sum && this.#store.keys.get(key)?.sum === sum) return { out, act: this.#store.keys.get(key)!.act, ...(notice && { notice }) };
    if (!changes.length && (!key || operation.does === "read") && operation !== agree && !skips?.length) return { out, ...(notice && { notice }) };
    const proposal = this.#protect(caller, operation, changes, key);
    const localSettings = (operation === updateSettings || operation === switchModule) && (input as { for: string }).for === "device";
    const deviceOnly = operation === agree ? questions.id : changes.length ? changes.find(c => this.#find(c.in)?.place === "device")?.in : localSettings ? deviceSettings.id : tx.device;
    const target = operation === stopWaiting ? input as { of: string; key: string } : undefined;
    const targetCollection = target && this.#find(target.of);
    const targetPrivate = !!target && (this.#store.privateRecord(target.key) ||
      !!targetCollection && (this.#store.lookUp.get(targetCollection, target.key)?.$.private === true || this.#store.lookUp.deleted(targetCollection, target.key)?.$.private === true));
    const isPrivate = tx.private || onPages(operation) && (readPrivate || !!caller.run?.reads.signal.aborted) || this.#store.privateEvent(cause) || targetPrivate;
    const commit = () => this.#store.commit({ by, via: caller.own ? "module" : via, op: undoing?.op ?? operation.id, do: changes, ...(undoing && { undoes: undoing.act }),
      ...(proposal && { proposal: true as const }),
      ...(teamApproval && { teamApproval: true }), ...(tx.words && { words: tx.words }), ...(key && sum && { req: key, sum, ...(!reaching && { out }) }), ...(because && { cause: because }), ...(skips && { skips }),
      ...(caller.hops !== undefined ? { hops: caller.hops + 1 } : {}) }, signal, deviceOnly, isPrivate, act => {
      if (asks && requestOf(caller, this.#store.person) === "agent") this.#approvedAgentRequests.add(act);
      for (const fn of saved) {
        try { fn(); } catch (error) { this.#report(operation.id, error); }
      }
    });
    const act = proposal ? await this.#propose(proposal, caller.run!, commit) : await commit();
    this.onChange();
    return deviceOnly ? { out, ...(notice && { notice }) } : { out, act: act.act, ...(notice && { notice }) };
  }

  async #approve(caller: Caller, preview: Of<typeof agree.output>, signal: AbortSignal): Promise<Of<typeof agree.output>> {
    const { by, via } = caller, answers = [];
    for (const answer of preview.answers) {
      if (answer.status !== "waiting") { answers.push(answer); continue; }
      const id = answer.question;
      const act = await this.#work.do(["kernel:approve:" + id], "now", async () => {
        const row = this.#store.lookUp.get(questions, id);
        if (!row || id !== "question:" + await this.#store.hash(row.plan.seal)) return null;
        const { seal, records } = row.plan;
        if (!this.sees(by, questions, id) || this.#store.busy(records)) return null;
        for (const record of records) {
          const of = this.#find(record.in);
          if (!of || !this.#store.has(of) || !same(this.#store.table(of).change(record.id, {}).seen, record.seen)) return null;
        }
        const approval = await this.#store.commit({ by, via, op: agree.id, do: [], words: seal }, signal, undefined, row.plan.private);
        await this.#store.commit({ by, via, op: agree.id, do: [this.#store.table(questions).change(id, { [GONE]: true })] }, signal);
        if (!this.#waits(seal)) return null;
        this.#agreements.set(seal, approval.act);
        return approval.act;
      }, signal);
      answers.push({ question: id, status: act ? "approved" as const : "plan-changed" as const, act });
    }
    return freeze({ answers });
  }

  async #question({ by, run }: Caller, operation: Operation, plan: Plan, now: number, signal: AbortSignal): Promise<void> {
    const id = "question:" + await this.#store.hash(plan.seal), table = this.#store.table(questions);
    if (table.get(id)) return;
    if (run && !run.signal.aborted && !this.#asking.has(run.id)) {
      this.#asking.add(run.id);
      run.signal.addEventListener("abort", () => { this.#asking.delete(run.id); this.#store.refresh(questions.id); }, { once: true });
    }
    const set = { by, operation: operation.id, says: plan.says, plan, at: new Date(now).toISOString() };
    const obsolete = [...this.#store.lookUp.all(questions)].filter(row => !this.#waits(row.plan.seal)).map(row => table.change(row.key, { [GONE]: true }));
    await this.#store.commit({ by, via: "automatic", op: operation.id, do: [...obsolete, table.change(id, set, true)] }, signal);
  }

  async #look<O, P>(work: Promise<unknown> | AsyncGenerator<P, unknown, void>, call: Call<O, P>, alive?: () => void): Promise<unknown> {
    if (!work || typeof work !== "object" || !(Symbol.asyncIterator in work)) return work;
    for (;;) {
      const { done, value } = await work.next();
      if (done) return value;
      if (call.stopped) { await work.return(undefined); return undefined; }
      alive?.();
      call.step(value);
    }
  }

  #expect(expect: Options["expect"], tx: Tx, by: By) {
    const supplied: readonly Revision[] = typeof expect === "string" ? [expect] : Array.isArray(expect) ? expect : [];
    const revisions = supplied.map(revision => {
      const [of, id] = tx.expect(revision);
      return { of, id, revision };
    });
    if (expect && typeof expect === "object" && !Array.isArray(expect)) for (const [ref, saw] of Object.entries(expect)) {
      const cut = ref.indexOf("/"), table = this.#store.table({ id: ref.slice(0, cut) } as Collection), id = ref.slice(cut + 1);
      if (!this.sees(by, table.of, id)) throw privateRead();
      const now = tx.need(table.of, id) as Record<string, unknown>;
      const changed = Object.keys(saw).filter(field => table.heads(id, field).length > 1 || !same(now[field] ?? null, saw[field] ?? null))
        .map(field => ({ field, saw: saw[field], now: now[field], by: table.heads(id, field)[0]?.stamp.by, at: table.heads(id, field)[0]?.stamp.at }));
      if (changed.length) throw new Refusal("stale", `${changed.map(one => one.field).join(", ")} of ${ref} changed meanwhile`, changed);
    }
    const hasSeen = (name: string, key?: string) => revisions.some(({ of, id }) => of === name && (key === undefined || key === id));
    return { hasSeen, revisions };
  }
}
