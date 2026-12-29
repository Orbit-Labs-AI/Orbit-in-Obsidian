import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  PassageIndex, type PassageQuery, type PassageSource, type PassageVector,
} from "../../../src/workers/index/passages.ts";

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

test("literal retrieval verifies a Chinese phrase before limiting, without a model", { tags: ["store.parsed-index"] }, () => {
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

test("replacement only retires that source; a rename changes the route, not the citation", { tags: ["store.parsed-index"] }, () => {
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

test("invalid bounds never advance the source sequence or partially retire valid text", () => {
  const index = new PassageIndex();
  const row = passage("one", "allowed");
  const next = { ...note, sequence: 2 };
  assert.ok(index.replace(note, [row]));
  assert.throws(() => index.replace(next, Array(4_097).fill(row)), /Too many passages/);
  assert.throws(() => index.replace(next, [passage("two", "读".repeat(8_193))]));
  assert.throws(() => index.remove(note.sourceId, Number.MAX_SAFE_INTEGER + 1));
  assert.throws(() => index.rename(note, 2, "x".repeat(8_193)));
  assert.deepEqual(ids(index, { literal: "allowed" }), ["one"]);
  assert.ok(index.replace(next, []));
  assert.equal(index.replace(note, [row]), false);
  assert.deepEqual(ids(index, { literal: "allowed" }), []);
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

const space = { fingerprint: "offline-fixture.1", dimensions: 2, format: "int8" } as const;

function vector(x: number, y: number) {
  return { fingerprint: space.fingerprint, values: Int8Array.of(x, y) };
}

test("cosine orders typed vectors without a provider and never bypasses a required literal", () => {
  const index = new PassageIndex(space);
  index.replace(note, [
    { ...passage("image", ""), vector: vector(1, 0) },
    { ...passage("low", "车票"), vector: vector(7, 24) },
    { ...passage("high", "🚆车票"), vector: vector(3, 4) },
    { ...passage("other", "车票"), vector: vector(-1, 0) },
    passage("unembedded", "车票"),
  ]);
  const query = { vector: vector(5, 0), limit: 2 };
  const dense = finish(index, query);
  assert.equal(dense.matched, 4);
  assert.equal(dense.checked, 4);
  assert.deepEqual(dense.hits.map(hit => [hit.passageId, hit.score]), [["image", 1], ["high", 0.6]]);
  assert.equal(dense.hits[0]?.span, undefined);
  const required = finish(index, { ...query, literal: "车票" });
  assert.equal(required.matched, 3);
  assert.deepEqual(required.hits.map(hit => hit.passageId), ["high", "low"]);
  assert.deepEqual(required.hits[0]?.span, { from: 2, to: 4 });
  assert.deepEqual(ids(index, { literal: "车票" }), ["high", "low", "other", "unembedded"]);
});

test("completion belongs to one revision and sequence, including delete and recreate with identical bytes", () => {
  const index = new PassageIndex(space);
  const rows = [passage("p", "meeting"), passage("q", "会议")];
  const next = { ...note, sequence: 2, revision: "v2" };
  const query = { vector: vector(1, 0) };
  index.replace(note, rows);
  index.replace(next, rows);
  assert.equal(index.attach(note, "p", query.vector), false);
  assert.equal(index.attach({ ...next, revision: "v1" }, "p", query.vector), false);
  assert.equal(index.attach(next, "other", query.vector), false);
  assert.ok(index.attach(next, "p", query.vector));
  assert.equal(index.attach(next, "p", vector(-1, 0)), false);
  assert.ok(index.rename(next, 3, "moved.md"));
  assert.equal(index.attach(next, "q", query.vector), false);
  const moved = { ...next, sequence: 3 };
  assert.ok(index.attach(moved, "q", vector(0, 1)));
  assert.deepEqual(finish(index, query).hits.map(h => [h.path, h.passageId, h.score]), [
    ["moved.md", "p", 1], ["moved.md", "q", 0],
  ]);
  assert.ok(index.remove(note.sourceId, 4));
  assert.equal(index.attach(moved, "p", query.vector), false);
  assert.equal(finish(index, query).checked, 0);
  assert.ok(index.replace({ ...next, sequence: 5 }, rows));
  assert.equal(index.attach(moved, "p", query.vector), false);
  assert.deepEqual(ids(index, query), []);
  assert.ok(index.attach({ ...next, sequence: 5 }, "p", query.vector));
  assert.ok(index.replace({ ...next, sequence: 6 }, [passage("p", "replaced")]));
  assert.equal(finish(index, query).checked, 0);
});

test("space, width, encoding and nonzero finite norms are mandatory on every vector route", () => {
  const index = new PassageIndex(space);
  const row = passage("p", "original");
  const good = vector(1, -2);
  index.replace(note, [row]);
  const wrong: PassageVector[] = [
    { ...good, fingerprint: "offline-fixture.2" },
    { ...good, values: Int8Array.of(1) },
    { ...good, values: Float32Array.of(1, -2) },
    vector(0, 0),
  ];
  for (const bad of wrong) {
    assert.throws(() => index.search({ literal: "original", vector: bad }));
    assert.throws(() => index.attach(note, "p", bad));
    assert.throws(() => index.replace({ ...note, sequence: 2 }, [
      { ...passage("x", "proposed"), vector: good },
      { ...passage("y", "rejected"), vector: bad },
    ]));
  }
  assert.deepEqual(ids(index, { literal: "original" }), ["p"]);
  assert.deepEqual(ids(index, { vector: good }), []);
  assert.ok(index.attach(note, "p", good));
  const float = new PassageIndex({ ...space, format: "float32" });
  float.replace(note, [row]);
  for (const x of [NaN, Infinity, -Infinity]) {
    assert.throws(() => float.attach(note, "p", { ...good, values: Float32Array.of(x, 1) }));
  }
  assert.throws(() => float.search({ vector: good }));
  assert.throws(() => new PassageIndex().search({ vector: good }));
  assert.throws(() => new PassageIndex({ ...space, fingerprint: "" }));
  for (const dimensions of [0, 1.5, Infinity, 4_097]) assert.throws(() => new PassageIndex({ ...space, dimensions }));
});

test("the engine owns its vector buffers and snapshots a query before the first slice", () => {
  const profile = { ...space, format: "float32" } as const;
  const index = new PassageIndex(profile);
  const stored = { fingerprint: space.fingerprint, values: Float32Array.of(0.125, 0) };
  const asked = { fingerprint: space.fingerprint, values: Float32Array.of(10, 0) };
  index.replace(note, [
    { ...passage("x", "first"), vector: stored },
    { ...passage("y", "second"), vector: { ...stored, values: Float32Array.of(0, 1) } },
  ]);
  Object.assign(profile, { fingerprint: "mutated" });
  stored.values.fill(-1);
  const scan = index.search({ vector: asked, batchSize: 1 });
  asked.values.fill(-1);
  const first = scan.next().value;
  assert.ok(first && first.state === "partial");
  assert.equal(first.hits[0]?.score, 1);
  Object.assign(first.hits[0]!, { score: -1, passageId: "mutated" });
  const last = scan.next().value;
  assert.ok(last && last.state === "complete");
  assert.deepEqual(last.hits.map(h => [h.passageId, h.score]), [["x", 1], ["y", 0]]);
});

test("vector completions invalidate semantic searches but do not starve text-only readers", () => {
  const index = new PassageIndex(space);
  index.replace(note, [
    { ...passage("a", "test"), vector: vector(0, 1) },
    { ...passage("b", "test"), vector: vector(-1, 1) },
    passage("c", "test"),
  ]);
  const query = { vector: vector(1, 0), limit: 1, batchSize: 1 };
  const semantic = index.search(query);
  const literal = index.search({ literal: "test", batchSize: 1 });
  assert.equal(semantic.next().value?.state, "partial");
  assert.equal(literal.next().value?.state, "partial");
  assert.ok(index.attach(note, "c", vector(2, 0)));
  assert.deepEqual(semantic.next().value, { state: "stale" });
  assert.equal([...literal].at(-1)?.state, "complete");
  assert.deepEqual(ids(index, query), ["c"]);
  const pending = index.search(query);
  index.remove(note.sourceId, 2);
  assert.deepEqual(pending.next().value, { state: "stale" });
});

test("out-of-order updates and path reuse agree with rebuilding the admitted sources", () => {
  const replay = new PassageIndex(space);
  const rebuilt = new PassageIndex(space);
  const moved = { ...note, sequence: 3, path: "new.md" };
  const copy = { ...note, sourceId: "copy" };
  const deleted = { ...note, sourceId: "gone" };
  const current = passage("1", "new Text 中文");
  const original = { ...passage("1", "old text 旧"), vector: vector(-1, 0) };
  const updated = { ...current, vector: vector(1, 0) };
  replay.replace(deleted, [original]);
  replay.replace(note, [original]);
  replay.remove(deleted.sourceId, 2);
  replay.replace({ ...note, sequence: 2 }, [current]);
  replay.rename({ ...note, sequence: 2 }, 3, moved.path);
  replay.replace(copy, [original]);
  replay.attach(moved, current.passageId, updated.vector);
  replay.replace(deleted, [updated]);
  replay.remove(note.sourceId, 1);
  replay.attach(note, current.passageId, original.vector);
  rebuilt.replace(copy, [original]);
  rebuilt.replace(moved, [updated]);
  const queries: PassageQuery[] = [
    { literal: "旧" }, { literal: "TEXT" }, { literal: "中文" },
    { vector: vector(1, 0) }, { literal: "old", vector: vector(1, 0) },
  ];
  for (const query of queries) assert.deepEqual(finish(replay, query).hits, finish(rebuilt, query).hits);
});

test("the bounded top list agrees with an independent full sort across slices and ties", () => {
  const rows = Array.from({ length: 523 }, (_, i) => ({
    ...passage(String(i), ""), vector: vector(i % 31 - 15, i % 11 + 1),
  }));
  const ranked = rows.map(row => {
    const x = row.vector.values[0]!;
    const y = row.vector.values[1]!;
    return { id: row.passageId, score: (3 * x - 4 * y) / (5 * Math.hypot(x, y)) };
  }).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  for (const order of [rows, rows.slice().reverse()]) {
    const index = new PassageIndex(space);
    index.replace(note, order);
    const pages = [...index.search({ vector: vector(3, -4), batchSize: 128, limit: 20 })];
    assert.deepEqual(pages.map(p => p.state === "stale" ? p.state : p.checked), [128, 256, 384, 512, 523]);
    const last = pages.at(-1);
    assert.ok(last && last.state === "complete");
    assert.deepEqual(last.hits.map(h => h.passageId), ranked.slice(0, 20).map(row => row.id));
  }
});

test("a list that overflowed narrows a search again once it has shrunk", { tags: ["store.parsed-index"] }, () => {
  const index = new PassageIndex();
  const put = (sourceId: string, text: (n: number) => string, count = 100) => index.replace(
    { sourceId, sequence: 1, revision: "v1", path: `${sourceId}.md` },
    Array.from({ length: count }, (_, n) => passage(String(n), text(n))),
  );
  put("kept", () => "alpha 蓝车", 1);
  for (let n = 0; n < 41; n++) put(`many-${n}`, () => "alpha 蓝车");
  for (let n = 0; n < 20; n++) put(`other-${n}`, n => `beta ${n}`);
  for (let n = 0; n < 41; n++) index.remove(`many-${n}`, 2);
  for (const literal of ["alpha", "蓝车"]) {
    const page = finish(index, { literal });
    assert.equal(page.matched, 1);
    assert.ok(page.checked <= 256, `${literal}: ${page.checked} rows checked`);
    assert.deepEqual(page.hits.map(hit => hit.passageId), ["0"]);
  }
  put("late", () => "alpha 蓝车", 1);
  const grown = finish(index, { literal: "alpha" });
  assert.equal(grown.matched, 2);
  assert.ok(grown.checked <= 256, `after a new row: ${grown.checked} rows checked`);
});
