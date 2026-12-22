import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");

const DIR = ".obsidian/plugins/orbit-comments", FILE = `${DIR}/data.json`;
const BROKEN = '{ "width": 340, "autoFold": fal';
const errno = code => Object.assign(new Error(`${code}: failed, open '${FILE}'`), { code, errno: -1, syscall: "open" });

function fixture(text = null) {
  const files = new Map(), records = [], notices = [], hooks = {}, log = [];
  let clock = 1000;
  const put = (file, value, mtime = ++clock) => files.set(file, { bytes: Buffer.from(value), mtime });
  if (text !== null) put(FILE, text);
  const open = file => { hooks.read?.(file); if (!files.has(file)) throw errno("ENOENT"); return files.get(file).bytes; };
  const adapter = {
    async read(file) { return open(file).toString("utf8"); },
    async readBinary(file) { const bytes = open(file); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length); },
    async exists(file) { return files.has(file); },
    async stat(file) { return files.has(file) ? { mtime: files.get(file).mtime } : null; },
    async write(file, value, options) { log.push(["write", file]); if (hooks.write) { await hooks.write(file, value, options); return; } put(file, value, options?.mtime); },
    async writeBinary(file, value) { log.push(["copy", file]); hooks.copy?.(file); put(file, Buffer.from(value)); },
  };
  const vault = {
    configDir: ".obsidian", adapter,
    async readPluginData(dir) { try { return JSON.parse(await adapter.read(`${dir}/data.json`)); } catch (error) { if (error.code === "ENOENT") return null; return undefined; } },
    async writePluginData(dir, data, options) { try { await adapter.write(`${dir}/data.json`, JSON.stringify(data, undefined, 2), options); } catch {} },
  };
  const plugin = {
    app: { vault, orbitDiagnostics: { push: record => records.push(record) } },
    manifest: { id: "orbit-comments", name: "Orbit Comments", dir: DIR }, _lastDataModifiedTime: 0, onExternalSettingsChange() {},
    async getModifiedTime() { return files.get(FILE)?.mtime ?? 0; },
    async loadData() { const data = await vault.readPluginData(this.manifest.dir); if (data) this._lastDataModifiedTime = await this.getModifiedTime(); return data; },
    async saveData(data) { const at = ++clock; this._lastDataModifiedTime = at; return vault.writePluginData(this.manifest.dir, data, { mtime: at }); },
  };
  const box = createSandbox({ Notice: class { constructor(message) { notices.push(message); } } });
  box.require(path.join(core, "runtime/i18n.js")).configureI18n({ language: "zh-CN" });
  const { t } = box.require(path.join(core, "runtime/i18n.js"));
  const onDisk = (file = FILE) => files.get(file)?.bytes.toString("utf8") ?? null;
  const copies = () => [...files.keys()].filter(file => file !== FILE);
  return { ...box.require(path.join(core, "runtime/plugin-data.js")), t, plugin, adapter, files, records, notices, hooks, log, put, onDisk, copies };
}

async function waitingOut(work) {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let done = false;
    const result = work().finally(() => { done = true; });
    result.catch(() => {});
    for (let turn = 0; turn < 60 && !done; turn += 1) { await new Promise(resolve => setImmediate(resolve)); mock.timers.tick(50); }
    return await result;
  } finally { mock.timers.reset(); }
}

