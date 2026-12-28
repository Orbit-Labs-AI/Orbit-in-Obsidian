import {
  brokeOff, BUILT_IN, cannot, drivers, isActive, isWhole, moveRequest, requests, type Driver, type Handoff, type RequestRow, type RunKey, type Terms, type Why,
} from "../../contracts/agent.ts";
import type { NewRequest, RequestKey } from "../../contracts/mention.ts";
import { digest, Refusal, type Context, type Item, type Key, type Of, type Tx } from "../../kernel/index.ts";
import { keepsWish } from "./admission.ts";

const LONGEST = 15 * 60_000;
const LAST_WRITE = 60_000;
const AGAIN = 5_000;
const DOUBTFUL: ReadonlySet<string> = new Set(["uncertain", "cancelled", "off", "over", "too-long", "not-saved"]);

interface Run {
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly driver: string | undefined;
  readonly stop: AbortController;
  why: Why | null;
  publishing?: Promise<void>;
}

const ended = (signal: AbortSignal): Promise<null> => new Promise(resolve => {
  if (signal.aborted) resolve(null); else signal.addEventListener("abort", () => resolve(null), { once: true });
});

export class Runs {
  readonly session: string;
  readonly #context: Context;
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
    this.#context.live(requests, { where: row => isActive(row.state) }, rows => this.#follow(rows));
  }

  runOf(request: RequestKey): RunKey { return `run:${digest(JSON.stringify([request, this.session]))}`; }

  async terms(request: NewRequest, signal: AbortSignal): Promise<Terms> {
    const terms = await (await this.#only().load()).terms(request, signal);
    keepsWish(request, terms);
    return terms;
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
    tx.change(requests, request, to === "publishing" ? { state: to } : { state: to, why, answer, ask: null });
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
      else void this.#work(row, run);
    }
  }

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

  async #work({ request, ask, terms }: RequestRow, run: RunKey): Promise<void> {
    const { work, signal: open } = this.#context, live: Run = this.#live = { request, run, driver: this.#drivers[0]?.id, stop: new AbortController(), why: null };
    const signal = AbortSignal.any([open, live.stop.signal]);
    work.after(LONGEST, "limit", () => this.#break(live, "time"));
    try {
      const driver = this.#only();
      if (!ask || !isWhole(ask) || !terms) throw cannot("unavailable");
      const by = { person: this.#context.me, agent: { id: BUILT_IN, model: terms.model, session: run } };
      const handoff: Handoff = Object.freeze({
        request, run, session: this.session, by, ask, terms, signal,
        publish: (write: Parameters<Handoff["publish"]>[0]) => this.#publish(live, signal, write),
      });
      const why = await Promise.race([driver.load().then(code => signal.aborted ? null : code.run(handoff)), ended(signal)]);
      live.why ??= why;
    } catch (error) {
      if (!live.publishing) live.why ??= "unavailable";
      if (!(error instanceof Refusal) && !open.aborted) this.#report(error);
    }
    if (live.publishing && !await Promise.race([live.publishing.then(() => true, () => true), this.#pause(LAST_WRITE, "limit")])) live.why = "unclear";
    work.forget("limit");
    live.stop.abort();
    await this.#end(live, live.why ?? "no-answer");
    this.#live = undefined;
  }

  #publish(live: Run, signal: AbortSignal, write: Parameters<Handoff["publish"]>[0]): Promise<void> {
    if (live.publishing || signal.aborted) return Promise.reject(cannot("over"));
    return live.publishing = (async () => {
      await this.#move(live, "publishing");
      let answer: Key | null;
      try { answer = await write(signal); } catch (error) {
        live.why = error instanceof Refusal && !DOUBTFUL.has(error.code) ? "not-placed" : "unclear";
        throw error;
      }
      try { await this.#move(live, "answered", null, answer); } catch (error) { live.why = "unclear"; throw error; }
    })();
  }
}
