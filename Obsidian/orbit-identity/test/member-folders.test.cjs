"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createPageHost } = require("./helpers/page-host.cjs");

const MARKER = "orbit-member-folder.json", MAPS = "Agent/collaboration/member-folders", LINK = "Notes/Link.md";
const memberOf = (label, login = "alice") => "团队/成员与分工/" + label + " (@" + login + ")";
const weeklyOf = (label, login = "alice") => "团队/进展汇报/周报/" + label + " (@" + login + ")";
const mapOf = login => MAPS + "/" + login + ".json";
const linkTo = path => "[[" + path.replace(/\.md$/, "") + "]]";

async function open(t, files = {}) {
  const members = [{ id: "alice", label: "Alice Chen", aliases: ["阿青"] }, { id: "bob", label: "Builder", aliases: ["Old Bob"] }];
  const host = await createPageHost(t, { members, files });
  const { app, plugin, vault, fileManager, metadataCache, workspace, clock, disk, load } = host;
  const { MemberFolders } = load("orbit-collab-core/member-folders.js"), renames = [], rename = fileManager.renameFile.bind(fileManager);
  plugin.settings = load("orbit-identity/src/plugin.js").settingsFrom(null);
  vault.setConfig("alwaysUpdateLinks", true);
  fileManager.renameFile = (file, to) => { renames.push([file.path, to]); return rename(file, to); };
  const until = work => clock.until(work), folders = plugin.extension.memberFolders;
  return {
    ...host, members, folders, renames, until,
    service: plugin.workspaceService,
    ensure: login => until(folders.ensure(login)),
    preflight: (label, options) => until(folders.preflightAlias("alice", label, options)),
    changes: () => disk.log.filter(entry => entry.write).map(entry => entry.label),
    saved: login => JSON.parse(disk.text(mapOf(login))),
    indexed: () => until(metadataCache.flush()),
    restarted() {
      const again = new MemberFolders(plugin);
      plugin.register(() => again.dispose());
      return { ensure: login => until(again.ensure(login)) };
    },
    async show(path, mode = "source") {
      const leaf = workspace.getLeaf("tab");
      await until(leaf.openFile(vault.getFileByPath(path), { state: { mode, source: true } }));
      return leaf.view;
    },
    async showIn(type, View, path) {
      app.viewRegistry.registerView(type, leaf => new View(leaf));
      plugin.register(() => app.viewRegistry.unregisterView(type));
      const leaf = workspace.getLeaf("tab");
      await until(leaf.setViewState({ type, state: { file: path } }));
      return leaf.view;
    },
  };
}
function atTheNextWrite(vault, happen) {
  const process = vault.process.bind(vault);
  vault.process = (file, change) => { vault.process = process; happen(); return process(file, change); };
}

test("folder setup creates owned alias paths and agent board, never a task document", async t => {
  const f = await open(t), { disk } = f;
  f.vault.getName = () => "Fixture vault 中文";
  const paths = await f.ensure("alice");
  assert.equal(paths.memberFolder, "团队/成员与分工/Alice Chen (@alice)");
  assert.equal(paths.weeklyFolder, "团队/进展汇报/周报/Alice Chen (@alice)");
  assert.equal(paths.tasksPath, paths.memberFolder + "/任务与待办.md");
  assert.equal(disk.exists(paths.tasksPath), false);
  assert.ok(f.service.personalPaths.has(paths.tasksPath));
  const board = disk.text(paths.boardPath);
  assert.match(board, /\nOwner: alice\n/);
  assert.doesNotMatch(board, /orbit_kind|orbit_member|orbit_folder_token|origin: agent/);
  assert.ok(board.includes("obsidian://orbit-board?vault=" + encodeURIComponent("Fixture vault 中文") + "&member=alice&panel=tasks"));
  assert.ok(disk.exists(mapOf("alice")));
  const before = f.changes();
  assert.deepEqual(await f.restarted().ensure("alice"), paths);
  assert.deepEqual(f.changes(), before);
});

