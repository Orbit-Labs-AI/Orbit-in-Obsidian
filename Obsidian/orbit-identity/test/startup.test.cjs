"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createIdentityHost, deferred, TFile, TFolder } = require("./helpers/identity-host.cjs");
const { loadLocal, createSandbox } = require("../../orbit-collab-core/test/load.cjs");

const STARTUP_KEY = Symbol.for("orbit.startup.v1");
const plain = value => JSON.parse(JSON.stringify(value));

const LAYOUT_2 = { "Collaboration/store.json": "{\"schema\":1}\n" };
const MILESTONES = ["identity:actor", "identity:journal", "identity:workspace", "identity:reminders"];
const EVENT = "Collaboration/log/events/2026-11/0be1c180-e617-4bbc-ae89-a89372c03e0f.json";
const FLAG = "Collaboration/log/flags/2b4f8f3c-0c6c-4f0e-9d65-4c2d6a1f5a10.json";

async function started(options) {
  const host = await createIdentityHost(options);
  await host.plugin.onload();
  return host;
}

async function ready(options) {
  const host = await started(options);
  await host.layout();
  return host;
}

function scheduler(host) { return host.app[STARTUP_KEY]; }

test("onload registers its commands before it awaits the settings, and runs no Git and no journal read before the layout", async t => {
  const host = await createIdentityHost();
  const gate = deferred();
  host.state.loadDataGate = gate.promise;
  const loading = host.plugin.onload();
  t.after(() => host.plugin.unload());
  assert.ok(host.plugin.commands.has("open-identity"), "commands exist while the settings are still being read");
  gate.resolve();
  await loading;
  await host.settle();
  assert.equal(host.state.identityReads, 0);
  assert.deepEqual(host.state.journalRefreshes, []);
  assert.equal(host.plugin.getActor(), null);
  await host.layout();
  assert.equal(host.state.identityReads, 1);
  assert.equal(host.plugin.getActor(), "octocat");
  for (const name of MILESTONES) assert.equal(scheduler(host).reached(name), true, name);
});

test("Obsidian's link updates are guarded from the first moment, before the layout and the identity are ready, until Identity unloads", async () => {
  const host = await createIdentityHost();
  const own = async () => "Obsidian's own";
  host.app.metadataCache.updateInternalLinks = own;
  const gate = deferred();
  host.state.loadDataGate = gate.promise;
  const loading = host.plugin.onload();
  const guarded = host.app.metadataCache.updateInternalLinks !== own;
  gate.resolve();
  await loading;
  host.plugin.unload();
  assert.ok(guarded, "a pull can land while Identity still loads");
  assert.ok(host.app.metadataCache.updateInternalLinks === own, "Obsidian has its own function again");
});

test("the status chip paints the last verified identity while loading, and an unchanged Git config needs no Git read at start", async t => {
  const first = await ready({ files: LAYOUT_2 });
  await first.clock.advance(2000);
  first.plugin.unload();
  const storage = Object.fromEntries(first.state.storage);
  assert.ok(Object.keys(storage).some(key => key.includes("orbit-identity") && key.includes("status")), "the verified identity is kept on the device");

  const host = await started({ files: LAYOUT_2, storage });
  t.after(() => host.plugin.unload());
  assert.equal(host.plugin.statusEl.dataset.state, "loading");
  assert.match(host.plugin.statusText.text, /octocat/);
  await host.layout();
  assert.equal(host.plugin.getActor(), "octocat");
  assert.equal(host.state.identityReads, 0, "the actor comes from the stamped snapshot");
  assert.equal(scheduler(host).reached("identity:actor"), true);
  assert.equal(host.plugin.statusEl.dataset.state, "ready");
  for (let step = 0; step < 40 && host.state.identityReads === 0; step++) await host.clock.advance(1000);
  assert.equal(host.state.identityReads, 1, "the snapshot is verified with one Git read once startup is idle");

  const changed = await started({ files: LAYOUT_2, storage, stamp: "stamp-2" });
  t.after(() => changed.plugin.unload());
  await changed.layout();
  assert.equal(changed.state.identityReads, 1, "a changed Git config is read with Git at once");
});

test("a window focus with an unchanged Git config spawns no Git and wakes no listener; a changed config reads Git once", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  const reads = host.state.identityReads, broadcasts = host.count("orbit-identity:changed");
  for (let focus = 0; focus < 5; focus++) {
    host.windowHandlers.get("focus")();
    await host.plugin.identityCheck;
  }
  assert.equal(host.state.identityReads, reads);
  assert.equal(host.count("orbit-identity:changed"), broadcasts);
  host.state.stamp = "stamp-2";
  host.windowHandlers.get("focus")();
  await host.plugin.identityCheck;
  assert.equal(host.state.identityReads, reads + 1);
  assert.equal(host.count("orbit-identity:changed"), broadcasts, "the same login after a config change broadcasts nothing");
  host.state.stamp = "stamp-3";
  host.state.login = "another-login";
  host.windowHandlers.get("focus")();
  await host.plugin.identityCheck;
  assert.equal(host.plugin.getActor(), "another-login");
  assert.equal(host.count("orbit-identity:changed"), broadcasts + 1);
});

test("store writes refresh the journal only for its own places, once per burst and with the written paths", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.clock.advance(1000);
  host.state.journalRefreshes.length = 0;
  const write = filePath => host.vault.emit("create", new TFile(filePath));
  for (const filePath of [
    "Collaboration/log/diagnostics/2026-11/octocat--device.jsonl",
    "Collaboration/state/accounts/octocat/notify--device.json",
    "Collaboration/log/history/2026-11/history.json",
    "Collaboration/log/explorer/2026-11/explorer.json",
    "Collaboration/state/boards/board.json",
    "Collaboration/log/documents/2026-11/doc.json",
  ]) write(filePath);
  await host.clock.advance(1000);
  assert.deepEqual(host.state.journalRefreshes, [], "diagnostics, accounts, history, explorer logs, boards and lifecycle records never refresh the journal");
  assert.deepEqual(host.state.storeChanges, [], "the journal is not even asked about files outside its places");
  write(EVENT);
  host.vault.emit("modify", new TFile(FLAG));
  await host.clock.advance(1000);
  assert.deepEqual(plain(host.state.journalRefreshes), [{ paths: [EVENT, FLAG] }]);
  assert.deepEqual(host.state.storeChanges, [[EVENT], [FLAG]], "each store event tells the journal which file changed");
  host.state.journalRefreshes.length = 0;
  host.state.heldPaths.add(EVENT);
  host.vault.emit("modify", new TFile(EVENT));
  await host.clock.advance(1000);
  assert.deepEqual(host.state.journalRefreshes, [], "a file the journal already holds as written, its own write, is not read again");
  const devicesRead = host.state.io.length;
  write("Collaboration/state/devices/octocat--11111111-1111-4111-8111-111111111111.json");
  await host.clock.advance(1000);
  assert.deepEqual(host.state.journalRefreshes, [], "a device record is read on its own, without the journal");
  assert.ok(host.state.io.length >= devicesRead);
  host.vault.emit("modify", new TFile("Collaboration/team/team.json"));
  await host.clock.advance(1000);
  assert.deepEqual(host.state.journalRefreshes, [null], "a team settings change refreshes the journal once, not once per watcher");
});

