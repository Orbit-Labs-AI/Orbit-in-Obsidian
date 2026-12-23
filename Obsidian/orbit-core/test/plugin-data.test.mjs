import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const DIR = ".obsidian/plugins/orbit-comments", FILE = `${DIR}/data.json`, COPY = /\/data\.unreadable-/;
const BROKEN = '{ "width": 340, "autoFold": fal';

function fixture(t, text = null) {
  const host = createObsidian({ files: text === null ? {} : { [FILE]: text } }), { app, clock, disk, notices, obsidian } = host;
  t.after(() => host.dispose());
  class Plugin extends obsidian.Plugin {
    _lastDataModifiedTime = 0;
    async loadData() {
      const data = await super.loadData();
      if (data) this._lastDataModifiedTime = await this.getModifiedTime();
      return data;
    }
    saveData(data) {
      this._lastDataModifiedTime = clock.now();
      return app.vault.writePluginData(DIR, data, { mtime: this._lastDataModifiedTime });
    }
  }
  const { source } = host.sandbox(), { configureI18n, t: translate } = source("orbit-core/runtime/i18n.js");
  configureI18n({ language: "zh-CN" });
  const { readPluginData, savePluginData } = source("orbit-core/runtime/plugin-data.js"), records = [];
  app.orbitDiagnostics = { push: record => records.push(record) };
  const plugin = new Plugin(app, { id: "orbit-comments", name: "Orbit Comments", dir: DIR });
  return {
    clock, disk, faults: disk.faults, plugin, records, translate,
    put: value => { clock.spend(1); disk.outside.write(FILE, value); },
    read: () => clock.until(readPluginData(plugin)),
    save: (data, options) => clock.until(savePluginData(plugin, data, options)),
    onDisk: (path = FILE) => disk.text(path),
    copies: () => disk.paths(DIR).filter(path => COPY.test(path)),
    writes: () => disk.log.filter(entry => entry.op === "writeFile").map(entry => (entry.path === FILE ? "write" : "copy")),
    notices: () => notices.map(notice => notice.messageEl.textContent),
  };
}

describe("orbit-core runtime/plugin-data: reading a plugin's settings", () => {
  it("a file gives its data and a missing one says so, at once and without a word", async t => {
    const some = fixture(t, '{ "width": 340 }'), none = fixture(t);
    const began = some.clock.now();
    assert.deepEqual(await some.read(), { state: "ok", data: { width: 340 } });
    assert.equal(some.plugin._lastDataModifiedTime, began);
    assert.deepEqual(await none.read(), { state: "missing", data: null });
    for (const each of [some, none]) {
      assert.equal(each.clock.now(), began);
      assert.deepEqual([each.notices(), each.records, each.writes()], [[], [], []]);
    }
  });

  it("a file that is just being written is read again after a moment, so half a file is not taken for a broken one", async t => {
    const box = fixture(t, "");
    box.faults.after("readFile", { path: FILE }, () => box.put('{ "width": 300 }'));
    assert.deepEqual(await box.read(), { state: "ok", data: { width: 300 } });
    assert.deepEqual([box.notices(), box.copies()], [[], []]);
  });

  it("a broken file is reported as unreadable, never as empty settings: it stays untouched, an exact copy is kept and the member reads where", async t => {
    const box = fixture(t, BROKEN), read = await box.read(), [copy] = box.copies();
    assert.deepEqual(read, { state: "unreadable", data: null, copy });
    assert.match(copy, /^\.obsidian\/plugins\/orbit-comments\/data\.unreadable-[0-9a-f]{12}\.json$/);
    assert.deepEqual([box.onDisk(), box.onDisk(copy)], [BROKEN, BROKEN]);
    assert.deepEqual(box.notices(), [`Orbit Comments：设置文件读不出来，继续使用现在的设置。原文件已另存为 ${copy}。`]);
    assert.deepEqual(box.records.map(record => [record.plugin, record.level, record.event, record.data.copy]), [["orbit-comments", "error", "settings.unreadable", copy]]);
  });

  it("the same broken file is copied and mentioned once, another broken content again", async t => {
    const box = fixture(t, BROKEN);
    for (let turn = 0; turn < 3; turn += 1) await box.read();
    assert.deepEqual([box.copies().length, box.notices().length, box.records.length], [1, 1, 1]);
    box.put("not json either");
    await box.read();
    assert.deepEqual([box.copies().length, box.notices().length], [2, 2]);
  });

  it("bytes that are no valid text are copied as they are", async t => {
    const bytes = Buffer.from([0x7b, 0xff, 0xfe, 0x00, 0x22]), box = fixture(t, bytes);
    const { copy } = await box.read();
    assert.deepEqual(box.disk.bytes(copy), bytes);
  });

  it("a file that cannot be opened, or whose copy cannot be written, is still unreadable, and the member reads that there is no copy", async t => {
    for (const [op, path, code] of [["readFile", FILE, "EBUSY"], ["writeFile", COPY, "ENOSPC"]]) {
      const box = fixture(t, BROKEN);
      box.faults.fail(op, { path, code, times: Infinity });
      assert.deepEqual(await box.read(), { state: "unreadable", data: null, copy: "" });
      assert.deepEqual(box.notices(), ["Orbit Comments：设置文件读不出来，也无法另存一份，继续使用现在的设置，不会改动这个文件。"]);
      assert.equal(box.onDisk(), BROKEN);
      box.faults.assertUsed();
    }
  });
});

