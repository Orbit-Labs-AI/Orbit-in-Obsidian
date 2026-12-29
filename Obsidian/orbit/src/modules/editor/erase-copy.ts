import { deleteDraft, draftChanged, drafts } from "../../contracts/editor.ts";
import type { EraseCopyScrubber, EraseRecordTarget } from "../../contracts/erase.ts";
import { Refusal, type Context, type Rec } from "../../kernel/index.ts";

function buildTargetSet(targets: readonly EraseRecordTarget[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const target of targets) {
    if (!target.id) continue;
    keys.add(target.id);
    keys.add(target.in + ":" + target.id);
  }
  return keys;
}

function draftMatches(row: Rec<typeof drafts>, keys: ReadonlySet<string>): boolean {
  if (keys.has(row.key)) return true;
  for (const part of row.parts) {
    if (keys.has(part)) return true;
  }
  for (const pick of row.picks) {
    if (keys.has(pick.value)) return true;
  }
  for (const pick of row.lapsed ?? []) {
    if (keys.has(pick.value)) return true;
  }
  return false;
}

export function createEditorEraseCopy(context: Context, onChanged?: () => void): EraseCopyScrubber {
  const findMatching = (targets: readonly EraseRecordTarget[]) => {
    const keys = buildTargetSet(targets);
    if (!keys.size) return [];
    const matched: Rec<typeof drafts>[] = [];
    for (const row of context.all(drafts)) {
      if (draftMatches(row, keys)) matched.push(row);
    }
    return matched;
  };

  return {
    count(targets) {
      return findMatching(targets).length;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      const matched = findMatching(targets);
      let scrubbed = 0;
      for (const initial of matched) {
        signal.throwIfAborted();
        for (let tries = 0; tries < 3; tries++) {
          const current = context.get(drafts, initial.key);
          if (!current) break;
          try {
            await context.work.run({ lane: "now", from: context.own }, async caller => {
              await caller.call(deleteDraft, { draft: current.key }, { expect: current.$.revision });
            });
            scrubbed++;
            if (!context.signal.aborted) {
              context.emit(draftChanged, { draft: current.key, module: current.module, kind: "deleted" });
            }
            break;
          } catch (error) {
            if (error instanceof Refusal && error.code === "missing") break;
            if (error instanceof Refusal && (error.code === "changed" || error.code === "stale") && tries < 2) continue;
            throw error;
          }
        }
      }
      if (scrubbed > 0) onChanged?.();
      return { scrubbed };
    },
  };
}
