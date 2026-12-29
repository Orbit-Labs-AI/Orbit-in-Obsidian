import type { Web } from "../../contracts/services.ts";
import type { CardData, CardDiagnostic, CardRef, CardResult, CardState, GitHubSource, RefusalReason } from "../../contracts/card.ts";
import { cacheAge, fetchByRef, ghLocalLookup, ttlFor, type CardClock, type FetchContext } from "./sources.ts";

export const RETRY_MAX = 5 * 60_000;
export const MAX_PARALLEL = 4;
export const FETCH_JOB_DEADLINE_MS = 20_000;

export interface CacheEntry {
  data: CardData;
  fetched: number;
  used: number;
  public?: true;
  partial?: true;
}

export interface FailureEntry {
  readonly state: "error" | "gone" | "connect" | "refused";
  readonly at: number;
  readonly count: number;
  readonly reason?: RefusalReason;
}

export interface CardBacking {
  get(id: string): CacheEntry | undefined;
  fail(id: string): FailureEntry | undefined;
  set(id: string, entry: CacheEntry | null, url?: string): Promise<void> | void;
  setFail(id: string, failure: FailureEntry | null): Promise<void> | void;
  touch?(id: string, now: number): void;
  epoch?(): number;
}

export interface CardStoreOptions {
  readonly web: Web;
  readonly clock: CardClock;
  readonly backing?: CardBacking;
  readonly githubSource?: () => GitHubSource | null;
  readonly onDiagnostic?: (entry: CardDiagnostic) => void;
  readonly fetcher?: (ref: CardRef, ctx: FetchContext) => Promise<CardResult>;
  readonly language?: () => "zh" | "en";
  readonly limit?: number;
  readonly staleAfter?: number;
  readonly offline?: boolean;
}

interface QueueJob {
  readonly ref: CardRef;
  readonly task: (signal: AbortSignal) => Promise<CardResult>;
  readonly resolve: (v: CardResult) => void;
  readonly reject: (e?: unknown) => void;
}

const touch = <K, V>(m: Map<K, V>, k: K, v: V) => {
  m.delete(k);
  m.set(k, v);
};

const capMap = <K, V>(m: Map<K, V>, max: number) => {
  const cap = Math.max(0, max);
  while (m.size > cap) {
    const k = m.keys().next().value;
    if (k === undefined) break;
    m.delete(k);
  }
};

export const retryAfter = (f: Pick<FailureEntry, "state" | "count">): number => {
  if (f.state === "gone") return 3_600_000;
  if (f.state === "connect") return 10 * 60_000;
  return Math.min(60_000 * 2 ** ((f.count || 1) - 1), RETRY_MAX);
};

export const cacheable = (id: string, entry?: { readonly public?: boolean } | null): boolean =>
  !id.startsWith("github:") || entry?.public === true;

export class CardStore {
  readonly entries = new Map<string, CacheEntry>();
  readonly heights = new Map<string, number>();
  readonly failures = new Map<string, FailureEntry>();
  readonly loading = new Map<string, Promise<CardResult>>();
  readonly queue: QueueJob[] = [];
  readonly #textOnly = new Set<string>();
  readonly #active = new Set<(err?: Error) => void>();
  readonly #rateLimits = new WeakMap<object, { until: number }>();
  readonly #opts: CardStoreOptions;
  readonly #clock: CardClock;
  readonly #backing: CardBacking;
  limit: number;
  staleAfter: number;
  #offline: boolean;
  disposed = false;

