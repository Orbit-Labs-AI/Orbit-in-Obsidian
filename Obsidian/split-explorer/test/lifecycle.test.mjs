import test from "node:test";
import assert from "node:assert/strict";

import { collabPlugin, flush } from "./collab-host.mjs";

function countIntervals() {
  const live = new Set();
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  globalThis.setInterval = (callback, ms) => {
    const id = realSet(callback, ms);
    live.add(id);
    return id;
  };
  globalThis.clearInterval = id => {
    live.delete(id);
    return realClear(id);
  };
  return {
    live,
    restore() {
      for (const id of live) realClear(id);
      globalThis.setInterval = realSet;
      globalThis.clearInterval = realClear;
    },
  };
}

test("unloading disposes the diagnostics logger: no interval and no sink attachment is left", async () => {
  const intervals = countIntervals();
  try {
    for (let cycle = 0; cycle < 3; cycle++) {
      const { plugin, app } = collabPlugin();
      plugin.suite.onLoad();
      plugin.suite.onUnload();
      await flush();
      assert.equal(intervals.live.size, 0, `cycle ${cycle}`);
      assert.equal((app.orbitDiagnostics?.stats?.().plugins ?? []).includes("orbit-split-explorer"), false);
    }
  } finally {
    intervals.restore();
  }
});

test("a diagnostics record that cannot be written never reaches the interface", () => {
  const { plugin, app } = collabPlugin();
  plugin.suite.onLoad();
  try {
    app.orbitDiagnostics.push = () => { throw new Error("full"); };
    assert.doesNotThrow(() => plugin.suite.report("warn", "access.can", undefined, { action: "move" }));
    assert.doesNotThrow(() => plugin.suite.report("perf", "drop", 250, { items: 1 }));
  } finally {
    plugin.suite.onUnload();
  }
});

test("diagnostics go through the plugin's logger, which names the plugin and the level", () => {
  const { plugin, app } = collabPlugin();
  plugin.suite.onLoad();
  try {
    const pushed = [];
    app.orbitDiagnostics.push = record => { pushed.push(record); return record; };
    plugin.suite.report("warn", "maintainers.read", undefined, { error: { name: "SyntaxError" } });
    plugin.suite.report("info", "history.moved", undefined, { files: 2 });
    assert.deepEqual(pushed.map(record => [record.plugin, record.level, record.event]), [
      ["orbit-split-explorer", "warn", "maintainers.read"],
      ["orbit-split-explorer", "info", "history.moved"],
    ]);
  } finally {
    plugin.suite.onUnload();
  }
});

test("after unload a late record goes nowhere and creates no diagnostics sink", () => {
  const { plugin, app } = collabPlugin();
  plugin.suite.onLoad();
  plugin.suite.onUnload();
  delete app.orbitDiagnostics;
  assert.doesNotThrow(() => plugin.suite.report("warn", "history.move", undefined, {}));
  assert.equal(app.orbitDiagnostics, undefined);
});

test("loading the plugin reads no file; the team's configuration is read once the layout is ready", async () => {
  const { plugin, adapter } = collabPlugin({ files: { "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["maint"] }) } });
  plugin.suite.onLoad();
  try {
    await flush();
    assert.equal(adapter.calls.length, 0);
    plugin.suite.onStart();
    await plugin.suite.policy.teamConfigReady;
    assert.ok(adapter.calls.some(([name, path]) => name === "read" && path === "Tools/obsidian/sync.json"));
    assert.deepEqual(plugin.suite.policy.maintainers, ["maint"]);
  } finally {
    plugin.suite.onUnload();
  }
});

test("unloading closes the overlays that Split View opened and leaves those of other plugins open", () => {
  const OVERLAYS = Symbol.for("orbit.overlays.v1");
  const DOCUMENTS = Symbol.for("orbit.overlayDocuments.v1");
  const hadWindow = "window" in globalThis;
  const hadDocument = "document" in globalThis;
  const previousDocuments = globalThis[DOCUMENTS];
  if (!hadWindow) globalThis.window = globalThis;
  if (!hadDocument) globalThis.document = { body: null };
  const { plugin } = collabPlugin();
  const closed = [];
  const overlay = (owner, name) => ({ owner, close: reason => closed.push([name, reason]) });
  const doc = { defaultView: {}, [OVERLAYS]: { stack: [overlay(plugin, "split-view"), overlay({ plugin: "orbit-board" }, "board")] } };
  globalThis[DOCUMENTS] = { documents: new Set([doc]) };
  try {
    plugin.onunload();
  } finally {
    if (previousDocuments === undefined) delete globalThis[DOCUMENTS];
    else globalThis[DOCUMENTS] = previousDocuments;
    if (!hadWindow) delete globalThis.window;
    if (!hadDocument) delete globalThis.document;
  }
  assert.deepEqual(closed, [["split-view", "unload"]]);
});
