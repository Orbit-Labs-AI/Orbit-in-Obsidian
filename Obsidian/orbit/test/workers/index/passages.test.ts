import { strict as assert } from "node:assert";
import { test } from "node:test";
import { PassageIndex, type PassageQuery, type PassageSource } from "../../../src/workers/index/passages.ts";

const note = { sourceId: "file:37:9", sequence: 1, revision: "v1", path: "出行/Plan.md" };

function passage(passageId: string, text: string) {
  return { passageId, address: "row/表:" + passageId, text };
}

function finish(index: PassageIndex, query: PassageQuery) {
  for (const page of index.search(query)) {
    if (page.state === "complete") return page;
    assert.equal(page.state, "partial");
  }
  assert.fail("Scan did not complete");
}

function ids(index: PassageIndex, query: PassageQuery) {
  return finish(index, query).hits.map(hit => hit.passageId);
}

test("literal retrieval verifies a Chinese phrase before limiting, without a model", () => {
  const index = new PassageIndex();
  const text = "🚆 退款期限（离站前）";
  const address = "file:37:9/cell:表|7";
  index.replace(note, [
    passage("a", "退款确认，款期不符，期限待核"),
    { passageId: "b", text, address },
  ]);
  const result = finish(index, { literal: "退款期限", limit: 1 });
  assert.equal(result.matched, 1);
  assert.deepEqual(result.hits, [
    { ...note, passageId: "b", address, span: { from: 3, to: 7 } },
  ]);
  assert.deepEqual(ids(index, { literal: "期" }), ["a", "b"]);
  assert.deepEqual(ids(index, { literal: "期限（离" }), ["b"]);
});

test("mixed scripts, identifiers, combining marks and punctuation are literal UTF-16 slices", () => {
  const index = new PassageIndex();
  const text = "İ🚆 Ref_12车站.A+[i] (e\u0301)\r\n𠀀";
  index.replace(note, [passage("b", text), passage("a", "Ref_12车站xAAAAi é")]);
  for (const needle of ["f_12车", ".A+[i]", "(", "e\u0301", "\r\n𠀀", "🚆", " "]) {
    const hit = finish(index, { literal: needle }).hits.find(hit => hit.passageId === "b");
    assert.ok(hit?.span);
    assert.equal(text.slice(hit.span.from, hit.span.to), needle);
  }
  assert.deepEqual(ids(index, { literal: "REF_12车站.a+[i]" }), ["b"]);
  assert.deepEqual(ids(index, { literal: "ref", matchCase: true }), []);
  assert.deepEqual(ids(index, { literal: "Ref", matchCase: true }), ["a", "b"]);
  assert.deepEqual(ids(index, { literal: "é" }), ["a"]);
});

test("regular expression operators are ordinary source text even when used alone", () => {
  const index = new PassageIndex();
  const symbols = ".*+?^$()[]{}|\\";
  index.replace(note, [passage("present", symbols), passage("absent", "plain")]);
  for (const literal of symbols) assert.deepEqual(ids(index, { literal }), ["present"]);
});

test("equal hits use opaque source then passage IDs, not paths or insertion order", () => {
  const inputs = [
    { ...note, sourceId: "a|b" },
    { ...note, sourceId: "a" },
  ];
  for (const order of [inputs, inputs.slice().reverse()]) {
    const index = new PassageIndex();
    for (const source of order) {
      index.replace(source, [passage("c", "中文 text"), passage("b|c", "中文 text")]);
    }
    const result = finish(index, { literal: "text", limit: 3, batchSize: 1 });
    assert.equal(result.matched, 4);
    assert.deepEqual(result.hits.map(hit => [hit.sourceId, hit.passageId]), [
      ["a", "b|c"], ["a", "c"], ["a|b", "b|c"],
    ]);
  }
});

test("replacement only retires that source; a rename changes the route, not the citation", () => {
  const index = new PassageIndex();
  const other = { ...note, sourceId: "other" };
  const edit = { ...note, sequence: 2, revision: "v2" };
  const before = passage("1", "before");
  assert.ok(index.replace(note, [before, passage("2", "removed")]));
  assert.ok(index.replace(other, [before]));
  assert.ok(index.replace(edit, [passage("1", "after")]));
  assert.deepEqual(ids(index, { literal: "removed" }), []);
  assert.deepEqual(finish(index, { literal: "before" }).hits.map(hit => hit.sourceId), ["other"]);
  assert.equal(index.replace(note, [before]), false);
  assert.equal(index.replace({ ...edit, revision: "other" }, [before]), false);
  assert.equal(index.rename(note, 4, "wrong"), false);
  assert.equal(index.rename(edit, 1, "backwards"), false);
  assert.ok(index.rename(edit, 3, "Moved.md"));
  assert.equal(index.remove(note.sourceId, 2), false);
  assert.deepEqual(finish(index, { literal: "after" }).hits, [
    { ...edit, sequence: 3, path: "Moved.md", passageId: "1", address: before.address, span: { from: 0, to: 5 } },
  ]);
});

