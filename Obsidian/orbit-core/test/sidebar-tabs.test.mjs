import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createClock } from "../../orbit-testkit/clock.mjs";

const require = createRequire(import.meta.url);
const tabs = require("../runtime/sidebar-tabs.js");

const leafNode = (type, id = type) => ({ id, type: "leaf", state: { type, state: {} } });
const right = (...types) => ({ id: "right", type: "split", direction: "horizontal", children: [{ id: "group", type: "tabs", currentTab: types.length - 1, children: types.map(type => leafNode(type)) }] });
const typesOf = node => (node?.children || []).flatMap(child => child.type === "leaf" ? [child.state.type] : typesOf(child));

function fakeApp({ types = [], ready = false } = {}) {
  const storage = new Map(), handlers = new Map(), leaves = [];
  const on = (name, fn) => { handlers.set(name, [...(handlers.get(name) || []), fn]); return { name, fn }; };
  const fire = (name, ...args) => { for (const fn of handlers.get(name) || []) fn(...args); };
  const rightSplit = { children: leaves };
  const makeLeaf = type => {
    const leaf = { type, getViewState: () => ({ type: leaf.type }), detach() { leaves.splice(leaves.indexOf(leaf), 1); fire("layout-change"); } };
    leaves.push(leaf);
    return leaf;
  };
  for (const type of types) makeLeaf(type);
  const created = [];
  const workspace = {
    layoutReady: ready, rightSplit, readyCallbacks: [], on,
    onLayoutReady(fn) { if (this.layoutReady) fn(); else this.readyCallbacks.push(fn); },
    getLeavesOfType: type => leaves.filter(leaf => leaf.type === type),
    async ensureSideLeaf(type, side, options) { created.push([type, side, options]); const found = leaves.find(leaf => leaf.type === type); if (found) return found; const leaf = makeLeaf(type); fire("layout-change"); return leaf; },
    finishLoading() { this.layoutReady = true; fire("layout-ready"); for (const fn of this.readyCallbacks.splice(0)) fn(); },
  };
  const app = { workspace, viewRegistry: { getViewCreatorByType: type => tabs.DEFAULT_RIGHT_TABS.includes(type) }, loadLocalStorage: key => storage.get(key) ?? null, saveLocalStorage: (key, value) => storage.set(key, JSON.parse(JSON.stringify(value))) };
  const plugin = { app, events: [], cleanups: [], registerEvent(ref) { this.events.push(ref); }, register(fn) { this.cleanups.push(fn); } };
  return { app, plugin, leaves, created, fire, types: () => leaves.map(leaf => leaf.type) };
}

