import test from "node:test";
import assert from "node:assert/strict";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { configSyncFor, installWindow, pluginManager, policy, syncFile } from "./config-fixtures.mjs";

const FOLDER = ".obsidian/plugins/alpha", DATA = FOLDER + "/data.json", MANIFEST = FOLDER + "/manifest.json", SHARED = "Tools/obsidian/plugins/alpha.json";
const TEAM = { color: "blue", size: 9 }, DEFAULTS = { color: "default", size: 1 }, SECOND = 1000;

function device(t, { shared = TEAM, local = TEAM, installed = true, role = "maintainer" } = {}) {
  const clock = createClock();
  clock.install(t);
  const text = value => JSON.stringify(value, null, 2), manifest = { id: "alpha", version: "1.0.0", dir: FOLDER };
  const disk = createMemoryDisk({ ...(shared ? { [SHARED]: text(shared) } : {}), ...(local ? { [DATA]: text(local) } : {}), ...(installed ? { [MANIFEST]: text(manifest) } : {}) });
  const value = p => (disk.text(p) ? JSON.parse(disk.text(p)) : null), restore = installWindow(), seen = new Map(), started = [];
  t.after(() => { for (const config of started) config.stop(); restore(); disk.end(); });
  const at = { clock, disk, value, plugins: null, config: null };
  const start = async () => {
    at.plugins = pluginManager([], { manifests: disk.text(MANIFEST) === null ? {} : { alpha: manifest } });
    const { config, app } = configSyncFor(disk.base, { plugins: at.plugins });
    app.vault.adapter = createAdapter(disk);
    Object.assign(config, { sync: policy.parseSync(syncFile(["maint"], { alpha: { policy: "shared" } })), role, trustedText: async p => disk.text(p), idle: () => true });
    config.state = await config.loadState();
    started.push(config);
    at.config = config;
    if (at.plugins.manifests.alpha) run();
    await config.serial(async () => { await config.applySettings("alpha"); await config.saveState(); });
  };
  const run = () => {
    const plugin = at.plugins.plugins.alpha = { manifest, settings: value(DATA) ?? { ...DEFAULTS }, onExternalSettingsChange: async () => { plugin.settings = value(DATA); } };
    at.plugins.enabledPlugins.add("alpha");
    if (value(DATA) === null) disk.outside.write(DATA, text(plugin.settings));
  };
  const wait = async ms => {
    for (let left = ms; left >= 0; left -= 100) {
      for (const p of [DATA, MANIFEST]) if (seen.has(p) && seen.get(p) !== disk.text(p)) at.config.onRaw(p);
      for (const p of [DATA, MANIFEST]) seen.set(p, disk.text(p));
      if (left) await clock.advance(Math.min(left, 100));
    }
  };
  return Object.assign(at, {
    start, wait, enable: run,
    async restart() { at.config.stop(); await start(); await wait(0); },
    uninstall() { delete at.plugins.plugins.alpha; at.plugins.enabledPlugins.delete("alpha"); disk.outside.remove(FOLDER); delete at.plugins.manifests.alpha; },
    install({ setsAside }) {
      if (setsAside && disk.text(DATA) !== null) { disk.outside.write(DATA + ".bak", disk.text(DATA)); disk.outside.remove(DATA); }
      disk.outside.write(MANIFEST, text(manifest));
      at.plugins.manifests.alpha = manifest;
    },
    change(values) { const plugin = at.plugins.plugins.alpha; Object.assign(plugin.settings, values); disk.outside.write(DATA, text(plugin.settings)); },
  });
}

for (const [name, { setsAside, pauseMs, restart = false }] of Object.entries({
  "is turned on at once": { setsAside: true, pauseMs: 0 },
  "is turned on after 1.5 seconds": { setsAside: true, pauseMs: 1.5 * SECOND },
  "is turned on after 5 seconds": { setsAside: true, pauseMs: 5 * SECOND },
  "is turned on at once and Obsidian kept its old settings file": { setsAside: false, pauseMs: 0 },
  "was away since before a restart and is turned on at once": { setsAside: true, pauseMs: 0, restart: true },
})) test(`a plugin that a maintainer installs again keeps the team's settings when it ${name}, and the maintainer's next change goes out`, async t => {
  const at = device(t);
  await at.start();
  await at.wait(5 * SECOND);
  at.uninstall();
  await at.wait(30 * SECOND);
  assert.deepEqual(at.value(DATA), TEAM, "the team's values wait for the plugin");
  if (restart) await at.restart();
  at.install({ setsAside });
  await at.wait(pauseMs);
  at.enable();
  await at.wait(10 * SECOND);
  assert.deepEqual([at.value(SHARED), at.value(DATA), at.plugins.plugins.alpha.settings], [TEAM, TEAM, TEAM]);
  at.change({ size: 12 });
  await at.wait(10 * SECOND);
  assert.deepEqual([at.value(SHARED), at.value(DATA)], [{ ...TEAM, size: 12 }, { ...TEAM, size: 12 }]);
});

test("a setting that the team removed while a plugin was not installed here does not come back from a maintainer's device when the plugin arrives", async t => {
  const at = device(t, { installed: false });
  await at.start();
  await at.wait(5 * SECOND);
  at.disk.outside.write(SHARED, JSON.stringify({ color: "green" }));
  await at.config.serial(() => at.config.applySettings("alpha"));
  assert.deepEqual(at.value(DATA), { color: "green" });
  at.install({ setsAside: false });
  await at.wait(5 * SECOND);
  at.enable();
  at.change({ mode: "dark" });
  await at.wait(10 * SECOND);
  assert.deepEqual(at.value(SHARED), { color: "green", mode: "dark" });
});

for (const shared of [TEAM, null]) test(`a settings file that a plugin left behind on a maintainer's device changes nothing for the team while the plugin is not installed${shared ? "" : ", also when the team shares none yet"}`, async t => {
  const left = { color: "old", extra: 1 }, at = device(t, { shared, local: left, installed: false });
  await at.start();
  await at.wait(5 * SECOND);
  assert.deepEqual([at.value(SHARED), at.value(DATA)], [shared, shared ?? left]);
});

test("a member's own setting stays in the file of a plugin that is not installed, and what the team removed goes", async t => {
  const at = device(t, { role: "member", local: { color: "old", own: 1 }, installed: false });
  await at.start();
  at.disk.outside.write(SHARED, JSON.stringify({ color: "green" }));
  await at.config.serial(() => at.config.applySettings("alpha"));
  assert.deepEqual(at.value(DATA), { color: "green", own: 1 });
});

test("the list of plugins that Obsidian is just reading again costs a maintainer no change", async t => {
  const at = device(t);
  await at.start();
  await at.wait(5 * SECOND);
  at.change({ size: 12 });
  at.plugins.manifests = {};
  await at.wait(10 * SECOND);
  assert.deepEqual(at.value(SHARED), { ...TEAM, size: 12 });
});
