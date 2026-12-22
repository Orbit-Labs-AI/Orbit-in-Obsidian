"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { notifyHost, captureDelivery } = require("./helpers/notify.cjs");

const PLUGIN = ".obsidian/plugins/orbit-notify", DATA = PLUGIN + "/data.json", FOLDER = PLUGIN + "/delivery/device-1";
const STATE = FOLDER + "/state.json", CURSORS = FOLDER + "/cursors.json";
const SHA = "a".repeat(40), OTHER_SHA = "b".repeat(40), ROW = "c".repeat(64), MENTION = "d".repeat(64);
const INSTALLED_KEYS = ["actors", "enabled", "foldMinutes", "kinds", "previews", "schema", "threadFoldMinutes"];

const bucket = (extra = {}) => ({ receipts: { [ROW]: { status: "submitted", at: 1, until: 0 } }, folds: {}, cursor: { head: SHA, at: 5 }, inbox: [], rebaseline: false, feed: 2, recent: [], ...extra });
const installedData = (actors = { bob: bucket() }) => ({ schema: 3, enabled: true, previews: false, foldMinutes: 30, threadFoldMinutes: 5, kinds: { mention: true, comment: true, edit: true, decision: true, review: true, agent: true }, actors });

function installed(t, { data = installedData() } = {}) {
  const env = notifyHost(t, { files: data ? { [DATA]: JSON.stringify(data) } : {} }), { host, app, clock, source } = env, { disk } = host;
  const { DeliveryStore, deliveryFolder, ...names } = source("orbit-notify/src/delivery-store.js"), model = source("orbit-collab-core/notifications.js");
  const { readPluginData, savePluginData, UNREADABLE_RETRY_MS } = source("orbit-core/runtime/plugin-data.js");
  const plugin = new host.obsidian.Plugin(app, { id: "orbit-notify", dir: PLUGIN });
  const open = options => new DeliveryStore({
    folder: deliveryFolder({ basePath: disk.base, pluginDir: PLUGIN, device: "device-1" }), initial: model.initialState,
    async readData() { const { state, data: read } = await readPluginData(plugin); return state === "unreadable" ? undefined : read; },
    writeData: value => savePluginData(plugin, value), ...options,
  });
  const deliver = (store, state) => captureDelivery(t, env, { state, save: value => store.save(value), current: () => true }).delivery;
  return {
    ...model, ...names, DeliveryStore, deliveryFolder, UNREADABLE_RETRY_MS, clock, disk, open, deliver,
    async start(options) { const store = open(options); return deliver(store, await store.load()); },
    read: path => JSON.parse(disk.text(path)),
    written: (since = 0) => disk.log.slice(since).filter(entry => entry.op === "writeFile").map(entry => entry.path),
    kept: async () => (await open().load()).actors.bob,
  };
}

test("the first start after the update moves the delivery state out of data.json once: the device files first, then data.json keeps only the team preferences", async t => {
  const device = installed(t), { disk } = device, store = device.open(), state = await store.load();
  assert.deepEqual(state.actors.bob.cursor, { head: SHA, at: 5 });
  assert.deepEqual(disk.log.filter(entry => entry.write), [], "loading writes nothing");
  await device.deliver(store, state).settings({ foldMinutes: 30 });
  const order = disk.log.filter(({ op, path }) => op === "rename" || (op === "writeFile" && path === DATA)).map(entry => entry.to ?? entry.path);
  assert.deepEqual(order, [STATE, DATA], "the device file is in place before data.json loses its actors");
  assert.deepEqual(Object.keys(device.read(DATA)).sort(), INSTALLED_KEYS);
  assert.deepEqual(device.read(DATA).actors, {});
  const file = device.read(STATE);
  assert.equal(file.actors.bob.receipts[ROW].status, "submitted");
  assert.deepEqual(file.cursors.bob, { head: SHA, at: 5 });
  assert.equal(typeof file.moved, "string");
  const again = await device.kept();
  assert.deepEqual(again.receipts, state.actors.bob.receipts);
  assert.deepEqual(again.cursor, { head: SHA, at: 5 });
});

test("what data.json keeps after the move is a state the installed build reads: its seven keys and no actors", async t => {
  const device = installed(t);
  await (await device.start()).settings({ previews: true });
  const kept = device.read(DATA);
  assert.deepEqual(Object.keys(kept).sort(), INSTALLED_KEYS);
  assert.doesNotThrow(() => device.validateState({ ...kept, kinds: { ...kept.kinds, task: true } }));
  assert.doesNotThrow(() => device.migrateState(kept));
  assert.equal(kept.previews, true);
});

