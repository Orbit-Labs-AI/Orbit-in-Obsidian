import assert from "node:assert/strict";
import { test } from "node:test";
import { closedBy } from "../../../src/shared/search/closed.ts";
import { SearchKeep } from "../../../src/modules/search/keep.ts";
import { searchStatus, type Answer } from "../../../src/contracts/search.ts";
import { Work } from "../../../src/kernel/work.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { ToIndex } from "../../../src/shared/search/types.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";

function setup(mobile = false, scope = true) {
  const world = new World(), clock = new Device(world, []).clock, life = new AbortController();
  const pool = createFakeWorkers({ signal: life.signal });
  const sent: ToIndex[] = [], reads: string[] = [], errors: unknown[] = [];
  const work = new Work(clock, (_, error) => errors.push(error));
  const disk = new MemoryFiles({ clock, signal: life.signal, emit: (_, change) => keep.changed(change), coalesceMs: 2 });
  let loading = 0, peak = 0, lists = 0;
  const vault = {
    all() { lists++; return disk.service.all(); }, get: disk.service.get,
    async read(path: string) {
      reads.push(path);
      peak = Math.max(++loading, peak);
      try { await world.pause(4); return await disk.service.read(path); }
      finally { loading--; }
    },
  };
  pool.register("index", worker => {
    const post = createIndex({
      readQuestion, now: clock.now, send: worker.post, later: (ms, run) => world.later(ms, run),
      nameFit: () => null, scoreOf: () => 0,
      sheetOf: (path, text) => ({ path, text, title: path.split("/").pop()!, aliases: [], links: [], tags: [], properties: {},
        blocks: { from: new Uint32Array(), to: new Uint32Array(), kind: new Uint8Array(), level: new Uint8Array() } }),
      placesOf: () => ({ version: "valid", places: [] }),
    });
    worker.onMessage(message => { sent.push(message as ToIndex); post(message as ToIndex); });
  });
  const excluded = new Set<string>();
  let tell: (() => void) | undefined;
  const keep = new SearchKeep({ vault, workers: pool.service, mobile, signal: life.signal, work, now: clock.now, moved() {} });
  if (scope) keep.scope({
    why: path => excluded.has(path) ? "excluded" : null,
    watch(listener) { tell = listener; return () => { tell = undefined; }; },
  });
  const steps: Answer[] = [];
  const find = async (words = "hit") => {
    const pages = keep.find({ words }, life.signal);
    for (;;) {
      const page = await pages.next();
      steps.push(page.value);
      if (page.done) return page.value;
    }
  };
  const end = () => {
    life.abort();
    assert.equal(tell, undefined);
    assert.equal(pool.activeCount, 0);
    assert.deepEqual(errors, []);
    work.end();
  };
  return { world, disk, pool, keep, reads, sent, excluded, steps, find, end, peak: () => peak, lists: () => lists, tell: () => tell?.() };
}

test("closed folder prefixes respect boundaries, case and normalization, and no hidden part is ever admitted", () => {
  const closed = closedBy(["Fotos/Übung/", "Secret", "A\\B"]);
  for (const path of ["FOTOS/ÜBUNG/z.md", "Fotos/U\u0308bung/1.md", "fotos/übung", "secret/file.md", ".obsidian/a", "x/.hidden", "a/b/x.md", "../Public.md", "/absolute", ""]) assert.ok(closed(path), path);
  for (const path of ["Other/Fotos/Übung/z.md", "Fotos/Übungen/a.md", "Secretariat/report.md", "A/BB/1.md", "Public.md"]) assert.ok(!closed(path), path);
});

test("on a computer the first thirty seconds read nothing; only allowed notes go to the worker, one at a time", async () => {
  const v = setup();
  for (const path of ["Fotos/U\u0308bung/a.md", "fotos/ÜBUNG/b.md", ".trash/c.md", "x/.d.md", "Ignored.md", "Public.md", "Second.md"]) v.disk.seed(path, "hit");
  v.keep.folders(["Fotos/Übung"]);
  v.excluded.add("Ignored.md");
  await v.world.run(v.world.now + 29_999);
  assert.equal(v.lists(), 0);
  assert.deepEqual(v.reads, []);
  assert.equal(v.pool.started.length, 0);
  await v.world.run(v.world.now + 200);
  assert.deepEqual(v.reads, ["Public.md", "Second.md"]);
  assert.equal(v.peak(), 1);
  assert.doesNotMatch(JSON.stringify(v.sent), /Fotos|fotos|\\.trash|\.d\.md|Ignored/);
  const status = v.keep.status();
  searchStatus.output.check(status, "status");
  assert.deepEqual(status.notes, { read: 2, all: 2 });
  assert.equal(status.characters, 6);
  assert.equal(status.room, 40_000_000);
  assert.equal(status.state, "ready");
  v.end();
});

