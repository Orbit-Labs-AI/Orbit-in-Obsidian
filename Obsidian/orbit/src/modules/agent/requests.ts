import {
  brokeOff, BUILT_IN, cannot, drivers, forgetRequests, isActive, moveRequest, requests, type Driver, type Handoff, type RequestRow, type RunKey, type Terms, type Why,
} from "../../contracts/agent.ts";
import type { Ask, NewRequest, RequestKey } from "../../contracts/mention.ts";
import { agentEntry, digest, Refusal, type By, type Context, type Item, type Key, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { isPast, keepsWish, outdated } from "./admission.ts";

const LONGEST = 15 * 60_000;
const LAST_WRITE = 60_000;
const AGAIN = 5_000;
const ONLY_READS = { zh: "Agent 在这次运行中只能读取", en: "The agent may only read in this run" };
const DOUBTFUL: ReadonlySet<string> = new Set(["uncertain", "cancelled", "off", "over", "too-long", "not-saved"]);

interface Run {
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly driver: string | undefined;
  readonly stop: AbortController;
  why: Why | null;
  ended: boolean;
  written?: Promise<void>;
}

const ANY_END_IS_HEARD = Promise.resolve();

const over = (signal: AbortSignal): Promise<void> => new Promise(resolve => {
  if (signal.aborted) resolve(); else signal.addEventListener("abort", () => resolve(), { once: true });
});

export class Runs {
  readonly session: string;
  readonly #context: Context;
  readonly #asks = new Map<RunKey, Ask>();
  readonly #begun = new Set<string>();
  readonly #moving = new Set<string>();
  #drivers: readonly Item<{ readonly agent: string }, Driver>[] = [];
  #live: Run | undefined;

  constructor(context: Context, session: string) {
    this.#context = context;
    this.session = session;
  }

  async open(): Promise<void> {
    await new Promise<void>(ready => this.#context.items(drivers, all => {
      this.#drivers = all.filter(({ data }) => data.agent === BUILT_IN);
      const live = this.#live;
      if (live && !this.#drivers.some(({ id }) => id === live.driver)) this.#break(live, "unavailable");
      ready();
    }));
    this.#context.live(requests, {}, rows => {
      this.#follow(rows.filter(row => isActive(row.state)));
      if (this.#old().length) this.#context.work.once("forget", "idle", async caller => {
        await caller.call(forgetRequests, {}, { expect: this.#old().map(row => row.$.revision) });
      });
    });
  }

  hold({ ask, until }: NewRequest): RunKey {
    const run: RunKey = `run:${digest(JSON.stringify([ask.request, ask.digest, until, this.session]))}`;
    this.#asks.set(run, ask);
    return run;
  }

  async terms(request: NewRequest, signal: AbortSignal): Promise<Terms> {
    const driver = await this.#only().load(), over = new AbortController(), until = AbortSignal.any([signal, over.signal]);
    try {
      const terms = await this.#context.work.run({ lane: "now", signal }, from => driver.terms(request, this.#reader(from, { id: BUILT_IN }, until)));
      keepsWish(request, terms);
      return terms;
    } finally { over.abort(); }
  }

  #reader(from: Speaker, agent: NonNullable<By["agent"]>, signal: AbortSignal): Speaker {
    return this.#context.use(agentEntry).open({
      agent, from, signal, bounds: ({ operation }) => operation.does === "read" ? { yes: true } : { yes: false, code: "not-allowed", says: ONLY_READS },
    });
  }

  #only(): Item<{ readonly agent: string }, Driver> {
    const [one, more] = this.#drivers;
    if (!one || more) throw cannot("unavailable");
    return one;
  }

  move(tx: Tx, { request, run, to, why, answer }: Of<typeof moveRequest.input>): void {
    const row = tx.get(requests, request);
    if (!row || row.run !== run || !this.#moving.has(`${run}/${to}`)) throw cannot("over");
    if (!isActive(row.state) && to === "failed") return;
    if (to !== "failed" && row.state !== (to === "publishing" ? "working" : "publishing")) throw cannot("over");
    tx.change(requests, request, to === "publishing" ? { state: to } : { state: to, why, answer });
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
    const live = this.#live;
    if (live && !rows.some(row => row.run === live.run)) live.stop.abort();
    for (const row of rows) {
      const { request, run, session, state } = row;
      if (!run || this.#begun.has(run)) continue;
      this.#begun.add(run);
      if (session !== this.session) void this.#end({ request, run }, brokeOff(state));
      else if (this.#live) void this.#end({ request, run }, "limit");
      else {
        const ask = this.#asks.get(run);
        this.#asks.clear();
        void this.#work(row, run, ask);
      }
    }
  }

  #old(): readonly RequestRow[] { return outdated(this.#context.all(requests), this.#context.now()); }
  #break(run: Run, why: Why): void { run.why ??= why; run.stop.abort(); }
  #report(error: unknown): void { this.#context.work.once("failed", "now", () => { throw error; }); }
  #pause(ms: number, key: string): Promise<void> { return new Promise(over => this.#context.work.after(ms, key, () => over())); }

  async #end(run: Pick<Run, "request" | "run">, why: Why): Promise<void> {
    for (let tries = 0; !this.#context.signal.aborted; tries++) try { return await this.#move(run, "failed", why); } catch (error) {
      if (this.#context.signal.aborted) return;
      if (!tries) this.#report(error);
      await this.#pause(AGAIN, `end:${run.run}`);
    }
  }

  async #work({ request, until, terms }: RequestRow, run: RunKey, ask: Ask | undefined): Promise<void> {
    const { work, signal: open } = this.#context;
    const live: Run = this.#live = { request, run, driver: this.#drivers[0]?.id, stop: new AbortController(), why: null, ended: false };
    const signal = AbortSignal.any([open, live.stop.signal]);
    work.after(LONGEST, "limit", () => this.#break(live, "time"));
    await Promise.race([this.#run(live, signal, until, ask, terms), over(signal)]);
    if (live.written) await Promise.race([live.written, over(open), this.#pause(LAST_WRITE, "limit").then(() => { live.why = "unclear"; })]);
    work.forget("limit");
    live.stop.abort();
    await this.#end(live, live.why ?? "no-answer");
    this.#live = undefined;
  }

  async #run(live: Run, signal: AbortSignal, until: string, ask: Ask | undefined, terms: Terms | null | undefined): Promise<void> {
    const { request, run } = live;
    try {
      const code = await this.#only().load();
      if (!ask || !terms) throw cannot("unavailable");
      if (signal.aborted) return;
      if (isPast(until, this.#context.now())) return this.#break(live, "expired");
      const by = { person: this.#context.me, agent: { id: BUILT_IN, model: terms.model, session: run } };
      const as = await this.#context.work.run({ lane: "now", signal }, async from => this.#reader(from, by.agent, signal));
      const why = await code.run(Object.freeze({
        request, run, session: this.session, by, ask, terms, signal, as,
        publish: (write: Parameters<Handoff["publish"]>[0]) => this.#publish(live, signal, write),
      }));
      live.ended = true;
      live.why ??= why;
    } catch (error) {
      live.ended = true;
      live.why ??= "unavailable";
      if (!(error instanceof Refusal) && !this.#context.signal.aborted) this.#report(error);
    }
  }

  #publish(live: Run, signal: AbortSignal, write: Parameters<Handoff["publish"]>[0]): Promise<void> {
    if (live.written || live.ended || signal.aborted) return Promise.reject(cannot("over"));
    const writing = this.#write(live, signal, write);
    live.written = writing.catch(() => undefined);
    return writing;
  }

  async #write(live: Run, signal: AbortSignal, write: Parameters<Handoff["publish"]>[0]): Promise<void> {
    await ANY_END_IS_HEARD;
    if (live.ended) throw cannot("over");
    await this.#move(live, "publishing");
    let answer: Key | null;
    try { answer = await write(signal); } catch (error) {
      live.why = error instanceof Refusal && !DOUBTFUL.has(error.code) ? "not-placed" : "unclear";
      throw error;
    }
    try { await this.#move(live, "answered", null, answer); } catch (error) { live.why = "unclear"; throw error; }
  }
}