test("a pull's delta refreshes the named journal files at once; head moves Orbit Sync named list nothing, an outside move lists the journal in full", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.clock.advance(1000);
  host.state.journalRefreshes.length = 0;
  host.state.storeChanges.length = 0;
  host.workspace.trigger("orbit-sync:pulled", { before: "a", after: "b", added: [EVENT], modified: [], deleted: [], changed: [EVENT] });
  await host.settle();
  assert.deepEqual(plain(host.state.journalRefreshes), [{ paths: [EVENT] }]);
  assert.deepEqual(host.state.storeChanges, [[EVENT]]);
  const bus = host.app[Symbol.for("orbit.changes.v1")];
  bus.publish("git.head", { before: "a", after: "b", added: [EVENT], modified: [], deleted: [], own: false });
  await host.clock.advance(1000);
  bus.publish("git.head", { before: "b", after: "c", added: [], modified: [FLAG], deleted: [], own: true });
  await host.clock.advance(1000);
  assert.equal(host.state.journalRefreshes.length, 1, "moves that Orbit Sync announced with their files are not listed again");

  host.workspace.trigger("orbit-sync:pulled", { before: "c", changed: [FLAG], at: 1 });
  await host.settle();
  assert.deepEqual(plain(host.state.journalRefreshes.at(-1)), { paths: [FLAG] }, "the previous build's payload names changed files only");
  bus.publish("git.head", { before: "c", after: "d", own: false });
  await host.clock.advance(1000);
  assert.equal(host.state.journalRefreshes.at(-1), null, "a move of an outside tool, published by the head poller, lists the whole journal");
  assert.equal(host.state.storeChanges.at(-1), null, "and first tells the journal that files it cannot name changed");
});

test("the journal is listed in full once a minute while the window shows, as the slow fallback of store events, and never while it is hidden", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.clock.advance(1000);
  const before = host.state.journalRefreshes.length;
  for (let minute = 0; minute < 3; minute++) await host.clock.advance(60000);
  const listed = host.state.journalRefreshes.slice(before);
  assert.equal(listed.length, 3);
  assert.ok(listed.every(spec => spec === null), "each check lists the whole journal");
  host.win.document.setHidden(true);
  const hidden = host.state.journalRefreshes.length;
  for (let minute = 0; minute < 3; minute++) await host.clock.advance(60000);
  assert.equal(host.state.journalRefreshes.length, hidden);
  host.state.storeChanges.length = 0;
  host.win.document.setHidden(false);
  await host.clock.advance(1000);
  assert.ok(host.state.journalRefreshes.length > hidden, "the window shown again catches up");
  assert.ok(host.state.storeChanges.includes(null), "a write before that catch-up lists the store first");
});

test("a failed journal stage at start leaves reminders running and resumes after the next healthy refresh", async t => {
  const host = await createIdentityHost({ files: LAYOUT_2 });
  host.state.journalErrors = [{ path: EVENT, message: "Invalid record." }];
  await host.plugin.onload();
  t.after(() => host.plugin.unload());
  await host.layout();
  assert.equal(host.state.reminders.started, true, "reminders start although the journal stage failed");
  assert.equal(scheduler(host).reached("identity:reminders"), true);
  assert.equal(host.state.extension.ready, false);
  assert.equal(host.plugin.issues.startup, undefined, "a stage failure is the extension's to retry, not a failed start");
  assert.equal(host.plugin.statusEl.dataset.state, "error");
  host.state.journalErrors = [];
  await host.plugin.backgroundRefresh(false);
  await host.settle();
  assert.equal(host.state.calls.filter(call => call === "extension.start").length, 1);
  assert.ok(host.state.calls.includes("extension.resume"));
  assert.equal(host.state.extension.ready, true);
  assert.equal(host.plugin.statusEl.dataset.state, "ready");
});

test("untrusted local settings refuse the collaboration start with a status issue, while reminders and the member list still settle", async t => {
  const host = await createIdentityHost({ files: LAYOUT_2 });
  host.state.loadDataGate = Promise.reject(new Error("Cannot read local settings"));
  host.state.loadDataGate.catch(() => {});
  await host.plugin.onload();
  t.after(() => host.plugin.unload());
  assert.equal(host.plugin.api.membersReady(), false);
  await host.layout();
  assert.match(host.plugin.issues.startup, /Orbit Identity/);
  assert.equal(host.state.reminders.started, true);
  assert.equal(host.plugin.api.membersReady(), true, "Orbit Sync's hook waits for the member list only while it can still change");
});

