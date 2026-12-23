import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createTeam, build, release, listOf, file, notices, syncFile, SYNC, LIST } from "./held-device.mjs";
import { configApply } from "./config-fixtures.mjs";

const SELF = "orbit-sync", OWN = file(SELF), MAIN = file("tasks"), STYLES = file("tasks", "styles.css");
const team1 = { [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks", SELF]) };
const unlisted = { ...team1, ...build("tasks", "v1").files, ...release({ [SELF]: "v1" }) }, listed = { ...team1, ...release({ tasks: "v1", [SELF]: "v1" }) };
const failing = (...versions) => how => (id, version) => (versions.includes(version) ? how : "");
const running = (device, id = "tasks") => { const plugin = device.plugins.plugins[id]; return plugin?.started ? plugin.version : "off"; };

async function withTeam(files, work) {
  const team = createTeam(files);
  try { await work(team); } finally { team.cleanup(); }
}

for (const [login, files, how] of [["bob", unlisted, "throws in onload"], ["maint", unlisted, "broken file"], ["bob", listed, "broken file"], ["maint", listed, "throws in onload"]]) {
  test(`an update that does not start on this device leaves the previous build running here, and only here, also after restarts (${login}, ${files === listed ? "in" : "not in"} the plugin list, ${how})`, () => withTeam(files, async team => {
    const device = await team.device("device", { login, enabled: ["tasks"], fails: failing("v2")(how) }).start();
    team.push("the update", { ...build("tasks", "v2").files, ...(files === listed ? listOf({ tasks: "v2", [SELF]: "v1" }) : {}) });
    await device.cycle();
    assert.equal(running(device), "v1");
    assert.ok(notices.some(text => /tasks/.test(text)));
    for (let start = 1; start <= 2; start++) {
      await device.restart();
      assert.deepEqual([running(device), device.read(MAIN), team.remote(MAIN)], ["v1", "tasks v1\n", "tasks v2\n"], `start ${start}`);
    }
    assert.deepEqual(device.engine.status().skipped.map(item => item.path).sort(), Object.keys(build("tasks", "v2").files).sort());
  }));
}

for (const how of ["broken file", "throws in onload"]) {
  test(`an update that was never seen starting, because Obsidian quit before the reload, still falls back at the next start (${how})`, () => withTeam(unlisted, async team => {
    const bob = await team.device("bob", { enabled: ["tasks"], fails: failing("v2")(how) }).start();
    team.push("the update", build("tasks", "v2").files);
    await bob.cycle("manual", { reloads: false });
    assert.equal(bob.read(MAIN), "tasks v2\n");
    await bob.restart();
    assert.deepEqual([running(bob), bob.read(MAIN)], ["v1", "tasks v1\n"]);
    assert.equal(bob.record().paths[MAIN].reason, "load-failed");
  }));
}

for (const [id, other] of [["tasks", SELF], [SELF, "tasks"]]) test(`a device that missed a release runs the build of ${id} that the plugin list names, although newer files came in the same pull`, () => withTeam(listed, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start(), running = () => bob.plugins.plugins[id]?.version;
  team.push("the release", { ...build(id, "v2").files, ...listOf({ [id]: "v2", [other]: "v1" }) });
  team.push("newer files before their list", build(id, "v3").files);
  await bob.cycle();
  assert.deepEqual([bob.read(file(id)), running(), bob.config.reloads.size], [`${id} v2\n`, "v2", 0]);
  await bob.restart();
  assert.deepEqual([bob.read(file(id)), running()], [`${id} v2\n`, "v2"]);
  team.push("their list", listOf({ [id]: "v3", [other]: "v1" }));
  await bob.cycle();
  assert.deepEqual([bob.read(file(id)), running(), bob.record().paths], [`${id} v3\n`, "v3", {}]);
}));

test("a held build is tried again by another Obsidian, and every file of it goes with the next update", () => withTeam(unlisted, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"], fails: failing("v2")("throws in onload") }).start();
  team.push("the update", build("tasks", "v2").files);
  await bob.cycle();
  bob.appVersion = "1.16.0";
  await bob.restart("engine first");
  assert.deepEqual([running(bob), bob.record().paths[MAIN].app], ["v1", "1.16.0"], "tried, and failed again");
  const { [STYLES]: styles, ...rest } = build("tasks", "v3").files;
  team.push("the next update changes no style", rest);
  await bob.cycle();
  await bob.cycle();
  assert.deepEqual([running(bob), bob.read(STYLES), bob.record().paths, bob.status()], ["v3", build("tasks", "v2").files[STYLES], {}, []]);
}));

