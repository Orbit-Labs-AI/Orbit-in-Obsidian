import { strict as assert } from "node:assert";
import { test } from "node:test";
import { find, limits, type FindInput } from "../../../src/contracts/search.ts";
import type { FromIndex, NamedFile, SheetOf, ToIndex, Wanted } from "../../../src/shared/search/types.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { createIndex, type Engine } from "../../../src/workers/index/held.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";
import { meaningOf } from "../../kit/model-server.ts";
import { inTime } from "../../kit/timing.ts";
import { VectorDisk } from "../../kit/vectors.ts";
import { World } from "../../kit/world/world.ts";

const vectorOf = (words: string) => { const all = meaningOf(words), most = Math.max(...all); return Int8Array.from(all, value => Math.round(value / most * 127)); };
const file = (path: string, changed: number): NamedFile => ({ path, changed, bytes: path.length, created: null });

/** Notes of a large vault without the cost of reading them: links, tags and headings are all that a walk looks at. */
const quick: Engine = {
  sheetOf: ((path, text, pathOf) => ({
    path, text, title: path.split("/").pop()!.replace(/\.md$/, ""), aliases: [], properties: {},
    links: [...text.matchAll(/\[\[([^\]]+)\]\]/g)].map(match => pathOf(match[1]!, path) ?? match[1]!),
    tags: [...text.matchAll(/#([\w-]+)/g)].map(match => match[1]!),
    blocks: { from: Uint32Array.from([0]), to: Uint32Array.from([text.length]), kind: Uint8Array.from([2]), level: Uint8Array.from([0]) },
  })) as SheetOf,
  readQuestion, nameFit, scoreOf,
  placesOf: (sheet, fit) => ({ version: "revision", places: [{ in: "text", at: "/paragraph", under: [], excerpt: sheet.text.slice(0, limits.excerpt), marks: fit.text }] }),
};
const real: Engine = { sheetOf, readQuestion, nameFit, scoreOf, placesOf };

function vault(engine: Engine = real, step = 0) {
  const world = new World(), disk = new VectorDisk(), events: FromIndex[] = [], passages: Wanted[] = [];
  const post = createIndex({
    store: disk.store(), ...engine, now: () => (world.now += step), later: (ms, run) => world.later(ms, run),
    send(event) { events.push(event); if (event.is === "passages") passages.push(...event.passages); },
  });
  post({ do: "hold", room: 8_000_000, ahead: false });
  const settle = async () => { for (let turn = 0; turn < 4; turn++) { await world.run(); await new Promise(resolve => setImmediate(resolve)); await world.run(); } };
  const metas = (texts: Record<string, string>) => Object.keys(texts).map((path, i) => file(path, i + 1));
  const files = (list: NamedFile[]) => { for (let i = 0; i < list.length; i += 500) post({ do: "files", files: list.slice(i, i + 500), gone: [] }); };
  const notes = (texts: Record<string, string>) => {
    const all = metas(texts);
    files(all);
    for (const meta of all) post({ do: "text", ...meta, text: texts[meta.path]! });
    return all;
  };
  const ask = (words: string, n: number, input: Partial<FindInput> = {}) => {
    post({ do: "ask", ask: n, set: null, today: "2026-12-29", limits, input: { words, ...input }, sense: vectorOf(words) } satisfies ToIndex);
  };
  const answers = (n: number) => events.filter((event): event is Extract<FromIndex, { is: "found" }> => event.is === "found" && event.ask === n);
  const found = async (words: string, n: number, input: Partial<FindInput> = {}) => {
    ask(words, n, input);
    await settle();
    return answers(n).at(-1)?.answer.found ?? [];
  };
  return { world, disk, events, passages, post, settle, metas, files, notes, ask, answers, found };
}

test("a question finds the note two links away only when it asks for steps, and says how it was reached", { tags: ["search.hops"] }, async () => {
  const v = vault();
  v.notes({ "A.md": "sediment core from the delta\n[[B]]", "B.md": "The middle note\n[[C]]", "C.md": "The far note" });
  await v.settle();
  assert.deepEqual((await v.found("sediment", 1)).map(({ file }) => file), ["A.md"]);
  assert.deepEqual((await v.found("sediment", 2, { hops: 0 })).map(({ file }) => file), ["A.md"]);
  assert.deepEqual((await v.found("sediment", 3, { hops: 1 })).map(({ file }) => file), ["A.md", "B.md"]);
  const two = await v.found("sediment", 4, { hops: 2 });
  assert.deepEqual(two.map(({ file }) => file), ["A.md", "B.md", "C.md"]);
  assert.deepEqual(two[1]?.reached, { zh: "由「A」链接而来", en: "Linked from A" });
  assert.deepEqual(two[2]?.reached, { zh: "由「B」链接而来", en: "Linked from B" });
  assert.equal(two[2]?.matches, 0);
  assert.equal(two[0]?.reached, null);
  assert.ok(two[2]?.places[0]?.at, "a reached note is quoted at a place of its own");
  assert.match(two[2]!.places[0]!.excerpt, /The far note/);
});

test("a note that links to a find is reached as well, and a note bound only by a tag or a heading carries the walk on", { tags: ["search.hops"] }, async () => {
  const v = vault();
  v.notes({
    "A.md": "---\ntags: [geo]\n---\nsediment core\n\n## Delta",
    "B.md": "---\ntags: [geo]\n---\nA bridge\n[[C]]",
    "C.md": "The far note",
    "Delta.md": "The delta of the river",
  });
  await v.settle();
  assert.deepEqual((await v.found("sediment", 1, { hops: 1 })).map(({ file }) => file), ["A.md"]);
  const two = await v.found("sediment", 2, { hops: 2 });
  assert.deepEqual(two.map(({ file }) => file), ["A.md", "C.md"]);
  assert.deepEqual(two[1]?.reached, { zh: "由「B」链接而来", en: "Linked from B" });
});

test("what a person may not find stays out at every step, also as a bridge between two others", { tags: ["search.hops"] }, async () => {
  const v = vault();
  v.notes({
    "Projects/A.md": "sediment core\n[[Private/B]]",
    "Private/B.md": "A hidden bridge\n[[Projects/C]]",
    "Projects/C.md": "The far note",
    "Projects/D.md": "Another note\n[[A]]",
  });
  await v.settle();
  assert.deepEqual((await v.found("sediment", 1, { hops: 2 })).map(({ file }) => file).sort(), ["Private/B.md", "Projects/A.md", "Projects/C.md", "Projects/D.md"]);
  const kept = await v.found("sediment", 2, { hops: 2, path: "Projects" });
  assert.deepEqual(kept.map(({ file }) => file).sort(), ["Projects/A.md", "Projects/D.md"]);
  assert.deepEqual(kept[1]?.reached, { zh: "链接到「A」", en: "Links to A" });
});

test("a note near a find in meaning is reached when no word, link or tag joins them", { tags: ["search.hops"] }, async () => {
  const v = vault();
  v.post({ do: "meaning", home: "home", by: { fingerprint: "one", most: 400 } });
  v.notes({ "A.md": "sediment core\nThe telescope can be borrowed.", "D.md": "binoculars loan for the club" });
  await v.settle();
  v.post({ do: "lacking", most: 64, characters: 48_000 });
  await v.settle();
  for (let turn = 0; turn < 4 && v.passages.length; turn++) {
    const batch = v.passages.splice(0);
    v.post({ do: "vectors", made: batch.map(({ digest, words }) => [digest, vectorOf(words)] as const), refused: [] });
    await v.settle();
  }
  assert.deepEqual((await v.found("sediment", 1)).map(({ file }) => file), ["A.md"]);
  const reached = await v.found("sediment", 2, { hops: 1 });
  assert.deepEqual(reached.map(({ file }) => file), ["A.md", "D.md"]);
  assert.deepEqual(reached[1]?.reached, { zh: "与「A」意思相近", en: "Near A in meaning" });
});

test("a walk ends when a round brings nothing new, when the clock runs out and when it is stopped", { tags: ["search.hops"] }, async () => {
  const lonely = vault();
  lonely.notes({ "A.md": "sediment core", "B.md": "unrelated" });
  await lonely.settle();
  assert.deepEqual((await lonely.found("sediment", 1, { hops: 2 })).map(({ file }) => file), ["A.md"]);

  const texts: Record<string, string> = { "0.md": "sediment core\n[[1]]" };
  for (let i = 1; i < 3_000; i++) texts[i + ".md"] = `note ${i}\n[[${i + 1}]]`;
  const chain = vault(quick);
  chain.notes(texts);
  await chain.settle();
  assert.equal((await chain.found("sediment", 1, { hops: 2 })).length, 3, "two steps along a chain reach two notes");

  const slow = vault(quick, 500);
  slow.notes(texts);
  await slow.settle();
  assert.deepEqual((await slow.found("sediment", 1, { hops: 2 })).map(({ file }) => file), ["0.md"]);

  const stopped = vault(quick, 1);
  stopped.notes(texts);
  await stopped.settle();
  stopped.ask("sediment", 1, { hops: 2 });
  await stopped.world.run(stopped.world.now);
  assert.ok(stopped.answers(1).length > 0 && stopped.answers(1).every(answer => !answer.last), "the walk is still at work after the first slice");
  stopped.post({ do: "stop", ask: 1 });
  await stopped.world.run();
  assert.ok(stopped.answers(1).every(answer => !answer.last), "a stopped walk brings no final answer");
});

test("ten thousand notes with two steps end within the time a person waits", { tags: ["search.hops"] }, async () => {
  const texts: Record<string, string> = { "0.md": "sediment core\n[[1]] [[2]] #geo\n\n## 3" };
  for (let i = 1; i < 10_000; i++) texts[i + ".md"] = `note ${i} #geo\n[[${(i * 7) % 10_000}]] [[${(i + 1) % 10_000}]]\n\n## ${(i + 3) % 10_000}`;
  const v = vault(quick);
  v.notes(texts);
  await v.settle();
  const start = performance.now();
  const found = await v.found("sediment", 1, { hops: 2 });
  const ms = performance.now() - start;
  assert.equal(found[0]?.file, "0.md");
  assert.ok(found.length > 1, "the walk reached notes that share no word with the question");
  assert.ok(found.slice(1).every(one => one.reached && one.matches === 0));
  inTime(ms, 800, "ten thousand notes with two steps");
});

test("a walk goes on from notes whose text the host reads only after the question", { tags: ["search.hops"] }, async () => {
  const texts: Record<string, string> = { "A.md": "sediment core from the delta\n[[B]]", "B.md": "The middle note\n[[C]]", "C.md": "The far note" };
  const v = vault();
  const all = v.metas(texts);
  v.files(all);
  await v.settle();
  v.ask("sediment", 1, { hops: 2 });
  await v.settle();
  const sent = new Set<string>();
  for (let round = 0; round < 8 && !v.answers(1).some(one => one.last); round++) {
    for (const event of v.events) if (event.is === "wants") for (const path of event.paths) {
      if (sent.has(path)) continue;
      sent.add(path);
      const meta = all.find(one => one.path === path)!;
      v.post({ do: "text", ...meta, text: texts[path] ?? "filler" });
    }
    await v.settle();
  }
  const last = v.answers(1).at(-1);
  assert.ok(last?.last, "the search ends");
  assert.deepEqual(last.answer.found.map(({ file }) => file), ["A.md", "B.md", "C.md"]);
});

test("a walk reaches at most thirty notes from one hub that links fifty", { tags: ["search.hops"] }, async () => {
  const texts: Record<string, string> = { "Hub.md": "sediment core\n" + Array.from({ length: 50 }, (_, i) => `[[N${i}]]`).join(" ") };
  for (let i = 0; i < 50; i++) texts[`N${i}.md`] = `plain note ${i}`;
  const v = vault(quick);
  v.notes(texts);
  await v.settle();
  const found = await v.found("sediment", 1, { hops: 1 });
  const reached = found.filter(one => one.reached !== null);
  assert.equal(reached.length, 30, `reached ${reached.length} notes`);
});

test("a reached note says how it was reached within the 200 characters of the contract", { tags: ["search.hops"] }, async () => {
  const long = "L".repeat(240);
  const texts: Record<string, string> = { [`${long}.md`]: "sediment core\n[[B]]", "B.md": "The far note" };
  const v = vault(quick);
  v.notes(texts);
  await v.settle();
  v.ask("sediment", 1, { hops: 1 });
  await v.settle();
  const last = v.answers(1).at(-1);
  assert.ok(last?.last, "the search ends");
  assert.equal(last.answer.found[1]?.file, "B.md");
  assert.doesNotThrow(() => find.output.check(last.answer, "search.find"));
});

test("a full limit of direct finds and the notes a walk reached together fit the answer", { tags: ["search.hops"] }, async () => {
  const texts: Record<string, string> = {};
  for (let i = 0; i < 200; i++) texts[`M${i}.md`] = "sediment core [[Z]]";
  texts["Z.md"] = "plain note";
  const v = vault(quick);
  v.notes(texts);
  await v.settle();
  const found = await v.found("sediment", 1, { hops: 1, limit: 200 });
  const last = v.answers(1).at(-1)!;
  assert.equal(found.length, 201, `found ${found.length}`);
  assert.doesNotThrow(() => find.output.check(last.answer, "search.find"));
});
