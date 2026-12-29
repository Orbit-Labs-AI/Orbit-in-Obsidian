import { rmSync } from "node:fs";
import { rm } from "node:fs/promises";

export const transientCleanupCodes: ReadonlySet<string> = new Set(["EPERM", "EBUSY", "ENOTEMPTY", "EACCES"]);
export const cleanupTimeoutMs = 5_000;
const cleanupDelayMs = 100;

export interface CleanupResult {
  removed: boolean;
  attempts: number;
  code: string | null;
}

export interface RemoveFolderOptions {
  timeoutMs?: number;
  delayMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  remove?: (folder: string) => Promise<void>;
}

export interface RemoveFolderSyncOptions {
  timeoutMs?: number;
  delayMs?: number;
  now?: () => number;
  sleep?: (ms: number) => void;
  remove?: (folder: string) => void;
}

function codeOf(error: unknown): string | null {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" ? code : null;
}

function sleepSync(ms: number): void {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export async function removeFolder(folder: string, options: RemoveFolderOptions = {}): Promise<CleanupResult> {
  const now = options.now ?? (() => performance.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const remove = options.remove ?? (async (path: string) => { await rm(path, { recursive: true, force: true, maxRetries: 0 }); });
  const end = now() + (options.timeoutMs ?? cleanupTimeoutMs);
  const delay = options.delayMs ?? cleanupDelayMs;
  let attempts = 0;
  for (;;) {
    attempts += 1;
    try {
      await remove(folder);
      return { removed: true, attempts, code: null };
    } catch (error) {
      const code = codeOf(error);
      if (!code || !transientCleanupCodes.has(code) || now() >= end) return { removed: false, attempts, code };
      await sleep(Math.min(delay, Math.max(0, end - now())));
    }
  }
}

export function removeFolderSync(folder: string, options: RemoveFolderSyncOptions = {}): CleanupResult {
  const now = options.now ?? (() => performance.now());
  const sleep = options.sleep ?? sleepSync;
  const remove = options.remove ?? ((path: string) => { rmSync(path, { recursive: true, force: true, maxRetries: 0 }); });
  const end = now() + (options.timeoutMs ?? cleanupTimeoutMs);
  const delay = options.delayMs ?? cleanupDelayMs;
  let attempts = 0;
  for (;;) {
    attempts += 1;
    try {
      remove(folder);
      return { removed: true, attempts, code: null };
    } catch (error) {
      const code = codeOf(error);
      if (!code || !transientCleanupCodes.has(code) || now() >= end) return { removed: false, attempts, code };
      sleep(Math.min(delay, Math.max(0, end - now())));
    }
  }
}
