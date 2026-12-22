import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const SOURCE = "orbit-core/runtime/sidebar-tabs.js", NOTIFY = "orbit-notify-inbox", COMMENTS = "orbit-comments-sidebar";
const tabs = loader.createSandbox({}).source(SOURCE);

const leafNode = (type, id = type) => ({ id, type: "leaf", state: { type, state: {} } });
const right = (...types) => ({ id: "right", type: "split", direction: "horizontal", children: [{ id: "group", type: "tabs", currentTab: types.length - 1, children: types.map((type, index) => leafNode(type, `${index} ${type}`)) }] });
const typesOf = node => (node?.children || []).flatMap(child => child.type === "leaf" ? [child.state.type] : typesOf(child));

function device(t, { types = [], seeded = null } = {}) {
  const host = createObsidian({ files: { ".obsidian/workspace.json": JSON.stringify({ right: right(...types) }) } }), { app, clock, workspace, obsidian } = host;
  t.after(() => host.dispose());
  if (seeded) app.saveLocalStorage(tabs.SIDEBAR_TABS_KEY, { v: 1, seeded, kept: [] });
  const leaves = () => workspace.rightSplit.children.flatMap(group => group.children);
  return {
    app, clock, workspace, leaves, start: host.start, unload: host.unload,
    types: () => leaves().map(leaf => leaf.getViewState().type),
    record: () => tabs.readRecord(app),
    async use(id, defaultTab) {
      const { useSidebarTabs } = host.sandbox().source(SOURCE);
      useSidebarTabs(await host.load({ id, Plugin: obsidian.Plugin }), { defaultTab });
    },
  };
}

async function running(t, options) {
  const found = device(t, options);
  await found.start();
  const before = found.leaves();
  return { ...found, before, added: () => found.leaves().filter(leaf => !before.includes(leaf)).length };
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

  it("a damaged or foreign device record reads as a fresh one", t => {
    const { app } = device(t);
    app.saveLocalStorage(tabs.SIDEBAR_TABS_KEY, "not json");
    assert.deepEqual(tabs.readRecord(app), { v: 1, seeded: [], kept: [] });
    app.saveLocalStorage(tabs.SIDEBAR_TABS_KEY, { v: 2, kept: ["outline"] });
    assert.deepEqual(tabs.readRecord(app), { v: 1, seeded: [], kept: [] });
  });
});

describe("right-sidebar defaults: a start of the app", () => {
  it("a first start closes Obsidian's re-added tabs, refuses their re-creation and adds Notify and Comments once", async t => {
    const { clock, workspace, leaves, types, record, start, use, unload } = device(t, { types: [NOTIFY, "backlink", "outgoing-link", "outline"] });
    const own = workspace.ensureSideLeaf;
    await use("orbit-notify", NOTIFY);
    await use("orbit-comments", COMMENTS);
    assert.equal(await workspace.ensureSideLeaf("tag", "right", { reveal: false }), null);
    await start();
    await clock.advance(20);
    assert.deepEqual(types(), [NOTIFY, COMMENTS]);
    assert.deepEqual(record().seeded.sort(), [COMMENTS, NOTIFY]);
    await workspace.ensureSideLeaf("outline", "right", { active: true });
    assert.ok(workspace.activeLeaf === leaves().at(-1), "the member opened the outline");
    assert.deepEqual(record().kept, ["outline"]);
    await unload("orbit-notify");
    assert.ok(workspace.ensureSideLeaf !== own, "the other plugin still guards the start");
    await unload("orbit-comments");
    assert.ok(workspace.ensureSideLeaf === own, "unloading the last plugin puts Obsidian's own ensureSideLeaf back");
  });
});

describe("right-sidebar defaults: a plugin reload in a running app", () => {
  it("a tab that Obsidian is still putting back after the view is registered again stays in its place and is only marked", async t => {
    const { clock, before, added, types, record, use } = await running(t, { types: ["file-properties", "empty", "calendar"] });
    const [, old] = before;
    const loaded = use("orbit-notify", NOTIFY);
    void loaded.then(() => old.setViewState({ type: NOTIFY }));
    await loaded;
    assert.deepEqual(types(), ["file-properties", "empty", "calendar"]);
    await clock.advance(20);
    assert.deepEqual(types(), ["file-properties", NOTIFY, "calendar"]);
    assert.equal(added(), 0);
    assert.deepEqual(record().seeded, [NOTIFY]);
  });

  it("a put-back slower than one turn is waited for, and a lasting empty tab only for a bounded time", async t => {
    const slow = await running(t, { types: ["empty"] });
    slow.clock.setTimeout(() => slow.before[0].setViewState({ type: COMMENTS }), 120);
    await slow.use("orbit-comments", COMMENTS);
    await slow.clock.advance(300);
    assert.deepEqual([slow.types(), slow.added()], [[COMMENTS], 0]);
    const empty = await running(t, { types: ["empty"] });
    await empty.use("orbit-comments", COMMENTS);
    await empty.clock.advance(999);
    assert.deepEqual([empty.types(), empty.record().seeded], [["empty"], []]);
    await empty.clock.advance(1);
    assert.deepEqual([empty.types(), empty.record().seeded], [["empty", COMMENTS], [COMMENTS]]);
  });

  it("a reload adds nothing when the member closed the tab, and exactly one tab on a device with no record and no tab", async t => {
    const closed = await running(t, { types: ["calendar"], seeded: [NOTIFY] }), fresh = await running(t, { types: ["calendar"] });
    for (const { use, clock } of [closed, fresh]) {
      await use("orbit-notify", NOTIFY);
      await clock.advance(20);
    }
    assert.deepEqual([closed.types(), closed.added()], [["calendar"], 0]);
    assert.deepEqual([fresh.types(), fresh.added()], [["calendar", NOTIFY], 1]);
    assert.deepEqual(fresh.record().seeded, [NOTIFY]);
  });

  it("a plugin start closes the surplus tabs of its own default type, keeps the earliest and leaves every other tab alone", async t => {
    const { clock, before, leaves, types, added, use } = await running(t, { types: [NOTIFY, COMMENTS, COMMENTS, NOTIFY, "calendar", "calendar"], seeded: [NOTIFY, COMMENTS] });
    await use("orbit-notify", NOTIFY);
    await clock.advance(20);
    assert.deepEqual(types(), [NOTIFY, COMMENTS, COMMENTS, "calendar", "calendar"]);
    await use("orbit-comments", COMMENTS);
    await clock.advance(20);
    assert.deepEqual(types(), [NOTIFY, COMMENTS, "calendar", "calendar"]);
    assert.ok(leaves()[0] === before[0] && leaves()[1] === before[1], "the earliest tabs stay");
    assert.equal(added(), 0);
  });

  it("a plugin that unloads while it waits changes nothing", async t => {
    const { clock, types, added, record, use, unload } = await running(t, { types: ["empty"] });
    await use("orbit-notify", NOTIFY);
    await clock.advance(10);
    await unload("orbit-notify");
    await clock.advance(5000);
    assert.deepEqual([types(), added(), record().seeded], [["empty"], 0, []]);
  });
});
