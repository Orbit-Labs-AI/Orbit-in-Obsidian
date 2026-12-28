import { state, type Live, type State } from "./component.ts";
import type { Host } from "./host.ts";
import type { End, Life } from "./life.ts";

const MINUTE_MS = 60_000;
type Minute = { readonly now: State<number>; users: number; waits: End | null };
const minutes = new WeakMap<Host, Minute>();

/** The current minute, one for all that show a time. It ticks only while somebody shows one. */
export function minute(host: Host, life: Life): Live<number> {
  let one = minutes.get(host);
  if (!one) minutes.set(host, one = { now: state(host.clock.now()), users: 0, waits: null });
  const shared = one;
  const tick = () => {
    const now = host.clock.now();
    shared.now.value = now;
    shared.waits = host.clock.after(MINUTE_MS - now % MINUTE_MS, tick);
  };
  if (shared.users++ === 0) tick();
  life.own(() => { if (--shared.users === 0) { shared.waits?.(); shared.waits = null; } });
  return shared.now;
}
