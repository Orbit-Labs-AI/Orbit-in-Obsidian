import {
  eraseCopies,
  keptVersionPurge,
  type EraseCopyData,
  type EraseCopyScrubber,
  type EraseRecordTarget,
} from "../../../contracts/erase.ts";
import type { Context, Item } from "../../../kernel/index.ts";

function snapshotItems(context: Context): readonly Item<EraseCopyData, EraseCopyScrubber>[] {
  let latest: readonly Item<EraseCopyData, EraseCopyScrubber>[] = [];
  const stop = context.items(eraseCopies, items => {
    latest = items;
  });
  stop();
  return latest;
}

export async function countLocalCopies(
  context: Context,
  targets: readonly EraseRecordTarget[],
  signal?: AbortSignal,
): Promise<number> {
  if (!targets.length) return 0;
  signal?.throwIfAborted();
  let total = 0;
  for (const item of snapshotItems(context)) {
    signal?.throwIfAborted();
    const scrubber = item.code ?? await item.load();
    signal?.throwIfAborted();
    if (scrubber.count) total += await scrubber.count(targets);
  }
  return total;
}

export async function eraseLocalCopies(
  context: Context,
  targets: readonly EraseRecordTarget[],
  signal: AbortSignal,
): Promise<{ readonly scrubbedCopies: number; readonly purgedVersions: number }> {
  signal.throwIfAborted();
  if (!targets.length) return { scrubbedCopies: 0, purgedVersions: 0 };
  let scrubbedCopies = 0;
  const projectionPaths = new Set<string>();
  for (const item of snapshotItems(context)) {
    signal.throwIfAborted();
    const scrubber = item.code ?? await item.load();
    signal.throwIfAborted();
    const result = await scrubber.scrub(targets, signal);
    scrubbedCopies += result.scrubbed;
    for (const path of result.projectionPaths ?? []) {
      if (path) projectionPaths.add(path);
    }
  }
  let purgedVersions = 0;
  if (projectionPaths.size > 0 && context.has(keptVersionPurge)) {
    signal.throwIfAborted();
    purgedVersions = await context.use(keptVersionPurge).purge({ paths: [...projectionPaths] });
  }
  return { scrubbedCopies, purgedVersions };
}
