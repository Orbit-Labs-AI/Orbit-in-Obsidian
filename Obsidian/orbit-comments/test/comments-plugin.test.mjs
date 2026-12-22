import { test } from "node:test";
import assert from "node:assert/strict";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { commentsHost, installIdentity } from "./helpers-host.mjs";

const passage = (path, from, to) => ({ anchor: { kind: "range", path, from, to } });
const keepText = (plugin, place, text) => { const { draft } = plugin.composeDrafts.open(place); draft.text = text; plugin.composeDrafts.keep(draft); };

test("An unsent comment draft survives a reload of Orbit Comments and stays with its account", async t => {
  const scene = await pluginScene(t, { actor: "alice" }), { identity } = scene;
  scene.startup.signal("identity:journal");
  const first = await scene.boot();
  await scene.clock.frame();
  keepText(first, passage("a.md", 3, 9), "Half-written thought");
  first.drafts.set("document:t1", { text: "A reply in progress", open: true, parentId: "c2" });
  await scene.unload("orbit-comments");
  const second = await scene.boot();
  await scene.clock.frame();
  assert.equal(second.composeDrafts.open(passage("a.md", 3, 9)).draft.text, "Half-written thought");
  assert.equal(second.drafts.get("document:t1").text, "A reply in progress");
  assert.equal(second.drafts.get("document:t1").parentId, "c2");
  await scene.unload("orbit-comments");
  identity.setActor("bob");
  const third = await scene.boot();
  await scene.clock.frame();
  assert.equal(third.composeDrafts.size, 0);
  third.unload();
});

test("The note views wait for Identity's journal before their first refresh", async t => {
  const scene = await pluginScene(t);
  const plugin = await scene.boot();
  let passes = 0;
  const update = plugin.updateBubbles.bind(plugin);
  plugin.updateBubbles = () => { passes++; update(); };
  await scene.clock.frame();
  assert.equal(passes, 0);
  assert.equal(plugin.viewsStarted, undefined);
  scene.startup.signal("identity:journal");
  await scene.clock.frame();
  assert.equal(passes, 1);
  plugin.unload();
});

async function pluginScene(t, { overrides, actor, documents, extra } = {}) {
  const scene = commentsHost(t, { overrides, files: { "shown.md": "text" } });
  const identity = installIdentity(scene, { actor, documents, extra });
  const { startupScheduler } = scene.box.source("orbit-core/runtime/startup.js");
  const { changeBus } = scene.box.source("orbit-core/runtime/change-bus.js");
  await scene.start();
  return Object.assign(scene, { identity, startup: startupScheduler(scene.app), bus: changeBus(scene.app) });
}

async function busScene(t, overrides) {
  const scene = await pluginScene(t, { overrides, documents: [{ path: "shown.md", documentHash: "h" }] });
  const leaf = scene.workspace.getLeaf();
  await leaf.openFile(scene.vault.getFileByPath("shown.md"));
  return Object.assign(scene, { view: leaf.view });
}

async function bootCounting(scene) {
  scene.startup.signal("identity:journal");
  const plugin = await scene.boot();
  await scene.clock.frame();
  let passes = 0;
  const update = plugin.updateBubbles.bind(plugin);
  plugin.updateBubbles = () => { passes++; update(); };
  return { plugin, passes: () => passes };
}

test("Record changes refresh the comment views only when a comment, a reaction, an unknown record or an admin place changed", async t => {
  const scene = await busScene(t);
  const { plugin, passes } = await bootCounting(scene);
  const bus = scene.bus;
  bus.publish("store.records", { keys: ["task/1", "decision/2"], places: ["events"] });
  await scene.clock.advance(200);
  assert.equal(passes(), 0);
  bus.publish("store.records", { keys: ["task/3", "comment/9"], places: ["events"] });
  await scene.clock.advance(200);
  assert.equal(passes(), 1);
  bus.publish("store.records", { keys: ["0f8e2c"], places: ["events"] });
  await scene.clock.advance(200);
  assert.equal(passes(), 2);
  bus.publish("store.records", { keys: ["task/4"], places: ["admin"] });
  await scene.clock.advance(200);
  assert.equal(passes(), 3);
  bus.publish("vault.content", { paths: ["elsewhere.md"] });
  await scene.clock.advance(200);
  assert.equal(passes(), 3);
  bus.publish("vault.content", { paths: ["shown.md"] });
  await scene.clock.advance(200);
  assert.equal(passes(), 4);
  plugin.unload();
});

