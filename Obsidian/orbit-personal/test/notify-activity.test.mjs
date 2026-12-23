import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { eventVault, hostPlugin, temporaryFolders } from "./helpers/notify-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
const { ActivityView } = require("../plugins/orbit-notify/src/activity-view.js");
const { ChangeLog, LOCAL } = require("../plugins/orbit-notify/src/change-log.js");
const { reviewRows } = require("../plugins/orbit-notify/src/activity-rows.js");

const { ownModel } = require("../plugins/orbit-notify/src/stats-own.js");

const temporary = temporaryFolders(after);
const HOUR = 3600000;

async function activityHost(notes) {
  const root = temporary(), world = eventVault(root, notes), values = new Map();
  const log = new ChangeLog({ app: world.app, folder: path.join(root, "log") });
  await log.start(hostPlugin(world.app));
  const store = { get: key => values.get(key), setMany(patch) { for (const [key, value] of Object.entries(patch)) values.set(key, value); } };
  const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
    app: world.app, active: true, device: {}, providers: new Map(), changeLog: log, logStart: Promise.resolve(),
    ensureStore: async () => store, store: () => store, provider: () => null, changed() {},
  });
  return { ...world, log, plugin, values };
}
function openView(plugin, env = renderEnv()) {
  const listeners = new Map(), rootSplit = {};
  const workspace = { rootSplit, on(name, fn) { (listeners.get(name) || listeners.set(name, []).get(name)).push(fn); return {}; }, offref() {}, trigger(name, ...args) { for (const fn of listeners.get(name) || []) fn(...args); } };
  const view = new ActivityView({ app: { ...plugin.app, workspace }, getRoot: () => rootSplit }, plugin);
  view.contentEl = env.element("div", { parent: env.doc.body });
  view.shown = true;
  view.contentEl.isShown = () => view.shown;
  return { env, view, workspace };
}
const later = ms => new Promise(resolve => setTimeout(resolve, ms));
const paths = data => data.events.map(event => event.path).sort();

describe("The statistics board explains itself", () => {
  it("gives the info buttons of the keywords and the writing sources their text, and every tile to add its description", () => {
    const { texts, widgets } = ownModel();
    assert.match(texts.keywordRule, /每个页面只算一次/);
    assert.equal(texts.writtenRule.split("\n").length, 3);
    for (const text of [texts.keywordRuleTitle, texts.writtenRuleTitle, texts.keywordRule, texts.writtenRule]) assert.match(text, /[\u4e00-\u9fff]/);
    assert.deepEqual(widgets.filter(widget => !/[\u4e00-\u9fff]/.test(widget.describe || "")).map(widget => widget.id), []);
  });
});

describe("Since your last visit", () => {
  it("still shows a change that arrived after the list was read, when that list is marked as seen", async () => {
    const run = await activityHost({ "Seen.md": "one", "Late.md": "one" });
    run.log.push(LOCAL, ["M", "Seen.md"]);
    const { view } = openView(run.plugin);
    view.build();
    await view.read();
    run.log.push(LOCAL, ["M", "Late.md"]);
    await later(5);
    view.seen.dispatchEvent({ type: "click", stopPropagation() {} });
    await later(30);
    assert.deepEqual(paths(view.data), ["Late.md"]);
    await run.log.dispose();
  });

  it("begins again after a visit that a clock running ahead dated into the future", async () => {
    const run = await activityHost({ "New.md": "one" });
    run.values.set("visit:at", Date.now() + 6 * HOUR);
    run.log.push(LOCAL, ["M", "New.md"]);
    assert.deepEqual(paths(await run.plugin.activityData("visit")), ["New.md"]);
    await run.log.dispose();
  });
});

describe("The list of My activity", () => {
  const event = (n, extra = {}) => ({ type: "edited", source: LOCAL, path: `Notes/${n}.md`, at: Date.now() - n * 1000, edits: 1, ...extra });
  const listHost = data => ({
    active: true, app: {}, activityState: () => ({ view: "feed", stats: { range: 7 }, grouping: "day", sources: [], hidden: [] }), saveActivityState() {}, activityData: async () => data(),
  });

  it("keeps a group folded and the rows on the screen while it refreshes, also when a refresh fails", async () => {
    let fail = false;
    const { view } = openView(listHost(() => { if (fail) throw new Error("locked"); return { at: Date.now(), events: [event(1)] }; }));
    view.build();
    await view.read();
    view.body.querySelector(".orbit-ui-group-toggle").dispatchEvent({ type: "click" });
    await view.read(true);
    assert.equal(view.body.querySelector(".orbit-ui-group").classList.contains("is-open"), false);
    fail = true;
    await view.read(true);
    assert.equal(view.body.querySelectorAll(".orbit-ui-row").length, 1);
  });

  it("says that older changes were left out when only the newest were read", async () => {
    const { view } = openView(listHost(() => ({ at: Date.now(), more: true, events: [event(1)] })));
    view.build();
    await view.read();
    assert.match(view.body.textContent, /只读取了最新的 2,?000 批/);
  });

  it("shows what changed while it was hidden as soon as it is shown again", async () => {
    let reads = 0;
    const { view, workspace } = openView(listHost(() => { reads++; return { at: Date.now(), events: [event(1)] }; }));
    await view.onOpen();
    await later(20);
    view.shown = false;
    workspace.trigger("orbit-notify:changed");
    await later(160);
    assert.equal(reads, 1);
    view.shown = true;
    workspace.trigger("layout-change");
    await later(160);
    assert.equal(reads, 2);
    await view.onClose();
  });

  it("keeps the review of a renamed page when the next page takes its name", () => {
    const entry = (at, ...changes) => ({ id: `e${at}`, at, source: LOCAL, changes });
    const rows = reviewRows([entry(1, ["V", "Weekly.md", "approved"]), entry(2, ["R", "Weekly 50.md", "Weekly.md"]), entry(3, ["V", "Weekly.md", "approved"]), entry(4, ["V", "Weekly 50.md", "approved"])]);
    assert.deepEqual(rows.map(row => [row.path, row.at]).sort(), [["Weekly 50.md", 4], ["Weekly.md", 3]]);
  });
});

describe("My activity in a window of its own", () => {
  it("stays there and is the tab that Open my activity goes to, and is drawn anew in its new window", async () => {
    const env = renderEnv(), rootSplit = {}, rightSplit = {}, floating = {}, opened = [], revealed = [];
    const workspace = { rootSplit, rightSplit, on: () => ({}), offref() {}, getLeavesOfType: () => [leaf], getLeaf: () => { opened.push("tab"); return leaf; }, setActiveLeaf() {}, revealLeaf: async item => { revealed.push(item === leaf); } };
    const app = { workspace }, leaf = { app, getRoot: () => floating, detached: 0, detach() { leaf.detached++; }, rebuilt: 0, async rebuildView() { leaf.rebuilt++; } };
    const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), { app, active: true, device: {}, activityData: async () => ({ at: Date.now(), events: [] }) });
    const view = leaf.view = new ActivityView(leaf, plugin);
    view.contentEl = env.element("div", { parent: env.doc.body });
    let moved = null;
    view.contentEl.onWindowMigrated = fn => { moved = fn; return () => {}; };
    await view.onOpen();
    await later(20);
    assert.equal(leaf.detached, 0);
    assert.ok(view.body, "the tab is drawn");
    await plugin.openActivity();
    assert.deepEqual([opened, revealed], [[], [true]]);
    moved();
    await later(5);
    assert.equal(leaf.rebuilt, 1);
    await view.onClose();
  });
});
