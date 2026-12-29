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

export function forRecords(carrier: RecordCarrier, sync?: ObsidianSyncRuntime): RecordCarrier {
  const current = () => sync?.active ? sync : carrier;
  return {
    get kind() { return sync?.active ? "obsidian-sync" : carrier.kind ?? "folder"; },
    get most() { return carrier.most; },
    carries: (path, bytes) => current().carries(orbitFolder + path, bytes),
    arrived: ({ path, ...piece }) => current().arrived({ ...piece, path: orbitFolder + path }),
    nudge: () => carrier.nudge(),
  };
}
