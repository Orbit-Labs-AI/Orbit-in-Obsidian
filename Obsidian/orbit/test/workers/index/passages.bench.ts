import { strict as assert } from "node:assert";
import { cpus } from "node:os";
import { isMainThread, Worker, workerData } from "node:worker_threads";
import { PassageIndex, type PassageQuery, type PassageVector } from "../../../src/workers/index/passages.ts";

function timings(run: (trial: number) => void) {
  const ms: number[] = [];
  for (let trial = 0; trial < 23; trial++) {
    const start = performance.now();
    run(trial);
    if (trial >= 2) ms.push(performance.now() - start);
  }
  ms.sort((a, b) => a - b);
  return { medianMs: ms[10], p95Ms: ms[19] };
}

function measure(notes: number, documents: number) {
  const total = notes * 4 + documents * 26;
  const space = { fingerprint: "synthetic", dimensions: 256, format: "int8" } as const;
  const index = new PassageIndex(space);
  const probes = Array.from({ length: 23 }, (_, i) => (i + 3) * 13_007 % total);
  const queries = new Map<number, PassageVector>();
  let seed = 524_287;
  let row = 0;
  const rss = process.memoryUsage.rss();
  const start = performance.now();
  for (let file = 0; file < notes + documents; file++) {
    const pdf = file >= notes;
    const sourceId = String(file);
    const passages = Array.from({ length: pdf ? 26 : 4 }, (_, inFile) => {
      const values = new Int8Array(space.dimensions);
      for (let i = 0; i < values.length; i++) {
        seed = (Math.imul(1_664_525, seed) + 1_013_904_223) >>> 0;
        values[i] = (seed >>> 24) - 128;
      }
      const vector = { fingerprint: space.fingerprint, values };
      if (probes.includes(row)) queries.set(row, vector);
      return { passageId: String(row++), address: sourceId + "/" + inFile, vector };
    });
    assert.ok(index.replace({ sourceId, sequence: 1, revision: "initial", path: sourceId + (pdf ? ".pdf" : ".md") }, passages));
  }
  const buildMs = performance.now() - start;
  const rssDelta = process.memoryUsage.rss() - rss;
  assert.equal(row, total);

  function search(query: PassageQuery) {
    let previous = 0;
    for (const page of index.search(query)) {
      if (page.state === "stale") assert.fail("Unexpected index mutation");
      assert.ok(page.checked - previous <= 256);
      assert.ok(page.hits.length <= 20);
      if (page.state === "complete") return page;
      previous = page.checked;
    }
    assert.fail("Incomplete search");
  }

  const cosine = timings(i => {
    const origin = probes[i]!;
    const result = search({ vector: queries.get(origin)! });
    assert.equal(result.checked, total);
    assert.equal(result.hits[0]?.passageId, String(origin));
  });
  const edit = timings(i => {
    const source = { sourceId: "0", sequence: i + 2, revision: "edit" + i, path: "0.md" };
    const rows = Array.from({ length: 4 }, (_, j) => ({
      passageId: String(j), address: "0/" + j, vector: queries.get(probes[i]!)!,
    }));
    assert.ok(index.replace(source, rows));
    assert.equal(search({ vector: queries.get(probes[i]!)!, include: id => id === "0" }).matched, 4);
  });
  console.log(JSON.stringify({ node: process.version, cpu: cpus()[0]?.model, total, buildMs, rssDelta,
    vectorBytes: total * space.dimensions, cosine, edit }));
}

if (isMainThread) {
  const worker = new Worker(new URL(import.meta.url), { workerData: process.argv.includes("--large") });
  worker.on("exit", code => assert.equal(code, 0));
} else if (workerData) {
  measure(10_000, 2_000);
} else {
  measure(100, 20);
}
