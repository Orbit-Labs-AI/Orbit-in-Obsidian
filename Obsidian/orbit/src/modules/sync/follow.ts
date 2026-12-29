import { surroundingsChanged } from "../../contracts/services.ts";
import { syncChanged } from "../../contracts/sync.ts";
import type { Operation, Stay } from "../../kernel/index.ts";

/** Reads again when sync tells of a change; an older answer never comes after a newer one. */
export function follow<I, O>(stay: Stay, operation: Operation<I, O>, input: () => NoInfer<I>, show: (answer: O) => void, failed: (why: unknown) => void, signal = stay.signal): () => void {
  let asked = 0;
  const read = () => {
    if (signal.aborted) return;
    const at = ++asked;
    stay.call(operation, input()).then(({ out }) => {
      if (at === asked && !signal.aborted) show(out);
    }, why => { if (at === asked && !signal.aborted) failed(why); });
  };
  stay.on(syncChanged, read);
  stay.on(surroundingsChanged, read);
  read();
  return read;
}
