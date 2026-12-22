import assert from "node:assert/strict";
import { test } from "node:test";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";
import { createPageHost } from "./helpers/page-host.cjs";

const index = "Collaboration/state/index", snapshot = index + "/bob.json", readme = index + "/README.md";
const note = index + "/Minutes.md", prose = "# Meeting notes\r\n\r\nMember text.\r\n";

async function setup(t, files = {}) {
  const clock = createClock(), disk = createMemoryDisk({ [snapshot]: "{}", ...files }, { clock });
  const vault = createVault(disk);
  const host = createPageHost({ actor: "carol", obsidianExtra: vault.classes, sandbox: { builtins: disk.builtins(), globals: clock.globals() } });
  t.after(() => { host.extension.dispose(); vault.adapter.unwatch(); disk.dispose(); });
  await clock.until(vault.load());
  host.app.vault = vault;
  host.app.plugins.plugins["orbit-sync"] = { api: {
    status: () => ({ state: "paused", paused: true }), async pause() {}, async resume() {},
    async hold() { return { async release() {} }; },
  } };
  host.load("orbit-collab-core/store-layout.js").setLayout(2);
  const clean = dryRun => clock.until(host.request("maintenance.clean", { dryRun, shared: true }));
  const generated = host.load("orbit-collab-core/store-pages.js").pageText(2, readme);
  return { disk, clean, generated, host };
}

test("a failed listing is not evidence that a shared folder is empty", async t => {
  const { disk, clean } = await setup(t, { [note]: prose });
  assert.deepEqual((await clean(true)).items.map(i => i.path), [snapshot]);
  disk.faults.fail("readdir", { path: index, code: "EBUSY" });
  const result = await clean(false);
  assert.equal(disk.text(note), prose);
  assert.equal(result.removed.length, 0);
  assert.match(result.failed[0].error, /nothing was removed/i);
});

test("shared clean-up keeps handwritten index instructions and never offers their folder", async t => {
  const { disk, clean } = await setup(t, { [readme]: prose });
  const preview = await clean(true);
  const result = await clean(false);
  assert.equal(disk.text(readme), prose);
  assert.deepEqual(preview.items.map(i => i.path), [snapshot]);
  assert.deepEqual(result.removed.map(i => i.path), [snapshot]);
});

test("only a generated README goes, and the index folder goes last", async t => {
  const { disk, clean, generated } = await setup(t);
  disk.outside.write(readme, generated);
  const expected = [snapshot, readme, index];
  assert.deepEqual((await clean(true)).items.map(i => i.path), expected);
  const result = await clean(false);
  assert.deepEqual(result.removed.map(i => i.path), expected);
  assert.equal(result.failed.length, 0);
  assert.equal(disk.exists(index), false);
});

test("an older active device keeps its generated index README and the folder containing it", async t => {
  const { disk, clean, generated, host } = await setup(t);
  disk.outside.write(readme, generated);
  host.plugin.devices.set("other", { record: { login: "bob", device: "other", at: new Date(disk.clock.now()).toISOString(), build: "0.0.9+2026.12.01" } });
  const result = await clean(false);
  assert.equal(disk.text(readme), generated);
  assert.deepEqual(result.removed.map(i => i.path), [snapshot]);
});

test("a generated README open for editing stays in place", async t => {
  const { disk, clean, generated, host } = await setup(t);
  disk.outside.write(readme, generated);
  host.leaves.push({ view: { file: { path: readme }, dirty: true, getViewData: () => prose } });
  const result = await clean(false);
  assert.equal(disk.text(readme), generated);
  assert.deepEqual(result.removed.map(i => i.path), [snapshot]);
});

test("a note arriving at the last step keeps the retired folder", async t => {
  const { disk, clean } = await setup(t);
  disk.faults.before(["rm", "rmdir"], { path: index }, () => disk.outside.write(note, prose));
  const result = await clean(false);
  assert.equal(disk.text(note), prose);
  assert.deepEqual(result.removed.map(i => i.path), [snapshot]);
  assert.equal(result.failed.length, 0);
});

test("clean-up checks the generated text again after removing an index snapshot", async t => {
  const { disk, clean, generated } = await setup(t);
  disk.outside.write(readme, generated);
  disk.faults.after("unlink", { path: snapshot }, () => disk.outside.write(readme, prose));
  const result = await clean(false);
  assert.equal(disk.text(readme), prose);
  assert.deepEqual(result.removed.map(i => i.path), [snapshot]);
});

test("the last old file is not proof of a silent device when its other records cannot be listed", async t => {
  const id = "33333333-3333-4333-8333-333333333333";
  const devices = "Collaboration/state/devices", accounts = "Collaboration/state/accounts";
  const old = devices + "/bob--" + id + ".json", recent = accounts + "/bob/notify--" + id + ".json";
  const { disk, clean, host } = await setup(t);
  const mtimeMs = disk.clock.now() - 200 * 86400000;
  const record = { schema: 1, device: id, login: "bob", build: "0.0.9+2026.12.01", decisionFormat: 2, at: new Date(mtimeMs).toISOString() };
  host.plugin.devices.set(old, { record });
  disk.outside.write(old, JSON.stringify(record), { mtimeMs });
  disk.outside.write(recent, JSON.stringify({ schema: 1, device: id, login: "bob", namespace: "notify", entries: {} }));
  disk.faults.fail("readdir", { path: accounts });
  const result = await clean(false);
  assert.equal(disk.text(old), JSON.stringify(record));
  assert.equal(result.removed.length, 0);
});
