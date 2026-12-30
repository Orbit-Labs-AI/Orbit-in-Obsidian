import { cannot, requests, type Driver, type Handoff, type RunKey, type Terms, type Why } from "../../contracts/agent.ts";
import { without } from "../../contracts/agent-state.ts";
import type { Answering, Draft } from "../../contracts/answer.ts";
import { packer, type Packer, type Reader } from "../../contracts/context.ts";
import { askProgram, crewCannot, crewLimits, noteModels, OWN_MODEL, type Assignment, type PartPlace, type PartWork, type PartWorker, type ProgramKind, type ProgramModel, type ProgramSummary } from "../../contracts/crew.ts";
import type { Ask, NewRequest } from "../../contracts/mention.ts";
import { digest, Refusal, type Context, type Item, type Speaker } from "../../kernel/index.ts";
import { isConfirmed, questionFor, Readings, sentOf, sharedAtPublication } from "../../shared/agent/question.ts";
import { converse, report, whyRefused } from "./converse.ts";
import type { Harness, Launch, Question } from "./harness.ts";
import { piAccount } from "./pi-profile.ts";
import type { Programs } from "./programs.ts";
import { Starts } from "./starts.ts";

const MOST_READ = 60_000;
const ANSWERING = { zh: "正在回答", en: "Answering" } as const;
const ANSWERING_WITH = { zh: "正在使用 {model} 回答", en: "Answering with {model}" } as const;
const ownModel = (program: ProgramSummary): string | undefined => program.models.find(one => one.model === OWN_MODEL)?.model ?? program.models[0]?.model;

export interface Parts { readonly programs: Programs; readonly answers: Pick<Answering, "begin">; readonly starts: Starts; readonly harness: Harness }

