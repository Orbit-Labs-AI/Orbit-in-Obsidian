import { passages, scrubSeen, seen, type AnchorKey } from "../../contracts/anchor.ts";
import type { EraseCopyScrubber, EraseRecordTarget } from "../../contracts/erase.ts";
import { Refusal, type Context } from "../../kernel/index.ts";

function seenKeys(targets: readonly EraseRecordTarget[]): AnchorKey[] {
  const keys = new Set<AnchorKey>();
  for (const target of targets) if (target.in === passages.id && target.id) keys.add(target.id as AnchorKey);
  return [...keys];
}

export function createAnchorEraseCopy(context: Context, forget: (anchors: readonly AnchorKey[]) => void = () => {}): EraseCopyScrubber {
  return {
    count(targets) {
      const keys = new Set(seenKeys(targets));
      if (!keys.size) return 0;
      let total = 0;
      for (const row of context.all(seen)) if (keys.has(row.key)) total++;
      return total;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      const anchors = seenKeys(targets);
      if (!anchors.length) return { scrubbed: 0 };
      const keys = new Set(anchors);
      for (let tries = 0; tries < 3; tries++) {
        signal.throwIfAborted();
        const rows = [...context.all(seen)].filter(row => keys.has(row.key));
        if (!rows.length) {
          if (!context.signal.aborted) forget(anchors);
          return { scrubbed: 0 };
        }
        try {
          const done = await context.work.run({ lane: "now", from: context.own }, caller => caller.call(
            scrubSeen,
            { anchors },
            { expect: rows.map(row => row.$.revision) },
          ));
          if (!context.signal.aborted) forget(anchors);
          return { scrubbed: done.out.removed };
        } catch (error) {
          if (!(error instanceof Refusal) || (error.code !== "changed" && error.code !== "stale") || tries === 2) throw error;
        }
      }
      return { scrubbed: 0 };
    },
  };
}
