import { find, limits, type Answer, type FindInput } from "../../contracts/search.ts";
import type { WorkerChannel, Workers } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import type { FromIndex, ToIndex } from "../../shared/search/types.ts";

type Report = Exclude<FromIndex, { is: "found" | "refused" }>;
type Update = Exclude<ToIndex, { do: "ask" | "stop" }>;
type Found = Extract<FromIndex, { is: "found" }>;
interface Lifetime {
  readonly signal: AbortSignal;
  now(): number;
  readonly work: {
    after(ms: number, key: string, then: () => void): void;
    forget(key: string): void;
  };
}
interface Hooks {
  started(send: (message: Update) => void): void;
  receive(message: Report): void;
  ended?(): void;
}

const timer = "search:silent";
const stopped = () => new Refusal("stopped", { zh: "搜索已停止。", en: "Search stopped." });

class Reader {
  #wake = Promise.withResolvers<void>();
  #page: Found | undefined;
  #failure: unknown;

  put(page: Found) { this.#page = page; this.#wake.resolve(); }
  fail(error: unknown) { this.#failure = error; this.#wake.resolve(); }

  async *pages(): AsyncGenerator<Answer, Answer> {
    for (;;) {
      await this.#wake.promise;
      if (this.#failure !== undefined) throw this.#failure;
      const page = this.#page!;
      if (page.last) return page.answer;
      this.#wake = Promise.withResolvers<void>();
      yield page.answer;
    }
  }
}

export function onStop(signal: AbortSignal, stop: () => void) {
  const own = AbortSignal.any([signal]);
  if (own.aborted) stop();
  else own.onabort = stop;
  return () => { own.onabort = null; };
}

export class SearchLine {
  readonly #pool: Workers;
  readonly #life: Lifetime;
  readonly #hooks: Hooks;
  readonly #readers = new Map<number, Reader>();
  #next = 0;
  #reading = false;
  #active: { channel: WorkerChannel; stop: AbortController } | undefined;

  constructor(pool: Workers, life: Lifetime, hooks: Hooks) {
    this.#pool = pool;
    this.#life = life;
    this.#hooks = hooks;
    onStop(life.signal, () => this.rest());
  }

  rest(reason: unknown = stopped()) {
    this.#reading = false;
    this.#life.work.forget(timer);
    for (const reader of this.#readers.values()) reader.fail(reason);
    this.#readers.clear();
    if (this.#active) {
      this.#active.stop.abort();
      this.#active = undefined;
      this.#hooks.ended?.();
    }
  }

  #worker() {
    if (this.#life.signal.aborted) throw stopped();
    if (this.#active) return this.#active.channel;
    const stop = new AbortController();
    const channel = this.#pool.start("index", stop.signal);
    this.#active = { channel, stop };
    void this.#listen(channel, stop.signal);
    try {
      this.#hooks.started(message => { if (!stop.signal.aborted) channel.post(message); });
    } catch (error) {
      this.rest(error);
      throw error;
    }
    return channel;
  }

  hostReading(active: boolean) {
    this.#reading = active;
    this.#watch();
  }

  #watch() {
    if (this.#reading || !this.#readers.size) return this.#life.work.forget(timer);
    this.#life.work.after(2_000, timer, () => {
      this.rest(new Refusal("too-slow", find.refuses["too-slow"]));
      this.#worker();
    });
  }

  async #listen(channel: WorkerChannel, signal: AbortSignal) {
    try {
      for await (const value of channel.messages) {
        if (signal.aborted) return;
        const message = value as FromIndex;
        if (message.is !== "found" && message.is !== "refused") this.#hooks.receive(message);
        else {
          const reader = this.#readers.get(message.ask);
          if (!reader) continue;
          if (message.is === "refused") reader.fail(new Refusal(message.code, message.wrong.says, message.wrong));
          else reader.put(message);
          if (message.is === "refused" || message.last) this.#readers.delete(message.ask);
        }
        this.#watch();
      }
      if (!signal.aborted) this.rest();
    } catch (error) {
      if (!signal.aborted) this.rest(error);
    }
  }

  send(message: Update) { this.#worker().post(message); }

  async *find(input: FindInput, signal: AbortSignal, set: string | null = null, sense?: Int8Array): AsyncGenerator<Answer, Answer> {
    if (signal.aborted) throw stopped();
    const channel = this.#worker(), ask = ++this.#next, reader = new Reader();
    const stop = () => {
      if (!this.#readers.delete(ask)) return;
      this.#watch();
      reader.fail(stopped());
      channel.post({ do: "stop", ask } satisfies ToIndex);
    };
    this.#readers.set(ask, reader);
    const unwatch = onStop(signal, stop);
    try {
      channel.post({ do: "ask", ask, input, limits, today: localDay(this.#life.now()), set, ...(sense && { sense }) } satisfies ToIndex);
      this.#watch();
      return yield* reader.pages();
    } finally {
      unwatch();
      stop();
    }
  }
}
