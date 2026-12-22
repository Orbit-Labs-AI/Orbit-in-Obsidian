"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { DeliveryStore, deliveryFolder, DELIVERY_STATE_FILE, DELIVERY_CURSORS_FILE, UNREADABLE_STATE } = require("../src/delivery-store");
const { NotificationDelivery, initialState, validateState, migrateState } = require("../../orbit-collab-core/notifications");

const SHA = "a".repeat(40), OTHER_SHA = "b".repeat(40), ROW = "c".repeat(64);
const INSTALLED_KEYS = ["actors", "enabled", "foldMinutes", "kinds", "previews", "schema", "threadFoldMinutes"];

function bucket(extra = {}) {
  return { receipts: { [ROW]: { status: "submitted", at: 1, until: 0 } }, folds: {}, cursor: { head: SHA, at: 5 }, inbox: [], rebaseline: false, feed: 2, recent: [], ...extra };
}
function installedData(actors = { bob: bucket() }) {
  const state = initialState();
  return { ...state, kinds: { mention: true, comment: true, edit: true, decision: true, review: true, agent: true }, actors };
}
function countingFiles() {
  const calls = [];
  const files = {};
  for (const name of ["readFile", "writeFile", "rename", "mkdir", "rm"]) files[name] = async (...args) => { calls.push([name, path.basename(String(args[0]))]); return fs.promises[name](...args); };
  return { files, calls, writes: () => calls.filter(([name]) => name === "writeFile").map(([, file]) => file) };
}
function fixture({ data = installedData(), files } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-notify-delivery-"));
  const folder = path.join(root, "delivery", "device-1");
  const disk = { data: data === undefined ? null : JSON.parse(JSON.stringify(data)), dataWrites: 0, failData: false };
  const counting = files || countingFiles();
  const make = () => new DeliveryStore({ folder, files: counting.files, initial: initialState,
    readData: async () => (disk.data ? JSON.parse(JSON.stringify(disk.data)) : null),
    writeData: async value => { if (disk.failData) throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); disk.dataWrites++; counting.calls.push(["writeData", "data.json"]); disk.data = JSON.parse(JSON.stringify(value)); } });
  const read = name => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
  const cleanup = () => fs.rmSync(root, { recursive: true, force: true });
  return { root, folder, disk, counting, make, read, cleanup };
}
async function persist(store, state) {
  const delivery = new NotificationDelivery({ state, save: value => store.save(value), notify: () => ({ ok: true }), current: () => true });
  return delivery;
}

test("the first start after the update moves the delivery state out of data.json once: the device files first, then data.json keeps only the team preferences", async () => {
  const f = fixture();
  try {
    const store = f.make(), state = await store.load();
    assert.deepEqual(state.actors.bob.cursor, { head: SHA, at: 5 });
    assert.equal(f.counting.writes().length, 0, "loading writes nothing");
    const delivery = await persist(store, state);
    await delivery.settings({ foldMinutes: 30 });
    const order = f.counting.calls.filter(([name]) => name === "rename" || name === "writeData").map(([, file]) => file);
    assert.deepEqual(order, [`${DELIVERY_STATE_FILE}.tmp`, "data.json"], "the device file is in place before data.json loses its actors");
    assert.deepEqual(Object.keys(f.disk.data).sort(), INSTALLED_KEYS);
    assert.deepEqual(f.disk.data.actors, {});
    const file = f.read(DELIVERY_STATE_FILE);
    assert.equal(file.actors.bob.receipts[ROW].status, "submitted");
    assert.deepEqual(file.cursors.bob, { head: SHA, at: 5 });
    assert.equal(typeof file.moved, "string");
    const again = await f.make().load();
    assert.deepEqual(again.actors.bob.receipts, state.actors.bob.receipts);
    assert.deepEqual(again.actors.bob.cursor, { head: SHA, at: 5 });
  } finally { f.cleanup(); }
});

