export function indexComesLate(d, ms = 20_000) {
  const { metadataCache: cache } = d.app, { getCache, trigger, isCacheClean, onCleanCache } = cache, waiting = [];
  let isLoaded = false;
  Object.assign(cache, {
    getCache: path => (isLoaded ? getCache.call(cache, path) : null),
    trigger: (...event) => (isLoaded ? trigger.apply(cache, event) : undefined),
    isCacheClean: () => isLoaded && isCacheClean.call(cache),
    onCleanCache: work => { if (isLoaded) onCleanCache.call(cache, work); else waiting.push(work); },
  });
  d.clock.setTimeout(() => { isLoaded = true; for (const work of waiting.splice(0)) cache.onCleanCache(work); }, ms);
}
