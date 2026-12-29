import type { Net } from "../../contracts/services.ts";
import type { CardData, CardDiagnostic, CardRef, CardResult, CardState, GitHubSource, RefusalReason } from "../../contracts/card.ts";
import { cacheAge, fetchByRef, isValidCardData, ttlFor, type CardClock, type FetchContext } from "./sources.ts";

export const CACHE_VERSION = 3, RETRY_MAX = 5 * 60e3, MAX_PARALLEL = 4, FETCH_JOB_DEADLINE_MS = 20e3, CACHE_FILE_MAX_CHARS = 2e6;

export interface CacheEntry { data: CardData; fetched: number; used: number; public?: true; partial?: true; etag?: string }
export interface FailureEntry { readonly state: "error" | "gone" | "connect" | "refused"; readonly at: number; readonly count: number; readonly reason?: RefusalReason }
export interface CardStoreOptions {
  readonly net: Net; readonly clock?: CardClock; readonly saved?: unknown; readonly persist?: () => void;
  readonly githubSource?: () => GitHubSource | null; readonly onDiagnostic?: (entry: CardDiagnostic) => void;
  readonly fetcher?: (ref: CardRef, ctx: FetchContext) => Promise<CardResult>; readonly language?: () => "zh" | "en";
  readonly limit?: number; readonly staleAfter?: number; readonly offline?: boolean;
}
interface QueueJob { readonly ref: CardRef; readonly task: (signal: AbortSignal) => Promise<CardResult>; readonly resolve: (v: CardResult) => void; readonly reject: (e?: unknown) => void }

const defaultClock: CardClock = { now: () => Date.now(), after: (ms, fn) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); } };
const touch = <K, V>(m: Map<K, V>, k: K, v: V) => { m.delete(k); m.set(k, v); };
const capMap = <K, V>(m: Map<K, V>, max: number) => { while (m.size > max) { const k = m.keys().next().value; if (k === undefined) break; m.delete(k); } };
export const retryAfter = (f: Pick<FailureEntry, "state" | "count">): number => f.state === "gone" ? 3600e3 : f.state === "connect" ? 10 * 60e3 : Math.min(60e3 * 2 ** ((f.count || 1) - 1), RETRY_MAX);
export const cacheable = (id: string, entry?: { readonly public?: boolean } | null): boolean => !id.startsWith("github:") || entry?.public === true;

export class CardStore {
  readonly entries = new Map<string, CacheEntry>();
  readonly heights = new Map<string, number>();
  readonly failures = new Map<string, FailureEntry>();
  readonly loading = new Map<string, Promise<CardResult>>();
  readonly queue: QueueJob[] = [];
  readonly #active = new Set<(err?: Error) => void>();
  readonly #rateLimits = new WeakMap<object, { until: number }>();
  readonly #opts: CardStoreOptions;
  readonly #clock: CardClock;
  limit: number; staleAfter: number; #offline: boolean; disposed = false;

  constructor(opts: CardStoreOptions) {
    this.#opts = opts; this.#clock = opts.clock ?? defaultClock;
    this.limit = opts.limit ?? 300; this.staleAfter = opts.staleAfter ?? 12 * 3600e3; this.#offline = Boolean(opts.offline);
    if (opts.saved) this.hydrate(opts.saved);
  }