test("a refresh that a Git-only pass failed still runs the journal pass queued behind it", async t => {
  const host = await started({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.plugin.refreshPromise?.catch(() => {});
  const gate = deferred(), reading = deferred();
  host.state.identityHook = async () => { reading.resolve(); await gate.promise; };
  host.state.identityFailure = "Git is not installed";
  const refreshes = host.state.journalRefreshes.length;
  const identity = host.plugin.refresh({ identity: true, journal: false });
  await reading.promise;
  const journal = host.plugin.refresh();
  assert.equal(identity, journal);
  gate.resolve();
  await assert.rejects(identity, /Git is not installed/);
  assert.equal(host.state.journalRefreshes.length, refreshes + 1, "the journal request that joined the failed Git pass was served");
});

test("a listener that throws neither breaks a refresh nor swallows the identity broadcast", async t => {
  const host = await started();
  t.after(() => host.plugin.unload());
  host.plugin.subscribe(() => { throw new Error("render failed in an open dialog"); });
  const before = host.count("orbit-identity:changed");
  host.state.login = "another-login";
  let pending;
  assert.doesNotThrow(() => { pending = host.plugin.refresh({ identity: true }); });
  await pending;
  assert.equal(host.plugin.getActor(), "another-login");
  assert.ok(host.count("orbit-identity:changed") > before);
});

test("unloading with a failing disposer still unregisters the capabilities, so the plugin loads again", async () => {
  const host = await ready({ files: LAYOUT_2 });
  host.plugin.commentsService = { disposed: false, dispose() { throw new Error("comments provider dispose failed"); } };
  host.state.extensionDisposeFailure = "extension DOM cleanup failed";
  assert.doesNotThrow(() => host.plugin.unload());
  assert.equal(host.app.orbit.has("identity"), false);
  for (const name of MILESTONES) assert.equal(scheduler(host).reached(name), false, `${name} is reset at unload`);
  host.state.extensionDisposeFailure = null;
  const second = host.make();
  await second.onload();
  assert.ok(second.statusEl);
  assert.equal(host.app.orbit.has("identity"), true);
  second.unload();
});

test("Orbit Sync is turned on once in a vault that shares its settings, and never elsewhere", async t => {
  const enabled = [];
  const plugins = {
    enabledPlugins: new Set(), plugins: {}, manifests: {},
    async loadManifests() { this.manifests["orbit-sync"] = { id: "orbit-sync" }; },
    async enablePluginAndSave(id) { enabled.push(id); return true; },
  };
  const files = { ".obsidian/plugins/orbit-sync/manifest.json": "{}", "Tools/obsidian/sync.json": "{}" };
  const host = await started({ files, plugins });
  t.after(() => host.plugin.unload());
  await host.plugin.bootstrapSync();
  await host.plugin.bootstrapSync();
  assert.deepEqual(enabled, ["orbit-sync"]);
  assert.equal(host.plugin.issues["sync-bootstrap"], undefined);

  const elsewhere = await started({ files: { ".obsidian/plugins/orbit-sync/manifest.json": "{}" }, plugins: { ...plugins, enabledPlugins: new Set(), manifests: {} } });
  t.after(() => elsewhere.plugin.unload());
  await elsewhere.plugin.bootstrapSync();
  assert.deepEqual(enabled, ["orbit-sync"]);
});

async function idleWithOrbitSyncTurnedOn() {
  const plugins = { enabledPlugins: new Set(["orbit-sync"]), plugins: {}, manifests: {}, async enablePluginAndSave() { return true; } };
  const host = await ready({ files: LAYOUT_2, plugins });
  assert.equal(host.plugin.issues["sync-bootstrap"], undefined);
  for (let step = 0; step < 40 && !scheduler(host).reached("idle"); step++) await host.clock.advance(1000);
  return { host, plugins };
}

test("the Orbit Sync check runs once startup is idle and reports an Orbit Sync that is turned on but has not loaded within 5 s, through the startup scheduler", async t => {
  const { host } = await idleWithOrbitSyncTurnedOn();
  t.after(() => host.plugin.unload());
  await host.clock.advance(3000);
  assert.equal(host.plugin.issues["sync-bootstrap"], undefined, "Orbit Sync gets 5 s to load");
  await host.clock.advance(4000);
  assert.match(host.plugin.issues["sync-bootstrap"], /did not load/);
});

test("an Orbit Sync that loads after startup went idle, as when the plugins are turned on after the vault opened, is never reported as not loaded", async t => {
  const { host, plugins } = await idleWithOrbitSyncTurnedOn();
  t.after(() => host.plugin.unload());
  await host.clock.advance(1500);
  plugins.plugins["orbit-sync"] = { api: {} };
  scheduler(host).signal("sync:first-cycle");
  await host.clock.advance(10000);
  assert.equal(host.plugin.issues["sync-bootstrap"], undefined);
  assert.equal(host.plugin.syncNotice ?? null, null, "no notice offers to let Obsidian Git sync");
});

test("reminders requests before the layout is ready answer not ready at once instead of waiting", async t => {
  const host = await started();
  t.after(() => host.plugin.unload());
  const outcome = await Promise.race([
    host.plugin.request({ operation: "reminders.list" }).then(() => "resolved", error => error.notReady ? "not-ready" : error.message),
    host.settle().then(() => "pending"),
  ]);
  assert.equal(outcome, "not-ready");
});

test("peer APIs read the current member folder and store readiness and delegate edit requests", async t => {
  const { plugin } = await started();
  t.after(() => plugin.unload());
  const { api } = plugin;
  plugin.settings.memberRoot = "People";
  assert.equal(api.memberRoot(), "People");
  plugin.storeReadiness = () => ({ waiting: ["bob"] });
  assert.deepEqual(api.storeReadiness().waiting, ["bob"]);
  const calls = [];
  plugin.access.askToEdit = async (path, owner) => calls.push([path, owner]);
  await api.access.askToEdit("Notes/a.md", "bob");
  assert.deepEqual(calls, [["Notes/a.md", "bob"]]);
});

test("a refused edit request rejects the public API without also showing a notice", async t => {
  const { plugin } = await started();
  t.after(() => plugin.unload());
  const notices = [];
  plugin.notifyError = error => notices.push(error.message);
  plugin.workspaceService.createTask = async () => { throw Object.assign(new Error("workspace still loading"), { code: "NOT_READY" }); };
  await assert.rejects(plugin.api.access.askToEdit("Notes/a.md", "alice"), { code: "NOT_READY", message: "workspace still loading" });
  await assert.rejects(plugin.api.access.askToEdit("Notes/a.md", ""), /Nobody is in charge|负责人/);
  assert.deepEqual(notices, []);
});

test("access rules are read in onload, so verdicts need no layout", async t => {
  const files = { "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: { "Restricted/": { owners: ["bob"], editors: ["bob"] } } }) };
  const host = await started({ files, folders: ["Notes", "Restricted"] });
  t.after(() => host.plugin.unload());
  await host.settle();
  assert.equal(host.plugin.access.loaded, true);
  await host.plugin.refresh({ identity: true });
  assert.equal(host.plugin.api.access.can("edit", "Notes/a.md").ok, true);
  assert.equal(host.plugin.api.access.can("edit", "Restricted/a.md").reason, "folder");
});

test("access.check refuses malformed source and destination paths before looking up a note", async t => {
  const files = { "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: { "Résumé/": { owners: ["bob"], editors: ["bob"] } } }) };
  const host = await started({ files, folders: ["Notes", "Résumé"] });
  t.after(() => host.plugin.unload());
  await host.settle();
  await host.plugin.refresh({ identity: true });
  const check = (path, other) => host.plugin.api.request({ operation: "access.check", action: "move", path, ...other });
  const seen = [], resolve = host.plugin.access.docOf.bind(host.plugin.access);
  host.plugin.access.docOf = p => { seen.push(p); return resolve(p); };
  for (const bad of ["./Résumé/a.md", "/Résumé/a.md", "Notes/../Résumé/a.md", "Résumé\\a.md", "Résumé//a.md", "Résumé./a.md", "C:/Résumé/a.md", "Résumé/a.md\0", "", null, 12]) {
    await assert.rejects(check(bad), { code: "INVALID_ARGUMENT" });
    await assert.rejects(check("Notes/a.md", { to: bad }), { code: "INVALID_ARGUMENT" });
  }
  assert.deepEqual(seen, []);
  const folded = await check("RÉSUMÉ/".normalize("NFD"));
  assert.equal(folded.reason, "folder");
  assert.deepEqual(plain(folded.effective.owners), ["bob"]);
  assert.equal((await check("Notes/pic.png", { to: "Résumé/pic.png" })).reason, "folder");
  assert.equal((await check("Notes/a.pdf", { to: "Notes/b.pdf" })).ok, true);
});

test("api.access.editRefusal answers with the suite's one refusal table: pending while the rules load, the owners once they refuse", async t => {
  const files = { "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: { "Restricted/": { owners: ["bob"], editors: ["bob"] } } }) };
  const host = await createIdentityHost({ files, folders: ["Notes", "Restricted"] });
  await host.plugin.onload();
  t.after(() => host.plugin.unload());
  assert.deepEqual(plain(host.plugin.api.access.editRefusal("Restricted/a.md")), { reason: "loading", owners: [], pending: true });
  await host.settle();
  await host.plugin.refresh({ identity: true });
  assert.equal(host.plugin.api.access.editRefusal("Notes/a.md"), null);
  assert.deepEqual(plain(host.plugin.api.access.editRefusal("Restricted/a.md")), { reason: "folder", owners: ["bob"], pending: false });
  assert.throws(() => host.plugin.access.assert("edit", "Restricted/a.md"), /restrict/);
});

test("a new note submitted twice while the rules load is created once", async t => {
  const host = await started({ folders: ["Notes"] });
  t.after(() => host.plugin.unload());
  await host.plugin.refresh({ identity: true });
  await host.plugin.access.ready();
  const gate = deferred();
  let creates = 0;
  host.plugin.access.ready = () => gate.promise;
  host.plugin.createAttributedNote = async () => { creates += 1; return null; };
  host.plugin.openNewNote("Notes");
  const modal = host.state.modals.at(-1);
  const first = modal.submit(), second = modal.submit();
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(creates, 1);
});

test("an attributed note that takes longer than the load deadline is created once and still gets its coauthors", async t => {
  const host = await started({ folders: ["Notes"], settings: { language: "zh-CN" } });
  t.after(() => host.plugin.unload());
  await host.plugin.refresh({ identity: true });
  await host.plugin.access.ready();
  const gate = deferred(), authors = [];
  let creates = 0;
  host.plugin.createAttributedNote = async note => { creates++; await gate.promise; return new TFile(note); };
  host.plugin.request = async request => { authors.push([request.operation, request.path, request.member]); };
  host.plugin.openNewNote("Notes");
  const modal = host.state.modals.at(-1);
  modal.noteTitle = "Outline";
  modal.authors = ["bob"];
  modal.createButton.nodeType = 1;
  modal.createButton.ownerDocument.defaultView = host.win;
  const first = modal.submit();
  await host.clock.advance(20000);
  const busy = modal.busy, progress = host.state.notices.at(-1);
  const second = modal.submit();
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(creates, 1);
  assert.deepEqual(authors, [["document.author", "Notes/Outline.md", "bob"]]);
  assert.ok(busy && modal.closed);
  assert.equal(progress, "仍在处理…");
});

test("a member picker keeps one slow write pending and closes only after it succeeds", async t => {
  const host = await started({ settings: { language: "en" } });
  t.after(() => host.plugin.unload());
  let picker, writes = 0, closes = 0;
  const messages = [], gate = deferred();
  class Modal {
    open() { picker = this; this.error = { setText(text) { if (text) messages.push(text); } }; }
    close() { closes++; }
  }
  const obsidian = { Modal, EditorSuggest: class {}, Notice: class { constructor(text) { messages.push(text); } } };
  const box = createSandbox(obsidian, { overrides: { "../runtime/i18n": host.resolveModule("../../orbit-core/runtime/i18n") } });
  const people = box.require(path.resolve(__dirname, "../../orbit-core/collab/people.js"));
  people.pickMember(host.app, async () => { writes++; await gate.promise; });
  const control = host.plugin.statusEl;
  control.nodeType = 1;
  control.ownerDocument.defaultView = host.win;
  const first = picker.run("bob", control);
  await host.clock.advance(20000);
  const busy = picker.busy, closed = closes;
  const second = picker.run("alice", control);
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual([busy, closed, writes, closes], [true, 0, 1, 1]);
  assert.deepEqual(messages, ["Still working…"]);
});

test("refusing another member's comment reaction speaks the member's language", async t => {
  const host = await started({ settings: { language: "zh-CN" } });
  t.after(() => host.plugin.unload());
  await host.plugin.refresh({ identity: true });
  await assert.rejects(host.plugin.api.mutate("reaction", "c1--someone", { commentId: "c1", value: "+1" }), /只能修改自己的评论回应/);
});

test("a change to access rules is worked out again in its write turn: what a pull brought meanwhile stays, a first file is never written over, and another account changes nothing", async t => {
  const { createMemoryDisk } = await import("../../orbit-testkit/disk.mjs");
  const { createAdapter } = await import("../../orbit-testkit/adapter.mjs");
  const { app, resolveModule } = await createIdentityHost();
  const { AccessHost } = resolveModule("./access");
  const rule = who => ({ owners: [who], editors: [who], duty: "" });
  const text = rules => JSON.stringify({ schema: 1, enforce: true, rules });
  for (const present of [true, false]) {
    const disk = createMemoryDisk(), adapter = createAdapter(disk);
    app.vault.adapter = adapter;
    const notices = [];
    let actor = "maint", inTurn = null;
    const host = new AccessHost({ app, getActor: () => actor, isAdmin: () => true, admins: () => ["maint"], notifyError: err => notices.push(err.message) });
    t.after(() => { host.dispose(); disk.end(); });
    const file = host.file, rules = { "Plans/": rule("maint") };
    if (present) disk.outside.write(file, text(rules));
    await host.ready();
    for (const op of ["process", "write"]) {
      const run = adapter[op];
      adapter[op] = (p, ...args) => {
        if (p === file && inTurn) { const act = inTurn; inTurn = null; act(); }
        return run(p, ...args);
      };
    }
    const pulled = text({ ...rules, "Salaries/": rule("carol") }), pull = () => { inTurn = () => disk.outside.write(file, pulled); };
    pull();
    if (!present) {
      await assert.rejects(host.set("Notes/", rule("maint")), { code: "NOT_READY" });
      assert.equal(disk.text(file), pulled);
    }
    await host.set("Notes/", rule("maint"));
    assert.deepEqual(Object.keys(host.rules()).sort(), ["Notes/", "Plans/", "Salaries/"]);
    disk.outside.mkdir("Budget");
    pull();
    host.followRename(new TFolder("Budget"), "Plans");
    await host.queue;
    const saved = disk.text(file);
    assert.deepEqual(Object.keys(JSON.parse(saved).rules).sort(), ["Budget/", "Salaries/"]);
    assert.deepEqual(notices, []);
    inTurn = () => { actor = "carol"; };
    await assert.rejects(host.set("Team/", rule("maint")), { code: "NOT_READY" });
    assert.equal(disk.text(file), saved);
  }
});

test("a first file of access rules that was begun is finished, also when the account changes at that moment, because an empty one would count as damaged", async t => {
  const { createMemoryDisk } = await import("../../orbit-testkit/disk.mjs");
  const { createAdapter } = await import("../../orbit-testkit/adapter.mjs");
  const { app, resolveModule } = await createIdentityHost();
  const { AccessHost } = resolveModule("./access"), disk = createMemoryDisk(), adapter = createAdapter(disk), { process: run } = adapter;
  app.vault.adapter = adapter;
  let actor = "maint";
  const host = new AccessHost({ app, getActor: () => actor, isAdmin: () => true, admins: () => ["maint"], notifyError() {} });
  t.after(() => { host.dispose(); disk.end(); });
  await host.ready();
  adapter.process = (p, ...args) => { if (p === host.file) actor = "carol"; return run(p, ...args); };
  await host.set("First/", { owners: ["maint"] });
  assert.deepEqual(Object.keys(JSON.parse(disk.text(host.file)).rules), ["First/"]);
});

test("a rename of a ruled folder is followed after a sync cycle that pulled nothing, and held back only for the paths a pull names", async () => {
  const host = await createIdentityHost();
  const { AccessHost } = host.resolveModule("./access");
  const listeners = new Map();
  const writes = [];
  const app = {
    vault: { on: () => ({}), adapter: { exists: async filePath => filePath === "Projects/Beta" }, getAbstractFileByPath: () => null, getRoot: () => ({ children: [] }) },
    workspace: { on(name, handler) { listeners.set(name, handler); return {}; }, trigger() {}, getLeavesOfType: () => [] },
    metadataCache: { on: () => ({}) },
  };
  const access = new AccessHost({ app, getActor: () => "maint", isAdmin: () => true, admins: () => ["maint"], registerEvent() {}, registerMarkdownCodeBlockProcessor() {}, getMembers: () => [] });
  access.start();
  await access.readyPromise;
  access.state.rules = { "Projects/Alpha/": { owners: ["maint"] } };
  access.write = async change => { writes.push(await change({ enforce: false, rules: { ...access.state.rules } })); };
  const folder = new TFolder("Projects/Beta");
  listeners.get("orbit-sync:changed")({ state: "syncing" });
  listeners.get("orbit-sync:changed")({ state: "synced" });
  access.followRename(folder, "Projects/Alpha");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1);
  assert.ok(writes[0]?.rules["Projects/Beta/"], "the rule follows the folder");
  listeners.get("orbit-sync:pulling")({ before: "a", target: "b", added: ["Projects/Beta/note.md"], modified: [], deleted: ["Projects/Alpha/note.md"] });
  access.followRename(folder, "Projects/Alpha");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1, "a path the pull names is left to the pull");
  listeners.get("orbit-sync:pulled")({ before: "a", after: "b" });
  access.followRename(folder, "Projects/Alpha");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 2);
});

test("Identity refuses a handoff when the device choice cannot be read", async () => {
  const host = await createIdentityHost();
  const { restoreObsidianGit } = host.resolveModule("./sync-takeover");
  const writes = [];
  const adapter = { exists: async () => true, read: async () => '{"enabled":', write: async p => writes.push(p) };
  const refused = assert.rejects(restoreObsidianGit({ vault: { configDir: ".obsidian", adapter } }), /device\.json/);
  await host.clock.advance(200);
  await refused;
  assert.deepEqual(writes, []);
});

test("letting Obsidian Git sync restores its timers and restarts them", async () => {
  const host = await createIdentityHost();
  const { restoreObsidianGit } = host.resolveModule("./sync-takeover");
  const appOf = gitPlugin => {
    const files = new Map([
      [".obsidian/plugins/orbit-sync/device.json", JSON.stringify({ obsidianGit: { autoSaveInterval: 5, autoPullInterval: 10, autoPushInterval: 10 } })],
      [".obsidian/plugins/obsidian-git/data.json", JSON.stringify({ autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0 })],
    ]);
    const calls = [];
    const app = {
      vault: { configDir: ".obsidian", adapter: { exists: async filePath => files.has(filePath) || !filePath.endsWith(".json"), read: async filePath => files.get(filePath), write: async (filePath, text) => { files.set(filePath, text); }, mkdir: async () => {} } },
      plugins: { plugins: { "obsidian-git": gitPlugin }, enabledPlugins: new Set(["obsidian-git"]), disablePlugin: async id => calls.push(["disable", id]), enablePlugin: async id => calls.push(["enable", id]) },
    };
    return { app, calls, files };
  };
  const reloads = [];
  const live = { settings: { autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0 }, async saveSettings() {}, automaticsManager: { reload: (...kinds) => reloads.push(kinds) } };
  const first = appOf(live);
  assert.equal(await restoreObsidianGit(first.app), true);
  assert.deepEqual(reloads, [["commit", "push", "pull"]]);
  assert.equal(live.settings.autoSaveInterval, 5);
  const older = { settings: { autoSaveInterval: 0 }, async saveSettings() {} };
  const second = appOf(older);
  await restoreObsidianGit(second.app);
  assert.deepEqual(second.calls, [["disable", "obsidian-git"], ["enable", "obsidian-git"]], "a build without the timer manager is reloaded");
});

test("the Git identity stamp changes with the vault's Git config and is empty outside a repository", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-identity-stamp-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { identityStamp } = loadLocal(path.resolve(__dirname, "../../orbit-core/node/git-config-stamp.js"), {});
  const env = { HOME: root, XDG_CONFIG_HOME: path.join(root, "xdg") };
  assert.equal(await identityStamp(root, { env }), "");
  fs.mkdirSync(path.join(root, ".git"));
  fs.writeFileSync(path.join(root, ".git", "config"), "[user]\n\temail = 1+octocat@users.noreply.github.com\n");
  const first = await identityStamp(root, { env });
  assert.notEqual(first, "");
  assert.equal(await identityStamp(root, { env }), first);
  fs.writeFileSync(path.join(root, ".gitconfig"), "[user]\n\tname = Octocat\n");
  assert.notEqual(await identityStamp(root, { env }), first, "a new user config changes the stamp");
});

test("discussion projections run again only when the journal or the task records changed", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  host.state.extension.ready = true;
  const projections = () => host.state.calls.filter(call => call === "workspace.projections").length;
  const before = projections();
  await host.plugin.backgroundRefresh(false);
  await host.plugin.backgroundRefresh(false);
  assert.equal(projections(), before + 1);
  host.state.journal.revisionValue += 1;
  await host.plugin.backgroundRefresh(false);
  assert.equal(projections(), before + 2);
  host.state.workspace.recordsRevision += 1;
  await host.plugin.backgroundRefresh(false);
  assert.equal(projections(), before + 3);
});

