import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const FILE = "Tools/obsidian/access.json";
const TEXT = '{ "enforce": true }';
const parse = text => { const value = JSON.parse(text); return value.schema === 2 ? null : value; };

function device(files = { [FILE]: TEXT }) {
  const program = createProgram({ files });
  const { clock, disk } = program;
  const adapter = createAdapter(disk, { clock });
  const module = program.source("orbit-core/storage/rule-file.js");
  return { ...module, clock, disk, adapter, faults: disk.faults, on: work => clock.until(work), read: options => clock.until(module.readRuleFile(adapter, FILE, parse, options)) };
}

function rulesOver(texts, { copy = null, older } = {}) {
  const { RuleFile, readRules, on } = device();
  const kept = [];
  const file = new RuleFile({
    read: use => readRules(async () => { const next = texts.shift(); if (next instanceof Error) throw next; return next; }, use),
    parse,
    keep: async text => { kept.push(text); },
    kept: async () => copy,
    older,
  });
  return { file, kept, load: () => on(file.load()) };
}

describe("orbit-core storage/rule-file: a file that cannot be read is not an empty file", () => {
  it("a file answers its value and a missing one says so, at once", async () => {
    const some = device(), none = device({ "a.md": "" });
    const at = some.clock.now();
    assert.deepEqual(await some.read(), { state: "ok", value: { enforce: true }, text: TEXT, error: null });
    assert.deepEqual(await none.read(), { state: "missing", value: null, text: null, error: null });
    assert.equal(some.clock.now(), at, "nothing waits");
  });

  it("a file that the disk refuses to open is unusable and never missing, whatever the reason", async () => {
    for (const code of ["EBUSY", "EACCES", "EPERM", "EIO", "EMFILE"]) {
      const box = device();
      box.faults.fail(/readFile|access/, { path: FILE, code, times: Infinity });
      const read = await box.read();
      assert.deepEqual([read.state, read.value, read.text, read.error.code], ["unusable", null, null, code]);
    }
  });

  it("an empty file, half a file and a format that this build does not know are unusable, and their text stays at hand", async () => {
    for (const text of ["", " \n", '{ "enforce": tr', '{ "schema": 2 }']) {
      const read = await device({ [FILE]: text }).read();
      assert.deepEqual([read.state, read.value, read.text], ["unusable", null, text], JSON.stringify(text));
      assert.ok(read.error instanceof Error || read.error?.message);
    }
  });

  it("a file that somebody is just replacing is looked at once more before the answer", async () => {
    const busy = device(), half = device({ [FILE]: "" }), gone = device({ "a.md": "" });
    busy.faults.fail("readFile", { path: FILE, code: "EBUSY" });
    assert.equal((await busy.read()).state, "ok");
    half.clock.setTimeout(() => half.disk.outside.write(FILE, TEXT), 50);
    assert.equal((await half.read()).state, "ok");
    gone.clock.setTimeout(() => gone.disk.outside.write(FILE, TEXT), 50);
    assert.equal((await gone.read({ had: true })).state, "ok", "a file that was there before is not believed to be gone at the first look");
    assert.equal((await device({ "a.md": "" }).read({ had: true })).state, "missing");
  });

  it("an adapter without error codes still tells a missing file from one that cannot be read", async () => {
    const { readRuleFile, on } = device();
    const plain = exists => ({ exists: async () => exists, read: async () => { throw new Error("File does not exist."); } });
    assert.equal((await on(readRuleFile(plain(false), FILE, parse))).state, "missing");
    assert.equal((await on(readRuleFile(plain(true), FILE, parse))).state, "unusable");
  });
});

