import { listing, type Catalogue } from "../../contracts/door.ts";
import { workers, type WorkerChannel } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

const SLOT_WAIT = 250;
const WAIT_END = 30_000;
const LIST_TIMEOUT = 15_000;
const unreadable = () => new Refusal("failed", { zh: "无法读取模型目录。", en: "The list of models could not be read." });
const cancelled = () => new Refusal("off", { zh: "模型目录的读取已取消。", en: "Reading the list of models was cancelled." });

function raced<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(cancelled());
  const watched = AbortSignal.any([signal]);
  return new Promise<T>((resolve, reject) => {
    watched.onabort = () => { watched.onabort = null; reject(cancelled()); };
    work.then(value => { watched.onabort = null; resolve(value); }, error => { watched.onabort = null; reject(error); });
  });
}

interface Pending {
  readonly promise: Promise<Catalogue>;
  readonly cancel: AbortController;
  waiting: number;
  settled: boolean;
}

export function lister(context: Context, fits: (snapshot: Catalogue) => boolean): (signal?: AbortSignal) => Promise<Catalogue> {
  let cached: Promise<Catalogue> | undefined;
  let pending: Pending | undefined;
  let serial = 0;
  const ask = (signal: AbortSignal) => context.work.run({ lane: "now", signal: AbortSignal.any([context.signal, signal]) }, async caller => {
    const read = new AbortController(), timer = `catalogue:${++serial}`, waiting = `catalogue-wait:${serial}`;
    const stop = AbortSignal.any([caller.signal, read.signal]), until = context.now() + WAIT_END;
    try {
      let channel: WorkerChannel | undefined;
      while (!channel) {
        caller.signal.throwIfAborted();
        try { channel = context.use(workers, caller).start("alphaino", stop); }
        catch (error) {
          if (!(error instanceof Refusal) || error.code !== "too-large" || context.now() + SLOT_WAIT > until) throw error;
          await new Promise<void>(resolve => {
            const wake = () => { stop.onabort = null; context.work.forget(waiting); resolve(); };
            stop.onabort = wake;
            context.work.after(SLOT_WAIT, waiting, wake);
          });
        }
      }
      context.work.after(LIST_TIMEOUT, timer, () => read.abort());
      channel.post({ kind: "list" });
      for await (const message of channel.messages) {
        const said = listing.check(message);
        if (!said.ok || !fits(said.value.snapshot)) break;
        return said.value.snapshot;
      }
    } catch (error) {
      if (caller.signal.aborted) throw error;
    } finally {
      stop.onabort = null;
      context.work.forget(timer);
      context.work.forget(waiting);
      read.abort();
    }
    throw unreadable();
  });
  const join = (one: Pending, signal?: AbortSignal): Promise<Catalogue> => {
    one.waiting += 1;
    const leave = (): void => {
      one.waiting -= 1;
      if (one.waiting === 0 && !one.settled) {
        if (pending === one) pending = undefined;
        one.cancel.abort();
      }
    };
    return raced(one.promise, signal).then(value => { leave(); return value; }, error => { leave(); throw error; });
  };
  return (signal?: AbortSignal): Promise<Catalogue> => {
    if (signal?.aborted) return Promise.reject(cancelled());
    if (cached) return raced(cached, signal);
    if (!pending) {
      const cancel = new AbortController(), promise = ask(cancel.signal), one: Pending = { promise, cancel, waiting: 0, settled: false };
      pending = one;
      void promise.then(() => {
        one.settled = true;
        cached = promise;
        if (pending === one) pending = undefined;
      }, () => {
        one.settled = true;
        if (pending === one) pending = undefined;
      });
    }
    return join(pending, signal);
  };
}
