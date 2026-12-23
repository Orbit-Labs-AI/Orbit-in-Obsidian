import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const BOARD = "orbit-board", ACTIVITY = "orbit-notify-bulletin";
const side = (id, types) => ({ type: "split", children: [{ type: "tabs", currentTab: 0, children: types.map(type => ({ id: `${id} ${type}`, type: "leaf", state: { type, state: {} } })) }] });

async function device(t, { main, right = [] }) {
  const host = createObsidian({ files: { ".obsidian/workspace.json": JSON.stringify({ main: side("main", main), right: side("right", right) }) } }), { app, workspace } = host;
  t.after(() => host.dispose());
  for (const type of [BOARD, ACTIVITY]) {
    app.viewRegistry.registerView(type, leaf => Object.assign(new host.obsidian.ItemView(leaf), { getViewType: () => type }));
  }
  await host.start();
  const typesIn = root => root.children.flatMap(group => group.children).map(leaf => leaf.view.getViewType());
  return {
    app, workspace, ...host.sandbox().source("orbit-core/collab/shared-tab.js"),
    leaf: id => workspace.getLeafById(id), main: () => typesIn(workspace.rootSplit), right: () => typesIn(workspace.rightSplit),
  };
}

describe("the tab that Board and Team activity share", () => {
  it("lists Board first and Team activity second", async t => {
    const { SHARED_TAB } = await device(t, { main: [] });
    assert.deepEqual(SHARED_TAB.map(view => view.type), [BOARD, ACTIVITY]);
  });

  it("shows Team activity in the main-area tab that shows Board instead of opening a second tab, and Board again in that tab", async t => {
    const { app, workspace, openInSharedTab, leaf, main } = await device(t, { main: ["note", BOARD] }), shared = leaf(`main ${BOARD}`);
    assert.ok(await openInSharedTab(app, ACTIVITY) === shared, "the same tab");
    assert.deepEqual(main(), ["note", ACTIVITY]);
    assert.ok(workspace.activeLeaf === shared, "the member sees it");
    assert.ok(await openInSharedTab(app, BOARD) === shared, "the same tab again");
    assert.deepEqual(main(), ["note", BOARD]);
  });

  it("keeps a tab that already shows the wanted view, and opens one tab when neither view is open in the main area", async t => {
    const both = await device(t, { main: [BOARD, ACTIVITY] }), shown = both.leaf(`main ${ACTIVITY}`);
    assert.ok(both.sharedTabLeaf(both.app, ACTIVITY) === shown, "found by its view");
    assert.ok(await both.openInSharedTab(both.app, ACTIVITY) === shown, "opened as it is");
    assert.deepEqual(both.main(), [BOARD, ACTIVITY]);
    const beside = await device(t, { main: ["note"], right: [ACTIVITY] });
    await beside.openInSharedTab(beside.app, BOARD);
    assert.deepEqual([beside.main(), beside.right()], [["note", BOARD], [ACTIVITY]]);
  });

  it("switches a background tab without making it active", async t => {
    const { app, workspace, openInSharedTab, leaf, main } = await device(t, { main: ["note", BOARD] });
    await openInSharedTab(app, ACTIVITY, { active: false });
    assert.deepEqual(main(), ["note", ACTIVITY]);
    assert.ok(workspace.activeLeaf === leaf("main note"), "the note stays in front");
  });
});
