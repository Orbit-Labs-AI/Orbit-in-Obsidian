import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { configSyncFor, installWindow, pluginManager, policy, require, syncFile } from "./config-fixtures.mjs";

const { SettingAttempts } = require("../src/setting-attempts");

const DATA = ".obsidian/plugins/alpha/data.json", SHARED = "Tools/obsidian/plugins/alpha.json";
function settings(t, local, shared, entry = { policy: "shared" }) {
  const disk = createMemoryDisk({ [SHARED]: JSON.stringify(shared), ...(local ? { [DATA]: JSON.stringify(local) } : {}) });
  const plugins = pluginManager(["alpha"]), { config, app } = configSyncFor(disk.base, { plugins });
  const restore = installWindow();
  t.after(() => { config.stop(); restore(); disk.end(); });
  app.vault.adapter = createAdapter(disk);
  config.sync = policy.parseSync(syncFile(["maint"], { alpha: entry }));
  config.role = "maintainer";
  config.trustedJson = async () => JSON.parse(disk.text(SHARED));
  config.idle = () => true;
  return { config, disk, plugin: plugins.plugins.alpha };
}

for (const role of ["maintainer", "member"]) {
  test(`a ${role} drops removed shared entries without losing local or unknown settings`, async t => {
    const old = { "folder/two": "icon", settings: { shared: 1 }, kept: 2 };
    const local = { ...old, settings: { ...old.settings, mine: 3 }, recent: 9 };
    const { config, disk, plugin } = settings(t, local, { kept: 2 }, { policy: "shared", local: ["settings.mine", "recent"] });
    config.state.base.alpha = old;
    config.role = role;
    plugin.onExternalSettingsChange = async () => {};
    await config.applySettings("alpha");
    await config.applySettings("alpha");
    assert.deepEqual(JSON.parse(disk.text(DATA)), { kept: 2, settings: { mine: 3 }, recent: 9 });
    assert.deepEqual(JSON.parse(disk.text(SHARED)), { kept: 2 });
  });
}

test("a pull in the last turn before sharing settings keeps its values through a retry", async t => {
  const base = { color: "red", size: 1 }, remote = { ...base, color: "green" }, pulled = { ...base, color: "blue" };
  const { config, disk, plugin } = settings(t, { ...base, size: 2 }, remote);
  config.state.base.alpha = base;
  plugin.onExternalSettingsChange = async () => {};
  const adapter = config.adapter;
  let waiting = true;
  for (const op of ["process", "write"]) {
    const run = adapter[op];
    adapter[op] = (path, ...args) => {
      if (path === SHARED && waiting) { waiting = false; disk.outside.write(SHARED, JSON.stringify(pulled)); }
      return run(path, ...args);
    };
  }
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(SHARED)), pulled);
  assert.ok(config.problems.get("settings-alpha")?.includes(SHARED));
  await config.applySettings("alpha");
  const combined = { color: "blue", size: 2 };
  assert.deepEqual(JSON.parse(disk.text(SHARED)), combined);
  assert.deepEqual(JSON.parse(disk.text(DATA)), combined);
  assert.deepEqual(config.state.base.alpha, combined);
  assert.equal(config.problems.has("settings-alpha"), false);
});