test("creating an attributed note re-reads the Git identity but not the journal", async t => {
  const host = await started({ folders: ["Notes"] });
  t.after(() => host.plugin.unload());
  await host.plugin.refresh({ identity: true });
  await host.plugin.access.ready();
  host.app.vault.create = async filePath => new TFile(filePath);
  const refreshes = host.state.journalRefreshes.length, reads = host.state.identityReads;
  await host.plugin.createAttributedNote("Notes/New.md", "octocat");
  assert.equal(host.state.journalRefreshes.length, refreshes);
  assert.equal(host.state.identityReads, reads + 1);
});

test("avatars of one render share one member list instead of copying the roster per avatar", async t => {
  const host = await started();
  t.after(() => host.plugin.unload());
  await host.plugin.refresh({ identity: true });
  let lists = 0;
  const list = host.state.journal.list.bind(host.state.journal);
  host.state.journal.list = kind => { if (kind === "member") lists += 1; return list(kind); };
  host.state.journal.revisionValue += 1;
  const parent = host.plugin.statusEl;
  for (let avatar = 0; avatar < 50; avatar++) {
    host.plugin.api.renderPerson(parent, "octocat");
    host.plugin.api.personColor("octocat");
  }
  assert.equal(lists, 1);
  const copy = host.plugin.api.getMembers();
  copy.push({ id: "intruder" });
  assert.equal(host.plugin.api.getMembers().some(member => member.id === "intruder"), false, "callers still get their own copies");
});

