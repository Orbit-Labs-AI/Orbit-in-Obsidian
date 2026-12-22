import { test, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

import { documentFixture, tick, storageApp, identityStub, loadPlugin, bootPlugin, srcDir, coreDir, loadLocal, host } from "./helpers-margin.mjs";

const require = createRequire(import.meta.url);
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { changeBus } = require("../../orbit-core/runtime/change-bus");

const settle = async () => { for (let index = 0; index < 6; index++) await tick(); };
const passage = (path, from, to) => ({ anchor: { kind: "range", path, from, to } });
const keepText = (plugin, place, text) => { const { draft } = plugin.composeDrafts.open(place); draft.text = text; plugin.composeDrafts.keep(draft); };

test("An unsent comment draft survives a reload of Orbit Comments and stays with its account", async () => {
  const Plugin = loadPlugin();
  const app = storageApp(documentFixture()), identity = identityStub({ actor: "alice" });
  app.plugins.plugins["orbit-identity"] = { api: identity.api, settings: {} };
  startupScheduler(app).signal("identity:journal");
  const first = await bootPlugin(Plugin, app);
  await settle();
  keepText(first, passage("a.md", 3, 9), "Half-written thought");
  first.drafts.set("document:t1", { text: "A reply in progress", open: true, parentId: "c2" });
  first.onunload();
  const second = await bootPlugin(Plugin, app);
  await settle();
  assert.equal(second.composeDrafts.open(passage("a.md", 3, 9)).draft.text, "Half-written thought");
  assert.equal(second.drafts.get("document:t1").text, "A reply in progress");
  assert.equal(second.drafts.get("document:t1").parentId, "c2");
  second.onunload();
  identity.setActor("bob");
  const third = await bootPlugin(Plugin, app);
  await settle();
  assert.equal(third.composeDrafts.size, 0);
  third.onunload();
});

test("The note views wait for Identity's journal before their first refresh", async () => {
  const Plugin = loadPlugin();
  const app = storageApp(documentFixture()), identity = identityStub();
  app.plugins.plugins["orbit-identity"] = { api: identity.api, settings: {} };
  const plugin = await bootPlugin(Plugin, app);
  let passes = 0;
  const update = plugin.updateBubbles.bind(plugin);
  plugin.updateBubbles = () => { passes++; update(); };
  await settle();
  assert.equal(passes, 0);
  assert.equal(plugin.viewsStarted, undefined);
  startupScheduler(app).signal("identity:journal");
  await settle();
  assert.equal(passes, 1);
  plugin.onunload();
});

function busScene(overrides = {}) {
  const Plugin = loadPlugin(overrides);
  const doc = documentFixture(), app = storageApp(doc), identity = identityStub({ documents: [{ path: "shown.md", documentHash: "h" }] });
  app.plugins.plugins["orbit-identity"] = { api: identity.api, settings: {} };
  const view = { file: { path: "shown.md" }, contentEl: doc.createElement("div"), getMode: () => "source" };
  app.workspace.getLeavesOfType = type => (type === "markdown" ? [{ view }] : []);
  return { Plugin, app, identity, view };
}

async function bootCounting(scene) {
  startupScheduler(scene.app).signal("identity:journal");
  const plugin = await bootPlugin(scene.Plugin, scene.app);
  await settle();
  let passes = 0;
  const update = plugin.updateBubbles.bind(plugin);
  plugin.updateBubbles = () => { passes++; update(); };
  return { plugin, passes: () => passes };
}

test("Record changes refresh the comment views only when a comment, a reaction, an unknown record or an admin place changed", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const scene = busScene();
    const { plugin, passes } = await bootCounting(scene);
    const bus = changeBus(scene.app);
    bus.publish("store.records", { keys: ["task/1", "decision/2"], places: ["events"] });
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 0);
    bus.publish("store.records", { keys: ["task/3", "comment/9"], places: ["events"] });
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 1);
    bus.publish("store.records", { keys: ["0f8e2c"], places: ["events"] });
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 2);
    bus.publish("store.records", { keys: ["task/4"], places: ["admin"] });
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 3);
    bus.publish("vault.content", { paths: ["elsewhere.md"] });
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 3);
    bus.publish("vault.content", { paths: ["shown.md"] });
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 4);
    plugin.onunload();
  } finally {
    mock.timers.reset();
  }
});

