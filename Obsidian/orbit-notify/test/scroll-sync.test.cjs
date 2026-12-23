"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { gitEnvironment } = require("../../orbit-testkit/quiet-git.cjs");

class Component {
  constructor() { this.children = []; this.cleanups = []; }
  load() {}
  unload() { for (const child of [...this.children]) child.unload(); for (const fn of this.cleanups) fn(); this.cleanups = []; }
  addChild(child) { this.children.push(child); child.load(); return child; }
  removeChild(child) { child.unload(); this.children = this.children.filter(x => x !== child); }
  register(fn) { this.cleanups.push(fn); }
  registerEvent(ref) { this.cleanups.push(() => { if (typeof ref === "function") ref(); }); }
}

function makeHost() {
  return {
    Component,
    MarkdownRenderer: { render: async (_app, text, el) => { el.textContent = text; } },
    ItemView: class extends Component {
      constructor(leaf) { super(); this.leaf = leaf; }
      registerDomEvent() {}
    },
    Plugin: class extends Component {},
    PluginSettingTab: class {},
    Setting: class {},
    Notice: class {},
    TFile: class {},
    Menu: class {},
    Keymap: {},
    parseYaml: () => ({}),
    setIcon() {},
    getLanguage: () => "en",
  };
}

async function withTempGitRepo(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-notify-sync-"));
  const env = gitEnvironment();
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { env, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Alice");
  git("config", "user.email", "alice@example.com");
  fs.writeFileSync(path.join(dir, "Note.md"), "# Note\n", "utf8");
  git("add", "Note.md");
  git("commit", "-q", "-m", "Init");
  try {
    await fn({ dir, git });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("OrbitNotifyPlugin reads HEAD only when a HEAD move is signalled: routine sync cycles read nothing, and each new commit schedules the feed once", async () => {
  await withTempGitRepo(async ({ dir, git }) => {
    const reads = [];
    const gitHist = require("../../orbit-collab-core/git-history");
    const OrbitNotifyPlugin = loadLocal(path.resolve(__dirname, "../src/plugin.js"), makeHost(), { overrides: { "../../orbit-collab-core/git-history": { ...gitHist, headSignature: async (root, o) => { reads.push(root); return gitHist.headSignature(root, o); } } } });
    const plugin = new OrbitNotifyPlugin();
    plugin.active = true;
    plugin.epoch = 0;
    plugin.app = { vault: { adapter: { getBasePath: () => dir } } };
    const cycle = plugin.refreshCycle;
    cycle.lastKnownHeadSig = await gitHist.headSignature(dir, { maxAgeMs: 0 });
    const scheduleCalls = [];
    let invalidated = 0;
    plugin.invalidateReleases = () => { invalidated++; };
    cycle.schedule = opts => scheduleCalls.push(opts);

    for (const info of [
      { state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 1000 },
      { state: "syncing", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 1000 },
      { state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 2000 },
    ]) cycle.onSyncChanged(info);
    assert.deepEqual(reads, []);
    assert.equal(scheduleCalls.length, 0);

    await cycle.noteHeadMove({ paths: null });
    assert.equal(scheduleCalls.length, 0, "the watcher's look at an unchanged HEAD schedules nothing");

    fs.writeFileSync(path.join(dir, "Pulled.md"), "# Pulled\n", "utf8");
    git("add", "Pulled.md");
    git("commit", "-q", "-m", "Pulled");
    await cycle.noteHeadMove({ paths: null });
    await cycle.noteHeadMove({ paths: null });
    assert.deepEqual(scheduleCalls, [{ feed: true, releases: true }]);
    assert.equal(invalidated, 1);
    assert.equal(reads.length, 3);
    cycle.dispose();
  });
});
