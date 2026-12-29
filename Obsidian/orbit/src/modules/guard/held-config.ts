export type HeldConfigReason = "untrusted" | "manifest" | "unverified" | "load-failed" | "waiting";

export const MAX_HELD_CONFIG = 500;

export interface HeldConfigEntry {
  readonly path: string;
  readonly reason: HeldConfigReason;
  readonly head: string;
  readonly disk: string;
  readonly ran?: string;
  readonly app?: string;
  readonly found: boolean;
  readonly at: number;
}

export interface ConfigVerdict {
  readonly passes: boolean;
  readonly reason?: HeldConfigReason;
  readonly unverifiable?: boolean;
  readonly publish?: boolean;
}

export type HeldNextStep = "keep" | "forget" | "merge" | "judge" | "restore" | "accept" | "publish";

const OID_RE = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;

export function normalizeBlobOid(value: unknown): string {
  return typeof value === "string" && OID_RE.test(value) ? value.toLowerCase() : "";
}

export function standsAt(entry: HeldConfigEntry, head: string, app = ""): boolean {
  const normHead = normalizeBlobOid(head);
  return entry.head === normHead
    && (entry.reason === "waiting" || (entry.reason === "load-failed" && (entry.app ?? "") === app));
}

export function nextHeldStep(
  entry: HeldConfigEntry,
  state: {
    readonly head: string;
    readonly disk: string;
    readonly atHead?: boolean;
    readonly own?: boolean | null;
    readonly build?: boolean;
    readonly app?: string;
    readonly verdict?: ConfigVerdict | null;
  },
): HeldNextStep {
  const head = normalizeBlobOid(state.head);
  const disk = normalizeBlobOid(state.disk);
  const atHead = state.atHead ?? (disk === head);
  const own = state.own ?? false;
  const build = state.build ?? false;
  const app = state.app ?? "";
  const verdict = state.verdict ?? null;

  const stands = standsAt(entry, head, app);
  const ours = !entry.found && disk === entry.disk;
  const wanted = !stands && Boolean(verdict?.passes);
  const unknown = !stands && !wanted && (!verdict || Boolean(verdict.unverifiable));
  const stale = !stands && !wanted && !unknown && (entry.head !== head || entry.reason !== verdict?.reason);

  if (!ours && !atHead) {
    if (own === null) return "keep";
    if (own) return build || entry.found ? "forget" : unknown ? "keep" : wanted ? "merge" : "forget";
    if (wanted) return "forget";
    if (stale) return "judge";
    return build && !entry.found ? "restore" : "keep";
  }
  if (wanted) return "accept";
  if (stale) return "judge";
  if (!ours && !entry.found) return "restore";
  return own && ours && !stands && verdict?.publish && entry.reason === "untrusted" ? "publish" : "keep";
}

export interface PulledConfigTarget {
  readonly path: string;
  readonly head: string;
  readonly disk: string;
  readonly build: boolean;
  readonly verdict: ConfigVerdict;
  readonly previousRunning?: string;
}

export class HeldConfigTracker {
  readonly #entries = new Map<string, HeldConfigEntry>();
  readonly #ran = new Map<string, string>();
  readonly #max: number;
  #blocked = false;

  constructor(maxEntries = MAX_HELD_CONFIG) {
    this.#max = maxEntries;
  }

  get blocked(): boolean {
    return this.#blocked;
  }

  get size(): number {
    return this.#entries.size;
  }

  setBlocked(blocked: boolean): void {
    this.#blocked = blocked;
  }

  markRan(path: string, oid: string): void {
    const clean = normalizeBlobOid(oid);
    if (clean) this.#ran.set(path, clean);
  }

  lastRan(path: string): string | null {
    return this.#ran.get(path) ?? null;
  }

  get(path: string): HeldConfigEntry | null {
    return this.#entries.get(path) ?? null;
  }

