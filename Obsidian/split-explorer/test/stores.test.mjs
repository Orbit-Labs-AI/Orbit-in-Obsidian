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
