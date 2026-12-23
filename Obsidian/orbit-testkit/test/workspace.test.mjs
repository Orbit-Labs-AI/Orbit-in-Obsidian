import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryDisk } from "../disk.mjs";
import { createDom } from "../dom.mjs";
import { createVault } from "../vault.mjs";
import { createWorkspace } from "../obsidian/workspace.mjs";

async function setup(t) {
  const vault = createVault(createMemoryDisk({ "a.md": "before", "b.md": "second" }));
  await vault.load();
  const dom = createDom({ clock: vault.clock });
  const before = dom.snapshot();
  const ws = createWorkspace(vault, { dom });
  t.after(async () => {
    await ws.dispose();
    assert.deepEqual(dom.leftovers(before), []);
    dom.dispose();
    vault.adapter.unwatch();
  });
  return { ws, dom, vault, clock: vault.clock };
}

test("layout reads once, announces readiness before callbacks and defers hidden restored tabs", async t => {
  const { ws, clock } = await setup(t);
  const order = [];
  ws.onLayoutReady(() => order.push("callback"));
  ws.on("layout-ready", () => order.push("event"));
  assert.equal(ws.layoutReady, false);
  ws.readWorkspaceFile = async () => {
    order.push("read");
    return { main: { type: "split", children: [{ type: "tabs", currentTab: 0, children: ["a", "b"].map(id => ({ type: "leaf", id, state: { type: "markdown", state: { file: id + ".md" } } })) }] }, active: "a" };
  };
  await ws.loadLayout();
  assert.deepEqual(order, ["read", "event"]);
  await clock.advance(0);
  assert.deepEqual(order, ["read", "event", "callback"]);
  assert.equal(ws.getActiveFile()?.path, "a.md");
  const other = ws.getLeavesOfType("markdown").find(leaf => leaf.id === "b");
  assert.equal(other.isDeferred, true);
  assert.equal(other.getViewState().state.file, "b.md");
  await ws.revealLeaf(other);
  assert.equal(other.isDeferred, false);
  assert.equal(other.view.getViewData(), "second");
  assert.equal(ws.getLayout().main.children[0].currentTab, 1);
});

test("an active file in two panes follows a save; closing the last pane saves outstanding input", async t => {
  const { vault, ws, clock } = await setup(t);
  await ws.loadLayout();
  const file = vault.getFileByPath("a.md");
  const first = ws.getLeaf(false);
  await first.openFile(file);
  const second = ws.getLeaf("split");
  await second.openFile(file);
  assert.ok(ws.getActiveViewOfType(ws.classes.MarkdownView) === second.view);
  assert.ok(ws.activeEditor.editor === second.view.editor);
  first.view.editor.setValue("first edit");
  await first.view.save();
  await clock.settle();
  assert.equal(second.view.getViewData(), "first edit");
  await first.detach();
  second.view.editor.setValue("last edit");
  await second.detach();
  assert.equal(await vault.read(file), "last edit");
  assert.equal(ws.getLeavesOfType("markdown").length, 0);
});

test("while a side panel is active, the active file is what the last used pane shows, and none once that note is deleted", async t => {
  const { vault, ws } = await setup(t);
  await ws.loadLayout();
  const file = vault.getFileByPath("a.md");
  await ws.getLeaf(false).openFile(file);
  await ws.getRightLeaf(false).setViewState({ type: "panel", active: true });
  assert.equal(ws.getActiveFile()?.path, "a.md");
  await vault.delete(file);
  await ws.idle();
  assert.ok(ws.getActiveFile() === null, "a deleted note is still the active file");
});

test("a pop-out owns its document; opening, unregistering and restoring a view balances the hooks", async t => {
  const { ws, dom } = await setup(t);
  await ws.loadLayout();
  const calls = [];
  class Tool extends ws.classes.ItemView {
    getViewType() { return "tool"; }
    async onOpen() { calls.push("open"); }
    async onClose() { calls.push("close"); }
    onunload() { calls.push("unload"); }
  }
  const make = leaf => new Tool(leaf);
  ws.app.viewRegistry.registerView("tool", make);
  assert.throws(() => ws.app.viewRegistry.registerView("tool", make), /existing view type/);
  const leaf = ws.getLeaf("window");
  await leaf.setViewState({ type: "tool", active: true });
  assert.ok(leaf.view.containerEl.ownerDocument !== dom.document);
  assert.ok(dom.activeWindow === leaf.view.containerEl.ownerDocument.defaultView);
  await ws.app.viewRegistry.unregisterView("tool");
  assert.ok(!(leaf.view instanceof Tool));
  assert.deepEqual(calls, ["open", "close", "unload"]);
  ws.app.viewRegistry.registerView("tool", make);
  await ws.idle();
  assert.ok(leaf.view instanceof Tool);
  await leaf.detach();
  assert.deepEqual(calls, ["open", "close", "unload", "open", "close", "unload"]);
});

