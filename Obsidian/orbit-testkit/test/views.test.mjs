import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryDisk, WATCH_DELAY_MS } from "../disk.mjs";
import { createVault } from "../vault.mjs";
import { createMarkdownView } from "../obsidian/views.mjs";
import { createObsidian } from "../obsidian.mjs";

async function fixture(t, options = {}) {
  const disk = createMemoryDisk({ "a.md": "first\nbody\n" });
  const vault = createVault(disk);
  await vault.load();
  const file = vault.getFileByPath("a.md");
  const notices = [];
  const view = await createMarkdownView(vault, file, { ...options, notice: text => notices.push(text) });
  t.after(() => { view.unload(); vault.adapter.unwatch(); });
  return { view, vault, file, notices, disk, clock: vault.clock };
}

test("typing marks dirty immediately, quick preview follows and the first request starts the two-second save", async t => {
  const { view, vault, file, clock } = await fixture(t);
  view.editor.replaceRange("A", { line: 1, ch: 4 });
  assert.equal(view.dirty, true);
  assert.equal(view.data, "first\nbody\n");
  await clock.advance(10);
  assert.equal(view.data, "first\nbodyA\n");
  await clock.advance(1900);
  view.editor.replaceRange("B", { line: 1, ch: 5 });
  await clock.advance(89);
  assert.equal(await vault.read(file), "first\nbody\n");
  await clock.advance(1);
  assert.equal(await vault.read(file), "first\nbodyAB\n");
  assert.equal(view.dirty, false);
});

test("a second save waits for the first write and samples the editor again afterwards", async t => {
  const { disk, view, vault, file } = await fixture(t);
  const gate = disk.faults.hold("writeFile", { path: file.path });
  view.editor.setValue("a");
  const first = view.save();
  await gate.reached;
  assert.equal(view.saving, true);
  assert.equal(view.lastSavedData, "a");
  view.editor.setValue("ab");
  const next = view.save();
  view.editor.setValue("abc");
  gate.release();
  await Promise.all([first, next]);
  assert.equal(await vault.read(file), "abc");
  assert.equal(view.saving, false);
});

test("a dropped Live Preview transaction does not mark a view dirty, but a verified dispatch can be saved", async t => {
  const { view, vault, file } = await fixture(t);
  const initial = "---\na: 1\n---\nbody";
  view.setData(initial, true);
  const change = { changes: { from: 7, to: 8, insert: "2" }, userEvent: "orbit-sync.merge" };
  view.editor.cm.dispatch(change);
  assert.equal(view.dirty, false);
  assert.equal(view.getViewData(), initial);
  view.editor.cm.dispatch({ ...change, filter: false });
  assert.equal(view.dirty, true);
  await view.save();
  assert.equal(await vault.read(file), initial.replace("1", "2"));
});

test("a failed write restores the base but leaves the draft available for an explicit retry", async t => {
  const { disk, view, vault, file, notices } = await fixture(t);
  disk.faults.fail("writeFile", { path: file.path, code: "ENOSPC" });
  view.editor.setValue("draft");
  await assert.rejects(view.save(), { code: "ENOSPC" });
  assert.equal(view.lastSavedData, "first\nbody\n");
  assert.equal(view.getViewData(), "draft");
  assert.equal(notices.length, 1);
  await view.save();
  assert.equal(await vault.read(file), "draft");
});

test("switching to Reading view saves Source; setViewData edits the current mode without requesting a save", async t => {
  const { view, vault, file } = await fixture(t, { mode: "source" });
  view.editor.setValue("source");
  await view.setMode(view.previewMode);
  assert.equal(view.getMode(), "preview");
  assert.equal(await vault.read(file), "source");
  view.setViewData("reading", false);
  assert.equal(view.dirty, false);
  assert.equal(view.getViewData(), "reading");
  assert.equal(view.editor.getValue(), "source");
  await view.save();
  await view.setMode(view.editMode);
  assert.equal(view.editor.getValue(), "reading");
});

async function openNote(t, text) {
  const host = createObsidian({ files: { "a.md": text, "b.md": "other" } });
  t.after(() => host.dispose());
  const { app, vault, disk, clock, notices } = await host.start();
  const file = vault.getFileByPath("a.md");
  const open = async (kind, note = file) => {
    const leaf = app.workspace.getLeaf(kind);
    await leaf.openFile(note);
    return leaf;
  };
  const leaf = await open(false);
  const { view } = leaf;
  const { saveOpenNote } = host.sandbox().source("orbit-core/storage/open-editor.js");
  return { app, leaf, view, vault, file, disk, clock, notices, open, saveOpenNote };
}

