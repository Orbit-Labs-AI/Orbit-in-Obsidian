import test from "node:test";
import assert from "node:assert/strict";

import { collabPlugin, identityFake, flush } from "./collab-host.mjs";

const NEW_BUILD = "0.1.0+2026.11.20-dev.11";
const OLD_BUILD = "0.0.8+2026.10.29";
const MOVED_KEY = "split-explorer-history-moved";

const line = (id, device, time = "2026-11-10T10:00:00.000Z") =>
  JSON.stringify({ v: 1, id, time, device, type: "move", changes: [] });
const barrier = device =>
  JSON.stringify({ v: 2, id: `x-${device}-moved`, time: "2026-11-11T10:00:00.000Z", device, type: "moved", to: "Collaboration/log/explorer" });

function vaultWithLegacy({ builds = [NEW_BUILD, NEW_BUILD], actor = "maint", deviceRecords = null } = {}) {
  const files = {
    "Collaboration/store.json": "{}",
    "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["maint"] }),
    ".split-explorer-history/2026-11-aaaaaa.jsonl": [line("e1", "aaaaaa"), line("e2", "aaaaaa"), "<<<<<<< HEAD", barrier("aaaaaa")].join("\n") + "\n",
    ".split-explorer-history/2026-10-abcdef12.jsonl": `${line("e3", "abcdef12", "2026-10-02T10:00:00.000Z")}\n`,
    "Collaboration/log/explorer/2026-11/aaaaaa.jsonl": `${line("e1", "aaaaaa")}\n`,
  };
  const records = deviceRecords ?? Object.fromEntries(builds.map((build, index) => [`Collaboration/state/devices/d${index}.json`, JSON.stringify({ build })]));
  Object.assign(files, records);
  const harness = collabPlugin({
    files,
    tree: ["Collaboration/", "Collaboration/store.json", "Tools/", "Tools/obsidian/", "Tools/obsidian/sync.json"],
    identity: identityFake({ actor }),
  });
  harness.plugin.historyStore = "Collaboration";
  harness.reports = [];
  harness.plugin.suite.report = (level, event, ms, data) => harness.reports.push({ level, event, data });
  return harness;
}

async function settle(plugin) {
  await plugin.suite.policy.loadTeamConfig();
  await plugin.suite.moveHistory();
}

test("a member's device moves no legacy history", async () => {
  const { plugin, adapter } = vaultWithLegacy({ actor: "bob" });
  await settle(plugin);
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"));
  assert.equal(adapter.count("append") + adapter.count("write") + adapter.count("remove"), 0);
});

test("a maintainer's device keeps the legacy history while a device runs a build that cannot read the store", async () => {
  const { plugin, adapter } = vaultWithLegacy({ builds: [NEW_BUILD, OLD_BUILD] });
  await settle(plugin);
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"));
  assert.equal(adapter.count("remove"), 0);
});

test("a device record that cannot be read keeps the legacy history where it is", async () => {
  const { plugin, adapter } = vaultWithLegacy({ deviceRecords: { "Collaboration/state/devices/d0.json": "{ not json" } });
  await settle(plugin);
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"));
  assert.equal(adapter.count("remove"), 0);
});

test("without any device record the legacy history stays", async () => {
  const { plugin, adapter } = vaultWithLegacy({ deviceRecords: {} });
  await settle(plugin);
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"));
});

