import { drafts } from "../../contracts/editor.ts";
import { threads, type NotePassage, type SelectionRow, type Thread } from "../../contracts/comment.ts";
import type { AnchorKey, Anchors, Evidence, Shown } from "../../contracts/anchor.ts";
import type { FileKey } from "../../contracts/document.ts";
import type { By, Key, Look, Stop, Watch } from "../../kernel/index.ts";

export const chosenIn = (row: SelectionRow | undefined, by: By): { readonly file: FileKey; readonly reads: readonly Evidence[] } | null =>
  !by.agent && row?.file && row.reads.length > 0 && row.$.made.by?.person === by.person ? { file: row.file, reads: row.reads } : null;

export function draftSelections(eye: Pick<Look, "all">, person: string) {
  return new Set([...eye.all(drafts)].flatMap(({ parts: [module, owner, kind, id] }) =>
    module === "comment" && owner === person && kind === "new" && id ? [id] : []));
}

export type Same = (one: Key, other: Key) => boolean;

/** One order for whoever draws them: the threads by their beginning, in each its passages as they were added. */
export function passagesOf(rows: readonly Thread[], shown: ReadonlyMap<AnchorKey, Shown>): readonly NotePassage[] {
  return rows.flatMap(({ thread, anchors, resolved }) => anchors.flatMap((anchor, index) => {
    const now = shown.get(anchor);
    return now ? [{ thread, anchor, nth: index + 1, of: anchors.length, resolved: resolved === true, shown: now }] : [];
  }));
}

export function watchPassages(
  context: Pick<Watch, "live">, anchors: Anchors, same: Same, file: FileKey, show: (all: readonly NotePassage[]) => void,
): Stop {
  let rows: readonly Thread[] = [], shown: ReadonlyMap<AnchorKey, Shown> | null = null, stopAnchors: Stop | undefined, ended = false;
  const tell = () => { if (shown && !ended) show(passagesOf(rows, shown)); };
  const stopRows = context.live(threads, { where: row => row.anchors.length > 0 && same(row.on, file) }, found => {
    rows = found;
    if (!rows.length) {
      stopAnchors?.();
      stopAnchors = undefined;
      shown = new Map();
    } else stopAnchors ??= anchors.watch(file, all => { shown = all; tell(); });
    tell();
  });
  return () => { ended = true; stopRows(); stopAnchors?.(); };
}
