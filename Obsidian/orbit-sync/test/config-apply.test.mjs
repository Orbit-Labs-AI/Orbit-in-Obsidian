import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { scratch, countingGit, installWindow, configSyncFor, pluginManager, configApply, policy, syncFile, deviceEngine, require } from "./config-fixtures.mjs";
import { createStubDocument, createListenerRegistry } from "../../orbit-collab-core/test/helpers/stub-dom.mjs";

const { applyCommunityPlugins, applyAppConfig, pluginBusy, APP_CONFIG_RELOAD_WAIT_MS } = configApply;
const { rulesFor } = require("../src/protection");
const { parseProtection } = require("../../orbit-core/collab/team-rules");

test("only plugins outside the team's list are turned off; a listed plugin that is not verified keeps running or stays off", async () => {
  const plugins = pluginManager(["kept", "unlisted", "orbit-sync"]);
  plugins.manifests.fresh = { id: "fresh", version: "1.0.0", dir: ".obsidian/plugins/fresh" };
  plugins.manifests.held = { id: "held", version: "1.0.0", dir: ".obsidian/plugins/held" };
  const result = await applyCommunityPlugins({ plugins, vault: { adapter: { stat: async () => null } } }, ["kept", "fresh", "held"],
    { apiVersion: "1.15.1", self: "orbit-sync", verify: async () => new Set(["fresh"]) });
  assert.deepEqual(plugins.disabled, ["unlisted"]);
  assert.deepEqual(plugins.enabled, ["fresh"]);
  assert.deepEqual(result.skipped, [{ id: "held", reason: "unverified" }]);
  assert.deepEqual([...plugins.enabledPlugins], ["kept", "fresh", "held", "orbit-sync"], "Obsidian's list stays the team's file, so a save rewrites nothing");
});

for (const moment of ["checked", "turned on"]) {
  test(`a plugin that a maintainer turns off while the plugins of a pulled list are ${moment} is taken off that list, not off the one before`, async () => {
    const plugins = pluginManager(["kept", "unwanted", "orbit-sync"]), enable = plugins.enablePlugin, saved = [];
    plugins.manifests.fresh = { id: "fresh", version: "1.0.0", dir: ".obsidian/plugins/fresh" };
    const turnsOff = async at => {
      if (at !== moment) return;
      plugins.enabledPlugins.delete("unwanted");
      await plugins.disablePlugin("unwanted");
      saved.push([...plugins.enabledPlugins]);
    };
    plugins.enablePlugin = async id => { await turnsOff("turned on"); return enable(id); };
    await applyCommunityPlugins({ plugins, vault: { adapter: { stat: async () => null } } }, ["kept", "unwanted", "fresh", "orbit-sync"],
      { apiVersion: "1.15.1", self: "orbit-sync", verify: async () => { await turnsOff("checked"); return new Set(["kept", "fresh"]); } });
    assert.deepEqual(saved, [["kept", "fresh", "orbit-sync"]], "what Obsidian saves then holds the team's new plugin");
    assert.deepEqual([...plugins.enabledPlugins], ["kept", "fresh", "orbit-sync"]);
    assert.deepEqual(plugins.enabled, ["fresh"]);
  });
}

test("app.json and appearance.json apply as soon as Obsidian's reload finishes, without a fixed wait", async () => {
  const timers = [], restore = installWindow();
  const setTimer = window.setTimeout;
  window.setTimeout = (fn, ms) => { timers.push(ms); return setTimer(fn, ms); };
  try {
    let scheduled = 0, ran = 0;
    const reloadConfig = Object.assign(() => { scheduled += 1; }, { run: async () => { ran += 1; } });
    const applied = await applyAppConfig({ vault: { reloadConfig, getConfig: () => undefined } });
    assert.deepEqual([scheduled, ran], [1, 1]);
    assert.deepEqual(applied, ["config"]);
    assert.equal(timers.includes(APP_CONFIG_RELOAD_WAIT_MS), false);
    const legacy = await applyAppConfig({ vault: { reloadConfig: () => {}, getConfig: () => undefined } });
    assert.deepEqual(legacy, ["config"]);
    assert.ok(timers.includes(APP_CONFIG_RELOAD_WAIT_MS), "an Obsidian without the reload's run() still gets the old wait");
  } finally { window.setTimeout = setTimer; restore(); }
});