test("existing handwritten and equivalent-name folders are not adopted or overwritten", async t => {
  const note = memberOf("Alice Chen") + "/Handwritten.md";
  const f = await open(t, { [note]: "Keep me" });
  await assert.rejects(f.ensure("alice"), /never adopted/);
  assert.equal(f.disk.text(note), "Keep me");
  assert.equal(f.disk.exists(mapOf("alice")), false);
  const g = await open(t, { [memberOf("Alice Chen").toLowerCase() + "/"]: "" });
  await assert.rejects(g.ensure("alice"), /equivalent/);
  assert.deepEqual(g.renames, []);
});

test("recognized self-join creates folders automatically and leaves conflicts blocked", async t => {
  const f = await open(t), { plugin } = f, joined = [];
  plugin.journal.get = () => null;
  plugin.mutate = async (kind, id, patch) => { joined.push({ kind, id, patch }); };
  await f.until(plugin.extension.join());
  assert.deepEqual(joined, [{ kind: "member", id: "alice", patch: { label: "alice" } }]);
  assert.ok(f.disk.exists(memberOf("Alice Chen") + "/个人看板.md"));
  plugin.journal.get = () => ({ conflicts: { label: [{}] } });
  await f.until(plugin.extension.join());
  assert.match(plugin.folderError, /member-card conflicts/);
});

test("renaming a member folder saves what is typed in an open note, and never writes it over a version that reached the file a moment ago", async t => {
  const note = "Notes/Open.md", f = await open(t, { [note]: "Old line.\n" }), view = await f.show(note);
  view.editor.setValue("Old line, typed.\n");
  f.disk.outside.write(note, "Team line.\n");
  await assert.rejects(f.folders.settleEds("alice"), /This note changed a moment ago/);
  assert.equal(f.disk.text(note), "Team line.\n");
  f.disk.outside.write(note, "Old line.\n");
  await assert.rejects(f.folders.settleEds("alice"), { retryAfter: 2000 });
  assert.equal(f.disk.text(note), "Old line, typed.\n");
});

test("an equivalent alias keeps the exact spelling of both owned folders without a rename", async t => {
  const f = await open(t), old = await f.ensure("alice");
  f.vault.setConfig("alwaysUpdateLinks", false);
  for (const label of ["alice chen", "Ａｌｉｃｅ Chen"]) {
    await f.preflight(label, { live: false });
    await f.preflight(label);
    f.members[0].label = label;
    const again = await f.ensure("alice");
    assert.equal(again.memberFolder, old.memberFolder);
    assert.equal(again.weeklyFolder, old.weeklyFolder);
    assert.deepEqual(f.renames, []);
  }
  f.disk.outside.write(old.memberFolder + "/" + MARKER, "{}");
  await assert.rejects(f.preflight("alice chen"), /ownership cannot be proved/);
});

test("safe alias changes use Obsidian renameFile and preserve personal notes and task data", async t => {
  const f = await open(t), old = await f.ensure("alice"), { disk, service } = f;
  await f.vault.create(old.tasksPath, "Hand-edited task content");
  await f.indexed();
  await f.preflight("阿青 同学");
  f.members[0].label = "阿青 同学";
  const next = await f.ensure("alice");
  assert.deepEqual(f.renames, [[old.memberFolder, memberOf("阿青 同学")], [old.weeklyFolder, weeklyOf("阿青 同学")]]);
  assert.equal(disk.exists(old.memberFolder), false);
  assert.equal(disk.text(next.tasksPath), "Hand-edited task content");
  assert.equal(service.personalPaths.has(old.tasksPath), false);
  assert.ok(service.personalPaths.has(next.tasksPath));
  assert.ok(disk.text(next.boardPath).includes("&member=alice&panel=tasks"));
});

test("a new alias renames the member folder and finds the weekly folder that moved with it in the same try", async t => {
  for (const [weeklyFolder, before, after, renames] of [
    ["{member}/周报", "团队/Alice Chen (@alice)/周报", "团队/Alicia (@alice)/周报", 1],
    ["{member}/周报/{name}", "团队/Alice Chen (@alice)/周报/Alice Chen (@alice)", "团队/Alicia (@alice)/周报/Alicia (@alice)", 2],
  ]) {
    const f = await open(t);
    Object.assign(f.plugin.settings, { memberRoot: "团队", weeklyFolder });
    assert.equal((await f.ensure("alice")).weeklyFolder, before);
    await f.indexed();
    f.members[0].label = "Alicia";
    const done = await f.ensure("alice");
    assert.deepEqual([done.memberFolder, done.weeklyFolder, f.renames.length], ["团队/Alicia (@alice)", after, renames]);
    assert.deepEqual(f.saved("alice").folders, { member: { path: done.memberFolder, pending: null }, weekly: { path: after, pending: null } });
  }
});

