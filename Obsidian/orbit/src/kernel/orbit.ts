import { Answers } from "./answers.ts";
import type { JudgeWrite, Review, TeamAct } from "./store/team-rights.ts";
import { canonical, namedAuthor, type Act, type ActId, type By, type Change } from "./store/act.ts";
import { Follows, type KeptFollows } from "./follow.ts";
import { service, signal, type Collection, type Contract, type Follow, type Gesture, type Given, type Setting, type When, type Happened, type Module, type Operation, type Point, type Rec, type RequestVia, type Service, type Signal, type Stamp } from "./declare.ts";
import type { Doing, Eye, Looking, May } from "./doing.ts";
import { Gate, requestOf, type Call, type Caller, type Guard, type OperationEnd, type Options, type Outcome } from "./gate.ts";
import { within, profile, writeWhole, type Host } from "./store/host.ts";
import { deviceSettings, doings, layerAllowed, own, personSettings, settingLockAllowed, settings } from "./own.ts";
import { Part, type Alive, type Around, type Ends } from "./part.ts";
import { Points } from "./points.ts";
import { slot } from "./slot.ts";
import { denied, Voices } from "./voices.ts";
import { Refusal, type Key, type Moment, type Json, type JsonSchema, type Words } from "./store/schema.ts";
import { created, type Seen } from "./store/seen.ts";
import type { LiveIndex, Query } from "./store/live.ts";
import { ERASE_ATTACHMENTS, memory, Store, Unopened, type Head } from "./store/store.ts";
import { Work, type Jobs } from "./work.ts";
import type { AnyCollection, Archive, Difference, FieldOf, KeyOf, Look, Revision } from "./store/record.ts";
import type { EraseRights } from "./store/erase-auth.ts";
import type { ErasePlan, EraseResult, EraseStatusInfo, RedactResult, Rule as RedactRule, Target as EraseTarget } from "./store/erase.ts";
import { freeze, same } from "./store/table.ts";
import { held } from "./held.ts";
import type { Tx } from "./store/tx.ts";
import { hasBlockedSharedValue } from "./setting-guard.ts";
import { SettingLoop } from "./setting-loop.ts";

export interface Speaker {
  readonly signal: AbortSignal;
  readonly by: By;
  readonly via: string;
  became<O>(operation: Operation<any, O, any>, key: string): Promise<Outcome<O>>;
  may<I>(operation: Operation<I, any, any>, input?: I, check?: "permission"): May;
  call<I, O, P>(operation: Operation<I, O, P>, input: I, options?: Options): Call<O, P>;
}
export interface AgentEntry {
  get<C extends AnyCollection>(run: Speaker, of: C, key: KeyOf<C>): Rec<C> | undefined;
  drew(run: Speaker): boolean;
  lent(run: Speaker): readonly { readonly in: string; readonly id: string }[];
  open(run: {
    readonly agent: NonNullable<By["agent"]>;
    readonly from: Speaker;
    readonly signal: AbortSignal;
    readonly answer?: {
      readonly at: "own-chat" | Key;
      readonly asked?: readonly string[];
      readonly omitted?: (why: Words) => void;
    };
    readonly bounds: (asked: { readonly operation: Operation; readonly input?: unknown; readonly changes?: readonly Change[] }) => May;
  }): Speaker;
}
export interface ProblemEvent {
  readonly at: Moment;
  readonly kind: "error" | "refused";
  readonly where: string;
  readonly code: string;
  readonly private: true;
}

export interface RuntimeDiagnostics {
  watch(hear: (event: ProblemEvent) => void, signal: AbortSignal): void;
}

export const runtimeDiagnostics = service<RuntimeDiagnostics>("runtimeDiagnostics", {
  en: "Runtime diagnostics are not connected on this device.",
  zh: "这台设备尚未接入运行诊断服务。",
}, ["logs"]);

export const agentEntry = freeze(service<AgentEntry>("agentEntry", { en: "An agent run is not available here.", zh: "此处无法启动 Agent。" }, ["agent", "tool"]));
export interface KernelErase {
  share(rights: EraseRights, signal: AbortSignal): () => void;
  readonly device: string;
  isErased(collection: string, id: string): boolean;
  erasedTargets(): ReadonlySet<string>;
  pendingCopyScrubs(): ReadonlyMap<ActId, readonly EraseTarget[]>;
  copiesScrubbed(act: ActId): Promise<void>;
  erase(input: Omit<ErasePlan, "req" | "sum">, from?: Speaker, signal?: AbortSignal): Promise<EraseResult>;
  redactOwn(signal?: AbortSignal): Promise<RedactResult>;
  validRedaction(original: Act, candidate: Act, rule: RedactRule): boolean;
  inspect(targets: readonly { readonly of: string; readonly key: string }[], by: By, allowPrivate: boolean): Promise<readonly {
    readonly of: string; readonly key: string; readonly scope: "private" | "shared"; readonly label: string; readonly revision: Revision; readonly attachments: readonly string[];
  }[]>;
  revisionOf(of: string, key: string): Promise<Revision | undefined>;
  wasUndone(actIds: readonly ActId[]): Promise<boolean>;
  status(): Promise<EraseStatusInfo>;
  environment(scope?: "private" | "shared"): Promise<{
    readonly workspace: "solo" | "team";
    readonly carrier: "git" | "obsidian-sync" | "folder" | "none";
    readonly gitBackup: boolean;
    readonly privateInBackup: boolean;
    readonly privateWasTracked: boolean | "unknown";
    readonly otherDevices: boolean;
    readonly localOnly: boolean;
  }>;
  onErased(hear: (notice: { readonly act: ActId; readonly scope: "private" | "shared"; readonly targets: readonly EraseTarget[]; readonly at: Moment }) => void, signal: AbortSignal): void;
  onRewriteStatus(hear: () => void, signal: AbortSignal): void;
  onUndo(hear: (undoneAct: ActId) => void, signal: AbortSignal): void;
}
export const kernelErase = freeze(service<KernelErase>("kernelErase", { en: "Permanent erasure is unavailable here.", zh: "此处无法执行彻底抹除。" }, ["store"]));
export type ProofAnswer = "yes" | "no" | "device" | "wait";
export type ActProver = (key: string, act: Act) => ProofAnswer;
export interface Unconfirmed { readonly act: Act; readonly reason: "signature" | "device"; readonly signer: string | null }
export interface KernelProof {
  /** The identity module answers whether a truly signed act counts; the returned function judges waiting acts again. */
  share(judge: ActProver, signal: AbortSignal): (force?: boolean) => void;
  /** Acts on the proven collections that have no effect, each with why. */
  unconfirmed(): readonly Unconfirmed[];
  watch(hear: () => void, signal: AbortSignal): () => void;
  /** Sorted 20-char seal.sums of pre-existing unsigned shared groups written by this device, captured once at team founding. */
  ownUnsignedGroups(): Promise<readonly string[]>;
}
export const kernelProof = freeze(service<KernelProof>("kernelProof", { en: "Checking whether an act counts is unavailable here.", zh: "此处无法核对操作是否有效。" }, ["identity"]));
export type Stop = () => void;
export interface Item<Data, Code> { readonly module: string; readonly id: string; readonly data: Data; readonly order?: number; readonly code: Code | undefined; load(): Promise<Code> }
export interface ModuleState { readonly of: Contract; readonly state: Part["state"]; readonly says?: Words; readonly takes: readonly string[] }
export interface Offered { readonly id: string; readonly name: Words; readonly what: Words; readonly agent: "may" | "asks"; readonly does: Operation["does"]; readonly input: JsonSchema; readonly output: JsonSchema }
export interface SettingConflict<T = Json, S = Stamp> {
  readonly value: T;
  readonly locked: boolean;
  readonly wrote: S;
}
export interface Explained<T = Json, S = Stamp> {
  readonly value: T;
  readonly from: "normal" | "team" | "person" | "device";
  readonly locked: boolean;
  readonly wrote: S | null;
  readonly team?: T;
  readonly reset?: { readonly for: "team" | "person" | "device"; readonly to: T; readonly from: "normal" | "team" | "person" };
  readonly conflicts?: readonly SettingConflict<T, S>[];
  readonly held?: true;
}
export interface Watch extends Look, Archive {
  readonly me: string;
  readonly signal: AbortSignal;
  now(): number;
  readonly workspace: { readonly kind: "solo" | "team"; readonly name: string };
  readonly deviceKind: "computer" | "phone";
  role(): When["role"];
  say(words: Words, values?: Readonly<Record<string, string | number>>): string;
  modules(show: (parts: readonly ModuleState[], caller: Speaker) => void): Stop;
  answer<I, O>(operation: Operation<I, O, any>, input: I, show: (answer: O, caller: Speaker) => void, failed?: (why: unknown) => void): Stop;
  setting<T>(of: Setting<T>): T;
  explain<T>(of: Setting<T>): Explained<T>;
  isOn(module: Contract): boolean;
  live<C extends AnyCollection>(of: C, query: Query<Rec<C>>, show: (rows: readonly Rec<C>[], change: Difference<KeyOf<C>>, caller: Speaker) => void): Stop;
  items<Data, Code>(point: Point<Data, Code>, show: (items: readonly Item<Data, Code>[], caller: Speaker) => void): Stop;
  settings(of: readonly Setting[], show: (caller: Speaker) => void): Stop;
  rights(show: (caller: Speaker) => void): Stop;
}
export interface Stay extends Speaker, Watch {
  on<T>(signal: Signal<T>, hear: (value: T, caller: Speaker) => void): void;
  leaving(last: () => void | Promise<void>): void;
}
export interface Context extends Watch {
  look(from: Speaker): Look & { readonly requested: RequestVia | undefined; readonly sharedAnswer: boolean; confine(readers: "private" | "shared" | "unknown"): void };
  readonly keptSoloSettings: boolean;
  readonly privateCarried: boolean;
  readonly linked?: string | undefined;
  /** Reads the records that lie on this device again, also those of which nobody told, and lets every module do the same with what it keeps of files. */
  reread(): Promise<void>;
  receiveLog(paths: readonly string[]): Promise<void>;
  /** `known` says whether an act stands for its author at all, `judge` whether it also may. */
  reviewTeamWrites(judge: JudgeWrite, known?: JudgeWrite): Review;
  /** The runs of shared acts that a device has truly signed with this key, as far as they are here. */
  signedRuns(device: string, key: string): Promise<Seen>;
  /** Every act on a record of the team that is here, also of tables that nobody has open. */
  teamActs(): Promise<readonly TeamAct[]>;
  isPrivateAct(act: ActId): boolean;
  readyToFoundTeam(): Promise<boolean>;
  inspectLog(name: string, raw: string): Promise<{ readonly acts: readonly Act[]; readonly warning: string }>;
  preservesLog(original: Act, candidate: Act): boolean;
  acceptedErases(): ReadonlyMap<ActId, string>;
  unbackedErases(): Promise<ReadonlyMap<ActId, string>>;
  readonly own: Speaker & Pick<Look, "get" | "all">;
  readonly device: string;
  readonly work: Jobs;
  has(service: Service): boolean;
  use<T>(service: Service<T>, from?: Speaker | Eye): T;
  index<C extends AnyCollection, I extends LiveIndex<C>>(of: C, make: (wrote: (key: KeyOf<C>, field: FieldOf<C>) => Stamp | null) => I, changed: () => void): I;
  newest(of: Collection<any>, scope?: "shared"): (Stamp & { readonly read?: number }) | undefined;
  give<Data, Code>(point: Point<Data, Code>, item: Item<Data, Code>, from?: Speaker): void;
  emit<T>(signal: Signal<T>, value: T, from?: Speaker): void;
  hear<T>(signal: Signal<T>, heard: (value: T, caller: Speaker) => void | Promise<void>): void;
  defer(undo: () => void | Promise<void>): void;
}
export type FollowDoing = (happened: Happened<any>, speaker: Speaker) => void | Promise<void>;
export interface Handlers {
  readonly alarms?: (caller: Speaker) => void;
  readonly operations?: Readonly<Record<string, Doing>>;
  readonly follows?: Readonly<Record<string, FollowDoing>>;
  readonly gives?: Readonly<Record<string, unknown>>;
  readonly guard?: Guard;
}
export type Read<I, O, P> = (input: I, eye: Eye) => O | Promise<O> | AsyncGenerator<P, O, void>;
export type Write<I, O, P> = ((tx: Tx, input: I) => O) | Looking<I, O, P> | (Doing<I, O, P> & Required<Pick<Doing<I, O, P>, "checkUndo">>);
export interface Reach<I, O, P> { run(input: I, turn: Eye & Speaker & { readonly key: string }): Promise<O> | AsyncGenerator<P, O, void> }
type Does<Op> = Op extends Operation<infer I, infer O, infer P> ? Op["does"] extends "read" ? Read<I, O, P> : Op["does"] extends "write" ? Write<I, O, P> : Reach<I, O, P> : never;
type Doings<C extends Contract> = { readonly [K in keyof NonNullable<C["operations"]>]: Does<NonNullable<C["operations"]>[K]> };
type Heard<F> = F extends Follow<infer C> ? C : never;
type Hearings<C extends Contract> = { readonly [K in keyof NonNullable<C["follows"]>]: (happened: Happened<Heard<NonNullable<C["follows"]>[K]>>, speaker: Speaker) => void | Promise<void> };
type Gifts<C extends Contract> = { [G in NonNullable<C["gives"]>[number] as G extends Given<infer Code> ? [Code] extends [never] ? never : G["id"] : never]: G extends Given<infer Code> ? Code : never };
export type HandlersOf<C extends Contract> = Pick<Handlers, "guard">
  & (C["alarms"] extends true ? { readonly alarms: (caller: Speaker) => void } : unknown)
  & (C["operations"] extends object ? { readonly operations: Doings<C> } : unknown)
  & (C["follows"] extends object ? { readonly follows: Hearings<C> } : unknown)
  & (keyof Gifts<C> extends never ? unknown : { readonly gives: Gifts<C> });
