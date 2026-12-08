import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { SHARED_TAB, sharedTabLeaf, openInSharedTab } = require("../collab/shared-tab.js");

function workspace(leaves = []) {
  const rootSplit = { id: "root" }, opened = [];
  const leafOf = (type, root = rootSplit) => {
    const leaf = {
      type, root, getRoot: () => leaf.root, getViewState: () => ({ type: leaf.type }), view: { getViewType: () => leaf.type },
      async setViewState(state) { leaf.type = state.type; leaf.active = state.active; },
    };
    return leaf;
  };
  const all = leaves.map(([type, root]) => leafOf(type, root === "side" ? { id: "side" } : rootSplit));
  const app = {
    workspace: {
      rootSplit, activeLeaf: null,
      getLeavesOfType: type => all.filter(leaf => leaf.type === type),
      getLeaf: () => { const leaf = leafOf(""); all.push(leaf); opened.push(leaf); return leaf; },
      setActiveLeaf(leaf) { app.workspace.activeLeaf = leaf; },
      async revealLeaf() {},
    },
  };
  return { app, all, opened };
}

describe("the tab that Board and Team activity share", () => {
  it("lists Board first and Team activity second", () => {
    assert.deepEqual(SHARED_TAB.map(view => view.type), ["orbit-board", "orbit-notify-bulletin"]);
  });

  it("shows Team activity in the main-area tab that shows Board instead of opening a second tab, and Board again in that tab", async () => {
    const { app, all, opened } = workspace([["orbit-board"]]);
    const leaf = await openInSharedTab(app, "orbit-notify-bulletin");
    assert.equal(leaf, all[0]);
    assert.equal(leaf.type, "orbit-notify-bulletin");
    assert.equal(app.workspace.activeLeaf, leaf);
    assert.equal(await openInSharedTab(app, "orbit-board"), all[0]);
    assert.equal(all[0].type, "orbit-board");
    assert.deepEqual(opened, []);
  });

  it("keeps a tab that already shows the wanted view, and opens one tab when neither view is open in the main area", async () => {
    const both = workspace([["orbit-board"], ["orbit-notify-bulletin"]]);
    assert.equal(sharedTabLeaf(both.app, "orbit-notify-bulletin"), both.all[1]);
    assert.equal(await openInSharedTab(both.app, "orbit-notify-bulletin"), both.all[1]);
    assert.equal(both.all[0].type, "orbit-board");
    const side = workspace([["orbit-notify-bulletin", "side"]]);
    const leaf = await openInSharedTab(side.app, "orbit-board");
    assert.deepEqual([side.opened.length, leaf.type, side.all[0].type], [1, "orbit-board", "orbit-notify-bulletin"]);
  });

  it("switches a background tab without making it active", async () => {
    const { app, all } = workspace([["orbit-board"]]);
    await openInSharedTab(app, "orbit-notify-bulletin", { active: false });
    assert.equal(all[0].type, "orbit-notify-bulletin");
    assert.equal(all[0].active, false);
    assert.equal(app.workspace.activeLeaf, null);
  });
});