test("a plugin that reports unsaved work is busy, so an update never reloads it under a draft", () => {
  const app = { plugins: { plugins: { comments: { hasUnsavedWork: () => true }, broken: { hasUnsavedWork: () => { throw new Error("x"); } }, idle: { hasUnsavedWork: () => false } } }, workspace: {} };
  assert.equal(pluginBusy(app, "comments"), true);
  assert.equal(pluginBusy(app, "broken"), true, "a check that fails counts as busy");
  assert.equal(pluginBusy(app, "idle"), false);
});

function documentWith(elements, active = null) {
  return { querySelectorAll: () => elements, querySelector: () => null, activeElement: active, body: {} };
}
const field = ({ text, inside = [] }) => ({ tagName: "DIV", textContent: text, isContentEditable: true, matches: () => false, closest: selector => (inside.some(name => selector.includes(name)) ? {} : null) });

test("a plugin reload waits for a draft in an embedded live editor and for an open kit popover or toast", () => {
  const previous = globalThis.document;
  try {
    const { config } = configSyncFor("/nonexistent", {});
    const draft = field({ text: "a reply", inside: [".orbit-live-editor", ".markdown-source-view .cm-content"] });
    const note = field({ text: "note text", inside: [".markdown-source-view .cm-content"] });
    globalThis.document = documentWith([note]);
    assert.equal(config.hasDrafts(), false, "a note's own text is not a draft");
    globalThis.document = documentWith([note, draft]);
    assert.equal(config.hasDrafts(), true);
    globalThis.document = documentWith([], { ...draft, closest: selector => (selector === ".orbit-live-editor" ? {} : { getAttribute: () => "markdown" }) });
    config.plugin.lastInput = 0;
    config.plugin.api = { status: () => ({ state: "synced", running: false }) };
    assert.equal(config.idle(null), false, "focus in a composer inside a note is not a paused note editor");
    globalThis.document = documentWith([]);
    assert.equal(config.idle(null), true);
    for (const shown of [".orbit-ui-overlay", ".orbit-ui-toast"]) {
      globalThis.document = { ...documentWith([]), querySelector: selector => (selector.includes(shown) ? {} : null) };
      assert.equal(config.idle(null), false, `a reload waits while a kit ${shown} is open, so none is left behind`);
    }
    globalThis.document = documentWith([]);
    config.plugin.api = { status: () => ({ state: "syncing" }) };
    assert.equal(config.idle(null), false, "never in the middle of a sync cycle");
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});

test("a lasting draft notice blocks only its plugin, while a timed notice blocks every reload", async t => {
  const { createEnvironment, loadOrbitModule } = await import("../../orbit-core/test/helpers/kit-dom.mjs");
  const screen = createEnvironment(), { toast } = loadOrbitModule("ui/overlay.js");
  const { config, plugins } = reloadDevice(t, ["comments", "other"]);
  delete config.idle;
  config.plugin.inputDocuments = [screen.doc];
  const draft = toast(screen.doc.body, { text: "Not sent", timeoutMs: 0 });
  plugins.plugins.comments.hasUnsavedWork = () => draft.el.isConnected;
  for (const id of ["comments", "other"]) config.reloads.set(id, { settings: false });
  screen.flushFrames();
  toast(screen.doc.body, { text: "Undo" });
  assert.equal(config.idle(null), false);
  screen.tick(5000);
  assert.ok(draft.el.isConnected);
  await config.runReloads();
  assert.deepEqual(plugins.enabled, ["other"]);
  assert.ok(config.reloads.has("comments"));
  draft.close("dismiss");
  screen.tick(5000);
  await config.runReloads();
  assert.deepEqual(plugins.enabled, ["other", "comments"]);
});

test("a data.json that Orbit Sync itself just wrote is not applied again as the member's change", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const { config } = configSyncFor(s.maint, {});
    const file = ".obsidian/plugins/alpha/data.json";
    await config.writeJson(file, { shared: 1 });
    assert.equal(await config.ownWrite(file), true);
    s.write(s.maint, file, "{\"shared\":2}");
    assert.equal(await config.ownWrite(file), false, "a change after the write is the plugin's or the member's");
    assert.equal(await config.ownWrite(file), false);
  } finally { restore(); s.cleanup(); }
});

