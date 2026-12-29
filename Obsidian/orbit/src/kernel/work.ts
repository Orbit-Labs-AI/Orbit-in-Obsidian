import type { Speaker } from "./orbit.ts";
import type { Clock } from "./store/host.ts";
import { Refusal } from "./store/schema.ts";

export type Lane = "now" | "soon" | "idle";
type Run<T> = (caller: Speaker) => T | Promise<T>;
export interface Jobs {
  hold(reason: string): () => void;
  run<T>(job: { keys?: readonly string[]; lane?: Lane; signal?: AbortSignal; from?: Speaker }, work: Run<T>): Promise<T>;
  once(key: string, lane: Lane, work: Run<void>, from?: Speaker): void;
  breathe(from?: Speaker): Promise<void>;
  at(moment: string, key: string, rings: Run<void>, on?: "every-device" | "one-of-mine", from?: Speaker): void;
  after(ms: number, key: string, then: Run<void>, from?: Speaker): void;
  forget(key: string): void;
  minute(tell: (now: string) => void, signal: AbortSignal): void;
}
const ROOM: Readonly<Record<Lane, number>> = { now: Infinity, soon: 2, idle: 1 };
const SLICE = 8;
const blocked = (outer: Pick<Job, "keys" | "lane"> | undefined, keys: readonly string[], lane: Lane) =>
  !!outer && (keys.some(key => outer.keys.includes(key)) || (lane !== "now" && outer.lane === lane));

interface Job { readonly owner: string; readonly keys: readonly string[]; readonly lane: Lane; start(): void }

export class Work {
  readonly #clock: Clock;
  readonly #waiting = new Set<Job>();
  readonly #busy = new Set<string>();
  readonly #active = new Set<{ name: string }>();
  readonly #activity = new Set<() => void>();
  readonly #running = new Set<Job>();
  readonly #next = new Map<string, Promise<void>>();
  readonly #timers = new Map<string, AbortController>();
  readonly #frame = new Map<unknown, () => void>();
  readonly #resting: (() => void)[] = [];
  #inside: Job | undefined;
  #slice = 0;
  #pumping = false;
  readonly report: (where: string, error: unknown) => void;

  constructor(clock: Clock, report: (where: string, error: unknown) => void) {
    this.#clock = clock;
    this.report = report;
  }

