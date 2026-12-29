import { strict as assert } from "node:assert";
import { test } from "node:test";
import { find, limits, type FindInput } from "../../../src/contracts/search.ts";
import type { FromIndex, NamedFile, Sheet, ToIndex } from "../../../src/shared/search/types.ts";
import { createIndex, type Engine } from "../../../src/workers/index/held.ts";
import { assertLocalBudget } from "../../kit/timing.ts";
import { World } from "../../kit/world/world.ts";
import { noVectors } from "../../kit/vectors.ts";

const note = (n: number, path = n + ".md"): NamedFile => ({ path, changed: n, bytes: 5, created: null });
const notes = (n: number) => Array.from({ length: n }, (_, i) => note(i));
const ask = (words = "found", input: Partial<FindInput> = {}, ask = 1, set: string | null = null): ToIndex =>
  ({ do: "ask", input: { words, ...input }, today: "2026-12-29", ask, set, limits });
const sheetOf = (path: string, text: string): Sheet => ({
  path, text, title: path.split("/").pop()!.replace(/\.md$/, ""), aliases: [], properties: {}, links: [], tags: [],
  blocks: { from: new Uint32Array([0]), to: new Uint32Array([text.length]), level: new Uint8Array(1), kind: new Uint8Array([2]) },
});
const engine: Engine = {
  sheetOf,
  readQuestion: words => ({
    names: words, free: words, wrong: null, conditions: [], binds: () => true,
    test({ text }) {
      const from = text.indexOf(words);
      return from < 0 ? null : { title: [], text: [{ from, to: from + words.length }] };
    },
  }),
  nameFit: () => null,
  scoreOf: () => 0,
  placesOf: (sheet, fit) => ({ version: "revision", places: [{ in: "text", at: "/paragraph", under: [], excerpt: sheet.text.slice(0, limits.excerpt), marks: fit.text }] }),
};

function vault(room = 40_000, ahead = false, step = 0) {
  const world = new World();
  const events: FromIndex[] = [];
  const times: number[] = [];
  const post = createIndex({ store: noVectors(),
    ...engine, now: () => (world.now += step), later: (ms, fn) => world.later(ms, fn),
    send(event) {
      if (event.is === "found") {
        times.push(world.now);
        find.output.check(event.answer, "search.find");
      }
      events.push(event);
    },
  });
  post({ do: "hold", room, ahead });
  const add = (files: NamedFile[], gone: string[] = []) => {
    for (let i = 0; i < files.length || i === 0; i += 500) post({ do: "files", files: files.slice(i, i + 500), gone: i === 0 ? gone : [] });
  };
  const text = (file: NamedFile, text: string | null = "found") => post({ do: "text", ...file, text });
  const found = () => events.filter(e => e.is === "found");
  const wants = () => events.flatMap(e => e.is === "wants" ? e.paths : []);
  const answer = () => { const last = found().at(-1); assert.ok(last?.last); return last.answer; };
  return { world, events, times, post, add, text, found, wants, answer };
}

test("1,200 notes yield twenty finds within a letter; totals and the next page are independent of the limit", async t => {
  const v = vault(), files = notes(1_200);
  v.add(files);
  for (const file of files) v.text(file);
  await v.world.run();
  const start = performance.now();
  v.post(ask());
  await v.world.run(v.world.now);
  const ms = performance.now() - start;
  assert.equal(v.found()[0]?.answer.found.length, 20);
  t.diagnostic("First twenty: " + ms.toFixed(2) + " ms");
  assertLocalBudget(t, ms, 100, "first twenty");
  await v.world.run();
  const page = v.answer();
  assert.deepEqual(page.all, { found: 1_200, matches: 1_200 });
  assert.deepEqual(page.looked, { notes: 1_200, of: 1_200 });
  assert.equal(page.found[0]?.file, "1199.md");
  assert.ok(page.next);
  v.add([note(1_201)], ["1198.md", "1197.md"]);
  v.text(note(1_201));
  v.post(ask("found", { after: page.next }, 2));
  await v.world.run();
  assert.equal(v.answer().found[0]?.file, "1179.md");
});

test("only the last of six typed prefixes runs, in slices with replaceable whole snapshots", async () => {
  const v = vault(40_000, false, 0.2);
  const files = notes(1200);
  v.add(files);
  for (const file of files) v.text(file, "finder");
  for (let askNo = 1; askNo <= 6; askNo++) {
    if (askNo > 1) v.post({ do: "stop", ask: askNo - 1 });
    v.post(ask("finder".slice(0, askNo), {}, askNo));
  }
  await v.world.run();
  assert.ok(v.times.length >= 3);
  assert.ok(v.times.slice(1).every((time, i) => time - v.times[i]! >= 50));
  assert.ok(v.found().slice(1).every(e => e.answer.found.length === 20));
  assert.ok(v.found().every(e => e.ask === 6));
  assert.equal(v.answer().all.found, 1200);
  assert.equal(v.found().filter(e => e.last).length, 1);
});

test("a cold search waits for missing text, rejects stale replies, and keeps only the newest notes", async () => {
  const v = vault(5), a = note(1), b = note(2), c = note(3);
  v.add([a, b, c]);
  await v.world.run();
  assert.deepEqual(v.wants(), []);
  v.post(ask());
  await v.world.run();
  assert.deepEqual(v.wants(), [c.path, b.path, a.path]);
  assert.equal(v.found().at(-1)?.answer.complete, false);
  v.text(c); v.text(a);
  v.text({ ...b, bytes: 7 });
  v.text({ ...b, changed: 0 });
  await v.world.run(v.world.now + 50);
  assert.ok(!v.found().some(e => e.last));
  v.text(b);
  await v.world.run();
  assert.equal(v.answer().all.found, 3);
  assert.ok(v.events.every(e => e.is !== "holds" || e.characters <= 5));
  v.events.length = 0;
  v.post(ask("found", {}, 2));
  await v.world.run();
  assert.deepEqual(v.wants(), [b.path, a.path]);
  v.text(a, null); v.text(b);
  await v.world.run();
  assert.equal(v.answer().all.found, 2);
  assert.equal(v.answer().left.find(l => l.why === "unread")?.count, 1);
  assert.equal(v.answer().complete, true);
});

