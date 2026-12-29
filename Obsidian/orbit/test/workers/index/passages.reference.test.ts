import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import {
  PassageIndex, type Passage, type PassageQuery, type PassageSource, type PassageVector, type PassageVersion,
  type VectorSpace,
} from "../../../src/workers/index/passages.ts";

interface ReferenceRow {
  passageId: string;
  address: string;
  text: string;
  values?: Int8Array | Float32Array;
  squared?: number;
}

interface ReferenceEntry {
  sequence: number;
  live?: {
    source: { sourceId: string; sequence: number; revision: string; path: string };
    rows: Map<string, ReferenceRow>;
  };
}

function escapeLiteral(value: string) {
  return value.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
}

class ReferencePassageIndex {
  readonly #space: VectorSpace | undefined;
  readonly #sources = new Map<string, ReferenceEntry>();

  constructor(space?: VectorSpace) {
    this.#space = space ? { ...space } : undefined;
  }

  #key(value: string) {
    if (typeof value !== "string" || !value || value.length > 8_192) throw new RangeError("Invalid key");
    return value;
  }

  #vector(vector: PassageVector) {
    const space = this.#space;
    if (!space || vector.fingerprint !== space.fingerprint || vector.values.length !== space.dimensions) {
      throw new RangeError("Incompatible space");
    }
    const values = space.format === "int8" && vector.values instanceof Int8Array
      ? new Int8Array(vector.values)
      : space.format === "float32" && vector.values instanceof Float32Array
        ? new Float32Array(vector.values)
        : undefined;
    if (!values) throw new RangeError("Incompatible format");
    let squared = 0;
    for (let i = 0; i < values.length; i++) squared += values[i]! * values[i]!;
    if (!Number.isFinite(squared) || squared === 0) throw new RangeError("Invalid norm");
    return { values, squared };
  }

  replace(source: PassageSource, passages: readonly Passage[]) {
    this.#key(source.sourceId);
    if (!Number.isSafeInteger(source.sequence) || source.sequence < 0) throw new RangeError("Invalid sequence");
    const previous = this.#sources.get(source.sourceId);
    if (previous && source.sequence <= previous.sequence) return false;
    if (passages.length > 4_096) throw new RangeError("Too many passages");
    this.#key(source.revision);
    this.#key(source.path);
    const rows = new Map<string, ReferenceRow>();
    for (const item of passages) {
      if (rows.has(item.passageId)) throw new RangeError("Duplicate passage");
      if (typeof item.text !== "string" || item.text.length > 8_192) throw new RangeError("Invalid text");
      const vec = item.vector === undefined ? undefined : this.#vector(item.vector);
      this.#key(item.passageId);
      this.#key(item.address);
      rows.set(item.passageId, {
        passageId: item.passageId,
        address: item.address,
        text: item.text,
        ...(vec ? { values: vec.values, squared: vec.squared } : {}),
      });
    }
    this.#sources.set(source.sourceId, { sequence: source.sequence, live: { source: { ...source }, rows } });
    return true;
  }

  remove(sourceId: string, sequence: number) {
    this.#key(sourceId);
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new RangeError("Invalid sequence");
    const previous = this.#sources.get(sourceId);
    if (previous && sequence <= previous.sequence) return false;
    this.#sources.set(sourceId, { sequence });
    return true;
  }

  rename(current: PassageVersion, nextSequence: number, path: string) {
    const entry = this.#sources.get(current.sourceId);
    if (!entry?.live) return false;
    const live = entry.live.source;
    if (live.sequence !== current.sequence || live.revision !== current.revision) return false;
    if (!Number.isSafeInteger(nextSequence) || nextSequence < 0) throw new RangeError("Invalid sequence");
    if (nextSequence <= entry.sequence) return false;
    this.#key(path);
    live.path = path;
    live.sequence = nextSequence;
    entry.sequence = nextSequence;
    return true;
  }

  attach(current: PassageVersion, passageId: string, vector: PassageVector) {
    const entry = this.#sources.get(current.sourceId);
    if (!entry?.live) return false;
    const live = entry.live.source;
    if (live.sequence !== current.sequence || live.revision !== current.revision) return false;
    const row = entry.live.rows.get(passageId);
    if (!row || row.values) return false;
    const vec = this.#vector(vector);
    row.values = vec.values;
    row.squared = vec.squared;
    return true;
  }

  liveSource(sourceId: string) {
    return this.#sources.get(sourceId)?.live;
  }

  search({ literal, matchCase = false, vector, limit = 20 }: PassageQuery) {
    const pattern = literal === undefined ? undefined : new RegExp(escapeLiteral(literal), matchCase ? "" : "i");
    const query = vector === undefined ? undefined : this.#vector(vector);
    const matches: Array<{
      source: PassageSource;
      row: ReferenceRow;
      from: number;
      score: number;
    }> = [];
    for (const entry of this.#sources.values()) {
      if (!entry.live) continue;
      for (const row of entry.live.rows.values()) {
        if (query && !row.values) continue;
        const from = pattern ? row.text.search(pattern) : 0;
        if (from < 0) continue;
        let score = 0;
        if (query) {
          let dot = 0;
          for (let i = 0; i < query.values.length; i++) dot += query.values[i]! * row.values![i]!;
          score = Math.max(-1, Math.min(1, dot / Math.sqrt(query.squared * row.squared!)));
        }
        matches.push({ source: entry.live.source, row, from, score });
      }
    }
    matches.sort((left, right) => {
      if (left.score !== right.score) return right.score - left.score;
      if (left.source.sourceId !== right.source.sourceId) {
        return left.source.sourceId < right.source.sourceId ? -1 : 1;
      }
      return left.row.passageId < right.row.passageId ? -1 : 1;
    });
    return {
      matched: matches.length,
      hits: matches.slice(0, limit).map(({ source, row, from, score }) => ({
        ...source,
        passageId: row.passageId,
        address: row.address,
        ...(pattern && literal !== undefined ? { span: { from, to: from + literal.length } } : {}),
        ...(query ? { score } : {}),
      })),
    };
  }

  rebuild() {
    const rebuilt = new PassageIndex(this.#space);
    for (const entry of this.#sources.values()) {
      if (!entry.live) continue;
      const passages: Passage[] = [...entry.live.rows.values()].map(row => ({
        passageId: row.passageId,
        address: row.address,
        text: row.text,
        ...(row.values && this.#space ? { vector: { fingerprint: this.#space.fingerprint, values: row.values } } : {}),
      }));
      rebuilt.replace(entry.live.source, passages);
    }
    return rebuilt;
  }
}

function finish(index: PassageIndex, query: PassageQuery) {
  let previous = 0;
  for (const page of index.search(query)) {
    assert.notEqual(page.state, "stale");
    if (page.state === "stale") assert.fail("Unexpected stale scan");
    assert.ok(page.checked >= previous);
    assert.ok(page.checked - previous <= (query.batchSize ?? 256));
    assert.ok(page.hits.length <= (query.limit ?? 20));
    previous = page.checked;
    if (page.state === "complete") return page;
  }
  assert.fail("Scan did not complete");
}

function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const corpus = [
  "🚆 退款期限（离站前） repeat 退款期限",
  "退款确认，款期不符，期限待核",
  "Café e\u0301 é Éclair ÜBER Straße İ ı",
  "Ref_12车站.A+[i] (e\u0301)\r\n𠀀👨‍👩‍👧‍👦",
  "alpha ALPHA Alpha __proto__ constructor toString",
  "中文 English 123 mixed_id a.b x+y .*+?^$()[]{}|\\",
  "𠀀 CJK-ExtB 福 compat \uFEFF BOM line1\nline2",
  "",
  "repeat mention foo bar FOO baz foo",
];

const needles = [
  "退款期限", "期", "期限（离", "Ref_12车", "REF_12车站.a+[i]",
  "é", "e\u0301", "Éclair", "éclair", "café", "İ", "𠀀", "🚆", "👨‍👩‍👧‍👦",
  "__proto__", "constructor", "ALPHA", "FOO", "a.b", ".*+?^$", "\r\n𠀀", "line1\nline2", "福",
];

test("independent reference agrees across incremental edits, re-add after deletion, mixed scripts and ties without or with a model", { tags: ["store.parsed-index"] }, () => {
  const modes = ["none", "int8", "float32"] as const;
  for (const mode of modes) {
    const nextRand = prng(mode === "none" ? 101 : mode === "int8" ? 202 : 303);
    const pick = <T,>(items: readonly T[]) => items[Math.floor(nextRand() * items.length)]!;
    const space: VectorSpace | undefined = mode === "none"
      ? undefined
      : { fingerprint: "ref." + mode, format: mode, dimensions: 4 };
    const sut = new PassageIndex(space);
    const reference = new ReferencePassageIndex(space);
    const sourceIds = ["s0", "s1", "s|a", "s|b", "__proto__", "constructor", "中文源"];
    const history: PassageVersion[] = [];

    const makeVector = (incompatible: boolean): PassageVector => {
      const fingerprint = incompatible ? "other.space" : (space?.fingerprint ?? "none");
      const values = mode === "float32"
        ? Float32Array.of(Math.floor(nextRand() * 5) - 2, Math.floor(nextRand() * 5) - 2, Math.floor(nextRand() * 5) - 2, 1)
        : Int8Array.of(Math.floor(nextRand() * 5) - 2, Math.floor(nextRand() * 5) - 2, Math.floor(nextRand() * 5) - 2, 1);
      return { fingerprint, values };
    };

    for (let step = 0; step < 240; step++) {
      const action = nextRand();
      const sourceId = pick(sourceIds);
      const currentLive = reference.liveSource(sourceId);
      const currentSeq = currentLive?.source.sequence ?? step;

      if (action < 0.45) {
        const stale = nextRand() < 0.25 && currentLive !== undefined;
        const sequence = stale ? Math.max(0, currentSeq - Math.floor(nextRand() * 2)) : currentSeq + 1 + Math.floor(nextRand() * 3);
        const revision = "rev-" + Math.floor(nextRand() * 3);
        const source: PassageSource = { sourceId, sequence, revision, path: "vault/" + sourceId + "/" + step + ".md" };
        const count = nextRand() < 0.15 ? 0 : 1 + Math.floor(nextRand() * 4);
        const corrupt = nextRand() < 0.12;
        const passages: Passage[] = [];
        for (let i = 0; i < count; i++) {
          const passageId = corrupt && i === 1 ? passages[0]!.passageId : "p" + Math.floor(nextRand() * 5) + "_" + i;
          const address = sourceId + "/block:" + passageId + "|seq" + sequence;
          const includeVector = space !== undefined && nextRand() < 0.5;
          passages.push({
            passageId,
            address,
            text: pick(corpus),
            ...(includeVector ? { vector: makeVector(corrupt && i === count - 1) } : {}),
          });
        }
        let expected: boolean | undefined;
        let actual: boolean | undefined;
        let expectedError = false;
        let actualError = false;
        try { expected = reference.replace(source, passages); } catch { expectedError = true; }
        try { actual = sut.replace(source, passages); } catch { actualError = true; }
        assert.equal(actualError, expectedError);
        if (!expectedError) {
          assert.equal(actual, expected);
          if (expected) history.push({ sourceId, sequence, revision });
        }
      } else if (action < 0.65) {
        const sequence = nextRand() < 0.25 ? Math.max(0, currentSeq - 1) : currentSeq + 1 + Math.floor(nextRand() * 2);
        assert.equal(sut.remove(sourceId, sequence), reference.remove(sourceId, sequence));
      } else if (action < 0.8) {
        const version = history.length && nextRand() < 0.6
          ? pick(history)
          : currentLive
            ? { sourceId, sequence: currentLive.source.sequence, revision: currentLive.source.revision }
            : { sourceId, sequence: 1, revision: "rev-0" };
        const nextSequence = nextRand() < 0.2 ? version.sequence : version.sequence + 1 + Math.floor(nextRand() * 2);
        const moved = "moved/" + step + "/" + version.sourceId + ".md";
        const expected = reference.rename(version, nextSequence, moved);
        assert.equal(sut.rename(version, nextSequence, moved), expected);
        if (expected) history.push({ sourceId: version.sourceId, sequence: nextSequence, revision: version.revision });
      } else {
        const version = history.length && nextRand() < 0.5
          ? pick(history)
          : currentLive
            ? { sourceId, sequence: currentLive.source.sequence, revision: currentLive.source.revision }
            : { sourceId, sequence: 1, revision: "rev-0" };
        const target = reference.liveSource(version.sourceId);
        const passageId = target && target.rows.size && nextRand() < 0.7 ? pick([...target.rows.keys()]) : "p0_0";
        const vec = makeVector(nextRand() < 0.15);
        let expected: boolean | undefined;
        let actual: boolean | undefined;
        let expectedError = false;
        let actualError = false;
        try { expected = reference.attach(version, passageId, vec); } catch { expectedError = true; }
        try { actual = sut.attach(version, passageId, vec); } catch { actualError = true; }
        assert.equal(actualError, expectedError);
        if (!expectedError) assert.equal(actual, expected);
      }

      if (step % 40 === 39) {
        const rebuilt = reference.rebuild();
        for (let q = 0; q < 8; q++) {
          const literal = pick(needles);
          const matchCase = nextRand() < 0.4;
          const limit = 1 + Math.floor(nextRand() * 8);
          const batchSize = 1 + Math.floor(nextRand() * 4);
          const textQuery: PassageQuery = { literal, matchCase, limit, batchSize };
          const expectedText = reference.search(textQuery);
          const actualText = finish(sut, textQuery);
          const rebuiltText = finish(rebuilt, textQuery);
          assert.equal(actualText.matched, expectedText.matched);
          assert.deepEqual(actualText.hits, expectedText.hits);
          assert.deepEqual(actualText.hits, rebuiltText.hits);
          for (const hit of actualText.hits) {
            const row = reference.liveSource(hit.sourceId)?.rows.get(hit.passageId);
            assert.ok(row);
            assert.equal(hit.address, row.address);
            assert.ok(hit.span);
            const slice = row.text.slice(hit.span.from, hit.span.to);
            if (matchCase) assert.equal(slice, literal);
            else assert.ok(new RegExp("^" + escapeLiteral(literal) + "$", "i").test(slice));
          }
          if (space) {
            const vec = makeVector(false);
            for (const query of [{ vector: vec, limit, batchSize }, { literal, matchCase, vector: vec, limit, batchSize }] as PassageQuery[]) {
              const expected = reference.search(query);
              const actual = finish(sut, query);
              const fromRebuild = finish(rebuilt, query);
              assert.equal(actual.matched, expected.matched);
              assert.deepEqual(actual.hits, expected.hits);
              assert.deepEqual(actual.hits, fromRebuild.hits);
            }
          }
        }
      }
    }
  }
});

test("repeat mentions, mixed normalization and astral prefixes keep first-hit UTF-16 slices exact", () => {
  const index = new PassageIndex();
  const source: PassageSource = { sourceId: "doc:norm", sequence: 1, revision: "r1", path: "Norm.md" };
  const text = "🚆A🚆 foo FOO foo e\u0301 E\u0301 é 𠀀👨‍👩‍👧‍👦line1\nline2";
  index.replace(source, [
    { passageId: "empty", address: "doc:norm#empty", text: "" },
    { passageId: "mixed", address: "doc:norm#mixed", text },
  ]);
  const firstInsensitive = finish(index, { literal: "FOO" });
  assert.equal(firstInsensitive.matched, 1);
  assert.deepEqual(firstInsensitive.hits[0]?.span, { from: 6, to: 9 });
  assert.equal(text.slice(6, 9), "foo");

  const firstSensitive = finish(index, { literal: "FOO", matchCase: true });
  assert.deepEqual(firstSensitive.hits[0]?.span, { from: 10, to: 13 });
  assert.equal(text.slice(10, 13), "FOO");

  const nfdSensitive = finish(index, { literal: "E\u0301", matchCase: true });
  assert.deepEqual(nfdSensitive.hits[0]?.span, { from: 21, to: 23 });
  assert.equal(text.slice(21, 23), "E\u0301");

  const nfdInsensitive = finish(index, { literal: "E\u0301", matchCase: false });
  assert.deepEqual(nfdInsensitive.hits[0]?.span, { from: 18, to: 20 });
  assert.equal(text.slice(18, 20), "e\u0301");

  const nfc = finish(index, { literal: "é" });
  assert.deepEqual(nfc.hits[0]?.span, { from: 24, to: 25 });
  assert.equal(text.slice(24, 25), "é");

  const crossLine = finish(index, { literal: "line1\nline2" });
  assert.ok(crossLine.hits[0]?.span);
  assert.equal(text.slice(crossLine.hits[0].span.from, crossLine.hits[0].span.to), "line1\nline2");
});

test("subarray views, extreme float32 magnitudes and sequence zero rank deterministically without buffer aliasing", () => {
  const space: VectorSpace = { fingerprint: "f32.bounds", format: "float32", dimensions: 2 };
  const index = new PassageIndex(space);
  const backing = new Float32Array([999, 999, 3, 4, 1e-45, 0, 3e38, 0]);
  const subMid = backing.subarray(2, 4);
  const subMin = backing.subarray(4, 6);
  const subMax = backing.subarray(6, 8);
  assert.equal(subMid.byteOffset, 8);
  assert.ok(index.replace({ sourceId: "zero", sequence: 0, revision: "r0", path: "Zero.md" }, [
    { passageId: "mid", address: "z/mid", text: "mid", vector: { fingerprint: space.fingerprint, values: subMid } },
    { passageId: "min", address: "z/min", text: "min", vector: { fingerprint: space.fingerprint, values: subMin } },
    { passageId: "max", address: "z/max", text: "max", vector: { fingerprint: space.fingerprint, values: subMax } },
  ]));
  assert.equal(index.remove("zero", 0), false);
  backing.fill(-999);
  const result = finish(index, { vector: { fingerprint: space.fingerprint, values: Float32Array.of(1, 0) } });
  assert.deepEqual(result.hits.map(hit => [hit.passageId, hit.score, hit.sequence]), [
    ["max", 1, 0],
    ["min", 1, 0],
    ["mid", 0.6, 0],
  ]);
});

test("stale, duplicate and rejected updates never invalidate active scans or lose vectors across rename", () => {
  const space: VectorSpace = { fingerprint: "int8.live", format: "int8", dimensions: 2 };
  const index = new PassageIndex(space);
  const current: PassageSource = { sourceId: "note:1", sequence: 2, revision: "v2", path: "A.md" };
  index.replace(current, [
    { passageId: "a", address: "addr/a", text: "match", vector: { fingerprint: space.fingerprint, values: Int8Array.of(1, 0) } },
    { passageId: "b", address: "addr/b", text: "match" },
  ]);
  const literalScan = index.search({ literal: "match", batchSize: 1 });
  const vectorScan = index.search({ vector: { fingerprint: space.fingerprint, values: Int8Array.of(1, 0) }, batchSize: 1 });
  assert.equal(literalScan.next().value?.state, "partial");
  assert.equal(index.replace({ ...current, sequence: 1 }, []), false);
  assert.equal(index.remove(current.sourceId, 2), false);
  assert.equal(index.rename({ ...current, revision: "v1" }, 3, "B.md"), false);
  assert.equal(index.attach({ ...current, sequence: 1 }, "b", { fingerprint: space.fingerprint, values: Int8Array.of(0, 1) }), false);
  assert.equal(index.attach(current, "a", { fingerprint: space.fingerprint, values: Int8Array.of(0, 1) }), false);
  assert.throws(() => index.replace({ ...current, sequence: 3 }, [{ passageId: "x", address: "", text: "bad" }]));
  assert.throws(() => index.attach(current, "b", { fingerprint: "wrong", values: Int8Array.of(0, 1) }));
  assert.equal(literalScan.next().value?.state, "complete");
  assert.equal(vectorScan.next().value?.state, "complete");

  assert.ok(index.rename(current, 3, "Renamed.md"));
  const afterRename = finish(index, { vector: { fingerprint: space.fingerprint, values: Int8Array.of(1, 0) } });
  assert.deepEqual(afterRename.hits, [
    { sourceId: "note:1", sequence: 3, revision: "v2", path: "Renamed.md", passageId: "a", address: "addr/a", score: 1 },
  ]);
});

test("worker threads run index updates and searches over structured-cloned typed arrays", async () => {
  const moduleUrl = new URL("../../../src/workers/index/passages.ts", import.meta.url).href;
  const worker = new Worker(`
    import { parentPort } from "node:worker_threads";
    import { PassageIndex } from ${JSON.stringify(moduleUrl)};
    parentPort.once("message", ({ space, source, passages, attachVec, queryVec }) => {
      const index = new PassageIndex(space);
      const replaced = index.replace(source, passages);
      const attached = index.attach(source, "p2", attachVec);
      const literal = [...index.search({ literal: "退款期限" })].at(-1);
      const dense = [...index.search({ vector: queryVec })].at(-1);
      parentPort.postMessage({ replaced, attached, literal, dense });
    });
  `, { eval: true });
  try {
    const result = await new Promise<{
      replaced: boolean;
      attached: boolean;
      literal: { state: string; hits: Array<{ passageId: string; span?: { from: number; to: number } }> };
      dense: { state: string; hits: Array<{ passageId: string; score?: number }> };
    }>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.postMessage({
        space: { fingerprint: "worker.1", format: "int8", dimensions: 2 },
        source: { sourceId: "w:1", sequence: 1, revision: "r1", path: "W.md" },
        passages: [
          { passageId: "p1", address: "w:1#1", text: "🚆 退款期限", vector: { fingerprint: "worker.1", values: Int8Array.of(3, 4) } },
          { passageId: "p2", address: "w:1#2", text: "款期不符" },
        ],
        attachVec: { fingerprint: "worker.1", values: Int8Array.of(0, 5) },
        queryVec: { fingerprint: "worker.1", values: Int8Array.of(6, 8) },
      });
    });
    assert.equal(result.replaced, true);
    assert.equal(result.attached, true);
    assert.equal(result.literal.state, "complete");
    assert.deepEqual(result.literal.hits[0]?.span, { from: 3, to: 7 });
    assert.equal(result.dense.state, "complete");
    assert.deepEqual(result.dense.hits.map(hit => [hit.passageId, hit.score]), [["p1", 1], ["p2", 0.8]]);
  } finally {
    await worker.terminate();
  }
});
