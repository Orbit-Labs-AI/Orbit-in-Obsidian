import {
  brokeOff, BUILT_IN, cannot, codeOnly, drivers, isActive, isResumable, moveRequest, requestEnded, requests, runJournal, tryAgain,
  type AgentChangeRequest, type AskBackInput, type Driver, type DriverData, type Handoff, type Permit, type RecordedRun, type RequestRow, type RunKey, type Terms, type Why,
} from "../../contracts/agent.ts";
import type { Reader } from "../../contracts/context.ts";
import { maxMinutes, type CostRecord, type PartWorker } from "../../contracts/crew.ts";
import { isWhole, stops, type Ask, type NewRequest, type RequestKey } from "../../contracts/mention.ts";
import { messages } from "../../contracts/message-records.ts";
import { steps as toolStepsPoint, type Steps } from "../../contracts/tool.ts";
import { agentEntry, digest, Refusal, same, type By, type Context, type Item, type Key, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { isPast, keepsWish, placeOf, trim } from "./admission.ts";
import { AskBackManager } from "./ask-back.ts";
import { ProposalManager } from "./proposals.ts";
import { Swarm } from "./swarm.ts";

const PREVIEWS = 128, FAILED_ASKS = 64, LAST_WRITE = 60_000, AGAIN = 5_000;
const ONLY_READS = { zh: "Agent 在这次运行中只能读取", en: "The agent may only read in this run" };
const DOUBTFUL: ReadonlySet<string> = new Set(["uncertain", "cancelled", "off", "over", "too-long", "not-saved"]);
const AUTO_RETRY_WHYS: ReadonlySet<Why> = new Set(["interrupted", "stream-cut", "unavailable"]);
const ANY_END_IS_HEARD = Promise.resolve();
export const over = (signal: AbortSignal, done?: AbortSignal): Promise<void> =>
  signal.aborted ? Promise.resolve() : new Promise(resolve => { AbortSignal.any(done ? [signal, done] : [signal]).onabort = () => resolve(); });

type Write = Parameters<Handoff["publish"]>[0];
/** `planned`: when the terms were shown that the press agreed to. */
interface Asked { readonly ask: Ask; readonly planned: number; readonly terms: Terms; readonly permit?: Permit | undefined; readonly attempt?: number | undefined }
interface Run {
  readonly ownerAsked: boolean;
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly driver: string | undefined;
  readonly stop: AbortController;
  deadline: number;
  restCount: number;
  restStarted: number | null;
  hadStep: boolean;
  why: Why | null;
  ended: boolean;
  unread: number;
  cost?: CostRecord;
  written?: Promise<void>;
}

export class Runs {
  readonly session: string;
  askedByOwner({ person, agent }: By): boolean {
    const live = this.#live;
    return person === this.#context.me && agent?.id === BUILT_IN && !!live && live.run === agent.session &&
      live.ownerAsked && !live.ended && !live.stop.signal.aborted;
  }
  readonly #context: Context;
  readonly #previews = new Map<string, { readonly run: RunKey; readonly terms: Terms }>();
  readonly #asked = new Map<RunKey, Asked>();
  readonly #failedAsks = new Map<RequestKey, Ask>();
  readonly #begun = new Set<string>();
  readonly #moving = new Set<string>();
  readonly #outer = new WeakMap<Handoff, Speaker>();
  #drivers: readonly Item<DriverData, Driver>[] = [];
  #stepsItem: Item<Record<never, never>, Steps> | undefined;
  #journal: ((event: RecordedRun) => void) | undefined;
  #live: Run | undefined;
  #next: RequestKey | null = null;

  readonly swarm: Swarm;
  readonly askBacks: AskBackManager;
  readonly proposals: ProposalManager;
  readonly #finished: (request: RequestKey) => void;
  constructor(context: Context, session: string, finished: (request: RequestKey) => void) {
    this.#context = context;
    this.session = session;
    this.swarm = new Swarm(context, session);
    this.askBacks = new AskBackManager(context);
    this.proposals = new ProposalManager(context);
    this.#finished = finished;
  }

  async open(): Promise<void> {
    this.#context.defer(() => { this.#previews.clear(); this.#asked.clear(); this.#failedAsks.clear(); this.#begun.clear(); this.#next = null; });
    await new Promise<void>(ready => this.#context.items(drivers, all => {
      this.#drivers = all;
      if (this.#live && !this.#drivers.some(({ id }) => id === this.#live!.driver)) this.#break(this.#live, "unavailable");
      ready();
    }));
    this.#context.work.once("swarm-resume", "now", () => this.swarm.resume(() => this.#crew()));
    this.#context.defer(this.#context.items(toolStepsPoint, items => { this.#stepsItem = items[0]; }));
    this.#context.defer(this.#context.items(runJournal, items => { this.#journal = items.find(one => one.module === "logs")?.code; }));
    this.#context.defer(this.#context.live(requests, {}, rows => this.#follow(rows)));
  }

  /** Everything the run does goes through this caller, so what the kernel learns of the reading holds for the writing. Only an issued handoff has one. */
  outerOf(handoff: Handoff): Speaker | undefined { return this.#outer.get(handoff); }
  savedAsk(request: RequestKey): Ask | undefined { return this.#failedAsks.get(request); }
  forgetAsk(request: RequestKey): void { this.#failedAsks.delete(request); }
  prioritize(request: RequestKey): void { this.#next = request; }
  #rememberFailedAsk(ask: Ask): void {
    if (this.#failedAsks.size >= FAILED_ASKS && !this.#failedAsks.has(ask.request)) {
      this.#failedAsks.delete(this.#failedAsks.keys().next().value!);
    }
    this.#failedAsks.set(ask.request, ask);
  }

  #runOf({ ask, until }: NewRequest, planned: number, attempt = 1): RunKey {
    const parts = attempt > 1 ? [ask.request, ask.digest, until, attempt, planned, this.session] : [ask.request, ask.digest, until, planned, this.session];
    return `run:${digest(JSON.stringify(parts))}`;
  }

  takeResume(tx: Tx, request: NewRequest, terms: Terms, attempt: number): RunKey {
    const planned = Date.parse(tx.now), run = this.#runOf(request, planned, attempt);
    tx.onSaved(() => {
      if (!this.#context.signal.aborted) {
        this.#failedAsks.delete(request.ask.request);
        this.#asked.set(run, { ask: request.ask, planned, terms, attempt });
      }
    });
    return run;
  }

  take(tx: Tx, request: NewRequest, terms: Terms, permit?: Permit, agreed = false): RunKey {
    const planned = Date.parse(tx.now), run = this.#runOf(request, planned);
    if (!permit) {
      const shown = tx.shown;
      if (shown?.preview) {
        if (this.#previews.size >= PREVIEWS) this.#previews.delete(this.#previews.keys().next().value!);
        this.#previews.set(shown.id, { run, terms });
        return run;
      }
      if (!agreed) {
        const preview = shown && this.#previews.get(shown.id);
        if (!shown || !preview || preview.run !== run || !same(preview.terms, terms)) throw new Refusal("plan-changed", stops.changed);
        terms = preview.terms;
        tx.onSaved(() => { this.#previews.delete(shown.id); });
      }
    }
    tx.onSaved(() => {
      if (!this.#context.signal.aborted) this.#asked.set(run, { ask: request.ask, planned, terms, permit });
    });
    return run;
  }

  hasAgent(agent: string): boolean {
    return agent === BUILT_IN || this.#drivers.some(({ data }) => data.agent === agent);
  }

  async terms(request: NewRequest, signal: AbortSignal, permit?: Permit): Promise<Terms> {
    const agent = request.ask.to.agent, item = this.#only(agent), driver = await item.load();
    const terms = await this.#context.work.run({ lane: "now", signal }, from => driver.terms(request, this.#reader(from, { id: agent }, signal, item, permit, request.ask), Boolean(permit)));
    keepsWish(request, terms);
    return terms;
  }

  #reader(from: Speaker, agent: NonNullable<By["agent"]>, signal: AbortSignal, item: Item<DriverData, Driver>, permit?: Permit, ask?: Ask): Reader {
    const at = ask && placeOf(ask, this.#context, permit);
    const { sends } = item.data, entry = this.#context.use(agentEntry), run = entry.open({
      agent, from, signal, ...(at && { answer: { at } }), bounds: ({ operation }) => (!permit || permit.valid()) && (operation.does === "read" || operation === sends) ? { yes: true } : { yes: false, code: "not-allowed", says: ONLY_READS },
    });
    return {
      ...run, speaker: run, get: (of, key) => entry.get(run, of, key),
      unposted: message => !permit && this.#context.fate(messages, message) === "unknown",
    };
  }

  async #participants(ask: Ask, root: Item<DriverData, Driver>, code: Driver): Promise<ReadonlyMap<string, PartWorker> | undefined> {
    const all = new Map<string, PartWorker>(code.participants?.(ask));
    for (const item of this.#drivers) {
      if (item === root) continue;
      for (const [agent, worker] of (await item.load().catch(() => undefined))?.participants?.(ask) ?? []) if (!all.has(agent)) all.set(agent, worker);
    }
    return all.size ? all : undefined;
  }
  async #crew(): Promise<ReadonlyMap<string, PartWorker>> {
    const all = new Map<string, PartWorker>();
    for (const item of this.#drivers) for (const [agent, worker] of (await item.load().catch(() => undefined))?.workers?.() ?? []) if (!all.has(agent)) all.set(agent, worker);
    return all;
  }

  #only(agent: string): Item<DriverData, Driver> {
    const matches = this.#drivers.filter(({ data }) => data.agent === agent);
    const [one, more] = matches;
    if (!one || more) throw cannot("unavailable");
    return one;
  }

  move(tx: Tx, { request, run, to, why, answer, unread, cost, hadStep, session, nextRun, terms, attempt }: Of<typeof moveRequest.input>): readonly RequestKey[] {
    const row = tx.get(requests, request);
    if (!row || row.run !== run || !this.#moving.has(`${run}/${to}`)) throw cannot("over");
    if (to === "waiting") {
      if (row.state !== "working" || !session || !nextRun || !terms || !attempt || row.hadStep) throw cannot("over");
      tx.change(requests, request, { state: "waiting", why: null, session, run: nextRun, terms, attempt, hadStep: false, unread: 0 });
      return [];
    }
    if (!isActive(row.state) && to === "failed") return [];
    const markStep = to === "working" && row.state === "working" && hadStep === true;
    if (to !== "failed" && !markStep && row.state !== (to === "working" ? "waiting" : to === "publishing" ? "working" : "publishing")) throw cannot("over");
    tx.change(requests, request, {
      ...cost && { cost },
      ...hadStep !== undefined && { hadStep },
      ...to === "working" || to === "publishing" ? { state: to, unread } : { state: to, why, answer },
    });
    return isActive(to) ? [] : trim(tx);
  }

  #move({ request, run, unread = 0, cost, hadStep }: Pick<Run, "request" | "run"> & Partial<Run>, to: "working" | "publishing" | "answered" | "failed", why: Why | null = null, answer: Key | null = null): Promise<void> {
    return this.#commitMove({ request, run, to, why, answer, unread, ...cost && { cost }, ...hadStep && { hadStep } });
  }

  async #commitMove(input: Of<typeof moveRequest.input>): Promise<void> {
    const mark = `${input.run}/${input.to}`;
    this.#moving.add(mark);
    try {
      for (;;) try {
        await this.#context.work.run({ lane: "now", from: this.#context.own }, async caller => { await caller.call(moveRequest, input); });
        return;
      } catch (error) {
        if (!(error instanceof Refusal && error.code === "stale")) throw error;
      }
    } finally { this.#moving.delete(mark); }
  }

  async #markStep(live: Run): Promise<void> {
    if (live.hadStep) return;
    live.hadStep = true;
    if (live.ended || live.stop.signal.aborted || this.#context.signal.aborted) return;
    try { await this.#move(live, "working"); }
    catch (error) { if (!(error instanceof Refusal && error.code === "over")) throw error; }
  }

  #follow(rows: readonly RequestRow[]): void {
    const active = rows.filter(row => isActive(row.state));
    for (const run of this.#begun) if (!active.some(row => row.run === run)) this.#begun.delete(run);
    if (this.#live && !active.some(row => row.run === this.#live!.run)) this.#live.stop.abort();
    if (this.#next && !active.some(row => row.request === this.#next && row.session === this.session && row.state === "waiting")) {
      this.#next = null;
    }
    const ordered = active.toSorted((a, b) => {
      const ap = a.request === this.#next && a.session === this.session ? 0 : 1;
      const bp = b.request === this.#next && b.session === this.session ? 0 : 1;
      return ap - bp || a.$.made.n - b.$.made.n;
    });
    for (const row of ordered) {
      const { request, run, session, state } = row;
      if (!run || this.#begun.has(run) || session === this.session && this.#live) continue;
      if (request === this.#next && session === this.session) this.#next = null;
      this.#begun.add(run);
      const asked = this.#asked.get(run);
      this.#asked.delete(run);
      if (session !== this.session) void this.#end({ request, run }, brokeOff(state));
      else void this.#work(row, run, asked);
    }
    for (const [run, { ask }] of this.#asked) if (rows.some(row => row.request === ask.request && !isActive(row.state))) this.#asked.delete(run);
  }

  #clear(): void { this.#context.work.forget("wake-limit"); this.#context.work.forget("limit"); }
  #schedule(run: Run): void {
    if (run.ended || run.stop.signal.aborted || this.#context.signal.aborted) return;
    const left = Math.max(0, run.deadline - this.#context.now());
    if (left === 0) return this.#break(run, "time");
    this.#context.work.after(left, "limit", () => this.#break(run, "time"));
    this.#context.work.at(new Date(run.deadline).toISOString(), "wake-limit", () => this.#break(run, "time"));
  }
  #rests(run: Run, is: boolean): void {
    if (run.ended || run.stop.signal.aborted || this.#context.signal.aborted) return;
    if (is) {
      if (run.restCount++ === 0) {
        run.restStarted = this.#context.now();
        this.#clear();
      }
      return;
    }
    if (run.restCount === 0) return;
    if (--run.restCount === 0 && run.restStarted !== null) {
      run.deadline += Math.max(0, this.#context.now() - run.restStarted);
      run.restStarted = null;
      this.#schedule(run);
    }
  }
  #break(run: Run, why: Why): void { run.why ??= why; run.stop.abort(); }
  #late(run: Run, now = this.#context.now()): boolean { if (run.restStarted !== null || now < run.deadline) return false; this.#break(run, "time"); return true; }
  #report(error: unknown): void { if (!this.#context.signal.aborted) this.#context.work.once("failed", "now", () => { throw codeOnly(error); }); }
  #pause(ms: number, key: string): Promise<void> { return new Promise(done => this.#context.work.after(ms, key, () => done())); }

  async #tryAutoRetry(live: Run, until: string, asked: Asked | undefined, why: Why): Promise<boolean> {
    if (!this.#context.setting(tryAgain) || !AUTO_RETRY_WHYS.has(why)) return false;
    if (live.hadStep || live.written || !asked || asked.permit || (asked.attempt ?? 1) >= 2) return false;
    if (this.#context.signal.aborted || live.stop.signal.aborted) return false;
    const { ask } = asked;
    if (!isWhole(ask) || ask.asker !== this.#context.me || ask.to.person !== this.#context.me) return false;
    if (isPast(until, this.#context.now()) || !this.hasAgent(ask.to.agent)) return false;
    const canRetry = (): boolean => {
      const row = this.#context.get(requests, live.request);
      return row?.state === "working" && row.run === live.run && !row.hadStep && (row.attempt ?? 1) < 2;
    };
    if (!canRetry()) return false;
    let fresh: Terms;
    try {
      fresh = await this.terms({ ask, until }, this.#context.signal);
    } catch {
      return false;
    }
    if (this.#context.signal.aborted || !this.#context.setting(tryAgain) || !canRetry()) return false;
    const attempt = 2;
    const planned = this.#context.now();
    const nextRun = this.#runOf({ ask, until }, planned, attempt);
    this.#asked.set(nextRun, { ask, planned, terms: fresh, attempt });
    try {
      await this.#commitMove({
        request: live.request, run: live.run, to: "waiting", why: null, answer: null, unread: 0,
        session: this.session, nextRun, terms: fresh, attempt, hadStep: false,
      });
      return true;
    } catch (error) {
      this.#asked.delete(nextRun);
      if (!(error instanceof Refusal) && !this.#context.signal.aborted) this.#report(error);
      return false;
    }
  }

  async #end(run: Pick<Run, "request" | "run">, why: Why): Promise<void> {
    for (let tries = 0; !this.#context.signal.aborted; tries++) try { await this.#move(run, "failed", why); break; } catch (error) {
      if (this.#context.signal.aborted) return;
      if (!tries) this.#report(error);
      await this.#pause(AGAIN, `end:${run.run}`);
    }
    if (this.#context.signal.aborted) return;
    this.#finished(run.request);
    this.#context.emit(requestEnded, null);
  }

  async #work({ request, until, terms }: RequestRow, run: RunKey, asked: Asked | undefined): Promise<void> {
    const { work, signal: open } = this.#context, longest = this.#context.setting(maxMinutes) * 60_000, deadline = this.#context.now() + longest;
    const targetAgent = asked?.ask.to.agent ?? BUILT_IN;
    const matchedDriver = this.#drivers.filter(({ data }) => data.agent === targetAgent);
    const live: Run = this.#live = { request, run, ownerAsked: asked?.ask.asker === this.#context.me && !asked.permit, driver: matchedDriver.length === 1 ? matchedDriver[0]!.id : undefined, stop: new AbortController(), deadline, restCount: 0, restStarted: null, hadStep: false, why: null, ended: false, unread: 0 };
    const signal = AbortSignal.any([open, live.stop.signal, ...asked?.permit ? [asked.permit.signal] : []]);
    this.#schedule(live);
    const release = work.hold("answer");
    const record = { request, run, started: this.#context.now(), question: asked?.ask.words ?? "", model: terms?.model ?? "" };
    this.#journal?.(record);
    try {
      await Promise.race([this.#run(live, signal, until, asked, terms), over(signal)]);
      this.#clear();
      if (live.written && !open.aborted && live.why !== "unclear") {
        const settled = new AbortController();
        try { await Promise.race([live.written, over(open, settled.signal), this.#pause(LAST_WRITE, "limit").then(() => { live.why = "unclear"; })]); }
        finally { settled.abort(); }
      }
      this.#clear();
      const finalWhy = live.why ?? "no-answer";
      const retried = await this.#tryAutoRetry(live, until, asked, finalWhy);
      live.stop.abort();
      if (!retried) {
        await this.#end(live, finalWhy);
        const failed = !open.aborted && asked && !asked.permit && this.#context.get(requests, request);
        if (failed && failed.state === "failed" && isResumable(failed, this.session)) this.#rememberFailedAsk(asked.ask);
      }
    } finally {
      this.#journal?.({ ...record, ended: this.#context.now() });
      this.#live = undefined;
      release();
    }
    if (!open.aborted) this.#follow([...this.#context.all(requests)]);
  }

  async #run(live: Run, signal: AbortSignal, until: string, { ask, planned = 0, terms, permit, attempt = 1 }: Partial<Asked> = {}, saved: Terms | null | undefined): Promise<void> {
    const { request, run } = live;
    try {
      if (!ask || !terms || !same(terms, saved) || !isWhole(ask) || this.#runOf({ ask, until }, planned, attempt) !== run) throw cannot("unavailable");
      const item = this.#only(ask.to.agent), code = await item.load();
      if (isPast(until, this.#context.now())) return this.#break(live, "expired");
      const fresh = await this.terms({ ask: { ...ask }, until }, signal, permit);
      if (fresh.model !== terms.model || fresh.thinking !== terms.thinking || fresh.account !== terms.account || fresh.destination !== terms.destination || fresh.seal !== terms.seal) return this.#break(live, "changed");
      if (signal.aborted) return;
      await this.#move(live, "working");
      const by = { person: this.#context.me, agent: { id: ask.to.agent, model: terms.model, session: run } };
      const at = placeOf(ask, this.#context, permit), outer = await this.#context.work.run({ lane: "now", signal }, async from =>
        this.#context.use(agentEntry).open({ agent: by.agent, from, signal: this.#context.signal, ...(at && { answer: { at } }), bounds: () => !permit || permit.valid() ? { yes: true } : { yes: false, code: "rule", says: cannot("rule").says } }));
      const participants = !permit && ask.asker === this.#context.me && ask.to.person === this.#context.me ? await this.#participants(ask, item, code) : undefined;
      const handoff: Handoff = Object.freeze({
        ...participants?.size && { crew: this.swarm.open(request, run, outer, signal, participants, at) },
        request, run, session: this.session, by: outer.by, ask, terms, signal, as: this.#reader(outer, by.agent, signal, item, permit),
        rests: (is: boolean) => this.#rests(live, is),
        change: async (input: AgentChangeRequest) => {
          await this.#markStep(live);
          if (permit) {
            if (!permit.valid()) throw cannot("rule");
            return this.proposals.propose({ request, run, agent: ask.to.agent, outer, permit, signal }, input);
          }
          const toolSteps = this.#stepsItem ? await this.#stepsItem.load() : undefined;
          if (!toolSteps) return this.proposals.propose({ request, run, agent: ask.to.agent, outer, signal }, input);
          try {
            return await toolSteps.run({
              run: outer,
              on: request,
              key: input.key,
              steps: input.steps,
              ...(input.why !== undefined && { why: input.why }),
              ...(input.conversation !== undefined && { conversation: input.conversation }),
              rests: is => this.#rests(live, is),
            }, signal);
          } catch (error) {
            if (error instanceof Refusal && error.code === "not-allowed") {
              return this.proposals.propose({ request, run, agent: ask.to.agent, outer, signal }, input);
            }
            throw error;
          }
        },
        askBack: async (input: AskBackInput) => {
          await this.#markStep(live);
          return this.askBacks.ask({ request, run, signal, rests: is => this.#rests(live, is) }, input);
        },
        unread: (replies: number) => { live.unread = replies; },
        used: (cost: CostRecord) => { live.cost = cost; },
        publish: (write: Write) => permit && !permit.valid() ? Promise.reject(cannot("rule")) : this.#publish(live, signal, write),
      });
      this.#outer.set(handoff, outer);
      const now = this.#context.now();
      if (signal.aborted) return;
      if (permit && !permit.valid()) return this.#break(live, "rule");
      if (isPast(until, now)) return this.#break(live, "expired");
      if (this.#late(live, now)) return;
      const why = await code.run(handoff);
      live.ended = true;
      live.why ??= why;
    } catch (error) {
      live.ended = true;
      const becameUnavailable = live.why === null && !signal.aborted;
      live.why ??= "unavailable";
      if (!(error instanceof Refusal) || becameUnavailable) this.#report(error);
    }
  }

  #publish(live: Run, signal: AbortSignal, write: Write): Promise<void> {
    if (this.#late(live) || live.written || live.ended || signal.aborted) return Promise.reject(cannot("over"));
    const writing = this.#write(live, signal, write);
    live.written = writing.catch(() => undefined);
    return writing;
  }

  async #write(live: Run, signal: AbortSignal, write: Write): Promise<void> {
    await ANY_END_IS_HEARD;
    if (this.#late(live) || live.ended || signal.aborted) throw cannot("over");
    await this.#move(live, "publishing");
    this.#context.work.forget("wake-limit");
    if (!this.#context.signal.aborted) this.#context.work.after(LAST_WRITE, "limit", () => { live.why = "unclear"; live.stop.abort(); });
    let answer: Key | null;
    try { answer = await write(signal); } catch (error) {
      live.why = error instanceof Refusal && !DOUBTFUL.has(error.code) ? "not-placed" : "unclear";
      throw error;
    }
    if (this.#context.get(requests, live.request)?.state === "answered") return;
    try { await this.#move(live, "answered", null, answer); } catch (error) { live.why = "unclear"; throw error; }
  }
}