test("Legacy change events refresh the views only while no change bus publisher has spoken and they carry no payload", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const scene = busScene();
    const { plugin, passes } = await bootCounting(scene);
    scene.app.workspace.trigger("orbit-workspace:changed", { revision: 3, recordsRevision: 2, records: null, documents: { changed: ["shown.md"], removed: [] } });
    mock.timers.tick(20); await settle();
    assert.equal(passes(), 0);
    scene.app.workspace.trigger("orbit-collab:changed");
    mock.timers.tick(20); await settle();
    assert.equal(passes(), 1);
    changeBus(scene.app).publish("identity.actor", {});
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 2);
    scene.app.workspace.trigger("orbit-collab:changed");
    mock.timers.tick(20); await settle();
    assert.equal(passes(), 2);
    plugin.onunload();
  } finally {
    mock.timers.reset();
  }
});

test("A HEAD move from Orbit Sync's own commit reads no Git, and a pull re-reads only the notes it touched", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  let diffs = 0;
  plugin.changesMoved = () => { diffs++; };
  plugin.changeCache = new Map([["a.md", { value: { all: [] } }], ["b.md", { value: { all: [{ oldPath: "old-b.md" }] } }], ["c.md", { value: { all: [] } }]]);
  plugin.headMoved({ before: "1".repeat(40), after: "2".repeat(40), own: true, added: [], modified: ["a.md"], deleted: [] });
  assert.deepEqual([...plugin.changeCache.keys()], ["a.md", "b.md", "c.md"]);
  plugin.headMoved({ before: "2".repeat(40), after: "3".repeat(40), own: false, added: [], modified: ["a.md"], deleted: ["old-b.md"] });
  assert.deepEqual([...plugin.changeCache.keys()], ["c.md"]);
  assert.equal(plugin.changesHead, "3".repeat(40));
  plugin.headMoved({ before: "3".repeat(40), after: "4".repeat(40), own: false, added: null, modified: null, deleted: null });
  assert.equal(diffs, 1);
  plugin.onunload();
});

test("A superseded snapshot refresh still refreshes the editors of the notes it found changed", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  const reads = [];
  const file = scene.view.file;
  scene.app.vault.read = () => new Promise(resolve => reads.push(resolve));
  scene.app.vault.getAbstractFileByPath = requested => (requested === "shown.md" ? file : null);
  const refreshed = [];
  plugin.refreshCommentEditors = paths => refreshed.push([...(paths || [])]);
  let hash = "h2";
  scene.identity.service.document = requested => (requested === "shown.md" ? { path: "shown.md", documentHash: hash } : null);
  plugin.updateBubbles();
  plugin.updateBubbles();
  for (const resolve of reads.splice(0)) resolve("text");
  await settle();
  assert.ok(refreshed.some(paths => paths.includes("shown.md")), `refreshes: ${JSON.stringify(refreshed)}`);
  plugin.onunload();
});

test("Revealing a thread the margin does not list opens its popover once the margin has synced, before the settle timeout", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const scene = busScene();
    const { plugin } = await bootCounting(scene);
    const rail = { path: "", mode: "", shown: true, cards: new Map(), activate: () => true };
    scene.app.workspace.getActiveViewOfType = () => scene.view;
    plugin.railOf = () => rail;
    const opened = [];
    plugin.showThread = (id) => opened.push(id);
    plugin.flashThread = () => {};
    const done = plugin.focusThread("resolved-thread", { path: "shown.md" });
    await tick();
    assert.deepEqual(opened, []);
    rail.path = "shown.md"; rail.mode = "wide";
    plugin.railChanged();
    await done;
    assert.deepEqual(opened, ["resolved-thread"]);
    plugin.onunload();
  } finally {
    mock.timers.reset();
  }
});