test("Legacy change events refresh the views only while no change bus publisher has spoken and they carry no payload", async t => {
  const scene = await busScene(t);
  const { plugin, passes } = await bootCounting(scene);
  scene.app.workspace.trigger("orbit-workspace:changed", { revision: 3, recordsRevision: 2, records: null, documents: { changed: ["shown.md"], removed: [] } });
  await scene.clock.advance(20);
  assert.equal(passes(), 0);
  scene.app.workspace.trigger("orbit-collab:changed");
  await scene.clock.advance(20);
  assert.equal(passes(), 1);
  scene.bus.publish("identity.actor", {});
  await scene.clock.advance(200);
  assert.equal(passes(), 2);
  scene.app.workspace.trigger("orbit-collab:changed");
  await scene.clock.advance(20);
  assert.equal(passes(), 2);
  plugin.unload();
});

test("A HEAD move from Orbit Sync's own commit reads no Git, and a pull re-reads only the notes it touched", async t => {
  const scene = await busScene(t);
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
  plugin.unload();
});

test("A superseded snapshot refresh still refreshes the editors of the notes it found changed", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  const reads = [];
  scene.app.vault.read = () => new Promise(resolve => reads.push(resolve));
  const refreshed = [];
  plugin.refreshCommentEditors = paths => refreshed.push([...(paths || [])]);
  const hash = "h2";
  scene.identity.service.document = requested => (requested === "shown.md" ? { path: "shown.md", documentHash: hash } : null);
  plugin.updateBubbles();
  plugin.updateBubbles();
  assert.equal(reads.length, 2);
  for (const resolve of reads.splice(0)) resolve("text");
  await scene.clock.frame();
  assert.ok(refreshed.some(paths => paths.includes("shown.md")), `refreshes: ${JSON.stringify(refreshed)}`);
  plugin.unload();
});

test("Revealing a thread the margin does not list opens its popover once the margin has synced, before the settle timeout", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  const rail = { path: "", mode: "", shown: true, cards: new Map(), activate: () => true };
  plugin.railOf = () => rail;
  const opened = [];
  plugin.showThread = (id) => opened.push(id);
  plugin.flashThread = () => {};
  const done = plugin.focusThread("resolved-thread", { path: "shown.md" });
  await scene.clock.settle();
  assert.deepEqual(opened, []);
  rail.path = "shown.md"; rail.mode = "wide";
  plugin.railChanged();
  await done;
  assert.deepEqual(opened, ["resolved-thread"]);
  plugin.unload();
});

test("Closing a popout window releases its selection toolbar and the toolbar's cleanup", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  const before = plugin._children.length, cleanups = plugin._events.length;
  for (let index = 0; index < 3; index++) {
    const popout = scene.dom.openWindow().document;
    const toolbar = plugin.toolbar(popout);
    assert.ok(toolbar);
    scene.workspace.trigger("window-close", null, popout.defaultView);
    scene.dom.closeWindow(popout.defaultView);
    assert.equal(toolbar.disposed, true);
  }
  assert.equal(plugin._children.length, before);
  assert.equal(plugin._events.length, cleanups);
  assert.equal(plugin.toolbars.size, 0);
  plugin.unload();
});

test("The Reading margin takes the Reading view's own scroller, not an embed's preview in the hidden source view", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  const { contentEl } = scene.view;
  const source = contentEl.querySelector(".markdown-source-view");
  source.createDiv("markdown-embed").createDiv("markdown-preview-view");
  const own = contentEl.querySelector(".markdown-reading-view .markdown-preview-view");
  assert.ok(own && plugin.scrollerOf(scene.view) === own);
  plugin.unload();
});