test("the access rules load reads the two rule files and only checks that the sync file exists", async t => {
  const files = { "Tools/obsidian/access.json": "{\"schema\":1,\"enforce\":false,\"rules\":{}}", "Tools/obsidian/sync.json": "{\"maintainers\":[\"octocat\"]}", "Tools/obsidian/team.json": "{}" };
  const host = await started({ files });
  t.after(() => host.plugin.unload());
  await host.plugin.access.ready();
  const reads = host.state.io.filter(([kind]) => kind === "read").map(([, filePath]) => filePath);
  assert.deepEqual(reads.filter(filePath => filePath.startsWith("Tools/")).sort(), ["Tools/obsidian/access.json", "Tools/obsidian/protection.json"]);
  assert.equal(host.plugin.access.managed, true);
});

test("the guide starts once startup is idle after the reminders, and Orbit Sync's first cycle when Sync is on", async t => {
  const plugins = { enabledPlugins: new Set(["orbit-sync"]), plugins: { "orbit-sync": { api: { version: 1, status: () => ({ state: "syncing" }) } } }, manifests: {} };
  const host = await ready({ files: LAYOUT_2, plugins });
  t.after(() => host.plugin.unload());
  const startup = scheduler(host);
  for (let step = 0; step < 40 && !startup.reached("idle"); step++) await host.clock.advance(1000);
  assert.equal(host.plugin.guide.started, undefined, "the guide waits for Orbit Sync's first cycle");
  startup.signal("sync:first-cycle");
  for (let step = 0; step < 20 && !host.plugin.guide.started; step++) await host.clock.advance(1000);
  assert.equal(host.plugin.guide.started, true);
  assert.equal(host.clock.timerDelays().includes(5000), false, "no five-second guide poll");
});

