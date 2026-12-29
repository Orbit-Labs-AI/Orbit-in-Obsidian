import type { App, EventRef, Events } from "obsidian";
import type { VaultIgnores } from "../../contracts/document.ts";

interface VaultWithConfig {
  getConfig?(key: string): unknown;
}

interface CacheWithIgnore {
  isUserIgnored?(path: string): boolean;
}

function readFilters(app: App): string | undefined {
  const vault = app.vault as unknown as VaultWithConfig;
  if (typeof vault?.getConfig !== "function") return undefined;
  try {
    return JSON.stringify(vault.getConfig("userIgnoreFilters") ?? null);
  } catch {
    return undefined;
  }
}

export function createObsidianIgnores(app: App, signal: AbortSignal): VaultIgnores {
  const listeners = new Set<() => void>();
  let ref: EventRef | undefined;
  let lastFilters = readFilters(app);

  const detach = () => {
    if (!ref) return;
    try { app.vault.offref(ref); } catch {}
    ref = undefined;
  };

  const notify = () => {
    for (const listener of [...listeners]) {
      try { listener(); } catch {}
    }
  };

  const onConfigChanged = (key?: unknown) => {
    if (signal.aborted) return;
    if (typeof key === "string" && key !== "userIgnoreFilters") return;
    const next = readFilters(app);
    if (key === undefined && next !== undefined && lastFilters !== undefined && next === lastFilters) return;
    lastFilters = next;
    notify();
  };

  const attach = () => {
    if (ref || signal.aborted) return;
    lastFilters = readFilters(app);
    const events = app.vault as unknown as Events;
    if (typeof events?.on === "function") {
      ref = events.on("config-changed", onConfigChanged);
    }
  };

  signal.addEventListener("abort", () => {
    listeners.clear();
    detach();
  }, { once: true });

  return {
    ignored(path) {
      if (signal.aborted) return true;
      const cache = app.metadataCache as unknown as CacheWithIgnore | undefined;
      if (typeof cache?.isUserIgnored !== "function") return true;
      try {
        return cache.isUserIgnored(path) !== false;
      } catch {
        return true;
      }
    },
    watch(listener) {
      if (signal.aborted) return () => {};
      listeners.add(listener);
      attach();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) detach();
      };
    },
  };
}
