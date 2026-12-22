"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { saveOpenNote } = require("../../orbit-core/storage/open-editor");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");
const { NoteHost, wait } = require("./note-view.cjs");

const HOST = new Proxy({ Platform: {}, setIcon() {}, parseYaml: () => ({}), normalizePath: value => value }, { get: (target, key) => (key in target ? target[key] : class {}) });
const SyncPlugin = (loaded => loaded.default || loaded)(loadLocal(path.resolve(__dirname, "../src/plugin.js"), HOST));
const PAGE = "notes/page.md", TEXT = "初稿。\n\n第二段。\n", TYPED = "成员输入。\n";

async function note(t, { text = TEXT, mode = "source", engine = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-note-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "notes"));
  fs.writeFileSync(path.join(root, PAGE), text);
  const host = new NoteHost(root), plugin = Object.assign(host.plugin(SyncPlugin), { engine });
  return {
    host, plugin, view: await host.show(PAGE, mode), file: host.file(PAGE),
    disk: () => fs.readFileSync(path.join(root, PAGE), "utf8"),
    outside: async change => { fs.writeFileSync(path.join(root, PAGE), change(fs.readFileSync(path.join(root, PAGE), "utf8"))); await host.noticed(); },
    edit: change => host.vault.process(host.file(PAGE), change),
  };
}
const approve = text => text.replace("初稿。", "定稿。");
const BOTH = approve(TEXT) + TYPED;

test("saving an open note for a plugin keeps the edit another plugin queues at the same time", async t => {
  const at = await note(t);
  at.view.type(TYPED);
  const flush = saveOpenNote(at.plugin.app, at.file), edited = at.edit(approve);
  await Promise.all([flush, edited]);
  await at.host.loaded();
  assert.equal(at.disk(), BOTH);
  assert.equal(at.view.getViewData(), BOTH);
});

test("a plugin that edits the merged note on its modify event keeps that edit", async t => {
  const at = await note(t);
  at.view.type(TYPED);
  let next, read;
  const ref = at.host.vault.on("modify", () => {
    at.host.vault.offref(ref);
    next = at.edit(text => { read = text; return text.replace("第二段。", "第二段，新内容。"); });
  });
  await at.plugin.writeThroughEditor(at.view, BOTH, TEXT + TYPED);
  await next;
  await at.host.loaded();
  assert.equal(read, BOTH);
  assert.equal(at.disk(), BOTH.replace("第二段。", "第二段，新内容。"));
  assert.equal(at.view.getViewData(), at.disk());
});

test("Obsidian's own save and another plugin's edit in the same moment both stay, whichever of them is first in the file queue", async t => {
  for (const [order, start] of Object.entries({
    "the edit waits in the queue when the save starts": at => { const edited = at.edit(approve); return [edited, at.view.save()]; },
    "the edit joins the queue while the save waits": at => { const free = at.host.hold(), saved = at.view.save(), edited = at.edit(approve); void free(); return [saved, edited]; },
    "the edit comes after the save": at => { const saved = at.view.save(); return [saved, saved.then(() => at.edit(approve))]; },
  })) {
    const at = await note(t);
    at.view.type(TYPED);
    await Promise.all(start(at));
    await at.host.loaded();
    assert.equal(at.disk(), BOTH, order);
    assert.equal(at.view.getViewData(), BOTH, order);
    assert.equal(at.view.saving || at.view.dirty, false, `${order}: nothing is left to save`);
  }
});

test("unsaved typing and a change from outside meet in the note without Obsidian's own merge, which drops typing whose place has moved", async t => {
  const at = await note(t), above = "外部加入的一段。".repeat(100) + "\n\n";
  at.host.fuzzyMerge = (base, ours, theirs) => theirs;
  at.view.type(TYPED);
  await at.outside(text => above + approve(text));
  assert.equal(at.view.getViewData(), above + BOTH);
  assert.equal(at.disk(), above + BOTH);
  assert.deepEqual(at.view.undoSteps, [TEXT], "only the typing can be undone");
});