test("identity and journal changes reach the change bus with their details", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  const bus = host.app[Symbol.for("orbit.changes.v1")];
  const seen = [];
  bus.subscribe(["identity.actor", "store.records"], (detail, kind) => seen.push({ kind, detail: plain(detail) }));
  host.state.journal.config.onChange({ keys: ["decision/d1"], places: ["events"] });
  host.state.login = "another-login";
  await host.plugin.refresh({ identity: true, journal: false });
  await host.clock.advance(200);
  assert.deepEqual(seen.map(entry => entry.kind).sort(), ["identity.actor", "store.records"]);
  assert.deepEqual(seen.find(entry => entry.kind === "store.records").detail, { keys: ["decision/d1"], places: ["events"] });
  const collab = host.triggers.filter(entry => entry.name === "orbit-collab:changed").at(-1);
  assert.deepEqual(plain(collab.args[0]), { keys: ["decision/d1"], places: ["events"] }, "the previous build's event carries the same detail");
  host.state.journal.config.onChange({ keys: null, places: [] });
  await host.clock.advance(200);
  assert.deepEqual(plain(host.triggers.filter(entry => entry.name === "orbit-collab:changed").at(-1).args[0]), { keys: null, places: [] }, "a change the journal cannot name says so, and readers read everything");
});