test("an alias change saves a dirty second tab before retrying, never its stale copy or a hidden reading editor", async t => {
  const f = await open(t, { [LINK]: "Original" }), old = await f.ensure("alice"), { disk } = f;
  await f.vault.modify(f.fileAt(LINK), "Original " + linkTo(old.boardPath));
  await f.indexed();
  const reading = await f.show(old.boardPath, "preview"), board = disk.text(old.boardPath) + "\nPulled.\n";
  disk.outside.write(old.boardPath, board);
  await reading.loadFileInternal(reading.file, false);
  assert.notEqual(reading.editor.getValue(), board, "the hidden editor still holds the text from before the pull");
  const view = await f.show(LINK), draft = "Edited " + linkTo(old.boardPath);
  view.editor.setValue(draft);
  await assert.rejects(f.preflight("Next"), { retryAfter: 2000 });
  assert.equal(disk.text(LINK), draft);
  assert.equal(view.dirty, false);
  view.editor.setValue(draft + " again");
  disk.outside.write(LINK, "Another device");
  await assert.rejects(f.preflight("Next"), /changed a moment ago/);
  assert.equal(disk.text(LINK), "Another device");
  assert.equal(disk.text(old.boardPath), board);
  assert.deepEqual(f.renames, []);
});

test("a newly edited second pane blocks a rename at the final check, while an excluded pane is not saved", async t => {
  const other = "Private.md", f = await open(t, { [LINK]: "Original", [other]: "Private" }), old = await f.ensure("alice");
  f.service.scope.excludedFolders = [other];
  const hidden = await f.show(other), second = await f.show(LINK);
  hidden.editor.setValue("Draft");
  const { map } = await f.folders.readMap("alice", "alice");
  const pre = await f.until(f.folders.renamePreflight("alice", old.memberFolder, memberOf("New"), map, "member"));
  assert.doesNotThrow(pre.assertCurrent);
  second.editor.setValue("Changed");
  assert.throws(pre.assertCurrent, /unsaved/);
  assert.equal(f.disk.text(other), "Private");
  second.editor.setValue("Original");
  assert.doesNotThrow(pre.assertCurrent);
  f.metadataCache.trigger("resolved");
  assert.throws(pre.assertCurrent, /ownership changed/, "links that were indexed since the check may point into the folder");
});

test("renames stop for link configuration, unsaved editors, exclusions and protected linking notes, not open files", async t => {
  const f = await open(t, { [LINK]: "---\norbit_author: bob\norbit_permission: owner\n---\n" }), old = await f.ensure("alice");
  f.vault.setConfig("alwaysUpdateLinks", false);
  await assert.rejects(f.preflight("New"), /Automatically update/);
  f.vault.setConfig("alwaysUpdateLinks", true);
  await f.show(old.boardPath);
  await f.preflight("New");
  class Kanban extends f.obsidian.TextFileView {
    getViewType() { return "kanban"; }
    getViewData() { return this.text; }
    setViewData(text) { this.text = text; }
    clear() { this.text = ""; }
  }
  class Outline extends f.obsidian.FileView {
    editor = { getValue: () => "Never saved" };
    getViewType() { return "outline"; }
  }
  for (const [type, View] of [["kanban", Kanban], ["outline", Outline]]) {
    const foreign = await f.showIn(type, View, LINK);
    foreign.text = "Unsaved";
    await assert.rejects(f.preflight("New"), /unsaved/, type);
    await f.until(foreign.leaf.setViewState({ type: "empty" }));
  }
  const link = linkTo(old.boardPath), restricted = "---\norbit_author: bob\norbit_permission: owner\n---\n" + link;
  await f.vault.modify(f.fileAt(LINK), link);
  await f.indexed();
  await f.preflight("New");
  f.disk.outside.write(LINK, restricted);
  await assert.rejects(f.preflight("New"), /permission/, "the note was pulled a moment ago and its properties are not indexed yet");
  await f.vault.adapter.update(LINK);
  await f.indexed();
  await assert.rejects(f.preflight("New"), /permission/);
  await f.vault.modify(f.fileAt(LINK), "No link any more");
  await f.indexed();
  await f.preflight("New");
  f.service.scope.excludedFolders = ["团队/进展汇报/周报"];
  await assert.rejects(f.preflight("New"), /excluded/);
  assert.deepEqual(f.renames, []);
});

