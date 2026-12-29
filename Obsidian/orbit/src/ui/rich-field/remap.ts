import { ChangeSet, Text, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { diffHunks } from "../../shared/hunks.ts";
import { EMPTY_PICKS, partitionPicks, type PickState } from "./picks.ts";
import type { Picked } from "./types.ts";

export function bring(view: EditorView, text: string, spec: TransactionSpec): void {
  const hunks = diffHunks(view.state.doc.toString(), text);
  view.dispatch({ ...(hunks.length ? { changes: hunks } : {}), ...spec });
}

export function remapAllPicks(
  before: string,
  after: string,
  picks: readonly Picked[],
  forced?: ReadonlySet<string>,
): PickState {
  if (!picks.length) return EMPTY_PICKS;
  const afterDoc = Text.of(after.split("\n"));
  if (before === after) return partitionPicks(afterDoc, picks, forced);
  const hunks = diffHunks(before, after);
  if (!hunks.length) return partitionPicks(afterDoc, picks, forced);
  const changes = ChangeSet.of(hunks, before.length);
  const intact: Picked[] = [];
  for (const pick of picks) {
    const mutated = hunks.some(
      hunk =>
        (hunk.from < hunk.to && hunk.to > pick.from && hunk.from < pick.to)
        || (hunk.from === hunk.to && hunk.from > pick.from && hunk.from < pick.to),
    );
    if (mutated) continue;
    const from = changes.mapPos(pick.from, 1);
    const to = changes.mapPos(pick.to, -1);
    intact.push({ ...pick, from, to });
  }
  return partitionPicks(afterDoc, intact, forced);
}

export function remapPicks(before: string, after: string, picks: readonly Picked[]): readonly Picked[] {
  return remapAllPicks(before, after, picks).picks;
}

export function mergePicks(first: readonly Picked[], second: readonly Picked[]): readonly Picked[] {
  const seenIds = new Set<string>();
  const seenSpans = new Set<string>();
  const combined: Picked[] = [];
  for (const pick of [...first, ...second]) {
    const spanKey = `${pick.from}:${pick.to}:${pick.trigger}`;
    if (seenIds.has(pick.id) || seenSpans.has(spanKey)) continue;
    seenIds.add(pick.id);
    seenSpans.add(spanKey);
    combined.push(pick);
  }
  combined.sort((a, b) => a.from - b.from || a.to - b.to);
  return combined;
}