describe("orbit-core storage/rule-file: the rules in force", () => {
  it("what was read last stays in force while the file cannot be used, and a file that is really gone ends the rules", async () => {
    const { load, kept } = rulesOver([TEXT, new Error("EBUSY"), "{ cut", '{ "enforce": false }', null, "{ cut"]);
    assert.deepEqual((await load()).value, { enforce: true });
    for (const reason of ["refused", "cut short"]) {
      const read = await load();
      assert.deepEqual([read.state, read.value, read.known], ["unusable", { enforce: true }, true], reason);
    }
    assert.deepEqual((await load()).value, { enforce: false });
    assert.deepEqual([(await load()).state, (await load()).value], ["missing", null], "no rules are in force after the file went away, and a damaged one brings none back");
    assert.deepEqual(kept, [TEXT, '{ "enforce": false }', null], "each version that could be used is kept once");
  });

  it("after a restart that cannot read the file the copy that this device kept is in force", async () => {
    const asked = [];
    const { load } = rulesOver([new Error("EIO")], { copy: { text: TEXT }, older: async () => { asked.push("history"); return null; } });
    assert.deepEqual(await load().then(read => [read.value, read.known]), [{ enforce: true }, true]);
    assert.deepEqual(asked, []);
    const gone = rulesOver([new Error("EIO")], { copy: { text: null } });
    assert.deepEqual(await gone.load().then(read => [read.value, read.known]), [null, true], "the copy says that there were no rules");
  });

  it("a damaged file gives every device the newest version that can be used, also one that this device never read, and asks the history once", async () => {
    let asked = 0;
    const older = async use => { asked += 1; return use('{ "enforce": "newest" }'); };
    const { load } = rulesOver([TEXT, "{ cut", "{ cut", "{ cut again"], { copy: { text: TEXT }, older });
    await load();
    for (const times of [1, 1, 2]) assert.deepEqual([(await load()).value, asked], [{ enforce: "newest" }, times]);
    const silent = rulesOver([TEXT, "{ cut", "{ cut"], { older: async () => { asked += 1; throw new Error("git log timed out"); } });
    await silent.load();
    for (const times of [3, 4]) assert.deepEqual([(await silent.load()).value, asked], [{ enforce: true }, times], "a history that cannot be read is asked again");
  });

  it("a device without a copy, or with a damaged one, takes the newest older version that can be used", async () => {
    for (const copy of [null, { text: "{ cut" }]) {
      const { load } = rulesOver([new Error("EIO")], { copy, older: async use => use(TEXT) });
      assert.deepEqual(await load().then(read => [read.value, read.known]), [{ enforce: true }, true]);
    }
    const never = rulesOver(["{ cut"], { older: async () => undefined }), gone = rulesOver(["{ cut"], { older: async () => null });
    assert.deepEqual(await never.load().then(read => [read.value, read.known]), [null, false], "no version can be used");
    assert.deepEqual(await gone.load().then(read => [read.value, read.known]), [null, true], "the version before was no file");
  });

  it("a device that can read neither the file nor its history says that it knows nothing, and asks again at the next load", async () => {
    let asked = 0;
    const { load } = rulesOver([new Error("EIO"), new Error("EIO")], { older: async use => { asked += 1; if (asked === 1) throw new Error("git log timed out"); return use(TEXT); } });
    assert.deepEqual(await load().then(read => [read.value, read.known]), [null, false]);
    assert.deepEqual(await load().then(read => [read.value, read.known]), [{ enforce: true }, true]);
  });

  it("loads run one after another, so a slow older read never replaces what a newer one found", async () => {
    const { RuleFile, readRules, on } = device();
    const answers = [], gate = {};
    gate.open = new Promise(resolve => { gate.release = resolve; });
    let first = true;
    const file = new RuleFile({ parse, read: use => readRules(async () => { if (first) { first = false; await gate.open; return TEXT; } return '{ "enforce": false }'; }, use) });
    const loads = [file.load(), file.load()].map(load => load.then(read => answers.push(read.value.enforce)));
    gate.release();
    await on(Promise.all(loads));
    assert.deepEqual([answers, file.last.value], [[true, false], { enforce: false }]);
  });
});
