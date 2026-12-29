import { strict as assert } from "node:assert";
import { test } from "node:test";
import { limits, type FindInput } from "../../../src/contracts/search.ts";
import type { FromIndex, NamedFile, Sheet, ToIndex, Wanted, WordPart } from "../../../src/shared/search/types.ts";
import { createIndex, type Engine } from "../../../src/workers/index/held.ts";
import { meaningOf } from "../../kit/model-server.ts";
import { VectorDisk } from "../../kit/vectors.ts";
import { World } from "../../kit/world/world.ts";

const vectorOf = (words: string) => { const all = meaningOf(words), most = Math.max(...all); return Int8Array.from(all, value => Math.round(value / most * 127)); };
const file = (path: string, changed: number, bytes = 40): NamedFile => ({ path, changed, bytes, created: null });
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
const ask = (words: string, n: number, input: Partial<FindInput> = {}): ToIndex =>
  ({ do: "ask", ask: n, set: null, today: "2026-12-29", limits, input: { words, ...input }, sense: vectorOf(words) });

function opened(disk = new VectorDisk()) {
  const world = new World(), events: FromIndex[] = [], passages: Wanted[] = [];
  const post = createIndex({
    store: disk.store(), ...engine, now: () => world.now, later: (ms, run) => { world.later(ms, run); },
    send(event) { events.push(event); if (event.is === "passages") passages.push(...event.passages); },
  });
  post({ do: "hold", room: 40_000, ahead: true });
  const settle = async () => { for (let turn = 0; turn < 4; turn++) { await world.run(); await new Promise(resolve => setImmediate(resolve)); await world.run(); } };
  const files = (list: NamedFile[], gone: string[] = []) => post({ do: "files", files: list, gone });
  const text = (meta: NamedFile, words: string | null, parts?: readonly WordPart[]) => post(words === null
    ? { do: "text", ...meta, text: null, left: "unread" }
    : { do: "text", ...meta, text: words, ...(parts && { parts }) });
  const meaning = () => post({ do: "meaning", home: "home", by: { fingerprint: "one", most: 400 } });
  const lack = () => post({ do: "lacking", most: 64, characters: 48_000 });
  const make = async () => {
    for (let turn = 0; turn < 4 && passages.length; turn++) {
      const batch = passages.splice(0);
      post({ do: "vectors", made: batch.map(({ digest, words }) => [digest, vectorOf(words)] as const), refused: [] });
      await settle();
    }
    await settle();
  };
  const vectorize = async (meta: NamedFile, words: string, parts?: readonly WordPart[]) => {
    text(meta, words, parts);
    await settle();
    lack();
    await settle();
    await make();
  };
  const wants = () => events.flatMap(event => event.is === "wants" ? event.paths : []);
  const found = async (n: number, words: string, input: Partial<FindInput> = {}) => {
    post(ask(words, n, input));
    await settle();
    return events.filter((event): event is Extract<FromIndex, { is: "found" }> => event.is === "found" && event.ask === n && event.last).at(-1)?.answer.found ?? [];
  };
  return { world, disk, events, post, files, text, meaning, lack, make, vectorize, wants, found, settle, passages };
}

test("PDF and Word extraction read ahead is vectorized and found by meaning with its page", async () => {
  const v = opened();
  v.meaning();
  const pdf = file("Docs/Report.pdf", 3, 500), doc = file("Docs/Brief.docx", 2, 400);
  v.files([pdf, doc]);
  await v.settle();
  assert.ok(v.wants().includes(pdf.path));
  v.text(pdf, "Whales rest in the deep harbour.\nThe tide turns at noon.", [{ from: 0, at: "page=1", page: 1 }]);
  await v.settle();
  v.lack();
  await v.settle();
  assert.deepEqual(v.passages.map(({ of }) => "path" in of && of.path), [pdf.path]);
  assert.match(v.passages[0]!.words, /Whales rest/);
  await v.make();
  assert.ok(v.wants().includes(doc.path));
  await v.vectorize(doc, "The telescope can be borrowed for two weeks.");
  assert.equal(v.disk.size("notes"), 2);
  const hits = await v.found(1, "cetacean nap", { kinds: ["file"] });
  assert.deepEqual(hits.map(({ file: path, matches, places }) => [path, matches, places[0]?.at]), [[pdf.path, 0, "page=1"]]);
  assert.match(hits[0]!.places[0]!.excerpt, /Whales rest in the deep harbour/);
  const word = await v.found(2, "binoculars loan", { kinds: ["file"] });
  assert.deepEqual(word.map(({ file: path, matches }) => [path, matches]), [[doc.path, 0]]);
});