/** Retries a start refused with off until the device has granted the program's path, since a resumed part can ask before the grant is known. */
class RetryingStarts extends Starts {
  readonly #base: Starts;
  readonly #context: Context;
  readonly #signal: AbortSignal;
  readonly #doorRefused: () => boolean;
  constructor(base: Starts, context: Context, signal: AbortSignal, doorRefused: () => boolean) {
    super();
    this.#base = base;
    this.#context = context;
    this.#signal = signal;
    this.#doorRefused = doorRefused;
  }
  override set(run: RunKey, start: () => Promise<void>): void {
    this.#base.set(run, async () => {
      for (let tries = 0; ; tries++) {
        try { await start(); return; }
        catch (error) {
          if (!(error instanceof Refusal) || error.code !== "off" || tries >= 20 || this.#signal.aborted || this.#doorRefused()) throw error;
          await new Promise<void>(resolve => { this.#context.work.after(50, `open:${run}`, () => resolve()); });
        }
      }
    });
  }
  override forget(run: RunKey): void { this.#base.forget(run); }
  override isRunning(run: RunKey): boolean { return this.#base.isRunning(run); }
  override begin(run: RunKey): Promise<void> { return this.#base.begin(run); }
}

/** Asks a program that is installed on this computer, once for each run, and writes its answer as that of the agent with its name. */
export class ProgramDriver implements Driver {
  readonly #context: Context;
  readonly #kind: ProgramKind;
  readonly #parts: Parts;
  readonly #readings: Readings;
  #packers: readonly Item<Record<never, never>, Packer>[] = [];

  readonly #worker: PartWorker;

  constructor(context: Context, kind: ProgramKind, parts: Parts) {
    this.#context = context;
    this.#kind = kind;
    this.#parts = parts;
    this.#worker = { owner: context.me, permits: (input, at) => this.#permits(input, at), work: part => this.#part(part) };
    context.items(packer, all => { this.#packers = all; });
    this.#readings = new Readings(async () => {
      const [one, more] = this.#packers;
      if (!one || more) throw cannot("unavailable");
      return one.load();
    }, MOST_READ);
  }

  #terms({ model, thinking }: { readonly model?: string | null; readonly thinking?: string | null }, program: ProgramSummary): Terms {
    const chosen = program.models.find(one => one.model === (model ?? OWN_MODEL)), level = thinking ?? null;
    if (!chosen || chosen.blocked || (level !== null && !chosen.levels.includes(level))) throw cannot("unavailable", chosen?.blocked ?? undefined);
    return {
      model: model ?? OWN_MODEL, thinking: level, account: this.#kind === "pi" ? piAccount(program.notice.id) : `program:${this.#kind}`, destination: program.provider ?? model?.split("/")[0] ?? program.name,
      seal: digest(JSON.stringify([program.executable, program.version, program.notice.id, model ?? OWN_MODEL, level])),
    };
  }

  #stands(launch: Launch, terms: Terms): boolean {
    const { programs: known } = this.#parts, now = known.about(this.#kind);
    return now.connected && now.executable === launch.executable
      && (this.#kind !== "pi" || piAccount(now.notice.id) === terms.account && known.piDetails()?.folder === launch.folder && now.models.some(model => model.model === terms.model));
  }

  async terms(request: NewRequest, as: Reader): Promise<Terms> {
    const { ask } = request, { programs: known } = this.#parts;
    if (!known.canRunHere) throw cannot("no-home");
    const program = known.about(this.#kind), may = as.may(askProgram);
    if (!program.connected) throw cannot("unavailable", program.says);
    if (this.#kind === "pi" && (ask.asker !== this.#context.me || ask.to.person !== this.#context.me)) throw cannot("not-trusted");
    if (program.bounds === "unbounded-own" && ask.asker !== ask.to.person) throw cannot("not-trusted");
    if (!may.yes) throw cannot("rule", may.says);
    const terms = this.#terms(ask.wish, program);
    try {
      const changed = await this.#readings.before(as, ask);
      if (changed) throw cannot("unavailable", changed);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      throw cannot(error.code === "too-long" ? "too-long" : "unavailable", error.says);
    }
    return terms;
  }

  async run(handoff: Handoff): Promise<Why | null> {
    const { ask, as, request, run, terms, signal } = handoff, { work } = this.#context, { answers, starts, harness, programs: known } = this.#parts;
    const program = known.about(this.#kind);
    if (!program.connected || !program.executable || this.#terms(handoff.ask.wish, program).seal !== terms.seal) return "changed";
    if (this.#kind === "pi" && (ask.asker !== this.#context.me || ask.to.person !== this.#context.me)) return "rule";
    const folder = this.#kind === "pi" ? await known.preparePi(program.executable, signal) : undefined;
    if (folder === null) return "signed-out";
    const { newer, read } = this.#readings.during(as, ask), isBounded = program.bounds !== "unbounded-own";
    const may = (me: Speaker): boolean => this.#context.get(requests, request)?.state === "working" && [me, as].every(one => one.may(askProgram, { request, run }).yes);
    const compose = async (me: Speaker) => {
      const reading = await read();
      if (!isConfirmed(ask, reading)) return { why: "changed" } as const;
      if (!may(me)) return { why: "rule" } as const;
      return reading.isCurrent() ? reading : { why: "changed" } as const;
    };
    const ready = () => work.run({ lane: "now", signal }, compose).catch((error: unknown) => {
      if (!signal.aborted) report(this.#context, error);
      return { why: whyRefused(error) };
    });
    let draft: Draft | undefined, shared: Set<string> | undefined;
    const question: Question = async () => {
      const reading = await ready();
      if ("why" in reading) return reading;
      const sent = sentOf(reading.packet), isShared = this.#context.workspace.kind === "team";
      if (isShared && !sent.hasPrivate) shared = new Set(sent.sources.map(source => source.address));
      draft = answers.begin(handoff, { ...sent, hasPrivate: sent.hasPrivate || (isShared && !isBounded) });
      return { text: questionFor(ask, reading.packet, { who: "You answer a question that a person has asked inside their own notes.", digest }) };
    };
    const first = await ready();
    if ("why" in first) return first.why;
    const launch: Launch = { kind: this.#kind, executable: program.executable, ...folder && { folder }, model: terms.model === OWN_MODEL ? null : terms.model, thinking: terms.thinking };
    let opened: ReturnType<Programs["door"]> | undefined, doorRefused = false;
    const door = (life: AbortSignal) => opened ??= known.door(this.#kind, as, life).catch((error: unknown) => { doorRefused = true; throw error; });
    const heard = await converse(this.#context, {
      handoff, launch, harness, may, question, say: text => { draft?.say(text); },
      starts: new RetryingStarts(starts, this.#context, signal, () => doorRefused),
      stands: () => this.#stands(launch, terms),
      door,
      offers: models => this.#note(run, models),
    });
    if (heard.kind === "failed") return heard.why;
    if (!draft) return "no-answer";
    draft.say(heard.text);
    const latest = await read().catch((error: unknown) => { if (!signal.aborted) report(this.#context, error); });
    handoff.unread(newer.size);
    if (signal.aborted) return "interrupted";
    return draft.finish(shared && sharedAtPublication(ask, shared, latest));
  }

  participants(ask: Ask): ReadonlyMap<string, PartWorker> {
    return ask.asker === this.#context.me && ask.to.person === this.#context.me ? this.workers() : new Map();
  }
  workers(): ReadonlyMap<string, PartWorker> { return this.#parts.programs.canRunHere ? new Map([[this.#kind, this.#worker]]) : new Map(); }

  #permits(input: Assignment, at: PartPlace): boolean {
    const { programs: known } = this.#parts;
    if (input.agent !== this.#kind) return false;
    if (!known.canRunHere) throw crewCannot("desktop-only");
    const program = known.about(this.#kind);
    if (!program.connected || !program.executable) throw crewCannot("not-connected");
    if (program.bounds === "unbounded-own" && at.shared) throw crewCannot("unbounded");
    try { this.#terms({ model: input.model ?? ownModel(program), thinking: input.thinking }, program); } catch { throw crewCannot("model"); }
    return true;
  }

  async #part(part: PartWork): Promise<{ readonly text: string }> {
    const { programs: known, harness, starts } = this.#parts, program = known.about(this.#kind);
    if (!program.connected || !program.executable) throw without("changed");
    const folder = this.#kind === "pi" ? await known.preparePi(program.executable, part.signal) : undefined;
    if (folder === null) throw without("signed-out");
    const terms = this.#terms({ model: part.model ?? ownModel(program), thinking: part.thinking }, program);
    const modelName = program.models.find(one => one.model === terms.model)?.name ?? terms.model;
    const activity = (terms.model === OWN_MODEL ? this.#context.say(ANSWERING) : this.#context.say(ANSWERING_WITH, { model: modelName })).slice(0, crewLimits.maxActivity);
    await part.progress(activity);
    const launch: Launch = { kind: this.#kind, executable: program.executable, ...folder && { folder }, model: terms.model === OWN_MODEL ? null : terms.model, thinking: terms.thinking };
    const heard = await converse(this.#context, {
      handoff: { request: part.request, run: part.run, signal: part.signal, used: cost => { void part.progress(activity, cost); } },
      launch, harness,
      starts: new RetryingStarts(starts, this.#context, part.signal, () => false),
      may: me => me.may(askProgram, { request: part.request, run: part.run }).yes,
      stands: () => this.#stands(launch, terms),
      question: async () => ({ text: part.prompt }),
      say: () => undefined,
      offers: models => this.#note(part.run, models),
    });
    if (heard.kind === "failed") throw without(heard.why);
    return { text: heard.text };
  }

  async #note(run: RunKey, models: readonly ProgramModel[]): Promise<void> {
    if (JSON.stringify(models) === JSON.stringify(this.#parts.programs.models(this.#kind))) return;
    await this.#context.work.run({ lane: "now" }, me => me.call(noteModels, { run, kind: this.#kind, models: [...models] })).catch((error: unknown) => { report(this.#context, error); });
  }
}