test("closing a note while another plugin writes it keeps both texts", async t => {
  const at = await note(t);
  at.view.type(TYPED);
  const free = at.host.hold(), edited = at.edit(approve), closed = at.view.open(null);
  at.host.views.length = 0;
  void free();
  await Promise.all([edited, closed]);
  assert.equal(at.disk(), BOTH);
});

test("a save that fails keeps the text as unsaved in the editor, and the next commit step saves it", async t => {
  const at = await note(t), { process } = at.host.vault;
  at.host.vault.process = async (file, change) => { change(at.disk()); throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); };
  at.view.type(TYPED);
  await assert.rejects(at.view.save(), { code: "EBUSY" });
  assert.deepEqual([at.disk(), at.view.getViewData(), at.view.lastSavedData, at.view.dirty], [TEXT, TEXT + TYPED, TEXT, true]);
  await at.plugin.saveEditors();
  assert.equal(at.view.dirty, true, "a commit step that fails to save changes nothing either");
  at.host.vault.process = process;
  await at.outside(approve);
  await at.plugin.saveEditors();
  assert.deepEqual([at.disk(), at.view.getViewData(), at.view.dirty], [BOTH, BOTH, false]);
});

test("the commit step brings typed text and a newer file together, and leaves a pane alone in which nothing was typed", async t => {
  const at = await note(t), untouched = await at.host.show(PAGE, "source");
  at.view.type(TYPED);
  untouched.source = TEXT;
  fs.writeFileSync(path.join(at.host.root, PAGE), approve(TEXT));
  await at.plugin.saveEditors();
  assert.equal(at.disk(), BOTH);
  assert.equal(at.view.getViewData(), BOTH);
  untouched.source = "旧内容。\n";
  await at.plugin.saveEditors();
  assert.equal(at.disk(), BOTH, "an old buffer is no typing");
});

test("while an input method composes, the file takes both texts and the editor follows once the composition has ended", async t => {
  const at = await note(t);
  at.view.type("pin");
  at.view.editor.cm.composing = true;
  await at.outside(approve);
  assert.equal(at.view.getViewData(), `${TEXT}pin`, "the composition is not disturbed");
  assert.equal(at.disk(), `${approve(TEXT)}pin`);
  at.view.editor.cm.composing = false;
  at.view.source = `${TEXT}拼`;
  at.view.requestSave();
  await at.view.autosave();
  assert.equal(at.disk(), `${approve(TEXT)}拼`);
  assert.equal(at.view.getViewData(), at.disk());
});

test("an editor that refuses the merged text keeps its own, and takes the file in at a later commit step", async t => {
  const at = await note(t);
  at.view.type(TYPED);
  at.view.refuses = true;
  await at.outside(approve);
  assert.deepEqual([at.disk(), at.view.getViewData()], [BOTH, TEXT + TYPED]);
  at.view.refuses = false;
  await at.plugin.saveEditors();
  assert.deepEqual([at.disk(), at.view.getViewData()], [BOTH, BOTH]);
});

test("every pane of a note takes a change in once, also when the typing in one of them has not reached the others yet", async t => {
  for (const pause of [0, 20]) {
    const at = await note(t), other = await at.host.show(PAGE, "source"), reading = await at.host.show(PAGE, "preview");
    at.view.type(TYPED);
    await wait(pause);
    await at.outside(approve);
    await wait(20);
    for (const view of [at.view, other, reading]) assert.equal(view.getViewData(), BOTH);
    assert.equal(at.disk(), BOTH);
    await Promise.all([other.open(null), reading.open(null), at.view.open(null)]);
    assert.equal(at.disk(), BOTH);
  }
});

