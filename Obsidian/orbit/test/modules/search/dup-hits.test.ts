import assert from "node:assert/strict";
import { test } from "node:test";
import { openItem } from "../../../src/contracts/detail.ts";
import { limits, type FindInput, type Found } from "../../../src/contracts/search.ts";
import type { Stay } from "../../../src/kernel/index.ts";
import { findRows, open, openAt } from "../../../src/modules/search/page/finds.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import { Cursors, Results, type Engine, type Item } from "../../../src/workers/index/answer.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";

const engine: Engine = { readQuestion, sheetOf, placesOf, nameFit, scoreOf };

function search(words: string, fill: (results: Results) => void): readonly Found[] {
  const input: FindInput = { words, meaning: false };
  const ask = { do: "ask" as const, ask: 1, input, limits, today: "2026-01-02", set: null };
  const results = new Results(ask, engine, readQuestion(words, false), () => [], new Cursors());
  fill(results);
  return results.snapshot(true, 0).found;
}

function commentThread(texts: readonly { at: string; text: string }[]): Item {
  const title = texts[0]!.text.split("\n", 1)[0]!;
  return { item: "thread:1", kind: "comment", title, texts };
}

function opening() {
  const calls: { operation: unknown; input: Record<string, unknown> }[] = [];
  const stay = {
    call(operation: unknown, input: Record<string, unknown>) {
      calls.push({ operation, input });
      return Promise.resolve({ out: { shown: "dialog" } });
    },
  } as unknown as Stay;
  return { stay, calls };
}

test("a single matching comment that is also the thread title gives one row opening that comment", { tags: ["search.find"] }, async () => {
  const text = "付印前核对 sandpiper 图版上的 2 厘米比例尺。";
  const found = search("sandpiper", results => results.item(commentThread([{ at: "comment:1", text }])));
  assert.equal(found.length, 1);
  assert.deepEqual(found[0]!.places.map(place => place.in), ["name", "text"]);

  const rows = findRows(found);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.parent, null);
  assert.equal(rows[0]!.place?.at, "comment:1");

  const { stay, calls } = opening();
  assert.equal(await open(stay, rows[0]!, false), true);
  assert.deepEqual(calls, [{ operation: openItem, input: { item: "thread:1", at: "comment:1" } }]);
});

test("two distinct matching comments in one thread keep the parent and the distinct reply child", { tags: ["search.find"] }, async () => {
  const found = search("sandpiper", results => results.item(commentThread([
    { at: "comment:1", text: "核对 sandpiper 图版" },
    { at: "comment:2", text: "收到，sandpiper 图版周五前交付" },
  ])));
  const rows = findRows(found);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.parent, null);
  assert.equal(rows[1]!.parent, rows[0]!.id);
  assert.notEqual(rows[1]!.id, rows[0]!.id);
  assert.equal(rows[0]!.place?.at, "comment:1");
  assert.equal(rows[1]!.place?.at, "comment:2");

  const { stay, calls } = opening();
  await open(stay, rows[0]!, false);
  await open(stay, rows[1]!, false);
  assert.deepEqual(calls.map(call => call.input), [
    { item: "thread:1", at: "comment:1" },
    { item: "thread:1", at: "comment:2" },
  ]);
});

test("a note with a title match and a different body passage keeps parent and child rows", { tags: ["search.find"] }, () => {
  const sheet = sheetOf("Sandpiper.md", "The harbour holds fourteen sandpipers at dusk.", () => null);
  const found = search("sandpiper", results => results.file(
    { path: "Sandpiper.md", changed: Date.parse("2026-01-01T00:00:00Z"), created: null, bytes: 60 },
    sheet,
    null,
  ));
  const rows = findRows(found);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.parent, null);
  assert.equal(rows[1]!.parent, rows[0]!.id);
  assert.equal(rows[0]!.place?.in, "name");
  assert.equal(rows[1]!.place?.in, "text");
  assert.ok(rows[1]!.place?.at);
  assert.equal(openAt(rows[1]!, false).at, rows[1]!.place!.at);
});

test("a task with a title match and a different body passage keeps parent and child rows", { tags: ["search.find"] }, () => {
  const item: Item = {
    item: "task:1", kind: "task", title: "核对 sandpiper 图版",
    texts: [{ at: "body", text: "先复核 sandpiper 图版的潮位记录再付印" }],
  };
  const found = search("sandpiper", results => results.item(item));
  const rows = findRows(found);
  assert.equal(rows.length, 2);
  assert.equal(rows[1]!.parent, rows[0]!.id);
  assert.equal(rows[0]!.place?.in, "name");
  assert.equal(rows[1]!.place?.in, "text");
  assert.notEqual(rows[1]!.place?.excerpt, rows[0]!.place?.excerpt);
});