test("in a vault without sync.json, commits do not read the missing description again until HEAD moves", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const { git, calls } = countingGit(s.maint, s.env);
    const { config } = configSyncFor(s.maint, { git, login: "maint" });
    await config.filterCommit([".obsidian/app.json"]);
    assert.equal(config.syncError?.error, "missing");
    calls.length = 0;
    const second = await config.filterCommit([".obsidian/app.json"]);
    assert.deepEqual(second.stage, [".obsidian/app.json"]);
    assert.deepEqual(calls, []);
    s.commit(s.maint, "a note", { "notes/n.md": "n\n" });
    await config.filterCommit([".obsidian/app.json"]);
    assert.ok(calls.length > 0, "a new HEAD reads it again");
  } finally { restore(); s.cleanup(); }
});

test("the managed pre-commit hook waits for Identity's roster, so a session writes it once", async () => {
  const restore = installWindow();
  try {
    let members = [];
    const { config, app } = configSyncFor("/nonexistent", { members: [] });
    app.plugins.plugins["orbit-identity"].api.getMembers = () => members;
    let located = 0;
    config.plugin.engine = { git: { text: async () => "", run: async () => ({ code: 0, stdout: Buffer.alloc(0) }) }, locate: async () => { located += 1; throw new Error("stop here"); }, configFile: async () => "/x/config" };
    config.role = "member";
    const rules = rulesFor(parseProtection(JSON.stringify({ schema: 1, gitHook: true, paths: ["Guides/"] })), "bob");
    await config.syncHook(rules);
    assert.equal(located, 0, "no roster yet: the hook installed last session stays as it is");
    members = [{ id: "maint", label: "Maint" }];
    await config.syncHook(rules);
    assert.equal(located, 1);
  } finally { restore(); }
});

test("the startup views open through the startup scheduler at idle, once per window, never after Orbit Sync stopped", async () => {
  const restore = installWindow();
  try {
    const startupKey = Symbol.for("orbit-sync.startup-done");
    delete globalThis[startupKey];
    const { config, app } = configSyncFor("/nonexistent", {});
    const scheduled = [];
    app[Symbol.for("orbit.startup.v1")] = { schedule: (task, options) => { scheduled.push({ task, options }); return new Promise(() => {}); } };
    let layouts = 0;
    config.plugin.layoutSync = { startup: async () => { layouts += 1; } };
    config.sync = { startup: [] };
    config.startup();
    config.startup();
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].options.priority, "idle");
    await scheduled[0].task();
    await scheduled[0].task();
    assert.equal(layouts, 1);
    const later = configSyncFor("/nonexistent", {});
    later.app[Symbol.for("orbit.startup.v1")] = app[Symbol.for("orbit.startup.v1")];
    later.config.startup();
    assert.equal(scheduled.length, 1, "a second instance in the same window does not open them again");
    delete globalThis[startupKey];
    const stopped = configSyncFor("/nonexistent", {});
    stopped.app[Symbol.for("orbit.startup.v1")] = { schedule: (task, options) => { scheduled.push({ task, options }); return Promise.resolve(); } };
    stopped.config.plugin.layoutSync = { startup: async () => { layouts += 1; } };
    stopped.config.startup();
    stopped.config.stop();
    assert.equal(scheduled.at(-1).options.signal.aborted, true);
    await scheduled.at(-1).task();
    assert.equal(layouts, 1);
    delete globalThis[startupKey];
  } finally { restore(); }
});

test("an Orbit Sync that loads again in the same window compares the team layout again and opens no startup view", async () => {
  const restore = installWindow();
  try {
    const startupKey = Symbol.for("orbit-sync.startup-done");
    globalThis[startupKey] = true;
    const { config, app } = configSyncFor("/nonexistent", {});
    const scheduled = [];
    app[Symbol.for("orbit.startup.v1")] = { schedule: (task, options) => { scheduled.push({ task, options }); return new Promise(() => {}); } };
    let startups = 0, compared = 0;
    config.plugin.layoutSync = { startup: async () => { startups += 1; }, refreshTeam: async () => { compared += 1; throw new Error("the layout file cannot be read"); } };
    config.sync = { startup: [] };
    config.startup();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([scheduled.length, startups, compared], [0, 0, 1]);
    config.stop();
    config.startup();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(compared, 1, "a stopped Orbit Sync compares nothing");
    delete globalThis[startupKey];
  } finally { restore(); }
});

