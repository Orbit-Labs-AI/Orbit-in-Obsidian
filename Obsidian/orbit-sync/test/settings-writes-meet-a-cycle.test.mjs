import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const LOOKS = ".obsidian/appearance.json", STATE = ".obsidian/plugins/orbit-sync/config-state.json";
const pretty = value => JSON.stringify(value, null, 2), TEAM_LOOKS = pretty({ accentColor: "red" });
const FILES = { [LOOKS]: pretty({ accentColor: "red", cssTheme: "Old" }), [STATE]: pretty({ schema: 1, base: { alpha: { color: "red" } } }), ".git/": "" };

function device() {
  const clock = createClock(), disk = createMemoryDisk(FILES, { clock }), program = createProgram({ disk, clock, obsidian: { Notice: class {}, Setting: class {}, Platform: { isDesktopApp: true }, apiVersion: "1.15.1" }, globals: { window: { setTimeout: () => 0, clearTimeout() {} } } });
  const adapter = createAdapter(disk, { clock: program.time }), { SyncEngine } = program.source("orbit-sync/src/engine.js"), { ConfigSync } = program.source("orbit-sync/src/config-sync.js"), policy = program.source("orbit-sync/src/config-policy.js");
  const git = { cwd: disk.at(""), land: work => adapter.queue(work), trimmed: async () => disk.at(".git"), text: async () => "", run: async () => ({ stdout: Buffer.alloc(0) }) };
  const engine = new SyncEngine({ git, clock: program.time, fs: disk.fs.promises, root: disk.at(""), settings: { configDir: ".obsidian" }, hooks: {} });
  engine.gitDir = disk.at(".git");
  const app = printsAs({ vault: { configDir: ".obsidian", adapter, on: () => ({}), offref() {} }, workspace: { on: () => ({}), trigger() {} }, plugins: { plugins: {}, manifests: {}, enabledPlugins: new Set() } }, describeApp);
  const config = new ConfigSync({ app, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, engine, local: { enabled: true }, render() {}, log: { info() {}, warn() {}, error() {} } });
  Object.assign(config, { running: true, role: "member", sync: policy.parseSync(pretty({ schema: 1, maintainers: ["maint"], plugins: {} })), headAppearance: async () => JSON.parse(TEAM_LOOKS), teamAppearance: async () => TEAM_LOOKS, idle: () => true });
  config.stateLoading = Promise.resolve();
  config.state.appearance = policy.normalizeAppearance({ set: { cssTheme: "Mine" } });
  return printsAs({ clock, disk, engine, config }, () => "a device in memory");
}
const WRITERS = { "the appearance that a member keeps": [LOOKS, at => at.config.ensureAppearance()], "what the device remembers of the team's settings": [STATE, at => at.config.saveState()] };

describe("a settings file that Orbit Sync writes while a sync cycle begins", () => {
  for (const [what, [path, write]] of Object.entries(WRITERS)) {
    it(`is written, and nobody is told that it was not: ${what}`, async () => {
      const alone = device(), missed = [];
      let steps = 0;
      alone.disk.faults.after("*", { times: Infinity }, () => { steps++; });
      await alone.clock.until(write(alone));
      const wanted = alone.disk.text(path);
      assert.notEqual(wanted, FILES[path], "it is changed");
      for (let step = 1; step <= steps; step++) {
        const at = device();
        let seen = 0, cycle = null, where = "";
        at.disk.faults.before("*", { times: Infinity }, ({ label }) => { if (++seen !== step) return; where = label; cycle = at.engine.returnTaken(); });
        await at.clock.until(write(at));
        await at.clock.until(cycle ?? Promise.resolve());
        if (at.disk.text(path) !== wanted || at.config.problems.size) missed.push(`${where}: ${[...at.config.problems.values()][0] ?? "not written, and nothing says so"}`);
      }
      assert.deepEqual(missed, []);
    });
  }
});