test("when the previous build does not start either, the update stays on the disk and nothing is held", () => withTeam(unlisted, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  bob.fails = failing("v1", "v2")("throws in onload");
  team.push("the update", build("tasks", "v2").files);
  await bob.cycle();
  assert.deepEqual([bob.read(MAIN), bob.record().paths, bob.status()], ["tasks v2\n", {}, []]);
}));

test("a build that throws while it unloads still makes way for its update", async () => {
  const plugins = { plugins: { tasks: { version: "v1" } }, loadingPluginId: null, async loadManifests() {}, async disablePlugin() {}, async enablePlugin(id) { plugins.plugins[id] ||= { version: "v2" }; return true; } };
  const app = { plugins, workspace: {}, vault: { configDir: ".obsidian", adapter: {} } };
  printsAs(app, describeApp);
  assert.equal((await configApply.reloadPlugin(app, "tasks")).reloaded, true);
  assert.equal(plugins.plugins.tasks.version, "v2");
});

test("a plugin that became busy while Obsidian loaded others is not reloaded, and its turn does not count", () => withTeam(unlisted, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  const loads = bob.plugins.evaluated.length;
  let idle = true;
  bob.config.idle = id => idle || !id;
  bob.plugins.loadingPluginId = "other";
  bob.config.reloads.set("tasks", { settings: false, tries: 2 });
  const reload = bob.config.runReloads();
  await new Promise(resolve => setTimeout(resolve, 150));
  idle = false;
  bob.plugins.loadingPluginId = null;
  await reload;
  assert.deepEqual([bob.plugins.evaluated.length, bob.config.reloads.get("tasks")], [loads, { settings: false, tries: 2 }]);
}));

test("no plugin is reloaded while bulk work holds Orbit Sync", () => withTeam(unlisted, async team => {
  const { ConfigSync } = await import("./config-fixtures.mjs"), bob = await team.device("bob").start(), document = globalThis.document;
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [], activeElement: null, body: null };
  try {
    for (const [holds, idle] of [[[{ reason: "x", dead: false }], false], [[{ reason: "x", dead: true }], true], [[], true]]) {
      bob.plugin.api = { status: () => ({ state: "paused", running: false, holds }) };
      assert.equal(ConfigSync.prototype.idle.call(bob.config, null), idle);
    }
  } finally { if (document === undefined) delete globalThis.document; else globalThis.document = document; }
}));

test("Orbit Sync's own update waits beside the running build until the reload, and a quit before it loses nothing", () => withTeam(listed, async team => {
  const bob = await team.device("bob").start();
  team.push("the next Orbit Sync", release({ tasks: "v1", [SELF]: "v2" }));
  await bob.cycle("manual", { reloads: false });
  assert.deepEqual([bob.read(OWN), bob.record().paths[OWN].reason, [...bob.config.reloads.keys()]], [`${SELF} v1\n`, "waiting", [SELF]]);
  assert.deepEqual(bob.engine.status().skipped, [], "a file that only waits is not named as not synced");
  await bob.cycle("manual", { reloads: false });
  assert.equal(team.remote(OWN), `${SELF} v2\n`);
  await bob.restart();
  assert.deepEqual([bob.read(OWN), running(bob, SELF), bob.record().paths, bob.status()], [`${SELF} v2\n`, "v2", {}, []], "the next start finishes the update at once");
}));

for (const how of ["broken file", "throws in onload"]) {
  test(`an update of Orbit Sync that does not start goes back to the build that ran, in the session and after restarts (${how})`, () => withTeam(listed, async team => {
    const bob = await team.device("bob", { fails: (id, version) => (id === SELF && version === "v2" ? how : "") }).start();
    team.push("a broken Orbit Sync", release({ tasks: "v1", [SELF]: "v2" }));
    await bob.cycle();
    assert.deepEqual([running(bob, SELF), bob.read(OWN), bob.record().paths[OWN].reason], ["v1", `${SELF} v1\n`, "load-failed"]);
    await bob.restart();
    assert.deepEqual([bob.read(OWN), team.remote(OWN)], [`${SELF} v1\n`, `${SELF} v2\n`]);
    team.push("the repaired Orbit Sync", release({ tasks: "v1", [SELF]: "v3" }));
    await bob.cycle();
    assert.deepEqual([running(bob, SELF), bob.read(OWN), bob.record().paths], ["v3", `${SELF} v3\n`, {}]);
  }));
}

