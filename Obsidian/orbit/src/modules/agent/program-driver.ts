import { cannot, codeOnly, requests, type Driver, type Handoff, type RunKey, type Terms, type Why } from "../../contracts/agent.ts";
import type { Answering, Draft } from "../../contracts/answer.ts";
import { packer, type Packer, type Reader } from "../../contracts/context.ts";
import { without } from "../../contracts/agent-state.ts";
import { askProgram, crewCannot, crewLimits, noteModels, OWN_MODEL, programs, type Assignment, type CostRecord, type PartPlace, type PartWorker, type PartWork, type ProgramKind, type ProgramModel, type ProgramSummary } from "../../contracts/crew.ts";
import type { Ask, NewRequest, RequestKey } from "../../contracts/mention.ts";
import { processes } from "../../contracts/services.ts";
import { digest, Refusal, type Context, type Item, type Speaker } from "../../kernel/index.ts";
import { isConfirmed, questionFor, Readings, sentOf, sharedAtPublication } from "../../shared/agent/question.ts";
import { Line, TooMuch, type Harness, type Launch, type Question, type Said } from "./harness.ts";
import { piAccount } from "./pi-profile.ts";
import type { Programs } from "./programs.ts";

const MOST_READ = 60_000;
const ownModel = (program: ProgramSummary): string | undefined => program.models.find(one => one.model === OWN_MODEL)?.model ?? program.models[0]?.model;
/** The moment in which a program that is stopped can cancel what it has under way with its provider. */
const LEAVES = 500;

