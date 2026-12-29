import { syncHold, syncModule, syncRelease } from "../contracts/sync.ts";
import type { Context, Name, Speaker } from "../kernel/index.ts";

export async function withSyncHold<T>(context: Context, caller: Speaker, operation: string, reason: Name, work: () => Promise<T>): Promise<T> {
  if (!context.isOn(syncModule)) return work();
  const { out: { token } } = await caller.call(syncHold, { operation, for: reason });
  let complete = false;
  try {
    const result = await work();
    complete = true;
    return result;
  } finally {
    if (!caller.signal.aborted) await caller.call(syncRelease, { token, unfinished: !complete });
  }
}