export const implement = <C extends Contract>(_: C, code: (context: Context, caller: Speaker) => HandlersOf<C> | Promise<HandlersOf<C>>): (context: Context, caller: Speaker) => Promise<Handlers> =>
  async (context, caller) => await code(context, caller) as Handlers;

interface Kept { readonly proposals?: ReturnType<Gate["keepProposals"]>; readonly soloPerson?: string; readonly follows: KeptFollows; readonly sound: string[]; readonly active?: Pick<Stamp, "act" | "device" | "n"> }

export interface Setup { readonly person?: string; readonly language?: keyof Words | (() => keyof Words); readonly environment?: Pick<When, "carrier" | "device" | "role">; readonly workspace: Watch["workspace"]; readonly services?: readonly (readonly [Service, unknown])[];
  readonly onAside?: (count: number, newer: boolean) => void;
  /** Hears why an act of the person did not happen when nobody has awaited it. */
  readonly refused?: (error: unknown) => void }
export type ServiceCall = { readonly module: string; readonly by: By; readonly signal: AbortSignal; readonly readPrivate?: () => boolean; readonly via?: RequestVia; readonly localOperation?: string } &
  ({ readonly pressed: true; readonly operation: string; takePress(): boolean } | { readonly pressed?: false });

export type Provider<T> = T | { readonly for: (who: ServiceCall) => T };
export const offer = <T>(service: Service<T>, it: Provider<T>): readonly [Service, unknown] => [service, it];

export const operationEnded = signal<OperationEnd>("host.operationEnded");
export const thrown = signal<{ readonly where: string; readonly error: unknown }>("host.thrown");
type Hear = (value: any, from: Caller) => Promise<void>;
export const leaving = signal<{ readonly until: Moment }>("host.leaving");
/** Somebody asked that what lies on this device be read again. */
export const rereading = signal<null>("host.rereading");
const PATIENCE = 3000;
const cycle = (path: Iterable<Part>, part: Part): Refusal => {
  const list = [...path], names = [...list.slice(list.indexOf(part)), part].map(one => one.id);
  return new Refusal("loop", `cyclic module dependency: ${names.join(" -> ")}`, { modules: names });
};

export class Orbit {
  static readonly #homes = new WeakMap<Host["local"], Promise<Orbit>>();
  #owners = 0;
  #root: Host["local"];
  #closing?: Promise<{ unwritten: number }>;
  #active: Kept["active"];
  #soloPerson: string | undefined;
  readonly #views = new Set<() => Promise<void>>();
  readonly #answers: Answers;
  readonly host: Host;
  readonly work: Work;
  readonly store: Store;
  readonly me: Stay;
  readonly #workspace: Watch["workspace"];
  readonly #rights = new Set<(act?: Act, local?: boolean) => void>();
  readonly #states = new Set<() => void>();
  #environment: When;
  readonly #language: () => keyof Words;
  readonly person: string;
  readonly problems: { where: string; error: unknown }[] = [];
  readonly #diagnostics = new Set<(event: ProblemEvent) => void>();
  readonly #gate: Gate;
  readonly #stop = new AbortController();
  readonly #privateSettings = new Set<string>();
  readonly #parts = new Map<string, Part>();
  readonly #parentsFirst: Part[] = [];
  readonly #follows: Follows;
  readonly #hears = new Map<Signal<any>, Set<Hear>>();
  readonly #listenerOwners = new WeakMap<Hear, AbortSignal>();
  readonly #voices: Voices;
  readonly #points = new Points();
  readonly #holds = new Map<string, number>();
  readonly #services: ReadonlyMap<Service, unknown>;
  readonly #sound = new Set<string>();
  readonly #eraseListeners = new Set<(notice: { readonly act: ActId; readonly scope: "private" | "shared"; readonly targets: readonly EraseTarget[]; readonly at: Moment }) => void>();
  readonly #undoListeners = new Set<(undoneAct: ActId) => void>();
  readonly #rewriteListeners = new Set<() => void>();
  readonly #ended = new Map<string, number>();
  readonly #settingLoop = new SettingLoop(3, 3_600_000);
  readonly #remoteSettings = new Set<string>();
  readonly #pendingAuto = new Map<string, { readonly before: unknown; readonly remote: boolean }>();
  readonly #corruptReported = new Set<string>();

