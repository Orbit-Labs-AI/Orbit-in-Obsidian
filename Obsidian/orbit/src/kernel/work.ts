import type { Clock } from "./store/host.ts";
import { Refusal } from "./store/schema.ts";

export type Lane = "now" | "soon" | "idle";
const LANES: readonly Lane[] = ["now", "soon", "idle"];
const ROOM: Readonly<Record<Lane, number>> = { now: Infinity, soon: 2, idle: 1 };
const SLICE = 8;

interface Job { readonly keys: readonly string[]; readonly lane: Lane; start(): void }

export class Work {
  readonly #clock: Clock;
  readonly #waiting = new Set<Job>();
  readonly #busy = new Set<string>();
  readonly #running: Record<Lane, number> = { now: 0, soon: 0, idle: 0 };
  readonly #next = new Map<string, Promise<void>>();
  readonly #timers = new Map<string, AbortController>();
  readonly #frame = new Map<unknown, () => void>();
  readonly #resting: (() => void)[] = [];
  #slice = 0;
  readonly report: (where: string, error: unknown) => void;

  constructor(clock: Clock, report: (where: string, error: unknown) => void) {
    this.#clock = clock;
    this.report = report;
  }

  get open(): { jobs: number; timers: number; frames: number } {
    return { jobs: this.#waiting.size + this.#running.now + this.#running.soon + this.#running.idle, timers: this.#timers.size, frames: this.#frame.size };
  }

  do<T>(keys: readonly string[], lane: Lane, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const leave = (): void => {
      if (this.#waiting.delete(job)) { reject(new Refusal("cancelled", "cancelled before it began")); this.#pump(); }
    };
    const job: Job = {
      keys, lane,
      start: () => {
        signal?.removeEventListener("abort", leave);
        this.#waiting.delete(job);
        this.#running[lane]++;
        for (const key of keys) this.#busy.add(key);
        const end = (): void => {
          this.#running[lane]--;
          for (const key of keys) this.#busy.delete(key);
          this.#pump();
        };
        (lane === "idle" ? this.#clock.idle().then(run) : (async () => run())()).then(value => { end(); resolve(value); }, (error: unknown) => { end(); reject(error); });
      },
    };
    if (signal?.aborted) return Promise.reject(new Refusal("cancelled", "cancelled before it began"));
    signal?.addEventListener("abort", leave, { once: true });
    this.#waiting.add(job);
    this.#pump();
    return promise;
  }

  #pump(): void {
    const wanted = new Set(this.#busy);
    for (const lane of LANES) {
      for (const job of this.#waiting) {
        if (job.lane !== lane) continue;
        const free = this.#running[lane] < ROOM[lane] && !job.keys.some(key => wanted.has(key));
        for (const key of job.keys) wanted.add(key);
        if (free) job.start();
      }
    }
    if (this.#waiting.size + this.#running.now + this.#running.soon + this.#running.idle === 0) for (const rest of this.#resting.splice(0)) rest();
  }

  // Waiting for a job from inside a job is safe only towards a faster lane.
  once(key: string, lane: Lane, run: () => Promise<void>, also: readonly string[] = []): Promise<void> {
    const next = this.#next.get(key);
    if (next) return next;
    let begun = false;
    const done = this.do([key, ...also], lane, () => { begun = true; this.#next.delete(key); return run(); }).catch((error: unknown) => this.report(key, error));
    if (!begun) this.#next.set(key, done);
    return done;
  }

  after(ms: number, key: string, run: () => void): void {
    this.forget(key);
    const stop = new AbortController();
    this.#timers.set(key, stop);
    void this.#clock.wait(ms, stop.signal).then(() => {
      if (stop.signal.aborted) return;
      this.#timers.delete(key);
      run();
    });
  }

  at(moment: number, key: string, run: () => void): void {
    const left = moment - this.#clock.now();
    this.after(Math.max(0, Math.min(left, 2 ** 31 - 1)), key, () => { if (this.#clock.now() < moment) this.at(moment, key, run); else run(); });
    this.#clock.woke(() => this.at(moment, key, run), this.#timers.get(key)!.signal);
  }

  forget(key: string): void {
    this.#timers.get(key)?.abort();
    this.#timers.delete(key);
  }

  frame(key: unknown, run: () => void): void {
    this.#frame.set(key, run);
    if (this.#frame.size > 1) return;
    void this.#clock.frame().then(() => {
      const due = [...this.#frame.values()];
      this.#frame.clear();
      for (const show of due) try { show(); } catch (error) { this.report("frame", error); }
    });
  }

  async breathe(): Promise<void> {
    if (Math.abs(this.#clock.now() - this.#slice) < SLICE) return;
    await this.#clock.frame();
    this.#slice = this.#clock.now();
  }

  rest(): Promise<void> {
    return this.open.jobs === 0 ? Promise.resolve() : new Promise(resolve => this.#resting.push(resolve));
  }

  end(): void { for (const key of [...this.#timers.keys()]) this.forget(key); this.#frame.clear(); }
}