test("what data.json keeps after the move is a state the installed build reads: its seven keys and no actors", async () => {
  const f = fixture();
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    await delivery.settings({ previews: true });
    assert.deepEqual(Object.keys(f.disk.data).sort(), INSTALLED_KEYS);
    assert.doesNotThrow(() => validateState({ ...f.disk.data, kinds: { ...f.disk.data.kinds, task: true } }));
    assert.doesNotThrow(() => migrateState(f.disk.data));
    assert.equal(f.disk.data.previews, true);
  } finally { f.cleanup(); }
});

test("the device remembers a row's component IDs without changing the inbox format read by older builds", async () => {
  const f = fixture();
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    const id = "1".repeat(64), parts = [id, "2".repeat(64)], mentionChange = "3".repeat(64);
    await delivery.ingest("bob", { rows: [{ id, kind: "mention", reason: "mention", parts, mentionChange }] });
    const stored = f.read(DELIVERY_STATE_FILE).actors.bob.inbox[0];
    assert.ok(!("parts" in stored) && !("mentionChange" in stored));
    const again = (await f.make().load()).actors.bob.inbox[0];
    assert.deepEqual(again.parts, parts);
    assert.equal(again.mentionChange, mentionChange);
    const editHeads = { [parts[1]]: "a".repeat(40) };
    await delivery.ingest("bob", { rows: [{ id: parts[1], kind: "edit", reason: "edited-your-page", editHeads }] });
    assert.ok(!f.read(DELIVERY_STATE_FILE).actors.bob.inbox.some(r => r.editHeads));
    assert.deepEqual((await f.make().load()).actors.bob.inbox.find(r => r.kind === "edit").editHeads, editHeads);
    let legacy;
    const fallback = new DeliveryStore({ writeData: async data => { legacy = data; } });
    await fallback.save(delivery.state);
    assert.deepEqual(legacy.actors.bob.inbox.find(r => r.id === id), stored);
    assert.ok(!legacy.actors.bob.inbox.some(r => r.editHeads));
  } finally { f.cleanup(); }
});

test("a change of the cursor alone writes only the small cursors file, never data.json and never the large state file", async () => {
  const f = fixture();
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    await delivery.settings({ foldMinutes: 30 });
    const before = f.counting.writes().length, dataWrites = f.disk.dataWrites;
    await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
    assert.deepEqual(f.counting.writes().slice(before), [`${DELIVERY_CURSORS_FILE}.tmp`]);
    assert.equal(f.disk.dataWrites, dataWrites);
    const loaded = await f.make().load();
    assert.deepEqual(loaded.actors.bob.cursor, { head: OTHER_SHA, at: 9 });
  } finally { f.cleanup(); }
});

test("a change of the team preferences writes data.json and leaves the device files alone", async () => {
  const f = fixture();
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    await delivery.settings({ foldMinutes: 30 });
    const before = f.counting.writes().length;
    await delivery.settings({ foldMinutes: 45 });
    assert.equal(f.counting.writes().length, before);
    assert.equal(f.disk.data.foldMinutes, 45);
  } finally { f.cleanup(); }
});

test("a move that wrote the device files but not data.json reads the device files and empties data.json's actors at the next save", async () => {
  const f = fixture();
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    f.disk.failData = true;
    await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
    assert.equal(Object.keys(f.disk.data.actors).length, 1, "the failed strip keeps data.json as it was");
    f.disk.failData = false;
    const next = f.make(), state = await next.load();
    assert.deepEqual(state.actors.bob.cursor, { head: OTHER_SHA, at: 9 }, "the device files win over the older copy in data.json");
    const resumed = await persist(next, state);
    await resumed.ingest("bob", { cursor: { head: SHA, at: 11 } });
    assert.deepEqual(f.disk.data.actors, {});
  } finally { f.cleanup(); }
});

test("actors that an older build wrote into data.json after the move are newer: they move again and win", async () => {
  const f = fixture();
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    await delivery.settings({ foldMinutes: 30 });
    const written = bucket({ cursor: { head: OTHER_SHA, at: 77 }, receipts: {} });
    f.disk.data = installedData({ bob: written });
    const next = f.make(), state = await next.load();
    assert.deepEqual(state.actors.bob.cursor, { head: OTHER_SHA, at: 77 });
    assert.deepEqual(state.actors.bob.receipts, {});
    await (await persist(next, state)).settings({ foldMinutes: 30 });
    assert.deepEqual(f.disk.data.actors, {});
    assert.deepEqual(f.read(DELIVERY_STATE_FILE).cursors.bob, { head: OTHER_SHA, at: 77 });
  } finally { f.cleanup(); }
});