test("a file removed during a search and its delayed reply cannot appear in the final page", async () => {
  const v = vault(), files = [note(1), note(2)];
  v.add(files); v.text(files[0]!); v.post(ask());
  await v.world.run();
  v.add([], ["1.md"]); v.text(files[0]!); v.text(files[1]!);
  await v.world.run();
  assert.deepEqual(v.answer().found.map(r => r.file), ["2.md"]);
  assert.deepEqual(v.answer().looked, { notes: 1, of: 1 });
});

test("a common literal stops considering retired sources and accepts later arrivals", { tags: ["store.parsed-index"] }, async () => {
  const v = vault(100_000);
  const kept = note(1, "kept.md"), late = note(2, "late.md");
  const many = Array.from({ length: 41 }, (_, i) => note(i, `many-${i}.md`));
  const other = Array.from({ length: 20 }, (_, i) => note(i, `other-${i}.md`));
  v.add([kept, ...many, ...other]);
  v.text(kept, "alpha 蓝车");
  for (const file of many) v.text(file, "alpha 蓝车\n".repeat(100));
  for (const file of other) v.text(file, "beta\n".repeat(100));
  v.post(ask("alpha"));
  await v.world.run();
  assert.equal(v.answer().all.found, 42);
  v.add([], many.map(file => file.path));
  for (const literal of ["alpha", "蓝车"]) {
    v.post(ask(literal));
    await v.world.run();
    assert.deepEqual(v.answer().found.map(hit => hit.file), ["kept.md"]);
    assert.deepEqual(v.answer().looked, { notes: 21, of: 21 });
  }
  v.add([late]);
  v.text(late, "alpha 蓝车");
  v.post(ask("alpha"));
  await v.world.run();
  assert.deepEqual(v.answer().found.map(hit => hit.file).sort(), ["kept.md", "late.md"]);
  assert.deepEqual(v.answer().looked, { notes: 22, of: 22 });
});

test("reading ahead stops at capacity and asks for an attachment's words only when a question looks for files", async () => {
  const v = vault(5, true), files = [note(5, "c.pdf"), note(2), note(1)];
  v.add(files);
  await v.world.run();
  assert.deepEqual(v.wants(), ["2.md"]);
  v.text(note(2));
  await v.world.run();
  assert.deepEqual(v.wants(), ["2.md"]);
  v.post(ask("found", { kinds: ["file"] }));
  await v.world.run();
  assert.deepEqual(v.wants(), ["2.md", "c.pdf"]);
  assert.equal(v.found().at(-1)?.answer.complete, false);
  v.post({ do: "text", ...files[0]!, text: null, left: "names-only" });
  await v.world.run(v.world.now + 50);
  assert.deepEqual(v.answer().left.find(r => r.why === "names-only"), { why: "names-only", what: "pdf", count: 1 });
  assert.equal(v.answer().complete, true);
});

test("file and date filters prune reads before a note is requested", async () => {
  const v = vault();
  const today = new Date(2026, 11, 29, 12).getTime();
  const current = note(today, "Home/River.md"), old = note(today - 86_400_000, "Home/Forest.md");
  v.add([current, old, note(today, "Homes/Room.md")]);
  v.post(ask("found", { path: "Home", changed: { ref: "today" } }));
  await v.world.run();
  assert.deepEqual(v.wants(), [current.path]);
  v.text(current);
  await v.world.run();
  assert.equal(v.answer().found[0]?.file, current.path);
});

test("a reader sees just the named set, including its current state and the item's own address", async () => {
  const v = vault();
  const item = { kind: "task", item: "task:1", title: "Plan", texts: [{ text: "found", at: "body" }] } as const;
  v.post({ do: "items", set: "person", begins: true, items: [item] });
  v.post(ask("found", { kinds: ["task"] }));
  await v.world.run();
  assert.equal(v.answer().all.found, 0);
  const state = { zh: "已完成", en: "Done" };
  v.post({ do: "items", set: "person", begins: true, items: [{ ...item, state }] });
  v.post(ask("found", { kinds: ["task"] }, 2, "person"));
  await v.world.run();
  assert.deepEqual(v.answer().found[0]?.state, state);
  assert.equal(v.answer().found[0]?.places[0]?.at, "body");
  v.post({ do: "items", set: "person", begins: true, items: null });
  v.post(ask("found", {}, 3, "person"));
  await v.world.run();
  assert.equal(v.answer().all.found, 0);
});

test("the same outstanding read serves two searches, even when more than 500 notes were missing", async () => {
  const v = vault(0), files = notes(503);
  v.add(files);
  v.post(ask());
  v.post(ask("not present", {}, 2));
  await v.world.run();
  assert.equal(v.wants().length, 500);
  for (const file of files.slice(3)) v.text(file);
  await v.world.run();
  assert.equal(new Set(v.wants()).size, 503);
  assert.equal(v.wants().length, 503);
  for (const file of files.slice(0, 3)) v.text(file);
  await v.world.run();
  const last = v.found().filter(e => e.last);
  assert.equal(last.find(e => e.ask === 1)?.answer.all.found, 503);
  assert.equal(last.find(e => e.ask === 2)?.answer.all.found, 0);
});