test("typing in one pane is not lost when another pane of the note saves, merges or opens before Obsidian has copied it over", async t => {
  const at = await note(t), other = await at.host.show(PAGE, "source"), more = "另一窗格的输入。\n";
  at.view.type(TYPED);
  await wait(20);
  other.type(more);
  const saved = at.view.save();
  await at.outside(approve);
  await saved;
  await wait(20);
  assert.equal(at.disk(), BOTH + more);
  for (const view of [at.view, other]) assert.equal(view.getViewData(), BOTH + more);
  other.type("又一句。\n");
  const opened = await at.host.show(PAGE, "source");
  assert.equal(opened.getViewData(), `${BOTH}${more}又一句。\n`, "a pane that opens now starts from what is typed in the others");
  opened.type("新窗格。\n");
  await wait(20);
  for (const view of [at.view, other, opened]) assert.equal(view.getViewData(), `${BOTH}${more}又一句。\n新窗格。\n`);
});

test("a note with Windows line ends and a byte-order mark keeps them, and closing it untouched writes nothing", async t => {
  const windows = text => `\uFEFF${text.replace(/\n/g, "\r\n")}`, at = await note(t, { text: windows(TEXT) });
  let writes = 0;
  at.host.vault.on("modify", () => { writes += 1; });
  await at.view.open(null);
  assert.deepEqual([writes, at.disk()], [0, windows(TEXT)]);
  await at.view.open(at.file);
  at.view.type(TYPED);
  await at.edit(approve);
  await at.view.save();
  assert.equal(at.disk(), windows(BOTH));
  assert.equal(at.view.getViewData(), BOTH);
});

test("a note that vanished from the disk keeps the text being typed, and one deleted in Obsidian stays deleted", async t => {
  const gone = await note(t), deleted = await note(t);
  for (const at of [gone, deleted]) { at.view.type(TYPED); fs.rmSync(path.join(at.host.root, PAGE)); }
  await gone.view.save();
  assert.equal(gone.disk(), TEXT + TYPED);
  assert.equal(gone.view.dirty, false);
  const free = deleted.host.hold(), saved = deleted.view.save();
  deleted.file.deleted = true;
  void free();
  await saved;
  assert.equal(fs.existsSync(path.join(deleted.host.root, PAGE)), false);
});

test("where typing and a change from outside meet in one passage the typing stays, and the other version is kept on this device only", async t => {
  const s = scratchRepos("orbit-note-clash-");
  t.after(() => s.cleanup());
  const kept = [], engine = engineFor(s, s.bob, { hooks: { privateFolder: () => "私有", onEditorKept: item => kept.push(item) } });
  await engine.cycle("manual");
  for (const p of ["notes/a.md", "私有/日记.md"]) {
    s.write(s.bob, p, "第一段。\n");
    const host = new NoteHost(s.bob);
    Object.assign(host.plugin(SyncPlugin), { engine });
    const view = await host.show(p, "source");
    view.dispatch({ changes: { from: 0, to: 3, insert: "成员改写" }, userEvent: "input" });
    fs.writeFileSync(path.join(s.bob, p), "程序改写。\n");
    await host.noticed();
    await engine.idle();
    assert.equal(view.getViewData(), "成员改写。\n");
    assert.equal(s.read(s.bob, p), "成员改写。\n");
    assert.equal(s.read(s.bob, `${kept.at(-1).folder}/${p}`), "程序改写。\n");
    assert.equal(kept.at(-1).path, p);
  }
  await engine.cycle("change");
  const team = s.git(s.remote, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "collab").split("\n");
  assert.deepEqual(team.filter(p => /conflict|私有/.test(p)), []);
});

test("once Orbit Sync is off, Obsidian saves and reloads its notes with its own functions again", async t => {
  const at = await note(t), own = Object.getPrototypeOf(at.host.View.prototype);
  assert.notEqual(at.view.writeData, own.writeData);
  at.host.release();
  assert.equal(at.view.writeData, own.writeData);
  assert.equal(at.view.loadFileInternal, own.loadFileInternal);
  at.view.type(TYPED);
  await at.view.save();
  assert.equal(at.disk(), TEXT + TYPED);
});