for (const name of [DELIVERY_STATE_FILE, DELIVERY_CURSORS_FILE]) {
  test(`a locked ${name} is retried and can never replace this device's inbox through data.json`, async t => {
    const { createClock } = await import("../../orbit-testkit/clock.mjs");
    const { UNREADABLE_RETRY_MS } = require("../../orbit-core/runtime/plugin-data");
    const f = fixture();
    t.after(f.cleanup);
    const old = f.make(), delivery = await persist(old, await old.load());
    await delivery.ingest("bob", { rows: [{ id: "d".repeat(64), kind: "mention", reason: "mention" }] });
    await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
    const before = f.counting.writes().length, writes = f.disk.dataWrites;
    const clock = createClock(), { readFile } = f.counting.files;
    clock.install(t);
    let blocked = 1, reads = 0;
    f.counting.files.readFile = async (file, encoding) => {
      if (path.basename(file) === name && ++reads <= blocked) throw Object.assign(new Error("locked"), { code: "EBUSY" });
      return readFile(file, encoding);
    };
    const check = state => {
      assert.equal(state.actors.bob?.cursor?.head, OTHER_SHA);
      assert.equal(state.actors.bob.inbox[0].id, "d".repeat(64));
      assert.equal(state.actors.bob.receipts[ROW].status, "submitted");
    };
    const start = f.make().load();
    await clock.advance(UNREADABLE_RETRY_MS - 1);
    assert.equal(reads, 1);
    await clock.advance(1);
    check(await start);
    assert.equal(reads, 2);
    blocked = Infinity;
    const locked = f.make(), refused = locked.load().catch(error => error);
    await clock.advance(UNREADABLE_RETRY_MS);
    const error = await refused;
    assert.equal(error.code, UNREADABLE_STATE);
    assert.equal(error.file, path.join(f.folder, name));
    assert.equal(error.cause.code, "EBUSY");
    await assert.rejects(locked.save(installedData({ bob: bucket({ inbox: [] }) })), { code: UNREADABLE_STATE });
    assert.equal(f.counting.writes().length, before);
    assert.equal(f.disk.dataWrites, writes);
    assert.deepEqual(f.disk.data.actors, {});
    blocked = 0;
    check(await f.make().load());
  });
}

test("an unreadable state file fails closed: loading refuses, and nothing is written over it or over data.json", async () => {
  const f = fixture();
  try {
    fs.mkdirSync(f.folder, { recursive: true });
    fs.writeFileSync(path.join(f.folder, DELIVERY_STATE_FILE), "{ not json", "utf8");
    const store = f.make();
    await assert.rejects(store.load(), error => error.code === UNREADABLE_STATE);
    assert.equal(fs.readFileSync(path.join(f.folder, DELIVERY_STATE_FILE), "utf8"), "{ not json");
    assert.equal(f.disk.dataWrites, 0);
  } finally { f.cleanup(); }
});

test("a device file is on the disk before it takes the place of the last one, so a power cut leaves the old state or the new one", async () => {
  const counting = countingFiles(), asked = [];
  const { writeFile, rename } = counting.files;
  counting.files.writeFile = async (target, text, options) => { asked.push(["write", path.basename(target), options?.flush === true]); return writeFile(target, text, options); };
  counting.files.rename = async (from, to) => { asked.push(["rename", path.basename(to)]); return rename(from, to); };
  const f = fixture({ files: counting });
  try {
    const delivery = await persist(f.make(), await f.make().load());
    await delivery.settings({ foldMinutes: 30 });
    await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
    assert.deepEqual(asked, [DELIVERY_STATE_FILE, DELIVERY_CURSORS_FILE].flatMap(name => [["write", `${name}.tmp`, true], ["rename", name]]));
  } finally { f.cleanup(); }
});