test("what is typed in one tab shows in the other tab of the note after 10 ms, before anything is saved", async t => {
  const { view, file, disk, clock, open } = await openNote(t, "first\nbody\n");
  const second = await open("tab");
  second.view.editor.replaceRange("A", { line: 1, ch: 4 });
  await clock.advance(9);
  assert.equal(view.getViewData(), "first\nbody\n");
  await clock.advance(1);
  assert.equal(view.getViewData(), "first\nbodyA\n");
  assert.equal(view.dirty, false);
  assert.equal(disk.text(file.path), "first\nbody\n");
  await clock.advance(1990);
  assert.equal(disk.text(file.path), "first\nbodyA\n");
  assert.equal(view.getViewData(), "first\nbodyA\n");
});

test("a pane reads and saves through the vault of its app, where a plugin can step in", async t => {
  const { app, view, vault, file, disk, clock } = await openNote(t, "first\nbody\n");
  const written = [];
  const guarded = Object.create(vault, {
    read: { value: async () => "read by the plugin" },
    modify: { value: async ({ path }, text) => { written.push([path, text]); } },
  });
  view.app = Object.create(app, { vault: { value: guarded } });
  view.onModify(file);
  await clock.settle();
  assert.equal(view.getViewData(), "read by the plugin");
  view.editor.setValue("mine");
  await view.save();
  assert.deepEqual(written, [["a.md", "mine"]]);
  assert.equal(disk.text(file.path), "first\nbody\n");
});

test("a pane knows the text on disk before it shows it, when it opens and when another program writes", async t => {
  const { app, file, disk, clock, open } = await openNote(t, "before");
  const { prototype } = app.workspace.classes.MarkdownView, { setData } = prototype, shown = [];
  prototype.setData = function (text, initial) { shown.push([this.lastSavedData, text]); return setData.call(this, text, initial); };
  await open("tab");
  disk.outside.write(file.path, "after");
  await clock.advance(WATCH_DELAY_MS);
  assert.deepEqual(shown, [["before", "before"], ["after", "after"], ["after", "after"]]);
});

for (const [what, before, cursor, after, kept = cursor] of [
  ["a line is added above it", "one\ntwo\n", { line: 1, ch: 2 }, "zero\none\ntwo\n", { line: 2, ch: 2 }],
  ["lines are added below the last one", "one\ntwo", { line: 1, ch: 3 }, "one\ntwo\nthree\nfour"],
  ["the lines below it go", "one\ntwo\nthree", { line: 1, ch: 1 }, "one\ntwo"],
  ["its own line grows", "one\ntwo\n", { line: 1, ch: 1 }, "one\ntwo or three\n"],
]) {
  test("the cursor keeps its place in the text when " + what, async t => {
    const { view } = await fixture(t);
    view.setData(before, true);
    view.editor.setCursor(cursor);
    view.setViewData(after, false);
    assert.equal(view.getViewData(), after);
    assert.deepEqual(view.editor.getCursor(), kept);
  });
}

test("the pane of a deleted note becomes empty, and what was typed in it does not bring the file back", async t => {
  const { app, leaf, view, vault, file, disk, clock } = await openNote(t, "first\nbody\n");
  const { workspace } = app, opened = [];
  workspace.on("file-open", note => opened.push(note?.path ?? null));
  view.editor.setValue("typed");
  await vault.delete(file);
  await clock.advance(2000);
  assert.equal(leaf.getViewState().type, "empty");
  assert.ok(workspace.activeLeaf === leaf);
  assert.deepEqual(opened, [null]);
  assert.ok(workspace.getActiveFile() === null, "a deleted note is still the active file");
  assert.equal(disk.text(file.path), null);
});

test("the tab of a deleted note closes when another tab stands beside it, and a note that is still there becomes the active one", async t => {
  const { app, leaf, vault, file, clock, open } = await openNote(t, "first\nbody\n");
  const note = vault.getFileByPath("b.md"), opened = [];
  await leaf.openFile(note);
  const other = await open("tab", note);
  await open("tab");
  app.workspace.on("file-open", shown => opened.push(shown?.path ?? null));
  await vault.delete(file);
  await clock.advance(0);
  assert.deepEqual(other.parent.children.map(tab => tab.view.file?.path), ["b.md"]);
  assert.deepEqual(opened, ["b.md"]);
});

