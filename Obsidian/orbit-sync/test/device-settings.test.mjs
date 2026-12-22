import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configApply, diskAdapter } from "./config-fixtures.mjs";

const FILE = ".obsidian/plugins/orbit-sync/device.json";
const off = { enabled: false, branch: "collab", upstream: "origin/collab", obsidianGit: { autoSaveInterval: 5 } };

function device(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-device-")), adapter = diskAdapter(root);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = { vault: { configDir: ".obsidian", adapter } };
  return { root, adapter, store: () => configApply.fileStore(app) };
}

test("a first install confirms that the device file is absent in one round of disk reads", async t => {
  const { adapter, store } = device(t);
  let reading = false, together = false;
  adapter.read = async () => {
    reading = true;
    await Promise.resolve();
    reading = false;
    throw Object.assign(new Error("missing"), { code: "ENOENT" });
  };
  adapter.exists = async () => { together = reading; return false; };
  assert.equal(await store().read(), null);
  assert.equal(together, true);
});

test("an interrupted change leaves the whole previous device file, including the timers and the opt-out", async t => {
  const { root, adapter, store } = device(t), file = path.join(root, FILE);
  await adapter.write(FILE, JSON.stringify(off));
  const write = fs.promises.writeFile;
  t.mock.method(fs.promises, "writeFile", async (p, bytes, opts) => {
    await write(p, String(bytes).slice(0, 12), opts);
    throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
  });
  await assert.rejects(store().write({ ...off, fetchSeconds: 45 }), { code: "ENOSPC" });
  assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify(off));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["device.json"]);
});

test("two writers change only their own device fields, in order, without losing a decision to stop", async t => {
  const { adapter, store } = device(t);
  await adapter.write(FILE, JSON.stringify({ ...off, enabled: true }));
  await Promise.all([store().write({ enabled: false }), store().write({ obsidianGit: null })]);
  assert.deepEqual(await store().read(), { ...off, obsidianGit: null });
});

test("the handoff to Obsidian Git never replaces unreadable settings with a fresh file", async t => {
  const { adapter, store } = device(t);
  await adapter.write(FILE, '{"enabled":');
  await assert.rejects(store().read(), /device\.json/);
  await assert.rejects(store().write({ obsidianGit: null }), /device\.json/);
  assert.equal(await adapter.read(FILE), '{"enabled":');
});

test("a choice over a damaged file never leaves this device without one, which would count as a first install", async t => {
  const { root, adapter, store } = device(t), folder = path.join(root, path.dirname(FILE)), read = name => fs.readFileSync(path.join(folder, name), "utf8");
  await adapter.write(FILE, '{"enabled":');
  const write = t.mock.method(fs.promises, "writeFile", async () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); });
  await assert.rejects(store().decide({ enabled: false }, off), { code: "ENOSPC" });
  write.mock.restore();
  assert.equal(read("device.json"), '{"enabled":');
  const { value, aside } = await store().decide({ enabled: false }, { ...off, branch: "" });
  assert.deepEqual([value, await store().read()], [{ ...off, branch: "" }, { ...off, branch: "" }]);
  assert.equal(await adapter.read(aside), '{"enabled":');
});

test("a choice keeps everything else that a readable device file says, and sets nothing aside", async t => {
  const { adapter, store } = device(t);
  await adapter.write(FILE, JSON.stringify(off));
  assert.deepEqual(await store().decide({ enabled: true }, {}), { value: { ...off, enabled: true }, aside: "" });
});

test("the device file is flushed to the disk before it takes its name, so a power cut leaves the old or the new one", async t => {
  const { root, store } = device(t), steps = [], { open, rename } = fs.promises, inRoot = file => path.relative(root, file).replace(/\.\d+\.[a-z0-9]+\.tmp$/, ".tmp");
  t.mock.method(fs.promises, "open", async (file, ...rest) => {
    const handle = await open(file, ...rest), { sync } = handle;
    handle.sync = async () => { steps.push(["flush", inRoot(file)]); return sync.call(handle); };
    return handle;
  });
  t.mock.method(fs.promises, "rename", async (from, to) => { steps.push(["rename", inRoot(from), inRoot(to)]); return rename(from, to); });
  await store().write({ enabled: false });
  assert.deepEqual(steps, [["flush", `${FILE}.tmp`], ["rename", `${FILE}.tmp`, FILE]]);
});
