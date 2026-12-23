import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const LOOKS = ".obsidian/appearance.json", STATE = ".obsidian/plugins/orbit-sync/config-state.json", DATA = ".obsidian/plugins/alpha/data.json", OBSIDIAN_GIT = ".obsidian/plugins/obsidian-git/data.json", SHARED = "Tools/obsidian/plugins/alpha.json";
const pretty = value => JSON.stringify(value, null, 2), TEAM_LOOKS = pretty({ accentColor: "red" });
const FILES = {
  [LOOKS]: pretty({ accentColor: "red", cssTheme: "Old" }), [STATE]: pretty({ schema: 1, base: { alpha: { color: "red" } } }), [DATA]: pretty({ color: "red", mine: "bob's own" }),
  [OBSIDIAN_GIT]: pretty({ autoSaveInterval: 5, autoPushInterval: 5, message: "bob's own" }), [SHARED]: pretty({ color: "green" }), ".git/": "",
};

function device({ files = FILES, platform = "darwin" } = {}) {
  const clock = createClock(), disk = createMemoryDisk(files, { platform, clock }), program = createProgram({ disk, clock, obsidian: { Notice: class {}, Setting: class {}, Platform: { isDesktopApp: true }, apiVersion: "1.15.1" }, globals: { window: { setTimeout: () => 0, clearTimeout() {} } } });
  const adapter = createAdapter(disk, { clock: program.time }), { VaultFiles } = program.source("orbit-sync/src/vault-files.js"), { ConfigSync } = program.source("orbit-sync/src/config-sync.js"), policy = program.source("orbit-sync/src/config-policy.js");
  const vaultFiles = new VaultFiles({ fs: disk.fs.promises, git: {}, clock: program.time, root: disk.at(""), gitDir: disk.at(".git"), inConfig: p => p.startsWith(".obsidian/") });
  const engine = {
    git: { cwd: disk.at(""), text: async () => "", run: async () => ({ stdout: Buffer.alloc(0) }) }, locate: async () => disk.at(".git"), markSelfWrite() {}, markDirty() {},
    inFileQueue: work => adapter.queue(work), replaceText: (...args) => vaultFiles.replace(...args), openJson: async () => ({ value: null }), readJson: async () => ({ missing: true }), writeJson: async () => {},
  };
  const app = printsAs({ vault: { configDir: ".obsidian", adapter, on: () => ({}), offref() {} }, workspace: { on: () => ({}), trigger() {} }, plugins: { plugins: {}, manifests: {}, enabledPlugins: new Set() } }, describeApp);
  const plugin = { app, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, engine, local: { enabled: true }, render() {}, log: { info() {}, warn() {}, error() {} } };
  const config = new ConfigSync(plugin);
  Object.assign(config, {
    running: true, role: "member", sync: policy.parseSync(pretty({ schema: 1, maintainers: ["maint"], plugins: { alpha: { policy: "shared", local: ["mine"] } } })),
    headAppearance: async () => JSON.parse(TEAM_LOOKS), teamAppearance: async () => TEAM_LOOKS, trustedJson: async () => JSON.parse(disk.text(SHARED)), idle: () => true,
  });
  config.stateLoading = Promise.resolve();
  config.state.appearance = policy.normalizeAppearance({ set: { cssTheme: "Mine" } });
  return printsAs({ clock, disk, gate: disk.gate, config, app, program, restart: () => program.restart() }, () => "a device in memory");
}
const store = { read: async () => ({ enabled: true, obsidianGit: { autoSaveInterval: 5 } }), write: async () => {} };

const WRITERS = {
  "the appearance that a member keeps": [LOOKS, at => at.config.ensureAppearance()],
  "the team's appearance that comes back": [LOOKS, at => { at.config.running = false; return at.config.suspendAppearance({ clear: true }); }],
  "what the device remembers of the team's settings": [STATE, at => at.config.saveState()],
  "the settings of a plugin": [DATA, at => at.config.applySettings("alpha")],
  "the timers of Obsidian Git": [OBSIDIAN_GIT, at => at.program.source("orbit-sync/src/config-apply.js").takeOver(at.app, store)],
};

describe("a file in Obsidian's settings folder that Orbit Sync changes", () => {
  for (const [what, [path, write]] of Object.entries(WRITERS)) for (const platform of ["darwin", "win32"]) {
    it(`is whole wherever Obsidian ends: ${what} (${platform})`, async () => {
      const whole = device({ platform });
      await whole.clock.until(write(whole));
      const next = whole.disk.text(path);
      assert.notEqual(next, FILES[path], "it is changed");
      JSON.parse(next);
      const seen = new Set();
      await everyCrash({
        start: () => device({ platform }),
        run: write,
        check: ({ disk }) => { seen.add(disk.text(path)); assert.ok([FILES[path], next].includes(disk.text(path)), `it holds ${JSON.stringify(disk.text(path))}`); },
      });
      assert.deepEqual([...seen].sort(), [FILES[path], next].sort());
    });
  }

  it("takes in what the plugin itself saves in that moment, and is not half written when the disk is full", async () => {
    const at = device();
    at.disk.faults.before(["rename", "writeFile"], { path: /alpha\/data\.json/, nth: 1 }, () => at.disk.outside.write(DATA, pretty({ color: "red", mine: "changed just now" })));
    await at.clock.until(at.config.applySettings("alpha"));
    assert.deepEqual(JSON.parse(at.disk.text(DATA)), { color: "green", mine: "changed just now" });
    const full = device();
    full.disk.faults.tear("writeFile", { path: /alpha\/data\.json/, keep: 0.5, code: "ENOSPC" });
    await full.clock.until(full.config.applySettings("alpha"));
    assert.equal(full.disk.text(DATA), FILES[DATA]);
    assert.ok(full.config.problems.has("settings-alpha"));
  });

  it("is written also on a device where Git cannot be started", async () => {
    const at = device();
    at.config.plugin.engine.locate = async () => { throw new Error("Git is not installed or not found"); };
    await at.clock.until(at.config.saveState());
    assert.deepEqual(JSON.parse(at.disk.text(STATE)).appearance.set, { cssTheme: "Mine" });
  });

  it("appears whole or not at all when there was none", async () => {
    const { [DATA]: _, ...files } = FILES;
    await everyCrash({
      start: () => device({ files }),
      run: at => at.config.applySettings("alpha"),
      check: ({ disk }) => assert.ok([null, pretty({ color: "green" })].includes(disk.text(DATA)), `it holds ${JSON.stringify(disk.text(DATA))}`),
    });
  });
});
