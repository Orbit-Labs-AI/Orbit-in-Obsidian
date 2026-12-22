import test from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createVault, normalizePath } from "../../orbit-testkit/vault.mjs";

async function explorerStorage(t, files = {}) {
  const vault = createVault(createMemoryDisk(files));
  t.after(() => vault.adapter.unwatch());
  await vault.load();
  const sandbox = createSandbox({ ...vault.classes, normalizePath, moment: { locale: () => "en" }, Notice: class {} });
  const { HistoryStore } = sandbox.source("orbit-core/split-explorer/history-store.js");
  const source = {
    app: { vault }, deviceId: "aaaaaa", settings: { history: true, rules: [] }, vaultText: null,
    historyPlace: () => "log/explorer", watchWindow() {}, notifyGit() {}, notifyHistoryViews() {},
    _trackWork: work => work,
  };
  return { sandbox, source, history: new HistoryStore(source) };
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
  const { sandbox, source, history } = await explorerStorage(t, { "A.md": "Keep this text.", "Work/other.md": "Other" });
  const { MoveEngine } = sandbox.source("orbit-core/split-explorer/move-engine.js");
  const { Classifier } = sandbox.source("orbit-core/split-explorer/classifier.js");
  const { vault } = source.app;
  const checked = new Set();
  const guard = {
    usesNoteRules: () => true,
    mayWriteRules: () => true,
    mayChange(action, file, to) {
      if (action === "move") checked.add(file.path + " to " + to);
      return null;
    },
  };
  Object.assign(source, {
    classifier: new Classifier({ readProperty: () => null, isDisplayable: () => true }),
    writes: new Map(), archivePath: () => null, currentProperty: () => null,
    vaultItem: path => vault.getAbstractFileByPath(path),
    kindAt: path => !path || vault.getFolderByPath(path) ? "folder" : vault.getFileByPath(path) ? "file" : null,
    timed: (name, run) => run(), _followHidden: () => false, relist() {}, loadVaultRules() {},
    fail(tag, message, error) { throw error; },
  });
  const engine = new MoveEngine({ app: source.app, guard, history, source });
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