test("Closing a popout window releases its selection toolbar and the toolbar's cleanup", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  const before = plugin.children.size, cleanups = plugin.cleanups.length;
  for (let index = 0; index < 3; index++) {
    const popout = documentFixture();
    const toolbar = plugin.toolbar(popout);
    assert.ok(toolbar);
    plugin.windowClosed(popout);
    assert.equal(toolbar.disposed, true);
  }
  assert.equal(plugin.children.size, before);
  assert.equal(plugin.cleanups.length, cleanups);
  assert.equal(plugin.toolbars.size, 0);
  plugin.onunload();
});

test("The Reading margin takes the Reading view's own scroller, not an embed's preview in the hidden source view", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  const doc = documentFixture(), contentEl = doc.createElement("div");
  const make = (parent, className) => { const el = doc.createElement("div"); el.className = className; parent.appendChild(el); return el; };
  const source = make(contentEl, "markdown-source-view"), embed = make(source, "markdown-embed");
  make(embed, "markdown-preview-view");
  const reading = make(contentEl, "markdown-reading-view"), own = make(reading, "markdown-preview-view");
  assert.ok(plugin.scrollerOf({ contentEl }) === own);
  plugin.onunload();
});

test("Disabling Orbit Comments removes its passage buttons from open Reading views", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  const doc = documentFixture(), section = doc.createElement("div");
  doc.body.appendChild(section);
  let child = null;
  plugin.processor(section, { sourcePath: "shown.md", getSectionInfo: () => ({ text: "Source", lineStart: 0, lineEnd: 0 }), addChild(value) { child = value; value.onload(); } });
  assert.ok(child);
  assert.equal(section.querySelectorAll(".orbit-comments-passage").length, 1);
  plugin.onunload();
  assert.equal(section.querySelectorAll(".orbit-comments-passage").length, 0);
  assert.equal(section.classList.contains("orbit-comments-section"), false);
});

test("A flashed Reading bar is redrawn without its flash once the flash ends", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const scene = busScene();
    const { plugin } = await bootCounting(scene);
    let redraws = 0;
    plugin.readingRefresh = new Set([() => { redraws++; }]);
    plugin.flashThread("t1");
    mock.timers.tick(1000);
    assert.equal(redraws, 0);
    mock.timers.tick(800);
    assert.equal(redraws, 1);
    plugin.onunload();
  } finally {
    mock.timers.reset();
  }
});

test("A second request for a note's older threads joins the load in flight", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  let thaws = 0, release;
  scene.identity.api.thaw = () => { thaws++; return new Promise(resolve => { release = resolve; }); };
  const first = plugin.thawThreads("shown.md"), second = plugin.thawThreads("shown.md");
  assert.ok(first === second);
  assert.ok(plugin.thawingThreads("shown.md") === first);
  await tick();
  release(2);
  assert.equal(await first, 2);
  assert.equal(thaws, 1);
  assert.equal(plugin.thawingThreads("shown.md"), null);
  plugin.onunload();
});

test("The interface language is resolved at the first lookup and again only after it changes", async () => {
  const i18n = loadLocal(path.resolve(srcDir, "../../orbit-core/runtime/i18n.js"), host);
  const scene = busScene({ "../../orbit-core/runtime/i18n": i18n });
  let reads = 0;
  scene.app.vault.getConfig = () => { reads++; return "en"; };
  const { plugin } = await bootCounting(scene);
  i18n.t("Comments");
  const resolved = reads;
  assert.ok(resolved <= 1);
  for (let index = 0; index < 50; index++) i18n.t("Comments");
  assert.equal(reads, resolved);
  assert.equal(i18n.language(), "en");
  scene.app.workspace.trigger("orbit-language:changed");
  for (let index = 0; index < 50; index++) i18n.t("Comments");
  assert.equal(reads, resolved + 1);
  scene.app.plugins.plugins["orbit-identity"].settings.language = "zh-CN";
  for (let index = 0; index < 50; index++) i18n.t("Comments");
  assert.equal(i18n.language(), "zh-CN");
  assert.equal(reads, resolved + 1);
  plugin.onunload();
});

test("A note whose margin is shown counts no threads for its hidden bubble", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  plugin.railShown = () => true;
  const queries = scene.identity.calls.query;
  scene.identity.service.document = requested => (requested === "shown.md" ? { path: "shown.md", documentHash: "changed" } : null);
  plugin.updateBubbles();
  assert.equal(scene.identity.calls.query, queries);
  plugin.railShown = () => false;
  plugin.syncBubbles();
  assert.equal(scene.identity.calls.query, queries + 1);
  plugin.onunload();
});