test("an own update that cannot be written stays waiting, and Orbit Sync does not restart for nothing", () => withTeam(listed, async team => {
  const bob = await team.device("bob").start();
  team.push("the next Orbit Sync", release({ tasks: "v1", [SELF]: "v2" }));
  await bob.cycle("manual", { reloads: false });
  await bob.quit();
  bob.open();
  bob.config.putFile = async () => { throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); };
  await bob.loadPlugins();
  await bob.config.ensureState();
  assert.equal(await bob.config.finishOwnUpdate(), false);
  assert.deepEqual([bob.plugins.evaluated.filter(item => item.startsWith(SELF)), bob.read(OWN), fs.existsSync(`${bob.dir}/.git/orbit-sync/held-config.json`)], [[], `${SELF} v1\n`, true]);
}));

test("Orbit Sync restarts once when it is asked again while a restart is under way, and not at all when it was turned off meanwhile", async () => {
  for (const isOff of [false, true]) await withTeam(listed, async team => {
    const bob = await team.device("bob").start(), unloading = new AbortController(), { config } = bob, seen = bob.plugins.evaluated.length, asked = [];
    bob.plugin.unloading = unloading;
    team.push("the next Orbit Sync", release({ tasks: "v1", [SELF]: "v2" }));
    await bob.cycle("manual", { reloads: false });
    const { takeOwnUpdate } = config;
    let open = null;
    const gate = new Promise(resolve => { open = resolve; });
    config.takeOwnUpdate = async () => { asked.push(config.reloads.size); await gate; return takeOwnUpdate.call(config); };
    for (let round = 0; round < 2; round++) {
      config.reloads.set(SELF, { settings: false });
      await config.runReloads();
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    if (isOff) { unloading.abort(); config.stop(); }
    open();
    await bob.restarted(seen);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.deepEqual([asked.length, bob.plugins.evaluated.slice(seen)], [1, isOff ? [] : [`${SELF} v2`]]);
  });
});

for (const [what, next, waits] of [["an earlier build, which does not know that a pulled file is still to come, waits until the file is here", "v0", true], ["a newer build does not wait for a pulled file that is still to come", "orbit-sync/pull.json v2", false]]) {
  test(`when Orbit Sync itself changes, ${what}`, () => withTeam({ ...listed, "notes/a.md": "one\n" }, async team => {
    const bob = await team.device("bob", { enabled: ["tasks"] }).start(), notes = path.join(bob.dir, "notes"), loaded = [];
    const changed = "one\ntwo\n", cycles = async ({ loads = false } = {}) => {
      const seen = bob.plugins.evaluated.length;
      await bob.cycle();
      if (loads) await bob.restarted(seen);
      loaded.push(...bob.plugins.evaluated.slice(seen).filter(line => line.startsWith(SELF)));
    };
    try {
      fs.chmodSync(notes, 0o555);
      team.push("a sentence while another program has the note open", { "notes/a.md": changed }, "alice");
      await cycles();
      assert.deepEqual(bob.engine.status().skipped.map(item => item.path), ["notes/a.md"]);
      team.push("another build", release({ tasks: "v1", [SELF]: next }));
      await cycles({ loads: !waits });
      if (waits) {
        await bob.restart();
        await cycles();
        assert.deepEqual([loaded, bob.read(OWN)], [[], "orbit-sync v1\n"]);
        assert.match(bob.config.problems.get("own-build-waits"), /notes\/a\.md/);
      } else assert.deepEqual([loaded, bob.read(OWN), bob.read("notes/a.md")], [["orbit-sync v2"], `orbit-sync ${next}\n`, "one\n"]);
    } finally { fs.chmodSync(notes, 0o755); }
    if (!waits) return;
    await cycles({ loads: true });
    assert.deepEqual([loaded, bob.read(OWN), bob.read("notes/a.md"), team.remote("notes/a.md")], [["orbit-sync v0"], "orbit-sync v0\n", changed, changed]);
  }));
}
