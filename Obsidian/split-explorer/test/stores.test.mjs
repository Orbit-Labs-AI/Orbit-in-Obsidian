import test from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createVault, normalizePath } from "../../orbit-testkit/vault.mjs";

async function explorerStorage(t, files = {}) {
  const disk = createMemoryDisk(files);
  const vault = createVault(disk);
  t.after(() => vault.adapter.unwatch());
  await vault.load();
  const sandbox = createSandbox({ ...vault.classes, normalizePath, moment: { locale: () => "en" }, Notice: class {} }, {
    builtins: { fs: disk.fs, path: disk.path },
  });
  const { HistoryStore } = sandbox.source("orbit-core/split-explorer/history-store.js");
  const { RulesStore } = sandbox.source("orbit-core/split-explorer/rules-store.js");
  const { Classifier } = sandbox.source("orbit-core/split-explorer/classifier.js");
  const source = {
    app: { vault }, deviceId: "aaaaaa", settings: { history: true, rules: [] },
    get vaultText() { return rules.rulesOf("vault"); },
    guard: { usesNoteRules: () => true, mayWriteRules: () => true, requireChange: reason => assert.ok(!reason) },
    classifier: new Classifier({ readProperty: () => null, isDisplayable: () => true }),
    historyPlace: () => "log/explorer", watchWindow() {}, notifyGit() {}, notifyHistoryViews() {},
    _trackWork: work => work, _waitForRulesPull() {}, pulls: [],
    _blockedWrite(error) { throw error; },
  };
  const rules = new RulesStore(source);
  return { sandbox, source, rules, history: new HistoryStore(source) };
}

test("two queued records reopen in order with the first as the second's parent, without a plugin", async t => {
  const { history } = await explorerStorage(t);
  const [first, second] = await Promise.all([
    history.record({ type: "rename", from: "A.md", to: "B.md" }),
    history.record({ type: "rename", from: "B.md", to: "C.md" }),
  ]);
  history.forgetHistory();
  const entries = await history.loadHistory();
  assert.deepEqual(entries.map(e => e.id), [second.id, first.id]);
  assert.deepEqual(entries[0].refs, [first.id]);
});

test("a move and its undo use the vault and write guard without creating a pane or loading the plugin", async t => {
  const { sandbox, source, rules, history } = await explorerStorage(t, { "A.md": "Keep this text.", "Work/other.md": "Other" });
  const { MoveEngine } = sandbox.source("orbit-core/split-explorer/move-engine.js");
  const { vault } = source.app;
  const checked = new Set();
  source.guard.mayChange = (action, file, to) => {
    if (action === "move") checked.add(file.path + " to " + to);
    return null;
  };
  Object.assign(source, {
    writes: new Map(), archivePath: () => null, currentProperty: () => null,
    vaultItem: path => vault.getAbstractFileByPath(path),
    kindAt: path => !path || vault.getFolderByPath(path) ? "folder" : vault.getFileByPath(path) ? "file" : null,
    timed: (name, run) => run(), _followHidden: () => false, relist() {},
    fail(tag, message, error) { throw error; },
  });
  const engine = new MoveEngine({ app: source.app, guard: source.guard, history, rules, source });
  const file = vault.getFileByPath("A.md");
  const entry = await engine.dropItems([file], "Work");
  assert.equal(file.path, "Work/A.md");
  await engine.undo(entry);
  assert.equal(file.path, "A.md");
  assert.equal(await vault.read(file), "Keep this text.");
  assert.equal(await vault.adapter.exists("Work/A.md"), false);
  assert.deepEqual([...checked], ["A.md to Work/A.md", "Work/A.md to A.md"]);
  history.forgetHistory();
  assert.equal((await history.loadHistory())[0].undoes, entry.id);
  assert.ok(!sandbox.loaded().some(file => file.endsWith("explorer-core.js")));
});

test("the rule store records the disk version and the merged text of a concurrent save", async t => {
  const base = "/Work\n";
  const disk = base + "/Travel\n";
  const { rules, source } = await explorerStorage(t, { ".split-explorer": disk });
  rules.initialize(base);
  const change = {};
  assert.ok(await rules.writeVaultRules(base + "/Lab\n", base, { allowMerge: true, change }));
  const saved = await source.app.vault.adapter.read(".split-explorer");
  assert.equal(change.before, disk);
  assert.equal(change.after, saved);
  assert.equal(rules.rulesOf("vault"), saved);
  assert.deepEqual(saved.trim().split("\n").sort(), ["/Lab", "/Travel", "/Work"]);
});

test("in the Team edition an old month of the shared history goes with a note that Orbit removed it", async t => {
  const month = "Collaboration/log/explorer/2026-01/aaaaaa.jsonl", { sandbox, source } = await explorerStorage(t, { [month]: "{}\n" }), local = new Map();
  const { CollabSuite } = sandbox.source("split-explorer/src/collab/policy.js"), { storeRemovals } = sandbox.source("orbit-core/collab/store-removals.js");
  const app = Object.assign(source.app, { loadLocalStorage: key => local.get(key) ?? null, saveLocalStorage: (key, value) => { local.set(key, value); } });
  await CollabSuite.prototype.removeHistory.call({ app }, month);
  assert.equal(await app.vault.adapter.exists(month), false);
  assert.deepEqual([...storeRemovals(app).explained(new Map([[month, "{}\n"]]))], [month]);
});

test("the Team suite implements every method for which the shared plugin has a default", () => {
  const sandbox = createSandbox({ Plugin: class {}, moment: { locale: () => "en" } });
  const { SUITE_DEFAULTS } = sandbox.source("orbit-core/split-explorer/explorer-core.js");
  const { CollabSuite } = sandbox.source("split-explorer/src/collab/policy.js");
  for (const name of Object.keys(SUITE_DEFAULTS)) assert.equal(typeof CollabSuite.prototype[name], "function", name);
});
