import type { Clock, Name } from "../../kernel/index.ts";
import type { SyncBorrowedReport } from "./borrowed.ts";

export const MAX_HOLD_MS = 120_000;

export interface HoldRecord {
  readonly id: string;
  readonly why: Name;
  readonly startedAt: number;
  readonly pausedByOrbit: boolean;
}

export interface HoldStore {
  read(): Promise<HoldRecord | null>;
  write(record: HoldRecord): Promise<void>;
  clear(): Promise<void>;
}

function browserStorage(): Storage | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function createBrowserHoldStore(key: string): HoldStore {
  return {
    async read() {
      try {
        const storage = browserStorage();
        if (!storage) return null;
        const raw = storage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<HoldRecord> | null;
        if (!parsed || typeof parsed.id !== "string" || typeof parsed.startedAt !== "number" || typeof parsed.pausedByOrbit !== "boolean" || !parsed.why) {
          return null;
        }
        return parsed as HoldRecord;
      } catch {
        return null;
      }
    },
    async write(record) {
      try {
        browserStorage()?.setItem(key, JSON.stringify(record));
      } catch {}
    },
    async clear() {
      try {
        browserStorage()?.removeItem(key);
      } catch {}
    },
  };
}

export interface HoldController {
  readonly active: boolean;
  recover(): Promise<boolean>;
  hold(why: Name, signal: AbortSignal): Promise<void>;
  releaseAll(): Promise<void>;
}

export function createHoldController(options: {
  readonly borrowed: SyncBorrowedReport;
  readonly clock: Clock;
  readonly store: HoldStore;
  readonly isConnected: () => boolean;
}): HoldController {
  const { borrowed, clock, store, isConnected } = options;
  let activeCount = 0;
  let pausedByOrbit = false;
  let seq = 0;
  let queue: Promise<void> = Promise.resolve();

  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.then(() => {}, () => {});
    return next;
  };

  const resumeIfOwned = async () => {
    const shouldResume = pausedByOrbit;
    pausedByOrbit = false;
    await store.clear();
    if (shouldResume && isConnected()) {
      borrowed.read("syncPause", pause => {
        if (pause.getPause()) pause.setPause(false);
      });
      borrowed.read("syncRequest", req => { void req.requestSync(); });
    }
  };

  return {
    get active() { return activeCount > 0; },

    async recover() {
      return serialize(async () => {
        const previous = await store.read();
        if (!previous) return false;
        await store.clear();
        if (!previous.pausedByOrbit) return false;
        let resumed = false;
        if (isConnected()) {
          borrowed.read("syncPause", pause => {
            if (pause.getPause()) {
              pause.setPause(false);
              resumed = true;
            }
          });
          if (resumed) borrowed.read("syncRequest", req => { void req.requestSync(); });
        }
        return resumed;
      });
    },

    async hold(why, signal) {
      if (signal.aborted) return;
      const entered = await serialize(async () => {
        if (signal.aborted) return false;
        activeCount++;
        if (activeCount === 1 && isConnected()) {
          const alreadyPaused = borrowed.read("syncPause", p => p.getPause()) ?? true;
          if (!alreadyPaused) {
            const record: HoldRecord = {
              id: `hold-${clock.now()}-${++seq}`,
              why,
              startedAt: clock.now(),
              pausedByOrbit: true,
            };
            await store.write(record);
            if (signal.aborted) {
              await store.clear();
              activeCount = Math.max(0, activeCount - 1);
              return false;
            }
            const didPause = borrowed.read("syncPause", p => {
              p.setPause(true);
              return true;
            });
            pausedByOrbit = Boolean(didPause);
            if (!pausedByOrbit) await store.clear();
          }
        }
        return true;
      });
      if (!entered) return;

      try {
        await clock.wait(MAX_HOLD_MS, signal);
      } finally {
        await serialize(async () => {
          activeCount = Math.max(0, activeCount - 1);
          if (activeCount === 0) await resumeIfOwned();
        });
      }
    },

    async releaseAll() {
      await serialize(async () => {
        activeCount = 0;
        await resumeIfOwned();
      });
    },
  };
}
