export function watchTimers(clock = globalThis) {
  const pending = new Set();
  return {
    after(ms, work) {
      const timer = clock.setTimeout(() => { pending.delete(timer); work(); }, ms);
      timer.unref?.();
      pending.add(timer);
    },
    cancel() {
      for (const timer of pending) clock.clearTimeout(timer);
      pending.clear();
    },
  };
}
