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
  const textRows = notes * 4 + documents * 24;
  const total = textRows + documents * 2;
  const space = { fingerprint: "synthetic", dimensions: 256, format: "int8" } as const;
  const index = new PassageIndex(space);
  const probes = Array.from({ length: 23 }, (_, i) => (i + 3) * 13_007 % total);
  const queries = new Map<number, PassageVector>();
  let seed = 524_287;
  let row = 0;
  let textRow = 0;
  const repeated = ("检查列车到达和发车时间，确认终点是否有人接站。" +
    " Verify the train schedule and the name of the station before booking the next trip. ").repeat(4);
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
      let text = "";
      if (inFile < 24) {
        const mark = textRow % 100 === 0 ? "退款期限" : textRow % 100 === 1 ? "退款确认，款期不符，期限待核" : "乘车须知";
        text = "ref" + textRow + " " + mark + " " + repeated + " route" + textRow % 1_883;
        textRow++;
      }
      return { passageId: String(row++), address: sourceId + "/" + inFile, text, vector };
    });
    assert.ok(index.replace({ sourceId, sequence: 1, revision: "initial", path: sourceId + (pdf ? ".pdf" : ".md") }, passages));
  }
  const buildMs = performance.now() - start;
  const rssDelta = process.memoryUsage.rss() - rss;
  assert.equal(row, total);
  assert.equal(textRow, textRows);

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

  const literal = (value: string, expected: number) => {
    const result = search({ literal: value });
    assert.equal(result.matched, expected);
    return { checked: result.checked, matched: result.matched, ...timings(() => search({ literal: value })) };
  };
  const identifier = timings(i => {
    const result = search({ literal: "ref" + (i + 3) * 653 % textRows + " " });
    assert.equal(result.matched, 1);
  });
  const phrase = literal("退款期限", Math.ceil(textRows / 100));
  const common = literal("车", textRows);
  const cosine = timings(i => {
    const origin = probes[i]!;
    const result = search({ vector: queries.get(origin)! });
    assert.equal(result.checked, total);
    assert.equal(result.hits[0]?.passageId, String(origin));
  });
  const edit = timings(i => {
    const source = { sourceId: "0", sequence: i + 2, revision: "edit" + i, path: "0.md" };
    const rows = Array.from({ length: 4 }, (_, j) => ({
      passageId: String(j), address: "0/" + j, text: repeated + (j === 0 ? " revision" + i : ""),
    }));
    assert.ok(index.replace(source, rows));
    assert.equal(search({ literal: "revision" + i }).matched, 1);
  });
  console.log(JSON.stringify({ node: process.version, cpu: cpus()[0]?.model, total, textRows, buildMs, rssDelta,
    vectorBytes: total * space.dimensions, identifier, phrase, common, cosine, edit }));
}

if (isMainThread) {
  const worker = new Worker(new URL(import.meta.url), { workerData: process.argv.includes("--large") });
  worker.on("exit", code => assert.equal(code, 0));
} else if (workerData) {
  measure(10_000, 2_000);
} else {
  measure(100, 20);
}
