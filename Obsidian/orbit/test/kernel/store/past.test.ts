import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveConflict } from "../../../src/kernel/index.ts";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { dataset, open } from "./adapter.ts";
import { Disk } from "./disk.ts";

test("unreadable values cannot supply the words of a standing field", async () => {
  const d = await open(1);
  const { out: { id }, act } = await d.create("Proof");
  await d.store.commit({ via: "window", op: "tasks.change", by: d.me.by, words: "Ready", do: [d.store.table(tasks).change(id, { status: "doing" })] });
  await d.store.commit({ via: "window", op: "tasks.change", by: d.me.by, words: "Newer schema", do: [
    { in: tasks.id, id, set: { status: 987 }, seen: [act!] },
  ] });
  assert.equal(d.task(id)?.status, "doing");
  assert.equal((await d.me.said(tasks, id, "status"))?.words, "Ready");
  await d.close();
});

test("choosing a version then undoing an edit keeps the chosen words, never the undo plan", async () => {
  const a = await open(1), b = await open(2, { person: "bob" });
  const { out: { id } } = await a.create("Proof");
  await b.receive(a.files());
  await a.edit(id, { title: "A", status: "done" });
  const other = await b.store.commit({ via: "window", op: "tasks.change", by: b.me.by, words: "Please review", do: [
    b.store.table(tasks).change(id, { title: "B", status: "doing" }),
  ] });
  await a.receive(b.files());
  await a.me.call(resolveConflict, { of: tasks.id, key: id, field: "status", take: other.act }, { expect: a.task(id)!.$.revision });
  const chosen = await a.me.said(tasks, id, "status");
  const edit = await a.edit(id, { title: "Both", status: "open" }, { expect: a.task(id)!.$.revision });
  await a.undo(edit.act!);
  assert.deepEqual([chosen?.words, (await a.me.said(tasks, id, "status"))?.words], ["Please review", "Please review"]);
  await Promise.all([a.close(), b.close()]);
});

test("a lost or damaged local index is rebuilt and an old checkpoint cannot claim empty history", async () => {
  const disk = new Disk(), local = new Disk(), { files } = await dataset(500, 500);
  disk.data = new Map(files);
  const a = await open(1, { disk, local }, false);
  await a.save();
  await a.close();
  for (const mode of ["old", "missing", "corrupt"]) {
    const cache = local.fork();
    if (mode === "old") {
      const head = JSON.parse(cache.data.get("kernel/head.json")!);
      head.files = head.files.map((file: unknown[]) => file.slice(0, 3));
      cache.data.set("kernel/head.json", JSON.stringify(head));
    } else for (const path of cache.data.keys()) if (path.startsWith("kernel/past.")) {
      if (mode === "missing") cache.data.delete(path);
      else cache.data.set(path, "[]");
    }
    const b = await open(1, { disk, local: cache }, false);
    assert.equal((await b.me.past({ most: 10 })).acts.length, 10, mode);
    await b.close();
  }
});

test("arrived is a snapshot from before page I/O, never swallowing a concurrent arrival", async () => {
  const disk = new Disk(), local = new Disk(), { files } = await dataset(500, 500);
  disk.data = new Map(files);
  const cold = await open(1, { disk, local }, false);
  await cold.save();
  await cold.close();
  const a = await open(1, { disk, local }, false), b = await open(2);
  b.clock.advance(1000);
  const newer = await b.create("Just here");
  const [path, raw] = b.file(newer.act!);
  let scan: Promise<void> | undefined;
  local.hook = (kind, file) => {
    if (kind === "read" && file.startsWith("kernel/past.") && !scan) {
      disk.data.set(path, raw);
      scan = a.store.look(path);
    }
  };
  const first = await a.me.past({ most: 5 });
  await scan;
  assert.ok(scan);
  const next = await a.me.past({ most: 5, arrived: first.arrived });
  assert.equal(next.acts.find(row => row.act.act === newer.act)?.fresh, true);
  await Promise.all([a.close(), b.close()]);
});

test("a recent page and an old record seek only their own files among 100,000 acts, also after restart", async t => {
  const disk = new Disk(), local = new Disk(), { files, id } = await dataset(100_000, 2_000);
  disk.data = new Map(files);
  const cold = await open(11, { disk, local }, false);
  await cold.save();
  await cold.close();
  const d = await open(11, { disk, local }, false);
  disk.reset();
  local.reset();
  const one = await d.me.past({ records: [id(1)], most: 10 });
  t.diagnostic(JSON.stringify({ diskReads: disk.counts.read, localReads: local.counts.read, localBytes: local.counts.bytesRead, got: one.acts.length }));
  assert.equal(one.acts.length, 1);
  assert.equal(one.acts[0]?.act.do[0]?.id, id(1));
  assert.equal(one.next, null);
  assert.equal(disk.counts.read, 1);
  assert.equal(one.since, null);
  assert.ok(local.counts.read < 12, "do not load every index for one old task");
  disk.reset();
  const start = performance.now();
  const page = await d.me.past({ most: 150 });
  const elapsed = performance.now() - start;
  t.diagnostic(JSON.stringify({ elapsed, reads: disk.counts.read, bytes: disk.counts.bytesRead }));
  assert.equal(page.acts.length, 100);
  assert.ok(elapsed < 200 && disk.counts.read <= 2);
  assert.ok(page.next);
  const older = await d.me.past({ most: 5, before: page.next });
  const keys = [...page.acts, ...older.acts].map(row => row.act.act);
  assert.deepEqual(keys, [...new Set(keys)].sort().reverse());
  assert.equal(keys.length, 105);
  await d.close();
});