test("Disabling Orbit Comments removes its passage buttons from open Reading views", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  const { doc } = scene, section = doc.createElement("div");
  doc.body.appendChild(section);
  let child = null;
  const [processSection] = scene.postProcessors;
  processSection(section, { sourcePath: "shown.md", getSectionInfo: () => ({ text: "Source", lineStart: 0, lineEnd: 0 }), addChild(value) { child = value; value.load(); } });
  assert.ok(child);
  assert.equal(section.querySelectorAll(".orbit-comments-passage").length, 1);
  plugin.unload();
  assert.equal(section.querySelectorAll(".orbit-comments-passage").length, 0);
  assert.equal(section.classList.contains("orbit-comments-section"), false);
});

test("A flashed Reading bar is redrawn without its flash once the flash ends", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  let redraws = 0;
  plugin.readingRefresh = new Set([() => { redraws++; }]);
  plugin.flashThread("t1");
  await scene.clock.advance(1000);
  assert.equal(redraws, 0);
  await scene.clock.advance(800);
  assert.equal(redraws, 1);
  plugin.unload();
});

test("A second request for a note's older threads joins the load in flight", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  let thaws = 0, release;
  scene.identity.api.thaw = () => { thaws++; return new Promise(resolve => { release = resolve; }); };
  const first = plugin.thawThreads("shown.md"), second = plugin.thawThreads("shown.md");
  assert.ok(first === second);
  assert.ok(plugin.thawingThreads("shown.md") === first);
  await scene.clock.settle();
  release(2);
  assert.equal(await first, 2);
  assert.equal(thaws, 1);
  assert.equal(plugin.thawingThreads("shown.md"), null);
  plugin.unload();
});

test("The interface language is resolved at the first lookup and again only after it changes", async t => {
  const scene = await busScene(t), i18n = scene.box.source("orbit-core/runtime/i18n.js");
  scene.obsidian.getLanguage = undefined;
  let reads = 0;
  const getConfig = scene.vault.getConfig.bind(scene.vault);
  t.mock.method(scene.vault, "getConfig", key => { if (key !== "language") return getConfig(key); reads++; return "en"; });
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
  plugin.unload();
});

test("A note whose margin is shown counts no threads for its hidden bubble", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  plugin.railShown = () => true;
  const queries = scene.identity.calls.query;
  scene.identity.service.document = requested => (requested === "shown.md" ? { path: "shown.md", documentHash: "changed" } : null);
  plugin.updateBubbles();
  assert.equal(scene.identity.calls.query, queries);
  plugin.railShown = () => false;
  plugin.syncBubbles();
  assert.equal(scene.identity.calls.query, queries + 1);
  plugin.unload();
});

test("Revealing an attached thread opens its note at once and refreshes the places behind it", async t => {
  const scene = await busScene(t);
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
  plugin.unload();
});

test("Rendering many Reading sections of a note places its margin once per frame", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  let places = 0;
  const rail = { adapter: { kind: "reading" }, path: "shown.md", place: () => { places++; } };
  plugin.rails.add(rail);
  const { doc } = scene;
  for (let index = 0; index < 200; index++) plugin.addSection({ el: doc.createElement("div"), info: { text: "x", lineStart: index, lineEnd: index }, path: "shown.md" });
  assert.equal(places, 0);
  await scene.clock.frame();
  assert.equal(places, 1);
  plugin.rails.delete(rail);
  plugin.unload();
});