test("a pull while Sync reads the plugin list keeps the new ignore rules outside its block", async t => {
  const { config, disk } = settings(t, {}, {});
  const list = ".obsidian/community-plugins.json";
  disk.outside.write(".gitignore", "cache/\n");
  disk.outside.write(list, '["alpha"]');
  config.plugin.engine.touch = () => {};
  disk.faults.after("readFile", { path: list }, () => disk.outside.write(".gitignore", "cache/\nHR drafts/\n"));
  assert.equal(await config.updateGitignore(true), true);
  disk.faults.assertUsed();
  assert.match(disk.text(".gitignore"), /^cache\/\nHR drafts\/\n/);
  assert.match(disk.text(".gitignore"), /plugins\/alpha\//);
  assert.equal(await config.updateGitignore(true), false);
});

test("a pull that replaces .gitignore in the last turn before a write cannot be overwritten", async t => {
  const { config, disk } = settings(t, {}, {});
  disk.outside.write(".gitignore", "cache/\n");
  config.plugin.engine.touch = () => {};
  const adapter = config.adapter;
  for (const op of ["process", "write"]) {
    const run = adapter[op];
    adapter[op] = (path, ...args) => {
      if (path === ".gitignore") disk.outside.write(path, "HR drafts/\n");
      return run(path, ...args);
    };
  }
  await config.updateGitignore(true);
  assert.match(disk.text(".gitignore"), /^HR drafts\/\n/);
  assert.doesNotMatch(disk.text(".gitignore"), /cache\//);
});

test("a device that cannot take a file turn refuses a team write, and a deleted file stays deleted", async t => {
  const { config, disk } = settings(t, { size: 2 }, { size: 1 });
  const adapter = config.adapter, process = adapter.process;
  config.state.base.alpha = { size: 1 };
  adapter.process = undefined;
  await config.applySettings("alpha");
  assert.ok(config.problems.has("settings-alpha"));
  assert.deepEqual(JSON.parse(disk.text(SHARED)), { size: 1 });
  adapter.process = (path, ...args) => {
    if (path === SHARED) disk.outside.remove(path);
    return process(path, ...args);
  };
  await config.applySettings("alpha");
  assert.equal(await adapter.exists(SHARED), false);
  assert.ok(config.problems.get("settings-alpha")?.includes(SHARED));
  assert.deepEqual(config.state.base.alpha, { size: 1 });
});

test("a maintainer can remove the last shared key without removing unrelated settings", async t => {
  const { config, disk } = settings(t, { recent: 9 }, { settings: { color: "red", extra: true } }, { policy: "keys", keys: ["settings.color"] });
  config.state.base.alpha = { settings: { color: "red" } };
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(SHARED)), { settings: { extra: true } });
  assert.deepEqual(JSON.parse(disk.text(DATA)), { recent: 9 });
});

test("two maintainers' edits to different nested values combine, including additions and deletions", async t => {
  const base = { settings: { a: 0, b: 0, gone: true, nullable: null } };
  const local = { settings: { a: 1, b: 0, gone: true, list: [2], added: { x: 1 } } };
  const remote = { settings: { a: 0, b: 1, nullable: null, list: [3], added: { y: 2 } } };
  const { config, disk, plugin } = settings(t, local, remote);
  plugin.onExternalSettingsChange = async () => {};
  config.state.base.alpha = base;
  await config.applySettings("alpha");
  const expected = { settings: { a: 1, b: 1, list: [2], added: { x: 1, y: 2 } } };
  assert.deepEqual(JSON.parse(disk.text(SHARED)), expected);
  assert.deepEqual(JSON.parse(disk.text(DATA)), expected);
});

test("shared dictionary keys are literal while named settings and local exclusions are paths", () => {
  const data = { "notes/plan.md": "star", notes: { plan: { md: "nested" }, last: "here" }, scriptPath: "/local" };
  const entry = { policy: "shared", local: ["notes.last"], defaults: {} };
  const shared = { "notes/plan.md": "star", notes: { plan: { md: "nested" } } };
  assert.deepEqual(policy.project(data, entry), shared);
  assert.deepEqual(policy.merge({ notes: { last: "here" } }, shared, entry), { ...shared, notes: data.notes });
  assert.deepEqual(policy.project(data, { ...entry, policy: "keys", keys: ["notes.plan.md"] }), { notes: shared.notes });
});

test("a path of the device that takes the place of a shared value stays on the device, and the team keeps its value", async t => {
  const old = { folder: "shared", enabled: true };
  const local = { folder: "/Users/test/private", enabled: true, "notes/plan.md": "personal" };
  const { config, disk, plugin } = settings(t, local, old, { policy: "shared", local: ["notes/plan.md"] });
  config.state.base.alpha = old;
  plugin.onExternalSettingsChange = async () => {};
  await config.applySettings("alpha");
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(DATA)), local);
  assert.deepEqual(JSON.parse(disk.text(SHARED)), old);
});

test("a non-object settings file is not a request to remove the entire shared dictionary", async t => {
  const old = { color: "red" };
  const { config, disk, plugin } = settings(t, old, []);
  config.state.base.alpha = old;
  config.role = "member";
  plugin.onExternalSettingsChange = async () => {};
  await config.applySettings("alpha");
  assert.ok(config.problems.has("settings-alpha"));
  assert.deepEqual(JSON.parse(disk.text(DATA)), old);
});

test("only a completed write starts an hour of watching the same value", () => {
  const attempts = new SettingAttempts(3);
  const check = at => attempts.plan("alpha", { local: { width: 1 }, merged: { width: 2 } }, at);
  for (let i = 0; i < 5; i++) assert.deepEqual(check(0).held, []);
  for (let i = 0; i < 3; i++) check(100).applied();
  assert.deepEqual(check(3600000).held, ["width"]);
  assert.deepEqual(check(3600100).held, []);
});