test("a team settings button is pressed while its action runs and answers again when it ends", async () => {
  const restore = installWindow();
  try {
    const doc = createStubDocument(createListenerRegistry());
    const buttonEl = doc.createElement("button");
    doc.body.appendChild(buttonEl);
    const { config } = configSyncFor("/nonexistent", {});
    let release, runs = 0, renders = 0;
    const running = config.settingsAction({ buttonEl }, () => { renders += 1; }, () => { runs += 1; return new Promise(done => { release = done; }); });
    assert.equal(buttonEl.getAttribute("aria-disabled"), "true");
    const again = config.settingsAction({ buttonEl }, () => { renders += 1; }, () => { runs += 1; });
    assert.equal(runs, 1, "a second click while it runs starts nothing");
    release();
    await Promise.all([running, again]);
    assert.equal(buttonEl.getAttribute("aria-disabled"), null);
    assert.ok(renders >= 1);
  } finally { restore(); }
});

test("a pulled change of the text cache's commit stays cached across pulls (the texts are keyed by commit)", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { "Tools/obsidian/sync.json": syncFile(["maint"]) });
    const { git, calls } = countingGit(s.maint, s.env);
    const { config } = configSyncFor(s.maint, { git, login: "maint", engine: deviceEngine(s.maint, git) });
    const head = s.git(s.maint, "rev-parse", "HEAD").trim();
    await config.textAt(head, "Tools/obsidian/sync.json");
    config.invalidateTrust(["Tools/obsidian/sync.json"]);
    calls.length = 0;
    await config.textAt(head, "Tools/obsidian/sync.json");
    assert.deepEqual(calls, []);
    config.stop();
  } finally { restore(); s.cleanup(); }
});

function startingObsidian(ids, { scriptMs = 20, failFirst = [] } = {}) {
  const failing = new Set(failFirst), loads = [];
  const manager = {
    manifests: Object.fromEntries(ids.map(id => [id, { id, version: "1.0.0", dir: `.obsidian/plugins/${id}` }])),
    plugins: {}, enabledPlugins: new Set(ids), loadingPluginId: null, loads,
    isEnabled: () => true,
    async loadManifests() {},
    async loadPlugin(id) {
      if (this.plugins[id]) return this.plugins[id];
      loads.push(id);
      await new Promise(resolve => setTimeout(resolve, scriptMs));
      if (failing.delete(id)) throw new Error(`${id} failed to load`);
      const plugin = { id, _loaded: false };
      this.plugins[id] = plugin;
      await new Promise(resolve => setTimeout(resolve, 1));
      plugin._loaded = true;
      return plugin;
    },
    async enablePlugin(id) {
      if (!this.manifests[id]) return false;
      try { this.loadingPluginId = id; await this.loadPlugin(id); this.loadingPluginId = null; }
      catch { this.loadingPluginId = null; return false; }
      return true;
    },
    async disablePlugin(id) { delete this.plugins[id]; },
    async setEnable() { for (const id of Array.from(this.enabledPlugins)) await this.enablePlugin(id); },
  };
  return manager;
}
const appOf = plugins => ({ plugins, vault: { adapter: { stat: async () => null } } });
const countsOf = list => list.reduce((counts, id) => ({ ...counts, [id]: (counts[id] || 0) + 1 }), {});
async function whenRegistered(plugins, id) { while (!plugins.plugins[id]) await new Promise(resolve => setTimeout(resolve, 2)); }

test("on the trust start, the team list is applied once Obsidian has loaded every plugin, so no plugin loads twice", async () => {
  const restore = installWindow();
  try {
    const ids = ["orbit-identity", "orbit-sync", "orbit-tweet-card", "orbit-diagrams", "orbit-projects"];
    const plugins = startingObsidian(ids);
    const start = plugins.setEnable(true);
    await whenRegistered(plugins, "orbit-sync");
    const result = await applyCommunityPlugins(appOf(plugins), ids, { apiVersion: "1.15.1", self: "orbit-sync", settleMs: 5000 });
    await start;
    assert.deepEqual(countsOf(plugins.loads), Object.fromEntries(ids.map(id => [id, 1])), "every plugin is loaded once, by Obsidian");
    assert.deepEqual(result.enabled, []);
    assert.deepEqual(result.failed, []);
  } finally { restore(); }
});

