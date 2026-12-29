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

class ReferencePassageIndex {
  readonly #space: VectorSpace;
  readonly #sources = new Map<string, ReferenceEntry>();

  constructor(space: VectorSpace) {
    this.#space = { ...space };
  }

  #key(value: string) {
    if (typeof value !== "string" || !value || value.length > 8_192) throw new RangeError("Invalid key");
    return value;
  }

  #vector(vector: PassageVector) {
    const space = this.#space;
    if (vector.fingerprint !== space.fingerprint || vector.values.length !== space.dimensions) {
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
      const vec = item.vector === undefined ? undefined : this.#vector(item.vector);
      this.#key(item.passageId);
      this.#key(item.address);
      rows.set(item.passageId, {
        passageId: item.passageId,
        address: item.address,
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

  search({ vector, include, limit = 20 }: PassageQuery) {
    const query = this.#vector(vector);
    const matches: Array<{ source: PassageSource; row: ReferenceRow; score: number }> = [];
    for (const entry of this.#sources.values()) {
      if (!entry.live) continue;
      for (const row of entry.live.rows.values()) {
        if (!row.values || (include && !include(entry.live.source.sourceId, row.passageId))) continue;
        let dot = 0;
        for (let i = 0; i < query.values.length; i++) dot += query.values[i]! * row.values[i]!;
        const score = Math.max(-1, Math.min(1, dot / Math.sqrt(query.squared * row.squared!)));
        matches.push({ source: entry.live.source, row, score });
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
      hits: matches.slice(0, limit).map(({ source, row, score }) => ({
        ...source,
        passageId: row.passageId,
        address: row.address,
        score,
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
        ...(row.values ? { vector: { fingerprint: this.#space.fingerprint, values: row.values } } : {}),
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

test("independent vector reference agrees across incremental edits, re-add after deletion, filters and ties", { tags: ["store.parsed-index"] }, () => {
  for (const mode of ["int8", "float32"] as const) {
    const nextRand = prng(mode === "int8" ? 202 : 303);
    const pick = <T,>(items: readonly T[]) => items[Math.floor(nextRand() * items.length)]!;
    const space: VectorSpace = { fingerprint: "ref." + mode, format: mode, dimensions: 4 };
    const sut = new PassageIndex(space);
    const reference = new ReferencePassageIndex(space);
    const sourceIds = ["s0", "s1", "s|a", "s|b", "__proto__", "constructor", "中文源"];
    const history: PassageVersion[] = [];

    const makeVector = (incompatible: boolean): PassageVector => {
      const fingerprint = incompatible ? "other.space" : space.fingerprint;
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
          const includeVector = nextRand() < 0.5;
          passages.push({
            passageId,
            address,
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
          const vector = makeVector(false);
          const limit = 1 + Math.floor(nextRand() * 8);
          const batchSize = 1 + Math.floor(nextRand() * 4);
          const include = (source: string, id: string) => source !== "s0" && !id.startsWith("p2");
          for (const query of [{ vector, limit, batchSize }, { vector, limit, batchSize, include }]) {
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
    { passageId: "mid", address: "z/mid", vector: { fingerprint: space.fingerprint, values: subMid } },
    { passageId: "min", address: "z/min", vector: { fingerprint: space.fingerprint, values: subMin } },
    { passageId: "max", address: "z/max", vector: { fingerprint: space.fingerprint, values: subMax } },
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
    { passageId: "a", address: "addr/a", vector: { fingerprint: space.fingerprint, values: Int8Array.of(1, 0) } },
    { passageId: "b", address: "addr/b" },
  ]);
  const vectorScan = index.search({ vector: { fingerprint: space.fingerprint, values: Int8Array.of(1, 0) }, batchSize: 1 });
  assert.equal(index.replace({ ...current, sequence: 1 }, []), false);
  assert.equal(index.remove(current.sourceId, 2), false);
  assert.equal(index.rename({ ...current, revision: "v1" }, 3, "B.md"), false);
  assert.equal(index.attach({ ...current, sequence: 1 }, "b", { fingerprint: space.fingerprint, values: Int8Array.of(0, 1) }), false);
  assert.equal(index.attach(current, "a", { fingerprint: space.fingerprint, values: Int8Array.of(0, 1) }), false);
  assert.throws(() => index.replace({ ...current, sequence: 3 }, [{ passageId: "x", address: "" }]));
  assert.throws(() => index.attach(current, "b", { fingerprint: "wrong", values: Int8Array.of(0, 1) }));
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
      const dense = [...index.search({ vector: queryVec })].at(-1);
      parentPort.postMessage({ replaced, attached, dense });
    });
  `, { eval: true });
  try {
    const result = await new Promise<{
      replaced: boolean;
      attached: boolean;
      dense: { state: string; hits: Array<{ passageId: string; score?: number }> };
    }>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.postMessage({
        space: { fingerprint: "worker.1", format: "int8", dimensions: 2 },
        source: { sourceId: "w:1", sequence: 1, revision: "r1", path: "W.md" },
        passages: [
          { passageId: "p1", address: "w:1#1", vector: { fingerprint: "worker.1", values: Int8Array.of(3, 4) } },
          { passageId: "p2", address: "w:1#2" },
        ],
        attachVec: { fingerprint: "worker.1", values: Int8Array.of(0, 5) },
        queryVec: { fingerprint: "worker.1", values: Int8Array.of(6, 8) },
      });
    });
    assert.equal(result.replaced, true);
    assert.equal(result.attached, true);
    assert.equal(result.dense.state, "complete");
    assert.deepEqual(result.dense.hits.map(hit => [hit.passageId, hit.score]), [["p1", 1], ["p2", 0.8]]);
  } finally {
    await worker.terminate();
  }
});