test("without document.scope there is no listing, search or private count, even during a rebuild", async () => {
  const v = setup(false, false);
  v.disk.seed("Secret.md", "hit");
  await v.world.finish(v.keep.rebuild());
  const answer = await v.world.finish(v.find());
  assert.equal(answer.complete, false);
  assert.equal(answer.left[0]?.why, "off");
  assert.equal(answer.left[0]?.count, null);
  assert.equal(v.lists(), 0);
  assert.equal(v.sent.length, 0);
  assert.equal(v.keep.closed("Secret.md"), true);
  v.end();
});

test("a folder closed during a read stops the old search before any more of its text can pass", async () => {
  const v = setup(true);
  v.disk.seed("A/private.md", "hit hidden material");
  v.disk.seed("B.md", "hit public material");
  const answer = v.find();
  await v.world.run(v.world.now + 2);
  assert.deepEqual(v.reads, ["A/private.md"]);
  const from = v.sent.length;
  v.keep.folders(["a"]);
  await v.world.run(v.world.now + 100);
  assert.deepEqual((await answer).found.map(row => row.file), ["B.md"]);
  assert.doesNotMatch(JSON.stringify(v.sent.slice(from)), /hidden material|private\.md/);
  assert.ok(v.steps.every(a => a.found.every(r => r.file === "B.md")));
  v.end();
});

test("an exclusion change withdraws cached hits from a paused reader and from the next search", async () => {
  const v = setup(true);
  v.disk.seed("Private.md", "hit");
  const first = v.find();
  await v.world.run(v.world.now + 120);
  assert.equal((await first).all.found, 1);
  v.disk.seed("Other.md", "hit");
  const second = v.find();
  await v.world.run(v.world.now + 1);
  v.excluded.add("Private.md");
  v.tell();
  v.steps.length = 0;
  await v.world.run(v.world.now + 120);
  assert.deepEqual((await second).found.map(row => row.file), ["Other.md"]);
  assert.ok(v.steps.every(a => a.found.every(r => r.file !== "Private.md")));
  assert.equal((await v.world.finish(v.find())).all.found, 1);
  v.end();
});

test("opening compares the list again even after a missed change, with no repeated sends for unchanged files", async () => {
  const v = setup(true);
  v.disk.seed("Note.md", "hit");
  const first = v.find();
  await v.world.run(v.world.now + 100);
  assert.equal((await first).all.found, 1);
  v.disk.seed("Note.md", "new");
  v.disk.seed("Second.md", "hit");
  const second = v.find();
  await v.world.run(v.world.now + 100);
  assert.deepEqual((await second).found.map(row => row.file), ["Second.md"]);
  const count = v.sent.length;
  await v.world.finish(v.find());
  assert.ok(!v.sent.slice(count).some(m => m.do === "files" || m.do === "text"));
  v.end();
});

test("large listings and removals travel in groups of at most 500; only an open search keeps the phone worker alive", async () => {
  const v = setup(true);
  for (let i = 0; i < 1201; i++) v.disk.seed("notes/" + i + ".md", "hit");
  await v.world.run(v.world.now + 180_000);
  assert.equal(v.lists(), 0);
  const view = new AbortController();
  const opening = v.keep.open(view.signal);
  await v.world.run(v.world.now + 500);
  await opening;
  assert.deepEqual(v.sent.filter(m => m.do === "files").map(m => m.files.length), [500, 500, 201]);
  assert.equal(v.keep.status().room, 6_000_000);
  assert.deepEqual(v.reads, []);
  await v.world.run(v.world.now + 120_001);
  assert.equal(v.pool.activeCount, 1);
  v.disk.remove("notes");
  await v.world.run(v.world.now + 250);
  assert.ok(v.sent.every(m => m.do !== "files" || m.files.length + m.gone.length <= 500));
  assert.equal(v.sent.flatMap(m => m.do === "files" ? m.gone : []).length, 1201);
  view.abort();
  await v.world.run(v.world.now + 119_999);
  assert.equal(v.pool.activeCount, 1);
  await v.world.run(v.world.now + 1);
  assert.equal(v.pool.activeCount, 0);
  assert.equal(v.keep.status().state, "resting");
  v.end();
});