test("a plugin whose load truly failed on the trust start gets its one retry once Obsidian is done, and a load that never settles is not started twice", async t => {
  const restore = installWindow();
  try {
    const ids = ["orbit-identity", "orbit-sync", "orbit-tweet-card", "orbit-projects"];
    const plugins = startingObsidian(ids, { failFirst: ["orbit-tweet-card"] });
    const start = plugins.setEnable(true);
    await whenRegistered(plugins, "orbit-sync");
    const result = await applyCommunityPlugins(appOf(plugins), ids, { apiVersion: "1.15.1", self: "orbit-sync", settleMs: 5000 });
    await start;
    assert.deepEqual(result.enabled, ["orbit-tweet-card"], "the failed plugin is tried once more");
    assert.deepEqual(countsOf(plugins.loads), { "orbit-identity": 1, "orbit-sync": 1, "orbit-tweet-card": 2, "orbit-projects": 1 });
    assert.ok(plugins.plugins["orbit-tweet-card"], "and runs");
    const stuck = startingObsidian(["orbit-sync", "slow"]);
    stuck.plugins["orbit-sync"] = { id: "orbit-sync", _loaded: true };
    stuck.loadingPluginId = "slow";
    const clock = createClock();
    clock.install(t);
    const late = await clock.until(applyCommunityPlugins(appOf(stuck), ["orbit-sync", "slow"], { apiVersion: "1.15.1", self: "orbit-sync", settleMs: 300 }), { maxMs: 300 });
    assert.equal(clock.monotonic(), 300, "the wait is bounded, not skipped");
    assert.deepEqual(stuck.loads, [], "a plugin Obsidian is still loading is not loaded a second time");
    assert.deepEqual(late.enabled, []);
  } finally { restore(); }
});

test("an ordinary start, where Obsidian has loaded every plugin, applies the team list at once", async t => {
  const restore = installWindow();
  try {
    const ids = ["orbit-identity", "orbit-sync", "orbit-tweet-card"];
    const plugins = startingObsidian(ids);
    await plugins.setEnable(true);
    const clock = createClock();
    clock.install(t);
    const result = await clock.until(applyCommunityPlugins(appOf(plugins), ids, { apiVersion: "1.15.1", self: "orbit-sync" }), { maxMs: 0 });
    assert.deepEqual(result.enabled, []);
    assert.deepEqual(countsOf(plugins.loads), Object.fromEntries(ids.map(id => [id, 1])));
  } finally { restore(); }
});

function reloadDevice(t, ids = ["alpha"]) {
  const restore = installWindow(), plugins = pluginManager(ids);
  const { config } = configSyncFor("/nonexistent", { plugins });
  config.idle = () => true;
  config.sync = { plugins: {} };
  config.sharedList = ids;
  config.verifyPluginBuild = async () => ({ ok: true });
  t.after(() => { config.stop(); restore(); });
  return { config, plugins };
}

test("after unloading a plugin, two failed loads still leave a real third attempt with its views", async t => {
  const { config, plugins } = reloadDevice(t);
  let attempts = 0, restored = "";
  const app = config.app, leaf = { getRoot: () => app.workspace.rootSplit, getViewState: () => ({ type: "alpha-view" }) };
  app.workspace.rootSplit = { children: [leaf] };
  app.workspace.getLeaf = () => ({ setViewState: async state => { restored = state.type; } });
  const start = plugins.enablePlugin;
  plugins.enablePlugin = async id => {
    app.workspace.rootSplit.children = [];
    if (++attempts < 3) return false;
    app.viewRegistry = { viewByType: { "alpha-view": true } };
    return start(id);
  };
  plugins.disablePlugin = async id => { plugins.disabled.push(id); delete plugins.plugins[id]; app.workspace.rootSplit.children = []; };
  config.reloads.set("alpha", { settings: false });
  for (let n = 0; n < 3; n++) await config.runReloads();
  assert.deepEqual([attempts, plugins.disabled, Boolean(plugins.plugins.alpha), restored], [3, ["alpha"], true, "alpha-view"]);
  assert.equal(config.problems.has("reload-alpha"), false);
});

