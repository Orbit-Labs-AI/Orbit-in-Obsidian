import {
  cacheLimit, cardCache, cardDiagnostics, cardHeights, cardModule, deleteCache, fetchOnline, githubSources,
  namedLinks, refreshHours, setCache, showInArchive,
  type CardData, type CardDiagnostic, type CardProviderId, type GitHubSource,
} from "../../contracts/card.ts";
import { net as netService, type Net, type NetRequest } from "../../contracts/services.ts";
import { digest, implement, type Json, type Key } from "../../kernel/index.ts";
import { findCardLinks, shouldSkipPath } from "./links.ts";
import { resolveCard, type CardClock } from "./sources.ts";
import { cacheable, CardStore, type CacheEntry } from "./store.ts";

const cacheKey = (refId: string): Key<"card"> => `card:${digest(refId)}`;

export default implement(cardModule, context => {
  let timerSeq = 0;
  const clock: CardClock = {
    now: () => Math.floor(context.now()),
    after(ms, fn) {
      const id = `card:t:${++timerSeq}`;
      context.work.after(ms, id, () => { fn(); });
      return () => { context.work.forget(id); };
    },
  };

  let ghSource: GitHubSource | null = null;
  const diagSinks: ((entry: CardDiagnostic) => void)[] = [];
  const stopGh = context.items(githubSources, items => {
    ghSource = null;
    for (const item of items) {
      if (item.code) { ghSource = item.code; break; }
      void item.load().then(code => { if (!ghSource) ghSource = code; }, () => {});
    }
  });
  const stopDiag = context.items(cardDiagnostics, items => {
    diagSinks.length = 0;
    for (const item of items) {
      if (item.code) diagSinks.push(item.code);
      else void item.load().then(code => { diagSinks.push(code); }, () => {});
    }
  });

  const netBridge: Net = {
    get online() { return context.has(netService) ? context.use(netService).online : false; },
    get streams() { return context.has(netService) ? context.use(netService).streams : false; },
    fetch: (req: NetRequest, sig: AbortSignal) => context.use(netService).fetch(req, sig),
    open: (req: NetRequest, sig: AbortSignal) => context.use(netService).open(req, sig),
  };

  const store = new CardStore({
    net: netBridge, clock, limit: context.setting(cacheLimit), staleAfter: context.setting(refreshHours) * 3600e3,
    offline: !context.setting(fetchOnline), githubSource: () => ghSource,
    onDiagnostic: entry => { for (const sink of diagSinks) sink(entry); },
  });

  for (const row of context.all(cardCache)) {
    const entry: CacheEntry = {
      data: row.data as unknown as CardData, fetched: row.fetched, used: row.used,
      ...(row.publicOnly ? { public: true } : {}), ...(row.partial ? { partial: true } : {}), ...(row.etag ? { etag: row.etag } : {}),
    };
    if (cacheable(row.refId, entry)) store.entries.set(row.refId, entry);
  }
  for (const row of context.all(cardHeights)) if (row.height > 0) store.heights.set(row.refId, row.height);

  const stopSettings = context.settings([fetchOnline, refreshHours, cacheLimit], () => {
    store.offline = !context.setting(fetchOnline);
    store.staleAfter = context.setting(refreshHours) * 3600e3;
    store.limit = context.setting(cacheLimit);
    store.trim();
  });
  context.defer(() => { stopSettings(); stopGh(); stopDiag(); store.dispose(); });

  return {
    operations: {
      checkLinks({ text, path, named }) {
        const skipArchive = !context.setting(showInArchive);
        if (shouldSkipPath(path, { skipArchive })) return { skipped: true, links: [] };
        const found = findCardLinks(text, { named: named ?? context.setting(namedLinks), path, skipArchive });
        const links = found.flatMap(item => {
          const ref = resolveCard(item.link.url, item.link.title === "card");
          return ref ? [{ line: item.line, from: item.from, to: item.to, url: item.link.url, provider: ref.provider as CardProviderId, refId: ref.id, width: item.link.width, bare: item.link.bare }] : [];
        });
        return { skipped: false, links };
      },
      setCache(tx, { put }) {
        if (cacheable(put.refId, { public: put.publicOnly })) {
          const k = cacheKey(put.refId);
          if (tx.get(cardCache, k)) tx.change(cardCache, k, put); else tx.create(cardCache, put, { key: k });
        }
        return {};
      },
      deleteCache(tx, { ids }) {
        let removed = 0;
        if (ids?.length) {
          for (const refId of ids) { const k = cacheKey(refId); if (tx.get(cardCache, k)) { tx.delete(cardCache, k); removed++; } }
          store.forget(ids);
        } else {
          for (const row of tx.all(cardCache)) { tx.delete(cardCache, row.card); removed++; }
          store.clear();
        }
        return { removed };
      },
      getCard: {
        async run({ url, titled, force }, turn) {
          const ref = resolveCard(url, Boolean(titled));
          if (!ref) return { state: "refused" as const, refId: null, reason: "blocked-url" as const };
          const peeked = !force ? store.peek(ref) : null;
          if (peeked?.state === "ok" && !peeked.stale) return { state: "ok" as const, refId: ref.id, stale: false, card: peeked.data as unknown as Json };
          if (store.offline) return peeked?.state === "ok" ? { state: "ok" as const, refId: ref.id, stale: false, card: peeked.data as unknown as Json } : { state: "offline" as const, refId: ref.id };
          context.use(netService, turn);
          const result = await store.load(ref, { force: Boolean(force) });
          if (result.state === "ok") {
            const entry = store.entries.get(ref.id);
            if (entry && cacheable(ref.id, entry) && store.limit > 0) {
              await turn.call(setCache, {
                put: { refId: ref.id, kind: ref.provider, data: entry.data as unknown as Json, fetched: Math.floor(entry.fetched), used: Math.floor(entry.used), publicOnly: Boolean(entry.public), partial: Boolean(entry.partial), ...(entry.etag ? { etag: entry.etag } : {}) },
              });
            }
            return { state: "ok" as const, refId: ref.id, stale: false, card: result.data as unknown as Json };
          }
          if (result.state === "gone") {
            const existing = context.get(cardCache, cacheKey(ref.id));
            if (existing) await turn.call(deleteCache, { ids: [ref.id] }, { expect: existing.$.revision });
            return { state: "gone" as const, refId: ref.id };
          }
          if (result.state === "refused") return { state: "refused" as const, refId: ref.id, ...(result.reason ? { reason: result.reason } : {}) };
          return { state: result.state === "same" ? "ok" as const : result.state, refId: ref.id };
        },
      },
      statusCard: () => ({ cached: store.entries.size, heights: store.heights.size, online: !store.offline, inFlight: store.loading.size }),
    },
  };
});
