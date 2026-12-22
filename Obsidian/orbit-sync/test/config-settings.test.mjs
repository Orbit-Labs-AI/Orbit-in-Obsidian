import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { configSyncFor, installWindow, pluginManager, policy, syncFile } from "./config-fixtures.mjs";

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

test("a local path excluded from sharing is not erased as a team deletion", async t => {
  const old = { folder: "shared", enabled: true };
  const local = { folder: "/Users/test/private", enabled: true, "notes/plan.md": "personal" };
  const { config, disk, plugin } = settings(t, local, old, { policy: "shared", local: ["notes/plan.md"] });
  config.state.base.alpha = old;
  plugin.onExternalSettingsChange = async () => {};
  await config.applySettings("alpha");
  assert.deepEqual(JSON.parse(disk.text(DATA)), local);
  assert.deepEqual(JSON.parse(disk.text(SHARED)), { enabled: true });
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