test("saves while a reload waits do not count as attempts to apply the same setting", async t => {
  const { config, disk } = settings(t, { color: "red" }, { color: "blue" }, { policy: "keys", keys: ["color"] });
  config.role = "member";
  config.idle = () => false;
  for (let recent = 1; recent <= 5; recent++) {
    disk.outside.write(DATA, JSON.stringify({ color: "red", recent }));
    await config.applySettings("alpha");
  }
  config.idle = () => true;
  await config.runReloads();
  assert.deepEqual(JSON.parse(disk.text(DATA)), { color: "blue", recent: 5 });
  assert.equal(config.problems.has("converge-alpha"), false);
});

test("two maintainers stop publishing a device value back and forth but can still share other settings", async t => {
  const cleanup = [], original = { view: { width: 0, color: "red" } };
  const device = () => settings({ after: fn => cleanup.unshift(fn) }, original, original);
  t.after(() => { for (const close of cleanup) close(); });
  const first = device(), second = device();
  for (const [device, width] of [[first, 100], [second, 200]]) {
    device.plugin.onExternalSettingsChange = async () => {
      const data = JSON.parse(device.disk.text(DATA));
      data.view.width = width;
      device.disk.outside.write(DATA, JSON.stringify(data));
    };
    await device.config.applySettings("alpha");
  }
  first.disk.outside.write(DATA, JSON.stringify({ view: { width: 100, color: "red" } }));
  await first.config.applySettings("alpha");
  let shared = first.disk.text(SHARED), writes = 0;
  for (let round = 0; round < 6; round++) {
    for (const { config, disk } of [second, first]) {
      if (disk.text(SHARED) === shared) continue;
      disk.outside.write(SHARED, shared);
      await config.applyPaths([SHARED], { reverted: false });
      await config.applySettings("alpha");
      if (disk.text(SHARED) !== shared) writes++;
      shared = disk.text(SHARED);
    }
  }
  assert.ok(writes < 7, `the devices shared the same key back ${writes} times`);
  const held = [first, second].find(d => d.config.problems.has("converge-alpha"));
  assert.match(held?.config.problems.get("converge-alpha") || "", /view\.width/);
  const local = JSON.parse(held.disk.text(DATA));
  local.view.color = "blue";
  held.disk.outside.write(DATA, JSON.stringify(local));
  await held.config.applySettings("alpha");
  assert.deepEqual(JSON.parse(held.disk.text(SHARED)), { view: { width: JSON.parse(shared).view.width, color: "blue" } });
  assert.deepEqual(JSON.parse(held.disk.text(DATA)), local);
});

test("a member only pauses the setting a plugin changes back after three completed writes", async t => {
  const { config, disk, plugin } = settings(t, { width: 1, color: "red" }, { width: 2, color: "red" });
  config.role = "member";
  plugin.onExternalSettingsChange = async () => {};
  for (let round = 0; round < 3; round++) {
    await config.applySettings("alpha");
    assert.equal(JSON.parse(disk.text(DATA)).width, 2);
    disk.outside.write(DATA, JSON.stringify({ width: 1, color: "red" }));
  }
  disk.outside.write(SHARED, JSON.stringify({ width: 2, color: "blue" }));
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(DATA)), { width: 1, color: "blue" });
  assert.match(config.problems.get("converge-alpha") || "", /width/);
  disk.outside.write(SHARED, JSON.stringify({ width: 3, color: "blue" }));
  await config.applySettings("alpha");
  assert.equal(JSON.parse(disk.text(DATA)).width, 3);
  assert.equal(config.problems.has("converge-alpha"), false);
});

test("the first shared settings of a plugin reach the team with the next look when their write was refused; until then nobody is told of a damaged file", async t => {
  const { config, disk } = settings(t, { size: 3 }, {});
  disk.outside.remove(SHARED);
  delete config.trustedJson;
  config.trustedText = async p => disk.text(p);
  disk.faults.fail("writeFile", { path: SHARED, code: "EBUSY" });
  await config.applySettings("alpha");
  disk.faults.assertUsed();
  assert.equal(disk.text(SHARED), "");
  config.role = "member";
  await config.applySettings("alpha");
  assert.deepEqual([JSON.parse(disk.text(DATA)), config.problems.has("settings-alpha")], [{ size: 3 }, false]);
  config.role = "maintainer";
  disk.outside.write(DATA, JSON.stringify({ size: 4 }));
  await config.applySettings("alpha");
  assert.deepEqual([JSON.parse(disk.text(SHARED)), config.problems.has("settings-alpha")], [{ size: 4 }, false]);
  disk.outside.write(SHARED, "{\"size\":");
  await config.applySettings("alpha");
  assert.deepEqual([disk.text(SHARED), config.problems.has("settings-alpha")], ["{\"size\":", true], "a damaged file is still left as it is");
});