/** What the confirmed runs start. The kernel records that a question goes out before it lets one begin, and none begins twice. */
export class Starts {
  readonly #all = new Map<RunKey, () => Promise<void>>();
  readonly #running = new Set<RunKey>();
  set(run: RunKey, start: () => Promise<void>): void { this.#all.set(run, start); }
  forget(run: RunKey): void { this.#all.delete(run); this.#running.delete(run); }
  isRunning(run: RunKey): boolean { return this.#running.has(run); }
  async begin(run: RunKey): Promise<void> {
    const start = this.#all.get(run);
    if (!start) throw cannot("over");
    this.#all.delete(run);
    this.#running.add(run);
    await start();
  }
}

export interface Parts { readonly programs: Programs; readonly answers: Pick<Answering, "begin">; readonly starts: Starts; readonly harness: Harness }
type Heard = Extract<Said, { readonly kind: "answered" | "failed" }>;
interface Asked { readonly request: RequestKey; readonly run: RunKey; readonly signal: AbortSignal; readonly terms: Terms; readonly as?: Reader }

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
      if (!signal.aborted) this.#report(error);
      return { why: error instanceof Refusal ? "changed" : "unavailable" } as const;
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
    const heard = await this.#ask(handoff, { kind: this.#kind, executable: program.executable, ...folder && { folder }, model: terms.model === OWN_MODEL ? null : terms.model, thinking: terms.thinking }, may, question, text => draft?.say(text), cost => handoff.used(cost));
    if (heard.kind === "failed") return heard.why;
    if (!draft) return "no-answer";
    draft.say(heard.text);
    const latest = await read().catch((error: unknown) => { if (!signal.aborted) this.#report(error); });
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
    const { programs: known } = this.#parts, program = known.about(this.#kind);
    if (!program.connected || !program.executable) throw without("changed");
    const folder = this.#kind === "pi" ? await known.preparePi(program.executable, part.signal) : undefined;
    if (folder === null) throw without("signed-out");
    const terms = this.#terms({ model: part.model ?? ownModel(program), thinking: part.thinking }, program);
    const named = terms.model === OWN_MODEL ? program.name : program.models.find(one => one.model === terms.model)?.name ?? terms.model;
    const activity = this.#context.say({ zh: `正在用 ${named} 回答`, en: `Answering with ${named}` }).slice(0, crewLimits.maxActivity);
    await part.progress(activity);
    const heard = await this.#ask(
      { request: part.request, run: part.run, signal: part.signal, terms },
      { kind: this.#kind, executable: program.executable, ...folder && { folder }, model: terms.model === OWN_MODEL ? null : terms.model, thinking: terms.thinking },
      me => me.may(askProgram, { request: part.request, run: part.run }).yes,
      async () => ({ text: part.prompt }),
      () => undefined,
      cost => { void part.progress(activity, cost); },
    );
    if (heard.kind === "failed") throw without(heard.why);
    return { text: heard.text };
  }

  /** Starts the program, hears it to its last word and ends it, also when he disconnects it meanwhile. */
  async #ask(asked: Asked, launch: Launch, may: (me: Speaker) => boolean, question: Question, say: (text: string) => void, used: (cost: CostRecord) => void): Promise<Heard> {
    const { request, run, signal, terms } = asked, { work, signal: open } = this.#context, { harness, programs: known, starts } = this.#parts, cut = new AbortController(), over = new AbortController();
    const later = (then: () => void): void => { if (open.aborted) then(); else work.after(LEAVES, `leaves:${run}`, then); };
    let line: Line | undefined;
    const current = () => {
      const program = known.about(this.#kind);
      return program.connected && program.executable === launch.executable
        && (this.#kind !== "pi" || piAccount(program.notice.id) === terms.account && known.piDetails()?.folder === launch.folder && program.models.some(model => model.model === terms.model));
    };
    const unwatch = this.#context.live(programs, {}, () => { if (!current()) cut.abort(); });
    const life = AbortSignal.any([signal, cut.signal, over.signal]);
    starts.set(run, async () => {
      const door = asked.as && await known.door(this.#kind, asked.as, life);
      if (!current()) { cut.abort(); return; }
      for (let tries = 0; ; tries++) {
        try {
          line = new Line(stop => this.#context.use(processes).open({ program: launch.executable, ...harness.command({ ...launch, door }) }, stop), AbortSignal.any([signal, cut.signal]), later);
          await line.started();
          return;
        } catch (error) {
          if (!(error instanceof Refusal) || error.code !== "off" || tries >= 20 || signal.aborted || cut.signal.aborted) throw error;
          await new Promise<void>(resolve => { this.#context.work.after(50, `open:${run}`, () => resolve()); });
        }
      }
    });
    try {
      const begins = await work.run({ lane: "now", signal }, async me => may(me) && !!await me.call(askProgram, { request, run }, { key: run, signal }));
      if (!begins || !line) return { kind: "failed", why: "rule" };
      for await (const said of harness.talk(line, launch, question)) {
        if (said.kind === "text") say(said.text);
        else if (said.kind === "usage") used(said.cost);
        else if (said.kind === "offers") await this.#note(run, said.models);
        else return said;
      }
      return { kind: "failed", why: cut.signal.aborted ? "changed" : await line.ending() };
    } catch (error) {
      if (signal.aborted) return { kind: "failed", why: "interrupted" };
      if (error instanceof TooMuch) return { kind: "failed", why: "cut" };
      if (!cut.signal.aborted) this.#report(error);
      return { kind: "failed", why: cut.signal.aborted ? "changed" : "program" };
    } finally {
      unwatch();
      starts.forget(run);
      line?.close();
      over.abort();
    }
  }
  async #note(run: RunKey, models: readonly ProgramModel[]): Promise<void> {
    if (JSON.stringify(models) === JSON.stringify(this.#parts.programs.models(this.#kind))) return;
    await this.#context.work.run({ lane: "now" }, me => me.call(noteModels, { run, kind: this.#kind, models: [...models] })).catch((error: unknown) => { this.#report(error); });
  }
  #report(error: unknown): void { if (!this.#context.signal.aborted) this.#context.work.once("failed", "now", () => { throw codeOnly(error); }); }
}