test("the device record and the diagnostics writer wait for the store layout read from the disk, and never write into Agent/", async t => {
  const host = await started({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.plugin.refresh({ identity: true });
  await host.plugin.announceDevice();
  assert.equal(host.state.io.filter(([kind]) => kind === "write" || kind === "mkdir").length, 0, "nothing is written before the layout check");
  await host.layout();
  for (let step = 0; step < 10; step++) await host.clock.advance(1000);
  const written = host.state.io.filter(([kind]) => kind === "write" || kind === "mkdir").map(([, filePath]) => filePath);
  assert.ok(written.some(filePath => /^Collaboration\/state\/devices\/octocat--[0-9a-f-]+\.json$/.test(filePath)), written.join(", "));
  assert.equal(written.some(filePath => filePath.startsWith("Agent")), false);
});

test("api.warming answers with the journal's batch in flight", async t => {
  const host = await started();
  t.after(() => host.plugin.unload());
  const batch = Promise.resolve(true);
  host.state.warmingBatch = batch;
  assert.equal(host.plugin.api.warming(["decision/d1"]), batch);
  assert.deepEqual(host.state.warmings, [["decision/d1"]]);
});

test("a vault without a usable Git identity still starts its tasks, reminders and journal", async t => {
  const host = await createIdentityHost({ files: LAYOUT_2 });
  host.state.identityFailure = "Cannot read this vault's Git repository. Git must be installed and the vault must be a repository.";
  await host.plugin.onload();
  t.after(() => host.plugin.unload());
  await host.layout();
  assert.equal(host.plugin.getActor(), null);
  assert.equal(host.state.extension.ready, true);
  assert.equal(host.plugin.issues.startup, undefined);
  assert.equal(host.state.reminders.started, true);
});

test("onload registers the mention editor, so mention pills and suggestions wait for no startup step", async t => {
  const host = await started();
  t.after(() => host.plugin.unload());
  assert.ok(host.state.calls.includes("extension.registerEditor"));
  assert.equal(host.state.calls.includes("extension.start"), false);
});

test("every store file that the journal reads reaches the journal from Identity's vault events", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  const sandbox = createSandbox({});
  const layout = sandbox.require(path.resolve(__dirname, "../../orbit-core/collab/store-layout.js"));
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const { Journal } = sandbox.require(path.resolve(__dirname, "../../orbit-core/collab/journal.js"));
  const journal = new Journal({ adapter: {}, storeEvents: true });
  const id = "0be1c180-e617-4bbc-ae89-a89372c03e0f";
  const paths = [
    `Collaboration/log/events/2026-11/${id}.json`, `Collaboration/log/packs/events/${id}.json`, `Collaboration/log/purged/${id}.json`,
    `Collaboration/log/flags/${id}.json`, `Collaboration/log/admin/2026-11/${id}.json`, "Collaboration/log/events/README.md",
    "Collaboration/log/events/2026-11/stray.md", `Collaboration/log/history/2026-11/${id}.json`, `Collaboration/log/documents/2026-11/${id}.json`,
    "Collaboration/log/diagnostics/2026-11/octocat--device.jsonl", "Collaboration/state/accounts/octocat/notify--device.json",
    "Collaboration/state/boards/board.json", "Collaboration/log/explorer/2026-11/explorer.json", "Collaboration/team/team.json",
    "Collaboration/state/devices/octocat--11111111-1111-4111-8111-111111111111.json", "Notes/a.md",
  ];
  const reported = [];
  for (const filePath of paths) {
    host.state.storeChanges.length = 0;
    host.vault.emit("create", new TFile(filePath));
    if (journal.storeChanged([filePath])) {
      assert.deepEqual(host.state.storeChanges, [[filePath]], filePath);
      reported.push(filePath);
    }
  }
  assert.equal(reported.length, 6, "the five journal places and a stray file in one of them");
});

test("a pull that arrives while the previous pull's files are read is read right after it, not at the next store event", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.clock.advance(1000);
  host.state.journalRefreshes.length = 0;
  const gate = deferred();
  host.state.journalHook = () => gate.promise;
  host.workspace.trigger("orbit-sync:pulled", { before: "a", after: "b", added: [EVENT], modified: [], deleted: [] });
  await host.settle();
  host.workspace.trigger("orbit-sync:pulled", { before: "b", after: "c", added: [FLAG], modified: [], deleted: [] });
  await host.settle();
  host.state.journalHook = null;
  gate.resolve();
  await host.settle();
  assert.deepEqual(plain(host.state.journalRefreshes), [{ paths: [EVENT] }, { paths: [FLAG] }]);
});

test("Identity's journal writes read nothing first while the journal is healthy, and refuse in the member's language while it has diagnostics", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.clock.advance(5000);
  let writes = 0;
  host.state.journal.mutate = async (kind, id, patch) => { writes += 1; return { kind, id, values: patch, heads: [], conflicts: {}, history: [] }; };
  const refreshes = host.state.journalRefreshes.length;
  await host.plugin.mutate("decision", "d1", { title: "A" }, {});
  assert.equal(writes, 1);
  assert.equal(host.state.journalRefreshes.length, refreshes, "the journal catches up inside its own write");
  host.state.journalErrors = [{ path: EVENT, message: "Invalid record." }];
  await host.plugin.refresh().catch(() => {});
  await assert.rejects(host.plugin.mutate("decision", "d1", { title: "B" }, {}), /diagnostic/);
  assert.equal(writes, 1);
});