  hold(name: string, signal?: AbortSignal): () => void {
    signal?.throwIfAborted();
    const token = { name };
    this.#active.add(token);
    const release = () => {
      signal?.removeEventListener("abort", release);
      if (this.#active.delete(token)) this.#changed();
    };
    signal?.addEventListener("abort", release, { once: true });
    this.#changed();
    return release;
  }

  activity(except: string): string | undefined {
    for (const item of this.#active) return item.name;
    for (const jobs of [this.#running, this.#waiting]) {
      for (const job of jobs) if (!job.keys.includes(except)) return job.owner || "kernel";
    }
    return;
  }

  onActivity(run: () => void) {
    this.#activity.add(run);
    return () => { this.#activity.delete(run); };
  }

  #changed() {
    for (const run of this.#activity) run();
  }

  get open(): { jobs: number; timers: number; frames: number } {
    return { jobs: this.#waiting.size + this.#running.size, timers: this.#timers.size, frames: this.#frame.size };
  }

  do<T>(keys: readonly string[], lane: Lane, run: () => Promise<T>, signal?: AbortSignal, owner = "", awaited = true): Promise<T> {
    const outer = this.#inside;
    if (awaited && outer?.owner === owner && blocked(outer, keys, lane)) return Promise.reject(new Refusal("loop", "a job cannot wait for itself"));
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const leave = (): void => {
      if (this.#waiting.delete(job)) { reject(new Refusal("cancelled", "cancelled before it began")); this.#pump(); }
    };
    const job: Job = {
      keys, lane, owner,
      start: () => {
        signal?.removeEventListener("abort", leave);
        this.#waiting.delete(job);
        this.#running.add(job);
        for (const key of keys) this.#busy.add(key);
        let active = true;
        const end = (): void => {
          if (!active) return;
          active = false;
          signal?.removeEventListener("abort", cancel);
          this.#running.delete(job);
          for (const key of keys) this.#busy.delete(key);
          this.#pump();
        };
        const cancel = (): void => { end(); reject(new Refusal("cancelled", "the job was stopped")); };
        signal?.addEventListener("abort", cancel, { once: true });
        const begin = async (): Promise<T> => {
          if (lane === "idle") await this.#clock.idle();
          if (!active) throw new Refusal("cancelled", "the job was stopped");
          const prior = this.#inside;
          this.#inside = job;
          try { return run(); } finally { this.#inside = prior; }
        };
        begin().then(value => { end(); resolve(value); }, (error: unknown) => { end(); reject(error); });
      },
    };
    if (signal?.aborted) return Promise.reject(new Refusal("cancelled", "cancelled before it began"));
    signal?.addEventListener("abort", leave, { once: true });
    this.#waiting.add(job);
    this.#pump();
    return promise;
  }

  #pump(): void {
    if (this.#pumping) return;
    this.#pumping = true;
    try {
      for (;;) {
        const wanted = new Set(this.#busy);
        let next: Job | undefined;
        for (const job of this.#waiting) {
          const free = !job.keys.some(key => wanted.has(key)) && (job.lane === "now" ||
            [...this.#running].filter(active => active.owner === job.owner && active.lane === job.lane).length < ROOM[job.lane]);
          for (const key of job.keys) wanted.add(key);
          if (free) { next = job; break; }
        }
        if (!next) break;
        next.start();
      }
    } finally {
      this.#pumping = false;
    }
    this.#changed();
    if (this.#waiting.size + this.#running.size === 0) for (const rest of this.#resting.splice(0)) rest();
  }

  once(key: string, lane: Lane, run: () => Promise<void>, also: readonly string[] = [], owner = ""): Promise<void> {
    const next = this.#next.get(key);
    if (next) return next;
    let begun = false;
    const done = this.do([key, ...also], lane, () => { begun = true; this.#next.delete(key); return run(); }, undefined, owner, false).catch((error: unknown) => this.report(key, error));
    if (!begun) this.#next.set(key, done);
    return done;
  }

  hasTimer(key: string): boolean { return this.#timers.has(key); }

  after(ms: number, key: string, run: () => void): void {
    this.forget(key);
    const stop = new AbortController();
    this.#timers.set(key, stop);
    void this.#clock.wait(ms, stop.signal).then(() => {
      if (stop.signal.aborted) return;
      this.forget(key);
      return run();
    }).catch(error => this.report(key, error));
  }

  at(moment: number, key: string, run: () => void): void {
    if (!Number.isFinite(moment)) throw new Refusal("invalid", "an alarm needs a valid moment");
    const left = moment - this.#clock.now();
    this.after(Math.max(0, Math.min(left, 2 ** 31 - 1)), key, () => { if (this.#clock.now() < moment) this.at(moment, key, run); else return run(); });
    this.#clock.woke(() => this.at(moment, key, run), this.#timers.get(key)!.signal);
  }

  forget(key: string): void {
    this.#timers.get(key)?.abort();
    this.#timers.delete(key);
  }

  frame(key: unknown, run: () => void): void {
    const scheduled = this.#frame.size > 0;
    this.#frame.set(key, run);
    if (scheduled) return;
    void this.#clock.frame().then(() => {
      const due = [...this.#frame.values()];
      this.#frame.clear();
      for (const show of due) void this.watch("frame", show);
    });
  }

  jobs(prefix: string, owner: AbortSignal, capture: (from?: Speaker) => (signal: AbortSignal) => Speaker,
    alarm: (from?: Speaker) => (at: number, key: string, run: () => Promise<void>, later: () => void) => Promise<void>): Jobs {
    const alarms = new Set<string>(), held = new Map<AbortSignal, { keys: readonly string[]; lane: Lane; last: number }>();
    owner.addEventListener("abort", () => { for (const key of alarms) this.forget(prefix + key); }, { once: true });
    const job = <T>(work: Run<T>, signal = owner, keys: readonly string[] = [], lane: Lane = "now", from?: Speaker) => {
      const speak = capture(from);
      return () => {
        const current = { keys, lane, last: this.#clock.now() };
        return this.limit(60_000, signal, turn => {
          held.set(turn, current);
          turn.addEventListener("abort", () => held.delete(turn), { once: true });
          return work(speak(turn));
        }, () => current.last);
      };
    };
    const set = (key: string, work: Run<void>, from?: Speaker) => {
      if (owner.aborted) throw new Refusal("over", "the module is off");
      const run = job(work, owner, [], "now", from);
      alarms.add(key);
      return () => { alarms.delete(key); return run(); };
    };
    let serial = 0;
    return {
      hold: reason => this.hold(prefix + reason, owner),
      run: ({ keys: names = [], lane = "soon", signal, from }, work) => {
        const keys = names.map(name => prefix + name);
        const parent = from ? held.get(from.signal) : signal && held.get(signal);
        if (blocked(parent, keys, lane)) return Promise.reject(new Refusal("loop", "a job cannot wait for itself"));
        const stop = signal ? AbortSignal.any([signal, owner]) : owner;
        return this.do(keys, lane, job(work, stop, keys, lane, from), stop, prefix);
      },
      once: (key, lane, work, from) => { if (!owner.aborted) void this.once(prefix + key, lane, job(work, owner, [prefix + key], lane, from), [], prefix); },
      breathe: () => {
        for (const current of held.values()) current.last = this.#clock.now();
        return this.breathe();
      },
      at: (moment, key, work, on, from) => {
        const at = Date.parse(moment);
        if (!Number.isFinite(at)) throw new Refusal("invalid", "an alarm needs a valid moment");
        const run = set(key, work, from);
        if (on !== "one-of-mine") return this.at(at, prefix + key, run);
        const ring = alarm(from);
        const wake = () => ring(at, prefix + key, run, () => { if (!owner.aborted) this.at(at + 600_000, prefix + key, wake); });
        this.at(at, prefix + key, wake);
      },
      after: (ms, key, work, from) => this.after(ms, prefix + key, set(key, work, from)),
      forget: key => { alarms.delete(key); this.forget(prefix + key); },
      minute: (tell, signal) => {
        const key = prefix + "minute:" + ++serial, stop = AbortSignal.any([owner, signal]);
        if (stop.aborted) return;
        stop.addEventListener("abort", () => this.forget(key), { once: true });
        const tick = () => {
          const now = this.#clock.now();
          this.at(now + 60_000 - now % 60_000, key, tick);
          return tell(new Date(now).toISOString());
        };
        void this.watch(key, tick);
      },
    };
  }

  async limit<T>(ms: number, parent: AbortSignal | undefined, run: (signal: AbortSignal) => T | Promise<T>, last?: () => number): Promise<T> {
    const end = new AbortController(), signal = parent ? AbortSignal.any([parent, end.signal]) : end.signal;
    if (signal.aborted) throw new Refusal("off", "the callback is over");
    const late = async (): Promise<never> => {
      let left = ms;
      do {
        await this.#clock.wait(left, signal);
        if (signal.aborted) throw new Refusal("off", "the callback is over");
        left = last ? last() + ms - this.#clock.now() : 0;
      } while (left > 0);
      throw new Refusal("too-long", "the time limit expired");
    };
    try { return await Promise.race([late(), (async () => run(signal))()]); } finally { end.abort(); }
  }

  async watch(where: string, show: () => void): Promise<void> {
    try { await show(); } catch (error) { this.report(where, error); }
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