  list(): readonly HeldConfigEntry[] {
    return [...this.#entries.values()];
  }

  hold(entry: HeldConfigEntry): void {
    if (!this.#entries.has(entry.path) && this.#entries.size >= this.#max) {
      let oldestPath: string | null = null;
      let oldestAt = Infinity;
      for (const [p, e] of this.#entries) {
        if (e.at < oldestAt) {
          oldestAt = e.at;
          oldestPath = p;
        }
      }
      if (oldestPath) this.#entries.delete(oldestPath);
    }
    this.#entries.set(entry.path, {
      ...entry,
      head: normalizeBlobOid(entry.head),
      disk: normalizeBlobOid(entry.disk),
      ...(entry.ran ? { ran: normalizeBlobOid(entry.ran) } : {}),
    });
  }

  release(path: string): boolean {
    return this.#entries.delete(path);
  }

  markLoadFailed(path: string, head: string, disk: string, app: string, now: number): HeldConfigEntry {
    const ran = this.#ran.get(path);
    const entry: HeldConfigEntry = {
      path,
      reason: "load-failed",
      head: normalizeBlobOid(head),
      disk: normalizeBlobOid(disk),
      ...(ran ? { ran } : {}),
      app,
      found: false,
      at: now,
    };
    this.hold(entry);
    return entry;
  }

  verifyPulledObsidian(
    targets: readonly PulledConfigTarget[],
    options: { readonly now: number; readonly app?: string; readonly own?: boolean | null },
  ): {
    readonly accepted: readonly string[];
    readonly held: readonly HeldConfigEntry[];
    readonly restorePrevious: readonly { readonly path: string; readonly previousOid: string | null }[];
  } {
    const accepted: string[] = [];
    const held: HeldConfigEntry[] = [];
    const restorePrevious: { path: string; previousOid: string | null }[] = [];

    for (const target of targets) {
      const prevRan = target.previousRunning ? normalizeBlobOid(target.previousRunning) : (this.#ran.get(target.path) ?? null);
      if (this.#blocked) {
        const entry: HeldConfigEntry = {
          path: target.path,
          reason: "unverified",
          head: normalizeBlobOid(target.head),
          disk: normalizeBlobOid(target.disk),
          ...(prevRan ? { ran: prevRan } : {}),
          found: false,
          at: options.now,
        };
        this.hold(entry);
        held.push(entry);
        restorePrevious.push({ path: target.path, previousOid: prevRan });
        continue;
      }

      const existing = this.#entries.get(target.path);
      if (existing) {
        const step = nextHeldStep(existing, {
          head: target.head,
          disk: target.disk,
          build: target.build,
          verdict: target.verdict,
          ...(options.app ? { app: options.app } : {}),
          ...(options.own !== undefined ? { own: options.own } : {}),
        });
        if (step === "accept" || step === "forget") {
          this.#entries.delete(target.path);
          if (target.verdict.passes) {
            this.markRan(target.path, target.head);
            accepted.push(target.path);
          }
          continue;
        }
        if (step === "restore") {
          restorePrevious.push({ path: target.path, previousOid: prevRan });
          held.push(existing);
          continue;
        }
      }

      if (target.verdict.passes) {
        this.#entries.delete(target.path);
        this.markRan(target.path, target.head);
        accepted.push(target.path);
        continue;
      }

      const reason: HeldConfigReason = target.verdict.unverifiable
        ? "unverified"
        : (target.verdict.reason ?? "untrusted");
      const entry: HeldConfigEntry = {
        path: target.path,
        reason,
        head: normalizeBlobOid(target.head),
        disk: normalizeBlobOid(target.disk),
        ...(prevRan ? { ran: prevRan } : {}),
        found: false,
        at: options.now,
      };
      this.hold(entry);
      held.push(entry);
      restorePrevious.push({ path: target.path, previousOid: prevRan });
    }

    return { accepted, held, restorePrevious };
  }
}
