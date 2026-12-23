export function indexComesLate(d, ms = 20_000) {
  const { app, clock } = d, cache = app.metadataCache, waiting = [];
  let isLoaded = false;
  const empty = { getCache: () => null, getFileCache: () => null, resolvedLinks: {}, unresolvedLinks: {}, isCacheClean: () => false, onCleanCache: work => { waiting.push(work); } };
  const on = (name, react, context) => cache.on(name, (...event) => { if (isLoaded) react.apply(context, event); });
  app.metadataCache = new Proxy(cache, {
    get(_, key) {
      if (key === "on") return on;
      const value = !isLoaded && Object.hasOwn(empty, key) ? empty[key] : cache[key];
      return typeof value === "function" ? value.bind(cache) : value;
    },
  });
  clock.setTimeout(() => { isLoaded = true; for (const work of waiting) cache.onCleanCache(work); }, ms);
}