test("the member list is empty, not an error, while Identity has no journal yet, as when it is turned on again with a note open", async t => {
  const host = await createIdentityHost({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  assert.equal(host.plugin.journal, undefined);
  assert.deepEqual(host.plugin.memberList(), []);
  assert.deepEqual(host.plugin.getMembers(), []);
  assert.equal(host.plugin.membersMemo ?? null, null, "nothing is remembered before the journal exists");
});

test("the member list's revision rises when the roster or a member card changes, and orbit-identity:changed fires once for it", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await host.clock.advance(1000);
  assert.equal(host.plugin.api.membersReady(), true);
  const revision = host.plugin.api.membersRevision(), broadcasts = host.count("orbit-identity:changed");
  host.state.journal.records.set("member/alice", { kind: "member", id: "alice", values: { label: "Alice", aliases: [] }, heads: ["h1"], conflicts: {}, history: [] });
  host.state.journal.revisionValue += 1;
  host.state.journal.config.onChange({ keys: ["member/alice"], places: ["events"] });
  assert.equal(host.plugin.api.membersRevision(), revision + 1);
  assert.equal(host.count("orbit-identity:changed"), broadcasts + 1);
  host.state.journal.revisionValue += 1;
  host.state.journal.config.onChange({ keys: ["decision/d1"], places: ["events"] });
  assert.equal(host.plugin.api.membersRevision(), revision + 1, "a change of other records keeps the member list's revision");
  assert.equal(host.count("orbit-identity:changed"), broadcasts + 1);
  host.state.workspace.roster = [{ id: "bob", label: "Bob" }];
  host.workspace.trigger("orbit-workspace:changed", { revision: 1 });
  assert.equal(host.plugin.api.membersRevision(), revision + 2);
  assert.equal(host.count("orbit-identity:changed"), broadcasts + 2, "the roster's first load reaches the avatars drawn before it");
});

test("the workspace's first publication signals identity:workspace, and a failed task-history save shows as a status issue", async t => {
  const host = await createIdentityHost({ files: LAYOUT_2 });
  const gate = deferred();
  host.state.journalHook = () => gate.promise;
  await host.plugin.onload();
  t.after(() => { gate.resolve(); host.plugin.unload(); });
  await host.layout();
  assert.equal(scheduler(host).reached("identity:workspace"), false);
  host.state.workspace.published.resolve();
  await host.settle();
  assert.equal(scheduler(host).reached("identity:workspace"), true, "the restored index counts as the first publication");
  host.state.workspace.persistenceIssue = "EACCES: permission denied";
  host.workspace.trigger("orbit-workspace:changed", { persistence: "EACCES: permission denied" });
  assert.match(host.plugin.issues["history-persistence"], /EACCES/);
  assert.equal(host.plugin.statusEl.dataset.state, "error");
  host.state.workspace.persistenceIssue = "";
  host.workspace.trigger("orbit-workspace:changed", { persistence: "" });
  assert.equal(host.plugin.issues["history-persistence"], undefined);
  assert.equal(host.plugin.api.membersReady(), false, "the member list can still change while the collaboration start runs");
  for (let step = 0; step < 40 && !scheduler(host).reached("idle"); step++) await host.clock.advance(1000);
  assert.equal(host.plugin.api.membersReady(), true, "a start that never ends holds Orbit Sync's hook back no longer than startup");
});

test("a created, deleted or renamed file forgets only its own physical path checks; an event without a path forgets them all", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  host.vault.emit("create", new TFile("Notes/a.md"));
  const registry = globalThis[Symbol.for("orbit.vaultPaths.v1")];
  assert.ok(registry.forgotten.has("Notes/a.md"));
  registry.checks.set("seed", { at: Date.now(), outside: false, relative: "Elsewhere/b.md" });
  host.vault.emit("rename", new TFile("Notes/c.md"), "Notes/b.md");
  assert.ok(registry.forgotten.has("Notes/c.md") && registry.forgotten.has("Notes/b.md"));
  assert.ok(registry.checks.has("seed"), "the checks of other paths stay");
  host.vault.emit("delete", {});
  assert.equal(registry.checks.size, 0);
});

test("the request router answers an unknown operation and a missing whiteboard layout with stable error codes beside the earlier ones, and counts scanned items without copying them", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await assert.rejects(host.plugin.request({ operation: "nope" }), error => error.code === "UNKNOWN_OPERATION" && error.detail === "ORBIT_REQUEST_UNKNOWN_OPERATION");
  await assert.rejects(host.plugin.request({ operation: "board.layout.get" }), error => error.code === "PLUGIN_DISABLED" && error.detail === "ORBIT_BOARD_LAYOUT_UNSUPPORTED");
  host.state.workspace.records.set("t1", { id: "t1" });
  host.state.workspace.list = () => { throw new Error("the scan answer copies the records"); };
  host.state.workspace.persistenceIssue = "disk full";
  const scanned = await host.plugin.request({ operation: "workspace.scan" });
  assert.equal(scanned.items, 1);
  assert.equal(scanned.persistence, "disk full");
});

test("the request router refuses a parameter its operation does not take, naming the ones it takes, instead of ignoring it", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  await assert.rejects(host.plugin.request({ operation: "history.query", entityId: "t1", limit: 2 }), error => error.code === "INVALID_ARGUMENT" && /entityId/.test(error.message) && /id, limit/.test(error.message));
  await assert.rejects(host.plugin.request({ operation: "workspace.scan", path: "a.md" }), error => error.code === "INVALID_ARGUMENT" && /path/.test(error.message));
  await assert.rejects(host.plugin.request([]), error => error.code === "INVALID_ARGUMENT");
  await assert.rejects(host.plugin.request({ operation: "history.compact" }), error => error.code === "FORBIDDEN");
});

test("diagnostics.stats names this device's diagnostics file inside the store's diagnostics place", async t => {
  const host = await ready({ files: LAYOUT_2 });
  t.after(() => host.plugin.unload());
  for (let step = 0; step < 10 && !host.plugin.diagnosticsKey; step++) await host.clock.advance(1000);
  assert.ok(host.plugin.diagnosticsKey);
  const stats = await host.plugin.request({ operation: "diagnostics.stats" });
  assert.match(stats.file, /^Collaboration\/log\/diagnostics\/\d{4}-\d{2}\/octocat--[0-9a-f-]+\.jsonl$/);
});

test("the API names Identity's problems for views that explain an empty state, and shares Identity's refresh in flight", async t => {
  const host = await createIdentityHost({ files: LAYOUT_2 });
  host.state.identityFailure = "Git is not installed";
  await host.plugin.onload();
  t.after(() => host.plugin.unload());
  await host.layout();
  assert.ok(host.plugin.api.problems().some(problem => /Git is not installed/.test(problem)));
  const pending = host.plugin.refresh();
  assert.equal(host.plugin.api.currentRefresh(), pending);
  await pending.catch(() => {});
});

test("the mark of an archived or deleted link that cannot be drawn is reported and leaves the rest of the page to the other plugins", async t => {
  const host = await createIdentityHost({ files: LAYOUT_2 }), processors = [], reported = [];
  t.after(() => host.plugin.unload());
  host.plugin.registerMarkdownPostProcessor = processor => processors.push(processor);
  await host.plugin.onload();
  await host.layout();
  host.app.orbitDiagnostics = { push: record => reported.push(record) };
  const section = { querySelector: () => ({}), querySelectorAll() { throw new Error("The section left the page"); } };
  assert.equal(processors.length, 1, "Identity's own processor for links");
  assert.equal(processors[0](section, { sourcePath: "Notes/a.md" }), undefined);
  assert.deepEqual(reported.map(record => [record.plugin, record.data.error.message]), [["orbit-identity", "The section left the page"]]);
});
