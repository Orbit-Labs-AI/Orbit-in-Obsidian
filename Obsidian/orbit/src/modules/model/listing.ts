import { listing, type Catalogue } from "../../contracts/door.ts";
import { workers } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

const LIST_TIMEOUT = 15_000;

export function lister(context: Context, fits: (snapshot: Catalogue) => boolean): () => Promise<Catalogue> {
  let listed: Promise<Catalogue> | undefined;
  let serial = 0;
  const ask = () => context.work.run({ lane: "now", signal: context.signal }, async caller => {
    const done = new AbortController(), timer = `catalogue:${++serial}`;
    const stop = AbortSignal.any([caller.signal, done.signal]);
    context.work.after(LIST_TIMEOUT, timer, () => done.abort());
    try {
      const channel = context.use(workers, caller).start("alphaino", stop);
      channel.post({ kind: "list" });
      for await (const message of channel.messages) {
        const said = listing.check(message);
        if (!said.ok || !fits(said.value.snapshot)) break;
        return said.value.snapshot;
      }
    } catch (error) {
      if (caller.signal.aborted) throw error;
    } finally {
      context.work.forget(timer);
      done.abort();
    }
    throw new Refusal("failed", { zh: "无法读取模型目录。", en: "The list of models could not be read." });
  });
  return () => listed ??= ask().catch(error => { listed = undefined; throw error; });
}
