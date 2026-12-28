import { isolateHistory } from "@codemirror/commands";
import { StateField, Transaction } from "@codemirror/state";
import type { ChangeSet, EditorState, Extension, TransactionSpec } from "@codemirror/state";
import type { Pane } from "../../kernel/index.ts";

const KEPT = 10_000;
const EXACT = ["input", "delete", "move", "undo", "redo", "orbit.write", "orbit.mirror"];

/** One change of an editor and the one before it. `isExact`: these are the very keys that somebody pressed, not a comparison of two texts. */
export interface Edited { readonly changes: ChangeSet | null; readonly isExact: boolean; readonly count: number; before: Edited | null }
const start = (): Edited => ({ changes: null, isExact: false, count: 0, before: null });

const edited = StateField.define<Edited>({
  create: start,
  update(last, tr) {
    if (!tr.docChanged) return last;
    const from = last.count < KEPT ? last : start();
    return { changes: tr.changes, isExact: EXACT.some(event => tr.isUserEvent(event)), count: from.count + 1, before: from };
  },
});

const stateOf = (pane: Pane) => pane.state as unknown as EditorState;
export const lastEdit = (pane: Pane): Edited | null => stateOf(pane).field(edited, false) ?? null;

/** What was changed in this editor since then, first to last. null: that can't be told. */
export function editsSince(pane: Pane, mark: Edited): readonly { readonly changes: ChangeSet; readonly isExact: boolean }[] | null {
  const edits: { changes: ChangeSet; isExact: boolean }[] = [];
  for (let at = lastEdit(pane); at; at = at.before) {
    if (at === mark) return edits.reverse();
    if (at.changes) edits.push({ changes: at.changes, isExact: at.isExact });
  }
  return null;
}

/** One step of undo of its own: neither the typing before nor the typing after joins it. */
export const asOneStep = (changes: TransactionSpec["changes"]): TransactionSpec =>
  ({ ...(changes && { changes }), userEvent: "orbit.write", annotations: isolateHistory.of("full") });
/** Without a step of undo: in further editors of the note, and for what Orbit writes by itself. */
export const asMirror = (changes: TransactionSpec["changes"]): TransactionSpec =>
  ({ ...(changes && { changes }), userEvent: "orbit.mirror", annotations: Transaction.addToHistory.of(false) });

/** For every editor of a note. */
export const noteLayer: Extension = [edited];
