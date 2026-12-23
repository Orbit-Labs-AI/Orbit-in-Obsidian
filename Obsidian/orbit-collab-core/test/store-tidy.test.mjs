import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";
import { createSandbox } from "./load.cjs";

const device = "33333333-3333-4333-8333-333333333333";
const account = "accounts/bob/notify--" + device + ".json";
const state = visit => JSON.stringify({ schema: 1, namespace: "notify", device, login: "bob", entries: { visit: [visit, visit] } });

async function pair(t, relative = account, old = state(2000), current = state(1000)) {
  const from = "Agent/collaboration/" + relative, to = "Collaboration/state/" + relative;
  const disk = createMemoryDisk({ "Collaboration/store.json": '{"schema":1,"layout":2}' });
  const vault = createVault(disk), { clock } = vault;
  t.after(() => { vault.adapter.unwatch(); disk.dispose(); });
  disk.outside.write(from, old, { mtimeMs: 2000 });
  disk.outside.write(to, current, { mtimeMs: 1000 });
  await clock.until(vault.load());
  const { source } = createSandbox(vault.classes, { builtins: disk.builtins(), globals: clock.globals() });
  source("orbit-collab-core/store-layout.js").setLayout(2);
  const { tidyLegacy } = source("orbit-collab-core/store-move.js");
  const local = new Map(), app = { vault, loadLocalStorage: key => local.get(key) ?? null, saveLocalStorage: (key, value) => { local.set(key, value); } };
  const tidy = () => clock.until(tidyLegacy(app)), removals = source("orbit-core/collab/store-removals.js").storeRemovals(app);
  const expectBoth = async () => {
    const result = await tidy();
    assert.equal(disk.text(from), old);
    assert.equal(disk.text(to), current);
    assert.deepEqual(result.kept.map(entry => entry.reason), ["clash"]);
  };
  return { disk, from, to, tidy, expectBoth, removals };
}

test("an unreadable modification time does not retire the newer account state", async t => {
  const { disk, to, expectBoth } = await pair(t);
  disk.faults.fail("stat", { path: to, code: "EBUSY" });
  await expectBoth();
});

test("an unreadable account file is not replaced or discarded", async t => {
  const { disk, from, expectBoth } = await pair(t);
  disk.faults.fail("readFile", { path: from });
  await expectBoth();
});

test("different account files with equal modification times both stay for review", async t => {
  const { disk, to, expectBoth } = await pair(t);
  disk.outside.write(to, state(1000), { mtimeMs: 2000 });
  await expectBoth();
});

test("a handwritten note inside the old index is not a derived snapshot", async t => {
  const { expectBoth } = await pair(t, "index/Minutes.md", "My notes\n", "Your notes\n");
  await expectBoth();
});

test("the newer account state wins when both files and times are known", async t => {
  const { disk, from, to, tidy, removals } = await pair(t);
  assert.equal((await tidy()).moved, 1);
  assert.equal(disk.exists(from), false);
  assert.equal(disk.text(to), state(2000));
  disk.outside.write(from, state(1000), { mtimeMs: 1000 });
  assert.equal((await tidy()).removed, 1);
  assert.equal(disk.exists(from), false);
  assert.equal(disk.text(to), state(2000));
  assert.deepEqual([...removals.explained(new Map([[from, state(1000)]]))], [from], "the older copy is written down as removed by Orbit");
});