test("once every device reads the store, a maintainer's device moves each legacy file without repeating entries, barriers or unreadable lines", async () => {
  const { plugin, adapter, reports } = vaultWithLegacy();
  await settle(plugin);
  assert.equal(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"), false);
  assert.equal(adapter.files.has(".split-explorer-history/2026-10-abcdef12.jsonl"), false);
  const moved = adapter.files.get("Collaboration/log/explorer/2026-11/aaaaaa.jsonl").trim().split("\n").map(text => JSON.parse(text));
  assert.deepEqual(moved.map(entry => entry.id), ["e1", "e2"]);
  const own = adapter.files.get("Collaboration/log/explorer/2026-10/abcdef12.jsonl").trim().split("\n").map(text => JSON.parse(text));
  assert.deepEqual(own.map(entry => entry.id), ["e3"]);
  const done = reports.find(report => report.event === "history.moved");
  assert.deepEqual(done?.data, { files: 2, unreadable: 1 });
});

test("a failure while moving is reported as history.move and settles", async () => {
  const { plugin, adapter, reports } = vaultWithLegacy();
  const read = adapter.read;
  adapter.read = async path => {
    if (path.startsWith(".split-explorer-history/")) throw Object.assign(new Error("EIO"), { code: "EIO" });
    return read(path);
  };
  await settle(plugin);
  assert.equal(reports.some(report => report.event === "history.move" && report.level === "warn"), true);
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"));
});

test("markMoved appends one moved barrier to this device's newest legacy file, once", async () => {
  const { plugin, adapter, app } = vaultWithLegacy();
  adapter.files.set(".split-explorer-history/2026-11-abcdef12.jsonl", `${line("e4", "abcdef12")}\n`);
  await plugin.suite.markMoved();
  await plugin.suite.markMoved();
  const lines = adapter.files.get(".split-explorer-history/2026-11-abcdef12.jsonl").trim().split("\n").map(text => JSON.parse(text));
  assert.equal(lines.length, 2);
  const entry = lines[1];
  assert.equal(entry.v, 2);
  assert.equal(entry.type, "moved");
  assert.equal(entry.device, "abcdef12");
  assert.equal(entry.to, "Collaboration/log/explorer");
  assert.match(entry.id, /^[0-9a-z]+-abcdef12-moved$/);
  assert.equal(app.loadLocalStorage(MOVED_KEY), "1");
  assert.equal(adapter.files.get(".split-explorer-history/2026-10-abcdef12.jsonl").split("\n").filter(Boolean).length, 1);
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"), "the barrier moves nothing");
});

test("a device whose build recorded the move without a barrier writes the barrier", async () => {
  const { plugin, adapter, app } = vaultWithLegacy();
  app.saveLocalStorage(MOVED_KEY, "0.0.9+2026.11.11-dev.5");
  await plugin.suite.markMoved();
  const text = adapter.files.get(".split-explorer-history/2026-10-abcdef12.jsonl");
  assert.equal(text.trim().split("\n").map(each => JSON.parse(each)).at(-1).type, "moved");
  assert.equal(app.loadLocalStorage(MOVED_KEY), "1");
});

test("without a legacy folder markMoved writes nothing and records that it is done", async () => {
  const harness = collabPlugin({ files: { "Collaboration/store.json": "{}" } });
  harness.plugin.historyStore = "Collaboration";
  await harness.plugin.suite.markMoved();
  assert.equal(harness.adapter.count("append") + harness.adapter.count("write"), 0);
  assert.equal(harness.app.loadLocalStorage(MOVED_KEY), "1");
});

test("a change to a device record asks for the move again two seconds later", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { plugin, adapter } = vaultWithLegacy({ builds: [NEW_BUILD, OLD_BUILD] });
  await settle(plugin);
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"));
  adapter.files.set("Collaboration/state/devices/d1.json", JSON.stringify({ build: NEW_BUILD }));
  plugin.suite.onRawPath("Collaboration/state/devices/d1.json");
  plugin.suite.onRawPath("Collaboration/state/devices/d1.json");
  t.mock.timers.tick(1999);
  await flush();
  assert.ok(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"));
  t.mock.timers.tick(1);
  for (let round = 0; round < 20 && adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"); round++) await flush();
  assert.equal(adapter.files.has(".split-explorer-history/2026-11-aaaaaa.jsonl"), false);
});

test("raw events elsewhere in the vault start no recheck", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { plugin, adapter } = vaultWithLegacy({ builds: [NEW_BUILD, OLD_BUILD] });
  await settle(plugin);
  const before = adapter.calls.length;
  for (let index = 0; index < 50; index++) plugin.suite.onRawPath(`Notes/${index}.md`);
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(adapter.calls.length, before);
});

test("the move takes its guard before its first wait, so two calls at once move each file once", async () => {
  const { plugin, adapter } = vaultWithLegacy();
  await plugin.suite.policy.loadTeamConfig();
  const read = adapter.read;
  let legacyReads = 0;
  adapter.read = async path => {
    if (path.startsWith(".split-explorer-history/")) legacyReads += 1;
    return read(path);
  };
  const [first, second] = await Promise.all([plugin.suite.moveHistory(), plugin.suite.moveHistory()]);
  assert.equal(first, true);
  assert.equal(second, false);
  assert.equal(legacyReads, 2);
});

function emptyLegacyFolder(adapterExtras) {
  const harness = vaultWithLegacy();
  const { adapter } = harness;
  for (const path of [...adapter.files.keys()]) if (path.startsWith(".split-explorer-history/")) adapter.files.delete(path);
  adapter.folders.add(".split-explorer-history");
  Object.assign(adapter, adapterExtras);
  return harness;
}

test("an emptied legacy folder is removed without recursion through the adapter's own rmdir", async () => {
  const calls = [];
  const { plugin, adapter } = emptyLegacyFolder({
    rmdir: async (path, recursive) => {
      if (typeof recursive !== "boolean") throw Object.assign(new TypeError("recursive must be a boolean"), { code: "ERR_INVALID_ARG_TYPE" });
      calls.push([path, recursive]);
      adapter.folders.delete(path);
    },
  });
  await settle(plugin);
  assert.deepEqual(calls, [[".split-explorer-history", false]]);
});

test("on Obsidian's desktop adapter the emptied folder goes through fs rmdir and is reconciled, and a folder already gone is fine", async () => {
  for (const missing of [false, true]) {
    const removed = [];
    const reconciled = [];
    const { plugin, reports } = emptyLegacyFolder({
      getFullPath: path => `/vault/${path}`,
      queue: async work => work(),
      fsPromises: {
        rmdir: async full => {
          removed.push(full);
          if (missing) throw Object.assign(new Error("missing"), { code: "ENOENT" });
        },
      },
      reconcileInternalFile: async path => { reconciled.push(path); },
      rmdir: async () => { throw new Error("the adapter's rmdir is not used where fs rmdir exists"); },
    });
    await settle(plugin);
    assert.deepEqual(removed, ["/vault/.split-explorer-history"]);
    assert.deepEqual(reconciled, missing ? [] : [".split-explorer-history"]);
    assert.equal(reports.some(report => report.event === "history.move"), false);
  }
});
