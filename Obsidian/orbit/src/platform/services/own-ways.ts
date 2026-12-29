import type { App, TAbstractFile } from "obsidian";
import type { OwnWay, OwnWays } from "../../contracts/lifecycle.ts";
import type { Stop } from "../../kernel/index.ts";
import { normalizeVaultPath } from "./files.ts";

type Answer = (way: OwnWay, signal: AbortSignal) => Promise<"mine" | "go on">;

export interface OwnWaysController {
  readonly service: OwnWays;
  dispose(): void;
}

const TIMEOUT_MS = 1500;

export function createObsidianOwnWays(app: App, signal: AbortSignal): OwnWaysController {
  const listeners = new Set<Answer>();
  const manager = app.fileManager;
  const original = manager?.promptForDeletion;
  const ownsPrompt = manager && Object.hasOwn(manager, "promptForDeletion");
  const life = new AbortController();
  const active = AbortSignal.any([signal, life.signal]);
  type Request = { file: TAbstractFile; result: PromiseWithResolvers<boolean> };
  let pending: Request[] = [];

  const claim = async (batch: readonly Request[]) => {
    if (active.aborted || !listeners.size) return false;
    const paths = [...new Set(batch.map(({ file }) => normalizeVaultPath(file.path)).filter(Boolean))];
    if (!paths.length) return false;
    const way: OwnWay = { action: "delete", paths, to: null, asks: true };
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
    const combined = AbortSignal.any([active, timeout.signal]);
    const cancelled = Promise.withResolvers<void>();
    const stop = () => cancelled.resolve();
    combined.addEventListener("abort", stop, { once: true });
    try {
      for (const listener of [...listeners]) {
        const decision = await Promise.race([listener(way, combined), cancelled.promise]);
        if (combined.aborted) return false;
        if (decision === "mine") return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      combined.removeEventListener("abort", stop);
    }
  };

  const flush = async () => {
    const batch = pending;
    pending = [];
    const claimed = await claim(batch);
    for (const { file, result } of batch) {
      try { result.resolve(claimed ? false : await original.call(manager, file)); }
      catch (error) { result.reject(error); }
    }
  };

  const prompt = (file: TAbstractFile): Promise<boolean> => {
    if (active.aborted || !listeners.size) return original.call(manager, file);
    const result = Promise.withResolvers<boolean>();
    pending.push({ file, result });
    if (pending.length === 1) queueMicrotask(() => { void flush(); });
    return result.promise;
  };
  if (!active.aborted && typeof original === "function") manager.promptForDeletion = prompt;

  const dispose = () => {
    if (life.signal.aborted) return;
    life.abort();
    listeners.clear();
    signal.removeEventListener("abort", dispose);
    if (manager?.promptForDeletion === prompt) {
      if (ownsPrompt) manager.promptForDeletion = original;
      else Reflect.deleteProperty(manager, "promptForDeletion");
    }
  };
  if (!signal.aborted) signal.addEventListener("abort", dispose, { once: true });

  const service: OwnWays = {
    watch(answer: Answer): Stop {
      if (active.aborted) return () => {};
      listeners.add(answer);
      return () => { listeners.delete(answer); };
    },
  };

  return { service, dispose };
}
