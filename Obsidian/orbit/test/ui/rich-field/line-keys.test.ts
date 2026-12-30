import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorSelection, EditorState, Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { lineKeymap } from "../../../src/ui/rich-field/core.ts";

const doc = "@AlphainO how many or @AlphainO boats?";

function press(key: string, head: number, shift = false) {
  const state = EditorState.create({ doc, selection: EditorSelection.cursor(head), extensions: [Prec.highest(keymap.of(lineKeymap))] });
  const binding = state.facet(keymap).flat().find(one => one.key === key && (shift ? typeof one.shift === "function" : typeof one.run === "function"));
  const run = shift ? binding?.shift : binding?.run;
  assert.ok(run, "binding for " + key);
  let next = state;
  const view = {
    state,
    moveToLineBoundary(range: { head: number }, forward: boolean) {
      const line = state.doc.lineAt(range.head);
      return EditorSelection.cursor(forward ? line.to : line.from);
    },
    lineBlockAt(pos: number) {
      const line = state.doc.lineAt(pos);
      return { from: line.from, to: line.to };
    },
    dispatch(transaction: { state: EditorState }) { next = transaction.state; },
  };
  assert.equal(run(view as never), true);
  return next.selection.main;
}

test("Home and End move within the whole single-line field, though its text wraps", { tags: ["editor.composer"] }, () => {
  assert.equal(press("Home", doc.length).head, 0);
  assert.equal(press("End", 0).head, doc.length);
  const all = press("Home", doc.length, true);
  assert.deepEqual([all.from, all.to], [0, doc.length]);
});
