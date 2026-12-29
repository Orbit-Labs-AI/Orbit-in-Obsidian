import {
  cacheLimit,
  cardCache,
  cardDiagnostics,
  cardFailures,
  cardModule,
  deleteCache,
  fetchOnline,
  githubSources,
  namedLinks,
  pathExclusions,
  refreshHours,
  setCache,
  showInArchive,
  type CardData,
  type CardDiagnostic,
  type CardProviderId,
  type GitHubSource,
  type PathExclusion,
} from "../../contracts/card.ts";
import { oldDevice } from "../../contracts/transfer.ts";
import { convertLegacyCache } from "./legacy.ts";
import { surroundingsChanged, web as webService, type Web, type WebRequest } from "../../contracts/services.ts";
import { digest, implement, type Json, type Key, type Point, type Revision, type Speaker } from "../../kernel/index.ts";
import { findCardLinks, shouldSkipPath } from "./links.ts";
import { canAutoFetch, resolveCard, type CardClock } from "./sources.ts";
import { cacheable, CardStore, type CacheEntry, type CardBacking, type FailureEntry } from "./store.ts";

const cacheKey = (refId: string): Key<"card"> => `card:${digest(refId)}`;

interface CacheRowRef {
  readonly card: Key<"card">;
  readonly refId: string;
  readonly $: { readonly revision: Revision };
}

