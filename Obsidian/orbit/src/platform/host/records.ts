import type { Host } from "../../kernel/index.ts";
import type { ObsidianSyncRuntime } from "../obsidian-sync/adapter.ts";

export async function beforeFirstStore(sync: ObsidianSyncRuntime, signal: AbortSignal, prompt: () => Promise<void>) {
  for (;;) {
    const { reason } = await sync.waitForFirstDownload({}, signal);
    signal.throwIfAborted();
    if (reason === "settled" || reason === "not-set-up") return;
    if (reason === "aborted") throw new DOMException("Sync stopped", "AbortError");
    await prompt();
    signal.throwIfAborted();
  }
}

type RecordCarrier = NonNullable<Host["carrier"]>;

export function forRecords(carrier: RecordCarrier, sync?: ObsidianSyncRuntime): RecordCarrier {
  const current = () => sync?.active ? sync : carrier;
  return {
    get kind() { return sync?.active ? "obsidian-sync" : carrier.kind ?? "folder"; },
    get most() { return carrier.most; },
    carries: (path, bytes) => current().carries("Orbit/" + path, bytes),
    arrived: ({ path, ...piece }) => current().arrived({ ...piece, path: "Orbit/" + path }),
    nudge: () => carrier.nudge(),
  };
}
