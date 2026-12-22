import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, rmSync } from "node:fs";
import path from "node:path";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const PACKS = "Collaboration/log/packs/history", IGNORES = /Git ignores the history pack folder/, SILENT = /Git could not say whether it ignores the history packs, so nothing was removed\./;
const idOf = n => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const pathOf = n => `Collaboration/log/history/2026-09/${idOf(n)}.json`;
const record = n => ({
  schema: 1, id: idOf(n), observedBy: "bob", at: new Date(Date.UTC(2026, 8, 1, 0, n)).toISOString(), action: "source-observation", actor: null,
  before: [{ id: `t${n}`, values: { status: "todo" } }], after: [{ id: `t${n}`, values: { status: "done" } }], changes: "fields", note: "",
});
const LOOSE = Object.fromEntries([1, 2, 3].map(n => [pathOf(n), `${JSON.stringify(record(n))}\n`]));

async function open(t, ignore = "") {
  const files = { "README.md": "init\n", ".gitignore": ignore, "Collaboration/store.json": "{\"schema\":1,\"layout\":2}", ...LOOSE };
  const { devices: [bob], lab } = await createTeam(t, { devices: ["bob"], files });
  const { source } = loader.createSandbox({}, { builtins: { fs: bob.disk.fs }, globals: bob.time.globals() });
  source("orbit-core/collab/store-layout.js").setLayout(2);
  const adapter = createAdapter(bob.disk, { clock: bob.time });
  const { HistoryStore, PACK_LIMITS } = source("orbit-collab-core/history-store.js"), { compactHistory } = source("orbit-collab-core/history-compact.js");
  const store = new HistoryStore(adapter), prepare = async () => { if (!await adapter.exists(PACKS)) await adapter.mkdir(PACKS); };
  return {
    bob, lab, store, prepare,
    passes: {
      "a maintainer's compaction": () => compactHistory(new HistoryStore(adapter), { prepare }),
      "a device's own packing": () => new HistoryStore(adapter).pack("bob", { prepare, limits: { ...PACK_LIMITS, minAge: 0, minFiles: 1 } }),
    },
    async shared() {
      for (const p of Object.keys(LOOSE)) bob.engine.touch(p);
      assert.equal((await bob.sync()).state, "synced");
      return lab.remotePaths();
    },
    packed: async numbers => { await prepare(); return (await store.writePack("bob", numbers.map(record), "2026-09-02T00:00:00.000Z")).pack; },
  };
}

const PASSES = ["a maintainer's compaction", "a device's own packing"];

for (const pass of PASSES) {
  test(`${pass} moves the records into packs that the team receives`, async t => {
    const vault = await open(t);
    assert.equal((await vault.passes[pass]()).removed, 3);
    const shared = await vault.shared();
    assert.deepEqual(shared.filter(p => LOOSE[p]), []);
    assert.equal(shared.filter(p => p.startsWith(PACKS)).length, 2);
  });

  test(`${pass} leaves every shared record in place while Git ignores the packs`, async t => {
    const vault = await open(t, "**/packs/\n");
    await assert.rejects(vault.passes[pass](), IGNORES);
    await assert.rejects(vault.passes[pass](), IGNORES, "the records that only an ignored pack holds stay on the next pass, too");
    assert.deepEqual((await vault.shared()).filter(p => LOOSE[p]), Object.keys(LOOSE));
    assert.equal(vault.bob.paths().filter(p => p.startsWith(PACKS)).length, 2, "a stopped pass is not packed again");
  });

  test(`${pass} asks about each pack: one that only this device has frees no record, whatever Git shares beside it`, async t => {
    const vault = await open(t), [near, far] = [await vault.packed([1]), await vault.packed([2])];
    appendFileSync(path.join(vault.bob.folder, ".gitignore"), `${far.id}.*\n`);
    await assert.rejects(vault.passes[pass](), IGNORES);
    assert.ok((await vault.shared()).includes(pathOf(2)));
    assert.ok(near.id !== far.id && vault.bob.text(pathOf(2)) === LOOSE[pathOf(2)]);
  });

  test(`${pass} keeps every record when Git gives no answer, and finishes once it does`, async t => {
    const vault = await open(t), head = path.join(vault.bob.folder, ".git", "HEAD"), text = vault.bob.disk.fs.readFileSync(head, "utf8");
    rmSync(head);
    await assert.rejects(vault.passes[pass](), SILENT);
    vault.bob.disk.fs.writeFileSync(head, text);
    assert.deepEqual(Object.keys(LOOSE).map(p => vault.bob.text(p)), Object.values(LOOSE));
    assert.equal((await vault.passes[pass]()).removed, 3);
    assert.deepEqual((await vault.shared()).filter(p => LOOSE[p]), []);
  });
}