test("a tab moved to a window of its own keeps its view until the plugin rebuilds it, and the new view gets what the old one had not saved", async t => {
  const { ws, dom, clock } = await setup(t);
  await ws.loadLayout();
  const made = [];
  class Draft extends ws.classes.ItemView {
    words = "";
    getViewType() { return "draft"; }
    getEphemeralState() { return { words: this.words }; }
    setEphemeralState({ words }) { this.words = words; }
    async onOpen() {
      made.push(this);
      this.register(this.containerEl.onWindowMigrated(() => { void this.leaf.rebuildView(); }));
    }
  }
  ws.app.viewRegistry.registerView("draft", leaf => new Draft(leaf));
  const leaf = ws.getLeaf("tab");
  await leaf.setViewState({ type: "draft", active: true }, { words: "half a sen" });
  await clock.frame(2);
  assert.equal(leaf.view.words, "half a sen");
  ws.moveLeafToPopout(leaf);
  const { win } = leaf.containerEl;
  assert.ok(win !== dom.window && leaf.getRoot().win === win);
  assert.equal(made.length, 1);
  await clock.frame(2);
  assert.equal(made.length, 2);
  assert.ok(leaf.view === made[1] && leaf.view.contentEl.ownerDocument === win.document);
  assert.equal(leaf.view.words, "half a sen");
  await leaf.detach();
  assert.equal(dom.windows().length, 1);
});

test("extension registration lets plugins listen for new displayable file types", async t => {
  const { ws } = await setup(t);
  const registry = ws.app.viewRegistry;
  const updates = [];
  registry.on("extensions-updated", () => updates.push(registry.isExtensionRegistered("demo")));
  assert.ok(registry.isExtensionRegistered("md"));
  registry.registerExtensions(["demo"], "example");
  assert.throws(() => registry.registerExtensions(["demo"], "other"));
  registry.unregisterExtensions(["demo"]);
  assert.deepEqual(updates, [true, false]);
});

test("the left and right splits retain their leaves across a layout round trip", async t => {
  const { ws } = await setup(t);
  await ws.loadLayout();
  const leaf = ws.getRightLeaf(false);
  await leaf.setViewState({ type: "panel", state: { id: "draft" } });
  await ws.changeLayout(ws.getLayout());
  const [restored] = ws.getLeavesOfType("panel");
  assert.ok(restored.getRoot() === ws.rightSplit);
  assert.equal(restored.getViewState().state.id, "draft");
  assert.ok(ws.getLeftLeaf(false).getRoot() === ws.leftSplit);
});

test("splitting a pane halves its share on the chosen side; the other direction nests a split in its place", async t => {
  const { ws } = await setup(t);
  await ws.loadLayout();
  const first = ws.getLeftLeaf(false);
  const [group] = ws.leftSplit.children;
  group.setDimension(60);
  const below = ws.createLeafBySplit(first, "horizontal");
  const above = ws.createLeafBySplit(first, "horizontal", true);
  assert.deepEqual(ws.leftSplit.children.map(item => item.children[0]).map(leaf => [above, first, below].indexOf(leaf)), [0, 1, 2]);
  assert.deepEqual(ws.leftSplit.children.map(item => item.dimension), [15, 15, 30]);
  assert.ok(ws.leftSplit.children.every(item => item.resizeHandleEl.parentElement === item.containerEl && item.tabHeaderContainerEl.contains(item.tabsInnerEl)));
  assert.ok(ws.activeLeaf === above);
  const beside = ws.createLeafBySplit(below, "vertical");
  const nested = ws.leftSplit.children[2];
  assert.deepEqual([nested.direction, nested.dimension, nested.children.length], ["vertical", 30, 2]);
  assert.ok(beside.parent.parent === nested && nested.containerEl.contains(below.containerEl));
  assert.deepEqual(ws.getLayout().left.children.map(item => item.dimension), [15, 15, 30]);
  await beside.detach();
  assert.deepEqual(ws.leftSplit.children.map(item => [item.type, item.dimension]), [["tabs", 15], ["tabs", 15], ["tabs", 30]], "a split with one child gives its place to it");
  await above.detach();
  assert.deepEqual(ws.leftSplit.children.map(item => item.children[0] === first || item.children[0] === below), [true, true], "an empty tab group goes");
  group.setDimension(100);
  assert.equal(group.dimension, null);
});