describe("orbit-core runtime/plugin-data: saving a plugin's settings", () => {
  it("an explicit replacement writes only over the unreadable version the member saw", async t => {
    const box = fixture(t, BROKEN), { copy } = await box.read(), recover = () => "local";
    box.put('{ "width": 510 }');
    assert.equal(await box.save({ width: 200 }, { recover }), "changed");
    assert.equal(box.onDisk(), '{ "width": 510 }');
    box.put(BROKEN);
    const check = () => { throw new Error("No longer allowed"); };
    await assert.rejects(box.save({ width: 200 }, { recover, check }), /No longer allowed/);
    assert.equal(box.onDisk(), BROKEN);
    assert.equal(await box.save({ width: 200 }, { recover }), "saved");
    assert.equal(box.onDisk(copy), BROKEN);
  });

  it("the policy is checked again if the account changes while an unreadable file is retried", async t => {
    const box = fixture(t, BROKEN);
    let tries = 0;
    await assert.rejects(box.save({ width: 200 }, { recover: () => (++tries === 1 ? "local" : "sync") }), { code: "ORBIT_SETTINGS_NOT_SAVED" });
    assert.equal(tries, 2);
    assert.equal(box.onDisk(), BROKEN);
    assert.deepEqual(box.writes(), ["copy"]);
  });

  it("a save is checked on the disk, and an outside write right after it is still noticed by Obsidian", async t => {
    const box = fixture(t, '{ "width": 280 }');
    assert.equal(await box.save({ width: 340, folder: undefined }), "saved");
    assert.deepEqual(JSON.parse(box.onDisk()), { width: 340 });
    assert.equal(box.plugin._lastDataModifiedTime, await box.plugin.getModifiedTime(), "the mark is the save's own time, not one taken by reading");
    assert.deepEqual([box.notices(), box.records], [[], []]);
  });

  it("a write that Obsidian swallowed is an error, not a saved setting", async t => {
    const box = fixture(t, '{ "width": 280 }'), first = fixture(t);
    for (const each of [box, first]) each.faults.fail("writeFile", { path: FILE, code: "EACCES" });
    await assert.rejects(box.save({ width: 340 }), error => error.code === "ORBIT_SETTINGS_NOT_SAVED" && box.translate(error.message) === "设置没有保存：写不进设置文件。");
    assert.equal(box.onDisk(), '{ "width": 280 }');
    assert.deepEqual(box.records.map(record => [record.level, record.event]), [["error", "settings.not-saved"]]);
    await assert.rejects(first.save({ width: 340 }), { code: "ORBIT_SETTINGS_NOT_SAVED" });
    assert.equal(first.onDisk(), null);
  });

  it("a write that stops half-way, as on a full disk, is an error and puts the former settings back", async t => {
    const before = '{ "width": 280 }', box = fixture(t, before);
    box.faults.tear("writeFile", { path: FILE, keep: 9, code: "ENOSPC" });
    await assert.rejects(box.save({ width: 340 }), { code: "ORBIT_SETTINGS_NOT_SAVED" });
    assert.equal(box.onDisk(), before);
    assert.deepEqual(box.writes(), ["write", "write"]);
  });

  it("settings that another program wrote right after the save are not a failure: the caller is told to read them", async t => {
    const box = fixture(t, '{ "width": 280 }');
    box.faults.after("utimes", { path: FILE }, () => box.put('{ "width": 999 }'));
    assert.equal(await box.save({ width: 340 }), "changed");
    assert.equal(box.onDisk(), '{ "width": 999 }');
    assert.ok(box.plugin._lastDataModifiedTime < await box.plugin.getModifiedTime(), "Obsidian tells the plugin about it");
  });

  it("saving over a broken file keeps an exact copy first, and writes nothing when no copy can be kept", async t => {
    const box = fixture(t, BROKEN), full = fixture(t, BROKEN);
    assert.equal(await box.save({ width: 300 }), "saved");
    const [copy] = box.copies();
    assert.deepEqual([box.onDisk(copy), JSON.parse(box.onDisk())], [BROKEN, { width: 300 }]);
    assert.deepEqual(box.writes(), ["copy", "write"]);
    full.faults.fail("writeFile", { path: COPY, code: "ENOSPC", times: Infinity });
    await assert.rejects(full.save({ width: 300 }), error => full.translate(error.message) === "设置没有保存：原来的设置文件读不出来，也无法另存一份。");
    assert.equal(full.onDisk(), BROKEN);
  });

  it("two saves of one plugin run one after the other, and a failed one does not stop the next", async t => {
    const box = fixture(t, '{ "width": 1 }');
    box.faults.fail("writeFile", { path: FILE, code: "EACCES" });
    const results = await Promise.allSettled([2, 3, 4].map(width => box.save({ width })));
    assert.deepEqual(results.map(result => result.value ?? result.reason.code), ["ORBIT_SETTINGS_NOT_SAVED", "saved", "saved"]);
    assert.deepEqual(JSON.parse(box.onDisk()), { width: 4 });
  });

  it("settings that JSON cannot hold are refused before anything is written", async t => {
    const box = fixture(t, '{ "width": 280 }');
    for (const nothing of [undefined, () => {}]) await assert.rejects(box.save(nothing), TypeError);
    assert.deepEqual([box.onDisk(), box.writes()], ['{ "width": 280 }', []]);
  });
});
