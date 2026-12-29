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
  const manager = app.fileManager as unknown as {
    promptForDeletion?: (file: TAbstractFile) => Promise<void> | void;
  };
  const original = typeof manager?.promptForDeletion === "function"
    ? manager.promptForDeletion.bind(manager)
    : null;
  let disposed = false;
  let pending: TAbstractFile[] = [];
  let scheduled = false;

  const flush = async () => {
    scheduled = false;
    const batch = pending;
    pending = [];
    if (!batch.length) return;
    if (disposed || signal.aborted || !listeners.size) {
      if (original) for (const file of batch) await original(file);
      return;
    }
    const paths = [...new Set(batch.map(file => normalizeVaultPath(file.path)).filter(Boolean))];
    if (!paths.length) {
      if (original) for (const file of batch) await original(file);
      return;
    }
    const way: OwnWay = { action: "delete", paths, to: null, asks: true };
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
    const combined = AbortSignal.any([signal, timeout.signal]);
    let claimed = false;
    try {
      for (const listener of [...listeners]) {
        const decision = await listener(way, combined);
        if (decision === "mine") {
          claimed = true;
          break;
        }
      }
    } catch {
      claimed = false;
    } finally {
      clearTimeout(timer);
    }
    if (!claimed && original) {
      for (const file of batch) await original(file);
    }
  };

  if (original) {
    manager.promptForDeletion = (file: TAbstractFile) => {
      if (disposed || signal.aborted || !listeners.size) return original(file);
      pending.push(file);
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(() => { void flush(); });
      }
    };
  }

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    listeners.clear();
    if (original && manager) manager.promptForDeletion = original;
  };
  signal.addEventListener("abort", dispose, { once: true });

  const service: OwnWays = {
    watch(answer: Answer): Stop {
      if (disposed) return () => {};
      listeners.add(answer);
      return () => { listeners.delete(answer); };
    },
  };

  return { service, dispose };
}