test("a folder is not renamed before Obsidian has read the links of every note", async t => {
  const f = await open(t, { [LINK]: "Original" }), old = await f.ensure("alice");
  let read = false;
  const index = f.app.metadataCache = Object.assign(Object.create(f.metadataCache), { isCacheClean: () => read, onCleanCache() {} });
  const { map } = await f.folders.readMap("alice", "alice"), rename = () => f.until(f.folders.renamePreflight("alice", old.memberFolder, memberOf("New"), map, "member"));
  await assert.rejects(rename(), /link index is unavailable/);
  index.onCleanCache = work => {
    index.resolvedLinks[LINK] = { [old.boardPath]: 1 };
    f.disk.outside.write(LINK, "---\norbit_author: bob\norbit_permission: owner\n---\n" + linkTo(old.boardPath));
    read = true;
    work();
  };
  await assert.rejects(rename(), /permission/, "a note that was read during the wait counts");
  f.app.metadataCache = f.metadataCache;
  assert.deepEqual(f.renames, []);
});

test("a folder rename stops for a linking note that is restricted in the shared records, and says so while those are loading", async t => {
  const f = await open(t, { [LINK]: "---\nOwner: bob\n---\n" }), old = await f.ensure("alice");
  await f.vault.modify(f.fileAt(LINK), "---\nOwner: bob\n---\n" + linkTo(old.boardPath));
  await f.indexed();
  await f.preflight("New");
  let state = "ready";
  const { registerShared } = f.load("orbit-core/runtime/shared.js");
  f.plugin.register(registerShared(f.app, "taskStore", { read: (path, facts) => ({ ...facts, state, permission: path === LINK ? "owner" : "team" }) }));
  await assert.rejects(f.preflight("New"), /permission to edit/);
  state = "loading";
  await assert.rejects(f.preflight("New"), { code: "NOT_READY" });
  assert.deepEqual(f.renames, []);
});

test("a collision in the second destination blocks both renames before changing data", async t => {
  const f = await open(t), old = await f.ensure("alice");
  await f.vault.createFolder(weeklyOf("Next"));
  f.members[0].label = "Next";
  await assert.rejects(f.ensure("alice"), /destination already exists/);
  assert.deepEqual(f.renames, []);
  assert.ok(f.disk.exists(old.memberFolder));
  assert.ok(f.disk.exists(old.weeklyFolder));
});

test("filing for a teammate uses both proven bindings until their device applies an alias change", async t => {
  const f = await open(t), original = await f.ensure("bob"), before = f.disk.text(mapOf("bob"));
  f.members[1].label = "Next";
  const bound = await f.ensure("bob");
  assert.equal(bound.tasksPath, original.tasksPath);
  assert.equal(bound.weeklyFolder, original.weeklyFolder);
  assert.equal(f.disk.text(mapOf("bob")), before);
  assert.deepEqual(f.renames, []);
  f.service.scope.excludedFolders = [original.tasksPath];
  await assert.rejects(f.ensure("bob"), /excluded/);
  f.service.scope.excludedFolders = [];
  f.disk.outside.write(original.weeklyFolder + "/" + MARKER, "{}");
  await assert.rejects(f.ensure("bob"), /ownership cannot be proved/);
});

test("another member never completes a folder move left pending after the physical rename", async t => {
  const f = await open(t), old = await f.ensure("alice");
  await f.indexed();
  f.members[0].label = "Next";
  f.disk.faults.after("rename", { path: old.memberFolder }, () => { throw new Error("Interrupted"); });
  await assert.rejects(f.ensure("alice"), /Interrupted/);
  assert.ok(f.disk.exists(memberOf("Next")));
  const before = f.disk.text(mapOf("alice"));
  f.state.actor = "bob";
  await assert.rejects(f.ensure("alice"), /Only the member/);
  assert.equal(f.disk.text(mapOf("alice")), before);
  assert.equal(f.renames.length, 1);
});

