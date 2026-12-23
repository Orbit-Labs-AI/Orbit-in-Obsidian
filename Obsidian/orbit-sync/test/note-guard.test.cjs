"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { saveOpenNote } = require("../../orbit-core/storage/open-editor");
const { execFile } = require("node:child_process");
const { SyncEngine } = require("../src/engine");
const { createGit } = require("../src/git");
const { environmentWithoutGit } = require("../../orbit-testkit/quiet-git.cjs");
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
    outside: async change => { await host.vault.adapter.queue(async () => fs.writeFileSync(path.join(root, PAGE), change(fs.readFileSync(path.join(root, PAGE), "utf8")))); await host.noticed(); },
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
  await at.edit(approve);
  let next, read;
  const ref = at.host.vault.on("modify", () => {
    at.host.vault.offref(ref);
    next = at.edit(text => { read = text; return text.replace("第二段。", "第二段，新内容。"); });
  });
  await at.view.save();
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
  assert.equal(untouched.getViewData(), BOTH, "it follows the file");
});

test("a pane that still shows an old text when Orbit Sync starts takes the file in instead of sending the old text back", async t => {
  const at = await note(t), typing = await at.host.show(PAGE, "source");
  at.host.release();
  Object.assign(at.view, { source: "旧内容。\n", data: "旧内容。\n" });
  typing.type(TYPED);
  await wait(20);
  Object.assign(at.view, { source: "旧内容。\n", data: "旧内容。\n" });
  at.host.release = at.plugin.guardNotes(at.host.View);
  await at.plugin.saveEditors();
  assert.equal(at.disk(), TEXT + TYPED);
  for (const view of [at.view, typing]) assert.equal(view.getViewData(), TEXT + TYPED);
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

const crlf = text => `\uFEFF${text.replace(/\n/g, "\r\n")}`, busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
const every = (views, text, message) => { for (const view of views) assert.equal(view.getViewData().replace(/\r\n/g, "\n"), text, message); };
const retype = (view, before, insert) => { const from = view.getViewData().indexOf(before); assert.ok(from >= 0); view.dispatch({ changes: { from, to: from + before.length, insert }, userEvent: "input" }); };
function records({ fails = 0 } = {}) {
  const list = [];
  let left = fails;
  return {
    list, locate: async () => {}, heldConflicts: {
      open: async (p, disputes) => { if (left-- > 0) throw busy(); return disputes.map(({ conflict, other }) => list.push({ path: p, ours: conflict.ours.trim(), theirs: conflict.theirs.trim(), other, state: "open" }) - 1).map(String); },
      close: async (ids, lasting) => { for (const id of ids) list[id].state = lasting.has(id) ? "lasting" : "over"; },
    },
  };
}

test("a note with Windows line ends in several panes keeps what was typed last, at once and when another program writes", async t => {
  const at = await note(t, { text: crlf(TEXT) }), reading = await at.host.show(PAGE, "preview"), last = await at.host.show(PAGE, "source");
  last.type(TYPED);
  await last.save();
  assert.equal(at.disk(), crlf(TEXT + TYPED));
  last.type("🌿\n");
  await at.outside(text => text.replace("初稿。", "定稿。"));
  assert.equal(at.disk(), crlf(`${BOTH}🌿\n`));
  every([at.view, reading, last], `${BOTH}🌿\n`);
});

test("typing that begins while Obsidian reads a changed note is merged with the change, and nothing of it is dropped", async t => {
  const at = await note(t), above = "外部加入的一段。".repeat(100) + "\n\n", free = at.host.hold();
  at.host.fuzzyMerge = (base, ours, theirs) => theirs;
  fs.writeFileSync(path.join(at.host.root, PAGE), above + TEXT);
  at.host.emit(at.file, above + TEXT);
  at.view.type(TYPED);
  await free();
  await at.host.noticed();
  assert.equal(at.disk(), above + TEXT + TYPED);
  every([at.view], above + TEXT + TYPED);
});

for (const [who, save] of Object.entries({ "another plugin": at => saveOpenNote(at.plugin.app, at.file), "the commit step": at => at.plugin.saveEditors() })) {
  test(`a draft stays when the write that ${who} asked for fails and the member has already opened another note in the same tab`, async t => {
    const at = await note(t), other = "notes/other.md", { process } = at.host.vault;
    fs.writeFileSync(path.join(at.host.root, other), "次稿。\n");
    let reached, fail;
    const writing = new Promise(resolve => { reached = resolve; }), failing = new Promise(resolve => { fail = resolve; });
    at.host.vault.process = (file, change) => at.host.vault.adapter.queue(async () => { at.host.vault.process = process; change(at.disk()); reached(); await failing; throw busy(); });
    at.view.type(TYPED);
    const saving = Promise.resolve(save(at)).catch(() => {});
    await writing;
    const opening = at.view.open(at.host.file(other));
    fail();
    await Promise.all([saving, opening]);
    assert.equal(at.disk(), TEXT + TYPED);
    assert.equal(at.view.getViewData(), "次稿。\n");
  });
}

test("where typing meets another version, that version is on record before the note changes; while it cannot be recorded, the file and the typing both stay", async t => {
  for (const [other, theirs] of [["程序改写。\n\n第二段。\n", "程序改写。"], ["第二段。\n", ""]]) {
    const engine = records({ fails: 1 }), at = await note(t, { engine });
    retype(at.view, "初稿。", "成员改写。");
    const mine = at.view.getViewData();
    await at.outside(() => other);
    assert.deepEqual([at.disk(), at.view.getViewData(), at.view.dirty, engine.list], [other, mine, true, []], "nothing is replaced");
    const { process } = at.host.vault;
    at.host.vault.process = (file, change) => process(file, raw => { const next = change(raw); if (next !== raw) assert.deepEqual(engine.list.map(item => [item.theirs, item.other]), [[theirs, other]], "recorded first"); return next; });
    await at.view.save();
    assert.equal(at.disk(), mine);
    assert.deepEqual(engine.list.map(({ path: p, ours, theirs: text, state }) => [p, ours, text, state]), [[PAGE, "成员改写。", theirs, "lasting"]]);
    await at.plugin.saveEditors();
    assert.equal(engine.list.length, 1, "one dispute, one record");
  }
});

test("where no Git repository can be used, typing that meets another version is saved, and that version goes to File recovery with one notice", async t => {
  const env = { ...environmentWithoutGit(), GIT_CEILING_DIRECTORIES: os.tmpdir() }, theirs = TEXT.replace("初稿。", "程序改写。"), mine = TEXT.replace("初稿。", "成员改写。");
  for (const binary of ["git", "no-such-git"]) {
    const at = await note(t), recovered = [], told = [];
    Object.assign(at.plugin, { engine: new SyncEngine({ git: createGit({ execFile, cwd: at.host.root, binary, env }), fs: fs.promises, root: at.host.root }), tellKept: (...args) => told.push(args) });
    at.plugin.app.fileManager = { ...at.plugin.app.fileManager, storeTextFileBackup: (p, text) => { recovered.push([p, text]); } };
    retype(at.view, "初稿。", "成员改写。");
    await at.outside(() => theirs);
    await at.view.save();
    assert.deepEqual([at.disk(), at.view.getViewData(), at.view.dirty], [mine, mine, false], binary);
    assert.deepEqual([recovered, told], [[[PAGE, theirs]], [[PAGE]]]);
  }
});

test("two places with the same words in dispute are two records, and a dispute that ends while it is recorded leaves none", async t => {
  const text = "# 一\n\n待定。\n\n# 二\n\n待定。\n", engine = records(), at = await note(t, { text, engine });
  at.view.dispatch({ changes: [{ from: 5, to: 8, insert: "同意。" }, { from: 15, to: 18, insert: "同意。" }], userEvent: "input" });
  await at.outside(() => text.replaceAll("待定。", "批准。"));
  assert.equal(at.disk(), text.replaceAll("待定。", "同意。"));
  assert.deepEqual(engine.list.map(item => [item.ours, item.theirs, item.state]), Array(2).fill(["同意。", "批准。", "lasting"]));
  const ended = records(), next = await note(t, { engine: ended }), { open } = ended.heldConflicts;
  ended.heldConflicts.open = async (...args) => { retype(next.view, "成员改写。", "程序改写。"); return open(...args); };
  retype(next.view, "初稿。", "成员改写。");
  await next.outside(raw => raw.replace("初稿。", "程序改写。"));
  assert.deepEqual([next.disk(), ended.list.map(item => item.state)], [TEXT.replace("初稿。", "程序改写。"), ["over"]]);
});

test("a pane that only shows a copy of what is typed in another one never takes a change from outside back", async t => {
  const at = await note(t), copy = await at.host.show(PAGE, "source");
  at.view.type("pin");
  at.view.editor.cm.composing = true;
  await at.outside(approve);
  assert.equal(copy.getViewData(), `${approve(TEXT)}pin`);
  at.view.type("yin");
  await wait(20);
  at.host.views.splice(at.host.views.indexOf(copy), 1);
  await copy.open(null);
  await at.host.loaded();
  assert.equal(at.disk(), `${approve(TEXT)}pinyin`);
  at.view.editor.cm.composing = false;
  await at.plugin.saveEditors();
  assert.equal(at.disk(), `${approve(TEXT)}pinyin`);
  every([at.view], at.disk());
});

test("a note edited in a card of a canvas is saved together with what reached the file meanwhile, and an open pane of the note keeps both", async t => {
  const at = await note(t), card = await at.host.card(PAGE);
  card.type(TYPED);
  await at.edit(approve);
  at.view.type("窗格的输入。\n");
  await wait(20);
  await card.save(card.text, true);
  await at.host.loaded(); await at.plugin.saveEditors(); await at.host.loaded();
  for (const words of ["定稿。", TYPED, "窗格的输入。"]) assert.equal(at.disk().split(words).length, 2, `${words} once in ${at.disk()}`);
  assert.equal(card.text, at.disk());
  every([at.view], at.disk());
  const { process } = at.host.vault, before = at.disk();
  at.host.vault.process = async () => { throw busy(); };
  card.type("卡片又一句。\n");
  await assert.rejects(card.save(card.text, true), { code: "EBUSY" });
  assert.equal(at.disk(), before);
  at.host.vault.process = process;
  await at.edit(text => text.replace("第二段。", "第二段，新内容。"));
  await card.save(card.text, true);
  assert.equal(at.disk(), `${before.replace("第二段。", "第二段，新内容。")}卡片又一句。\n`);
});

for (const [part, subpath] of [["the whole note", ""], ["one section", "#乙"]]) {
  test(`a card that shows ${part} takes in what a pane wrote there while the card had unsaved words`, async t => {
    const at = await note(t, { text: "# 甲\n\n第一段。\n\n# 乙\n\n第二段。\n\n# 丙\n\n第三段。\n" }), card = await at.host.card(PAGE, subpath);
    void card.save(card.text.replace("第二段。", "第二段。\n\n卡片的输入。"));
    at.view.type("窗格的输入。", at.view.getViewData().indexOf("第二段。"));
    await wait(20);
    await at.view.save();
    await at.host.loaded();
    await card.save(card.text, true);
    await at.host.loaded();
    const whole = "# 甲\n\n第一段。\n\n# 乙\n\n窗格的输入。第二段。\n\n卡片的输入。\n\n# 丙\n\n第三段。\n";
    assert.equal(at.disk(), whole);
    assert.deepEqual([card.data, card.text], [whole, subpath ? "\n窗格的输入。第二段。\n\n卡片的输入。\n\n" : whole]);
    void card.save(card.text.replace("卡片的输入。", "卡片又输入。"));
    await card.save(card.text, true);
    assert.equal(at.disk(), whole.replace("卡片的输入。", "卡片又输入。"));
  });
}

for (const closed of [false, true]) {
  test(`words typed in a card whose save could not read the note reach it with the next commit step${closed ? ", also when the canvas is closed by then" : ""}`, async t => {
    let asked = 0;
    const at = await note(t, { engine: { markDirty: () => { asked += 1; } } }), card = await at.host.card(PAGE), { process } = at.host.vault;
    at.host.views.length = 0;
    card.type(TYPED);
    at.host.vault.process = async () => { throw busy(); };
    await assert.rejects(card.save(card.text, true), { code: "EBUSY" });
    assert.equal(asked, 1, "a commit step is asked for");
    assert.deepEqual(await at.plugin.saveEditors(), { saved: [], failed: [PAGE] }, "and learns that this note is not saved");
    at.host.vault.process = process;
    if (closed) card.close();
    assert.deepEqual(await at.plugin.saveEditors(), { saved: [PAGE], failed: [] });
    assert.equal(at.disk(), TEXT + TYPED);
    assert.deepEqual(await at.plugin.saveEditors(), { saved: [], failed: [] }, "it is done");
    if (!closed) assert.deepEqual([card.dirty, card.text], [false, TEXT + TYPED]);
  });
}

test("words typed in a card whose save failed go along when the team renames the note before the next try, also when the canvas is closed by then", async t => {
  const at = await note(t), moved = "notes/moved.md", card = await at.host.card(PAGE), { notes } = at.plugin, { process } = at.host.vault, inVault = p => path.join(at.host.root, p);
  at.host.views.length = 0;
  card.type(TYPED);
  at.host.vault.process = async () => { throw busy(); };
  await assert.rejects(card.save(card.text, true), { code: "EBUSY" });
  at.host.vault.process = process;
  card.close();
  notes.expect(new Map([[PAGE, moved]]));
  fs.renameSync(inVault(PAGE), inVault(moved));
  assert.deepEqual(await notes.settle(), [{ path: PAGE, to: moved }]);
  assert.equal(fs.readFileSync(inVault(moved), "utf8"), TEXT + TYPED);
  assert.deepEqual([await at.plugin.saveEditors(), fs.existsSync(inVault(PAGE))], [{ saved: [], failed: [] }, false]);
});

test("a tab stays open with its words while the new page of its renamed note is locked, and goes along at the next commit step", async t => {
  const at = await note(t), moved = "notes/moved.md", { notes } = at.plugin, { process } = at.host.vault, inVault = p => path.join(at.host.root, p);
  at.view.cursor = TEXT.indexOf("第二段") + "第二段".length;
  at.view.typeOn("，改名前");
  notes.expect(new Map([[PAGE, moved]]));
  fs.renameSync(inVault(PAGE), inVault(moved));
  at.host.vault.process = (file, edit) => (file.path === moved ? Promise.reject(busy()) : process(file, edit));
  await at.host.noticedRemoval(PAGE);
  assert.deepEqual(await notes.settle(), [{ path: PAGE, failed: true }]);
  assert.equal(at.view.file?.path, PAGE, "the tab is still there");
  at.view.typeOn("，等待时");
  at.host.vault.process = process;
  assert.deepEqual(await at.plugin.saveEditors(), { saved: [PAGE], failed: [] });
  await wait(20);
  const whole = TEXT.replace("第二段", "第二段，改名前，等待时");
  assert.deepEqual([at.view.file?.path, at.view.getViewData(), fs.readFileSync(inVault(moved), "utf8")], [moved, whole, whole]);
});

test("a save that waits while the note is renamed goes to its new name, and never into a note that took the old one", async t => {
  const at = await note(t), moved = "notes/moved.md", free = at.host.hold();
  at.view.type(TYPED);
  const renamed = at.host.rename(PAGE, moved), taken = renamed.then(() => fs.writeFileSync(path.join(at.host.root, PAGE), "另一篇新笔记。\n")), saved = at.view.save();
  await free();
  await Promise.all([renamed, taken, saved]);
  await at.host.noticed();
  assert.equal(fs.readFileSync(path.join(at.host.root, moved), "utf8"), TEXT + TYPED);
  assert.equal(at.disk(), "另一篇新笔记。\n");
});

test("a write that was cut short is no deletion: the note comes back whole with the next save, and no pane shows the rest as the note", async t => {
  const at = await note(t), other = await at.host.show(PAGE, "source"), { process } = at.host.vault;
  at.view.type(TYPED);
  at.host.vault.process = (file, change) => at.host.vault.adapter.queue(async () => {
    at.host.vault.process = process;
    const next = change(at.disk());
    fs.writeFileSync(path.join(at.host.root, PAGE), Buffer.from(next).subarray(0, 10));
    await at.host.reconcile(PAGE);
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
  await assert.rejects(at.view.save(), { code: "ENOSPC" });
  await at.host.loaded(); await wait(20);
  every([at.view, other], TEXT + TYPED);
  assert.deepEqual([(await at.plugin.saveEditors()).failed, at.disk()], [[], TEXT + TYPED]);
  let tries = 0;
  at.host.vault.process = (file, change) => at.host.vault.adapter.queue(async () => {
    const next = change(at.disk());
    if (next === at.disk()) return next;
    fs.writeFileSync(path.join(at.host.root, PAGE), String(tries += 1).slice(0, 0));
    await at.host.reconcile(PAGE);
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
  at.view.type("又一句。\n");
  assert.deepEqual(await at.plugin.saveEditors(), { saved: [], failed: [PAGE] }, "the commit step learns that this note is not whole");
  await wait(50);
  assert.ok(tries <= 3, `a full disk is not tried again and again: ${tries} times`);
  at.host.vault.process = process;
  await at.plugin.saveEditors();
  assert.equal(at.disk(), `${TEXT}${TYPED}又一句。\n`);
});

test("a note that a pull renames while Obsidian saves it takes the typing along, and its tab opens the new page once the save has ended", async t => {
  const at = await note(t), moved = "notes/moved.md";
  at.plugin.notes.expect(new Map([[PAGE, moved]]));
  fs.renameSync(path.join(at.host.root, PAGE), path.join(at.host.root, moved));
  at.view.type(TYPED);
  await at.view.save();
  assert.deepEqual(await at.plugin.notes.settle(), [{ path: PAGE, to: moved }]);
  await wait(20);
  assert.deepEqual([at.view.saving, at.view.file.path, at.view.getViewData()], [false, moved, TEXT + TYPED]);
  assert.deepEqual([fs.readFileSync(path.join(at.host.root, moved), "utf8"), fs.existsSync(path.join(at.host.root, PAGE))], [TEXT + TYPED, false]);
});

test("a tab on its way to the new page takes along what is typed until it is there, also when the next pull begins meanwhile", async t => {
  const at = await note(t), moved = "notes/moved.md", later = "又一句。\n", last = "最后一句。\n", { notes } = at.plugin, { process } = at.host.vault;
  let saved = null, asked = 0;
  at.host.vault.process = async (file, change) => {
    if (saved && file === at.file && ++asked === 1) { notes.expect(new Map()); file.deleted = true; at.view.type(last); }
    if (asked > 50) throw new Error("the tab asks for its old page for ever");
    const text = await process(file, change);
    if (file.path === moved && !saved) { at.view.type(later); saved = at.view.save(); }
    return text;
  };
  notes.expect(new Map([[PAGE, moved]]));
  fs.renameSync(path.join(at.host.root, PAGE), path.join(at.host.root, moved));
  at.view.type(TYPED);
  await notes.settle();
  for (let i = 0; i < 200 && at.view.file.path !== moved; i++) await wait(5);
  await at.plugin.saveEditors();
  const whole = TEXT + TYPED + later + last;
  assert.deepEqual([at.view.file.path, at.view.getViewData(), fs.readFileSync(path.join(at.host.root, moved), "utf8")], [moved, whole, whole]);
  assert.ok(asked <= 2, `the old page was asked for ${asked} times`);
});

test("a tab goes on to the next note when its note is deleted while Obsidian's save of it still waits", async t => {
  const at = await note(t), next = "notes/next.md", { process } = at.host.vault, { leaf } = at.view;
  let reads = 0;
  fs.writeFileSync(path.join(at.host.root, next), "下一篇。\n");
  at.host.vault.process = (...args) => { if (++reads > 100) leaf.working = false; return process(...args); };
  at.view.type(TYPED);
  const free = at.host.hold(), saved = at.view.save();
  fs.unlinkSync(path.join(at.host.root, PAGE));
  at.file.deleted = true;
  const opened = leaf.openFile(at.host.file(next));
  await free();
  await Promise.all([saved, opened]);
  assert.ok(reads < 5, `the deleted note was read ${reads} times, until the test let the tab go`);
  assert.deepEqual([at.view.file.path, at.view.getViewData(), fs.existsSync(path.join(at.host.root, PAGE))], [next, "下一篇。\n", false]);
});

test("typing that is saved at once stays when the pane switches to Reading view before Obsidian has taken it over", async t => {
  for (const save of [at => at.plugin.saveEditors(), at => saveOpenNote(at.plugin.app, at.file)]) {
    const at = await note(t);
    at.view.type(TYPED);
    await save(at);
    await at.view.setMode("preview");
    assert.equal(at.view.getViewData(), TEXT + TYPED);
    await at.view.save(); await at.plugin.saveEditors();
    assert.equal(at.disk(), TEXT + TYPED);
  }
});

test("what arrives while a member looks at Reading view cannot be undone in the editor afterwards, only what the member typed", async t => {
  const at = await note(t);
  at.view.type(TYPED);
  await at.view.leaf.toggleMode();
  await at.outside(approve);
  await at.view.leaf.toggleMode();
  assert.deepEqual([at.disk(), at.view.getViewData(), at.view.undoSteps], [BOTH, BOTH, [TEXT]]);
});

test("a property that a member changes in Reading view is an undo step of its own in the editor, whether another change arrives before it or after it", async t => {
  const front = "---\nstatus: draft\n---\n", settle = text => text.replace("draft", "final");
  for (const isEarly of [true, false]) {
    const at = await note(t, { text: front + TEXT });
    at.view.type(TYPED);
    await at.view.leaf.toggleMode();
    if (isEarly) await at.outside(approve);
    const shown = at.view.getViewData();
    await at.view.saveFrontmatter(settle(shown));
    if (!isEarly) await at.outside(approve);
    await at.view.leaf.toggleMode();
    assert.deepEqual([at.disk(), at.view.getViewData()], Array(2).fill(settle(front) + BOTH));
    assert.deepEqual(at.view.undoSteps, [front + TEXT, front + BOTH]);
  }
});

test("what arrived in Reading view while Orbit Sync was off cannot be undone in the editor once Orbit Sync has met the note", async t => {
  const at = await note(t);
  await at.view.leaf.toggleMode();
  at.host.release();
  await at.outside(approve);
  await at.host.plugin(SyncPlugin).saveEditors();
  await at.view.leaf.toggleMode();
  assert.deepEqual([at.view.getViewData(), at.view.undoSteps], [approve(TEXT), []]);
});

test("an undo right after Obsidian's save stays undone when another program writes", async t => {
  const at = await note(t);
  at.view.type(TYPED);
  await at.view.save();
  retype(at.view, TYPED, "");
  await at.outside(approve);
  assert.equal(at.disk(), approve(TEXT));
  every([at.view], approve(TEXT));
});

test("a note that vanished comes back in its folder with its own line ends", async t => {
  const at = await note(t, { text: crlf(TEXT) });
  at.view.type(TYPED);
  await at.view.save();
  at.view.type("又一句。\n");
  fs.rmSync(path.join(at.host.root, "notes"), { recursive: true });
  await at.view.save();
  assert.equal(at.disk(), crlf(`${TEXT}${TYPED}又一句。\n`));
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
