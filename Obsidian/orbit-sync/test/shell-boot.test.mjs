import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SyncPlugin, makeApp, makeEngine, obsidian } from "./shell-host.mjs";

const require = createRequire(import.meta.url);
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { SyncEngine } = require("../src/engine");

const turns = async (count = 8) => { for (let index = 0; index < count; index++) { await new Promise(resolve => setTimeout(resolve, 1)); await new Promise(resolve => setImmediate(resolve)); } };
const manifest = { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync", version: "test" };

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function bootablePlugin({ app = makeApp(), engine = makeEngine(), local = { enabled: true }, gitProbe = null } = {}) {
  app.vault.adapter.getBasePath = () => "/vault";
  app.files.set(`${manifest.dir}/device.json`, JSON.stringify(local));
  const order = [];
  const firstCycle = deferred();
  engine.start = () => { order.push("engine.start"); return firstCycle.promise; };
  engine.checkGit = async () => { order.push("engine.checkGit"); return { version: engine.gitVersion || "2.45.0", supported: true }; };
  const config = {
    ensureState: async () => { order.push("config.ensureState"); },
    start: () => { order.push("config.start"); return new Promise(() => {}); },
    status: () => null,
  };
  const plugin = new SyncPlugin(app, manifest);
  plugin.findGit = gitProbe || (async () => { order.push("findGit"); return { binary: "git", version: "2.45.0" }; });
  plugin.createEngine = () => { order.push("createEngine"); return engine; };
  plugin.ensureConfig = () => (plugin.configSync = config);
  plugin.claim = () => {};
  plugin.releaseObsidianGit = async () => { order.push("releaseObsidianGit"); };
  return { app, plugin, engine, config, order, firstCycle };
}

test("The team settings start beside the first sync cycle, after their device state is read, and never wait for the network", async () => {
  const { app, plugin, order, firstCycle } = bootablePlugin();
  await plugin.onload();
  await turns();
  assert.deepEqual(order, ["findGit", "createEngine", "config.ensureState", "config.start", "engine.checkGit", "engine.start"]);
  assert.equal(startupScheduler(app).reached("sync:first-cycle"), false, "the first cycle has not ended");
  firstCycle.resolve({ state: "offline" });
  await turns();
  assert.equal(startupScheduler(app).reached("sync:first-cycle"), true, "an offline first cycle ends it too");
  plugin.unloadAll();
  assert.equal(startupScheduler(app).reached("sync:first-cycle"), false, "unloading resets the milestone for the next instance");
});

test("A failed first cycle still signals sync:first-cycle and names the failure", async () => {
  const { app, plugin, firstCycle } = bootablePlugin();
  await plugin.onload();
  await turns();
  firstCycle.reject(new Error("network down"));
  await turns();
  assert.equal(startupScheduler(app).reached("sync:first-cycle"), true);
  assert.equal(plugin.lastError, "network down");
  plugin.unloadAll();
});

test("A device where Orbit Sync does not sync signals sync:first-cycle at once, so nothing waits for it", async () => {
  const { app, plugin, order } = bootablePlugin({ local: { enabled: false } });
  await plugin.onload();
  await turns();
  assert.equal(order.includes("engine.start"), false);
  assert.equal(startupScheduler(app).reached("sync:first-cycle"), true);
  plugin.unloadAll();
});

const DEVICE = `${manifest.dir}/device.json`, asides = app => [...app.files.keys()].filter(name => name.startsWith(`${DEVICE}.unreadable-`));
const PINNED = { enabled: true, branch: "collab", upstream: "origin/collab" };
function holdDevice(app, { code = "EBUSY", times = Infinity } = {}) {
  const { adapter } = app.vault, read = adapter.read;
  let left = times;
  adapter.read = async p => { if (p === DEVICE && left-- > 0) throw Object.assign(new Error(code), { code }); return read(p); };
  return () => { left = 0; };
}

for (const code of ["EBUSY", "ENOENT"]) {
  test(`a device whose settings could not be read once starts to sync all the same: ${code}`, async t => {
    const { app, plugin, order, firstCycle } = bootablePlugin({ local: PINNED });
    t.after(() => plugin.unloadAll());
    holdDevice(app, { code, times: 1 });
    await plugin.onload();
    await turns();
    assert.deepEqual([order.includes("engine.start"), plugin.deviceError, plugin.local.branch], [true, "", "collab"]);
    firstCycle.resolve({ state: "synced" });
  });
}

test("a device whose settings stay locked looks again by itself and starts, without anybody reloading the plugin", async t => {
  const { app, plugin, order, firstCycle } = bootablePlugin({ local: PINNED });
  t.after(() => plugin.unloadAll());
  const free = holdDevice(app);
  await plugin.onload();
  plugin.tick();
  await turns();
  assert.deepEqual([order.includes("engine.start"), plugin.statusInfo().state], [false, "off"]);
  assert.match(plugin.statusInfo().detail, /tries again by itself/);
  await assert.rejects(plugin.updateLocal({ enabled: true }), /could not read device\.json/);
  assert.deepEqual(JSON.parse(app.files.get(DEVICE)), PINNED, "a choice never replaces a file that is only locked");
  free();
  plugin.tick();
  plugin.tick();
  await turns();
  assert.deepEqual([order.filter(step => step === "engine.start").length, plugin.deviceError, plugin.local.branch], [1, "", "collab"]);
  firstCycle.resolve({ state: "synced" });
});

for (const [when, free] of [["still cannot be read", false], ["can be read again", true]]) {
  test(`what a member chooses while the device looks at its settings again counts, when the file ${when}`, async t => {
    const { app, plugin, order, firstCycle } = bootablePlugin({ local: { ...PINNED, enabled: false } });
    t.after(() => plugin.unloadAll());
    const release = holdDevice(app);
    await plugin.onload();
    await turns();
    if (free) release();
    plugin.tick();
    const chosen = plugin.updateLocal({ enabled: true }).then(() => "saved", () => "refused");
    assert.equal(await chosen, free ? "saved" : "refused");
    await turns();
    assert.deepEqual([JSON.parse(app.files.get(DEVICE)).enabled, plugin.local.enabled, order.includes("engine.start"), plugin.deviceWaits], [free, free, free, !free]);
    firstCycle.resolve({ state: "synced" });
  });
}

for (const [name, choice, enabled] of [["on", { enabled: true }, true], ["off", { enabled: false }, false], ["over to Obsidian Git", { letObsidianGit: true }, false]]) {
  test(`a member can turn sync ${name} after a power cut damaged this device's settings, and the damaged file is kept`, async t => {
    const { app, plugin, order, firstCycle } = bootablePlugin();
    t.after(() => plugin.unloadAll());
    app.files.set(DEVICE, "\0\0\0\0");
    await plugin.onload();
    await turns();
    assert.deepEqual([order.includes("engine.start"), app.files.get(DEVICE), asides(app)], [false, "\0\0\0\0", []], "nothing happens before the member chooses");
    await plugin.updateLocal(choice);
    await turns();
    const saved = JSON.parse(app.files.get(DEVICE)), [aside] = asides(app);
    assert.deepEqual([saved.enabled, saved.letObsidianGit, app.files.get(aside)], [enabled, Boolean(choice.letObsidianGit), "\0\0\0\0"]);
    assert.deepEqual([order.includes("engine.start"), order.includes("config.start"), plugin.deviceError], [enabled, true, ""]);
    await plugin.updateLocal({ fetchSeconds: 45 });
    assert.deepEqual([JSON.parse(app.files.get(DEVICE)).fetchSeconds, asides(app).length], [45, 1]);
    firstCycle.resolve({ state: "synced" });
  });
}

test("the settings say what is damaged and let the member keep sync off", async t => {
  const { app, plugin, order } = bootablePlugin();
  t.after(() => plugin.unloadAll());
  app.files.set(DEVICE, "");
  await plugin.onload();
  obsidian.Setting.all.length = 0;
  plugin.tabs[0].display();
  const row = obsidian.Setting.all.find(setting => /device\.json/.test(setting.name));
  assert.match(row.name, /damaged/);
  row.controlEl.querySelector("[data-action=keep-off]").click();
  for (let waited = 0; plugin.deviceError && waited < 100; waited++) await turns();
  assert.deepEqual([JSON.parse(app.files.get(DEVICE)).enabled, order.includes("engine.start"), plugin.deviceError], [false, false, ""]);
});

for (const problem of ["cut short", "no choice", "wrong type", "busy", "temporarily missing"]) {
  test(`an unreadable device choice keeps drafts local, signals startup and leaves the settings alone: ${problem}`, async t => {
    const { app, plugin, order } = bootablePlugin({ local: { enabled: false, branch: "collab", upstream: "origin/collab" } });
    t.after(() => plugin.unloadAll());
    const file = DEVICE;
    if (problem === "cut short") app.files.set(file, '{"enabled": fa');
    else if (problem === "no choice") app.files.set(file, "{}");
    else if (problem === "wrong type") app.files.set(file, '{"enabled":"false"}');
    else holdDevice(app, { code: problem === "busy" ? "EBUSY" : "ENOENT" });
    const before = app.files.get(file);
    await plugin.onload();
    await turns();
    assert.equal(order.includes("engine.start"), false);
    assert.equal(plugin.local.enabled, false);
    assert.equal(plugin.statusInfo().state, "off");
    assert.match(plugin.statusInfo().detail, /device\.json/);
    assert.ok(startupScheduler(app).reached("sync:first-cycle"));
    await assert.rejects(plugin.updateLocal({ fetchSeconds: 45 }), /device\.json/);
    assert.equal(app.files.get(file), before);
  });
}

test("Sync now cannot pass a decision to turn sync off while device.json is still being saved", async t => {
  const { app, plugin, engine, firstCycle } = bootablePlugin();
  t.after(() => plugin.unloadAll());
  await plugin.onload();
  firstCycle.resolve({ state: "synced" });
  await turns();
  const writing = deferred(), finish = deferred(), write = app.vault.adapter.write;
  app.vault.adapter.write = async (p, data) => {
    if (p.endsWith("/device.json")) { writing.resolve(); await finish.promise; }
    return write(p, data);
  };
  const disabled = plugin.updateLocal({ enabled: false });
  await writing.promise;
  const asked = plugin.syncNow().catch(error => error);
  finish.resolve();
  await disabled;
  assert.match((await asked).message, /Git sync is off/);
  assert.deepEqual(engine.syncs, []);
  assert.equal(JSON.parse(app.files.get(`${manifest.dir}/device.json`)).enabled, false);
});

test("only a confirmed first install starts syncing by default", async t => {
  const { app, plugin, order, firstCycle } = bootablePlugin();
  t.after(() => plugin.unloadAll());
  app.files.delete(`${manifest.dir}/device.json`);
  await plugin.onload();
  await turns();
  assert.ok(order.includes("engine.start"));
  firstCycle.resolve({ state: "synced" });
});

test("An unload while boot waits for Git leaves no engine that runs", async () => {
  const probe = deferred();
  const { plugin, order } = bootablePlugin({ gitProbe: () => probe.promise });
  await plugin.onload();
  await turns();
  plugin.unloadAll();
  probe.resolve({ binary: "git", version: "2.45.0" });
  await turns();
  assert.deepEqual(order, []);
  assert.equal(plugin.engine, undefined);
});

test("Git's version is asked once per start: the probe that finds Git also answers the engine's version check", async () => {
  const engine = makeEngine();
  const { plugin } = bootablePlugin({ engine });
  await plugin.onload();
  await turns();
  assert.equal(engine.gitVersion, "2.45.0");
  const calls = [];
  const checked = await SyncEngine.prototype.checkGit.call({ gitVersion: engine.gitVersion, git: { trimmed: async args => { calls.push(args); return "git version 2.0.0"; } } });
  assert.deepEqual(checked, { version: "2.45.0", supported: true });
  assert.deepEqual(calls, []);
  plugin.unloadAll();
});

test("A Git too old for Orbit Sync hands the device back to Obsidian Git and ends the first-cycle wait", async () => {
  const engine = makeEngine();
  const { app, plugin, order } = bootablePlugin({ engine });
  engine.checkGit = async () => { order.push("engine.checkGit"); return { version: "2.30.0", supported: false }; };
  await plugin.onload();
  await turns();
  assert.equal(engine.state.state, "unsupported");
  assert.ok(order.includes("releaseObsidianGit"));
  assert.equal(order.includes("engine.start"), false);
  assert.equal(startupScheduler(app).reached("sync:first-cycle"), true);
  plugin.unloadAll();
});

test("Loaded before Obsidian reads its layout, Orbit Sync installs its one-shot layout merge in onload and removes it at unload", async () => {
  const app = makeApp({ layoutReady: false });
  Object.getPrototypeOf(app.workspace).readWorkspaceFile = async function readWorkspaceFile() { return {}; };
  const plugin = new SyncPlugin(app, manifest);
  plugin.boot = async () => {};
  await plugin.onload();
  assert.equal(Object.hasOwn(app.workspace, "readWorkspaceFile"), true);
  plugin.unloadAll();
  assert.equal(Object.hasOwn(app.workspace, "readWorkspaceFile"), false);
  delete Object.getPrototypeOf(app.workspace).readWorkspaceFile;
});

test("the team file API refuses reads before verification is available", async t => {
  const plugin = new SyncPlugin(makeApp(), manifest);
  plugin.boot = async () => {};
  await plugin.onload();
  t.after(() => plugin.unloadAll());
  await assert.rejects(plugin.api.readTeamFile("projects.json"));
  plugin.configSync = { readTeamFile: async name => name };
  assert.equal(await plugin.api.readTeamFile("registries.json"), "registries.json");
});

test("onload reads only device.json, after registering every command; the team settings are read when the engine starts", async () => {
  const app = makeApp();
  const reads = [];
  let commandsBeforeRead = -1;
  const read = app.vault.adapter.read;
  app.vault.adapter.read = path => { reads.push(path); commandsBeforeRead = plugin.commands.length; return read(path); };
  const plugin = new SyncPlugin(app, manifest);
  plugin.boot = async () => {};
  let teamReads = 0;
  plugin.loadData = async () => { teamReads++; return { remoteHeadProbe: true }; };
  await plugin.onload();
  assert.equal(commandsBeforeRead, 6);
  assert.deepEqual(reads, [`${manifest.dir}/device.json`]);
  assert.equal(teamReads, 0);
  plugin.unloadAll();
  const booting = bootablePlugin();
  booting.plugin.loadData = async () => ({ remoteHeadProbe: true });
  await booting.plugin.onload();
  await turns();
  assert.deepEqual(booting.plugin.team, { remoteHeadProbe: true });
  booting.plugin.unloadAll();
});

test("On macOS the Git behind Xcode's /usr/bin/git shim is used directly once it reports the same version; otherwise the Git that was found stays", async () => {
  const plugin = new SyncPlugin(makeApp(), manifest);
  const REAL = "/Library/Developer/CommandLineTools/usr/bin/git", VERSION = "2.39.5 (Apple Git-154)";
  const answers = new Map([["/usr/bin/xcrun --find git", REAL], [`${REAL} --version`, `git version ${VERSION}`]]), asked = [];
  const ask = async (binary, args) => { const key = `${binary} ${args.join(" ")}`; asked.push(key); return answers.has(key) ? answers.get(key) : null; };
  const previous = obsidian.Platform.isMacOS;
  try {
    obsidian.Platform.isMacOS = false;
    assert.equal(await plugin.withoutGitShim("/usr/bin/git", VERSION, ask), "/usr/bin/git");
    assert.deepEqual(asked, [], "nothing is asked off macOS");
    obsidian.Platform.isMacOS = true;
    assert.equal(await plugin.withoutGitShim("/usr/bin/git", VERSION, ask), REAL);
    assert.equal(await plugin.withoutGitShim("git", VERSION, ask, async () => "/usr/bin/git"), REAL, "git from the path that is the shim");
    assert.equal(await plugin.withoutGitShim("git", "2.45.0", ask, async () => "/opt/homebrew/bin/git"), "git", "a Git that is no shim stays");
    assert.equal(await plugin.withoutGitShim("/usr/bin/git", "2.40.0", ask), "/usr/bin/git", "a binary that reports another version is not used");
    answers.delete("/usr/bin/xcrun --find git");
    assert.equal(await plugin.withoutGitShim("/usr/bin/git", VERSION, ask), "/usr/bin/git", "xcrun that cannot answer keeps the shim");
  } finally { obsidian.Platform.isMacOS = previous; }
});

test("activity in existing and new pop-outs counts until the window or Orbit Sync closes", async () => {
  const { app, plugin } = bootablePlugin();
  const first = new EventTarget(), second = new EventTarget();
  app.workspace.floatingSplit = { children: [{ doc: first }] };
  await plugin.onload();
  try {
    plugin.lastInput = 0;
    first.dispatchEvent(new Event("keydown"));
    assert.ok(plugin.lastInput > 0);
    app.workspace.trigger("window-open", { doc: second }, { document: second });
    plugin.lastInput = 0;
    second.dispatchEvent(new Event("wheel"));
    assert.ok(plugin.lastInput > 0);
    app.workspace.trigger("window-close", { doc: first }, { document: first });
    plugin.lastInput = 0;
    first.dispatchEvent(new Event("pointerdown"));
    assert.equal(plugin.lastInput, 0);
  } finally { plugin.unloadAll(); }
  plugin.lastInput = 0;
  second.dispatchEvent(new Event("keydown"));
  assert.equal(plugin.lastInput, 0);
});
