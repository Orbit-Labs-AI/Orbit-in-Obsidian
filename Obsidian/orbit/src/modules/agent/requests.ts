import {
  brokeOff, BUILT_IN, cannot, drivers, isActive, moveRequest, requests, type Driver, type DriverData, type Handoff, type RequestRow, type RunKey, type Terms, type Why,
} from "../../contracts/agent.ts";
import { isWhole, type Ask, type NewRequest, type RequestKey } from "../../contracts/mention.ts";
import { agentEntry, digest, Refusal, type By, type Context, type Item, type Key, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { isPast, keepsWish, trim } from "./admission.ts";

const LONGEST = 15 * 60_000, LAST_WRITE = 60_000, AGAIN = 5_000;
const ONLY_READS = { zh: "Agent 在这次运行中只能读取", en: "The agent may only read in this run" };
const DOUBTFUL: ReadonlySet<string> = new Set(["uncertain", "cancelled", "off", "over", "too-long", "not-saved"]);
const ANY_END_IS_HEARD = Promise.resolve();
export const over = (signal: AbortSignal, done?: AbortSignal): Promise<void> =>
  signal.aborted ? Promise.resolve() : new Promise(resolve => { AbortSignal.any(done ? [signal, done] : [signal]).onabort = () => resolve(); });

const isSame = (a: Terms, b: Terms): boolean => (Object.keys(b) as (keyof Terms)[]).every(name => a[name] === b[name]);

type Write = Parameters<Handoff["publish"]>[0];
interface Run {
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly driver: string | undefined;
  readonly stop: AbortController;
  readonly deadline: number;
  why: Why | null;
  ended: boolean;
  written?: Promise<void>;
}

export class Runs {
  readonly session: string;
  readonly #context: Context;
  readonly #sent = new Map<RunKey, Ask>();
  #shown: { readonly run: RunKey; readonly at: number; readonly terms: Terms; readonly ask: Ask } | undefined;
  readonly #begun = new Set<string>();
  readonly #moving = new Set<string>();
  readonly #outer = new WeakMap<Handoff, Speaker>();
  #drivers: readonly Item<DriverData, Driver>[] = [];
  #live: Run | undefined;

  constructor(context: Context, session: string) { this.#context = context; this.session = session; }

  async open(): Promise<void> {
    this.#context.defer(() => { this.#sent.clear(); this.#shown = undefined; this.#begun.clear(); });
    await new Promise<void>(ready => this.#context.items(drivers, all => {
      this.#drivers = all.filter(({ data }) => data.agent === BUILT_IN);
      if (this.#live && !this.#drivers.some(({ id }) => id === this.#live!.driver)) this.#break(this.#live, "unavailable");
      ready();
    }));
    this.#context.live(requests, {}, rows => this.#follow(rows));
  }

  /** Everything the run does goes through this caller, so what the kernel learns of the reading holds for the writing. Only an issued handoff has one. */
  outerOf(handoff: Handoff): Speaker | undefined { return this.#outer.get(handoff); }

  #runOf({ ask, until }: NewRequest): RunKey { return `run:${digest(JSON.stringify([ask.request, ask.digest, until, this.session]))}`; }

  take(request: NewRequest, terms: Terms, planned: number, looked: number): RunKey {
    const { ask } = request, run = this.#runOf(request), shown = this.#shown?.run === run ? this.#shown : undefined;
    const previews = Math.floor(looked) <= planned && planned <= this.#context.now();
    if (previews) this.#shown = { run, at: planned, terms, ask };
    else {
      if (shown) this.#shown = undefined;
      if (shown?.at !== planned || isSame(shown.terms, terms)) this.#sent.set(run, ask);
    }
    return run;
  }

  async terms(request: NewRequest, signal: AbortSignal): Promise<Terms> {
    const driver = await this.#only().load();
    const terms = await this.#context.work.run({ lane: "now", signal }, from => driver.terms(request, this.#reader(from, { id: BUILT_IN }, signal)));
    keepsWish(request, terms);
    this.#forgetLater();
    return terms;
  }
  /** Apart from `terms`, whose scope would keep the question in memory for as long as this waits. */
  #forgetLater(): void { this.#context.work.after(LONGEST, "sent", () => this.#sent.clear()); }

  #reader(from: Speaker, agent: NonNullable<By["agent"]>, signal: AbortSignal): Speaker {
    const { sends } = this.#only().data;
    return this.#context.use(agentEntry).open({
      agent, from, signal, bounds: ({ operation }) => operation.does === "read" || operation === sends ? { yes: true } : { yes: false, code: "not-allowed", says: ONLY_READS },
    });
  }

  #only(): Item<DriverData, Driver> {
    const [one, more] = this.#drivers;
    if (!one || more) throw cannot("unavailable");
    return one;
  }

  move(tx: Tx, { request, run, to, why, answer }: Of<typeof moveRequest.input>): readonly RequestKey[] {
    const row = tx.get(requests, request);
    if (!row || row.run !== run || !this.#moving.has(`${run}/${to}`)) throw cannot("over");
    if (!isActive(row.state) && to === "failed") return [];
    if (to !== "failed" && row.state !== (to === "publishing" ? "working" : "publishing")) throw cannot("over");
    tx.change(requests, request, to === "publishing" ? { state: to } : { state: to, why, answer });
    return to === "publishing" ? [] : trim(tx);
  }

  async #move({ request, run }: Pick<Run, "request" | "run">, to: "publishing" | "answered" | "failed", why: Why | null = null, answer: Key | null = null): Promise<void> {
    const mark = `${run}/${to}`;
    this.#moving.add(mark);
    try {
      for (;;) try { return await this.#context.work.run({ lane: "now" }, async caller => { await caller.call(moveRequest, { request, run, to, why, answer }); }); }
      catch (error) { if (!(error instanceof Refusal && error.code === "stale")) throw error; }
    } finally { this.#moving.delete(mark); }
  }

  #follow(rows: readonly RequestRow[]): void {
    const active = rows.filter(row => isActive(row.state));
    if (this.#sent.size) for (const row of rows) if (!isActive(row.state) && row.run) this.#forget(row.run);
    for (const run of this.#begun) if (!active.some(row => row.run === run)) this.#begun.delete(run);
    if (this.#live && !active.some(row => row.run === this.#live!.run)) this.#live.stop.abort();
    for (const row of active) {
      const { request, run, session, state } = row;
      if (!run || this.#begun.has(run)) continue;
      this.#begun.add(run);
      const ask = this.#sent.get(run) ?? (this.#shown?.run === run ? this.#shown.ask : undefined);
      this.#forget(run);
      if (session !== this.session) void this.#end({ request, run }, brokeOff(state));
      else if (this.#live) void this.#end({ request, run }, "busy");
      else void this.#work(row, run, ask);
    }
  }

  #forget(run: RunKey): void {
    this.#sent.delete(run);
    if (this.#shown?.run === run) this.#shown = undefined;
  }
  #clear(): void { this.#context.work.forget("wake-limit"); this.#context.work.forget("limit"); }
  #break(run: Run, why: Why): void { run.why ??= why; run.stop.abort(); }
  #late(run: Run): boolean { if (this.#context.now() < run.deadline) return false; this.#break(run, "time"); return true; }
  #report(error: unknown): void { this.#context.work.once("failed", "now", () => { throw error; }); }
  #pause(ms: number, key: string): Promise<void> { return new Promise(done => this.#context.work.after(ms, key, () => done())); }

  async #end(run: Pick<Run, "request" | "run">, why: Why): Promise<void> {
    for (let tries = 0; !this.#context.signal.aborted; tries++) try { return await this.#move(run, "failed", why); } catch (error) {
      if (this.#context.signal.aborted) return;
      if (!tries) this.#report(error);
      await this.#pause(AGAIN, `end:${run.run}`);
    }
  }

  async #work({ request, until, terms }: RequestRow, run: RunKey, ask: Ask | undefined): Promise<void> {
    const { work, signal: open } = this.#context, deadline = this.#context.now() + LONGEST;
    const live: Run = this.#live = { request, run, driver: this.#drivers[0]?.id, stop: new AbortController(), deadline, why: null, ended: false };
    const signal = AbortSignal.any([open, live.stop.signal]);
    work.after(LONGEST, "limit", () => this.#break(live, "time"));
    work.at(new Date(deadline).toISOString(), "wake-limit", () => this.#break(live, "time"));
    await Promise.race([this.#run(live, signal, until, ask, terms), over(signal)]);
    this.#clear();
    if (live.written && !open.aborted && live.why !== "unclear") {
      const settled = new AbortController();
      try { await Promise.race([live.written, over(open, settled.signal), this.#pause(LAST_WRITE, "limit").then(() => { live.why = "unclear"; })]); }
      finally { settled.abort(); }
    }
    this.#clear();
    live.stop.abort();
    await this.#end(live, live.why ?? "no-answer");
    this.#live = undefined;
  }

  async #run(live: Run, signal: AbortSignal, until: string, ask: Ask | undefined, terms: Terms | null | undefined): Promise<void> {
    const { request, run } = live;
    try {
      const code = await this.#only().load();
      if (!ask || !terms || !isWhole(ask) || this.#runOf({ ask, until }) !== run) throw cannot("unavailable");
      if (signal.aborted) return;
      if (isPast(until, this.#context.now())) return this.#break(live, "expired");
      if (this.#late(live)) return;
      const by = { person: this.#context.me, agent: { id: BUILT_IN, model: terms.model, session: run } };
      const outer = await this.#context.work.run({ lane: "now", signal }, async from =>
        this.#context.use(agentEntry).open({ agent: by.agent, from, signal: this.#context.signal, bounds: () => ({ yes: true }) }));
      const handoff: Handoff = Object.freeze({
        request, run, session: this.session, by: outer.by, ask, terms, signal, as: this.#reader(outer, by.agent, signal),
        publish: (write: Write) => this.#publish(live, signal, write),
      });
      this.#outer.set(handoff, outer);
      const why = await code.run(handoff);
      live.ended = true;
      live.why ??= why;
    } catch (error) {
      live.ended = true;
      live.why ??= "unavailable";
      if (!(error instanceof Refusal) && !this.#context.signal.aborted) this.#report(error);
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
