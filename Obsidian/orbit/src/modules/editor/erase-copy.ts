import { deleteDraft, draftChanged, drafts } from "../../contracts/editor.ts";
import { eraseRows } from "../../contracts/erase.ts";
import type { Context, Rec } from "../../kernel/index.ts";

export function createEditorEraseCopy(context: Context) {
  return eraseRows<Rec<typeof drafts>>(context, {
    all: () => context.all(drafts),
    current: row => context.get(drafts, row.key),
    matches(targets) {
      const keys = new Set(targets.flatMap(({ id, in: collection }) => id ? [id, collection + ":" + id] : []));
      return row => keys.has(row.key) || row.parts.some(part => keys.has(part))
        || row.picks.some(pick => keys.has(pick.value)) || !!row.lapsed?.some(pick => keys.has(pick.value));
    },
    remove: (caller, row) => caller.call(deleteDraft, { draft: row.key }, { expect: row.$.revision }),
    removed: row => context.emit(draftChanged, { draft: row.key, module: row.module, kind: "deleted" }),
  });
}
