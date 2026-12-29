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

export const forRecords = (carrier: RecordCarrier & Required<Pick<RecordCarrier, "kind">>): RecordCarrier => ({
  get kind() { return carrier.kind; },
  get most() { return carrier.most; },
  carries: (path, bytes) => carrier.carries("Orbit/" + path, bytes),
  arrived: ({ path, ...piece }) => carrier.arrived({ ...piece, path: "Orbit/" + path }),
  nudge: () => carrier.nudge(),
});
