import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { NotifyView } = require("../plugins/orbit-notify/src/view.js");
const OrbitBoardPlugin = require("../plugins/orbit-board/src/plugin.js");

const pending = () => new Promise(() => {});
const settle = () => new Promise(resolve => setImmediate(resolve));

async function resolvesWithinATurn(promise) {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  await settle();
  return done;
}

function hostApp(api = null) {
  return {
    plugins: { plugins: { "orbit-personal": { api } } },
    workspace: { on: () => ({}), getLeavesOfType: () => [], onLayoutReady: callback => callback(), getActiveViewOfType: () => null },
    metadataCache: { on: () => ({}), getFileCache: () => null },
    vault: { on: () => ({}), getAbstractFileByPath: () => null, getName: () => "vault" },
  };
}

async function boardViewFactory(app) {
  const plugin = new OrbitBoardPlugin(app, { id: "orbit-board", version: "0.0.7" });
  let factory = null;
  Object.assign(plugin, {
    loadData: async () => null, registerView: (_type, create) => { factory = create; },
    addRibbonIcon() {}, addCommand() {}, registerObsidianProtocolHandler() {},
  });
  await plugin.onload();
  return { plugin, create: leaf => factory(leaf) };
}

describe("views at start", () => {
  it("the notifications panel paints its frame and returns from onOpen while the to-dos are still being read", async () => {
    const env = renderEnv();
    const plugin = {
      ensureStore: () => pending(), snapshot: () => pending(), tab: () => "todo", todoList: () => ({ open: [], archived: [] }), noticeList: () => [],
      todoRead: () => false, failures: () => 0, epoch: 0, store: () => ({ get: () => undefined }),
    };
    const view = new NotifyView({ app: hostApp() }, plugin);
    view.contentEl = env.doc.createElement("div");
    env.doc.body.appendChild(view.contentEl);
    assert.ok(await resolvesWithinATurn(view.onOpen()), "onOpen returned while the read waits");
    assert.ok(view.contentEl.querySelector(".orbit-notify-header"), "the header is drawn");
    assert.ok(view.contentEl.querySelector(".orbit-notify-list"), "the list's frame is drawn");
    view.alive = false;
  });

  it("the Board paints from what the record service holds and never waits for a scan in onOpen", async () => {
    const env = renderEnv(), calls = { settle: 0, refresh: 0 };
    const api = { version: 1, workspace: { version: 1 }, ready: () => true, errors: () => [], list: () => [],
      settle: () => { calls.settle++; return pending(); }, refresh: () => { calls.refresh++; return pending(); } };
    const { create } = await boardViewFactory(hostApp(api));
    const view = create({ app: hostApp(api) });
    view.contentEl = env.doc.createElement("div");
    env.doc.body.appendChild(view.contentEl);
    let painted = 0;
    view.buildHeader = () => {};
    view.renderData = () => { painted++; };
    assert.ok(await resolvesWithinATurn(view.onOpen()), "onOpen returned without waiting for the record service");
    assert.equal(painted, 1, "the view drew what the record service holds");
    assert.deepEqual(calls, { settle: 0, refresh: 0 }, "opening the Board started no scan");
  });
});
