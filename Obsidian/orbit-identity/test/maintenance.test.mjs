import assert from "node:assert/strict";
import { test } from "node:test";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";
import { createPageHost } from "./helpers/page-host.cjs";

const index = "Collaboration/state/index", snapshot = index + "/bob.json", readme = index + "/README.md";
const note = index + "/Minutes.md", prose = "# Meeting notes\r\n\r\nMember text.\r\n";
const RETIRED = "33333333-3333-4333-8333-333333333333", DAY = 86400000;
const recordOf = "Collaboration/state/devices/bob--" + RETIRED + ".json", accountOf = namespace => "Collaboration/state/accounts/bob/" + namespace + "--" + RETIRED + ".json";
const accountText = (namespace, entries) => JSON.stringify({ schema: 1, login: "bob", device: RETIRED, namespace, entries });

async function retired(t, { days = 200, files = {}, readable = true } = {}) {
  const context = await setup(t, {}), { disk, host } = context, now = disk.clock.now(), old = now - days * DAY;
  const record = { schema: 1, device: RETIRED, login: "bob", build: "0.0.9+2026.12.01", decisionFormat: 2, at: new Date(old).toISOString() };
  if (readable) host.plugin.devices.set(recordOf, { record });
  disk.outside.write(recordOf, readable ? JSON.stringify(record) : JSON.stringify({ ...record, schema: 2 }), { mtimeMs: old });
  for (const [path, [text, age]] of Object.entries(files)) disk.outside.write(path, typeof text === "function" ? text(old) : text, { mtimeMs: now - age * DAY });
  return { ...context, removed: async () => (await context.clean(false)).removed.filter(item => item.what === "silent-device").map(item => item.path).sort() };
}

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

test("what the shared clean-up removes is written down, so that Orbit Sync sends it to the team unasked", async t => {
  const account = accountOf("notify"), context = await retired(t, { files: { [account]: [old => accountText("notify", { "r:1": [1, old] }), 200] } }), { disk, host } = context;
  const texts = new Map([recordOf, account, snapshot].map(path => [path, disk.text(path)])), local = new Map();
  Object.assign(host.app, { loadLocalStorage: key => local.get(key) ?? null, saveLocalStorage: (key, value) => { local.set(key, value); } });
  assert.deepEqual(await context.removed(), [account, recordOf].sort());
  const { storeRemovals } = host.load("orbit-core/collab/store-removals.js");
  assert.deepEqual([...storeRemovals(host.app).explained(texts)].sort(), [...texts.keys()].sort());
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

test("a device that was silent for 180 days leaves with its record and what expired in its account", async t => {
  const { removed, disk } = await retired(t, { files: {
    [accountOf("notify")]: [old => accountText("notify", { "r:item": [1, old] }), 200],
    [accountOf("workspace")]: [old => accountText("workspace", { main: [["Notes/A.md"], old] }), 200],
  } });
  assert.deepEqual(await removed(), [accountOf("notify"), accountOf("workspace"), recordOf]);
  assert.equal(disk.exists(recordOf), false);
});

for (const [what, namespace, entries] of [
  ["the start of its member's feed", "notify", old => ({ "feed:readBefore": [old, old], "r:item": [1, old] })],
  ["the member's last visit", "notify", old => ({ "visit:head": ["abc", old] })],
  ["a finished first-run guide", "identity", old => ({ "onboarding.v1": ["done", old] })],
  ["a permanent key somebody deleted", "notify", old => ({ "visit:head": [null, old] })],
  ["a namespace of another build", "calendar", old => ({ "r:item": [1, old] })],
]) test("the account file of a silent device stays for good while it holds " + what, async t => {
  const { removed, disk } = await retired(t, { files: { [accountOf(namespace)]: [old => accountText(namespace, entries(old)), 200] } });
  assert.deepEqual(await removed(), [recordOf]);
  assert.deepEqual(await removed(), [], "the next clean-up keeps it, too");
  assert.equal(disk.exists(accountOf(namespace)), true);
});

test("an account file that cannot be read keeps everything of its device", async t => {
  const { removed } = await retired(t, { files: { [accountOf("notify")]: ["{\"schema\":1,\"login\":\"bob\"", 200] } });
  assert.deepEqual(await removed(), []);
});

const topic = "44444444-4444-4444-8444-444444444444", anchor = "Collaboration/state/anchors/" + topic + "--bob--" + RETIRED.slice(0, 8) + ".json";
for (const [what, path] of [
  ["the position of a comment", anchor],
  ["its diagnostics", "Collaboration/log/diagnostics/2026-12/bob--" + RETIRED + ".jsonl"],
  ["Split View's history", "Collaboration/log/explorer/2026-12/" + RETIRED + ".jsonl"],
  ["a second copy of its account file", accountOf("notify").replace(".json", " 2.json")],
]) test("a device that wrote " + what + " this week is not silent, however old its record is", async t => {
  const { removed } = await retired(t, { files: { [path]: ["{}\n", 3], [accountOf("workspace")]: [old => accountText("workspace", { main: [1, old] }), 200] } });
  assert.deepEqual(await removed(), []);
});

test("the position of a comment stays when the device that wrote it is silent", async t => {
  const { removed, disk } = await retired(t, { files: { [anchor]: ["{}\n", 200] } });
  assert.deepEqual(await removed(), [recordOf]);
  assert.equal(disk.exists(anchor), true);
});

test("a device whose file times cannot be read is not silent", async t => {
  const { removed, disk } = await retired(t);
  disk.faults.fail("stat", { path: recordOf, times: Infinity, code: "EACCES" });
  assert.deepEqual(await removed(), []);
});

test("a device record that Orbit cannot read counts as in use, for its own files and for those only old builds need", async t => {
  const files = { [accountOf("workspace")]: [old => accountText("workspace", { main: [1, old] }), 200] };
  const silent = await retired(t, { readable: false, files });
  assert.deepEqual(await silent.removed(), []);
  const recent = await retired(t, { readable: false, days: 2 });
  const { items } = await recent.clean(true), [wait] = items;
  assert.deepEqual([wait.action, wait.what, wait.devices], ["wait", "dead-index", ["bob (33333333, ?)"]]);
  assert.equal((await recent.clean(false)).removed.length, 0);
  assert.equal(recent.disk.exists(snapshot), true);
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