describe("orbit-core runtime/plugin-data: reading a plugin's settings", () => {
  it("a file gives its data and a missing one says so, at once and without a word", async () => {
    const some = fixture('{ "width": 340 }'), none = fixture();
    assert.deepEqual(await some.readPluginData(some.plugin), { state: "ok", data: { width: 340 } });
    assert.equal(some.plugin._lastDataModifiedTime, 1001);
    assert.deepEqual(await none.readPluginData(none.plugin), { state: "missing", data: null });
    for (const each of [some, none]) assert.deepEqual([each.notices, each.records, each.log], [[], [], []]);
  });

  it("a file that is just being written is read again after a moment, so half a file is not taken for a broken one", async () => {
    const box = fixture("");
    setImmediate(() => box.put(FILE, '{ "width": 300 }'));
    assert.deepEqual(await waitingOut(() => box.readPluginData(box.plugin)), { state: "ok", data: { width: 300 } });
    assert.deepEqual([box.notices, box.copies()], [[], []]);
  });

  it("a broken file is reported as unreadable, never as empty settings: it stays untouched, an exact copy is kept and the member reads where", async () => {
    const box = fixture(BROKEN);
    const read = await waitingOut(() => box.readPluginData(box.plugin));
    const [copy] = box.copies();
    assert.deepEqual(read, { state: "unreadable", data: null, copy });
    assert.match(copy, /^\.obsidian\/plugins\/orbit-comments\/data\.unreadable-[0-9a-f]{12}\.json$/);
    assert.deepEqual([box.onDisk(), box.onDisk(copy)], [BROKEN, BROKEN]);
    assert.deepEqual(box.notices, [`Orbit Comments：设置文件读不出来，继续使用现在的设置。原文件已另存为 ${copy}。`]);
    assert.deepEqual(box.records.map(record => [record.plugin, record.level, record.event, record.data.copy]), [["orbit-comments", "error", "settings.unreadable", copy]]);
  });

  it("the same broken file is copied and mentioned once, another broken content again", async () => {
    const box = fixture(BROKEN);
    for (let turn = 0; turn < 3; turn += 1) await waitingOut(() => box.readPluginData(box.plugin));
    assert.deepEqual([box.copies().length, box.notices.length, box.records.length], [1, 1, 1]);
    box.put(FILE, "not json either");
    await waitingOut(() => box.readPluginData(box.plugin));
    assert.deepEqual([box.copies().length, box.notices.length], [2, 2]);
  });

  it("bytes that are no valid text are copied as they are", async () => {
    const box = fixture(), bytes = Buffer.from([0x7b, 0xff, 0xfe, 0x00, 0x22]);
    box.files.set(FILE, { bytes, mtime: 5 });
    const { copy } = await waitingOut(() => box.readPluginData(box.plugin));
    assert.deepEqual(box.files.get(copy).bytes, bytes);
  });

  it("a file that cannot be opened, or whose copy cannot be written, is still unreadable, and the member reads that there is no copy", async () => {
    for (const hook of [{ read: () => { throw errno("EBUSY"); } }, { copy: () => { throw errno("ENOSPC"); } }]) {
      const box = fixture(BROKEN);
      Object.assign(box.hooks, hook);
      assert.deepEqual(await waitingOut(() => box.readPluginData(box.plugin)), { state: "unreadable", data: null, copy: "" });
      assert.deepEqual(box.notices, ["Orbit Comments：设置文件读不出来，也无法另存一份，继续使用现在的设置，不会改动这个文件。"]);
      assert.equal(box.files.get(FILE).bytes.toString(), BROKEN);
    }
  });
});

