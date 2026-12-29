import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  PassageIndex, type PassageQuery, type PassageSource, type PassageVector,
} from "../../../src/workers/index/passages.ts";

const note = { sourceId: "file:37:9", sequence: 1, revision: "v1", path: "出行/Plan.md" };

function passage(passageId: string) {
  return { passageId, address: "row/表:" + passageId };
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

function embedded(passageId: string) {
  return { ...passage(passageId), vector: vector(1, 0) };
}

test("equal hits use opaque source then passage IDs, not paths or insertion order", () => {
  const inputs = [
    { ...note, sourceId: "a|b" },
    { ...note, sourceId: "a" },
  ];
  for (const order of [inputs, inputs.slice().reverse()]) {
    const index = new PassageIndex(space);
    for (const source of order) {
      index.replace(source, [embedded("c"), embedded("b|c")]);
    }
    const result = finish(index, { vector: vector(1, 0), limit: 3, batchSize: 1 });
    assert.equal(result.matched, 4);
    assert.deepEqual(result.hits.map(hit => [hit.sourceId, hit.passageId]), [
      ["a", "b|c"], ["a", "c"], ["a|b", "b|c"],
    ]);
  }
});

test("replacement only retires that source; a rename changes the route, not the citation", { tags: ["store.parsed-index"] }, () => {
  const index = new PassageIndex(space);
  const other = { ...note, sourceId: "other" };
  const edit = { ...note, sequence: 2, revision: "v2" };
  const before = embedded("1");
  assert.ok(index.replace(note, [before, embedded("2")]));
  assert.ok(index.replace(other, [before]));
  assert.ok(index.replace(edit, [embedded("1")]));
  assert.deepEqual(ids(index, { vector: vector(1, 0) }), ["1", "1"]);
  assert.equal(finish(index, { vector: vector(1, 0) }).hits.find(hit => hit.sourceId === "other")?.path, note.path);
  assert.equal(index.replace(note, [before]), false);
  assert.equal(index.replace({ ...edit, revision: "other" }, [before]), false);
  assert.equal(index.rename(note, 4, "wrong"), false);
  assert.equal(index.rename(edit, 1, "backwards"), false);
  assert.ok(index.rename(edit, 3, "Moved.md"));
  assert.equal(index.remove(note.sourceId, 2), false);
  assert.deepEqual(finish(index, { vector: vector(1, 0), include: id => id === note.sourceId }).hits, [
    { ...edit, sequence: 3, path: "Moved.md", passageId: "1", address: before.address, score: 1 },
  ]);
});

test("deletion fences both delayed first loads and stale replays of the same revision", () => {
  const index = new PassageIndex(space);
  const rows = [embedded("p")];
  assert.ok(index.remove(note.sourceId, 2));
  assert.equal(index.replace(note, rows), false);
  const current = { ...note, sequence: 3 };
  assert.ok(index.replace(current, rows));
  assert.ok(index.remove(note.sourceId, 4));
  assert.equal(index.rename(current, 5, "lost"), false);
  assert.equal(index.replace(current, rows), false);
  assert.equal(index.replace({ ...note, sequence: 4 }, rows), false);
  assert.deepEqual(ids(index, { vector: vector(1, 0) }), []);
  assert.ok(index.replace({ ...note, sequence: 5 }, [embedded("p")]));
  assert.deepEqual(ids(index, { vector: vector(1, 0) }), ["p"]);
});

test("a rejected batch cannot publish a partial source or mutate a prior result", () => {
  const index = new PassageIndex(space);
  const source: PassageSource = { ...note };
  const row = embedded("p");
  index.replace(source, [row]);
  const hit = finish(index, { vector: vector(1, 0) }).hits[0]!;
  const edit = { ...note, sequence: 2 };
  const duplicate = embedded("p");
  assert.throws(() => index.replace(edit, [duplicate, duplicate]));
  assert.throws(() => index.replace({ ...edit, sequence: Infinity }, []));
  assert.throws(() => index.replace(edit, [{ ...duplicate, address: "" }]));
  row.vector.values.fill(-1);
  row.address = "";
  Object.assign(source, { path: "mutated" });
  assert.equal(finish(index, { vector: vector(1, 0) }).hits[0]?.score, 1);
  assert.deepEqual(ids(index, { vector: vector(1, 0) }), ["p"]);
  assert.ok(index.rename(note, 2, "new"));
  assert.equal(hit.path, note.path);
  assert.equal(finish(index, { vector: vector(1, 0) }).hits[0]?.address, duplicate.address);
});

test("invalid bounds never advance the source sequence or partially retire valid vectors", () => {
  const index = new PassageIndex(space);
  const row = embedded("one");
  const next = { ...note, sequence: 2 };
  assert.ok(index.replace(note, [row]));
  assert.throws(() => index.replace(next, Array(4_097).fill(row)), /Too many passages/);
  assert.throws(() => index.replace(next, [{ ...embedded("two"), address: "读".repeat(8_193) }]));
  assert.throws(() => index.remove(note.sourceId, Number.MAX_SAFE_INTEGER + 1));
  assert.throws(() => index.rename(note, 2, "x".repeat(8_193)));
  assert.deepEqual(ids(index, { vector: vector(1, 0) }), ["one"]);
  assert.ok(index.replace(next, []));
  assert.equal(index.replace(note, [row]), false);
  assert.deepEqual(ids(index, { vector: vector(1, 0) }), []);
});

test("a change invalidates both paused and not-yet-started searches", () => {
  const index = new PassageIndex(space);
  index.replace(note, [embedded("x"), embedded("y")]);
  const query = { vector: vector(1, 0), batchSize: 1 };
  const paused = index.search(query);
  const pending = index.search(query);
  assert.equal(paused.next().value?.state, "partial");
  index.remove(note.sourceId, 2);
  for (const scan of [paused, pending]) {
    assert.deepEqual(scan.next().value, { state: "stale" });
    assert.ok(scan.next().done);
  }
});

test("a bounded vector page reports work without treating a partial count as final", () => {
  const index = new PassageIndex(space);
  index.replace(note, Array.from({ length: 19 }, (_, i) => embedded(String(i))));
  const query = { vector: vector(1, 0) };
  const pages = [...index.search({ ...query, batchSize: 5, limit: 2 })];
  assert.deepEqual(pages.map(p => p.state === "stale" ? p.state : [p.state, p.checked, p.hits.length]), [
    ["partial", 5, 2], ["partial", 10, 2], ["partial", 15, 2], ["complete", 19, 2],
  ]);
  for (const limit of [0, -1, 1.25, 201, NaN]) assert.throws(() => index.search({ ...query, limit }));
  for (const batchSize of [0, Infinity, 257]) assert.throws(() => index.search({ ...query, batchSize }));
});

const space = { fingerprint: "offline-fixture.1", dimensions: 2, format: "int8" } as const;

function vector(x: number, y: number) {
  return { fingerprint: space.fingerprint, values: Int8Array.of(x, y) };
}

test("cosine orders typed vectors without a provider and never bypasses a required condition", () => {
  const index = new PassageIndex(space);
  index.replace(note, [
    { ...passage("image"), vector: vector(1, 0) },
    { ...passage("low"), vector: vector(7, 24) },
    { ...passage("high"), vector: vector(3, 4) },
    { ...passage("other"), vector: vector(-1, 0) },
    passage("unembedded"),
  ]);
  const query = { vector: vector(5, 0), limit: 2 };
  const dense = finish(index, query);
  assert.equal(dense.matched, 4);
  assert.equal(dense.checked, 4);
  assert.deepEqual(dense.hits.map(hit => [hit.passageId, hit.score]), [["image", 1], ["high", 0.6]]);
  const required = finish(index, { ...query, include: (_, id) => id !== "image" });
  assert.equal(required.matched, 3);
  assert.deepEqual(required.hits.map(hit => hit.passageId), ["high", "low"]);
});

test("completion belongs to one revision and sequence, including delete and recreate with identical bytes", () => {
  const index = new PassageIndex(space);
  const rows = [passage("p"), passage("q")];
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
  assert.ok(index.replace({ ...next, sequence: 6 }, [passage("p")]));
  assert.equal(finish(index, query).checked, 0);
});

test("space, width, encoding and nonzero finite norms are mandatory on every vector route", () => {
  const index = new PassageIndex(space);
  const row = passage("p");
  const good = vector(1, -2);
  index.replace(note, [row]);
  const wrong: PassageVector[] = [
    { ...good, fingerprint: "offline-fixture.2" },
    { ...good, values: Int8Array.of(1) },
    { ...good, values: Float32Array.of(1, -2) },
    vector(0, 0),
  ];
  for (const bad of wrong) {
    assert.throws(() => index.search({ vector: bad }));
    assert.throws(() => index.attach(note, "p", bad));
    assert.throws(() => index.replace({ ...note, sequence: 2 }, [
      { ...passage("x"), vector: good },
      { ...passage("y"), vector: bad },
    ]));
  }
  assert.deepEqual(ids(index, { vector: good }), []);
  assert.ok(index.attach(note, "p", good));
  const float = new PassageIndex({ ...space, format: "float32" });
  float.replace(note, [row]);
  for (const x of [NaN, Infinity, -Infinity]) {
    assert.throws(() => float.attach(note, "p", { ...good, values: Float32Array.of(x, 1) }));
  }
  assert.throws(() => float.search({ vector: good }));
  assert.throws(() => new PassageIndex({ ...space, fingerprint: "" }));
  for (const dimensions of [0, 1.5, Infinity, 4_097]) assert.throws(() => new PassageIndex({ ...space, dimensions }));
});

test("the engine owns its vector buffers and snapshots a query before the first slice", () => {
  const profile = { ...space, format: "float32" } as const;
  const index = new PassageIndex(profile);
  const stored = { fingerprint: space.fingerprint, values: Float32Array.of(0.125, 0) };
  const asked = { fingerprint: space.fingerprint, values: Float32Array.of(10, 0) };
  index.replace(note, [
    { ...passage("x"), vector: stored },
    { ...passage("y"), vector: { ...stored, values: Float32Array.of(0, 1) } },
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

test("vector completions invalidate semantic searches", () => {
  const index = new PassageIndex(space);
  index.replace(note, [
    { ...passage("a"), vector: vector(0, 1) },
    { ...passage("b"), vector: vector(-1, 1) },
    passage("c"),
  ]);
  const query = { vector: vector(1, 0), limit: 1, batchSize: 1 };
  const semantic = index.search(query);
  assert.equal(semantic.next().value?.state, "partial");
  assert.ok(index.attach(note, "c", vector(2, 0)));
  assert.deepEqual(semantic.next().value, { state: "stale" });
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
  const current = passage("1");
  const original = { ...passage("1"), vector: vector(-1, 0) };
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
    { vector: vector(1, 0) }, { include: id => id === copy.sourceId, vector: vector(1, 0) },
  ];
  for (const query of queries) assert.deepEqual(finish(replay, query).hits, finish(rebuilt, query).hits);
});

test("the bounded top list agrees with an independent full sort across slices and ties", () => {
  const rows = Array.from({ length: 523 }, (_, i) => ({
    ...passage(String(i)), vector: vector(i % 31 - 15, i % 11 + 1),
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
