import assert from "node:assert/strict";
import { test } from "node:test";
import { closedBy } from "../../../src/shared/search/closed.ts";
import { keepSearch, SearchKeep, type WordsRead } from "../../../src/modules/search/keep.ts";
import { closedFolders, find, searchMoved, searchStatus, type Answer } from "../../../src/contracts/search.ts";
import { pathPrivacy, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { noteScope } from "../../../src/contracts/document.ts";
import { workers, type OcrPauseGate } from "../../../src/contracts/services.ts";
import { contract, files, give, implement, offer } from "../../../src/kernel/index.ts";
import { Work } from "../../../src/kernel/work.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { NamedFile, ToIndex } from "../../../src/shared/search/types.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { noVectors, VectorDisk } from "../../kit/vectors.ts";
import type { VectorStore } from "../../../src/workers/index/vector-store.ts";

function setup(mobile = false, scope = true, options: { readonly readWords?: (file: NamedFile, signal: AbortSignal, background?: boolean) => Promise<WordsRead>; readonly store?: VectorStore; readonly ocrGate?: OcrPauseGate } = {}) {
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
  let crash!: () => void;
  pool.register("index", worker => {
    crash = () => worker.fail("crash");
    const post = createIndex({ store: options.store ?? noVectors(),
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
  const progress: string[] = [];
  const keep = new SearchKeep({ vault, workers: pool.service, mobile, signal: life.signal, work, now: clock.now,
    ...(options.readWords && { readWords: options.readWords }),
    ...(options.ocrGate && { ocrGate: options.ocrGate }),
    moved(notes) { if (notes.read < notes.all) progress.push(keep.status().state); } });
  keep.guard({ privacy: path => path === "Unknown.md" ? "unknown" : pathPrivacy(path, { folder: "Personal", ignored: false }) });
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
  return { world, disk, pool, keep, reads, sent, excluded, steps, find, end, progress, crash: () => crash(), peak: () => peak, lists: () => lists, tell: () => tell?.() };
}

test("closed folder prefixes respect boundaries, case and normalization, and no hidden part is ever admitted", () => {
  const closed = closedBy(["Fotos//Übung/", "./Secret", "A\\B"]);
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
  searchStatus.output.check({ ...status, meaning: null }, "status");
  assert.deepEqual(status.notes, { read: 2, all: 2 });
  assert.equal(status.characters, 6);
  assert.equal(status.room, 40_000_000);
  assert.equal(status.state, "ready");
  assert.ok(v.progress.length > 0 && v.progress.every(state => state === "reading"), v.progress.join(", "));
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

test("a paused gate defers background picture reads without blocking plain files, and reopening reads the picture once", async () => {
  const { OcrGate } = await import("../../../src/platform/services/ocr-gate.ts");
  const gate = new OcrGate();
  gate.pause("battery", true);
  const calls: string[] = [];
  const v = setup(false, true, {
    store: new VectorDisk().store(),
    ocrGate: gate,
    readWords: async (file, _signal, background) => {
      calls.push(file.path + ":" + (background ? "b" : "f"));
      if (background && gate.paused && file.path.endsWith(".png")) return { text: null, why: "names-only", deferred: true };
      return file.path.endsWith(".png")
        ? { text: "photo lantern words", parts: [{ from: 0, at: "page=1", page: 1 }] }
        : { text: "hit plain text", parts: [{ from: 0, at: "part=1", page: null }] };
    },
  });
  v.disk.seed("Pics/photo.png", Uint8Array.of(1, 2));
  v.disk.seed("Docs/plain.txt", "hit plain text");
  v.keep.meaning({ do: "meaning", home: "home", by: { fingerprint: "one", most: 400 } });
  await v.world.run(v.world.now + 31_000);
  for (let turn = 0; turn < 80 && !(calls.includes("Pics/photo.png:b") && v.sent.some(m => m.do === "text" && m.path === "Docs/plain.txt")); turn++) {
    await v.world.run(v.world.now + 10);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(calls.includes("Docs/plain.txt:b"), "plain file is read in the background while the gate is paused: " + calls.join(","));
  assert.ok(calls.includes("Pics/photo.png:b"), "picture is asked for in the background: " + calls.join(","));
  assert.ok(v.sent.some(m => m.do === "text" && m.path === "Docs/plain.txt"), "plain words reach the worker while the gate is paused");
  assert.deepEqual(v.sent.filter(m => m.do === "text" && m.path === "Pics/photo.png").map(m => m.do === "text" ? [m.text, m.deferred] : null), [[null, true]], "deferred picture releases the worker with deferred text instead of words");
  gate.pause("battery", false);
  for (let turn = 0; turn < 30 && !v.sent.some(m => m.do === "text" && m.path === "Pics/photo.png" && m.text === "photo lantern words"); turn++) {
    await v.world.run(v.world.now + 10);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(calls.filter(call => call === "Pics/photo.png:b").length, 2, "reopened gate asks for the deferred picture again: " + calls.join(","));
  assert.ok(v.sent.some(m => m.do === "text" && m.path === "Pics/photo.png" && m.text === "photo lantern words"), "picture words reach the worker after the gate reopens");
  v.end();
});

test("a deferred newest picture releases the worker so background read-ahead continues and reopening indexes it in the background", async () => {
  const { OcrGate } = await import("../../../src/platform/services/ocr-gate.ts");
  const gate = new OcrGate();
  gate.pause("battery", true);
  const calls: string[] = [];
  const v = setup(false, true, {
    store: new VectorDisk().store(),
    ocrGate: gate,
    readWords: async (file, _signal, background) => {
      calls.push(file.path + ":" + (background ? "b" : "f"));
      if (background && gate.paused && file.path.endsWith(".png")) return { text: null, why: "names-only", deferred: true };
      return file.path.endsWith(".png")
        ? { text: "harbour lantern words", parts: [{ from: 0, at: "page=1", page: 1 }] }
        : { text: "meadow notes", parts: [{ from: 0, at: "part=1", page: null }] };
    },
  });
  v.disk.seed("Docs/plain.txt", "meadow notes");
  v.disk.seed("Notes/plan.md", "meadow plan");
  await v.world.run(v.world.now + 10);
  v.disk.seed("Pics/photo.png", Uint8Array.of(1, 2));
  v.keep.meaning({ do: "meaning", home: "home", by: { fingerprint: "one", most: 400 } });
  await v.world.run(v.world.now + 31_000);
  assert.ok(calls.includes("Pics/photo.png:b"), "newest picture is asked for in the background: " + calls.join(","));
  assert.ok(calls.includes("Docs/plain.txt:b"), "plain file read-ahead continues after a deferred picture: " + calls.join(","));
  assert.ok(v.reads.includes("Notes/plan.md"), "note read-ahead continues after a deferred picture: " + v.reads.join(","));
  assert.ok(v.sent.some(m => m.do === "text" && m.path === "Docs/plain.txt" && m.text === "meadow notes"));
  assert.ok(v.sent.some(m => m.do === "text" && m.path === "Notes/plan.md" && m.text === "meadow plan"));
  assert.deepEqual(v.keep.status().notes, { read: 1, all: 1 });
  assert.deepEqual(calls.filter(call => call.startsWith("Pics/photo.png")), ["Pics/photo.png:b"]);
  gate.pause("battery", false);
  await v.world.run(v.world.now + 200);
  assert.deepEqual(calls.filter(call => call.startsWith("Pics/photo.png")), ["Pics/photo.png:b", "Pics/photo.png:b"], "reopened gate reads the deferred picture again in the background: " + calls.join(","));
  assert.ok(v.sent.some(m => m.do === "text" && m.path === "Pics/photo.png" && m.deferred === true && m.text === null));
  assert.ok(v.sent.some(m => m.do === "text" && m.path === "Pics/photo.png" && !m.deferred && m.text === "harbour lantern words"));
  const afterOpen = await v.world.finish(v.find("lantern"));
  assert.deepEqual(afterOpen.found.map(row => row.file), ["Pics/photo.png"]);
  assert.equal(calls.filter(call => call === "Pics/photo.png:f").length, 0, "background read after reopen indexed the picture without a foreground read");
  v.end();
});

test("foreground search on battery reads a picture deferred from background read-ahead without too-slow", async () => {
  const { OcrGate } = await import("../../../src/platform/services/ocr-gate.ts");
  const gate = new OcrGate();
  gate.pause("battery", true);
  const calls: string[] = [];
  const v = setup(false, true, {
    store: new VectorDisk().store(),
    ocrGate: gate,
    readWords: async (file, _signal, background) => {
      calls.push(file.path + ":" + (background ? "b" : "f"));
      if (background && gate.paused && file.path.endsWith(".png")) return { text: null, why: "names-only", deferred: true };
      return file.path.endsWith(".png")
        ? { text: "harbour lantern words", parts: [{ from: 0, at: "page=1", page: 1 }] }
        : { text: "meadow notes", parts: [{ from: 0, at: "part=1", page: null }] };
    },
  });
  v.disk.seed("Docs/plain.txt", "meadow notes");
  await v.world.run(v.world.now + 10);
  v.disk.seed("Pics/photo.png", Uint8Array.of(1, 2));
  v.keep.meaning({ do: "meaning", home: "home", by: { fingerprint: "one", most: 400 } });
  await v.world.run(v.world.now + 31_000);
  assert.equal(gate.paused, true);
  const answer = await v.world.finish(v.find("harbour"));
  assert.deepEqual(answer.found.map(row => row.file), ["Pics/photo.png"]);
  assert.deepEqual(calls.filter(call => call.startsWith("Pics/photo.png")), ["Pics/photo.png:b", "Pics/photo.png:f"], "foreground question re-reads the deferred picture as a foreground read: " + calls.join(","));
  assert.equal(gate.paused, true);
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

test("opening compares the list again even after a missed change, with no repeated sends for unchanged files", { tags: ["search.keep-up"] }, async () => {
  const v = setup(true);
  v.disk.seed("Note.md", "hit");
  const view = new AbortController();
  await v.world.finish(v.keep.open(view.signal));
  const first = v.find();
  await v.world.run(v.world.now + 100);
  assert.equal((await first).all.found, 1);
  view.abort();
  v.disk.seed("Note.md", "new");
  v.disk.seed("Second.md", "hit");
  const reopened = new AbortController();
  await v.world.finish(v.keep.open(reopened.signal));
  assert.equal(v.lists(), 2);
  const second = v.find();
  await v.world.run(v.world.now + 100);
  assert.deepEqual((await second).found.map(row => row.file), ["Second.md"]);
  const count = v.sent.length;
  await v.world.finish(v.find());
  assert.ok(!v.sent.slice(count).some(m => m.do === "files" || m.do === "text"));
  reopened.abort();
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
  assert.equal(v.sent.flatMap(m => m.do === "files" ? m.files : []).length, 1201);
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

test("a first kernel call observes the real eager scope and filters files before the worker starts", async () => {
  const v = setup(true, false), name = { en: "Notes", zh: "笔记" };
  v.disk.seed("Allowed.md", "hit"); v.disk.seed("Excluded.md", "hit");
  const guard = contract({ id: "guard", name, points: [transferGuard], gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })] });
  const notes = contract({ id: "document", name, points: [noteScope],
    gives: [give(noteScope, { id: "document.scope", feature: "document.scan-scope", data: {} })] });
  const module = contract({ id: "search", name, settings: [closedFolders], operations: { find }, signals: [searchMoved] });
  class Vault extends Device {
    override setup() {
      const initial = super.setup();
      return { ...initial, services: [...initial.services!, offer(files, v.disk.service), offer(workers, v.pool.service)] };
    }
  }
  const device = new Vault(v.world, [
    { of: guard, load: async () => ({ default: implement(guard, () => ({ gives: { "guard.check": { privacy: () => "shared" } as unknown as Guard } })) }) },
    { of: notes, load: async () => (await v.world.pause(15), { default: implement(notes, () => ({ gives: { "document.scope": {
      why: path => path === "Excluded.md" ? "excluded" : null, watch: () => () => {},
    } } })) }) },
    { of: module, load: async () => ({ default: implement(module, async context => {
      const keep = await keepSearch(context);
      return { operations: { find: (query, eye) => keep.find(query, eye.signal) } };
    }) }) },
  ]);
  const orbit = await device.open();
  const end = await v.world.finish(orbit.me.call(find, { words: "hit" }));
  assert.ok(end.out.complete);
  assert.deepEqual(end.out.found.map(f => f.file), ["Allowed.md"]);
  assert.doesNotMatch(JSON.stringify(v.sent), /Excluded/);
  await device.close();
  v.end();
});

test("private and unknown folders never enter a shared worker, counts, unread list or status", async () => {
  const v = setup(true);
  for (const path of ["Private/Salary.md", "私有/日记.md", "私人/Plan.md", "Personal/Hidden.md", "Unknown.md", "Public/Plan.md"]) v.disk.seed(path, "hit");
  const search = v.find();
  await v.world.run(v.world.now + 100);
  const answer = await search;
  assert.deepEqual(answer.found.map(row => row.file), ["Public/Plan.md"]);
  assert.deepEqual(answer.looked, { notes: 1, of: 1 });
  assert.equal(answer.left.length, 0);
  assert.deepEqual(v.keep.status().notes, { read: 1, all: 1 });
  assert.doesNotMatch(JSON.stringify(v.sent), /Salary|日记|Hidden|私人|Unknown/);
  v.end();
});

test("a fresh worker after a crash in an open view receives the whole list before the next query", async () => {
  const v = setup(true), view = new AbortController();
  v.disk.seed("One.md", "hit"); v.disk.seed("Two.md", "hit");
  await v.world.finish(v.keep.open(view.signal));
  assert.equal((await v.world.finish(v.find())).all.found, 2);
  v.crash();
  await v.world.run(v.world.now + 2);
  assert.equal(v.keep.status().state, "failed");
  assert.equal((await v.world.finish(v.find())).all.found, 2);
  view.abort(); v.end();
});

test("cancelling a cold phone search drops outstanding reads ahead of a narrow search", async () => {
  const v = setup(true), cancel = new AbortController();
  for (let i = 0; i < 700; i++) v.disk.seed("Noise/" + i + ".md", "hit");
  v.disk.seed("Target/Only.md", "hit");
  const search = v.keep.find({ words: "hit" }, cancel.signal);
  const done = assert.rejects((async () => { for await (const page of search) assert.ok(!page.complete); })(), { code: "stopped" });
  await v.world.run(v.world.now + 45);
  cancel.abort();
  const count = v.reads.length;
  await v.world.run(v.world.now + 100);
  await done;
  assert.equal(v.reads.length, count);
  const next = v.keep.find({ words: "hit", path: "Target" }, new AbortController().signal);
  const end = await v.world.finish((async () => { let s = await next.next(); while (!s.done) s = await next.next(); return s.value; })());
  assert.equal(end.all.found, 1);
  assert.deepEqual(v.reads.slice(count), ["Target/Only.md"]);
  v.end();
});

test("a normal search that ends while an attachment is read ahead keeps the index worker alive", async () => {
  const gate = Promise.withResolvers<void>();
  let reading = false, aborted = false;
  const v = setup(false, true, {
    store: new VectorDisk().store(),
    readWords: async (file, signal) => {
      if (file.path !== "ZAttachment.txt") throw new Error("unexpected file: " + file.path);
      reading = true;
      signal.addEventListener("abort", () => { aborted = true; });
      await gate.promise;
      return { text: "attachment words", parts: [] };
    },
  });
  v.disk.seed("ANote.md", "hit");
  v.disk.seed("ZAttachment.txt", "attachment words");
  v.keep.meaning({ do: "meaning", home: "home", by: { fingerprint: "one", most: 400 } });
  await v.world.run(v.world.now + 31_000);
  for (let turn = 0; turn < 20 && !reading; turn++) {
    await v.world.run(v.world.now + 10);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(reading, true);
  assert.equal(v.pool.activeCount, 1);
  const pages = v.keep.find({ words: "hit", path: "ANote.md" }, new AbortController().signal);
  const answer = await v.world.finish((async () => {
    let step = await pages.next();
    while (!step.done) step = await pages.next();
    return step.value;
  })());
  assert.equal(answer.all.found, 1);
  await v.world.run(v.world.now + 1);
  assert.equal(v.pool.activeCount, 1);
  assert.deepEqual(v.pool.terminated, []);
  assert.equal(aborted, false);
  gate.resolve();
  for (let turn = 0; turn < 20 && !v.sent.some(m => m.do === "text" && m.path === "ZAttachment.txt"); turn++) {
    await v.world.run(v.world.now + 10);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(v.sent.some(m => m.do === "text" && m.path === "ZAttachment.txt"));
  v.end();
});

test("a folder move during the listing sweep invalidates paths visited before the pause", async () => {
  const v = setup(true), view = new AbortController();
  v.keep.folders(["Closed"]);
  v.disk.seed("Alpha/secret.md", "hit");
  for (let i = 0; i < 600; i++) v.disk.seed("Public/" + i + ".md", "other");
  const opening = v.keep.open(view.signal);
  assert.ok(v.disk.rename("Alpha", "Closed"));
  const change = v.keep.changed({ files: [], moved: [{ from: "Alpha", to: "Closed", folder: true, origin: { is: "other" } }] });
  await v.world.finish(Promise.all([opening, change]));
  assert.equal(v.keep.status().notes.all, 600);
  view.abort(); v.end();
});

test("a lost privacy provider closes the worker, and unchanged folder settings do not discard it", async () => {
  const v = setup(true), view = new AbortController();
  v.disk.seed("Page.md", "hit");
  v.keep.folders(["./Local"]);
  await v.world.finish(v.keep.open(view.signal));
  assert.equal((await v.world.finish(v.find())).all.found, 1);
  v.keep.folders(["local/"]);
  assert.equal(v.pool.terminated.length, 0);
  v.keep.guard(undefined);
  assert.equal(v.pool.activeCount, 0);
  assert.equal(v.keep.status().state, "failed");
  assert.equal((await v.world.finish(v.find())).complete, false);
  view.abort(); v.end();
  v.keep.scope({ why: () => null, watch() { return assert.fail("must not subscribe after shutdown"); } });
  assert.ok(v.keep.closed("Page.md"));
});

test("a cached hit renamed into a closed folder is gone before the batched rename event arrives", async () => {
  const v = setup(true), view = new AbortController();
  v.keep.folders(["Closed"]);
  v.disk.seed("Visible/secret.md", "hit");
  await v.world.finish(v.keep.open(view.signal));
  assert.equal((await v.world.finish(v.find())).all.found, 1);
  assert.equal(v.disk.rename("Visible", "Closed"), true);
  const next = await v.world.finish(v.find());
  assert.equal(next.all.found, 0);
  assert.deepEqual(next.found, []);
  view.abort();
  v.end();
});

test("a cold item search uploads after worker startup and replays its set after a reset", async () => {
  const v = setup(true), view = new AbortController();
  let sent = false, loads = 0;
  v.keep.onReset(() => { sent = false; });
  const query = async () => {
    const pages = v.keep.find({ words: "needle", kinds: ["task"] }, view.signal, run => {
      if (!sent) {
        v.keep.sendItems({ do: "items", set: "one", begins: true, items: [
          { kind: "task", item: "task:1", title: "needle" },
        ] });
        sent = true;
        loads++;
      }
      return run("one");
    });
    let result = await pages.next();
    while (!result.done) result = await pages.next();
    return result.value.found[0]?.item;
  };
  const first = query();
  await v.world.run(v.world.now + 100);
  assert.equal(await first, "task:1");
  v.keep.folders(["Closed"]);
  const second = query();
  await v.world.run(v.world.now + 100);
  assert.equal(await second, "task:1");
  assert.equal(loads, 2);
  view.abort(); v.end();
});

test("an edit made during a read is rechecked and a rebuild does not write to the vault", async () => {
  const v = setup(true);
  v.disk.seed("Page.md", "hit");
  const active = v.find();
  await v.world.run(v.world.now + 1);
  v.disk.put("Page.md", "old");
  await v.world.run(v.world.now + 200);
  assert.equal((await active).all.found, 0);
  await v.world.finish(v.keep.rebuild());
  assert.equal(await v.disk.service.read("Page.md"), "old");
  v.end();
});
