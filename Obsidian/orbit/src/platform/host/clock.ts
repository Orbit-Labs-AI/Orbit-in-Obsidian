import type { Clock, Name } from "../../kernel/index.ts";

export function lacks(): Name | null {
  if (typeof Map.groupBy !== "function" || typeof Promise.withResolvers !== "function"
    || typeof AbortSignal === "undefined" || typeof AbortSignal.any !== "function"
    || !globalThis.crypto?.subtle || typeof crypto.randomUUID !== "function" || !globalThis.navigator?.locks) {
    return {
      en: "Orbit needs a newer engine. Update Obsidian and your system (iOS 17.4 or newer, or a current Android WebView).",
      zh: "Orbit 需要较新的运行环境。请更新 Obsidian 和系统（iOS 17.4 或更高版本，或新版 Android WebView）。",
    };
  }
  return null;
}

export function clock(win: EventTarget, page: EventTarget & { hidden?: boolean }, life: AbortSignal): Clock {
  const listeners = new Set<() => void>();
  const offset = () => Date.now() - performance.now();
  let last = offset(), zone = new Date().getTimezoneOffset();
  function wake() {
    last = offset();
    zone = new Date().getTimezoneOffset();
    for (const tell of [...listeners]) tell();
  }
  const options = { signal: life };
  for (const event of ["pageshow", "timechange", "timezonechange"]) win.addEventListener(event, wake, options);
  page.addEventListener("resume", wake, options);
  page.addEventListener("visibilitychange", () => { if (!page.hidden) wake(); }, options);
  win.addEventListener("focus", () => {
    if (Math.abs(offset() - last) > 1000 || new Date().getTimezoneOffset() !== zone) wake();
  }, options);

  function schedule(signal: AbortSignal, start: (done: () => void) => () => void) {
    return new Promise<void>(resolve => {
      if (signal.aborted) return resolve();
      const cancel = start(() => { signal.removeEventListener("abort", stop); resolve(); });
      function stop() { cancel(); resolve(); }
      signal.addEventListener("abort", stop, { once: true });
    });
  }
  const timeout = (ms: number) => (done: () => void) => {
    const handle = setTimeout(done, ms);
    return () => clearTimeout(handle);
  };
  return {
    now: Date.now,
    wait: (ms, signal) => schedule(AbortSignal.any([life, signal]), timeout(ms)),
    woke(tell, signal) {
      if (signal.aborted || life.aborted) return;
      listeners.add(tell);
      AbortSignal.any([life, signal]).addEventListener("abort", () => listeners.delete(tell), { once: true });
    },
    frame: () => schedule(life, page.hidden ? timeout(0) : done => {
      const id = requestAnimationFrame(done);
      return () => cancelAnimationFrame(id);
    }),
    idle: () => schedule(life, typeof requestIdleCallback === "undefined" ? timeout(0) : done => {
      const id = requestIdleCallback(done, { timeout: 1000 });
      return () => cancelIdleCallback(id);
    }),
  };
}