for (const [what, leave, left] of [
  ["closes", leaf => leaf.detach(), []],
  ["opens another note", (leaf, other) => leaf.openFile(other), ["b.md"]],
]) {
  test("a note that is deleted while its tab " + what + " changes nothing about that", async t => {
    const { app, leaf, view, vault, file, clock } = await openNote(t, "first\nbody\n");
    const saved = Promise.withResolvers();
    view.app = Object.create(app, { vault: { value: Object.create(vault, { modify: { value: () => saved.promise } }) } });
    view.editor.setValue("typed");
    const leaving = leave(leaf, vault.getFileByPath("b.md"));
    await vault.delete(file);
    saved.resolve();
    await leaving;
    await app.workspace.idle();
    await clock.advance(0);
    assert.deepEqual(app.workspace.getLeavesOfType("markdown").map(item => item.view.file.path), left);
  });
}

for (const eol of ["\n", "\r\n"]) {
  test("a dirty first line and an external last line survive a guarded save with " + (eol === "\n" ? "LF" : "CRLF"), async t => {
    const before = ["甲", "乙", "丙", "丁", ""].join(eol);
    const outside = before.replace("丁", "外部修改");
    const { app, view, file, disk, clock, saveOpenNote } = await openNote(t, before);
    view.editor.replaceRange("草稿", { line: 0, ch: 1 });
    disk.outside.write(file.path, outside);
    assert.equal(await saveOpenNote(app, file), "changed");
    assert.equal(disk.text(file.path), outside);
    await clock.advance(WATCH_DELAY_MS);
    assert.equal(view.lastSavedData, outside);
    assert.equal(view.getViewData(), "甲草稿\n乙\n丙\n外部修改\n");
    assert.equal(await saveOpenNote(app, file), "saved");
    assert.equal(disk.text(file.path), outside.replace("甲", "甲草稿"));
  });
}

test("a failed merge keeps the original base so the guard still refuses the draft", async t => {
  const before = "first\r\nbody\r\n";
  const { app, view, file, disk, clock, saveOpenNote } = await openNote(t, before);
  view.editor.setValue("mine\nbody\n");
  disk.outside.write(file.path, "theirs\r\nbody\r\n");
  await assert.rejects(clock.advance(WATCH_DELAY_MS), /Overlapping edits/);
  assert.equal(view.lastSavedData, before);
  assert.equal(view.getViewData(), "mine\nbody\n");
  assert.equal(await saveOpenNote(app, file), "changed");
  assert.equal(disk.text(file.path), "theirs\r\nbody\r\n");
});

test("a note that was empty is not merged: a text from outside takes the place of what was typed", async t => {
  const { view, file, disk, clock } = await openNote(t, "");
  view.editor.setValue("mine");
  disk.outside.write(file.path, "theirs");
  await clock.advance(WATCH_DELAY_MS);
  assert.equal(view.getViewData(), "theirs");
  assert.equal(view.lastSavedData, "theirs");
});

test("a change of line endings alone does not conflict with typing at the end of the file", async t => {
  const { view, file, disk, clock } = await openNote(t, "first\r\nbody");
  view.editor.replaceRange("!", { line: 1, ch: 4 });
  disk.outside.write(file.path, "first\nbody");
  await clock.advance(WATCH_DELAY_MS);
  assert.equal(view.lastSavedData, "first\nbody");
  assert.equal(view.getViewData(), "first\nbody!");
});

test("an external change rebases a disjoint dirty edit; the real guard refuses a stale base", async t => {
  const { app, view, vault, file, disk, clock, notices, saveOpenNote } = await openNote(t, "first\nbody\n");
  view.editor.replaceRange("mine", { line: 1, ch: 4 });
  disk.outside.write(file.path, "second\nbody\n");
  assert.equal(await saveOpenNote(app, file), "changed");
  assert.equal(disk.text(file.path), "second\nbody\n");
  assert.equal(view.getViewData(), "first\nbodymine\n");
  assert.equal(view.dirty, true);
  await clock.advance(WATCH_DELAY_MS);
  assert.equal(view.lastSavedData, "second\nbody\n");
  assert.equal(view.getViewData(), "second\nbodymine\n");
  assert.equal(notices.length, 1);
  assert.equal(await saveOpenNote(app, file), "saved");
  assert.equal(view.dirty, false);
  assert.equal(await vault.read(file), "second\nbodymine\n");
});