test("Revealing an attached thread opens its note at once and refreshes the places behind it", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  const order = [];
  scene.identity.api.get = (kind, id) => (id === "t1" ? { id: "t1", values: { documentId: "t1", anchor: { kind: "range", path: "shown.md", quote: "q" } } } : null);
  scene.identity.service.location = () => ({ status: "attached", path: "shown.md", from: 1, to: 2, exact: true, line: 0 });
  scene.identity.service.refresh = () => { order.push("refresh"); return new Promise(() => {}); };
  plugin.openAt = async () => { order.push("open"); };
  plugin.focusThread = async () => { order.push("focus"); };
  const result = await plugin.reveal("t1");
  assert.deepEqual(result, { ok: true, status: "attached" });
  assert.equal(order[0], "open");
  assert.ok(order.includes("focus"));
  assert.ok(order.includes("refresh"));
  plugin.onunload();
});

test("Rendering many Reading sections of a note places its margin once per frame", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  let places = 0;
  const rail = { adapter: { kind: "reading" }, path: "shown.md", place: () => { places++; } };
  plugin.rails.add(rail);
  const doc = documentFixture();
  for (let index = 0; index < 200; index++) plugin.addSection({ el: doc.createElement("div"), info: { text: "x", lineStart: index, lineEnd: index }, path: "shown.md" });
  assert.equal(places, 0);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(places, 1);
  plugin.rails.delete(rail);
  plugin.onunload();
});

test("Scrolling redraws the Reading bars only for scrollers that can hold commented sections", async () => {
  const { ReadingMarks } = loadLocal(path.join(coreDir, "reading-selection.js"), host);
  const doc = documentFixture();
  const plugin = { app: { workspace: { on: () => ({}), offref() {} } }, toolbar: () => ({ hide() {}, show() {}, control: {} }), provider: () => null, sourceSnapshots: new Map() };
  const marks = new ReadingMarks(plugin, doc);
  let redraws = 0;
  marks.redraw = () => { redraws++; };
  const make = className => { const el = doc.createElement("div"); el.className = className; return el; };
  const editor = make("cm-scroller"), reading = make("markdown-preview-view"), embedHost = make("cm-scroller");
  const section = make("orbit-comments-section"); embedHost.appendChild(section);
  marks.scrolled({ target: editor });
  assert.equal(redraws, 0);
  marks.scrolled({ target: reading });
  marks.scrolled({ target: embedHost });
  marks.scrolled({ target: doc });
  assert.equal(redraws, 3);
  marks.dispose();
});

test("A change to a member's record refreshes the comment views, which show member names and colors", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const scene = busScene();
    const { plugin, passes } = await bootCounting(scene);
    changeBus(scene.app).publish("store.records", { keys: ["member/bob"], places: ["events"] });
    mock.timers.tick(200); await settle();
    assert.equal(passes(), 1);
    plugin.onunload();
  } finally {
    mock.timers.reset();
  }
});

test("A payload-less change event from the installed Identity starts the note views at once, while an Identity that signals its milestones is awaited until its journal is ready", async () => {
  for (const signals of [false, true]) {
    const Plugin = loadPlugin();
    const app = storageApp(documentFixture()), identity = identityStub({ extra: signals ? { warming: async () => 0 } : {} });
    app.plugins.plugins["orbit-identity"] = { api: identity.api, settings: {} };
    const plugin = await bootPlugin(Plugin, app);
    await settle();
    app.workspace.trigger("orbit-identity:changed");
    await settle();
    assert.equal(Boolean(plugin.viewsStarted), !signals);
    startupScheduler(app).signal("identity:journal");
    await settle();
    assert.equal(plugin.viewsStarted, true);
    plugin.onunload();
  }
});