  get offline(): boolean { return this.#offline; }
  set offline(v: boolean) { this.#offline = Boolean(v); if (this.#offline) this.cancelRequests(); }
  hydrate(saved: unknown): boolean {
    if (!saved || typeof saved !== "object") return false;
    const raw = saved as Record<string, unknown>;
    let hadPrivate = false;
    if (raw.v === CACHE_VERSION && raw.entries && typeof raw.entries === "object" && !Array.isArray(raw.entries)) {
      const fresh = Object.entries(raw.entries as Record<string, CacheEntry>)
        .filter(([id, e]) => { if (!cacheable(id, e)) { hadPrivate = true; return false; } return !this.entries.has(id) && this.#valid(id, e); })
        .sort((a, b) => (a[1].used || 0) - (b[1].used || 0));
      const existing = [...this.entries.entries()];
      this.entries.clear();
      for (const [id, e] of [...fresh, ...existing]) this.entries.set(id, e);
      if (raw.heights && typeof raw.heights === "object" && !Array.isArray(raw.heights)) {
        for (const [k, h] of Object.entries(raw.heights as Record<string, unknown>)) if (!this.heights.has(k) && typeof h === "number" && Number.isFinite(h) && h > 0) this.heights.set(k, h);
        capMap(this.heights, 500);
      }
    } else if (raw.schema === 1 && Array.isArray(raw.entries)) {
      for (const row of raw.entries) {
        if (!Array.isArray(row) || typeof row[0] !== "string" || !row[1] || typeof row[1] !== "object") continue;
        const item = row[1] as { card?: any; fetched?: unknown }, fetched = Number(item.fetched) || 0;
        if (item.card && this.#valid(row[0], { data: item.card, fetched, used: fetched })) this.entries.set(row[0], { data: item.card, fetched, used: fetched });
      }
    }
    return hadPrivate;
  }
  #valid(id: string, entry: Partial<CacheEntry> | null | undefined): boolean {
    const prov = id.slice(0, Math.max(0, id.indexOf(":")));
    return (prov === "x" || prov === "github" || prov === "web") && Boolean(entry && cacheable(id, entry) && typeof entry.fetched === "number" && Number.isFinite(entry.fetched) && isValidCardData(prov, entry.data));
  }
  recentFailure(id: string, now = this.#clock.now()): FailureEntry | null { const f = this.failures.get(id); return f && cacheAge(f.at, now) < retryAfter(f) ? f : null; }

  peek(ref: CardRef): CardResult | null {
    const entry = this.entries.get(ref.id), now = this.#clock.now();
    if (!entry) {
      const f = this.recentFailure(ref.id, now);
      return !f ? null : f.state === "refused" ? { state: "refused", ...(f.reason ? { reason: f.reason } : {}) } : { state: f.state };
    }
    entry.used = now; touch(this.entries, ref.id, entry);
    return { state: "ok", data: entry.data, stale: !this.#offline && cacheAge(entry.fetched, now) > ttlFor(ref, this.staleAfter) && !this.recentFailure(ref.id, now) };
  }
  load(ref: CardRef, opts: { readonly force?: boolean } = {}): Promise<CardResult> {
    if (this.disposed) return Promise.resolve({ state: "error" });
    if (this.#offline) return Promise.resolve({ state: "offline" });
    if (opts.force) this.failures.delete(ref.id);
    const inflight = this.loading.get(ref.id);
    if (inflight) return inflight;
    const previous = this.entries.get(ref.id) ?? null, current = () => this.loading.get(ref.id) === job;
    const task = async (signal: AbortSignal): Promise<CardResult> => {
      if (this.#offline || signal.aborted || !current()) return { state: "error" };
      const t0 = this.#clock.now(), run = this.#opts.fetcher ?? fetchByRef;
      try {
        const res = await run(ref, { net: this.#opts.net, signal, clock: this.#clock, previous, force: Boolean(opts.force), language: this.#opts.language?.() ?? "zh", githubSource: this.#opts.githubSource?.() ?? null, rateLimits: this.#rateLimits, scopeKey: this });
        if (!signal.aborted && current()) {
          const state: CardState = res.state === "same" ? "ok" : res.state;
          this.#opts.onDiagnostic?.({ provider: ref.provider, state, durationMs: Math.max(0, this.#clock.now() - t0), ...(res.state === "refused" && res.reason ? { reason: res.reason } : {}) });
        }
        return res;
      } catch (err) {
        if (!signal.aborted && current()) this.#opts.onDiagnostic?.({ provider: ref.provider, state: "error", durationMs: Math.max(0, this.#clock.now() - t0) });
        throw err;
      }
    };
    const job: Promise<CardResult> = new Promise<CardResult>((resolve, reject) => { this.queue.push({ ref, task, resolve, reject }); this.#pump(); })
      .catch((): CardResult => ({ state: "error" }))
      .then((res): CardResult => current() ? this.#settle(ref, res) : { state: this.#offline ? "offline" : "error" })
      .finally(() => { if (current()) this.loading.delete(ref.id); });
    this.loading.set(ref.id, job);
    return job;
  }

  #settle(ref: CardRef, res: CardResult): CardResult {
    const now = this.#clock.now(), entry = this.entries.get(ref.id);
    if (res.state === "connect" || res.state === "refused") { this.fail(ref, res.state, res.state === "refused" ? res.reason : undefined); return res; }
    if (res.state === "gone") { if (this.entries.delete(ref.id)) this.#opts.persist?.(); this.fail(ref, "gone"); return res; }
    if (res.state === "same" && entry) { entry.fetched = entry.used = now; touch(this.entries, ref.id, entry); this.failures.delete(ref.id); this.#opts.persist?.(); return { state: "ok", data: entry.data }; }
    if (res.state !== "ok") { this.fail(ref, "error"); return { state: "error" }; }
    if (res.partial && entry && !entry.partial) { this.fail(ref, "error"); return { state: "ok", data: entry.data }; }
    this.failures.delete(ref.id);
    if (!cacheable(ref.id, res)) return { state: "ok", data: res.data };
    touch(this.entries, ref.id, { data: res.data, fetched: now, used: now, ...(res.public ? { public: true } : {}), ...(res.partial ? { partial: true } : {}), ...(res.etag ? { etag: res.etag } : {}) });
    this.trim(); this.#opts.persist?.();
    return { state: "ok", data: res.data };
  }
  fail(ref: CardRef, state: FailureEntry["state"], reason?: RefusalReason): FailureEntry {
    const prev = this.failures.get(ref.id), at = this.#clock.now();
    const failure: FailureEntry = { state, at, count: prev?.state === state && Number.isFinite(cacheAge(prev.at, at)) ? prev.count + 1 : 1, ...(reason ? { reason } : {}) };
    touch(this.failures, ref.id, failure);
    return failure;
  }
  #pump(): void {
    while (!this.disposed && !this.#offline && this.#active.size < MAX_PARALLEL && this.queue.length) {
      const job = this.queue.shift()!, controller = new AbortController();
      let cancelTimer = () => {};
      const release = () => { if (!this.#active.delete(cancel)) return false; cancelTimer(); this.#pump(); return true; };
      const cancel = (err?: Error) => {
        if (!release()) return;
        controller.abort(err);
        if (err) this.#opts.onDiagnostic?.({ provider: job.ref.provider, state: "error", durationMs: FETCH_JOB_DEADLINE_MS, reason: err.message });
        job.reject(err);
      };
      cancelTimer = this.#clock.after(FETCH_JOB_DEADLINE_MS, () => cancel(new Error("timeout")));
      this.#active.add(cancel);
      Promise.resolve().then(() => job.task(controller.signal)).then(v => { if (release()) job.resolve(v); }, e => { if (release()) job.reject(e); });
    }
  }

  cancelRequests(): void { this.loading.clear(); for (const j of this.queue.splice(0)) j.resolve({ state: this.#offline ? "offline" : "error" }); for (const c of [...this.#active]) c(); }
  dispose(): void { this.disposed = true; this.cancelRequests(); }
  trim(): void { capMap(this.entries, Math.max(this.limit, 50)); const now = this.#clock.now(); for (const id of [...this.failures.keys()]) if (!this.recentFailure(id, now)) this.failures.delete(id); capMap(this.failures, 500); }
  forget(ids: readonly string[]): number { let n = 0; for (const id of ids) { if (this.entries.delete(id)) n++; this.failures.delete(id); } if (n) this.#opts.persist?.(); return n; }
  clear(): number { return this.forget([...this.entries.keys(), ...this.failures.keys()]); }
  recordHeight(key: string, height: number): void { if (!(height > 0) || this.heights.get(key) === height) return; touch(this.heights, key, height); capMap(this.heights, 500); this.#opts.persist?.(); }
  serialize(): string {
    const parts: string[] = [], all = [...this.entries.entries()];
    for (let i = all.length - 1, size = 0; i >= 0 && parts.length < this.limit; i--) {
      const [id, entry] = all[i]!;
      if (!cacheable(id, entry)) continue;
      const part = `${JSON.stringify(id)}:${JSON.stringify(entry)}`;
      if (size + part.length > CACHE_FILE_MAX_CHARS) break;
      size += part.length + 1; parts.push(part);
    }
    return `{"v":${CACHE_VERSION},"entries":{${parts.join(",")}},"heights":${JSON.stringify(Object.fromEntries(this.heights))}}`;
  }
}
