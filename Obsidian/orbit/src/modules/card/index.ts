import {
  cacheLimit,
  cardCache,
  cardDiagnostics,
  cardFailures,
  cardModule,
  checkCards,
  deleteCache,
  fetchOnline,
  namedLinks,
  refreshHours,
  setCache,
  type CardData,
  type CardRef,
  type CardResult,
  type CardProviderId,
} from "../../contracts/card.ts";
import { oldDevice } from "../../contracts/transfer.ts";
import { convertLegacyCache } from "./legacy.ts";
import { clipboard, surroundingsChanged, web as webService, type Web, type WebRequest } from "../../contracts/services.ts";
import { digest, implement, Refusal, updateSettings, type Key, type Revision, type Speaker } from "../../kernel/index.ts";
import { cardPolicy, contributions, refresh } from "./refresh.ts";
import { putCards } from "./place.ts";
import { cardEditing } from "./change.ts";
import { makeDesk } from "./desk.ts";
import { Pictures } from "./pictures.ts";
import { picturesOf } from "./draw/media.ts";
import { findCardLinks } from "./links.ts";
import { makeCheckCards } from "./check.ts";
import { keptLines } from "./kept.ts";
import { drawLookDialog } from "./sample.ts";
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

  const pictures = new Pictures();
  const policy = cardPolicy(context, () => view.changed());
  const diagnostics = contributions(context, cardDiagnostics, () => {});
  const usedOrder = new Map<Key<"card">, number>();
  const internalDeletes = new Set<Key<"card">>();
  const stops: (() => void)[] = [];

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
    const trim = async () => {
      const limit = Math.max(0, context.setting(cacheLimit));
      const persisted = [...context.all(cardCache)].sort(
        (a, b) => (usedOrder.get(a.card) ?? 0) - (usedOrder.get(b.card) ?? 0) || a.used - b.used,
      );
      if (persisted.length > limit) {
        await deleteInternal(speaker, persisted.slice(0, persisted.length - limit));
      }
    };
    trimChain = trimChain.then(trim, trim);
    return trimChain;
  };

  const backing: CardBacking = {
    get(id): CacheEntry | undefined {
      const row = context.get(cardCache, cacheKey(id));
      if (!row || !cacheable(id, { public: row.publicOnly })) return undefined;
      return {
        data: row.data as CardData,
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
      if (!entry) {
        const row = context.get(cardCache, cacheKey(id));
        if (row) await deleteInternal(context.own, [row]);
        return;
      }
      await context.own.call(setCache, {
        put: {
          refId: id,
          url: url ?? entry.data.url,
          kind: entry.data.kind,
          data: entry.data,
          fetched: entry.fetched,
          used: entry.used,
          publicOnly: Boolean(entry.public),
          partial: Boolean(entry.partial),
        },
      });
      usedOrder.set(cacheKey(id), ++useSeq);
      await trimPersisted(context.own);
    },
    async setFail(id, f) {
      if (f) {
        await context.own.call(setCache, {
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
        await context.own.call(setCache, { fail: { refId: id, state: "clear", at: 0, count: 1 } });
      }
    },
  };

  context.hear(surroundingsChanged, next => {
    activeLanguage = next.language;
  });

  const store = new CardStore({
    web: webBridge,
    clock,
    backing,
    language: () => activeLanguage,
    limit: context.setting(cacheLimit),
    staleAfter: context.setting(refreshHours) * 3_600_000,
    offline: !onlineNow(),
    githubSource: policy.source,
    onDiagnostic: entry => {
      for (const sink of diagnostics.items) sink(entry);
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
    pictures.dispose();
    store.dispose();
  });

  const okOut = (refId: string, card: CardData, stale?: boolean) => ({
    state: "ok" as const,
    refId,
    stale: Boolean(stale),
    card,
  });

  const load = async (
    ref: CardRef, force: boolean, allowed: () => boolean, from?: Speaker,
  ): Promise<CardResult> => {
    if (!allowed()) return { state: "refused", reason: "excluded-note" };
    const kept = store.peek(ref);
    if (!force && kept && (kept.state !== "ok" || !kept.stale || store.recentFailure(ref.id))) return kept;
    const channel = from && context.has(webService) ? context.use(webService, from) : webChannel();
    if (!channel?.online) return kept?.state === "ok" ? kept : { state: "offline" };
    if (!from && (!context.setting(fetchOnline) || !canAutoFetch(channel))) {
      return kept?.state === "ok" && !force ? kept : { state: "press" };
    }
    store.offline = false;
    const renew = async () => {
      view.begin(ref);
      try {
        const result = await store.load(ref, { force, allowed, ...(from ? { manual: channel } : {}) });
        view.finish(ref, result);
        return result;
      } catch (error) {
        view.finish(ref, { state: "error" });
        throw error;
      }
    };
    if (!force && kept?.state === "ok") {
      context.work.once("renew:" + digest(ref.id), "now", async () => {
        if (allowed() && onlineNow() && !webBridge.needsPress) await renew();
      });
      return kept;
    }
    return renew();
  };

  const view = makeDesk({
    context, store, pictures, web: webBridge, skipped: policy.skipped, load,
    readHeight(id, width) {
      const sizes = context.get(cardCache, cacheKey(id))?.heights as Record<string, number> | undefined;
      return sizes?.[width] ?? sizes?.default;
    },
  });

  const runLoad = async (
    input: { url: string; titled?: boolean; path?: string; picture?: number },
    turn: Speaker, force: boolean, manual = false,
  ) => {
    await policy.wait();
    const ref = resolveCard(input.url, Boolean(input.titled));
    const doc = turn.by.agent || input.path?.startsWith("file:")
      ? await policy.read(input.path, turn, "not-in-note") : null;
    if (doc && (!ref || !doc.links.some(({ link }) => link.url === input.url))) throw doc.refused();
    const path = doc?.path ?? input.path;
    if (policy.skipped(path)) return { state: "refused" as const, refId: null, reason: "excluded-note" as const };
    if (!ref) return { state: "refused" as const, refId: null, reason: "blocked-url" as const };
    const allowed = () => doc ? doc.current() : !policy.skipped(path);
    if (input.picture !== undefined) {
      const previous = store.peek(ref);
      const data = view.present(ref) ?? (previous?.state === "ok" ? previous.data : undefined);
      const url = data ? picturesOf(data)[input.picture] : undefined;
      if (!url || !manual) throw new Refusal("no-picture", { en: "This link card has no such picture.", zh: "这张链接卡片里没有这张图片。" });
      if (!webBridge.online) return { state: "offline" as const, refId: ref.id };
      const shown = await pictures.load(url, context.use(webService, turn), true);
      return { state: shown ? "ok" as const : "error" as const, refId: ref.id };
    }
    const res = await load(ref, force, allowed, manual ? turn : undefined);
    if (res.state === "ok") return okOut(ref.id, res.data, res.stale);
    const message = res.state === "offline" && missingMsg();
    return { state: res.state, refId: ref.id, ...(message ? { message } : {}),
      ...(res.state === "refused" && res.reason ? { reason: res.reason } : {}) };
  };

  const checkHandler = makeCheckCards({
    setting: context.setting,
    workspace: () => context.workspace,
    canEditTeam: turn => turn.by.person === context.me && context.role() === "maintainer",
    webChannel,
    exclusions: policy.exclusions,
    failureOf: refId => {
      const row = context.get(cardFailures, cacheKey(refId));
      if (!row || row.state === "clear") return undefined;
      return { state: row.state, at: row.at, count: row.count, ...(row.reason ? { reason: row.reason } : {}) };
    },
    cachedOf: refId => Boolean(context.get(cardCache, cacheKey(refId))),
    readNote: policy.readForCheck,
  });

  const editing = cardEditing(context);
  const openMenu = putCards(context, view.desk, policy.skipped);
  return {
    desk: view.desk,
    gives: { "card.notes": editing.give, "card.kept": keptLines, "card.look": drawLookDialog },
    operations: {
      checkCards: { run: checkHandler },
      openMenu,
      updateCard: { run: editing.run },
      async listCards({ text, path, named }) {
        await policy.wait();
        if (policy.skipped(path)) return { skipped: true, links: [] };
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
            width: item.link.width === null ? null : Math.max(10, item.link.width),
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
            await context.own.call(setCache, { put: { ...entry, heights: sizes } });
            taken++;
          }
          await trimPersisted(context.own);
          return { taken, left: [] };
        },
      },
      setCache(tx, { put, fail, heights }) {
        const changed = new Map<Key<"card">, Record<string, number>>();
        for (const { refId, width, height } of heights ?? []) {
          const key = cacheKey(refId);
          const row = tx.get(cardCache, key);
          if (!row) continue;
          const sizes = changed.get(key) ?? { ...row.heights as Record<string, number> };
          sizes[width] = height;
          changed.set(key, sizes);
        }
        for (const [key, sizes] of changed) {
          tx.change(cardCache, key, { heights: Object.fromEntries(Object.entries(sizes).slice(-50)) });
        }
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
        const targets = ids ? ids.map(cacheKey) : [...tx.all(cardCache)].map(r => r.card);
        for (const k of targets) {
          if (tx.get(cardCache, k)) {
            tx.delete(cardCache, k);
            removed++;
          }
        }
        if (!ids && removed === 0) clearEpoch++;
        return { removed };
      },
      getCard: { run: (input, turn) => runLoad(input, turn, Boolean(input.force)) },
      fetchCard: { run: (input, turn) => runLoad(input, turn, input.force ?? true) },
      loadCard: {
        run: (input, turn) => runLoad(input, turn, true, true),
      },
      refreshCards: {
        async run({ path }, turn) {
          await policy.wait();
          const note = await policy.read(path, turn, "no-note");
          return refresh(note.links, async ref => {
            const result = await load(ref, true, note.current);
            if (result.state === "press") view.finish(ref, result);
            if (result.state === "ok" && (!webBridge.online || store.recentFailure(ref.id))) return { state: "offline" };
            return result;
          });
        },
      },
      setOnline: {
        async run({ online }, turn) {
          const next = online ?? !context.setting(fetchOnline);
          await turn.call(updateSettings, { for: "device", set: { [fetchOnline.id]: next } });
          return { online: next };
        },
      },
      async copyLink({ url }) {
        await context.use(clipboard).write({ text: url });
      },
      statusCard() {
        const message = missingMsg();
        return {
          cached: [...context.all(cardCache)].length,
          heights: [...context.all(cardCache)].reduce((sum, row) => sum + Object.keys(row.heights ?? {}).length, 0),
          online: onlineNow(),
          inFlight: store.loading.size,
          ...(message ? { message } : {}),
        };
      },
    },
  };
});
