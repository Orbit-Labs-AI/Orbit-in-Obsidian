import { deleteDraft, draftChanged, drafts, type DraftRecord, type EditorDraftCheckpoints } from "../../contracts/editor.ts";
import { eraseRows, type EraseCopyScrubber, type EraseRecordTarget } from "../../contracts/erase.ts";
import type { Context, Rec } from "../../kernel/index.ts";
import { draftKeyToId } from "./drafts.ts";

function matches(targets: readonly EraseRecordTarget[]) {
  const keys = new Set(targets.flatMap(({ id, in: collection }) => id ? [id, collection + ":" + id] : []));
  return (row: Rec<typeof drafts> | DraftRecord) => {
    const id = "parts" in row ? row.key : draftKeyToId(row.key);
    const parts = "parts" in row ? row.parts : row.key;
    return keys.has(id) || parts.some(part => keys.has(part))
      || !!row.picks?.some(pick => keys.has(pick.value)) || !!row.lapsed?.some(pick => keys.has(pick.value));
  };
}

export function createEditorEraseCopy(context: Context, checkpoints?: EditorDraftCheckpoints): EraseCopyScrubber {
  const rows = eraseRows<Rec<typeof drafts>>(context, {
    all: () => context.all(drafts),
    current: row => context.get(drafts, row.key),
    matches,
    remove: (caller, row) => caller.call(deleteDraft, { draft: row.key }, { expect: row.$.revision }),
    removed: row => context.emit(draftChanged, { draft: row.key, module: row.module, kind: "deleted" }),
  });
  if (!checkpoints) return rows;
  return {
    count(targets) {
      const hit = matches(targets);
      const ids = new Set([...context.all(drafts)].filter(hit).map(row => row.key));
      for (const copy of checkpoints.list()) if (hit(copy)) ids.add(draftKeyToId(copy.key));
      return ids.size;
    },
    async scrub(targets, signal) {
      let { scrubbed } = await rows.scrub(targets, signal);
      signal.throwIfAborted();
      for (const copy of checkpoints.list().filter(matches(targets))) {
        checkpoints.remove(copy.key);
        scrubbed++;
      }
      return { scrubbed };
    },
  };
}
