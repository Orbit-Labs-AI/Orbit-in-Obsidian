import assert from "node:assert/strict";
import { test } from "node:test";
import { createEditor } from "../obsidian/editor.mjs";

const note = "---\ntitle: old\n---\nbody";
const merge = { changes: [{ from: 11, to: 14, insert: "new" }, { from: note.length, insert: "!" }], userEvent: "orbit-sync.merge" };

test("Live Preview silently discards the entire merge when the new cursor is inside the old properties", () => {
  const edits = [];
  const editor = createEditor({ text: note, livePreview: true, onChange: text => edits.push(text) });
  editor.cm.dispatch(merge);
  assert.equal(editor.getValue(), note);
  assert.deepEqual(edits, []);
  editor.cm.dispatch({ ...merge, filter: false });
  assert.deepEqual(edits, [note.replace("old", "new") + "!"]);
});

test("the properties filter admits host replacements, composition, Source mode and cursors past the block", () => {
  for (const [options, spec, composing] of [
    [{}, { userEvent: "set" }],
    [{}, { selection: { anchor: 19 } }],
    [{ propertiesInDocument: "source" }, {}],
    [{ livePreview: false }, {}],
    [{}, {}, true],
  ]) {
    const editor = createEditor({ text: note, livePreview: true, ...options });
    editor.cm.composing = Boolean(composing);
    editor.cm.dispatch({ ...merge, ...spec });
    assert.equal(editor.getValue(), note.replace("old", "new") + "!");
  }
  const editor = createEditor({ text: note, livePreview: true });
  editor.cm.dispatch({ ...merge, selection: { anchor: 18 } });
  assert.equal(editor.getValue(), note);
});

test("a properties-only note gains a body line when the cursor is moved into the hidden block", () => {
  const editor = createEditor({ text: note.slice(0, 18), livePreview: true });
  editor.setCursor({ line: 1, ch: 2 });
  assert.equal(editor.getValue(), note.slice(0, 19));
  assert.deepEqual(editor.getCursor(), { line: 3, ch: 0 });
});

test("offsets use UTF-16 and LF; reversed selections and a transaction use the original coordinates", () => {
  const editor = createEditor({ text: "一🖊\r\nabc" });
  assert.equal(editor.getValue(), "一🖊\nabc");
  assert.equal(editor.posToOffset({ line: 1, ch: 1 }), 5);
  assert.deepEqual(editor.offsetToPos(3), { line: 0, ch: 3 });
  editor.setSelection({ line: 1, ch: 2 }, { line: 0, ch: 1 });
  assert.equal(editor.getSelection(), "🖊\nab");
  editor.replaceSelection("二");
  assert.equal(editor.getValue(), "一二c");
  assert.equal(editor.getCursor().ch, 2);
  const old = editor.cm.state.doc;
  editor.cm.dispatch({ changes: [{ from: 0, insert: "xy" }, { from: 2, to: 3, insert: "!!" }] });
  assert.equal(old.toString(), "一二c");
  assert.equal(editor.getValue(), "xy一二!!");
  assert.throws(() => editor.cm.dispatch({ changes: { from: 100, insert: "!" } }), RangeError);
});