test("the device remembers a row's component IDs without changing the inbox format read by older builds", async t => {
  const device = installed(t), delivery = await device.start();
  const id = "1".repeat(64), parts = [id, "2".repeat(64)], mentionChange = "3".repeat(64);
  await delivery.ingest("bob", { rows: [{ id, kind: "mention", reason: "mention", parts, mentionChange }] });
  const [stored] = device.read(STATE).actors.bob.inbox;
  assert.ok(!("parts" in stored) && !("mentionChange" in stored));
  const [again] = (await device.kept()).inbox;
  assert.deepEqual(again.parts, parts);
  assert.equal(again.mentionChange, mentionChange);
  const editHeads = { [parts[1]]: SHA };
  await delivery.ingest("bob", { rows: [{ id: parts[1], kind: "edit", reason: "edited-your-page", editHeads }] });
  assert.ok(!device.read(STATE).actors.bob.inbox.some(row => row.editHeads));
  assert.deepEqual((await device.kept()).inbox.find(row => row.kind === "edit").editHeads, editHeads);
  let legacy;
  await new device.DeliveryStore({ writeData: async data => { legacy = data; } }).save(delivery.state);
  assert.deepEqual(legacy.actors.bob.inbox.find(row => row.id === id), stored);
  assert.ok(!legacy.actors.bob.inbox.some(row => row.editHeads));
});

test("a change of the cursor alone writes only the small cursors file, never data.json and never the large state file", async t => {
  const device = installed(t), delivery = await device.start();
  await delivery.settings({ foldMinutes: 30 });
  const before = device.disk.log.length;
  await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
  assert.deepEqual(device.written(before), [CURSORS + ".tmp"]);
  assert.deepEqual((await device.kept()).cursor, { head: OTHER_SHA, at: 9 });
});

test("a change of the team preferences writes data.json and leaves the device files alone", async t => {
  const device = installed(t), delivery = await device.start();
  await delivery.settings({ foldMinutes: 30 });
  const before = device.disk.log.length;
  await delivery.settings({ foldMinutes: 45 });
  assert.deepEqual(device.written(before), [DATA]);
  assert.equal(device.read(DATA).foldMinutes, 45);
});

test("a move that wrote the device files but not data.json reads the device files and empties data.json's actors at the next save", async t => {
  const device = installed(t), failed = [];
  const delivery = await device.start({ onStripFailed: error => failed.push(error.code) });
  device.disk.faults.fail("writeFile", { path: DATA, code: "ENOSPC" });
  await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
  assert.deepEqual(failed, ["ORBIT_SETTINGS_NOT_SAVED"]);
  assert.deepEqual(Object.keys(device.read(DATA).actors), ["bob"], "the failed strip keeps data.json as it was");
  const next = device.open(), state = await next.load();
  assert.deepEqual(state.actors.bob.cursor, { head: OTHER_SHA, at: 9 }, "the device files win over the older copy in data.json");
  await device.deliver(next, state).ingest("bob", { cursor: { head: SHA, at: 11 } });
  assert.deepEqual(device.read(DATA).actors, {});
});

test("actors that an older build wrote into data.json after the move are newer: they move again and win", async t => {
  const device = installed(t);
  await (await device.start()).settings({ foldMinutes: 30 });
  device.disk.outside.write(DATA, JSON.stringify(installedData({ bob: bucket({ cursor: { head: OTHER_SHA, at: 77 }, receipts: {} }) })));
  const next = device.open(), state = await next.load();
  assert.deepEqual(state.actors.bob.cursor, { head: OTHER_SHA, at: 77 });
  assert.deepEqual(state.actors.bob.receipts, {});
  await device.deliver(next, state).settings({ foldMinutes: 30 });
  assert.deepEqual(device.read(DATA).actors, {});
  assert.deepEqual(device.read(STATE).cursors.bob, { head: OTHER_SHA, at: 77 });
});

for (const file of [STATE, CURSORS]) test("a locked " + file.split("/").at(-1) + " is retried and can never replace this device's inbox through data.json", async t => {
  const device = installed(t), { disk, clock, UNREADABLE_RETRY_MS, UNREADABLE_STATE } = device, delivery = await device.start();
  await delivery.ingest("bob", { rows: [{ id: MENTION, kind: "mention", reason: "mention" }] });
  await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
  const before = disk.log.length, reads = () => disk.log.slice(before).filter(entry => entry.op === "readFile" && entry.path === file).length;
  const check = ({ cursor, inbox, receipts }) => assert.deepEqual([cursor.head, inbox[0].id, receipts[ROW].status], [OTHER_SHA, MENTION, "submitted"]);
  disk.faults.fail("readFile", { path: file, code: "EBUSY" });
  const start = device.kept();
  await clock.advance(UNREADABLE_RETRY_MS - 1);
  assert.equal(reads(), 1);
  await clock.advance(1);
  check(await start);
  assert.equal(reads(), 2);
  disk.faults.fail("readFile", { path: file, code: "EBUSY", times: Infinity });
  const locked = device.open();
  await assert.rejects(clock.until(locked.load()), error => {
    assert.deepEqual([error.code, error.file, error.cause.code], [UNREADABLE_STATE, disk.at(file), "EBUSY"]);
    return true;
  });
  await assert.rejects(locked.save(installedData({ bob: bucket({ inbox: [] }) })), { code: UNREADABLE_STATE });
  assert.deepEqual(disk.log.slice(before).filter(entry => entry.write), []);
  assert.deepEqual(device.read(DATA).actors, {});
  disk.faults.clear();
  check(await device.kept());
});