test("a failed reload never brings back a plugin the team has since removed", async t => {
  const { config, plugins } = reloadDevice(t);
  let attempts = 0;
  plugins.enablePlugin = async () => { attempts++; return false; };
  config.reloads.set("alpha", { settings: false });
  await config.runReloads();
  config.sharedList = [];
  plugins.enabledPlugins.delete("alpha");
  await config.runReloads();
  assert.deepEqual([attempts, config.reloads.size], [1, 0]);
});

test("Apply team settings now retries a failed enable even when the build did not change", async t => {
  const { config, plugins } = reloadDevice(t);
  const { Setting } = require("obsidian");
  let apply;
  const chain = function () { return this; };
  const methods = { setName: chain, setDesc: chain, setHeading: chain, addButton(build) {
    build({ setButtonText: chain, setDisabled: chain, onClick: fn => { apply = fn; } });
    return this;
  } };
  Object.assign(Setting.prototype, methods);
  t.after(() => { for (const key of Object.keys(methods)) delete Setting.prototype[key]; });
  config.renderSigners = () => {};
  config.settingsAction = (_button, _render, action) => action();
  config._verifyConfig = async () => ({ ok: true, val: ["alpha"] });
  config.applyAll = () => config.applyCommunity();
  delete plugins.plugins.alpha;
  const start = plugins.enablePlugin;
  let attempts = 0;
  plugins.enablePlugin = async id => (++attempts === 1 ? false : start(id));
  await config.applyCommunity();
  await config.applyCommunity();
  assert.equal(attempts, 1);
  config.renderSettings({ createDiv: () => ({ empty() {}, createEl() {} }) });
  await apply();
  assert.deepEqual([attempts, Boolean(plugins.plugins.alpha), config.problems.has("plugins-failed")], [2, true, false]);
});

test("a late live settings reply clears only its timeout, and the next successful update clears a rejected timeout", async t => {
  const clock = createClock();
  clock.install(t);
  const { config, plugins } = reloadDevice(t);
  const path = ".obsidian/plugins/alpha/data.json", disk = createMemoryDisk({ [path]: '{"size":1}' });
  t.after(() => disk.end());
  config.app.vault.adapter = createAdapter(disk);
  config.role = "member";
  config.sync = policy.parseSync(syncFile(["maint"], { alpha: { policy: "shared" } }));
  let size = 1;
  config.trustedJson = async () => ({ size });
  const apply = () => { size++; return config.serial(() => config.applySettings("alpha")); };
  const late = async () => {
    const started = Promise.withResolvers(), reply = Promise.withResolvers();
    plugins.plugins.alpha.onExternalSettingsChange = () => { started.resolve(); return reply.promise; };
    const updating = apply();
    await started.promise;
    await clock.advance(31000);
    await updating;
    assert.ok(config.problems.has("reload-alpha"));
    return reply;
  };
  (await late()).resolve();
  await clock.advance(1);
  assert.equal(config.problems.has("reload-alpha"), false);
  (await late()).reject(new Error("failed"));
  await clock.advance(1);
  assert.ok(config.problems.has("reload-alpha"));
  plugins.plugins.alpha.onExternalSettingsChange = async () => {};
  await apply();
  assert.equal(config.problems.has("reload-alpha"), false);
  const last = await late();
  config.problems.set("reload-alpha", "new failure");
  last.resolve();
  await clock.advance(1);
  assert.equal(config.problems.get("reload-alpha"), "new failure");
  assert.equal(JSON.parse(disk.text(path)).size, size);
});

test("a plugin that finishes loading after the deadline no longer asks for a restart", async t => {
  const clock = createClock();
  clock.install(t);
  const { config, plugins } = reloadDevice(t);
  const reply = Promise.withResolvers(), start = plugins.enablePlugin;
  delete plugins.plugins.alpha;
  config._verifyConfig = async () => ({ ok: true, val: ["alpha"] });
  plugins.enablePlugin = async id => { await reply.promise; return start(id); };
  const enabling = config.applyCommunity();
  await clock.advance(31000);
  await enabling;
  assert.ok(config.problems.has("reload-alpha"));
  reply.resolve();
  await clock.advance(1);
  assert.deepEqual(plugins.enabled, ["alpha"]);
  assert.equal(config.problems.has("reload-alpha"), false);
});