export default implement(cardModule, context => {
  let timerSeq = 0;
  let useSeq = 0;
  let clearEpoch = 0;
  let trimChain: Promise<void> = Promise.resolve();
  let activeLanguage: "zh" | "en" = context.say({ zh: "zh", en: "en" }) === "en" ? "en" : "zh";

  const ghSources: GitHubSource[] = [];
  const diagSinks: ((entry: CardDiagnostic) => void)[] = [];
  const exclusions: PathExclusion[] = [];
  const usedOrder = new Map<Key<"card">, number>();
  const internalDeletes = new Set<Key<"card">>();
  const stops: (() => void)[] = [];

  const watch = <T>(pt: Point<Record<never, never>, T>, target: T[]) => {
    stops.push(context.items(pt, items => {
      target.length = 0;
      for (const item of items) {
        if (item.code) target.push(item.code);
        else void item.load().then(c => target.push(c), () => {});
      }
    }));
  };

  const clock: CardClock = {
    now: () => Math.floor(context.now()),
    after(ms, fn) {
      const id = `card:t:${++timerSeq}`;
      context.work.after(ms, id, () => { fn(); });
      return () => { context.work.forget(id); };
    },
  };

  const webChannel = (): Web | null => (context.has(webService) ? context.use(webService) : null);
  const missingMsg = (): string | undefined => (context.has(webService) ? undefined : context.say(webService.missing));
  const onlineNow = (): boolean => Boolean(context.setting(fetchOnline) && webChannel()?.online);
  const webBridge: Web = {
    get online() {
      return webChannel()?.online ?? false;
    },
    get needsPress() {
      return webChannel()?.needsPress ?? false;
    },
    fetch: (req: WebRequest, sig: AbortSignal) => context.use(webService).fetch(req, sig),
  };
  const noteSkipped = (path?: string): boolean => shouldSkipPath(path, {
    skipArchive: !context.setting(showInArchive),
    isIgnored: p => exclusions.some(fn => fn(p)),
  });

  const deleteInternal = async (speaker: Speaker, rows: readonly CacheRowRef[]) => {
    const keys = rows.map(r => r.card);
    for (const k of keys) internalDeletes.add(k);
    try {
      await speaker.call(deleteCache, { ids: rows.map(r => r.refId) }, { expect: rows.map(r => r.$.revision) });
      for (const k of keys) usedOrder.delete(k);
    } catch (err) {
      for (const k of keys) internalDeletes.delete(k);
      throw err;
    }
  };

  const trimPersisted = (speaker: Speaker): Promise<void> => {
    trimChain = trimChain.then(async () => {
      const limit = Math.max(0, context.setting(cacheLimit));
      const persisted = [...context.all(cardCache)].sort(
        (a, b) => (usedOrder.get(a.card) ?? 0) - (usedOrder.get(b.card) ?? 0) || a.used - b.used,
      );
      if (persisted.length > limit) {
        await deleteInternal(speaker, persisted.slice(0, persisted.length - limit));
      }
    }).catch(() => {});
    return trimChain;
  };

  const backingFor = (turn?: Speaker): CardBacking => ({
    get(id): CacheEntry | undefined {
      const row = context.get(cardCache, cacheKey(id));
      if (!row || !cacheable(id, { public: row.publicOnly })) return undefined;
      return {
        data: row.data as unknown as CardData,
        fetched: row.fetched,
        used: row.used,
        ...(row.publicOnly ? { public: true } : {}),
        ...(row.partial ? { partial: true } : {}),
      };
    },
    fail(id): FailureEntry | undefined {
      const row = context.get(cardFailures, cacheKey(id));
      if (!row || row.state === "clear") return undefined;
      return {
        state: row.state,
        at: row.at,
        count: row.count,
        ...(row.reason ? { reason: row.reason } : {}),
      };
    },
    touch: id => {
      usedOrder.set(cacheKey(id), ++useSeq);
    },
    epoch: () => clearEpoch,
    async set(id, entry, url) {
      if (!turn) return;
      if (!entry) {
        const row = context.get(cardCache, cacheKey(id));
        if (row) await deleteInternal(turn, [row]);
        return;
      }
      await turn.call(setCache, {
        put: {
          refId: id,
          url: url ?? entry.data.url,
          kind: entry.data.kind,
          data: entry.data as unknown as Json,
          fetched: entry.fetched,
          used: entry.used,
          publicOnly: Boolean(entry.public),
          partial: Boolean(entry.partial),
        },
      });
      usedOrder.set(cacheKey(id), ++useSeq);
      await trimPersisted(turn);
    },
    async setFail(id, f) {
      if (!turn) return;
      if (f) {
        await turn.call(setCache, {
          fail: {
            refId: id,
            state: f.state,
            at: f.at,
            count: f.count,
            ...(f.reason ? { reason: f.reason } : {}),
          },
        });
        return;
      }
      const existing = context.get(cardFailures, cacheKey(id));
      if (existing && existing.state !== "clear") {
        await turn.call(setCache, { fail: { refId: id, state: "clear", at: 0, count: 1 } });
      }
    },
  });

  watch(githubSources, ghSources);
  watch(cardDiagnostics, diagSinks);
  watch(pathExclusions, exclusions);
  context.hear(surroundingsChanged, next => {
    activeLanguage = next.language;
  });

  const store = new CardStore({
    web: webBridge,
    clock,
    backing: backingFor(),
    language: () => activeLanguage,
    limit: context.setting(cacheLimit),
    staleAfter: context.setting(refreshHours) * 3_600_000,
    offline: !onlineNow(),
    githubSource: () => ghSources[0] ?? null,
    onDiagnostic: entry => {
      for (const sink of diagSinks) sink(entry);
    },
  });

  let knownKeys = new Set<Key<"card">>();
  for (const row of [...context.all(cardCache)].sort((a, b) => a.used - b.used)) {
    usedOrder.set(row.card, ++useSeq);
    knownKeys.add(row.card);
  }

  const scheduleTrim = () => {
    if ([...context.all(cardCache)].length > Math.max(0, context.setting(cacheLimit))) {
      context.work.once("card:trim", "now", async caller => {
        await trimPersisted(caller);
      });
    }
  };

  stops.push(context.live(cardCache, {}, rows => {
    const next = new Set(rows.map(r => r.card));
    const external = [...knownKeys].filter(k => !next.has(k) && !internalDeletes.delete(k));
    for (const k of external) usedOrder.delete(k);
    knownKeys = next;
    if (external.length) clearEpoch++;
  }));

  const syncSettings = () => {
    store.offline = !onlineNow();
    store.staleAfter = context.setting(refreshHours) * 3_600_000;
    store.limit = context.setting(cacheLimit);
    scheduleTrim();
  };

  stops.push(context.settings([fetchOnline, refreshHours, cacheLimit], syncSettings));
  scheduleTrim();
  context.defer(() => {
    for (const stop of stops) stop();
    store.dispose();
  });

  const okOut = (refId: string, card: CardData, stale?: boolean) => ({
    state: "ok" as const,
    refId,
    stale: Boolean(stale),
    card: card as unknown as Json,
  });

  const runLoad = async (
    url: string,
    titled: boolean,
    force: boolean,
    path: string | undefined,
    turn: Speaker,
    explicit: boolean,
  ) => {
    if (noteSkipped(path)) return { state: "refused" as const, refId: null, reason: "excluded-note" as const };
    const ref = resolveCard(url, titled);
    if (!ref) return { state: "refused" as const, refId: null, reason: "blocked-url" as const };
    const peeked = store.peek(ref);
    const fail = store.recentFailure(ref.id);
    if (!force && peeked?.state === "ok" && (!peeked.stale || fail)) {
      return okOut(ref.id, peeked.data, peeked.stale);
    }
    if (!force && peeked && peeked.state !== "ok") {
      return {
        state: peeked.state,
        refId: ref.id,
        ...(peeked.state === "refused" && peeked.reason ? { reason: peeked.reason } : {}),
      };
    }
    const channel = webChannel();
    if (!channel || !context.setting(fetchOnline) || !channel.online || (!explicit && !canAutoFetch(channel))) {
      if (peeked?.state === "ok" && !force) return okOut(ref.id, peeked.data, peeked.stale);
      const message = missingMsg();
      return { state: "offline" as const, refId: ref.id, ...(message ? { message } : {}) };
    }
    context.use(webService, turn);
    store.offline = false;
    const res = await store.load(ref, { force, backing: backingFor(context.own) });
    if (res.state === "ok") return okOut(ref.id, res.data, res.stale);
    return {
      state: res.state,
      refId: ref.id,
      ...(res.state === "refused" && res.reason ? { reason: res.reason } : {}),
    };
  };

  return {
    operations: {
      listCards({ text, path, named }) {
        if (noteSkipped(path)) return { skipped: true, links: [] };
        const links = findCardLinks(text, { named: named ?? context.setting(namedLinks) }).flatMap(item => {
          const ref = resolveCard(item.link.url, item.link.title === "card");
          if (!ref) return [];
          return [{
            line: item.line,
            from: item.from,
            to: item.to,
            url: item.link.url,
            provider: ref.provider as CardProviderId,
            refId: ref.id,
            width: item.link.width,
            bare: item.link.bare,
          }];
        });
        return { skipped: false, links };
      },
      takeOver: {
        async run() {
          const file = await context.use(oldDevice).file("orbit-tweet-card", "cache.json");
          if (file === null) return { taken: 0, left: [] };
          let raw: unknown;
          try {
            raw = JSON.parse(file);
          } catch {
            return { taken: 0, left: [{ what: "orbit-tweet-card/cache.json", why: { zh: "无法读取旧版缓存。", en: "Cannot read the previous cache." } }] };
          }
          const { entries, heights } = convertLegacyCache(raw);
          let taken = 0;
          const limit = context.setting(cacheLimit);
          for (const entry of entries.slice(Math.max(0, entries.length - limit))) {
            const old = context.get(cardCache, cacheKey(entry.refId));
            if (old && old.fetched >= entry.fetched) continue;
            const sizes: Record<string, number> = {};
            for (const [key, value] of heights) {
              if (key.startsWith(entry.refId + ":")) sizes[key.slice(entry.refId.length + 1)] = value;
            }
            await context.own.call(setCache, { put: { ...entry, data: entry.data as unknown as Json, heights: sizes } });
            taken++;
          }
          await trimPersisted(context.own);
          return { taken, left: [] };
        },
      },
      setCache(tx, { put, fail }) {
        if (put && cacheable(put.refId, { public: put.publicOnly })) {
          const k = cacheKey(put.refId);
          if (tx.get(cardCache, k)) tx.change(cardCache, k, put);
          else tx.create(cardCache, put, { key: k });
        }
        if (fail) {
          const fk = cacheKey(fail.refId);
          if (tx.get(cardFailures, fk)) tx.change(cardFailures, fk, fail);
          else tx.create(cardFailures, fail, { key: fk });
        }
        return {};
      },
      deleteCache(tx, { ids }) {
        let removed = 0;
        const targets = ids?.length ? ids.map(cacheKey) : [...tx.all(cardCache)].map(r => r.card);
        for (const k of targets) {
          if (tx.get(cardCache, k)) {
            tx.delete(cardCache, k);
            removed++;
          }
        }
        if (!ids?.length && removed === 0) clearEpoch++;
        return { removed };
      },
      getCard: {
        run: ({ url, titled, force, path }, turn) => runLoad(url, Boolean(titled), Boolean(force), path, turn, false),
      },
      fetchCard: {
        run: ({ url, titled, force, path }, turn) => runLoad(url, Boolean(titled), force ?? true, path, turn, true),
      },
      statusCard() {
        const message = missingMsg();
        return {
          cached: [...context.all(cardCache)].length,
          heights: store.heights.size,
          online: onlineNow(),
          inFlight: store.loading.size,
          ...(message ? { message } : {}),
        };
      },
    },
  };
});
