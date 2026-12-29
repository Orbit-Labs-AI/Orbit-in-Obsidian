import { listing, type Catalogue } from "../../contracts/door.ts";
import { workers, type WorkerChannel } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

const SLOT_WAIT = 250;
const WAIT_END = 30_000;
const LIST_TIMEOUT = 15_000;
const unreadable = () => new Refusal("failed", { zh: "无法读取模型目录。", en: "The list of models could not be read." });

export function lister(context: Context, fits: (snapshot: Catalogue) => boolean): (signal?: AbortSignal) => Promise<Catalogue> {
  let listed: Promise<Catalogue> | undefined;
  let serial = 0;
  const ask = (signal?: AbortSignal) => context.work.run({ lane: "now", signal: signal ? AbortSignal.any([context.signal, signal]) : context.signal }, async caller => {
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
  return (signal?: AbortSignal): Promise<Catalogue> => {
    if (!listed) {
      const one = ask(signal);
      listed = one;
      void one.catch(() => { if (listed === one) listed = undefined; });
    }
    return listed;
  };
}