test("a late unload is not a successful reload if the wanted plugin is still off", async t => {
  const clock = createClock();
  clock.install(t);
  const { config, plugins } = reloadDevice(t);
  const reply = Promise.withResolvers(), disable = plugins.disablePlugin;
  plugins.disablePlugin = async id => { await reply.promise; return disable(id); };
  config.reloads.set("alpha", { settings: false });
  const reloading = config.runReloads();
  await clock.advance(31000);
  await reloading;
  reply.resolve();
  await clock.advance(1);
  assert.equal(Boolean(plugins.plugins.alpha), false);
  assert.ok(config.problems.has("reload-alpha"));
});

test("a plugin that never finishes loading cannot block another reload or start twice", async t => {
  const clock = createClock();
  clock.install(t);
  const { config, plugins } = reloadDevice(t, ["alpha", "beta"]);
  let calls = 0, passed = false;
  const start = plugins.enablePlugin;
  plugins.enablePlugin = async id => {
    if (id !== "alpha") return start(id);
    calls++;
    return new Promise(() => {});
  };
  config.reloads.set("alpha", { settings: false });
  config.reloads.set("beta", { settings: false });
  const work = config.runReloads().then(() => { passed = true; });
  await clock.advance(31000);
  assert.equal(passed, true);
  await work;
  assert.ok(config.problems.get("reload-alpha")?.includes("alpha"));
  await config.runReloads();
  assert.deepEqual([calls, plugins.enabled], [1, ["beta"]]);
});

test("a reload waits for drafts, focus and overlays in any pop-out, including background windows", t => {
  const before = globalThis.document;
  t.after(() => { if (before === undefined) delete globalThis.document; else globalThis.document = before; });
  globalThis.document = documentWith([]);
  const { config, app } = configSyncFor("/nonexistent", {});
  const doc = documentWith([field({ text: "in progress" })]);
  app.workspace.floatingSplit = { children: [{ doc }, { doc: documentWith([]) }] };
  assert.equal(config.hasDrafts(), true);
  doc.querySelectorAll = () => [];
  doc.activeElement = { matches: () => true };
  assert.equal(config.idle(null), false);
  doc.activeElement = null;
  doc.querySelector = () => ({});
  assert.equal(config.idle(null), false);
  app.workspace.floatingSplit.children.shift();
  assert.equal(config.idle(null), true);
});

for (const [when, step] of [["between its unload and its load", "loadManifests"], ["while it still unloads", "disablePlugin"]]) {
  test(`a plugin whose reload has begun is on again when Orbit Sync itself is unloaded ${when}`, async t => {
    const { config, plugins } = reloadDevice(t), { plugin } = config, reached = Promise.withResolvers(), go = Promise.withResolvers(), run = plugins[step];
    plugin.unloading = new AbortController();
    plugins[step] = async (...args) => { reached.resolve(); await go.promise; return run(...args); };
    config.reloads.set("alpha", { settings: false });
    const work = config.runReloads();
    await reached.promise;
    plugin.unloading.abort();
    config.stop();
    go.resolve();
    await work;
    assert.ok(plugins.plugins.alpha);
    plugin.unloading.abort();
    config.running = true;
    config.reloads.set("alpha", { settings: false });
    await config.runReloads();
    assert.equal(plugins.disabled.length, 1, "none begins once it goes away");
  });
}

test("Orbit Sync restarts for its own update only after the plugin it is reloading is back", async t => {
  const clock = createClock();
  clock.install(t);
  const { config, plugins } = reloadDevice(t, ["alpha", "orbit-sync"]), reached = Promise.withResolvers(), go = Promise.withResolvers(), manifests = plugins.loadManifests, seen = [];
  config.reloadSelf = () => { config.reloads.delete("orbit-sync"); seen.push(Boolean(plugins.plugins.alpha)); };
  plugins.loadManifests = async () => { reached.resolve(); await go.promise; return manifests(); };
  config.reloads.set("alpha", { settings: false });
  config.reloads.set("orbit-sync", { settings: false });
  const work = config.runReloads();
  await reached.promise;
  config.scheduleReloads();
  await clock.advance(4000);
  assert.deepEqual(seen, []);
  go.resolve();
  await work;
  await clock.advance(4000);
  assert.deepEqual(seen, [true]);
});
