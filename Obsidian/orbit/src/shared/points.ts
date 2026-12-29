type Stop = () => void;
type Point = { readonly code?: unknown };
type Code<P extends Point> = Exclude<P["code"], undefined>;
type Provider<C> = { readonly code: C | undefined; load(): Promise<C> };

function observe<T>(signal: AbortSignal, subscribe: (publish: (value: T, pending?: () => Promise<T>) => T | undefined) => Stop, changed?: (value: T) => void) {
  const { promise: ready, resolve } = Promise.withResolvers<void>();
  let turn = 0, ended = false, known = false, now: T | undefined, stop: Stop | undefined;
  const dispose = () => {
    if (ended) return;
    ended = true;
    signal.removeEventListener("abort", dispose);
    resolve();
    stop?.();
  };
  if (signal.aborted) dispose();
  else {
    signal.addEventListener("abort", dispose, { once: true });
    stop = subscribe((value, pending) => {
      if (ended) return;
      const mine = ++turn, previous = now;
      const set = (next: T, settled: boolean) => {
        if (ended || mine !== turn) return;
        known = settled;
        if (settled) resolve();
        if (now !== next) { now = next; changed?.(next); }
      };
      set(value, !pending);
      if (pending && !ended && mine === turn) {
        void pending().then(next => set(next, true), () => set(value, true));
      }
      return previous;
    });
    if (ended) stop();
  }
  return { ready, dispose, get known() { return known || ended; }, get now() { return now; } };
}

export function watchPoint<P extends Point>(
  from: { readonly signal: AbortSignal; items(point: NoInfer<P>, show: (items: readonly Provider<Code<NoInfer<P>>>[]) => void): Stop },
  point: P,
  changed?: (code: Code<P> | undefined) => void,
) {
  return observe<Code<P> | undefined>(from.signal, publish => from.items(point, ([first]) => {
    publish(first?.code, first && first.code === undefined ? () => first.load() : undefined);
  }), changed);
}

export function watchItems<T, Caller = unknown>(
  signal: AbortSignal,
  subscribe: (show: (items: readonly T[], caller: Caller) => void) => Stop,
  changed?: (items: readonly T[], before: readonly T[], caller: Caller) => void,
) {
  const watch = observe<readonly T[]>(signal, publish => subscribe((items, caller) => {
    const before = publish(items);
    if (before) changed?.(items, before, caller);
  }));
  return { ready: watch.ready, dispose: watch.dispose, get now() { return watch.now ?? []; } };
}