test("deleting or overwriting a file drops its vectors and offers the new text again", async () => {
  const v = opened();
  v.meaning();
  const pdf = file("Docs/Report.pdf", 3, 500), doc = file("Docs/Brief.docx", 2, 400);
  v.files([pdf, doc]);
  await v.settle();
  await v.vectorize(pdf, "Whales rest in the deep harbour.");
  await v.vectorize(doc, "The telescope can be borrowed for two weeks.");
  assert.equal(v.disk.size("notes"), 2);
  v.files([], [pdf.path]);
  await v.settle();
  assert.equal(v.disk.size("notes"), 1);
  assert.deepEqual(await v.found(1, "cetacean nap", { kinds: ["file"] }), []);
  const changed = { ...doc, changed: 5, bytes: 600 };
  v.files([changed]);
  await v.settle();
  assert.equal((await v.found(2, "binoculars loan", { kinds: ["file"] })).length, 0);
  assert.ok(v.wants().includes(doc.path));
  await v.vectorize(changed, "Fresh bread was baked at dawn.");
  assert.equal(v.disk.size("notes"), 1);
  const fresh = await v.found(3, "loaf of bread", { kinds: ["file"] });
  assert.deepEqual(fresh.map(({ file: path }) => path), [doc.path]);
});

test("an unreadable extraction drops the old vectors and never enters the store", async () => {
  const v = opened();
  v.meaning();
  const pdf = file("Docs/Report.pdf", 3, 500);
  v.files([pdf]);
  await v.settle();
  await v.vectorize(pdf, "Whales rest in the deep harbour.");
  assert.equal(v.disk.size("notes"), 1);
  assert.equal((await v.found(1, "cetacean nap", { kinds: ["file"] })).length, 1);
  v.text(pdf, null);
  await v.settle();
  assert.equal(v.disk.size("notes"), 0);
  assert.deepEqual(await v.found(2, "cetacean nap", { kinds: ["file"] }), []);
  const changed = { ...pdf, changed: 7, bytes: 12 };
  v.files([changed]);
  await v.settle();
  v.text(changed, null);
  await v.settle();
  assert.equal(v.disk.size("notes"), 0);
  assert.deepEqual(v.passages, []);
  assert.deepEqual(await v.found(3, "cetacean nap", { kinds: ["file"] }), []);
});

test("enabling meaning after the listing reads attachments ahead and vectorizes them", async () => {
  const v = opened();
  const pdf = file("Docs/Late.pdf", 3, 500);
  v.files([pdf]);
  await v.settle();
  assert.deepEqual(v.wants(), []);
  v.meaning();
  await v.settle();
  assert.deepEqual(v.wants(), [pdf.path]);
  await v.vectorize(pdf, "Whales rest in the deep harbour.");
  assert.equal(v.disk.size("notes"), 1);
  const hits = await v.found(1, "cetacean nap", { kinds: ["file"] });
  assert.deepEqual(hits.map(({ file: path }) => path), [pdf.path]);
});

test("a restart keeps persisted attachment vectors while unread attachments remain", async () => {
  const disk = new VectorDisk();
  const note = file("ANote.md", 10, 20), pdf = file("ZReport.pdf", 5, 500);
  const first = opened(disk);
  first.meaning();
  first.files([note, pdf]);
  await first.settle();
  first.text(note, "hit");
  first.text(pdf, "Whales rest in the deep harbour.", [{ from: 0, at: "page=1", page: 1 }]);
  await first.settle();
  first.lack();
  await first.settle();
  assert.equal(first.passages.length, 2);
  await first.make();
  assert.equal(disk.size("notes"), 2);
  const second = opened(disk);
  second.meaning();
  second.files([note, pdf]);
  await second.settle();
  assert.ok(second.wants().includes(note.path));
  second.text(note, "hit");
  await second.settle();
  await second.settle();
  second.text(pdf, "Whales rest in the deep harbour.", [{ from: 0, at: "page=1", page: 1 }]);
  await second.settle();
  second.lack();
  await second.settle();
  assert.deepEqual(second.passages, []);
  assert.equal(disk.size("notes"), 2);
  const hits = await second.found(1, "cetacean nap", { kinds: ["file"] });
  assert.deepEqual(hits.map(({ file: path }) => path), [pdf.path]);
});