describe("orbit-core runtime/plugin-data: saving a plugin's settings", () => {
  it("an explicit replacement writes only over the unreadable version the member saw", async () => {
    const box = fixture(BROKEN);
    const { copy } = await waitingOut(() => box.readPluginData(box.plugin));
    const recover = () => "local";
    box.put(FILE, '{ "width": 510 }');
    assert.equal(await box.savePluginData(box.plugin, { width: 200 }, { recover }), "changed");
    assert.equal(box.onDisk(), '{ "width": 510 }');
    box.put(FILE, BROKEN);
    const check = () => { throw new Error("No longer allowed"); };
    await assert.rejects(waitingOut(() => box.savePluginData(box.plugin, { width: 200 }, { recover, check })), /No longer allowed/);
    assert.equal(box.onDisk(), BROKEN);
    assert.equal(await waitingOut(() => box.savePluginData(box.plugin, { width: 200 }, { recover })), "saved");
    assert.equal(box.onDisk(copy), BROKEN);
  });

  it("the policy is checked again if the account changes while an unreadable file is retried", async () => {
    const box = fixture(BROKEN);
    let tries = 0;
    const recover = () => ++tries === 1 ? "local" : "sync";
    await assert.rejects(waitingOut(() => box.savePluginData(box.plugin, { width: 200 }, { recover })), { code: "ORBIT_SETTINGS_NOT_SAVED" });
    assert.equal(tries, 2);
    assert.equal(box.onDisk(), BROKEN);
    assert.equal(box.log.some(([action]) => action === "write"), false);
  });

  it("a save is checked on the disk, and an outside write right after it is still noticed by Obsidian", async () => {
    const box = fixture('{ "width": 280 }');
    assert.equal(await box.savePluginData(box.plugin, { width: 340, folder: undefined }), "saved");
    assert.deepEqual(JSON.parse(box.onDisk()), { width: 340 });
    const marked = box.plugin._lastDataModifiedTime;
    assert.equal(marked, box.files.get(FILE).mtime, "the mark is the save's own time, not one taken by reading");
    assert.deepEqual([box.notices, box.records], [[], []]);
  });

  it("a write that Obsidian swallowed is an error, not a saved setting", async () => {
    const box = fixture('{ "width": 280 }');
    box.hooks.write = async () => { throw errno("EACCES"); };
    await assert.rejects(box.savePluginData(box.plugin, { width: 340 }), error => error.code === "ORBIT_SETTINGS_NOT_SAVED" && box.t(error.message) === "设置没有保存：写不进设置文件。");
    assert.equal(box.onDisk(), '{ "width": 280 }');
    assert.deepEqual(box.records.map(record => [record.level, record.event]), [["error", "settings.not-saved"]]);
    const first = fixture();
    first.hooks.write = async () => { throw errno("EACCES"); };
    await assert.rejects(first.savePluginData(first.plugin, { width: 340 }), { code: "ORBIT_SETTINGS_NOT_SAVED" });
  });

  it("a write that stops half-way, as on a full disk, is an error and puts the former settings back", async () => {
    const before = '{ "width": 280 }', box = fixture(before);
    let writes = 0;
    box.hooks.write = async (file, value, options) => { writes += 1; if (writes === 1) { box.put(file, value.slice(0, 9), options?.mtime); throw errno("ENOSPC"); } box.put(file, value, options?.mtime); };
    await assert.rejects(box.savePluginData(box.plugin, { width: 340 }), { code: "ORBIT_SETTINGS_NOT_SAVED" });
    assert.equal(box.onDisk(), before);
  });

  it("settings that another program wrote right after the save are not a failure: the caller is told to read them", async () => {
    const box = fixture('{ "width": 280 }');
    box.hooks.write = async (file, value, options) => { box.put(file, value, options?.mtime); box.put(file, '{ "width": 999 }'); };
    assert.equal(await box.savePluginData(box.plugin, { width: 340 }), "changed");
    assert.equal(box.onDisk(), '{ "width": 999 }');
    assert.ok(box.plugin._lastDataModifiedTime < box.files.get(FILE).mtime, "Obsidian tells the plugin about it");
  });

  it("saving over a broken file keeps an exact copy first, and writes nothing when no copy can be kept", async () => {
    const box = fixture(BROKEN);
    assert.equal(await waitingOut(() => box.savePluginData(box.plugin, { width: 300 })), "saved");
    const [copy] = box.copies();
    assert.deepEqual([box.onDisk(copy), JSON.parse(box.onDisk())], [BROKEN, { width: 300 }]);
    assert.deepEqual(box.log.map(entry => entry[0]), ["copy", "write"]);
    const full = fixture(BROKEN);
    full.hooks.copy = () => { throw errno("ENOSPC"); };
    await assert.rejects(waitingOut(() => full.savePluginData(full.plugin, { width: 300 })), error => full.t(error.message) === "设置没有保存：原来的设置文件读不出来，也无法另存一份。");
    assert.equal(full.onDisk(), BROKEN);
  });

  it("two saves of one plugin run one after the other, and a failed one does not stop the next", async () => {
    const box = fixture('{ "width": 1 }');
    let writes = 0;
    box.hooks.write = async (file, value, options) => { writes += 1; await new Promise(resolve => setImmediate(resolve)); if (writes === 1) throw errno("EACCES"); box.put(file, value, options?.mtime); };
    const results = await Promise.allSettled([box.savePluginData(box.plugin, { width: 2 }), box.savePluginData(box.plugin, { width: 3 }), box.savePluginData(box.plugin, { width: 4 })]);
    assert.deepEqual(results.map(result => result.value ?? result.reason.code), ["ORBIT_SETTINGS_NOT_SAVED", "saved", "saved"]);
    assert.deepEqual(JSON.parse(box.onDisk()), { width: 4 });
  });

  it("settings that JSON cannot hold are refused before anything is written", async () => {
    const box = fixture('{ "width": 280 }');
    for (const nothing of [undefined, () => {}]) await assert.rejects(box.savePluginData(box.plugin, nothing), TypeError);
    assert.deepEqual([box.onDisk(), box.log], ['{ "width": 280 }', []]);
  });
});
