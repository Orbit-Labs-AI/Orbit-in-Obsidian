import { localDay, type Day } from "../shared/day.ts";
import { state, type Ground, type Live, type State } from "./component.ts";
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

const untilMidnight = (now: number) => { const next = new Date(now); next.setHours(24, 0, 0, 0); return next.getTime() - now; };
/** The day of this device. It turns at midnight, and is looked at again when somebody comes back to the window: a device that slept has missed it. */
export function today({ host: { clock }, win }: Ground, life: Life): Live<Day> {
  const now = state(localDay(clock.now())), look = () => { now.value = localDay(clock.now()); };
  const turn = () => { look(); life.after(untilMidnight(clock.now()), turn); };
  turn();
  life.effect(() => life.on(win.value, "focus", look));
  return now;
}
