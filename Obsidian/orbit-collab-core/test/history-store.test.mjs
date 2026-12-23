import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const line = value => `${JSON.stringify(value)}\n`;
const copyOf = value => JSON.parse(JSON.stringify(value));
const recordOf = (n, id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`) => ({
  schema: 1, id, observedBy: "alice", at: `2026-11-${String(10 + n).padStart(2, "0")}T00:00:00.000Z`, action: "task-update-intent", actor: "alice", taskId: "task-1", before: [], after: [], note: "",
});

function observed(n, ids, from = "todo", to = "done", observedBy = "alice") {
  const side = status => ids.map(id => ({ id, values: { status } }));
  return { ...recordOf(n), at: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(), observedBy,
    action: "source-observation", actor: null, taskId: "", before: side(from), after: side(to), changes: "fields" };
}

function history(t, records = []) {
  const program = createProgram(), { clock, disk } = program, adapter = createAdapter(disk, { clock }), opened = [];
  const layout = program.source("orbit-core/collab/store-layout.js");
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const { HistoryStore, changeIn, entryOf, PACK_ROOT } = program.source("orbit-collab-core/history-store.js"), { compactHistory } = program.source("orbit-collab-core/history-compact.js");
  const pathOf = record => layout.recordAt("history", record.id, record.at), met = (op, path) => disk.log.filter(entry => entry.op === op && (path === undefined || entry.path === path)).length;
  disk.outside.mkdir(PACK_ROOT);
  for (const record of records) disk.outside.write(pathOf(record), line(record));
  t.after(async () => {
    for (const store of opened) await store.dispose();
    disk.dispose();
  });
  return {
    clock, disk, pathOf, changeIn, entryOf, PACK_ROOT,
    paths: records.map(pathOf),
    listings: () => met("readdir"),
    reads: path => met("readFile", path),
    put: record => disk.outside.write(pathOf(record), line(record)),
    open: options => opened[opened.push(new HistoryStore(adapter, options)) - 1],
    elsewhere: () => opened[opened.push(new HistoryStore(createAdapter(disk, { clock }))) - 1],
    compact: store => compactHistory(store, { ignored: async () => false }),
    change: (id, record) => new Map([[id, changeIn(record, id)]]),
  };
}

it("a compact copy of a history record can omit repeated items but cannot change the remaining observation or its observer", () => {
  const { compactRecord, compactedFrom } = loader.createSandbox({}).source("orbit-collab-core/history-record.js"), record = observed(1, ["a", "b"]), subset = observed(1, ["b"]);
  record.before[0].values.title = record.after[0].values.title = "Unchanged";
  const copy = compactRecord(record);
  assert.equal(Object.hasOwn(copy.before[0].values, "title"), false);
  assert.equal(record.before[0].values.title, "Unchanged");
  assert.equal(compactedFrom(copy, record), true);
  assert.equal(compactedFrom(subset, record), true);
  assert.equal(compactedFrom({ ...subset, observedBy: "bob" }, record), false);
  assert.equal(compactedFrom(observed(1, ["b"], "done", "todo"), record), false);
});

describe("the history of observed changes", () => {
  it("compaction keeps a task being checked, reopened and checked again but drops another observer's duplicate per item", async t => {
    const h = history(t, [observed(1, ["task", "other"]), observed(2, ["task"], "done", "todo"), observed(3, ["task", "other"], "todo", "done", "bob")]), store = h.open();
    const result = await h.compact(store);
    assert.deepEqual((await store.query("task")).map(record => record.after[0].values.status), ["done", "todo", "done"]);
    assert.equal((await store.query("other")).length, 1);
    assert.deepEqual([result.removed, result.records.duplicateItems, result.records.duplicate], [3, 1, 0]);
  });

  it("compaction drops another observer's copy of a change within an hour and keeps one recorded later", async t => {
    const h = history(t, [observed(0, ["soon", "late"]), observed(60, ["soon"], "todo", "done", "bob"), observed(61, ["late"], "todo", "done", "bob")]), store = h.open();
    await h.compact(store);
    assert.deepEqual([(await store.query("soon")).length, (await store.query("late")).length], [1, 2]);
  });

  it("neither a packed change nor an explicit action can be skipped when deciding if an observation is a duplicate", async t => {
    const ids = ["packed", "explicit", "twice"], action = { ...recordOf(2), at: observed(2, []).at, action: "task-update-completed", taskId: "explicit" };
    const h = history(t, [observed(1, ids), action, observed(4, ids)]), store = h.open();
    await store.writePack("alice", [observed(3, ["packed"], "done", "todo")], observed(5, []).at);
    await h.compact(store);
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
    const h = history(t, packed ? [] : records), store = h.open(), change = h.changeIn(done(9), "task");
    if (packed) for (const record of records) await store.writePack(record.observedBy, [copyOf(record)], record.at);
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
    const record = done(1), h = history(t, [record]), [path] = h.paths, store = h.open(), packer = h.elsewhere();
    await store.query();
    h.disk.faults.before("readFile", { path }, async () => {
      await packer.writePack("alice", [copyOf(record)], record.at);
      h.disk.outside.remove(path);
    });
    assert.deepEqual([...await store.repeated(h.change("task", record), "alice")], ["task"]);
  });

  it("a record that cannot be read may have been another change, so the observation is recorded", async t => {
    const h = history(t, [done(1), reopened(2, "bob")]), store = h.open(), path = h.paths[1];
    await store.query();
    h.disk.outside.write(path, h.disk.text(path).slice(0, 80));
    assert.deepEqual([...await store.repeated(h.change("task", done(9)), "alice")], []);
  });

  it("a busy loose file never makes a partial listing look current to queries, repeated or touched", async t => {
    const h = history(t, [observed(2, ["new"]), observed(3, ["another"])]), pack = await h.open().writePack("alice", [observed(1, ["old"])], observed(4, []).at), fresh = h.open();
    h.disk.faults.fail("readFile", { path: h.paths[0], code: "EBUSY" });
    await assert.rejects(fresh.query(), { code: "EBUSY" });
    assert.deepEqual([...await fresh.repeated(h.change("old", pack.records[0]), "alice")], ["old"]);
    assert.equal((await fresh.touched(["old"])).get("old"), pack.records[0].at);
    assert.equal((await fresh.query()).length, 3);
  });

  for (const type of ["loose", "listed", "index", "body"]) it(`a repeatedly unreadable ${type} file hides only its own history but cannot become an observation baseline`, async t => {
    const records = [1, 2, 3].map(n => observed(n, ["task"])), isPacked = type === "index" || type === "body";
    const h = history(t, isPacked ? records.slice(0, 1) : records), reader = h.open();
    const pack = isPacked && (await h.open().writePack("alice", records.slice(1), observed(4, []).at)).pack;
    const path = isPacked ? (type === "index" ? pack.file : pack.body) : h.paths.at(-1);
    if (type === "listed") assert.equal((await reader.query("task")).length, 3);
    const before = h.reads(path);
    h.disk.faults.fail("readFile", { path, code: "EACCES", times: Infinity });
    await assert.rejects(reader.query("task"), { code: "EACCES" });
    assert.deepEqual((await reader.query("task")).map(record => record.id), (isPacked ? [records[0]] : records.slice(0, 2).reverse()).map(record => record.id));
    assert.equal(h.reads(path) - before, 2);
    assert.ok(reader.problems.has(path));
    await assert.rejects(reader.repeated(h.change("task", records[0]), "alice"), { code: "EACCES" });
    if (type !== "body") await assert.rejects(h.compact(reader), { code: "EACCES" });
    h.disk.faults.clear();
    assert.equal((await reader.query("task")).length, 3);
    assert.equal(reader.problems.size, 0);
  });

  for (const type of ["loose", "index", "body"]) for (const isNamed of [true, false]) {
    it(`a ${isNamed ? "named change" : "pull"} retries a half-written ${type} and clears its warning`, async t => {
      const records = [observed(1, ["old"]), observed(2, ["old"])], h = history(t, type === "loose" ? records : []), store = h.open();
      const pack = type === "loose" ? null : (await h.open().writePack("alice", records, observed(3, []).at)).pack;
      const path = !pack ? h.paths[0] : type === "index" ? pack.file : pack.body, whole = h.disk.text(path), before = h.reads(path);
      h.disk.outside.write(path, "{");
      assert.equal((await store.query("old")).length, pack ? 0 : 1);
      assert.ok(store.problems.has(path));
      assert.equal(h.reads(path) - before, 1, "a damaged pack is not read for each entry");
      h.disk.outside.write(path, whole);
      store.invalidate(isNamed ? path : undefined);
      assert.equal((await store.query("old")).length, 2);
      assert.equal(store.problems.size, 0);
    });
  }

  it("a bad file is retried when its size changes even if the vault misses the change", async t => {
    const h = history(t, [observed(1, ["task"])]), store = h.open(), [path] = h.paths, whole = h.disk.text(path), mtimeMs = 42;
    h.disk.outside.write(path, "{", { mtimeMs });
    assert.equal((await store.query()).length, 0);
    const listed = h.listings();
    await store.query();
    assert.equal(h.listings(), listed);
    h.disk.outside.write(path, whole, { mtimeMs });
    assert.equal((await store.query()).length, 1);
    assert.equal(store.problems.size, 0);
  });

  it("a later query cannot start until a failed batch's remaining reads have settled", async t => {
    const h = history(t, [observed(1, ["one"]), observed(2, ["two"])]), store = h.open(), path = /\/log\/history\//;
    const hold = h.disk.faults.hold("readFile", { path, nth: 2 });
    h.disk.faults.fail("readFile", { path, code: "EBUSY" });
    const failed = assert.rejects(store.query(), { code: "EBUSY" });
    let isAnswered = false;
    const next = store.query().then(result => { isAnswered = true; return result; });
    await hold.reached;
    await h.clock.settle();
    const isEarly = isAnswered;
    hold.release();
    await failed;
    assert.equal((await next).length, 2);
    assert.equal(isEarly, false);
  });

  it("a pack index that was busy is retried even without an event", async t => {
    const h = history(t), store = h.open(), { pack } = await h.open().writePack("alice", [observed(1, ["old"])], observed(3, []).at);
    h.disk.faults.fail("readFile", { path: pack.file, code: "EBUSY" });
    await assert.rejects(store.repeated(new Map([["old", ""]]), "alice"), { code: "EBUSY" });
    assert.equal((await store.query("old")).length, 1);
    assert.equal(store.problems.size, 0);
  });

  it("answers a query from a recent listing that no vault event outdated", async t => {
    const h = history(t, [recordOf(1), recordOf(2)]), store = h.open();
    assert.equal((await store.query("task-1")).length, 2);
    const listed = h.listings();
    assert.equal((await store.query("task-1")).length, 2);
    assert.equal(h.listings(), listed);
  });

  it("lists the folders again for a query after a vault event names a record it does not know", async t => {
    const h = history(t, [recordOf(1)]), store = h.open(), arriving = recordOf(3);
    await store.query("task-1");
    h.put(arriving);
    store.invalidate(h.pathOf(arriving));
    assert.equal((await store.query("task-1")).length, 2);
  });

  it("keeps its listing when a vault event names a record this device wrote, or its temporary file", async t => {
    const h = history(t, [recordOf(1)]), store = h.open(), own = recordOf(4), path = h.pathOf(own);
    await store.query("task-1");
    h.put(own);
    store.added(path, own);
    store.invalidate(`${path}.tmp`);
    store.invalidate(path);
    const listed = h.listings();
    assert.equal((await store.query("task-1")).length, 2);
    assert.equal(h.listings(), listed);
    store.invalidate();
    await store.query("task-1");
    assert.ok(h.listings() > listed);
  });

  it("answers from the disk when its listing names records that a pull moved into a pack, before any vault event", async t => {
    const records = [recordOf(1), recordOf(2)], h = history(t, records), store = h.open();
    assert.equal((await store.query("task-1")).length, 2);
    const head = { schema: 1, id: "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f", observer: "alice", at: "2026-12-20T00:00:00.000Z" }, body = line({ ...head, records });
    h.disk.outside.write(`${h.PACK_ROOT}/${head.id}.json`, body);
    h.disk.outside.write(`${h.PACK_ROOT}/${head.id}.index.json`, line({ ...head, entries: records.map(h.entryOf), count: records.length, bytes: Buffer.byteLength(body) }));
    for (const path of h.paths) h.disk.outside.remove(path);
    assert.deepEqual((await store.query("task-1")).map(record => record.id), records.map(record => record.id).reverse());
  });

  it("writes its cache again over the earlier file, although Obsidian's adapter refuses to rename onto an existing file", async t => {
    const h = history(t, [recordOf(1)]), warnings = [], cache = "cache/history-entries.json";
    const store = h.open({ cache, logger: { warn: (event, data) => warnings.push([event, data]) } });
    await store.query("task-1");
    await store.saveCache();
    store.loose.set("extra.json", { ...h.entryOf(recordOf(2)), observedBy: "alice" });
    await store.saveCache();
    assert.deepEqual(warnings, []);
    assert.equal(Object.keys(JSON.parse(h.disk.text(cache)).entries).length, 2);
    assert.deepEqual(h.disk.paths("cache"), [cache], "no temporary file stays");
  });
});
