import { it } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { createClock } from "../../orbit-testkit/clock.mjs";

function measured() {
  const diff = loader.createSandbox({}).source("orbit-core/ui/diff.js");
  const rows = loader.createSandbox({}).source("orbit-core/collab/row-weigh.js");
  const work = { reads: 0, diffs: 0, cells: 0 };
  class CountedMap extends Map {
    get(key) { work.reads++; return super.get(key); }
  }
  const sandbox = loader.createSandbox({}, {
    globals: { Map: CountedMap },
    overrides: {
      "../ui/diff": { ...diff, diffKeys(...args) { work.diffs++; return diff.diffKeys(...args); } },
      "./row-weigh": { ...rows, weighRows(match, old, now, edge) { work.cells += old.length * now.length; return rows.weighRows(match, old, now, edge); } },
    },
  });
  return { work, ...sandbox.source("orbit-core/collab/anchor-track.js") };
}

function rewrite(n, every) {
  const { trackAnchor, work } = measured();
  const lines = Array.from({ length: n }, (_, i) => Array.from({ length: 14 }, (_, k) => `word${i}x${k}`).join(" "));
  const changed = lines.map((line, i) => i % every === 0 ? line : line.replace(/word\d+x[456]/g, "new"));
  const text = lines.join("\n\n"), after = changed.join("\n\n");
  for (const i of [1, n - 2]) {
    const from = text.indexOf(lines[i]);
    const result = trackAnchor({ base: { text, from, to: from + lines[i].length }, versions: [{ id: "next", text: after }] });
    assert.equal(after.slice(result.from, result.to), changed[i]);
  }
  return work;
}

it("the index never rules out a possible move, including short lines and text joined to words at both ends", () => {
  const { resembles, otherPieces } = loader.createSandbox({}).source("orbit-core/collab/piece-index.js");
  const words = ["cat", "one two", "a b c", "a b c d", "文字", "a二b三", "one one one one", "one two three four five six"];
  const padding = "long".repeat(16), pieces = list => list.map(text => ({ text }));
  const gone = pieces(words.flatMap(s => [s, s + padding, padding + s]));
  const fresh = pieces(gone.flatMap(x => [padding + x.text + padding, "unrelated", x.text.replace("two", "more")]));
  const { finish } = loader.createSandbox({}).source("orbit-core/collab/version-map.js");
  const index = otherPieces(gone, fresh);
  for (const x of gone) for (const y of fresh) {
    if (!y.text.includes(x.text) && !resembles(x, y)) continue;
    assert.ok(new Set(finish(index.targets(x))).has(y), x.text);
    assert.ok(new Set(finish(index.sources(y))).has(x), y.text);
  }
});

it("a search outside a changed paragraph does not diff unrelated changes on the page", () => {
  const { diffs } = rewrite(301, 2);
  assert.ok(diffs < 10, `compared ${diffs} paragraphs for two comments`);
});

it("rewriting two long runs of unrelated paragraphs does not compare every paragraph to every other", () => {
  const small = rewrite(481, 240), large = rewrite(961, 480);
  assert.ok(large.reads < 3 * small.reads, `doubling the rows took ${large.reads} lookups instead of ${small.reads}`);
  assert.ok(large.diffs < 10, `compared ${large.diffs} paragraphs for two comments`);
});

it("rewritten prose with no equal rows, labels or list entries needs no alignment matrix", () => {
  const { cells } = rewrite(181, 180);
  assert.equal(cells, 0);
});

it("two long sections that swap places do not recheck all their neighbours for every moved row", () => {
  const rows = loader.createSandbox({}).source("orbit-core/collab/text-rows.js");
  let reads = 0;
  const rowsOf = text => rows.rowsOf(text).map(row => ({ ...row, get key() { reads++; return row.key; } }));
  const { mapVersions } = loader.createSandbox({}, { overrides: { "./text-rows": { ...rows, rowsOf } } }).source("orbit-core/collab/version-map.js");
  const list = Array.from({ length: 800 }, (_, i) => `A long unique entry number ${1000 + i}`);
  const map = mapVersions(list.join("\n"), [...list.slice(400), ...list.slice(0, 400)].join("\n"));
  for (let i = 0; i < list.length; i++) assert.equal(map.to.get(i) ?? map.image[i], (i + 400) % 800);
  assert.ok(reads < 100 * list.length, `${reads} row reads`);
});

it("one expensive version lets the interface run between comparisons, including the last unsaved step", async t => {
  const lines = Array.from({ length: 12 }, (_, i) => `Clause ${i} determines the rights of each named reviewer in this section.`);
  const text = lines.join("\n\n"), after = text.replaceAll("rights", "duties"), raw = after.replaceAll("duties", "powers");
  const clock = createClock(), { Date } = clock.globals(), slices = [];
  let diffs = 0;
  const diff = loader.createSandbox({}).source("orbit-core/ui/diff.js");
  const sandbox = loader.createSandbox({}, {
    globals: { Date, setImmediate(resume) { slices.push(diffs); return setImmediate(resume); } },
    overrides: { "../ui/diff": { ...diff, diffKeys(...args) { diffs++; clock.spend(4); return diff.diffKeys(...args); } } },
  });
  const { registerHistorySource } = sandbox.source("orbit-core/collab/history-source.js");
  const { createAnchorFollower } = sandbox.source("orbit-core/collab/anchor-follow.js");
  const app = {}, base = { id: "one", text }, next = { id: "two", text: after }, path = "Review.md";
  const release = registerHistorySource(app, { versions: async (_, probe, { limit }) => ({ base, start: next, versions: limit ? [next] : [], more: false }) });
  const follower = createAnchorFollower(app);
  t.after(() => { follower.dispose(); release(); clock.dispose(); });
  const from = text.indexOf(lines[4]), root = { id: "thread", values: { anchor: { kind: "range", from, to: from + lines[4].length, quote: lines[4], path } } };
  assert.equal((await follower.follow(root, { path, raw })).state, "pending");
  await follower.idle();
  assert.ok(slices.some(n => n > 0 && n < diffs), `history did ${diffs} comparisons without stopping`);
  const prior = diffs;
  const result = await follower.follow(root, { path, raw });
  assert.ok(slices.some(n => n > prior && n < diffs), `live text did ${diffs - prior} comparisons without stopping`);
  assert.equal(raw.slice(result.from, result.to), lines[4].replace("rights", "powers"));
});
