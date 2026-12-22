import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SyncPlugin, doc, makeApp, makeEngine, loadPlugin, withEngine } from "./shell-host.mjs";

const require = createRequire(import.meta.url);
const { execFile } = require("node:child_process");
const { createGit } = require("../src/git");
const { scratchRepos } = require("./engine-helpers.cjs");

const turns = async (count = 6) => { for (let index = 0; index < count; index++) await new Promise(resolve => setTimeout(resolve, 1)); };
const panelOf = () => [...doc.querySelectorAll(".modal.orbit-sync-panel")].pop() || null;
const holdingEngine = (overrides = {}) => {
  const calls = [];
  return Object.assign(makeEngine({
    locate: async () => "/vault/.git",
    hold: async (reason, options) => { calls.push([reason, options]); return { release: async () => { calls.push(["release"]); }, leave() {} }; },
    releaseHold: async id => { calls.push(["releaseHold", id]); },
    ...overrides,
  }), { calls });
};

test("a plugin that holds sync while Orbit Sync still starts gets the hold as soon as its engine exists", async () => {
  const app = makeApp(), engine = holdingEngine();
  app.vault.adapter.getBasePath = () => "/vault";
  const plugin = await loadPlugin({ app });
  let findGit;
  const git = new Promise(resolve => { findGit = () => resolve({ binary: "git", version: "2.45.0" }); });
  Object.assign(plugin, { findGit: () => git, createEngine: () => engine, ensureConfig: () => null, claim() {} });
  Object.assign(engine, { start: async () => {}, checkGit: async () => ({ version: "2.45.0", supported: true }) });
  delete plugin.boot;
  const held = plugin.api.hold("archiving", { operationId: "op-1" }), booted = plugin.boot();
  await turns();
  assert.deepEqual(engine.calls, []);
  findGit();
  await booted;
  const hold = await held;
  await hold.release();
  await plugin.api.releaseHold("op-1");
  assert.deepEqual(engine.calls, [["archiving", { operationId: "op-1" }], ["release"], ["releaseHold", "op-1"]]);
  plugin.unloadAll();
});

test("where nothing can sync, on a phone, without Git or outside a repository, the work simply runs", async () => {
  const failing = code => holdingEngine({ locate: async () => { throw Object.assign(new Error("no"), { code }); } });
  for (const engine of [null, failing("ENOENT"), failing(128)]) {
    const plugin = await loadPlugin();
    plugin.engine = engine;
    const hold = await plugin.api.hold("archiving");
    await hold.release();
    hold.leave();
    await plugin.api.releaseHold("op-1");
    assert.deepEqual(engine?.calls ?? [], []);
    plugin.unloadAll();
  }
});

test("a device whose settings cannot be read is one on which sync is off: the work runs at once, and a sync that is turned on meanwhile waits for it", async t => {
  const s = scratchRepos("orbit-sync-shell-hold-"), app = makeApp({ files: new Map([[".obsidian/plugins/orbit-sync/device.json", "{"]]) }), made = [];
  const plugin = new SyncPlugin(app, { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync", version: "test" }), create = plugin.createEngine;
  t.after(() => { plugin.unloadAll(); s.cleanup(); });
  app.vault.adapter.getBasePath = () => s.bob;
  Object.assign(plugin, { findGit: async () => ({ binary: "git", version: "2.45.0" }), ensureConfig: () => null, claim() {} });
  plugin.createEngine = (...args) => {
    const engine = create.apply(plugin, args);
    engine.git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    engine.start = async () => {};
    made.push(engine);
    return engine;
  };
  await plugin.onload();
  const hold = await plugin.api.hold("archiving");
  assert.deepEqual([plugin.api.status().state, made.length], ["off", 1]);
  assert.match(plugin.api.status().detail, /device\.json/);
  await plugin.updateLocal({ enabled: true });
  assert.equal(made.length, 2);
  await made[1].cycle("startup");
  assert.equal(made[1].status().state, "paused");
  await hold.release();
  await made[1].cycle("startup");
  assert.equal(made[1].status().state, "synced");
});

test("a hold that is not granted says why, and that nothing was changed", async () => {
  const plugin = await loadPlugin();
  withEngine(plugin, holdingEngine({ hold: async () => { throw new Error("Orbit Sync has not finished its current step."); } }));
  await assert.rejects(plugin.api.hold("archiving"), error => error.code === "NOT_READY" && /^Nothing was changed.*has not finished its current step\. Try again in a moment\.$/.test(error.message));
  withEngine(plugin, holdingEngine({ locate: async () => { throw Object.assign(new Error("Git timed out"), { code: "TIMEOUT" }); } }));
  await assert.rejects(plugin.api.hold("archiving"), { code: "NOT_READY" });
  await assert.rejects(plugin.api.hold(""), { code: "INVALID_ARGUMENT" });
  plugin.unloadAll();
});

test("a device on which sync is off still records the hold, so that turning sync on waits for it", async t => {
  const s = scratchRepos("orbit-sync-shell-hold-"), plugin = await loadPlugin();
  t.after(() => { plugin.unloadAll(); s.cleanup(); });
  plugin.claim = () => {};
  const engine = (plugin.engine = plugin.createEngine(s.bob, "git"));
  engine.git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
  plugin.local.enabled = false;
  const hold = await plugin.api.hold("archiving");
  assert.equal(plugin.api.status().state, "off");
  await engine.cycle("startup");
  assert.equal(engine.status().state, "paused");
  await hold.release();
  await engine.cycle("startup");
  assert.equal(engine.status().state, "synced");
});

test("the status names the work that sync waits for; work that stopped half way is explained in the panel, with Resume", async () => {
  const plugin = await loadPlugin(), engine = withEngine(plugin, holdingEngine());
  const at = Date.UTC(2026, 11, 22, 8, 0), work = "archiving, deleting or restoring documents";
  engine.set({ state: "paused", paused: null, holds: [{ reason: work, operationId: "op-1", at, dead: false }] });
  assert.match(plugin.statusEl.getAttribute("aria-label"), /waits while Orbit is busy: archiving, deleting or restoring documents/);
  plugin.openPanel();
  const panel = panelOf(), hook = name => panel.querySelector(`[data-action="${name}"]`);
  assert.equal(panel.querySelector("[data-part=hold-stopped]"), null);
  assert.equal(hook("resume"), null);
  engine.set({ holds: [{ reason: work, operationId: "op-1", at, dead: true }] });
  assert.match(panel.querySelector(".orbit-sync-panel-title").textContent, /did not finish archiving, deleting or restoring documents/);
  assert.match(panel.querySelector("[data-part=hold-stopped]").textContent, /so that the team does not receive half of it/);
  let resumed = 0;
  plugin.resume = async () => { resumed += 1; };
  hook("resume").click();
  await turns();
  assert.equal(resumed, 1);
  plugin.unloadAll();
  panel.remove();
});
