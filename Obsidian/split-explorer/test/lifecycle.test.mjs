import test from "node:test";
import assert from "node:assert/strict";

import { createDevice, PLUGIN_ID, TEAM_FILES } from "./vault-device.mjs";

async function device(t, options) {
  const d = await createDevice(options);
  t.after(() => d.dispose());
  const diagnostics = d.app.orbitDiagnostics;
  return { d, diagnostics, attached: () => diagnostics.stats().plugins.includes(PLUGIN_ID) };
}

test("unloading disposes the diagnostics logger: no interval and no sink attachment is left", async t => {
  const { d, attached } = await device(t);
  for (let cycle = 0; cycle < 3; cycle += 1) {
    if (cycle) await d.on(d.reload());
    assert.ok(attached(), "loaded in cycle " + cycle);
    await d.on(d.host.unload(PLUGIN_ID));
    await d.clock.advance(1000);
    assert.equal(attached(), false, "unloaded in cycle " + cycle);
    assert.deepEqual(d.clock.pending().filter(({ kind }) => kind === "interval"), []);
  }
});

test("a diagnostics record that cannot be written never reaches the interface", async t => {
  const { d, diagnostics } = await device(t);
  diagnostics.push = () => { throw new Error("full"); };
  assert.doesNotThrow(() => d.plugin.suite.report("warn", "access.can", undefined, { action: "move" }));
  assert.doesNotThrow(() => d.plugin.suite.report("perf", "drop", 250, { items: 1 }));
});

test("diagnostics go through the plugin's logger, which names the plugin and the level", async t => {
  const { d, diagnostics } = await device(t);
  const pushed = [];
  diagnostics.push = record => { pushed.push(record); return record; };
  d.plugin.suite.report("warn", "maintainers.read", undefined, { error: { name: "SyntaxError" } });
  d.plugin.suite.report("info", "history.moved", undefined, { files: 2 });
  assert.deepEqual(pushed.map(record => [record.plugin, record.level, record.event]), [
    ["orbit-split-explorer", "warn", "maintainers.read"],
    ["orbit-split-explorer", "info", "history.moved"],
  ]);
});

test("after unload a late record goes nowhere and creates no diagnostics sink", async t => {
  const { d } = await device(t);
  await d.on(d.host.unload(PLUGIN_ID));
  delete d.app.orbitDiagnostics;
  assert.doesNotThrow(() => d.plugin.suite.report("warn", "history.move", undefined, {}));
  assert.equal(d.app.orbitDiagnostics, undefined);
});

test("loading the plugin does not read the team's configuration; it is read once, when the layout is ready", async t => {
  const reads = ({ disk }) => disk.log.filter(({ op, path }) => op === "readFile" && path === "Tools/obsidian/sync.json").length;
  const loading = [];
  const { d } = await device(t, { files: TEAM_FILES, onProgram: program => program.app.workspace.on("layout-ready", () => loading.push(reads(program))) });
  assert.deepEqual(loading, [0]);
  assert.equal(reads(d), 1);
  assert.deepEqual(d.plugin.suite.policy.maintainers, ["maint"]);
});

test("unloading closes the overlays that Split View opened and leaves those of other plugins open", async t => {
  const { d } = await device(t);
  const { floating } = d.source("orbit-core/ui/floating.js");
  const closed = [];
  const open = (name, owner, kind) => floating(d.dom.document.body.createDiv(), () => {}, { owner, kind, onClose: reason => closed.push([name, reason]) });
  open("split view", d.plugin, "dialog");
  const board = open("board", { plugin: "orbit-board" }, "tooltip");
  await d.on(d.host.unload(PLUGIN_ID));
  assert.deepEqual(closed, [["split view", "unload"]]);
  assert.ok(board.el.isConnected);
  board.close("done");
});