  constructor(opts: CardStoreOptions) {
    this.#opts = opts;
    this.#clock = opts.clock;
    this.limit = opts.limit ?? 300;
    this.staleAfter = opts.staleAfter ?? 12 * 3_600_000;
    this.#offline = Boolean(opts.offline);
    this.#backing = opts.backing ?? {
      get: id => this.entries.get(id),
      fail: id => this.failures.get(id),
      set: (id, entry) => {
        if (!entry) {
          this.entries.delete(id);
          return;
        }
        touch(this.entries, id, entry);
        this.trim();
      },
      setFail: (id, f) => {
        if (f) touch(this.failures, id, f);
        else this.failures.delete(id);
      },
      touch: (id, now) => {
        const e = this.entries.get(id);
        if (e) {
          e.used = now;
          touch(this.entries, id, e);
        }
      },
    };
  }

  get offline(): boolean {
    return this.#offline;
  }

  set offline(v: boolean) {
    this.#offline = Boolean(v);
    if (this.#offline) this.cancelRequests();
  }

  recentFailure(id: string, now = this.#clock.now()): FailureEntry | null {
    const f = this.#backing.fail(id);
    return f && cacheAge(f.at, now) < retryAfter(f) ? f : null;
  }

  peek(ref: CardRef): CardResult | null {
    const now = this.#clock.now();
    if (ref.provider === "github") {
      const local = ghLocalLookup(ref, this.#opts.githubSource?.(), now);
      if (local) return local;
    }
    const entry = this.limit > 0 ? this.#backing.get(ref.id) : undefined;
    if (!entry) {
      const f = this.recentFailure(ref.id, now);
      if (!f) return null;
      return f.state === "refused"
        ? { state: "refused", ...(f.reason ? { reason: f.reason } : {}) }
        : { state: f.state };
    }
    this.#backing.touch?.(ref.id, now);
    return {
      state: "ok",
      data: entry.data,
      stale: cacheAge(entry.fetched, now) > ttlFor(ref, this.staleAfter),
    };
  }

  load(ref: CardRef, opts: { readonly force?: boolean; readonly press?: FetchContext["press"]; readonly allowed?: () => boolean } = {}): Promise<CardResult> {
    if (this.disposed) return Promise.resolve({ state: "error" });
    const kept = () => {
      const previous = this.peek(ref);
      return previous?.state === "ok" ? previous : { state: "offline" as const };
    };
    if (this.#offline) return Promise.resolve(kept());
    const inflight = this.loading.get(ref.id);
    if (inflight) return inflight;

    const w = this.#backing;
    const startEpoch = w.epoch?.() ?? 0;
    const current = () => this.loading.get(ref.id) === job;

    const task = async (signal: AbortSignal): Promise<CardResult> => {
      if (this.#offline || signal.aborted || !current()) return { state: "offline" };
      if (opts.allowed && !opts.allowed()) return { state: "refused", reason: "excluded-note" };
      const t0 = this.#clock.now();
      try {
        const res = await (this.#opts.fetcher ?? fetchByRef)(ref, {
          web: this.#opts.web,
          signal,
          clock: this.#clock,
          force: Boolean(opts.force),
          press: opts.press,
          textOnly: Boolean(opts.press && this.#textOnly.delete(ref.id)),
          language: this.#opts.language?.() ?? "zh",
          githubSource: this.#opts.githubSource?.() ?? null,
          rateLimits: this.#rateLimits,
          scopeKey: this,
        });
        if (!signal.aborted && current()) {
          this.#opts.onDiagnostic?.({
            provider: ref.provider,
            state: res.state as CardState,
            durationMs: Math.max(0, this.#clock.now() - t0),
            ...(res.state === "refused" && res.reason ? { reason: res.reason } : {}),
          });
        }
        return res;
      } catch (err) {
        if (!signal.aborted && current()) {
          this.#opts.onDiagnostic?.({
            provider: ref.provider,
            state: "error",
            durationMs: Math.max(0, this.#clock.now() - t0),
          });
        }
        throw err;
      }
    };

    const job: Promise<CardResult> = new Promise<CardResult>((resolve, reject) => {
      this.queue.push({ ref, task, resolve, reject });
      this.#pump();
    })
      .catch((): CardResult => ({ state: "error" }))
      .then((res): Promise<CardResult> | CardResult => {
        if (!current()) return this.#offline ? kept() : { state: "error" };
        return this.#settle(ref, res, w, startEpoch);
      })
      .finally(() => {
        if (current()) this.loading.delete(ref.id);
      });

    this.loading.set(ref.id, job);
    return job;
  }

  async #settle(ref: CardRef, res: CardResult, w: CardBacking, startEpoch: number): Promise<CardResult> {
    const now = this.#clock.now();
    const entry = this.limit > 0 ? w.get(ref.id) : undefined;
    if (res.state === "refused" && res.reason === "excluded-note") return res;
    if (res.state === "press") {
      if (ref.provider === "x") this.#textOnly.add(ref.id);
      return res;
    }
    if (res.state === "offline") return entry ? this.peek(ref)! : res;
    if (res.state === "connect" || res.state === "refused") {
      await this.fail(ref, res.state, res.state === "refused" ? res.reason : undefined, w);
      const previous = this.peek(ref);
      return previous?.state === "ok" ? previous : res;
    }
    if (res.state === "gone") {
      await this.fail(ref, "gone", undefined, w);
      await w.set(ref.id, null);
      return res;
    }
    if (res.state !== "ok" || (res.partial && entry && !entry.partial)) {
      await this.fail(ref, "error", undefined, w);
      if (!entry) return { state: "error" };
      return {
        state: "ok",
        data: entry.data,
        stale: cacheAge(entry.fetched, now) > ttlFor(ref, this.staleAfter),
      };
    }
    await w.setFail(ref.id, null);
    if (!cacheable(ref.id, res) || this.limit <= 0) {
      return { state: "ok", data: res.data, stale: false };
    }
    if ((w.epoch?.() ?? startEpoch) === startEpoch) {
      await w.set(
        ref.id,
        {
          data: res.data,
          fetched: now,
          used: now,
          ...(res.public ? { public: true } : {}),
          ...(res.partial ? { partial: true } : {}),
        },
        ref.url,
      );
    }
    return { state: "ok", data: res.data, stale: false };
  }

  async fail(
    ref: CardRef,
    state: FailureEntry["state"],
    reason?: RefusalReason,
    w: CardBacking = this.#backing,
  ): Promise<FailureEntry> {
    const prev = w.fail(ref.id);
    const at = this.#clock.now();
    const count = prev?.state === state && Number.isFinite(cacheAge(prev.at, at)) ? prev.count + 1 : 1;
    const failure: FailureEntry = {
      state,
      at,
      count,
      ...(reason ? { reason } : {}),
    };
    await w.setFail(ref.id, failure);
    return failure;
  }

  #pump(): void {
    while (!this.disposed && !this.#offline && this.#active.size < MAX_PARALLEL && this.queue.length) {
      const job = this.queue.shift()!;
      const controller = new AbortController();
      let cancelTimer = () => {};
      const release = () => {
        if (!this.#active.delete(cancel)) return false;
        cancelTimer();
        this.#pump();
        return true;
      };
      const cancel = (err?: Error) => {
        if (!release()) return;
        controller.abort(err);
        if (err) {
          this.#opts.onDiagnostic?.({
            provider: job.ref.provider,
            state: "error",
            durationMs: FETCH_JOB_DEADLINE_MS,
            reason: err.message,
          });
        }
        job.reject(err);
      };
      cancelTimer = this.#clock.after(FETCH_JOB_DEADLINE_MS, () => cancel(new Error("timeout")));
      this.#active.add(cancel);
      Promise.resolve()
        .then(() => job.task(controller.signal))
        .then(
          v => { if (release()) job.resolve(v); },
          e => { if (release()) job.reject(e); },
        );
    }
  }

  cancelRequests(): void {
    this.loading.clear();
    for (const j of this.queue.splice(0)) {
      j.resolve({ state: this.#offline ? "offline" : "error" });
    }
    for (const c of [...this.#active]) c();
  }

  dispose(): void {
    this.disposed = true;
    this.#textOnly.clear();
    this.cancelRequests();
  }

  trim(): void {
    capMap(this.entries, this.limit);
    for (const id of [...this.failures.keys()]) {
      if (!this.recentFailure(id)) this.failures.delete(id);
    }
    capMap(this.failures, 500);
  }

  forget(ids: readonly string[]): number {
    return ids.reduce((n, id) => n + (this.entries.delete(id) ? 1 : 0), 0);
  }

  clear(): number {
    return this.forget([...this.entries.keys()]);
  }

  recordHeight(key: string, height: number): void {
    if (height > 0 && this.heights.get(key) !== height) {
      touch(this.heights, key, height);
      capMap(this.heights, 500);
    }
  }
}