describe("right-sidebar defaults: decisions", () => {
  it("Obsidian's initLeaf call for a closed tab is refused, a deliberate call is not, and a kept tab is never refused", () => {
    const fresh = { seeded: [], kept: [] };
    assert.equal(tabs.refusesSideLeaf("backlink", "right", { reveal: false }, fresh), true);
    assert.equal(tabs.refusesSideLeaf("outline", "right", { active: true }, fresh), false);
    assert.equal(tabs.refusesSideLeaf("outline", "right", { reveal: false, active: true }, fresh), false);
    assert.equal(tabs.refusesSideLeaf("outgoing-link", "right", { reveal: false, state: { file: "a.md" } }, fresh), false);
    assert.equal(tabs.refusesSideLeaf("file-explorer", "left", { reveal: false }, fresh), false);
    assert.equal(tabs.refusesSideLeaf("orbit-comments-sidebar", "right", { reveal: false }, fresh), false);
    assert.equal(tabs.refusesSideLeaf("outline", "right", { reveal: false }, { seeded: [], kept: ["outline"] }), false);
  });

  it("a closed tab becomes kept only when the member activates it in the right sidebar, and is forgotten when it leaves the sidebar", () => {
    assert.deepEqual(tabs.keptAfterActive({ kept: [] }, "outline", true), ["outline"]);
    assert.deepEqual(tabs.keptAfterActive({ kept: [] }, "outline", false), []);
    assert.deepEqual(tabs.keptAfterActive({ kept: [] }, "orbit-notify-inbox", true), []);
    assert.deepEqual(tabs.keptAfterLayout({ kept: ["outline", "backlink"] }, ["orbit-notify-inbox", "outline"]), ["outline"]);
  });

  it("a default tab is added once per device, only marked when it is already open, and never again after that", () => {
    assert.equal(tabs.seedDecision("orbit-comments-sidebar", { seeded: [] }, []), "add");
    assert.equal(tabs.seedDecision("orbit-comments-sidebar", { seeded: [] }, ["orbit-comments-sidebar"]), "mark");
    assert.equal(tabs.seedDecision("orbit-comments-sidebar", { seeded: ["orbit-comments-sidebar"] }, []), "done");
  });

  it("only the earliest right-sidebar tab of a default type stays, and a tab of another type is never closed", () => {
    const notify = "orbit-notify-inbox", comments = "orbit-comments-sidebar";
    assert.deepEqual(tabs.defaultTabPlan(notify, { seeded: [notify] }, [notify, comments, comments, notify, "calendar", "calendar"]), { close: [3], seed: "done" });
    assert.deepEqual(tabs.defaultTabPlan(comments, { seeded: [] }, [notify, comments, "empty", comments]), { close: [3], seed: "mark" });
    assert.deepEqual(tabs.defaultTabPlan(notify, { seeded: [] }, ["calendar", "empty"], [notify]), { close: [], seed: "mark" });
    assert.deepEqual(tabs.defaultTabPlan(notify, { seeded: [] }, ["calendar", "empty"]), { close: [], seed: "add" });
  });

  it("the team layout's right side keeps the device's own default and kept tabs and drops the team's closed tabs", () => {
    const team = right("orbit-notify-inbox", "backlink", "file-properties");
    const own = right("orbit-comments-sidebar", "outline");
    const merged = tabs.withDeviceTabs(team, own);
    assert.deepEqual(typesOf(merged), ["file-properties", "orbit-comments-sidebar", "outline"]);
    assert.deepEqual(typesOf(tabs.withoutTabs(team, tabs.CLOSED_BY_DEFAULT)), ["orbit-notify-inbox", "file-properties"]);
    assert.equal(tabs.withoutTabs(right("backlink", "outline"), ["backlink", "outline"]).children[0].currentTab, 0);
  });

  it("a damaged or foreign device record reads as a fresh one", () => {
    const { app } = fakeApp();
    app.saveLocalStorage(tabs.SIDEBAR_TABS_KEY, "not json");
    assert.deepEqual(tabs.readRecord(app), { v: 1, seeded: [], kept: [] });
    app.saveLocalStorage(tabs.SIDEBAR_TABS_KEY, { v: 2, kept: ["outline"] });
    assert.deepEqual(tabs.readRecord(app), { v: 1, seeded: [], kept: [] });
  });
});

describe("right-sidebar defaults: a start of the app", () => {
  it("a first start closes Obsidian's re-added tabs, refuses their re-creation and adds Notify and Comments once", async t => {
    const h = fakeApp({ types: ["orbit-notify-inbox", "backlink", "outgoing-link", "outline"] });
    t.after(() => { for (const cleanup of h.plugin.cleanups.splice(0)) cleanup(); });
    const own = h.app.workspace.ensureSideLeaf;
    tabs.useSidebarTabs(h.plugin, { defaultTab: "orbit-notify-inbox" });
    tabs.useSidebarTabs(h.plugin, { defaultTab: "orbit-comments-sidebar" });
    await h.app.workspace.ensureSideLeaf("tag", "right", { reveal: false });
    assert.deepEqual(h.created, []);
    h.app.workspace.finishLoading();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(h.types(), ["orbit-notify-inbox", "orbit-comments-sidebar"]);
    assert.deepEqual(tabs.readRecord(h.app).seeded.sort(), ["orbit-comments-sidebar", "orbit-notify-inbox"]);
    await h.app.workspace.ensureSideLeaf("outline", "right", { active: true });
    h.fire("active-leaf-change", h.leaves.at(-1));
    assert.deepEqual(tabs.readRecord(h.app).kept, ["outline"]);
    for (const cleanup of h.plugin.cleanups.splice(0)) cleanup();
    assert.equal(h.app.workspace.ensureSideLeaf, own, "unloading the plugin puts Obsidian's own ensureSideLeaf back");
  });
});