test("an unreadable state file fails closed: loading refuses, and nothing is written over it or over data.json", async t => {
  const device = installed(t), { disk, clock } = device;
  disk.outside.write(STATE, "{ not json");
  await assert.rejects(clock.until(device.open().load()), { code: device.UNREADABLE_STATE });
  assert.equal(disk.text(STATE), "{ not json");
  assert.deepEqual(disk.log.filter(entry => entry.write), []);
});

test("a device file is on the disk before it takes the place of the last one, so a power cut leaves the old state or the new one", async t => {
  const device = installed(t), { promises } = device.disk.fs, asked = [];
  const files = { ...promises,
    writeFile(target, text, options) { asked.push(["write", target, options?.flush === true]); return promises.writeFile(target, text, options); },
    rename(from, to) { asked.push(["rename", to]); return promises.rename(from, to); } };
  const delivery = await device.start({ files });
  await delivery.settings({ foldMinutes: 30 });
  await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
  assert.deepEqual(asked, [STATE, CURSORS].map(file => device.disk.at(file)).flatMap(file => [["write", file + ".tmp", true], ["rename", file]]));
});

test("a cursors file from before the state was lost does not take back the cursor of the state that was rebuilt", async t => {
  const device = installed(t, { data: null }), delivery = await device.start(), empty = [];
  await delivery.settings({ foldMinutes: 30 });
  for (let turn = 0; turn < 5; turn += 1) await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 20 + turn } });
  device.disk.outside.write(STATE, "");
  const rebuilt = await device.start({ onEmptyState: file => empty.push(file) });
  assert.deepEqual(empty, ["state.json"]);
  await rebuilt.ingest("bob", { rows: [{ id: MENTION, group: "g", kind: "edit", reason: "edited", at: 10, count: 1 }], quiet: true, cursor: { head: SHA, at: 40 } });
  assert.deepEqual((await device.kept()).cursor, { head: SHA, at: 40 });
});

test("a failed write of the device state rejects the save, keeps data.json as it is, and the next save writes again", async t => {
  const device = installed(t), { disk, clock } = device, store = device.open(), state = device.validateState(await store.load());
  disk.faults.fail("rename", { path: STATE, code: "EBUSY", times: Infinity });
  await assert.rejects(clock.until(store.save(state)), { code: "EBUSY" });
  assert.deepEqual(Object.keys(device.read(DATA).actors), ["bob"]);
  assert.equal(disk.exists(STATE + ".tmp"), false, "the temporary file is removed");
  disk.faults.clear();
  await store.save(state);
  assert.deepEqual(device.read(STATE).cursors.bob, { head: SHA, at: 5 });
  assert.deepEqual(device.read(DATA).actors, {});
});

test("a cursors file older than the state file is ignored; a newer one gives the cursor", async t => {
  const device = installed(t), delivery = await device.start();
  await delivery.settings({ foldMinutes: 30 });
  await delivery.ingest("bob", { cursor: { head: OTHER_SHA, at: 9 } });
  assert.deepEqual((await device.kept()).cursor, { head: OTHER_SHA, at: 9 }, "the newer cursors file gives the cursor");
  await delivery.ingest("bob", { rows: [{ id: MENTION, group: "g", kind: "edit", reason: "edited", at: 10, count: 1 }], quiet: true, cursor: { head: SHA, at: 12 } });
  assert.ok(device.read(STATE).seq > device.read(CURSORS).seq);
  assert.deepEqual((await device.kept()).cursor, { head: SHA, at: 12 }, "the older cursors file is ignored");
});

test("a device that keeps receipts in data.json refuses to start over an unreadable file", async t => {
  const device = installed(t);
  device.disk.outside.write(DATA, "{ not json");
  await assert.rejects(device.clock.until(device.open({ folder: "" }).load()), /Preserve data.json/);
  assert.equal(device.disk.text(DATA), "{ not json");
});

test("a device without a vault folder keeps the whole state in data.json, as the installed build does", async t => {
  const device = installed(t), folder = device.deliveryFolder({ basePath: "", pluginDir: PLUGIN, device: "device-1" });
  const store = device.open({ folder }), state = device.validateState(await store.load());
  await store.save({ ...state, foldMinutes: 45 });
  assert.deepEqual(device.written(), [DATA]);
  assert.deepEqual([device.read(DATA).foldMinutes, Object.keys(device.read(DATA).actors)], [45, ["bob"]]);
});

test("the delivery folder is per device under the plugin's folder, and refuses a device name that could leave it", t => {
  const { deliveryFolder } = installed(t), folderOf = device => deliveryFolder({ basePath: "/vault", pluginDir: PLUGIN, device });
  assert.equal(folderOf("abc-123"), "/vault/" + PLUGIN + "/delivery/abc-123");
  assert.equal(folderOf("../x"), "");
  assert.equal(folderOf(""), "");
});
