import { signal } from "@preact/signals";
import type { Clock, Keep } from "../../src/ui/draft.ts";
import type { Hands } from "../../src/ui/frame.ts";
import type { Win } from "../../src/ui/life.ts";

export function fakeFrame() {
  const hands = signal<Hands>({ form: "computer", keyboard: "keys" });
  return {
    hands,
    back(win: Win, step: () => void) {
      win.addEventListener("orbit-test-back", step);
      return () => win.removeEventListener("orbit-test-back", step);
    },
  };
}

/** A clock that only moves when a test says so. */
export function fakeClock(): Clock & { pass(ms: number): void; waiting(): number } {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  return {
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => { timers.delete(timer); };
    },
    pass(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...timers].filter(timer => timer.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.delete(next);
        now = next.at;
        next.run();
      }
      now = until;
    },
    waiting: () => timers.size,
  };
}

/** Keeps values the way a device does: as text, so that nothing is shared by accident. A full one still takes what needs no more room. */
export function fakeKeep(): Keep & { full: boolean; readonly writes: number; readonly refusals: number; readonly size: number } {
  const held = new Map<string, string>();
  let writes = 0, refusals = 0;
  return {
    full: false,
    read: key => { const text = held.get(key); return text === undefined ? null : JSON.parse(text) as unknown; },
    write(key, value) {
      const text = JSON.stringify(value);
      if (this.full && text.length > (held.get(key)?.length ?? 0) && value !== null) { refusals += 1; return false; }
      writes += 1;
      if (value === null) held.delete(key); else held.set(key, text);
      return true;
    },
    get writes() { return writes; },
    get refusals() { return refusals; },
    get size() { return held.size; },
  };
}