test("record history bounds each read and covers late, overwritten changes without reading unrelated files", { tags: ["store.parsed-index"] }, async t => {
  const writer = await open(1), reader = await open(2);
  t.after(async () => { await Promise.all([writer.close(), reader.close()]); });
  const { out: { id }, act } = await writer.create("First");
  const other = await writer.create("Unrelated");
  const edited = await writer.store.commit({ via: "window", op: "tasks.change", by: writer.me.by, do: [
    writer.store.table(tasks).change(id, { title: "Late" }),
    writer.store.table(tasks).change(other.out.id, { title: "Not requested" }),
  ] });
  const late = writer.file(edited.act);
  const expected = new Map([[act!, "First"], [edited.act, "Late"]]);
  for (let i = 0; i < 103; i++) {
    const title = "Revision " + i;
    expected.set((await writer.edit(id, { title })).act!, title);
  }
  await reader.receive(writer.files().reverse().filter(([path]) => path !== late[0]));
  const read = async () => {
    const pages = [];
    for await (const page of reader.me.recordHistory(tasks, id)) pages.push(page);
    return pages;
  };
  assert.equal((await read()).at(-1)?.coverage, "incomplete");
  await reader.receive([late]);
  reader.disk.reset();
  const pages = await read();
  assert.deepEqual(pages.map(page => page.coverage), ["more", "complete"]);
  assert.ok(pages.every(page => page.changes.length <= 100));
  const changes = pages.flatMap(page => page.changes);
  assert.equal(changes.length, expected.size);
  assert.ok(changes.every(({ change }) => change.in === tasks.id && change.id === id));
  assert.deepEqual(new Map(changes.map(({ stamp, change }) => [stamp.act, change.set.title])), expected);
  assert.equal(reader.disk.counts.read, expected.size, "read each matching file once and skip the other task");

  reader.disk.reset();
  const interrupted = [];
  for await (const page of reader.me.recordHistory(tasks, id)) {
    interrupted.push(page.coverage);
    if (interrupted.length !== 1) continue;
    assert.equal(reader.disk.counts.read, 100, "no read ahead into the next batch");
    const concurrent = await writer.edit(id, { title: "Arrived during the read" });
    await reader.receive([writer.file(concurrent.act!)]);
  }
  assert.deepEqual(interrupted, ["more", "incomplete"]);
});

test("a gap between two known acts is reported even before an item is opened", async () => {
  const { files } = await dataset(3, 1);
  const reader = await open(3, {}, false);
  await reader.receive([files[0]!, files[2]!]);
  const page = await reader.me.past({ most: 10 });
  assert.ok(page.since);
  await reader.receive([files[1]!]);
  const complete = await reader.me.past({ most: 10, arrived: page.arrived });
  assert.equal(complete.since, null);
  assert.equal(complete.acts.filter(one => one.fresh).length, 1);
  await reader.close();
});

test("what arrived late on a second device is new even when its clock puts it last", async () => {
  const a = await open(1), b = await open(2);
  const first = await a.create("Late");
  b.clock.advance(100);
  const here = await b.create("Here");
  const { arrived } = await b.me.past({ most: 10 });
  await b.receive(a.files());
  const page = await b.me.past({ most: 10, arrived });
  assert.deepEqual(page.acts.map(one => [one.act.act, one.fresh]), [[here.act, false], [first.act, true]]);
  const until = page.acts[0]!.act.at;
  assert.deepEqual((await b.me.past({ most: 10, until })).acts.map(one => one.act.act), [here.act]);
  assert.deepEqual((await b.me.past({ most: 10, records: [] })).acts, []);
  const id = first.out.id;
  await b.store.commit({ by: { person: b.person }, op: "tasks.change", via: "window", words: "fixed", do: [b.store.table(tasks).change(id, { title: "Late correction" })] });
  assert.equal((await b.me.said(tasks, id, "title"))?.words, "fixed");
  const original = await b.me.past({ most: 1, records: [id], acts: [first.act!] });
  assert.deepEqual(original.acts.map(one => one.act.act), [first.act]);
  await Promise.all([a.close(), b.close()]);
});
