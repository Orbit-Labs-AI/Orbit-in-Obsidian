import assert from "node:assert/strict";
import { test } from "node:test";
import { createEditor } from "../obsidian/editor.mjs";
import { createMemoryDisk } from "../disk.mjs";
import { createVault } from "../vault.mjs";
import { createMarkdownView } from "../obsidian/views.mjs";

const QUIET = { annotations: [{ type: "addToHistory", value: false }] };
const typed = (editor, insert, from = editor.getValue().length, to = from) => editor.cm.dispatch({ changes: { from, to, insert }, userEvent: "input.type" });

test("undo and redo take back and repeat one transaction at a time, and typing ends what can be repeated", () => {
  const editor = createEditor({ text: "note" });
  typed(editor, " one");
  typed(editor, " two");
  typed(editor, "", 0, 4);
  editor.undo();
  assert.equal(editor.getValue(), "note one two");
  editor.undo();
  editor.undo();
  editor.undo();
  assert.equal(editor.getValue(), "note");
  editor.redo();
  editor.redo();
  editor.redo();
  editor.redo();
  assert.equal(editor.getValue(), " one two");
  editor.undo();
  typed(editor, "!");
  editor.redo();
  assert.equal(editor.getValue(), "note one two!");
});

test("a change without history stays where it is when the typing around it is taken back and repeated", () => {
  const editor = createEditor({ text: "body" });
  typed(editor, " typed");
  editor.cm.dispatch({ changes: [{ from: 0, insert: "---\na: 1\n---\n" }, { from: 5, to: 6, insert: "T" }], ...QUIET });
  assert.equal(editor.getValue(), "---\na: 1\n---\nbody Typed");
  editor.undo();
  assert.equal(editor.getValue(), "---\na: 1\n---\nbodyT");
  editor.redo();
  assert.equal(editor.getValue(), "---\na: 1\n---\nbody Typed");
});

test("typing that a change without history removed is no step any more", () => {
  const editor = createEditor({ text: "body" });
  typed(editor, " first");
  typed(editor, " second");
  editor.cm.dispatch({ changes: { from: 10, to: 17, insert: "" }, ...QUIET });
  editor.undo();
  assert.equal(editor.getValue(), "body");
});

test("a note that Obsidian loads again over an open one is an undo step of its own, and another note starts without history", async t => {
  const disk = createMemoryDisk({ "a.md": "one\ntwo\n", "b.md": "other\n" }), vault = createVault(disk);
  await vault.load();
  const view = await createMarkdownView(vault, vault.getFileByPath("a.md"));
  t.after(() => { view.unload(); vault.adapter.unwatch(); });
  typed(view.editor, "typed\n");
  view.setViewData("---\na: 1\n---\none\ntwo\ntyped\n", false);
  view.editor.undo();
  assert.equal(view.editor.getValue(), "one\ntwo\ntyped\n");
  view.editor.undo();
  assert.equal(view.editor.getValue(), "one\ntwo\n");
  await view.setState({ file: "b.md" });
  view.editor.undo();
  assert.equal(view.editor.getValue(), "other\n");
});
