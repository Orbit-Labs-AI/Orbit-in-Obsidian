import { cleanShared, deviceIndexes, sharedFiles, type CleanupPreview, type SharedCleanup } from "../../contracts/system-care.ts";
import type { DeviceSummary } from "../../contracts/transfer.ts";
import { offer, Refusal, type Orbit } from "../../kernel/index.ts";

export function deviceCare(current: () => Orbit | undefined) {
  return offer(deviceIndexes, {
    async rebuild(signal) {
      const orbit = current();
      if (!orbit) throw new Refusal("off", deviceIndexes.missing);
      const plan = await orbit.store.prepareIndexRebuild(signal);
      return plan.rebuild(signal);
    },
  });
}

interface Backend extends Pick<SharedCleanup, "ready" | "watch"> {
  review(view: DeviceSummary, signal: AbortSignal): Promise<CleanupPreview & {
    commit(authorized: () => Promise<boolean>, signal: AbortSignal): Promise<boolean>;
  }>;
}

export function sharedCare(backend: Backend) {
  const reviews = new WeakMap<CleanupPreview, Awaited<ReturnType<Backend["review"]>>>();
  return offer<SharedCleanup>(sharedFiles, {
    for(call) {
      return {
        ready: backend.ready,
        watch: backend.watch,
        async review(view) {
          const plan = await backend.review(view, call.signal);
          const preview = { files: plan.files };
          reviews.set(preview, plan);
          return preview;
        },
        async commit(preview, authorized) {
          const plan = reviews.get(preview);
          reviews.delete(preview);
          if (!plan || !call.pressed || call.operation !== cleanShared.id || !call.takePress()) return false;
          return plan.commit(authorized, call.signal);
        },
      };
    },
  });
}
