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
  const host = createObsidian({ files: { "a.md": text } });
  t.after(() => host.dispose());
  const { app, vault, disk, clock, notices } = await host.start();
  const file = vault.getFileByPath("a.md");
  const leaf = app.workspace.getLeaf(false);
  await leaf.openFile(file);
  const { view } = leaf;
  const { saveOpenNote } = host.sandbox().source("orbit-core/storage/open-editor.js");
  return { app, view, vault, file, disk, clock, notices, saveOpenNote };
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

for (const before of ["first\r\nbody\r\n", ""]) {
  test("a failed merge keeps the " + (before ? "original" : "empty") + " base so the guard still refuses the draft", async t => {
    const { app, view, file, disk, clock, saveOpenNote } = await openNote(t, before);
    view.editor.setValue("mine\nbody\n");
    disk.outside.write(file.path, "theirs\r\nbody\r\n");
    await assert.rejects(clock.advance(WATCH_DELAY_MS), /Overlapping edits/);
    assert.equal(view.lastSavedData, before);
    assert.equal(view.getViewData(), "mine\nbody\n");
    assert.equal(await saveOpenNote(app, file), "changed");
    assert.equal(disk.text(file.path), "theirs\r\nbody\r\n");
  });
}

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