test("identity switches block the final rename; newly opened non-Markdown views do not", async t => {
  const canvas = "Notes/Open.canvas", f = await open(t, { [canvas]: "{}" });
  await f.ensure("alice");
  await f.indexed();
  f.members[0].label = "Next";
  atTheNextWrite(f.vault, () => { f.state.actor = "bob"; });
  await assert.rejects(f.ensure("alice"), /Identity changed/);
  assert.deepEqual(f.renames, []);
  f.state.actor = "alice";
  class Canvas extends f.obsidian.FileView { getViewType() { return "canvas"; } }
  const preflight = f.folders.renamePreflight.bind(f.folders);
  f.folders.renamePreflight = async (...args) => {
    const result = await preflight(...args);
    f.folders.renamePreflight = preflight;
    const view = await f.showIn("canvas", Canvas, canvas);
    assert.equal(view.file.path, canvas);
    return result;
  };
  await f.ensure("alice");
  assert.equal(f.renames.length, 2);
});

test("partial two-location rename persists a recovery intent and resumes without copying or deleting data", async t => {
  const f = await open(t), old = await f.ensure("alice");
  await f.vault.create(old.tasksPath, "Keep tasks");
  await f.indexed();
  f.members[0].label = "New";
  f.disk.faults.fail("rename", { path: old.weeklyFolder, code: "EBUSY" });
  await assert.rejects(f.ensure("alice"), { code: "EBUSY" });
  const { member, weekly } = f.saved("alice").folders;
  assert.equal(member.path, memberOf("New"));
  assert.equal(weekly.pending.from, old.weeklyFolder);
  const next = await f.restarted().ensure("alice");
  assert.equal(f.disk.text(next.tasksPath), "Keep tasks");
  assert.equal(f.renames.length, 3);
  assert.equal(f.saved("alice").folders.weekly.pending, null);
});

test("recovery recognizes a completed move if the post-rename mapping write failed", async t => {
  const f = await open(t), old = await f.ensure("alice"), { faults } = f.disk;
  await f.indexed();
  f.members[0].label = "Next";
  faults.after("rename", { path: old.memberFolder }, () => faults.fail("writeFile", { path: mapOf("alice"), code: "EIO" }));
  await assert.rejects(f.ensure("alice"), { code: "EIO" });
  assert.equal(f.saved("alice").folders.member.pending.to, memberOf("Next"));
  const result = await f.restarted().ensure("alice");
  assert.equal(f.renames.length, 2);
  assert.ok(f.disk.exists(result.boardPath));
});

test("missing ownership markers, corrupt maps and unmanaged board files fail closed", async t => {
  const f = await open(t), old = await f.ensure("alice");
  f.disk.outside.write(old.memberFolder + "/" + MARKER, "{}");
  await assert.rejects(f.ensure("alice"), /ownership cannot be proved/);
  f.disk.outside.write(mapOf("alice"), "<<<<<<<");
  await assert.rejects(f.ensure("alice"), /Invalid member-folder/);
  const g = await open(t), created = await g.ensure("alice");
  g.disk.outside.write(created.boardPath, "Handwritten board");
  await assert.rejects(g.ensure("alice"), /unmanaged document/);
  assert.equal(g.disk.text(created.boardPath), "Handwritten board");
});

test("folder helper refuses symlinked roots, unavailable identity and shared scope failures", async t => {
  const f = await open(t, { "Safe/": "" });
  f.disk.outside.symlink("Safe", "团队");
  const g = await open(t), h = await open(t);
  g.state.actor = null;
  h.service.assertWrite = () => { throw new Error("Invalid shared scope"); };
  for (const [host, reason] of [[f, /symbolic links/], [g, /identity/], [h, /scope/]]) {
    const before = host.changes();
    await assert.rejects(host.ensure("alice"), reason);
    assert.deepEqual(host.changes(), before);
  }
});