test("a maintainer waiting for a reload keeps the last applied base and never shares the old setting back", async t => {
  const old = { color: "red", size: 1 }, next = { ...old, color: "blue" };
  const { config, disk } = settings(t, old, next);
  config.state.base.alpha = old;
  await config.applySettings("alpha");
  assert.deepEqual(config.state.base.alpha, old);
  disk.outside.write(DATA, JSON.stringify({ ...old, size: 2 }));
  await config.runReloads();
  const both = { ...next, size: 2 };
  assert.deepEqual(JSON.parse(disk.text(DATA)), both);
  assert.deepEqual((await config.loadState()).base.alpha, both);
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(SHARED)), both);
});

test("a maintainer missing data.json restores team values instead of publishing reinstall defaults", async t => {
  const agreed = { color: "blue", size: 9 };
  const { config, disk, plugin } = settings(t, null, agreed);
  plugin.onExternalSettingsChange = async () => {};
  config.state.base.alpha = agreed;
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(DATA)), agreed);
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(SHARED)), agreed);
});

test("a live team apply keeps exclusions saved after its first read, on disk and in the plugin", async t => {
  const local = { remindersEnabled: true, excludedFolders: [] };
  const { config, disk, plugin } = settings(t, local, { remindersEnabled: false }, { policy: "keys", keys: ["remindersEnabled"] });
  config.role = "member";
  let live;
  plugin.onExternalSettingsChange = async () => { live = JSON.parse(disk.text(DATA)); };
  disk.faults.after("readFile", { path: DATA }, () => disk.outside.write(DATA, JSON.stringify({ ...local, excludedFolders: ["Journal"] })));
  await config.applySettings("alpha");
  disk.faults.assertUsed();
  const expected = { remindersEnabled: false, excludedFolders: ["Journal"] };
  assert.deepEqual(JSON.parse(disk.text(DATA)), expected);
  assert.deepEqual(live, expected);
  assert.equal(await config.ownWrite(DATA), true);
});

test("a failed settings write cannot advance a maintainer's base", async t => {
  const old = { color: "red" }, next = { color: "blue" };
  const { config, disk, plugin } = settings(t, old, next);
  plugin.onExternalSettingsChange = async () => {};
  config.state.base.alpha = old;
  disk.faults.fail("writeFile", { path: DATA, code: "ENOSPC" });
  await config.applySettings("alpha");
  assert.ok(config.problems.has("settings-alpha"));
  disk.faults.assertUsed();
  assert.deepEqual(config.state.base.alpha, old);
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(DATA)), next);
  assert.deepEqual(JSON.parse(disk.text(SHARED)), next);
});

test("a plugin that never answers a live update cannot block the next team setting", async t => {
  const clock = createClock();
  clock.install(t);
  const { config, plugin, disk } = settings(t, { size: 1 }, { size: 2 });
  config.role = "member";
  config.sync.plugins.beta = config.sync.plugins.alpha;
  const started = Promise.withResolvers();
  plugin.onExternalSettingsChange = () => { started.resolve(); return new Promise(() => {}); };
  config.serial(() => config.applySettings("alpha"));
  const next = config.serial(() => config.applySettings("beta"));
  await started.promise;
  await clock.advance(31000);
  await next;
  assert.ok(config.status().problems.some(text => text.includes("alpha")));
  assert.equal(JSON.parse(disk.text(".obsidian/plugins/beta/data.json")).size, 2);
});

test("the first settings of a plugin arrive with the next apply when their first write failed, and an empty file left behind is no obstacle", async t => {
  const { config, disk, plugin } = settings(t, null, { size: 2 });
  config.role = "member";
  plugin.onExternalSettingsChange = async () => {};
  disk.faults.fail("writeFile", { path: DATA, code: "EBUSY" });
  await config.applySettings("alpha");
  disk.faults.assertUsed();
  assert.ok(config.problems.has("settings-alpha"));
  await config.applySettings("alpha");
  assert.deepEqual([JSON.parse(disk.text(DATA)), config.problems.has("settings-alpha")], [{ size: 2 }, false]);
  disk.outside.write(DATA, "{\"size\":");
  await config.applySettings("alpha");
  assert.equal(disk.text(DATA), "{\"size\":", "a damaged file is still left as it is");
});