test("a cursors file from before the state was lost does not take back the cursor of the state that was rebuilt", async () => {
  const f = fixture({ data: null });
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    await delivery.settings({ foldMinutes: 30 });
    for (let turn = 0; turn < 5; turn += 1) await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 20 + turn } });
    fs.writeFileSync(path.join(f.folder, DELIVERY_STATE_FILE), "");
    const next = f.make(), empty = [];
    next.onEmptyState = file => empty.push(file);
    const rebuilt = await persist(next, await next.load());
    assert.deepEqual(empty, [DELIVERY_STATE_FILE]);
    await rebuilt.ingest("bob", { rows: [{ id: "d".repeat(64), group: "g", kind: "edit", reason: "edited", at: 10, count: 1 }], quiet: true, cursor: { head: SHA, at: 40 } });
    assert.deepEqual((await f.make().load()).actors.bob.cursor, { head: SHA, at: 40 });
  } finally { f.cleanup(); }
});

test("a failed write of the device state rejects the save, keeps data.json as it is, and the next save writes again", async () => {
  const counting = countingFiles();
  let fail = true;
  const rename = counting.files.rename;
  counting.files.rename = async (...args) => { if (fail) throw Object.assign(new Error("busy"), { code: "EBUSY" }); return rename(...args); };
  const f = fixture({ files: counting });
  try {
    const store = f.make(), state = await store.load();
    await assert.rejects(store.save(validateState(state)), /busy/);
    assert.equal(Object.keys(f.disk.data.actors).length, 1);
    assert.equal(fs.existsSync(path.join(f.folder, `${DELIVERY_STATE_FILE}.tmp`)), false, "the temporary file is removed");
    fail = false;
    await store.save(validateState(state));
    assert.deepEqual(f.read(DELIVERY_STATE_FILE).cursors.bob, { head: SHA, at: 5 });
    assert.deepEqual(f.disk.data.actors, {});
  } finally { f.cleanup(); }
});

test("a cursors file older than the state file is ignored; a newer one gives the cursor", async () => {
  const f = fixture();
  try {
    const store = f.make(), delivery = await persist(store, await store.load());
    await delivery.settings({ foldMinutes: 30 });
    await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
    assert.deepEqual((await f.make().load()).actors.bob.cursor, { head: OTHER_SHA, at: 9 }, "the newer cursors file gives the cursor");
    await delivery.ingest("bob", { rows: [{ id: "d".repeat(64), group: "g", kind: "edit", reason: "edited", at: 10, count: 1 }], quiet: true, cursor: { head: SHA, at: 12 } });
    const stateFile = f.read(DELIVERY_STATE_FILE), cursorsFile = f.read(DELIVERY_CURSORS_FILE);
    assert.ok(stateFile.seq > cursorsFile.seq);
    assert.deepEqual((await f.make().load()).actors.bob.cursor, { head: SHA, at: 12 }, "the older cursors file is ignored");
  } finally { f.cleanup(); }
});

test("a device that keeps receipts in data.json refuses to start over an unreadable file", async () => {
  const store = new DeliveryStore({ readData: async () => undefined, initial: initialState });
  await assert.rejects(store.load(), /Preserve data.json/);
});

test("a device without a vault folder keeps the whole state in data.json, as the installed build does", async () => {
  const writes = [];
  const store = new DeliveryStore({ folder: deliveryFolder({ basePath: "", pluginDir: ".obsidian/plugins/orbit-notify", device: "device-1" }), initial: initialState,
    readData: async () => installedData(), writeData: async value => { writes.push(value); } });
  const state = await store.load();
  await store.save(validateState(state));
  assert.equal(writes.length, 1);
  assert.equal(Object.keys(writes[0].actors).length, 1);
});

test("the delivery folder is per device under the plugin's folder, and refuses a device name that could leave it", () => {
  assert.equal(deliveryFolder({ basePath: "/vault", pluginDir: ".obsidian/plugins/orbit-notify", device: "abc-123" }), path.join("/vault", ".obsidian", "plugins", "orbit-notify", "delivery", "abc-123"));
  assert.equal(deliveryFolder({ basePath: "/vault", pluginDir: ".obsidian/plugins/orbit-notify", device: "../x" }), "");
  assert.equal(deliveryFolder({ basePath: "/vault", pluginDir: ".obsidian/plugins/orbit-notify", device: "" }), "");
});
