import type { Clock } from "../../kernel/index.ts";
import { normalizeVaultPath } from "../services/files.ts";
import { hash } from "../../shared/markdown/units.ts";
import type { PageChange } from "../../contracts/services.ts";
import type { Origin } from "./contract.ts";

interface PendingChange {
  readonly before: string | null;
  after: string;
  origin: Origin;
  saved: boolean;
  waitStop: AbortController | null;
}

function sameOrigin(a: Origin, b: Origin): boolean {
  if (a.is !== b.is) return false;
  if (a.is !== "orbit" || b.is !== "orbit") return true;
  return a.module === b.module && a.by.person === b.by.person && a.by.agent === b.by.agent;
}

function mergeBurstOrigin(current: Origin, incoming: Origin): Origin {
  if (current.is === "typed" && incoming.is === "typed") {
    if (current.pasted || incoming.pasted) return { is: "typed", pasted: true };
    return current.history ? incoming : current;
  }
  if (current.is === "typed" || incoming.is === "typed") {
    return incoming.is === "carrier" || current.is === "carrier" ? { is: "carrier" } : { is: "other" };
  }
  if (current.is === "carrier" || incoming.is === "carrier") return { is: "carrier" };
  if (current.is === "orbit" && incoming.is === "orbit" && sameOrigin(current, incoming)) return current;
  return { is: "other" };
}

function mark(text: string): string {
  return text.length + hash(text, 10);
}

export class PageRestEmitter {
  readonly #clock: Clock;
  readonly #emit: (change: PageChange) => void;
  readonly #signal: AbortSignal;
  readonly #restMs: number;
  readonly #known = new Map<string, string>();
  readonly #pending = new Map<string, PendingChange>();
  readonly #settled = new Map<string, string>();
  readonly #isOpen: (path: string) => boolean;

  constructor(options: {
    readonly isOpen?: (path: string) => boolean;
    readonly clock: Clock;
    readonly emit: (change: PageChange) => void;
    readonly signal: AbortSignal;
    readonly restMs?: number;
  }) {
    this.#clock = options.clock;
    this.#emit = options.emit;
    this.#signal = options.signal;
    this.#restMs = options.restMs ?? 300;
    this.#isOpen = options.isOpen ?? (() => true);
    options.signal.addEventListener("abort", () => this.clear(), { once: true });
  }

  latest(path: string): string | undefined {
    const clean = normalizeVaultPath(path);
    return this.#pending.get(clean)?.after ?? this.#known.get(clean);
  }

  seedKnown(path: string, text: string): void {
    const clean = normalizeVaultPath(path);
    if (!clean) return;
    if (!this.#known.has(clean)) this.#known.set(clean, text);
  }

  missed(path: string, text: string): boolean {
    const settled = this.#settled.get(path);
    return settled !== undefined && settled !== mark(text);
  }

  release(path: string): void {
    const text = this.#known.get(path);
    if (text !== undefined && !this.#pending.has(path)) this.#settle(path, text);
  }

  #settle(path: string, text: string): void {
    if (this.#isOpen(path)) {
      this.#known.set(path, text);
      this.#settled.delete(path);
    } else {
      this.#known.delete(path);
      this.#settled.set(path, mark(text));
    }
  }

  forget(path: string): void {
    const clean = normalizeVaultPath(path);
    const pending = this.#pending.get(clean);
    if (pending) {
      pending.waitStop?.abort();
      this.#pending.delete(clean);
    }
    this.#known.delete(clean);
    this.#settled.delete(clean);
  }

  rename(from: string, to: string): void {
    const cleanFrom = normalizeVaultPath(from);
    const cleanTo = normalizeVaultPath(to);
    if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return;
    const known = this.#known.get(cleanFrom);
    if (known !== undefined) {
      this.#known.delete(cleanFrom);
      this.#known.set(cleanTo, known);
    }
    const settled = this.#settled.get(cleanFrom);
    if (settled !== undefined) {
      this.#settled.delete(cleanFrom);
      this.#settled.set(cleanTo, settled);
    }
    const pending = this.#pending.get(cleanFrom);
    if (pending) {
      pending.waitStop?.abort();
      this.#pending.delete(cleanFrom);
      this.#pending.set(cleanTo, { ...pending, waitStop: null });
      this.#arm(cleanTo);
    }
  }

  markSaved(path: string, text: string): void {
    const clean = normalizeVaultPath(path);
    if (!clean) return;
    const pending = this.#pending.get(clean);
    if (pending && pending.after === text) pending.saved = true;
  }

  schedule(path: string, after: string, origin: Origin, saved: boolean, beforeHint?: string | null): void {
    if (this.#signal.aborted) return;
    const clean = normalizeVaultPath(path);
    if (!clean) return;

    const existing = this.#pending.get(clean);
    if (existing?.after === after) {
      existing.saved ||= saved;
      return;
    }
    if (existing) {
      const splitOrigins = ((existing.origin.is === "orbit" || origin.is === "orbit") && !sameOrigin(existing.origin, origin))
        || (existing.origin.is === "typed" && origin.is === "carrier")
        || (existing.origin.is === "carrier" && origin.is === "typed");
      if (splitOrigins) {
        this.flush(clean);
      } else {
        existing.after = after;
        existing.saved = saved;
        existing.origin = mergeBurstOrigin(existing.origin, origin);
        if (existing.before !== null && existing.after === existing.before) {
          existing.waitStop?.abort();
          this.#pending.delete(clean);
          return;
        }
        this.#arm(clean);
        return;
      }
    }

    const before = beforeHint !== undefined ? beforeHint : (this.#known.get(clean) ?? null);
    if (before === after || (before === null && this.#settled.get(clean) === mark(after))) return;
    this.#pending.set(clean, { before, after, origin, saved, waitStop: null });
    this.#arm(clean);
  }

  tell(path: string, before: string | null, after: string, origin: Origin, saved: boolean): void {
    const clean = normalizeVaultPath(path);
    const existing = this.#pending.get(clean);
    if (existing && !sameOrigin(existing.origin, origin)) this.flush(clean);
    this.schedule(clean, after, origin, saved, before);
    this.flush(clean);
  }

  flush(path?: string): void {
    if (path !== undefined) {
      const clean = normalizeVaultPath(path);
      const pending = this.#pending.get(clean);
      if (!pending) return;
      pending.waitStop?.abort();
      this.#pending.delete(clean);
      if (this.#signal.aborted) return;
      if (pending.before !== null && pending.before === pending.after) return;
      this.#settle(clean, pending.after);
      this.#emit({
        path: clean,
        origin: pending.origin,
        before: pending.before,
        after: pending.after,
        saved: pending.saved,
      });
      return;
    }
    for (const key of [...this.#pending.keys()]) this.flush(key);
  }

  clear(): void {
    for (const pending of this.#pending.values()) pending.waitStop?.abort();
    this.#pending.clear();
    this.#known.clear();
    this.#settled.clear();
  }

  #arm(clean: string): void {
    const pending = this.#pending.get(clean);
    if (!pending) return;
    pending.waitStop?.abort();
    if (this.#restMs <= 0) {
      this.flush(clean);
      return;
    }
    const stop = new AbortController();
    pending.waitStop = stop;
    const scope = AbortSignal.any([this.#signal, stop.signal]);
    void this.#clock.wait(this.#restMs, scope).then(() => {
      if (scope.aborted || pending.waitStop !== stop) return;
      this.flush(clean);
    }, () => {});
  }
}