test("Scrolling redraws the Reading bars only for scrollers that can hold commented sections", async t => {
  const scene = commentsHost(t), { doc, app } = scene;
  const { ReadingMarks } = scene.core("reading-selection.js");
  const plugin = { app, toolbar: () => ({ hide() {}, show() {}, control: {} }), provider: () => null, sourceSnapshots: new Map() };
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

test("A change to a member's record refreshes the comment views, which show member names and colors", async t => {
  const scene = await busScene(t);
  const { plugin, passes } = await bootCounting(scene);
  scene.bus.publish("store.records", { keys: ["member/bob"], places: ["events"] });
  await scene.clock.advance(200);
  assert.equal(passes(), 1);
  plugin.unload();
});

test("A payload-less change event from the installed Identity starts the note views at once, while an Identity that signals its milestones is awaited until its journal is ready", async t => {
  for (const signals of [false, true]) {
    const scene = await pluginScene(t, { extra: signals ? { warming: async () => 0 } : {} });
    const { app } = scene, plugin = await scene.boot();
    await scene.clock.frame();
    app.workspace.trigger("orbit-identity:changed");
    await scene.clock.frame();
    assert.equal(Boolean(plugin.viewsStarted), !signals);
    scene.startup.signal("identity:journal");
    await scene.clock.frame();
    assert.equal(plugin.viewsStarted, true);
    plugin.unload();
  }
});

async function headScene(t) {
  const moved = [];
  const watchers = [];
  const changesModule = {
    async movedPaths(_app, from) { if (from) moved.push(from); return { head: "9".repeat(40), paths: new Set() }; },
    async listChanges() { return []; }, async openChanges() {}, lastSeen: () => 0, markSeen() {}, registerChangesView() {},
  };
  const gitModule = { watchHead: ({ onChange }) => { watchers.push(onChange); return () => {}; }, useGitLogger() {}, GitHistory: class {}, gitBinary: async () => "git" };
  const scene = await busScene(t, { "../../orbit-collab-core/changes": changesModule, "../../orbit-collab-core/git-history": gitModule });
  return { scene, moved, watched: move => watchers.at(-1)(move) };
}

test("A HEAD move that Orbit Sync announced as its own commit reads no Git, whichever of the HEAD watcher and the change bus reports it first", async t => {
  const { scene, moved, watched } = await headScene(t);
  const { plugin } = await bootCounting(scene);
  plugin.watchChanges();
  await scene.clock.frame();
  plugin.changesHead = "1".repeat(40);
  watched({ before: "1".repeat(40), after: "2".repeat(40), own: false });
  plugin.headMoved({ before: "1".repeat(40), after: "2".repeat(40), own: true, added: [], modified: ["a.md"], deleted: [] });
  await scene.clock.advance(5000);
  plugin.headMoved({ before: "2".repeat(40), after: "3".repeat(40), own: true, added: [], modified: ["a.md"], deleted: [] });
  watched({ before: "2".repeat(40), after: "3".repeat(40), own: false });
  await scene.clock.advance(5000);
  assert.deepEqual(moved, []);
  watched({ before: "3".repeat(40), after: "4".repeat(40), own: false });
  await scene.clock.advance(5000);
  assert.deepEqual(moved, ["3".repeat(40)]);
  plugin.unload();
});

test("A HEAD move that does not follow the last known HEAD is read from that HEAD, so changes in between are not skipped", async t => {
  const { scene, moved } = await headScene(t);
  const { plugin } = await bootCounting(scene);
  plugin.watchChanges();
  await scene.clock.frame();
  plugin.changesHead = "1".repeat(40);
  plugin.headMoved({ before: "2".repeat(40), after: "3".repeat(40), own: true, added: [], modified: ["a.md"], deleted: [] });
  await scene.clock.advance(5000);
  assert.deepEqual(moved, ["1".repeat(40)]);
  plugin.headMoved({ before: "4".repeat(40), after: "5".repeat(40), own: false, added: [], modified: ["b.md"], deleted: [] });
  await scene.clock.advance(5000);
  assert.deepEqual(moved, ["1".repeat(40), "9".repeat(40)]);
  plugin.unload();
});

test("Orbit Comments reports unsaved work while a composer holds text, a comment is being sent or a reply's write is pending, and never for drafts and failed replies, which the device keeps", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  keepText(plugin, passage("shown.md", 1, 4), "Kept for later");
  plugin.drafts.set("document:t1", { text: "A kept reply", open: true });
  assert.equal(plugin.hasUnsavedWork(), false);
  const draft = { busy: false, editor: createEditor() }, rail = { draft };
  plugin.rails.add(rail);
  assert.equal(plugin.hasUnsavedWork(), false);
  draft.editor.setValue("Typing");
  assert.equal(plugin.hasUnsavedWork(), true);
  draft.editor.setValue(" "); draft.busy = true;
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.rails.delete(rail);
  plugin.popoverInstance = { current: { sender: { busy: true } }, close() {} };
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.popoverInstance = { current: { sender: { busy: false }, editor: createEditor({ text: "In the popover" }) }, close() {} };
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.popoverInstance = null;
  plugin.drafts.get("document:t1").pendingPosts = [{ state: "sent" }];
  assert.equal(plugin.hasUnsavedWork(), false);
  plugin.drafts.get("document:t1").pendingPosts = [{ state: "pending" }];
  assert.equal(plugin.hasUnsavedWork(), true);
  plugin.drafts.get("document:t1").pendingPosts = [{ token: "p1", state: "failed", text: "A reply that failed" }];
  assert.equal(plugin.hasUnsavedWork(), false);
  const kept = Object.values(scene.dom.localStorage).join();
  assert.ok(["Kept for later", "A kept reply", "A reply that failed"].every(words => kept.includes(words)));
  plugin.unload();
  assert.equal(plugin.hasUnsavedWork(), false);
});

test("Orbit Comments holds back a reload while the device cannot keep an unsent reply, an edit or a new comment, and says so once", async t => {
  const scene = await busScene(t), { plugin } = await bootCounting(scene), draft = { text: "", open: true };
  plugin.drafts.set("document:t1", draft);
  assert.equal(plugin.hasUnsavedWork(), false);
  scene.setQuota(0);
  for (const write of [
    () => { draft.pendingPosts = [{ token: "p1", state: "failed", text: "A reply that failed" }]; },
    () => { draft.pendingPosts = []; draft.editDrafts = { c1: { text: "Half rewritten", original: "Short" } }; },
    () => { draft.editDrafts = {}; keepText(plugin, passage("shown.md", 1, 4), "A new comment"); },
  ]) {
    write();
    assert.equal(plugin.hasUnsavedWork(), true);
  }
  assert.deepEqual(scene.notices.map(notice => notice.messageEl.textContent), ["What you are writing in comments cannot be kept on this device right now. Send it, or copy it before you close Obsidian."]);
  scene.setQuota(Infinity);
  assert.equal(plugin.hasUnsavedWork(), false);
  assert.ok(Object.values(scene.dom.localStorage).join().includes("A new comment"));
  plugin.unload();
});

test("The Reading margin finds a passage's place inside its rendered section", async t => {
  const scene = await busScene(t);
  const { plugin } = await bootCounting(scene);
  const section = scene.doc.body.createEl("p", { text: "Alpha line" });
  scene.dom.place(section, { left: 10, width: 200, top: 64, height: 20 });
  const snapshot = { text: "Alpha line\nBeta line", hash: "h" };
  assert.equal(plugin.sectionTop({ el: section, info: { lineStart: 0, lineEnd: 0 } }, snapshot, 2), 64);
  assert.equal(plugin.sectionTop({ el: section, info: { lineStart: 0, lineEnd: 0 } }, snapshot, 14), null);
  plugin.unload();
});

test("The note views key their shared state on the comments revision and never build the listing's signature", async t => {
  const scene = await busScene(t);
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
  plugin.unload();
});

test("A member's own choice of showing resolved threads applies once Identity knows the account, also when Orbit Comments loaded first", async t => {
  const scene = await pluginScene(t, { actor: "" }), { app, identity } = scene;
  app.saveLocalStorage("orbit-comments-show-resolved:alice", true);
  const plugin = await scene.boot();
  await scene.clock.frame();
  assert.equal(plugin.settings.showResolved, false);
  identity.setActor("alice");
  scene.startup.signal("identity:journal");
  await scene.clock.frame();
  assert.equal(plugin.settings.showResolved, true);
  plugin.unload();
});