function headScene() {
  const moved = [];
  const watchers = [];
  const changesModule = {
    async movedPaths(_app, from) { if (from) moved.push(from); return { head: "9".repeat(40), paths: new Set() }; },
    async listChanges() { return []; }, async openChanges() {}, lastSeen: () => 0, markSeen() {}, registerChangesView() {},
  };
  const gitModule = { watchHead: ({ onChange }) => { watchers.push(onChange); return () => {}; }, useGitLogger() {}, GitHistory: class {}, gitBinary: async () => "git" };
  const scene = busScene({ "../../orbit-collab-core/changes": changesModule, "../../orbit-collab-core/git-history": gitModule });
  scene.app.vault.adapter = { getBasePath: () => "/vault" };
  return { scene, moved, watched: move => watchers.at(-1)(move) };
}

test("A HEAD move that Orbit Sync announced as its own commit reads no Git, whichever of the HEAD watcher and the change bus reports it first", async () => {
  const { scene, moved, watched } = headScene();
  const { plugin } = await bootCounting(scene);
  plugin.watchChanges();
  await settle();
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    plugin.changesHead = "1".repeat(40);
    watched({ before: "1".repeat(40), after: "2".repeat(40), own: false });
    plugin.headMoved({ before: "1".repeat(40), after: "2".repeat(40), own: true, added: [], modified: ["a.md"], deleted: [] });
    mock.timers.tick(5000); await settle();
    plugin.headMoved({ before: "2".repeat(40), after: "3".repeat(40), own: true, added: [], modified: ["a.md"], deleted: [] });
    watched({ before: "2".repeat(40), after: "3".repeat(40), own: false });
    mock.timers.tick(5000); await settle();
    assert.deepEqual(moved, []);
    watched({ before: "3".repeat(40), after: "4".repeat(40), own: false });
    mock.timers.tick(5000); await settle();
    assert.deepEqual(moved, ["3".repeat(40)]);
    plugin.onunload();
  } finally {
    mock.timers.reset();
  }
});

test("A HEAD move that does not follow the last known HEAD is read from that HEAD, so changes in between are not skipped", async () => {
  const { scene, moved } = headScene();
  const { plugin } = await bootCounting(scene);
  plugin.watchChanges();
  await settle();
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    plugin.changesHead = "1".repeat(40);
    plugin.headMoved({ before: "2".repeat(40), after: "3".repeat(40), own: true, added: [], modified: ["a.md"], deleted: [] });
    mock.timers.tick(5000); await settle();
    assert.deepEqual(moved, ["1".repeat(40)]);
    plugin.headMoved({ before: "4".repeat(40), after: "5".repeat(40), own: false, added: [], modified: ["b.md"], deleted: [] });
    mock.timers.tick(5000); await settle();
    assert.deepEqual(moved, ["1".repeat(40), "9".repeat(40)]);
    plugin.onunload();
  } finally {
    mock.timers.reset();
  }
});

test("Orbit Comments reports unsaved work while a composer holds text, a comment is being sent or a reply's write is pending, and never for drafts and failed replies, which the device keeps", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  keepText(plugin, passage("shown.md", 1, 4), "Kept for later");
  plugin.drafts.set("document:t1", { text: "A kept reply", open: true });
  assert.equal(plugin.hasUnsavedWork(), false);
  const draft = { busy: false, editor: { getValue: () => "" } }, rail = { draft };
  plugin.rails.add(rail);
  assert.equal(plugin.hasUnsavedWork(), false);
  draft.editor.getValue = () => "Typing";
  assert.equal(plugin.hasUnsavedWork(), true);
  draft.editor.getValue = () => " "; draft.busy = true;
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.rails.delete(rail);
  plugin.popoverInstance = { current: { sender: { busy: true } }, close() {} };
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.popoverInstance = { current: { sender: { busy: false }, editor: { getValue: () => "In the popover" } }, close() {} };
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.popoverInstance = null;
  plugin.drafts.get("document:t1").pendingPosts = [{ state: "sent" }];
  assert.equal(plugin.hasUnsavedWork(), false);
  plugin.drafts.get("document:t1").pendingPosts = [{ state: "pending" }];
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.drafts.get("document:t1").pendingPosts = [{ token: "p1", state: "failed", text: "A reply that failed" }];
  assert.equal(plugin.hasUnsavedWork(), false);
  const kept = [...scene.app.stored.values()].join();
  assert.ok(["Kept for later", "A kept reply", "A reply that failed"].every(words => kept.includes(words)));
  plugin.onunload();
  assert.equal(plugin.hasUnsavedWork(), false);
});

