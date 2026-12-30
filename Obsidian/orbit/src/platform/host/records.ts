import { orbitFolder } from "../../shared/orbit-root.ts";
import type { Host } from "../../kernel/index.ts";
import type { ObsidianSyncRuntime } from "../obsidian-sync/adapter.ts";

type Prompt = (signal: AbortSignal) => Promise<"start" | "wait" | void>;

export async function beforeFirstStore(sync: ObsidianSyncRuntime, signal: AbortSignal, prompt: Prompt) {
  const first = await sync.waitForFirstDownload({}, signal);
  signal.throwIfAborted();
  if (first.reason === "aborted") throw new DOMException("Sync stopped", "AbortError");
  if (first.reason !== "timeout") return first.reason !== "unavailable";
  const decision = new AbortController(), until = AbortSignal.any([signal, decision.signal]);
  try {
    const end = sync.waitForFirstDownload({ timeoutMs: null }, until);
    const choice = await Promise.race([prompt(until), end]);
    signal.throwIfAborted();
    if (choice === "start") return false;
    const { reason } = await end;
    if (reason === "aborted") throw new DOMException("Sync stopped", "AbortError");
    return reason === "settled" || reason === "not-set-up";
  } finally { decision.abort(); }
}

type RecordCarrier = NonNullable<Host["carrier"]>;

export function forRecords(
  carrier: RecordCarrier,
  sync?: ObsidianSyncRuntime,
  options?: { readonly syncCarries?: boolean },
): RecordCarrier {
  const useSync = options?.syncCarries !== false;
  const current = () => useSync && sync?.active ? sync : carrier;
  return {
    get kind() { return useSync && sync?.active ? "obsidian-sync" : carrier.kind ?? "folder"; },
    get configured(): boolean | "unknown" {
      if (carrier.kind === "git" || carrier.kind === "obsidian-sync") return true;
      if (!sync) return "unknown";
      if (sync.active) return true;
      const phase = sync.inspect().phase;
      if (phase !== "not-set-up") return phase === "unknown" || phase === "stopped" ? "unknown" : true;
      if (carrier.kind === "none") return false;
      return carrier.configured ?? "unknown";
    },
    get most() { return carrier.most; },
    carries: (path, bytes) => current().carries(orbitFolder + path, bytes),
    arrived: ({ path, ...piece }) => current().arrived({ ...piece, path: orbitFolder + path }),
    nudge: () => carrier.nudge(),
  };
}
