import type { Context, Point } from "../kernel/index.ts";
import { state, type Live } from "./component.ts";

export interface GivenNow<Code> { readonly now: Live<Code | undefined>; readonly ready: Promise<void> }

/** The code of a point that one module gives, for as long as it gives it. `ready` settles once it is known whether anybody does. */
export function given<Data, Code>(context: Context, point: Point<Data, Code>): GivenNow<Code> {
  const now = state<Code | undefined>(undefined), { promise: ready, resolve } = Promise.withResolvers<void>();
  let turn = 0;
  const stop = context.items(point, ([item]) => {
    const mine = ++turn, set = (code: Code | undefined): void => { if (mine === turn) { now.value = code; resolve(); } };
    if (!item || item.code) set(item?.code);
    else void item.load().then(set, () => { set(undefined); });
  });
  context.defer(() => { turn += 1; stop(); resolve(); });
  return { now, ready };
}
