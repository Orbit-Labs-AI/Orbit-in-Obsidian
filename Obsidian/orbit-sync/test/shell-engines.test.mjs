import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SyncPlugin, makeApp } from "./shell-host.mjs";

const require = createRequire(import.meta.url);
const { SyncEngine } = require("../src/engine");
const { fakeClock } = require("./engine-helpers.cjs");

const manifest = { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync", version: "test" }, DEVICE = `${manifest.dir}/device.json`;
const turns = async (count = 12) => { for (let turn = 0; turn < count; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
const until = async ok => { for (let turn = 0; turn < 2000 && !ok(); turn += 1) await new Promise(resolve => setImmediate(resolve)); assert.ok(ok(), `never came true: ${ok}`); };
const HOURS = 3 * 3600000;

async function device(t, { local = {}, gitPlugin = null, booted = true } = {}) {
  const app = makeApp({ files: new Map([[DEVICE, JSON.stringify({ enabled: true, ...local })]]), plugins: gitPlugin ? { "obsidian-git": gitPlugin } : {} }), clock = fakeClock(), engines = [], gates = [];
  app.vault.adapter.getBasePath = () => "/vault";
  const plugin = new SyncPlugin(app, manifest);
  Object.assign(plugin, {
    findGit: async () => ({ binary: "git", version: "2.45.0" }),
    ensureConfig: () => null,
    createEngine(root, binary) {
      const engine = new SyncEngine({ git: {}, fs: {}, root, clock, settings: { fetchMs: Number(plugin.local.fetchSeconds) * 1000, branch: plugin.local.branch, binary } });
      Object.assign(engine, { cycles: [], checkGit: async () => ({ version: "2.45.0", supported: true }), isActive: () => true, planMaintenance() {} });
      engine.cycle = async reason => {
        engine.cycles.push(reason);
        await gates.shift()?.opened;
        engine.set({ state: "synced", at: clock.now(), branch: "collab", upstream: "origin/collab" });
        return engine.settings.fetchMs;
      };
      engine.hooks.onStatus = status => { plugin.render(); plugin.claim(status); };
      engine.resume = async ({ sync }) => (sync ? engine.sync("resume") : engine.status());
      engines.push(engine);
      return engine;
    },
  });
  if (!booted) plugin.boot = async () => {};
  await plugin.onload();
  await until(() => (booted ? local.enabled === false || engines[0]?.state.state === "synced" : plugin.engineRuns));
  await turns();
  if (!booted) delete plugin.boot;
  t.after(() => { plugin.unloadAll(); for (const engine of engines) engine.stop(); });
  const hold = () => { let open; const gate = { opened: new Promise(resolve => { open = resolve; }), open: () => open() }; gates.push(gate); return gate; };
  return {
    app, clock, plugin, engines, live: () => engines.filter(engine => !engine.stopped).map(engine => engines.indexOf(engine) + 1),
    async running() { const gate = hold(); void engines.at(-1).sync("manual"); await turns(); assert.ok(engines.at(-1).running); return gate; },
    async cyclesIn(ms) { const before = engines.map(engine => engine.cycles.length); await clock.advance(ms); return engines.map((engine, index) => engine.cycles.length - before[index]); },
    stored: () => JSON.parse(app.files.get(DEVICE)),
  };
}

test("two settings that change while a sync runs restart one engine once, with both values, and the replaced one never syncs again", async t => {
  const box = await device(t), gate = await box.running();
  const changes = [box.plugin.updateLocal({ fetchSeconds: 30 }), box.plugin.updateLocal({ branch: "main", upstream: "" })];
  await turns();
  assert.equal(box.engines.length, 1, "the running sync ends first");
  gate.open();
  await Promise.all(changes);
  await turns();
  assert.deepEqual([box.engines.length, box.live()], [2, [2]]);
  assert.deepEqual([box.engines[1].settings.fetchMs, box.engines[1].settings.branch], [30_000, "main"]);
  const [replaced, current] = await box.cyclesIn(HOURS);
  assert.equal(replaced, 0);
  assert.ok(current > 0);
});

function holding(box, engine) {
  const taken = [];
  const takes = (each, number) => Object.assign(each, { locate: async () => "/vault/.git", hold: async reason => { taken.push([number, reason]); return { release: async () => {}, leave() {} }; } });
  const create = box.plugin.createEngine;
  box.plugin.createEngine = (...args) => { const made = create(...args); return takes(made, box.engines.length); };
  if (engine) takes(engine, 1);
  return taken;
}

test("a hold that is asked for while a settings change waits for the running sync is taken by the new engine", async t => {
  const box = await device(t), gate = await box.running(), taken = holding(box);
  const change = box.plugin.updateLocal({ fetchSeconds: 30 });
  await turns();
  const held = box.plugin.hold("archiving");
  await turns();
  assert.deepEqual(taken, []);
  gate.open();
  await Promise.all([change, held]);
  assert.deepEqual(taken, [[2, "archiving"]]);
});

test("when the replaced engine does not end its step within half a minute, that engine takes the hold, so the step is asked to stop", async t => {
  const box = await device(t), gate = await box.running(), taken = holding(box, box.engines[0]), later = window.setTimeout;
  const change = box.plugin.updateLocal({ fetchSeconds: 30 });
  await turns();
  window.setTimeout = (run, ms, ...args) => later(run, ms === 30_000 ? 0 : ms, ...args);
  try { await box.plugin.hold("archiving"); } finally { window.setTimeout = later; }
  assert.deepEqual(taken, [[1, "archiving"]]);
  gate.open();
  await change;
});

test("settings that change one after the other are each in force at the end", async t => {
  const box = await device(t);
  await box.plugin.updateLocal({ fetchSeconds: 30 });
  await box.plugin.updateLocal({ fetchSeconds: 60 });
  await turns();
  assert.deepEqual([box.live(), box.engines.at(-1).settings.fetchMs], [[box.engines.length], 60_000]);
});

for (const [name, ask] of [["Sync now", plugin => plugin.syncNow()], ["Resume", plugin => plugin.resume()]]) {
  test(`${name} while a settings change waits for the running sync wakes the new engine, not the replaced one`, async t => {
    const box = await device(t), gate = await box.running();
    const change = box.plugin.updateLocal({ fetchSeconds: 30 });
    await turns();
    const asked = ask(box.plugin);
    await turns();
    gate.open();
    await Promise.all([change, asked]);
    await turns();
    assert.deepEqual([box.engines.length, box.live()], [2, [2]]);
    assert.ok(box.engines[1].cycles.includes(name === "Resume" ? "resume" : "manual"), box.engines[1].cycles.join());
    assert.equal((await box.cyclesIn(HOURS))[0], 0);
  });
}

test("after sync is switched off no engine syncs, also when a settings change and Sync now came at the same moment", async t => {
  const box = await device(t), gate = await box.running();
  const work = [box.plugin.updateLocal({ fetchSeconds: 30 }), box.plugin.syncNow(), box.plugin.updateLocal({ enabled: false })].map(each => each.catch(error => error));
  await turns();
  gate.open();
  const [, asked] = await Promise.all(work);
  await turns();
  assert.deepEqual([box.live(), box.plugin.statusInfo().state, box.stored().enabled], [[], "off", false]);
  assert.match(asked.message, /Git sync is off on this device/);
  assert.deepEqual((await box.cyclesIn(HOURS)).filter(Boolean), []);
  await box.plugin.updateLocal({ enabled: true });
  await turns();
  assert.deepEqual(box.live(), [box.engines.length], "switched on again, it syncs again");
});

test("an unload ends every engine, also while a settings change waits for the running sync", async t => {
  const box = await device(t), gate = await box.running();
  const change = box.plugin.updateLocal({ fetchSeconds: 30 }), asked = box.plugin.syncNow().catch(error => error);
  await turns();
  box.plugin.unloadAll();
  gate.open();
  await Promise.all([change, asked]);
  await turns();
  assert.deepEqual([box.engines.length, box.live()], [1, []]);
  assert.deepEqual(await box.cyclesIn(HOURS), [0]);
});

test("a setting that changes before the first start leaves one engine once the start comes", async t => {
  const box = await device(t, { booted: false });
  await box.plugin.updateLocal({ fetchSeconds: 30 });
  await box.plugin.restartEngine();
  await turns();
  assert.deepEqual([box.engines.length, box.live(), box.engines[0].settings.fetchMs], [1, [1], 30_000]);
});

test("switching sync off while Obsidian Git is being taken over gives Obsidian Git its own timers back", async t => {
  let release;
  const written = new Promise(resolve => { release = resolve; }), history = [];
  const gitPlugin = {
    settings: { autoSaveInterval: 10, autoPullInterval: 10, autoPushInterval: 10, autoPullOnBoot: true, autoBackupAfterFileChange: true },
    automaticsManager: { reload() {} },
    async saveSettings() { history.push(gitPlugin.settings.autoSaveInterval); if (history.length === 1) await written; },
  };
  const box = await device(t, { gitPlugin });
  await turns();
  assert.deepEqual([history, box.plugin.claiming], [[0], true], "the takeover is being written");
  const off = box.plugin.updateLocal({ enabled: false });
  await turns();
  release();
  await off;
  await turns();
  assert.deepEqual([gitPlugin.settings.autoSaveInterval, history.at(-1), box.stored().obsidianGit, box.plugin.claimed, box.live()], [10, 10, null, false, []]);
});

test("a retired engine starts no sync, whoever wakes it", async t => {
  const clock = fakeClock(), engine = new SyncEngine({ git: {}, fs: {}, root: "/vault", clock });
  let cycles = 0;
  engine.cycle = async () => { cycles += 1; engine.set({ state: "synced" }); return 1000; };
  t.after(() => engine.stop());
  await engine.start();
  assert.equal(cycles, 1);
  await engine.retire();
  engine.stopped = false;
  for (const wake of [() => engine.start(), () => engine.sync("manual"), () => engine.touch("a.md"), () => engine.wake(), () => engine.reconnect(), () => engine.schedule(0)]) await wake();
  await clock.advance(HOURS);
  assert.deepEqual([cycles, engine.stopped], [1, true]);
});
