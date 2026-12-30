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
import { VectorDisk } from "../../kit/vectors.ts";
import { World } from "../../kit/world/world.ts";

const vectorOf = (words: string) => { const all = meaningOf(words), most = Math.max(...all); return Int8Array.from(all, value => Math.round(value / most * 127)); };
const file = (path: string, changed: number): NamedFile => ({ path, changed, bytes: path.length, created: null });
const real: Engine = { sheetOf, readQuestion, nameFit, scoreOf, placesOf };
const quick: Engine = {
  ...real,
  sheetOf: ((path, text, pathOf) => ({
    path, text, title: path.split("/").pop()!.replace(/\.md$/, ""), aliases: [], properties: {},
    links: [...text.matchAll(/\[\[([^\]]+)\]\]/g)].map(match => pathOf(match[1]!, path) ?? match[1]!),
    tags: [...text.matchAll(/#([\w-]+)/g)].map(match => match[1]!),
    blocks: { from: Uint32Array.from([0]), to: Uint32Array.from([text.length]), kind: Uint8Array.from([2]), level: Uint8Array.from([0]) },
  })) as SheetOf,
};

function vault(engine: Engine = real) {
  const world = new World(), disk = new VectorDisk(), events: FromIndex[] = [], passages: Wanted[] = [];
  const post = createIndex({
    store: disk.store(), ...engine, now: () => world.now, later: (ms, run) => world.later(ms, run),
    send(event) { events.push(event); if (event.is === "passages") passages.push(...event.passages); },
  });
  post({ do: "hold", room: 8_000_000, ahead: false });
  const settle = async () => { for (let turn = 0; turn < 6; turn++) { await world.run(); await new Promise(resolve => setImmediate(resolve)); await world.run(); } };
  const metas = (texts: Record<string, string>) => Object.keys(texts).map((path, i) => file(path, i + 1));
  const files = (list: NamedFile[]) => { for (let i = 0; i < list.length; i += 500) post({ do: "files", files: list.slice(i, i + 500), gone: [] }); };
  const notes = (texts: Record<string, string>) => {
    const all = metas(texts); files(all);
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
  return { world, events, passages, post, settle, metas, files, notes, ask, answers, found };
}

test("probe: a walk sees notes whose text the host delivers after the question", async () => {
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

test("probe: a walk reaches at most thirty notes", async () => {
  const texts: Record<string, string> = { "Hub.md": "sediment core\n" + Array.from({ length: 50 }, (_, i) => `[[N${i}]]`).join(" ") };
  for (let i = 0; i < 50; i++) texts[`N${i}.md`] = `plain note ${i}`;
  const v = vault(quick);
  v.notes(texts);
  await v.settle();
  const found = await v.found("sediment", 1, { hops: 1 });
  const reached = found.filter(one => one.reached !== null);
  assert.ok(reached.length <= 30, `reached ${reached.length} notes`);
});

test("probe: a reached reference stays within the 200 characters the contract allows", async () => {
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

test("probe: a full page of direct finds plus one reached note fits the answer contract", async () => {
  const texts: Record<string, string> = {};
  for (let i = 0; i < 200; i++) texts[`M${i}.md`] = `sediment core [[Z]]`;
  texts["Z.md"] = "plain note";
  const v = vault(quick);
  v.notes(texts);
  await v.settle();
  const found = await v.found("sediment", 1, { hops: 1, limit: 200 });
  const last = v.answers(1).at(-1)!;
  assert.equal(found.length, 201, `found ${found.length}`);
  assert.doesNotThrow(() => find.output.check(last.answer, "search.find"));
});