  private constructor(host: Host, device: string, modules: readonly Module[], { person = "me", services = [], workspace, language = "zh", environment, refused, onAside }: Setup) {
    this.#workspace = freeze(workspace);
    this.#language = typeof language === "function" ? language : () => language;
    const { role: initialRole, ...restEnv } = environment ?? {};
    this.#environment = { workspace: workspace.kind, ...restEnv, ...(initialRole === "maintainer" ? { role: "maintainer" as const } : {}) };
    this.host = host;
    this.#root = host.local;
    this.person = person;
    const diagnostics: RuntimeDiagnostics = {
      watch: (hear, signal) => {
        if (signal.aborted) return;
        this.#diagnostics.clear();
        this.#diagnostics.add(hear);
        signal.addEventListener("abort", () => this.#diagnostics.delete(hear), { once: true });
      },
    };
    this.#services = new Map<Service, unknown>([[runtimeDiagnostics, diagnostics], ...services]);
    this.work = new Work(host.clock, (where, error) => this.report(where, error));
    const rights = new Set(modules.filter(m => m.of.guards === true).flatMap(m => [...m.of.collections ?? [], ...m.of.reads ?? []].map(c => c.id)));
    this.store = new Store(host, this.work, device, this.#stop.signal, (act, past, local) => {
      this.#gate?.onChange(act);
      if (!local) this.#follows.news(act, past);
      if (act.do.some(c => c.in === settings.id || c.in === deviceSettings.id)) {
        this.#trackSettingsAct(act, !!local);
        if (!this.#closing) { this.#apply(); this.rightsChanged(act, local); }
      } else {
        this.#answers.refresh(act, local);
        if (act.do.some(c => rights.has(c.in) || this.#gate.changesSight(c.in))) this.work.frame(this.#rights, () => this.rightsChanged(act, local));
      }
      if (!local && act.erase) {
        const notice = { act: act.act, scope: (this.store.privateAct(act.act) ? "private" : "shared") as "private" | "shared", targets: act.erase, at: act.at as Moment };
        for (const hear of this.#eraseListeners) void this.work.watch("store.erased", () => hear(notice));
      }
      if (!local && act.undoes) {
        const undone = act.undoes;
        for (const hear of this.#undoListeners) void this.work.watch("store.erase-undo", () => hear(undone));
      }
      if (!local && act.by.person === person && !act.by.agent && ["window", "note"].includes(act.via)) {
        const last = this.#active, mine = this.store.privateAct(act.act);
        if (!last?.n || (mine === this.store.privateAct(last.act) ? created(last, act) < 0 : !mine)) this.#active = { n: act.n, act: act.act, device: act.device };
      }
    }, person, workspace.kind === "team", onAside);
    this.store.onRewrite = () => { for (const hear of this.#rewriteListeners) void this.work.watch("store.erase-status", () => hear()); };
    this.store.log.syncSettingOff = () => this.#syncSettingOff();
    this.#follows = new Follows(host, this.store, this.work, (owner, here, cause, signal, key, skipped) => this.#speaker(this.#voices.bind(owner, { skipped, by: here || cause.by.person === person ? cause.by : { person }, via: "automatic", cause, signal, hops: cause.hops ?? 0 }), key), (where, error) => this.report(where, error));
    this.#voices = new Voices(person, this.work, act => this.store.origin(act), caller => this.#speaker(caller));
    this.#answers = new Answers(this.work, (operation, input, caller) => this.#gate.call(operation, input, caller),
      (owner, act) => !!(owner.by.agent || owner.run?.shared || owner.by.person !== this.person) && this.store.privateEvent(act));
    const collections = new Map<string, AnyCollection>();
    const find = (name: string) => collections.get(name);
    this.#gate = new Gate(this.store, host, this.work, (where, error, unheard) => {
      if (unheard?.observing) return this.#record(where, error);
      this.report(where, error);
      if (unheard?.via === "window") refused?.(error);
    }, find, (caller, eye, key) => {
      return this.#voices.give(Object.freeze({ ...this.#speaker(caller), ...eye, key }), caller);
    }, (owner, caller, reach) => this.#voices.enter(owner, caller, reach), () => this.#environment.workspace === "team");
    this.me = this.stay(this.as({ person }, "window"), this.#stop.signal);
    const check = (module: string, name: string, value: Json, layer: "team" | "person" | "device", lock: boolean | undefined, via: string): Json => {
      const found = this.part(module).of.settings?.find(one => one.id === name);
      if (!found) throw new Refusal("invalid", `"${module}" has no setting "${name}"`);
      if (lock !== undefined && layer !== "team") throw new Refusal("invalid", { en: "Only team settings can be locked or unlocked.", zh: "只有团队设置可以锁定或解除锁定。" });
      if (lock === true && workspace.kind === "solo") throw new Refusal("invalid", { en: "Locks apply only in a team workspace.", zh: "仅团队空间支持锁定设置。" });
      if (lock === true && value === null) throw new Refusal("invalid", { en: "A locked setting needs a value.", zh: "锁定的设置必须指定一个值。" });
      if (value !== null && !layerAllowed(found, layer)) {
        throw new Refusal("invalid", found.for === "device"
          ? "this setting belongs only on this device"
          : { en: "This setting belongs only to the team.", zh: "这项设置只对整个团队生效，不能由个人或这台设备覆盖。" });
      }
      const checked = value === null ? null : found.type.check(value, name);
      if (layer !== "device" && checked !== null && hasBlockedSharedValue(name, checked)) {
        throw new Refusal("invalid", { en: "Secrets, executable paths, and device paths cannot be shared across devices.", zh: "密钥、可执行程序路径和设备本地路径不能跨设备共享。" });
      }
      if (lock === true && !settingLockAllowed(found, checked)) {
        throw new Refusal("invalid", { en: "This value cannot be locked for the team.", zh: "团队不能将这项设置锁定为这个值。" });
      }
      if (workspace.kind === "team" && layer !== "team" && checked !== null) {
        const rawLock = this.store.lookUp.get(settings, module)?.locks[name];
        if (this.#validLock(found, name, rawLock) !== undefined) {
          throw new Refusal("not-allowed", { en: "This setting is locked by the team.", zh: "这项设置已由团队锁定。" });
        }
      }
      if (via === "automatic") this.#guardSettingLoop(module, name, layer, checked, lock);
      return checked;
    };
    const kernel: Module = { of: own, load: async () => ({ default: () => {
      const handlers = doings(this.store, find, check, workspace.kind === "solo", who => this.#soloPerson === who, this.#privateSettings, this.work);
      const baseSwitch = handlers.get(own.operations.switchModule.id)!;
      handlers.set(own.operations.switchModule.id, { do: (tx, input) => { baseSwitch.do(tx, input, undefined); return this.#switched(tx, input.module, input.on); } });
      return { operations: Object.fromEntries(Object.entries(own.operations).map(([key, one]) => [key, handlers.get(one.id)!])) };
    } }) };
    let depth = 1;
    const around: Around = {
      get cleanup() { return PATIENCE / depth; },
      missing: (id, op) => {
        const unmet = this.unmet(op.when);
        if (!unmet) return op.uses?.find(service => !this.#has(id, service))?.missing;
        if (unmet === "device" && op.when?.device) return op.when.device === "computer"
          ? { zh: `“${op.name.zh}”要在电脑上使用。`, en: `${op.name.en} works on a computer.` }
          : { zh: `“${op.name.zh}”要在手机或平板上使用。`, en: `${op.name.en} works on a phone or a tablet.` };
        return { en: "Unavailable here", zh: "此处不可用" };
      },
      changed: () => { this.#notify(); this.#points.tellAll(); },
      part: id => this.part(id), begin: id => this.#begin(id), began: id => this.#began(id), report: (where, error) => this.report(where, error),
      open: (of, end) => { this.#hold(of, end); return this.#gate.openForSight(of); },
      give: (part, alive, signal) => [this.#context(part, alive), this.#speaker({ by: { person }, via: "automatic", signal })], work: this.work, now: () => host.clock.now(),
    };
    for (const module of [kernel, ...modules]) {
      if (this.#parts.has(module.of.id)) throw new Error(`two parts are called ${module.of.id}`);
      for (const of of module.of.collections ?? []) {
        if (collections.has(of.id)) throw new Error(`two collections are called ${of.id}`);
        collections.set(of.id, of);
      }
      for (const option of module.of.settings ?? []) if (option.private) {
        if (option.for !== "person") throw new Error(`private setting ${option.id} must be personal`);
        this.#privateSettings.add(option.id);
      }
      freeze(module.of);
      const part = new Part(around, module);
      this.#parts.set(module.of.id, part);
      this.#gate.add(part, module.of);
      this.#follows.add(part);
    }
    this.store.watchPrivateFiles([...collections.values()], id => this.#holds.has(id));
    const seen = new Map<Part, number>(), checking = new Set<Part>();
    const visit = (part: Part): number => {
      if (seen.has(part)) return seen.get(part)!;
      if (checking.has(part)) throw cycle(checking, part);
      let here = 1;
      checking.add(part);
      const parents = (part.of.needs ?? []).map(need => this.part(need.id));
      const required = part.of.when?.module ? this.#parts.get(part.of.when.module.id) : undefined;
      if (required && !parents.includes(required)) parents.push(required);
      for (const parent of parents) {
        if (!parent.dependants.includes(part)) parent.dependants.push(part);
        here = Math.max(here, visit(parent) + 1);
      }
      checking.delete(part);
      this.#parentsFirst.push(part);
      seen.set(part, here);
      return here;
    };
    for (const part of this.#parts.values()) depth = Math.max(depth, visit(part));
  }

  static async open(host: Host, modules: readonly Module[], setup: Setup): Promise<Orbit> {
    const opening = slot(Orbit.#homes, host.local, async () => {
      const account = host.profile ?? await profile(host.local, setup.person ?? "me", setup.workspace.kind === "solo", !!host.device);
      const home: Host = account.prefix && !host.profile ? Object.create(host, { local: { value: within(host.local, account.prefix) }, profile: { value: account } }) : host;
      let head = await memory(home);
      const device = home.device?.id ?? head?.device ?? home.random(10);
      if (head && device !== head.device) {
        const { mine, ...kept } = head;
        if (kept.personal) delete kept.personal.mine;
        head = { ...kept, device, origins: "" };
      }
      const orbit = new Orbit(home, device, modules, setup);
      orbit.#root = host.local;
      orbit.store.log.linked = account.author;
      for (const group of account.groups ?? []) orbit.store.log.groups.add(group);
      try { await orbit.#open(await orbit.store.verified(head)); return orbit; } catch (error) { orbit.#stop.abort(); orbit.work.end(); throw error; }
    });
    const orbit = await opening.catch(error => {
      if (Orbit.#homes.get(host.local) === opening) Orbit.#homes.delete(host.local);
      throw error;
    });
    if (orbit.#closing) { await orbit.#closing; return Orbit.open(host, modules, setup); }
    if (orbit.person !== (setup.person ?? "me")) throw new Refusal("forbidden", "another person owns this local image");
    orbit.#owners++;
    return orbit;
  }

  async #open(head: Head | undefined): Promise<void> {
    const had = head?.more as Kept | undefined;
    this.#active = had?.active;
    this.#soloPerson = this.#workspace.kind === "solo" || this.store.log.linked && (!had?.soloPerson || had.soloPerson === this.store.log.linked) ? this.person : had?.soloPerson;
    await this.#follows.restore(had?.follows);
    for (const id of had?.sound ?? []) this.#sound.add(id);
    await this.store.open(head, (): Kept => ({
      follows: this.#follows.keep(), sound: [...this.#sound], proposals: this.#gate.keepProposals(), ...(this.#active && { active: this.#active }),
      ...(this.#soloPerson && { soloPerson: this.#soloPerson }),
    }));
    for (const file of await this.host.local.list("kernel")) {
      if (file === ERASE_ATTACHMENTS) {
        await this.store.loadPendingAttachments();
        continue;
      }
      if (/^kernel\/\.device\.[^/]+\.[1-9]\d*\.part$/.test(file)) {
        await this.host.local.remove(file);
        continue;
      }
      const id = /^kernel\/starting\.(.+)$/.exec(file)?.[1], part = id === undefined ? undefined : this.#parts.get(id);
      if (id === undefined) continue;
      const times = Number(await this.host.local.read(file)) || 1;
      this.#ended.set(id, times);
      if (!part || times < 2 || part.of.guards === true) continue;
      part.failure = new Refusal("failed", `Orbit ended ${times} times while "${id}" was starting; it stays off until you start it again`, { module: id });
      await this.host.local.remove(file);
    }
    await this.#gate.open(had?.proposals);
    const declared = new Map<string, Setting>();
    for (const part of this.#parts.values()) for (const option of part.of.settings ?? []) declared.set(option.id, option);
    const schema = [...declared].map(([id, item]) => [id, item.type.json, item.for, item.locks]);
    for (const table of [settings, deviceSettings]) await this.store.load(table, {
      schema,
      accepts: (path, raw) => {
        const name = path.slice(path.indexOf("/") + 1), of = declared.get(name);
        return !of || this.#safeValue(of, raw, table === settings) !== undefined;
      },
    });
    this.#apply();
    await Promise.allSettled([...this.#parts.values()].filter(part => part.on && part.of.guards === true).map(part => part.start()));
    let ready = false;
    this.store.live(settings, {}, (_rows, act) => {
      if (!ready) { ready = true; return; }
      if (this.#closing || act) return;
      this.#apply();
      this.rightsChanged();
    }, this.#stop.signal);
    this.host.disk.watch(path => void this.store.look(path), this.#stop.signal);
    this.host.clock.woke(() => { for (const part of this.#parts.values()) if (part.on && part.of.alarms) void this.#arm(part); }, this.#stop.signal);
  }

  #settled: Promise<void> | undefined;
  get settled(): Promise<void> { return this.#settled ??= this.caughtUp(); }
  health() { return this.store.health(); }

  async caughtUp(): Promise<void> {
    await this.store.look();
    this.#follows.begin();
    await Promise.all([...this.#parts.values()].filter(p => p.on && p.of.alarms).map(part => this.#arm(part)));
  }

  async #arm(part: Part): Promise<void> {
    try {
      const alive = await part.start();
      if (!alive.handlers.alarms) throw new Refusal("failed", "this module has no alarm handler");
      await this.work.limit(60_000, alive.signal, signal => alive.handlers.alarms!(this.#speaker(this.#voices.bind(alive.signal, { by: { person: this.person }, via: "automatic", signal }))));
    } catch (error) { if (part.living || !(error instanceof Refusal && error.reason === "off")) this.report(part.id, error); }
  }

  as(by: By, via: string, signal?: AbortSignal): Speaker {
    return this.#speaker({ by, via, signal: signal ? AbortSignal.any([signal, this.#stop.signal]) : this.#stop.signal });
  }

  offered(by: By, via: string): Offered[] {
    return this.operations().filter(op => op.catalogue !== "internal").flatMap(op => op.agent !== "never" && this.#gate.may({ by, via }, op).yes
      ? [{ id: op.id, name: op.name, what: op.what, agent: op.agent, does: op.does, input: op.input.json, output: op.output.json }] : []);
  }

  #envUnmet(when?: When): Exclude<keyof When, "module" | "alone"> | undefined {
    return (["workspace", "device", "carrier", "role"] as const).find(key => when?.[key] && this.#environment[key] !== when[key]);
  }
  /** The first condition that does not hold here: words for the screen, never a reason to let something through. */
  unmet(when?: When): keyof When | undefined {
    return this.#envUnmet(when) ?? (when?.module && !this.#parts.get(when.module.id)?.on ? "module" : when?.alone && this.#environment.workspace === "solo" && !this.#parts.get(when.alone.id)?.on ? "alone" : undefined);
  }
  #when(when?: When): boolean { return this.unmet(when) === undefined; }

  #has(id: string, service: Service): boolean {
    const builtin = service === agentEntry || service === kernelErase || service === kernelProof;
    if (!builtin && !this.#services.has(service)) return false;
    if (service.only && service.only !== "named" && !service.only.includes(id)) return false;
    if (!builtin && service.only !== "named") return true;
    const of = this.#parts.get(id)?.of;
    return !!of?.uses?.includes(service) || Object.values(of?.operations ?? {}).some(op => op.uses?.includes(service));
  }

  #notify(): void { for (const tell of this.#states) this.work.frame(tell, tell); }







  #speaker(caller: Caller, effect?: string): Speaker {
    const counts = effect ? new Map<string, number>() : undefined;
    freeze(caller.by);
    const { by, via, signal } = caller;
    const speaker: Speaker = {
      by, via, signal,
      became: (operation, key) => this.#gate.became(caller, operation, effect ? JSON.stringify([effect, key]) : key),
      may: (operation, input, check) => this.#gate.may(caller, operation, input, undefined, check),
      call: (operation, input, options) => {
        const from = options?.press ? caller : this.#voices.calling(caller);
        if (!counts) return this.#gate.call(operation, input, from, options);
        const what = canonical([operation.id, input]), n = counts.get(what) ?? 0;
        counts.set(what, n + 1);
        const key = JSON.stringify([effect, options?.key ?? [what, n]]);
        return this.#gate.call(operation, input, options?.key ? from : { ...from, automaticKey: true }, { ...options, key });
      },
    };
    return this.#voices.give(Object.freeze(speaker), caller);
  }
  named(name: string): Operation { return this.#gate.named(name); }
  operations(): Operation[] { return this.#gate.operations(); }
  parts(): { id: string; state: string; failure?: string }[] { return [...this.#parts.values()].map(part => ({ id: part.id, state: part.state, ...(part.failure ? { failure: part.failure.message } : {}) })); }
  retry(id: string): void {
    const part = this.part(id);
    part.failure = undefined;
    this.#ended.delete(id);
    for (const child of part.dependants) if (child.failure) this.retry(child.id);
    this.#notify();
  }

  part(id: string): Part {
    const part = this.#parts.get(id);
    if (!part) throw new Refusal("unknown", `there is no part "${id}"`);
    return part;
  }

  #listen(heard: Signal<any>, tell: Hear, owner?: AbortSignal): Stop {
    const all = slot(this.#hears, heard, () => new Set<Hear>());
    all.add(tell);
    if (owner) this.#listenerOwners.set(tell, owner);
    if (heard === operationEnded && all.size === 1) this.#gate.ended = value => this.#observe(operationEnded, value, all);
    return () => {
      all.delete(tell);
      if (all.size) return;
      this.#hears.delete(heard);
      if (heard === operationEnded) this.#gate.ended = undefined;
    };
  }

  #observe(heard: Signal<any>, value: object, all: Set<Hear>): void {
    const listeners = [...all];
    this.work.frame(value, () => {
      const from: Caller = { observing: true, by: { person: this.person }, via: "automatic", signal: this.#stop.signal };
      for (const hear of listeners) if (all.has(hear)) {
        void hear(Object.freeze(value), from).catch(error => { if (!this.#endedOff(hear, error)) this.#record(heard.id, error); });
      }
    });
  }

  #endedOff(tell: Hear, error: unknown): boolean {
    return error instanceof Refusal && error.reason === "off" && this.#listenerOwners.get(tell)?.aborted === true;
  }

  report(where: string, error: unknown): void {
    if (error instanceof Unopened && this.problems.some(problem => problem.error instanceof Unopened && problem.error.collection === error.collection)) return;
    this.#record(where, error);
    const all = this.#hears.get(thrown);
    if (all) this.#observe(thrown, { where, error }, all);
  }

  #record(where: string, error: unknown): void {
    this.problems.push({ where, error });
    if (this.problems.length > 100) this.problems.shift();
    if (!this.#diagnostics.size || where.startsWith("logs.")) return;
    const code = error instanceof Refusal && /^[a-z0-9-]{1,80}$/.test(error.code) ? error.code : "failed";
    const event: ProblemEvent = {
      at: new Date(this.host.clock.now()).toISOString() as Moment, kind: error instanceof Refusal ? "refused" : "error",
      where: /^[a-z][a-z0-9.-]{0,159}$/.test(where) ? where : "orbit", code, private: true,
    };
    for (const hear of this.#diagnostics) hear(event);
  }

  async #begin(id: string): Promise<void> { if (!this.#sound.has(id)) await writeWhole(this.host.local, `kernel/starting.${id}`, String((this.#ended.get(id) ?? 0) + 1)); }
  async #began(id: string): Promise<void> {
    if (this.#sound.has(id)) return;
    this.#sound.add(id);
    try { await this.host.local.remove(`kernel/starting.${id}`); } catch {}
    try { await this.host.local.flush("kernel"); } catch {}
  }

  #settingLoopKey(tableId: string, rowId: string, path: string): string {
    return `${tableId}/${rowId}/${path}`;
  }

  #guardSettingLoop(module: string, name: string, layer: "team" | "person" | "device", value: Json, lock: boolean | undefined): void {
    const table = layer === "device" ? deviceSettings : settings;
    const rowId = layer === "device" ? module : layer === "person" ? personSettings(module, this.#workspace.kind === "solo", this.person, this.#privateSettings.has(name)) : module;
    if (!rowId) return;
    const checkPath = (path: string, next: unknown) => {
      const key = this.#settingLoopKey(table.id, rowId, path);
      const head = this.store.has(table) ? this.store.table(table).heads(rowId, path)[0] : undefined;
      const current = head?.value ?? null;
      const remote = this.#remoteSettings.has(key) || (!!head && head.stamp.device !== null && head.stamp.device !== this.store.device);
      const plan = this.#settingLoop.plan(key, { current, next, remote }, this.host.clock.now());
      if (!plan.allowed) {
        if (plan.newlyHeld) {
          this.report("config.loop-stop", new Refusal("loop", { en: `Stopped syncing "${name}" after repeated conflicting writes.`, zh: `设置“${name}”因反复冲突写入已暂留在这台设备。` }));
          this.store.refresh(table.id);
        }
        throw new Refusal("loop", { en: "This setting is held locally after repeated conflicting writes.", zh: "这项设置因反复冲突写入已暂留在这台设备。" });
      }
      this.#pendingAuto.set(key, { before: current, remote });
    };
    checkPath(`values/${name}`, value);
    if (layer === "team" && lock !== undefined) checkPath(`locks/${name}`, lock ? value : null);
  }

  #trackSettingsAct(act: Act, local: boolean): void {
    const now = this.host.clock.now(), mine = local || this.store.origin(act);
    for (const change of act.do) {
      if (change.in !== settings.id && change.in !== deviceSettings.id) continue;
      for (const [path, value] of Object.entries(change.set)) {
        const key = this.#settingLoopKey(change.in, change.id, path);
        if (mine) {
          if (act.via === "automatic") {
            const pending = this.#pendingAuto.get(key);
            this.#pendingAuto.delete(key);
            if (pending) this.#settingLoop.commit(key, { before: pending.before, value, remote: pending.remote }, now);
            this.#remoteSettings.delete(key);
          } else {
            this.#settingLoop.release(key);
            this.#remoteSettings.delete(key);
          }
        } else {
          this.#remoteSettings.add(key);
        }
      }
    }
  }

  #reportCorrupt(layerKey: string, actId: string, name: string, field: "values" | "locks"): void {
    const token = `${layerKey}@${actId}`;
    if (this.#corruptReported.has(token)) return;
    this.#corruptReported.add(token);
    this.report("config.corrupt-guard", new Refusal("invalid", { en: `Ignored a damaged value for setting "${name}" (${field}).`, zh: `已忽略设置“${name}”的损坏记录（${field}）。` }));
  }

  #validValue<T>(of: { readonly type: Setting<T>["type"] }, name: string, raw: unknown): T | undefined {
    if (raw === undefined || raw === null) return undefined;
    try { return of.type.check(raw, name); }
    catch { return undefined; }
  }

  #safeValue<T>(of: Setting<T>, raw: unknown, shared: boolean): T | undefined {
    const value = this.#validValue(of, of.id, raw);
    return shared && value !== undefined && hasBlockedSharedValue(of.id, value) ? undefined : value;
  }

  #validLock<T>(of: { readonly type: Setting<T>["type"]; readonly for?: string; readonly locks?: readonly T[] }, name: string, raw: unknown): T | undefined {
    const value = this.#validValue(of, name, raw);
    return value !== undefined && settingLockAllowed(of, value) ? value : undefined;
  }

  #teamConflicts<T>(of: Setting<T>, module: string, locked: boolean, current: T): readonly SettingConflict<T>[] | undefined {
    const row = this.store.lookUp.get(settings, module);
    if (!row) return undefined;
    const target = `${locked ? "locks" : "values"}/${of.id}`;
    const found: SettingConflict<T>[] = [];
    for (const item of row.$.open) {
      if (item.is !== "other-value" || item.field !== target) continue;
      const value = locked ? this.#validLock(of, of.id, item.value) : this.#validValue(of, of.id, item.value);
      if (value === undefined || same(value, current)) continue;
      found.push({ value, locked, wrote: item.wrote });
    }
    return found.length ? found : undefined;
  }

  #isSettingHeld(module: string, name: string, mineId?: string): boolean {
    return this.#settingLoop.isHeld(this.#settingLoopKey(settings.id, module, `values/${name}`))
      || this.#settingLoop.isHeld(this.#settingLoopKey(settings.id, module, `locks/${name}`))
      || (mineId !== undefined && this.#settingLoop.isHeld(this.#settingLoopKey(settings.id, mineId, `values/${name}`)))
      || this.#settingLoop.isHeld(this.#settingLoopKey(deviceSettings.id, module, `values/${name}`));
  }

  #resolve<T>(of: Setting<T>, person: string, observe?: Caller["observe"]): Explained<T> {
    const module = of.id.split(".")[0]!, solo = this.#workspace.kind === "solo";
    const hidden = this.#privateSettings.has(of.id), mineId = personSettings(module, solo, person, hidden);
    const readLayer = (table: typeof settings | typeof deviceSettings, id: string, field: "values" | "locks") => {
      const path = `${field}/${of.id}`, layerKey = this.#settingLoopKey(table.id, id, path);
      const heads = this.store.has(table) ? this.store.table(table).heads(id, path) : [];
      let fallback: { value: T; wrote: Stamp } | undefined;
      for (const head of heads) {
        if (!head.unreadable && head.value === null) return;
        const checked = head.unreadable ? undefined : this.#safeValue(of, head.value, table === settings);
        if (checked === undefined) {
          this.#reportCorrupt(layerKey, head.stamp.act, of.id, field);
          if (!fallback && head.prior) {
            const prior = this.#safeValue(of, head.prior.value, table === settings);
            if (prior !== undefined && (field !== "locks" || settingLockAllowed(of, prior))) fallback = { value: prior, wrote: head.prior.stamp };
          }
          continue;
        }
        if (field !== "locks" || settingLockAllowed(of, checked)) return { value: checked, wrote: head.stamp };
      }
      return fallback;
    };
    const held = this.#isSettingHeld(module, of.id, mineId) ? { held: true as const } : {};
    if (hidden) {
      const mine = mineId && person === this.person && observe?.(settings.id, mineId) !== false && this.store.lookUp.get(settings, mineId)?.$.private
        ? readLayer(settings, mineId, "values") : undefined;
      return mine
        ? { value: mine.value, from: "person", locked: false, wrote: mine.wrote, reset: { for: "person", to: of.normal, from: "normal" }, ...held }
        : { value: of.normal, from: "normal", locked: false, wrote: null, ...held };
    }
    if (of.for === "device") {
      const local = readLayer(deviceSettings, module, "values");
      return local
        ? { value: local.value, from: "device", locked: false, wrote: local.wrote, reset: { for: "device", to: of.normal, from: "normal" }, ...held }
        : { value: of.normal, from: "normal", locked: false, wrote: null, ...held };
    }
    const locked = !solo ? readLayer(settings, module, "locks") : undefined;
    if (locked) {
      const conflicts = this.#teamConflicts(of, module, true, locked.value);
      return { value: locked.value, from: "team", locked: true, wrote: locked.wrote, ...(conflicts ? { conflicts } : {}), ...held };
    }
    const team = readLayer(settings, module, "values");
    if (!solo && !team && of.unverified !== undefined && this.store.teamRights?.refusedSetting(settings.id, module, of.id)) {
      return { value: of.unverified, from: "team", locked: true, wrote: null, ...held };
    }
    const conflicts = !solo && team ? this.#teamConflicts(of, module, false, team.value) : undefined;
    const conflictField = conflicts ? { conflicts } : {};
    if (of.for === "team" || (!solo && of.when?.role === "maintainer")) {
      return team
        ? { value: team.value, from: "team", locked: false, wrote: team.wrote, ...(!same(team.value, of.normal) ? { reset: { for: "team", to: of.normal, from: "normal" } } : {}), ...conflictField, ...held }
        : { value: of.normal, from: "normal", locked: false, wrote: null, ...held };
    }
    const mine = (mineId ? readLayer(settings, mineId, "values") : undefined)
      ?? (!solo && this.#soloPerson === person ? readLayer(settings, `${module}@me`, "values") : undefined);
    const local = readLayer(deviceSettings, module, "values");
    if (local) {
      const below = mine ? { to: mine.value, from: "person" as const } : team ? { to: team.value, from: "team" as const } : { to: of.normal, from: "normal" as const };
      return { value: local.value, from: "device", locked: false, wrote: local.wrote, ...(!solo && team ? { team: team.value } : {}), reset: { for: "device", ...below }, ...conflictField, ...held };
    }
    if (mine) {
      const below = team ? { to: team.value, from: "team" as const } : { to: of.normal, from: "normal" as const };
      return { value: mine.value, from: "person", locked: false, wrote: mine.wrote, ...(!solo && team ? { team: team.value } : {}), reset: { for: "person", ...below }, ...conflictField, ...held };
    }
    if (team) return { value: team.value, from: "team", locked: false, wrote: team.wrote, ...conflictField, ...held };
    return { value: of.normal, from: "normal", locked: false, wrote: null, ...held };
  }

  #switched(tx: Tx, id: string, on: boolean): { readonly along: readonly string[]; readonly says: Words } {
    const target = this.#parts.get(id), solo = this.#workspace.kind === "solo", mine = personSettings("orbit", solo, this.person);
    const val = (key: string) => tx.get(deviceSettings, "orbit")?.values[key] ?? (mine ? tx.get(settings, mine)?.values[key] : undefined)
      ?? (!solo && this.#soloPerson === this.person ? tx.get(settings, "orbit@me")?.values[key] : undefined) ?? tx.get(settings, "orbit")?.values[key];
    const next = new Map<string, boolean>(), deps = new Set<Part>();
    if (target) {
      const walk = (p: Part) => { for (const d of p.dependants) if (!deps.has(d)) { deps.add(d); walk(d); } };
      walk(target);
      for (const p of this.#parentsFirst) next.set(p.id, this.#when(p.of.when) && (p.of.fixed === true || val(`on.${p.id}`) !== false) && (p.of.needs ?? []).every(n => next.get(n.id) === true));
    }
    const along = this.#parentsFirst.filter(p => deps.has(p) && next.get(p.id) !== p.on);
    const label = (p: Part | undefined, fallback: string): Words => p?.of.name ?? { en: fallback, zh: fallback };
    const main = label(target, id), enMore = along.map(p => label(p, p.id).en).join(", "), zhMore = along.map(p => label(p, p.id).zh).join("、");
    const says: Words = on
      ? { en: (along.length ? `Switched on ${main.en} (and ${enMore}).` : `Switched on ${main.en}.`).slice(0, 1000),
          zh: (along.length ? `已启用“${main.zh}”（${zhMore} 也已启用）。` : `已启用“${main.zh}”。`).slice(0, 1000) }
      : { en: (along.length ? `Switched off ${main.en} (and ${enMore}). Notes and records stay.` : `Switched off ${main.en}. Notes and records stay.`).slice(0, 1000),
          zh: (along.length ? `已停用“${main.zh}”（${zhMore} 也已停用）。笔记和记录都会留着。` : `已停用“${main.zh}”。笔记和记录都会留着。`).slice(0, 1000) };
    return { along: along.map(p => p.id), says };
  }

  #syncSettingOff(): boolean {
    if (this.#workspace.kind !== "solo") return false;
    if (!this.store.has(deviceSettings) || this.store.unavailable(deviceSettings.id)) return false;
    const heads = this.store.table(deviceSettings).heads("sync", "values/sync.git");
    return !heads.some(head => head.unreadable || (head.value !== null && head.value !== false));
  }

  #value(module: string, name: string, person = this.person, observe?: Caller["observe"]): unknown {
    const read = (of: typeof settings | typeof deviceSettings, id: string): unknown => this.store.lookUp.get(of, id)?.values[name];
    const solo = this.#workspace.kind === "solo", hidden = this.#privateSettings.has(name), id = personSettings(module, solo, this.person, hidden);
    if (hidden) {
      if (!id || person !== this.person || observe?.(settings.id, id) === false) return undefined;
      const row = this.store.lookUp.get(settings, id);
      return row?.$.private ? row.values[name] : undefined;
    }
    return read(deviceSettings, module) ?? (id && read(settings, id))
      ?? (!solo && this.#soloPerson === this.person ? read(settings, `${module}@me`) : undefined) ?? read(settings, module);
  }

  #apply(): void {
    const turnedOn: Part[] = [], turnedOff: Part[] = [];
    for (const part of this.#parentsFirst) {
      const on = this.#when(part.of.when) && (part.of.fixed === true || this.#value("orbit", `on.${part.id}`) !== false)
        && (part.of.needs ?? []).every(need => this.part(need.id).on);
      if (on === part.on) continue;
      part.on = on;
      (on ? turnedOn : turnedOff).push(part);
    }
    if (turnedOn.length || turnedOff.length) this.#notify();
    for (const part of turnedOff) {
      this.#follows.forget(part);
      part.failure = undefined;
      void part.stop();
    }
    for (const part of turnedOn) {
      this.#follows.catchUp(part);
      if (part.of.alarms && this.store.ready) void this.#arm(part);
      if (part.of.guards === true) void part.start().then(() => this.rightsChanged(), () => this.rightsChanged());
    }
    for (const part of this.#parts.values()) for (const gift of part.of.gives ?? []) {
      if (!part.on || !this.#when(gift.when)) {
        this.#points.take(gift);
      } else if (!this.#points.has(gift)) {
        this.#points.place(gift, {
          id: gift.id, module: part.id, data: gift.data, ...(gift.order !== undefined ? { order: gift.order } : {}),
          get code() { return part.living?.handlers.gives?.[gift.id]; },
          load: async () => (await part.start()).handlers.gives?.[gift.id],
        });
        if (gift.to.eager && this.#points.watched(gift.to) && !part.living) void part.start().catch(() => undefined);
      }
    }
  }

  #hold(of: Collection<any>, end: Pick<Ends, "defer">): void {
    this.#holds.set(of.id, (this.#holds.get(of.id) ?? 0) + 1);
    end.defer(() => {
      const left = this.#holds.get(of.id)! - 1;
      if (left) return void this.#holds.set(of.id, left);
      this.#holds.delete(of.id);
      if (!this.#stop.signal.aborted) void this.store.unload(of, () => this.#holds.has(of.id));
    });
  }

  /** Host-only: updates whether this device's person is a verified maintainer. Unknown never counts as maintainer. */
  setRole(role: When["role"] | null | undefined): void {
    if (this.#closing || this.#stop.signal.aborted) return;
    const next = role === "maintainer" ? "maintainer" : undefined;
    if (next === this.#environment.role) return;
    const { role: _previous, ...rest } = this.#environment;
    this.#environment = next ? { ...rest, role: next } : rest;
    this.#apply();
    this.#notify();
    this.rightsChanged();
  }

  rightsChanged(act?: Act, local = false): void { this.store.refresh(); this.#answers.refresh(act, local, true); for (const show of this.#rights) void this.work.watch("rights", () => show(act, local)); }

  press(plan?: string): Gesture { return this.#gate.press(plan); }

  stay(speaker: Speaker, signal: AbortSignal): Stay {
    const parent = this.#voices.of(speaker)!;
    const end = new AbortController(), cause = { ...parent, signal: end.signal }, before = new Set<() => void | Promise<void>>();
    let closing: Promise<void> | undefined;
    const finish = () => closing ??= (async () => {
      if (before.size) await this.work.watch("view", () => this.work.limit(1000, undefined, () => Promise.all([...before].map(last => this.work.watch("view", last)))));
      end.abort();
      this.#views.delete(finish);
    })();
    const until = AbortSignal.any([signal, speaker.signal]);
    if (until.aborted) end.abort();
    else until.addEventListener("abort", () => void finish(), { once: true, signal: end.signal });
    const stay: Stay = {
      ...this.#speaker(cause), ...this.#watch(cause),
      on: (heard, hear) => {
        if (cause.signal.aborted) return;
        const tell = (value: unknown, from: Caller) => this.work.limit(60_000, cause.signal, turn =>
          this.#voices.hearing(cause.signal, this.#voices.heard(cause.signal, from, turn), caller => hear(value as never, caller)));
        cause.signal.addEventListener("abort", this.#listen(heard, tell, cause.signal), { once: true });
      },
      leaving: last => { if (!cause.signal.aborted) { before.add(last); this.#views.add(finish); } },
    };
    return this.#voices.give(Object.freeze(stay), cause);
  }





  #watch(owner: Caller, part?: Part, observe = owner.run && this.#gate.moduleReads(() => [owner]).observe): Watch {
    const { by, signal } = owner;
    const draw = (scope: AbortSignal, name: string, show: (caller: Speaker) => unknown, act?: Act | Caller, local = false) => this.#voices.draw(owner, part, scope, name, show, act, local);
    const watch = (start: (scope: AbortSignal) => void): Stop => {
      const end = new AbortController();
      if (!signal.aborted) start(AbortSignal.any([signal, end.signal]));
      return () => end.abort();
    };
    return {
      ...this.#gate.look(by, signal, observe, of => !!part && (part.owns(of) || part.of.guards === true), part?.of.guards === true ? part : undefined),
      me: by.person, workspace: this.#workspace, deviceKind: this.#environment.device === "phone" ? "phone" : "computer", signal,
      now: () => this.host.clock.now(),
      role: () => by.person === this.person ? this.#environment.role : undefined,
      say: (words, values = {}) => words[this.#language()].replace(/\{([^{}]+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token),
      answer: (operation, input, show, failed) => watch(scope => this.#answers.watch(owner, operation, input, (answer, act, local, error) => {
        if (error !== undefined) return failed ? failed(error) : this.report(operation.id, error);
        draw(scope, operation.id, caller => show(answer, caller), act, local);
      }, scope)),
      modules: show => watch(scope => {
        const tell = () => draw(scope, "modules", caller => show(freeze([...this.#parts.values()].map(part => ({
          of: part.of, get state() { return part.state; }, takes: part.dependants.map(one => one.id), ...(part.failure && { says: part.failure.says }),
        }))), caller));
        this.#states.add(tell);
        scope.addEventListener("abort", () => this.#states.delete(tell), { once: true });
        tell();
      }),
      setting: of => this.#resolve(of, by.person, observe).value,
      explain: of => this.#resolve(of, by.person, observe),
      isOn: of => this.#parts.get(of.id)?.on ?? false,
      live: (of, query, show) => watch(scope => {
        if (owner.run?.shared) observe?.(of.id);
        this.#hold(of, { defer: end => scope.addEventListener("abort", end, { once: true }) });
        const key = Object.keys(of.key ?? {})[0] ?? "id";
        this.store.live(of, { ...query, where: row => {
          const id = (row as Record<string, string>)[key]!;
          return (!owner.run || observe?.(of.id, id) !== false) && this.#gate.sees(by, of, id) && (query.where?.(row) ?? true);
        } },
          (rows, act, difference) => draw(scope, of.id, caller => show(rows, freeze(difference) as Difference<KeyOf<typeof of>>, caller), act, of.place === "device"), scope);
        void this.#gate.openForSight(of).catch(error => this.report(of.id, error));
      }),
      items: (point, show) => watch(scope => {
        const present = (from?: Caller) => draw(scope, point.id, caller => show(this.#points.items(point), caller), from);
        const tell = (from?: Caller): void => this.work.frame(tell, () => present(from));
        this.#points.watch(point, tell, scope);
        if (point.eager) for (const part of this.#parts.values()) if (part.on && !part.living && part.of.gives?.some(g => g.to === point && this.#when(g.when))) void part.start().catch(() => undefined);
        present();
      }),
      settings: (list, show) => watch(scope => {
        const ids = new Set(list.map(one => one.id.split(".")[0]));
        let previous: unknown[] | undefined;
        const tell = (_: unknown, act?: Act) => {
          const next = list.map(one => {
            const exp = this.#resolve(one, by.person, observe);
            return [exp.value, exp.from, exp.locked, exp.wrote?.act ?? null, exp.team ?? null, exp.reset?.for ?? null, exp.reset?.to ?? null];
          });
          if (previous && next.every((value, index) => same(value, previous![index]))) return;
          previous = next;
          draw(scope, "settings", show, act, act?.do.every(c => c.in === deviceSettings.id));
        };
        for (const table of [settings, deviceSettings]) this.store.live(table, { where: row => ids.has(row.id.split("@")[0]) }, tell, scope);
      }),
      rights: show => watch(scope => {
        const tell = (act?: Act, local?: boolean) => draw(scope, "rights", show, act, local);
        this.#rights.add(tell);
        scope.addEventListener("abort", () => this.#rights.delete(tell), { once: true });
      }),
    };
  }

  #context(part: Part, alive: Pick<Alive, "signal" | "end">): Context {
    const { signal, end } = alive, prefix = `${part.id}:`;
    const living = (): void => { if (signal.aborted) throw new Refusal("off", `"${part.id}" is no longer running`, { module: part.id }); };
    const caller: Caller = { by: { person: this.person }, via: "automatic", signal };
    freeze(caller.by);
    const reads = this.#gate.moduleReads(() => this.#voices.at(signal));
    const watch = this.#watch(caller, part, reads.observe);
    const services = new Map<Service, unknown>();
    const own = this.#voices.voice(signal, part);
    const { get, all } = this.#gate.look(caller.by, signal, (name, id) => { own.observe(name); return reads.follow(name, id); });
    const voice = this.#voices.give(Object.freeze<Context["own"]>({ ...this.#speaker(own), get, all }), own);
    const source = (from?: Speaker, use?: "job" | "emit"): Caller => {
      this.#gate.outside();
      const turn = from ? this.#voices.of(from) : use === "emit" && this.#voices.busy(signal) ? own : this.#voices.source(caller);
      if (!turn || turn.signal.aborted) throw new Refusal("over", "the callback is over");
      if (!turn.own) return turn;
      if (turn.own !== part || !(use === "job" || use === "emit" && !from)) throw denied();
      return this.#voices.inheritHops(signal, turn);
    };
    const look: Context["look"] = from => {
      living();
      const turn = from && source(from);
      if (!turn || turn.run?.signal.aborted) throw new Refusal("over", "the callback is over");
      const reads = this.#gate.moduleReads(() => [turn]);
      const observe: NonNullable<Caller["observe"]> = (name, id) => {
        if (signal.aborted || turn.run?.signal.aborted) return false;
        this.#gate.outside();
        return reads.observe(name, id);
      };
      const { by, readPrivate, nameOf, get, all, deleted, deletedOf, fate, wrote } = this.#gate.look(turn.by, turn.signal, observe);
      const known = (of: AnyCollection) => {
        if (this.store.has(of)) return this.store.table(of).of === of;
        observe(of.id);
        return false;
      };
      return {
        by, readPrivate, nameOf, deleted, deletedOf, fate, wrote,
        requested: requestOf(turn, this.person),
        sharedAnswer: turn.run ? turn.run.shared : turn.by.agent !== undefined, confine: readers => this.#gate.confine(turn, readers),
        get: (of, id) => known(of) ? get(of, id) : undefined,
        all: (of, scope) => known(of) ? all(of, scope) : [],
      };
    };
    const privateFiles = this.store.privateFiles, host = this.host;
    const context: Context = {
      ...watch, look, own: voice, device: this.store.device,
      keptSoloSettings: this.#soloPerson === this.person,
      get privateCarried() { return privateFiles.carried && host.carrier !== undefined && host.carrier.kind !== "none"; },
      linked: this.store.log.linked,
      reread: () => { living(); return this.reread(); },
      receiveLog: async paths => {
        await Promise.all(paths.map(path => this.store.look(path)));
        if (paths.some(path => this.store.log.unread.has(path))) throw new Refusal("uncertain", "Received records could not be verified");
      },
      readyToFoundTeam: async () => {
        if (!this.host.keys || !this.store.teamRights || !part.of.collections?.some(of => of.teamRight === "roster")) return false;
        const { unread, missing, unwritten } = await this.store.check();
        return !unread.length && !missing.length && !unwritten;
      },
      signedRuns: (device, key) => this.store.log.signedBy(device, key),
      teamActs: () => this.store.teamActs(),
      isPrivateAct: act => this.store.privateAct(act),
      reviewTeamWrites: (judge, known) => {
        if (!this.store.teamRights || !part.of.collections?.some(of => of.teamRight === "roster")) throw new Refusal("forbidden", "Only the roster owner can check team records");
        return this.store.teamRights.review(judge, alive.signal, known);
      },
      inspectLog: (name, raw) => this.store.log.decode(name, raw, false, true),
      preservesLog: (original, candidate) => this.store.preservesLog(original, candidate),
      acceptedErases: () => this.store.acceptedErases(),
      unbackedErases: () => this.store.unbackedErases(),
      work: this.work.jobs(prefix, signal, named => {
        const from = source(named, "job");
        return turn => this.#speaker(this.#voices.bind(signal, { ...from, via: from.own ? "module" : "automatic", signal: turn }, true));
      }, named => {
        const { by, run: scope } = source(named);
        const life = scope ? AbortSignal.any([signal, scope.signal, scope.reads.signal]) : signal;
        return async (at, key, run, later) => {
          const req = await this.store.hash([by.person, by.agent?.id ?? null, ["alarm", key, at]]);
          if (life.aborted || this.store.keys.has(req)) return;
          if (this.#active && this.#active.device !== this.store.device && this.host.clock.now() < at + 600_000) return later();
          await run();
          if (!life.aborted) await this.store.commit({ by, via: "automatic", op: "runtime.rang", req, sum: req, do: [] }, life);
        };
      }),
      has: service => this.#has(part.id, service),
      use: <T>(service: Service<T>, from?: Speaker | Eye): T => {
        living();
        const inspection = from && !("call" in from) ? this.#gate.inspecting(from) : undefined;
        if (from && !("call" in from) && (!inspection || inspection.signal.aborted || service.only !== "named")) throw denied();
        const speaker = from && "call" in from ? from : undefined;
        if (inspection?.own || speaker && this.#voices.of(speaker)?.own) throw denied();
        if (!this.#has(part.id, service)) throw new Refusal("off", service.missing, this.#services.has(service) ? { module: part.id, unnamed: service.id } : null);
        if (service === kernelProof) return slot(services, service, (): KernelProof => ({
          share: (judge, stop) => this.store.shareProof(judge, stop),
          unconfirmed: () => this.store.unconfirmed(),
          watch: (hear, stop) => this.store.watchProof(hear, stop),
          ownUnsignedGroups: () => this.store.ownUnsignedGroups(),
        })) as T;
        if (service === kernelErase) return slot(services, service, (): KernelErase => ({
          device: this.store.device,
          share: (rights, stop) => this.store.shareErase(rights, stop),
          isErased: (col, id) => this.store.isErased(col, id),
          erasedTargets: () => this.store.erasedTargets(),
          pendingCopyScrubs: () => this.store.pendingCopyScrubs(),
          copiesScrubbed: act => this.store.copiesScrubbed(act),
          erase: (input, fromSpeaker, stop) => {
            const turn = fromSpeaker ? this.#voices.of(fromSpeaker) : undefined;
            if (input.scope === "shared" && (turn?.via !== "window" || turn.by.agent || turn.by.person !== this.person ||
              turn.pressed?.owner !== part.id || turn.pressed.operation !== "store.erase" || turn.signal.aborted || !turn.pressed.take()))
              throw new Refusal("person-only", "a personal confirmation is required");
            const request = turn ? this.#gate.reachRequest(turn) : undefined;
            return this.store.erase({ ...input, ...(request && { req: request.req, sum: request.sum }) }, stop ?? signal);
          },
          redactOwn: stop => this.store.redactOwn(stop ?? signal),
          validRedaction: (original, candidate, rule) => this.store.validRedaction(original, candidate, rule),
          inspect: (targets, by, allowPrivate) => this.store.inspectEraseTargets(targets, by, allowPrivate),
          revisionOf: (of, key) => this.store.revisionOf(of, key),
          wasUndone: ids => this.store.wasUndone(ids),
          status: () => this.store.eraseStatus(),
          environment: async (scope?: "private" | "shared") => {
            const carrier = this.host.carrier?.kind ?? "none";
            const hostGitBackup = typeof this.host.privacy?.gitBackup === "function"
              ? this.host.privacy.gitBackup()
              : this.host.privacy?.gitBackup === true;
            const gitBackup = carrier === "git" || hostGitBackup || (this.#workspace.kind === "solo" && this.#value("git", "git.backup") === true);
            const privateInBackup = this.host.privacy?.includeInBackup === true;
            let privateWasTracked: boolean | "unknown" = false;
            if (scope !== "shared" && !privateInBackup) {
              const check = this.host.privacy?.privateHistory ?? this.host.privacy?.git;
              if (check) {
                try {
                  const proof = await check();
                  privateWasTracked = proof === "tracked" || proof === "history"
                    ? true
                    : proof === "excluded" || proof === "none"
                      ? false
                      : "unknown";
                } catch {
                  privateWasTracked = "unknown";
                }
              } else if (gitBackup) {
                privateWasTracked = "unknown";
              }
            }
            return {
              workspace: this.#workspace.kind,
              carrier,
              gitBackup,
              privateInBackup,
              privateWasTracked,
              otherDevices: this.store.log.otherDevices(),
              localOnly: carrier === "none" || (scope !== "shared" && !this.store.log.privacy.carried),
            };
          },
          onErased: (hear, life) => {
            const stop = AbortSignal.any([signal, life]);
            if (stop.aborted) return;
            this.#eraseListeners.add(hear);
            stop.addEventListener("abort", () => this.#eraseListeners.delete(hear), { once: true });
          },
          onRewriteStatus: (hear, life) => {
            const stop = AbortSignal.any([signal, life]);
            if (stop.aborted) return;
            this.#rewriteListeners.add(hear);
            stop.addEventListener("abort", () => this.#rewriteListeners.delete(hear), { once: true });
          },
          onUndo: (hear, life) => {
            const stop = AbortSignal.any([signal, life]);
            if (stop.aborted) return;
            this.#undoListeners.add(hear);
            stop.addEventListener("abort", () => this.#undoListeners.delete(hear), { once: true });
          },
        })) as T;
        if (service === agentEntry) return slot(services, service, (): AgentEntry => ({
          get: (speaker, of, key) => {
            const caller = this.#voices.of(speaker);
            if (signal.aborted || !caller?.run || caller.signal.aborted || caller.run.signal.aborted) return undefined;
            return look(speaker).get(of, key);
          },
          drew: speaker => {
            const caller = this.#voices.of(speaker);
            if (caller?.run) this.#gate.checkLent(caller.run);
            return !caller?.run || caller.signal.aborted || caller.run.signal.aborted || caller.run.reads.signal.aborted;
          },
          lent: speaker => {
            const caller = this.#voices.of(speaker);
            if (!caller?.run) return [];
            return [...caller.run.lent].map(entry => {
              const cut = entry.indexOf("\0");
              return { in: entry.slice(0, cut), id: entry.slice(cut + 1) };
            });
          },
          open: ({ agent, from, signal: until, bounds, answer }) => {
            if (!from || signal.aborted || until.aborted) throw new Refusal("over", "the run is over");
            const parent = source(from);
            const { id, model, session } = agent;
            const by = { person: this.person, agent: { id, ...(model !== undefined && { model }), ...(session !== undefined && { session }) } };
            if (!namedAuthor(by)) throw new Refusal("invalid", "a named agent is required");
            const lifetime = AbortSignal.any([signal, until, ...(parent.run ? [parent.run.signal] : [])]);
            const scope = parent.run ?? this.#gate.answer(parent.by.person === this.person && !parent.by.agent ? answer : undefined);
            const run = { ...scope, by, id: this.host.random(16), signal: lifetime, bounds: [...parent.run?.bounds ?? [], bounds] };
            return this.#speaker({ by, via: "agent", signal: lifetime, run, hops: (parent.hops ?? 0) + 1, ...(parent.cause && { cause: parent.cause }) });
          },
        })) as T;
        const provider = this.#services.get(service) as Provider<T>;
        const given = (turn: Caller, life: AbortSignal): T => {
          if (!provider || typeof provider !== "object" || !("for" in provider) || typeof provider.for !== "function") return provider as T;
          const [only, other] = from ? [] : this.#voices.at(signal), who = only && !other ? only : turn;
          const readPrivate = this.#gate.look(who.by, life, from ? this.#gate.moduleReads(() => [who]).observe : reads.observe).readPrivate;
          const press = from && turn.pressed?.owner === part.id ? turn.pressed : undefined;
          const via = from && requestOf(who, this.person);
          const localOperation = from && who.cause && this.#gate.localOperation(who.cause);
          const base = { module: part.id, by: who.by, signal: life, readPrivate,
            ...(via && { via }), ...(localOperation && { localOperation }) };
          return provider.for(Object.freeze(press ? {
            ...base, pressed: true as const, operation: press.operation, takePress: () => !life.aborted && press.take(),
          } : { ...base, pressed: false as const }));
        };
        const both = (turn: Caller) => turn === caller ? signal : AbortSignal.any([signal, turn.signal]);
        if (service.only === "named") {
          const turn = inspection ?? (speaker ? source(speaker) : caller), life = both(turn);
          return held(service as Service<object>, given(turn, life) as object, life, () => {
            living();
            if (life.aborted) throw new Refusal("over", "the callback is over");
          }) as T;
        }
        if (!provider || typeof provider !== "object" || !("for" in provider)) return provider as T;
        const turn = source(speaker), bind = () => given(turn, both(turn));
        return turn === caller ? slot(services, service, bind) as T : bind();
      },
      index: (of, make, changed) => {
        living();
        if (!part.owns(of) || part.living) throw new Refusal("not-allowed", "only a module starting its own collection can index it");
        const index = make((key, field) => {
          living();
          return this.store.lookUp.wrote(of, key, field);
        });
        this.store.liveIndex(of, index, signal, act => this.work.frame(index, () => {
          if (!signal.aborted) this.#voices.draw(caller, part, signal, of.id, changed, act, of.place === "device");
        }));
        return index;
      },
      newest: reads.newest,
      emit: (heard, value, from) => {
        living();
        if (heard === operationEnded || heard === thrown) throw denied();
        const cause = source(from, "emit");
        this.#voices.step(cause);
        for (const hear of this.#hears.get(heard) ?? []) void this.work.watch(heard.id, async () => {
          try { await hear(freeze(value), cause); } catch (error) { if (!this.#endedOff(hear, error)) throw error; }
        });
      },
      hear: (heard, hear) => {
        living();
        const tell = (value: any, from: Caller) => this.work.limit(60_000, heard === leaving ? AbortSignal.any([signal, from.signal]) : signal, turn =>
          hear(value, this.#speaker(this.#voices.heard(signal, from, turn, part))));
        const stop = this.#listen(heard, tell, signal);
        let left = false;
        const leave = () => { if (left) return; left = true; signal.removeEventListener("abort", leave); stop(); };
        signal.addEventListener("abort", leave, { once: true });
        end.defer(leave);
        if (signal.aborted) leave();
      },
      give: (point, item, from) => {
        living();
        const cause = source(from), token = { to: point };
        this.#points.place(token, item, { ...cause, hops: this.#voices.step(cause) });
        end.defer(() => this.#points.take(token));
      },
      defer: undo => { living(); end.defer(undo); },
    };
    return Object.freeze(context);
  }

  count(): Record<string, number> {
    const { jobs, timers, frames } = this.work.open, sum = (all: Iterable<{ size: number }>): number => [...all].reduce((total, one) => total + one.size, 0);
    return { jobs, timers, frames, lives: this.store.watched, hears: sum(this.#hears.values()), gifts: this.#points.gifts, watching: this.#points.watching, tables: this.#holds.size, todo: this.#follows.open };
  }

  async still(): Promise<void> { do { await this.work.rest(); await this.store.log.settle(); await this.host.clock.frame(); } while (this.work.open.jobs > 0 || this.work.open.frames > 0); }

  async reread(): Promise<void> {
    await this.store.look();
    const from = { by: { person: this.person }, via: "automatic", signal: this.#stop.signal };
    await Promise.all([...this.#hears.get(rereading) ?? []].map(hear => this.work.watch(rereading.id, () => hear(null, from))));
  }

  async leaving(): Promise<void> {
    const value = Object.freeze({ until: new Date(this.host.clock.now() + 3000).toISOString() });
    try {
      await this.work.limit(3000, this.#stop.signal, async signal => {
        const from = { by: { person: this.person }, via: "automatic", signal };
        await Promise.all([...this.#hears.get(leaving) ?? []].map(hear => this.work.watch(leaving.id, () => hear(value, from))));
        await this.store.log.settle();
      });
    } catch (error) { this.report(leaving.id, error); }
  }

  async close(): Promise<{ unwritten: number }> {
    if (this.#closing) return this.#closing;
    if (--this.#owners > 0) return { unwritten: this.store.log.waiting };
    return this.#closing = this.#finish();
  }

  async #finish(): Promise<{ unwritten: number }> {
    try {
      await Promise.all([...this.#views].map(finish => finish()));
      this.#follows.hold();
      for (const part of this.#parts.values()) part.on = false;
      await this.work.watch("orbit", () => this.work.limit(PATIENCE, undefined, () => Promise.all([...this.#parts.values()].map(part => part.stop()))));
      await this.work.limit(PATIENCE, undefined, async signal => {
        await this.store.log.settle();
        if (!signal.aborted && !this.store.log.waiting) await this.store.saveNow();
      });
    } catch (error) { this.report("orbit", error); }
    finally { this.#stop.abort(); this.work.end(); Orbit.#homes.delete(this.#root); }
    return { unwritten: this.store.log.waiting };
  }
}
