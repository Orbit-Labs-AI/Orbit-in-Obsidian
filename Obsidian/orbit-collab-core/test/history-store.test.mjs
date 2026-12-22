import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sandbox = require("./load.cjs").createSandbox({});
const { HistoryStore, changeIn, entryOf, PACK_ROOT } = sandbox.require(require.resolve("../history-store.js"));
const { compactHistory } = sandbox.require(require.resolve("../history-compact.js"));
const { recordAt } = require("../../orbit-core/collab/store-layout.js");

const recordOf = (n, id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`) => ({
  schema: 1, id, observedBy: "alice", at: `2026-11-${String(10 + n).padStart(2, "0")}T00:00:00.000Z`, action: "task-update-intent", actor: "alice", taskId: "task-1", before: [], after: [], note: "",
});

function memoryAdapter(records) {
  const files = new Map(records.map(record => [recordAt("history", record.id, record.at), `${JSON.stringify(record)}\n`]));
  const listings = [];
  const folders = () => [...new Set([...files.keys()].map(path => path.slice(0, path.lastIndexOf("/"))))];
  return {
    files,
    listings,
    async write(path, text) { files.set(path, text); },
    async remove(path) { files.delete(path); },
    async exists(path) { return files.has(path) || folders().some(folder => folder === path || folder.startsWith(`${path}/`)); },
    async list(folder) {
      listings.push(folder);
      const inside = [...files.keys()].filter(path => path.startsWith(`${folder}/`));
      return {
        files: inside.filter(path => !path.slice(folder.length + 1).includes("/")),
        folders: [...new Set(inside.filter(path => path.slice(folder.length + 1).includes("/")).map(path => `${folder}/${path.slice(folder.length + 1).split("/")[0]}`))],
      };
    },
    async read(path) { if (!files.has(path)) throw new Error(`ENOENT: ${path}`); return files.get(path); },
  };
}

function observed(n, ids, from = "todo", to = "done", observedBy = "alice") {
  const side = status => ids.map(id => ({ id, values: { status } }));
  return { ...recordOf(n), at: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(), observedBy,
    action: "source-observation", actor: null, taskId: "", before: side(from), after: side(to), changes: "fields" };
}

describe("a history record without a store", () => {
  it("a compact copy can omit repeated items but cannot change the remaining observation or its observer", () => {
    const isolated = require("./load.cjs").createSandbox({});
    const { compactRecord, compactedFrom } = isolated.require(require.resolve("../history-record.js"));
    const record = observed(1, ["a", "b"]);
    record.before[0].values.title = record.after[0].values.title = "Unchanged";
    const copy = compactRecord(record);
    assert.equal(Object.hasOwn(copy.before[0].values, "title"), false);
    assert.equal(record.before[0].values.title, "Unchanged");
    assert.equal(compactedFrom(copy, record), true);
    const subset = observed(1, ["b"]);
    assert.equal(compactedFrom(subset, record), true);
    assert.equal(compactedFrom({ ...subset, observedBy: "bob" }, record), false);
    assert.equal(compactedFrom(observed(1, ["b"], "done", "todo"), record), false);
  });
});

describe("HistoryStore", () => {
  it("compaction keeps a task being checked, reopened and checked again but drops another observer's duplicate per item", async t => {
    const records = [observed(1, ["task", "other"]), observed(2, ["task"], "done", "todo"), observed(3, ["task", "other"], "todo", "done", "bob")];
    const store = new HistoryStore(memoryAdapter(records));
    t.after(() => store.dispose());
    const result = await compactHistory(store, { ignored: async () => false });
    assert.deepEqual((await store.query("task")).map(r => r.after[0].values.status), ["done", "todo", "done"]);
    assert.equal((await store.query("other")).length, 1);
    assert.deepEqual([result.removed, result.records.duplicateItems, result.records.duplicate], [3, 1, 0]);
  });

  it("compaction drops another observer's copy of a change within an hour and keeps one recorded later", async t => {
    const store = new HistoryStore(memoryAdapter([observed(0, ["soon", "late"]), observed(60, ["soon"], "todo", "done", "bob"), observed(61, ["late"], "todo", "done", "bob")]));
    t.after(() => store.dispose());
    await compactHistory(store, { ignored: async () => false });
    assert.deepEqual([(await store.query("soon")).length, (await store.query("late")).length], [1, 2]);
  });

  it("neither a packed change nor an explicit action can be skipped when deciding if an observation is a duplicate", async t => {
    const ids = ["packed", "explicit", "twice"];
    const action = { ...recordOf(2), at: observed(2, []).at, action: "task-update-completed", taskId: "explicit" };
    const store = new HistoryStore(memoryAdapter([observed(1, ids), action, observed(4, ids)]));
    t.after(() => store.dispose());
    await store.writePack("alice", [observed(3, ["packed"], "done", "todo")], observed(5, []).at);
    await compactHistory(store, { ignored: async () => false });
    assert.deepEqual(await Promise.all(ids.map(async id => (await store.query(id)).length)), [3, 3, 1]);
  });

  const explicit = (n, extra) => ({ ...observed(n, []), before: undefined, after: undefined, action: "source-edit-completed", actor: "bob", observedBy: "bob", ...extra });
  const done = (n, by) => observed(n, ["task"], "todo", "done", by), reopened = (n, by) => observed(n, ["task"], "done", "todo", by);
  for (const [what, records, expected] of [
    ["the account's newest record says the same", [done(1)], true],
    ["the account never recorded it, although a teammate did", [done(1, "bob")], false],
    ["teammates recorded the same after the account", [done(1), done(2, "bob"), done(3, "carol")], true],
    ["the account recorded the opposite since", [done(1), reopened(2)], false],
    ["only a teammate's device saw the task reopened since", [done(1), reopened(2, "bob")], false],
    ["a teammate's device saw it reopened and done again since", [done(1), reopened(2, "bob"), done(3, "bob")], true],
    ["the task was changed on the Board since", [done(1), explicit(2, { taskId: "task" })], false],
    ["it left with others in one step since", [done(1), explicit(2, { ids: ["other", "task"], action: "moved-to-archive" })], false],
    ["the change on the Board came before", [explicit(1, { taskId: "task" }), done(2)], true],
    ["another task was changed on the Board since", [done(1), explicit(2, { taskId: "other" })], true],
  ]) for (const packed of [false, true]) it(`${expected ? "leaves out" : "records"} an observed change when ${what}${packed ? " (in packs)" : ""}`, async t => {
    const adapter = memoryAdapter(packed ? [] : records), store = new HistoryStore(adapter);
    t.after(() => store.dispose());
    if (packed) for (const record of records) await store.writePack(record.observedBy, [JSON.parse(JSON.stringify(record))], record.at);
    const change = changeIn(done(9), "task");
    assert.deepEqual([...await store.repeated(new Map([["task", change], ["unknown", change]]), "alice")], expected ? ["task"] : []);
  });

  it("a question about many tasks reads each history file once", async t => {
    const tasks = Array.from({ length: 40 }, (_, n) => `task-${n}`), records = [observed(1, tasks), observed(2, tasks, "done", "todo", "bob"), observed(3, tasks, "todo", "done", "bob")];
    const adapter = memoryAdapter(records), store = new HistoryStore(adapter), read = adapter.read, reads = [];
    t.after(() => store.dispose());
    await store.query();
    adapter.read = path => { reads.push(path); return read(path); };
    const asked = new Map(tasks.map(id => [id, changeIn(records[0], id)]));
    assert.deepEqual([...await store.repeated(asked, "alice")], tasks);
    assert.deepEqual(reads.sort(), [...adapter.files.keys()].sort());
  });

  it("finds the repetition although a pull moves the record into a pack while the flush asks", async t => {
    const record = done(1), adapter = memoryAdapter([record]), store = new HistoryStore(adapter), packer = new HistoryStore(adapter), read = adapter.read;
    for (const one of [store, packer]) t.after(() => one.dispose());
    await store.query();
    adapter.read = async path => {
      adapter.read = read;
      await packer.writePack("alice", [JSON.parse(JSON.stringify(record))], record.at);
      await adapter.remove(path);
      return read(path);
    };
    assert.deepEqual([...await store.repeated(new Map([["task", changeIn(record, "task")]]), "alice")], ["task"]);
  });

  it("a record that cannot be read may have been another change, so the observation is recorded", async t => {
    const records = [done(1), reopened(2, "bob")], adapter = memoryAdapter(records), path = [...adapter.files.keys()][1], store = new HistoryStore(adapter);
    t.after(() => store.dispose());
    await store.query();
    adapter.files.set(path, adapter.files.get(path).slice(0, 80));
    assert.deepEqual([...await store.repeated(new Map([["task", changeIn(done(9), "task")]]), "alice")], []);
  });

  it("a busy loose file never makes a partial listing look current to queries, repeated or touched", async t => {
    const adapter = memoryAdapter([observed(2, ["new"]), observed(3, ["another"])]), store = new HistoryStore(adapter);
    t.after(() => store.dispose());
    const pack = await store.writePack("alice", [observed(1, ["old"])], observed(4, []).at);
    const fresh = new HistoryStore(adapter);
    t.after(() => fresh.dispose());
    const read = adapter.read, first = [...adapter.files.keys()][0];
    adapter.read = async p => {
      if (p === first) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      return read(p);
    };
    await assert.rejects(fresh.query(), /busy/);
    adapter.read = read;
    assert.deepEqual([...await fresh.repeated(new Map([["old", changeIn(pack.records[0], "old")]]), "alice")], ["old"]);
    assert.equal((await fresh.touched(["old"])).get("old"), pack.records[0].at);
    assert.equal((await fresh.query()).length, 3);
  });

  for (const type of ["loose", "listed", "index", "body"]) it(`a repeatedly unreadable ${type} file hides only its own history but cannot become an observation baseline`, async t => {
    const records = [1, 2, 3].map(n => observed(n, ["task"]));
    const packed = type === "index" || type === "body";
    const adapter = memoryAdapter(packed ? records.slice(0, 1) : records);
    const writer = new HistoryStore(adapter), reader = new HistoryStore(adapter);
    t.after(() => writer.dispose());
    t.after(() => reader.dispose());
    const pack = packed && (await writer.writePack("alice", records.slice(1), observed(4, []).at)).pack;
    const path = packed ? (type === "index" ? pack.file : pack.body) : [...adapter.files.keys()].at(-1);
    if (type === "listed") assert.equal((await reader.query("task")).length, 3);
    const read = adapter.read;
    let attempts = 0;
    adapter.read = async p => {
      if (p !== path) return read(p);
      attempts++;
      throw Object.assign(new Error("access denied"), { code: "EACCES" });
    };
    await assert.rejects(reader.query("task"), { code: "EACCES" });
    assert.deepEqual((await reader.query("task")).map(r => r.id), (packed ? [records[0]] : records.slice(0, 2).reverse()).map(r => r.id));
    assert.equal(attempts, 2);
    assert.ok(reader.problems.has(path));
    await assert.rejects(reader.repeated(new Map([["task", changeIn(records[0], "task")]]), "alice"), { code: "EACCES" });
    if (type !== "body") await assert.rejects(compactHistory(reader, { ignored: async () => false }), { code: "EACCES" });
    adapter.read = read;
    assert.equal((await reader.query("task")).length, 3);
    assert.equal(reader.problems.size, 0);
  });

  for (const type of ["loose", "index", "body"]) for (const named of [true, false]) {
    it(`a ${named ? "named change" : "pull"} retries a half-written ${type} and clears its warning`, async t => {
      const records = [observed(1, ["old"]), observed(2, ["old"])], adapter = memoryAdapter(type === "loose" ? records : []);
      const writer = new HistoryStore(adapter);
      t.after(() => writer.dispose());
      const pack = type === "loose" ? null : (await writer.writePack("alice", records, observed(3, []).at)).pack;
      const path = !pack ? [...adapter.files.keys()][0] : type === "index" ? pack.file : pack.body;
      const whole = adapter.files.get(path), read = adapter.read;
      let reads = 0;
      adapter.read = async p => { if (p === path) reads++; return read(p); };
      adapter.files.set(path, "{");
      const store = new HistoryStore(adapter);
      t.after(() => store.dispose());
      assert.equal((await store.query("old")).length, pack ? 0 : 1);
      assert.ok(store.problems.has(path));
      assert.equal(reads, 1, "a damaged pack is not read for each entry");
      adapter.files.set(path, whole);
      store.invalidate(named ? path : undefined);
      assert.equal((await store.query("old")).length, 2);
      assert.equal(store.problems.size, 0);
    });
  }

  it("a bad file is retried when its size changes even if the vault misses the change", async t => {
    const adapter = memoryAdapter([observed(1, ["task"])]), store = new HistoryStore(adapter);
    t.after(() => store.dispose());
    const path = [...adapter.files.keys()][0], whole = adapter.files.get(path);
    adapter.stat = async p => ({ mtime: 42, size: adapter.files.get(p).length });
    adapter.files.set(path, "{");
    assert.equal((await store.query()).length, 0);
    const listed = adapter.listings.length;
    await store.query();
    assert.equal(adapter.listings.length, listed);
    adapter.files.set(path, whole);
    assert.equal((await store.query()).length, 1);
    assert.equal(store.problems.size, 0);
  });

  it("a later query cannot start until a failed batch's remaining reads have settled", async t => {
    const { createGate } = await import("../../orbit-testkit/gate.mjs");
    const gate = createGate(), adapter = memoryAdapter([observed(1, ["one"]), observed(2, ["two"])]), store = new HistoryStore(adapter);
    t.after(() => store.dispose());
    const hold = gate.faults.hold("read", { nth: 2 }), read = adapter.read;
    gate.faults.fail("read", { code: "EBUSY" });
    adapter.read = p => gate.perform({ op: "read", path: p }, { whole: () => read(p) });
    const failed = assert.rejects(store.query(), { code: "EBUSY" });
    let done = false;
    const next = store.query().then(result => { done = true; return result; });
    await hold.reached;
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    const early = done;
    hold.release();
    await failed;
    assert.equal((await next).length, 2);
    assert.equal(early, false);
  });

  it("a pack index that was busy is retried even without an event", async t => {
    const adapter = memoryAdapter([]), writer = new HistoryStore(adapter), store = new HistoryStore(adapter);
    t.after(() => writer.dispose());
    t.after(() => store.dispose());
    const { pack } = await writer.writePack("alice", [observed(1, ["old"])], observed(3, []).at);
    const read = adapter.read;
    adapter.read = async p => {
      if (p === pack.file) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      return read(p);
    };
    await assert.rejects(store.repeated(new Map([["old", ""]]), "alice"), /busy/);
    adapter.read = read;
    assert.equal((await store.query("old")).length, 1);
    assert.equal(store.problems.size, 0);
  });

  it("answers a query from a recent listing that no vault event outdated", async () => {
    const adapter = memoryAdapter([recordOf(1), recordOf(2)]), store = new HistoryStore(adapter);
    assert.equal((await store.query("task-1")).length, 2);
    const listed = adapter.listings.length;
    assert.equal((await store.query("task-1")).length, 2);
    assert.equal(adapter.listings.length, listed);
  });

  it("lists the folders again for a query after a vault event names a record it does not know", async () => {
    const adapter = memoryAdapter([recordOf(1)]), store = new HistoryStore(adapter);
    await store.query("task-1");
    const arriving = recordOf(3);
    const path = recordAt("history", arriving.id, arriving.at);
    adapter.files.set(path, `${JSON.stringify(arriving)}\n`);
    store.invalidate(path);
    assert.equal((await store.query("task-1")).length, 2);
  });

  it("keeps its listing when a vault event names a record this device wrote, or its temporary file", async () => {
    const adapter = memoryAdapter([recordOf(1)]), store = new HistoryStore(adapter);
    await store.query("task-1");
    const own = recordOf(4), path = recordAt("history", own.id, own.at);
    adapter.files.set(path, `${JSON.stringify(own)}\n`);
    store.added(path, own);
    store.invalidate(`${path}.tmp`);
    store.invalidate(path);
    const listed = adapter.listings.length;
    assert.equal((await store.query("task-1")).length, 2);
    assert.equal(adapter.listings.length, listed);
    store.invalidate();
    await store.query("task-1");
    assert.ok(adapter.listings.length > listed);
  });

  it("answers from the disk when its listing names records that a pull moved into a pack, before any vault event", async () => {
    const records = [recordOf(1), recordOf(2)], adapter = memoryAdapter(records), store = new HistoryStore(adapter);
    assert.equal((await store.query("task-1")).length, 2);
    const id = "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f", at = "2026-12-20T00:00:00.000Z";
    const body = `${JSON.stringify({ schema: 1, id, observer: "alice", at, records })}\n`;
    adapter.files.set(`${PACK_ROOT}/${id}.json`, body);
    adapter.files.set(`${PACK_ROOT}/${id}.index.json`, `${JSON.stringify({ schema: 1, id, observer: "alice", at, entries: records.map(entryOf), count: records.length, bytes: Buffer.byteLength(body) })}\n`);
    for (const record of records) adapter.files.delete(recordAt("history", record.id, record.at));
    assert.deepEqual((await store.query("task-1")).map(record => record.id), records.map(record => record.id).reverse());
  });

  it("writes its cache again over the earlier file, although Obsidian's adapter refuses to rename onto an existing file", async () => {
    const adapter = memoryAdapter([recordOf(1)]), warnings = [];
    Object.assign(adapter, {
      async write(path, text) { adapter.files.set(path, text); },
      async remove(path) { adapter.files.delete(path); },
      async rename(from, to) {
        if (adapter.files.has(to)) throw new Error("Destination file already exists!");
        adapter.files.set(to, adapter.files.get(from));
        adapter.files.delete(from);
      },
    });
    const store = new HistoryStore(adapter, { cache: "cache/history-entries.json", logger: { warn: (event, data) => warnings.push([event, data]) } });
    await store.query("task-1");
    await store.saveCache();
    store.loose.set("extra.json", { ...entryOf(recordOf(2)), observedBy: "alice" });
    await store.saveCache();
    assert.deepEqual(warnings, []);
    assert.equal(Object.keys(JSON.parse(adapter.files.get("cache/history-entries.json")).entries).length, 2);
  });
});