test("deletion fences both delayed first loads and stale replays of the same revision", () => {
  const index = new PassageIndex();
  const rows = [passage("p", "gone")];
  assert.ok(index.remove(note.sourceId, 2));
  assert.equal(index.replace(note, rows), false);
  const current = { ...note, sequence: 3 };
  assert.ok(index.replace(current, rows));
  assert.ok(index.remove(note.sourceId, 4));
  assert.equal(index.rename(current, 5, "lost"), false);
  assert.equal(index.replace(current, rows), false);
  assert.equal(index.replace({ ...note, sequence: 4 }, rows), false);
  assert.deepEqual(ids(index, { literal: "gone" }), []);
  assert.ok(index.replace({ ...note, sequence: 5 }, [passage("p", "restored")]));
  assert.deepEqual(ids(index, { literal: "restored" }), ["p"]);
});

test("a rejected batch cannot publish a partial source or mutate a prior result", () => {
  const index = new PassageIndex();
  const source: PassageSource = { ...note };
  const row = passage("p", "safe");
  index.replace(source, [row]);
  const hit = finish(index, { literal: "safe" }).hits[0]!;
  const edit = { ...note, sequence: 2 };
  const duplicate = passage("p", "unpublished");
  assert.throws(() => index.replace(edit, [duplicate, duplicate]));
  assert.throws(() => index.replace({ ...edit, sequence: Infinity }, []));
  assert.throws(() => index.replace(edit, [{ ...duplicate, address: "" }]));
  row.text = "mutated";
  row.address = "";
  Object.assign(source, { path: "mutated" });
  assert.deepEqual(ids(index, { literal: "unpublished" }), []);
  assert.deepEqual(ids(index, { literal: "safe" }), ["p"]);
  assert.ok(index.rename(note, 2, "new"));
  assert.equal(hit.path, note.path);
  assert.equal(finish(index, { literal: "safe" }).hits[0]?.address, duplicate.address);
});

test("a common term stays searchable after most occurrences are retired and when it returns", () => {
  const index = new PassageIndex();
  const batch = Array.from({ length: 100 }, (_, i) => passage(String(i), "蓝车 common"));
  for (let i = 0; i < 41; i++) index.replace({ ...note, sourceId: String(i) }, batch);
  assert.equal(finish(index, { literal: "蓝车" }).matched, 4_100);
  for (let i = 0; i < 40; i++) index.remove(String(i), 2);
  assert.equal(finish(index, { literal: "common" }).matched, 100);
  index.remove("40", 2);
  index.replace(note, [passage("a", "红车"), passage("b", "蓝车")]);
  const result = finish(index, { literal: "蓝" });
  assert.equal(result.checked, 1);
  assert.equal(result.hits[0]?.passageId, "b");
});

test("a change invalidates both paused and not-yet-started searches", () => {
  const index = new PassageIndex();
  index.replace(note, [passage("x", "match"), passage("y", "match")]);
  const query = { literal: "match", batchSize: 1 };
  const paused = index.search(query);
  const pending = index.search(query);
  assert.equal(paused.next().value?.state, "partial");
  index.remove(note.sourceId, 2);
  for (const scan of [paused, pending]) {
    assert.deepEqual(scan.next().value, { state: "stale" });
    assert.ok(scan.next().done);
  }
});

test("a rare phrase narrows work; each page reports bounded work and never claims a partial count is final", () => {
  const index = new PassageIndex();
  index.replace(note, Array.from({ length: 19 }, (_, i) => passage(String(i), i === 9 ? "绿车 once" : "火车 common")));
  const rare = finish(index, { literal: "绿车" });
  assert.equal(rare.checked, 1);
  const pages = [...index.search({ literal: "车", batchSize: 5, limit: 2 })];
  assert.deepEqual(pages.map(p => p.state === "stale" ? p.state : [p.state, p.checked, p.hits.length]), [
    ["partial", 5, 2], ["partial", 10, 2], ["partial", 15, 2], ["complete", 19, 2],
  ]);
  assert.throws(() => index.search({ literal: "" }));
  assert.throws(() => index.search({ literal: "a".repeat(2_001) }));
  for (const limit of [0, -1, 1.25, 201, NaN]) assert.throws(() => index.search({ literal: "火", limit }));
  for (const batchSize of [0, Infinity, 257]) assert.throws(() => index.search({ literal: "火", batchSize }));
});