describe("right-sidebar defaults: a plugin reload in a running app", () => {
  const NOTIFY = "orbit-notify-inbox", COMMENTS = "orbit-comments-sidebar";
  const settle = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));
  const unload = h => { for (const cleanup of h.plugin.cleanups.splice(0)) cleanup(); };
  const seeded = (h, types) => h.app.saveLocalStorage(tabs.SIDEBAR_TABS_KEY, { v: 1, seeded: types, kept: [] });

  it("a tab that Obsidian is still putting back after the view is registered again stays in its place and is only marked", async t => {
    const h = fakeApp({ types: ["file-properties", "empty", "calendar"], ready: true });
    t.after(() => unload(h));
    const old = h.leaves[1];
    void (async () => { for (let hop = 0; hop < 32; hop += 1) await null; old.type = NOTIFY; })();
    tabs.useSidebarTabs(h.plugin, { defaultTab: NOTIFY });
    await settle();
    assert.deepEqual(h.types(), ["file-properties", NOTIFY, "calendar"]);
    assert.equal(h.leaves[1], old);
    assert.deepEqual(h.created, []);
    assert.deepEqual(tabs.readRecord(h.app).seeded, [NOTIFY]);
  });

  it("a put-back slower than one turn is waited for, and a lasting empty tab only for a bounded time", async t => {
    const clock = createClock();
    clock.install(t);
    const slow = fakeApp({ types: ["empty"], ready: true });
    t.after(() => unload(slow));
    setTimeout(() => { slow.leaves[0].type = COMMENTS; }, 120);
    tabs.useSidebarTabs(slow.plugin, { defaultTab: COMMENTS });
    await clock.advance(300);
    assert.deepEqual(slow.types(), [COMMENTS]);
    assert.deepEqual(slow.created, []);
    const empty = fakeApp({ types: ["empty"], ready: true });
    const began = clock.monotonic();
    assert.equal(await clock.until(tabs.viewsRestored(empty.app, { limitMs: 100 }), { maxMs: 100 }), true);
    assert.equal(clock.monotonic() - began, 100);
  });

  it("a reload adds nothing when the member closed the tab, and exactly one tab on a device with no record and no tab", async t => {
    const closed = fakeApp({ types: ["calendar"], ready: true }), fresh = fakeApp({ types: ["calendar"], ready: true });
    t.after(() => { unload(closed); unload(fresh); });
    seeded(closed, [NOTIFY]);
    tabs.useSidebarTabs(closed.plugin, { defaultTab: NOTIFY });
    tabs.useSidebarTabs(fresh.plugin, { defaultTab: NOTIFY });
    await settle();
    assert.deepEqual(closed.types(), ["calendar"]);
    assert.deepEqual(closed.created, []);
    assert.deepEqual(fresh.types(), ["calendar", NOTIFY]);
    assert.equal(fresh.created.length, 1);
    assert.deepEqual(tabs.readRecord(fresh.app).seeded, [NOTIFY]);
  });

  it("a plugin start closes the surplus tabs of its own default type, keeps the earliest and leaves every other tab alone", async t => {
    const h = fakeApp({ types: [NOTIFY, COMMENTS, COMMENTS, NOTIFY, "calendar", "calendar"], ready: true });
    t.after(() => unload(h));
    seeded(h, [NOTIFY, COMMENTS]);
    const [firstNotify, firstComments] = h.leaves;
    tabs.useSidebarTabs(h.plugin, { defaultTab: NOTIFY });
    await settle();
    assert.deepEqual(h.types(), [NOTIFY, COMMENTS, COMMENTS, "calendar", "calendar"]);
    tabs.useSidebarTabs(h.plugin, { defaultTab: COMMENTS });
    await settle();
    assert.deepEqual(h.types(), [NOTIFY, COMMENTS, "calendar", "calendar"]);
    assert.equal(h.leaves[0], firstNotify);
    assert.equal(h.leaves[1], firstComments);
    assert.deepEqual(h.created, []);
  });

  it("a plugin that unloads while it waits changes nothing", async () => {
    const h = fakeApp({ types: ["empty"], ready: true });
    tabs.useSidebarTabs(h.plugin, { defaultTab: NOTIFY });
    await settle(10);
    unload(h);
    await settle(120);
    assert.deepEqual(h.types(), ["empty"]);
    assert.deepEqual(h.created, []);
    assert.deepEqual(tabs.readRecord(h.app).seeded, []);
  });
});