test("Orbit Comments holds back a reload while the device cannot keep an unsent reply, an edit or a new comment, and says so once", async () => {
  const notices = [], { Notice } = host;
  host.Notice = class { constructor(text) { notices.push(text); } };
  try {
    const scene = busScene(), { plugin } = await bootCounting(scene), draft = { text: "", open: true };
    plugin.drafts.set("document:t1", draft);
    assert.equal(plugin.hasUnsavedWork(), false);
    scene.app.storageLimit = 0;
    for (const write of [
      () => { draft.pendingPosts = [{ token: "p1", state: "failed", text: "A reply that failed" }]; },
      () => { draft.pendingPosts = []; draft.editDrafts = { c1: { text: "Half rewritten", original: "Short" } }; },
      () => { draft.editDrafts = {}; keepText(plugin, passage("shown.md", 1, 4), "A new comment"); },
    ]) {
      write();
      assert.equal(plugin.hasUnsavedWork(), true);
    }
    assert.deepEqual(notices, ["What you are writing in comments cannot be kept on this device right now. Send it, or copy it before you close Obsidian."]);
    scene.app.storageLimit = Infinity;
    assert.equal(plugin.hasUnsavedWork(), false);
    assert.ok([...scene.app.stored.values()].join().includes("A new comment"));
    plugin.onunload();
  } finally { host.Notice = Notice; }
});

test("The Reading margin finds a passage's place inside its rendered section", async () => {
  const scene = busScene();
  const { plugin } = await bootCounting(scene);
  const doc = scene.app.document, section = doc.createElement("p"), text = doc.createElement("text");
  text.textContent = "Alpha line"; text.parentElement = section; section.appendChild(text); doc.body.appendChild(section);
  doc.createTreeWalker = () => { let seen = false; return { nextNode: () => { if (seen) return null; seen = true; return text; } }; };
  doc.createRange = () => ({ setStart() {}, setEnd() {}, getClientRects: () => [{ left: 10, right: 40, width: 30, top: 64, bottom: 80 }] });
  const snapshot = { text: "Alpha line\nBeta line", hash: "h" };
  assert.equal(plugin.sectionTop({ el: section, info: { lineStart: 0, lineEnd: 0 } }, snapshot, 2), 64);
  assert.equal(plugin.sectionTop({ el: section, info: { lineStart: 0, lineEnd: 0 } }, snapshot, 14), null);
  plugin.onunload();
});

test("The note views key their shared state on the comments revision and never build the listing's signature", async () => {
  const scene = busScene();
  let signatures = 0, revision = 1;
  scene.identity.service.index = () => ({ get signature() { signatures++; return "s"; } });
  Object.defineProperty(scene.identity.service, "commentsRevision", { get: () => revision, configurable: true });
  const { plugin } = await bootCounting(scene);
  const dirty = [];
  plugin.updateSnapshots = async (_docs, paths) => { dirty.push([...paths]); };
  plugin.updateBubbles();
  plugin.updateBubbles();
  revision = 2;
  plugin.updateBubbles();
  assert.deepEqual(dirty.slice(-3), [[], [], ["shown.md"]]);
  assert.equal(signatures, 0);
  plugin.onunload();
});

test("A member's own choice of showing resolved threads applies once Identity knows the account, also when Orbit Comments loaded first", async () => {
  const Plugin = loadPlugin();
  const app = storageApp(documentFixture()), identity = identityStub({ actor: "" });
  app.stored.set("orbit-comments-show-resolved:alice", JSON.stringify(true));
  app.plugins.plugins["orbit-identity"] = { api: identity.api, settings: {} };
  const plugin = await bootPlugin(Plugin, app);
  await settle();
  assert.equal(plugin.settings.showResolved, false);
  identity.setActor("alice");
  startupScheduler(app).signal("identity:journal");
  await settle();
  assert.equal(plugin.settings.showResolved, true);
  plugin.onunload();
});
