import { it } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";

function measured() {
  const diff = loader.createSandbox({}).source("orbit-core/ui/diff.js");
  const work = { reads: 0, diffs: 0 };
  class CountedMap extends Map {
    get(key) { work.reads++; return super.get(key); }
  }
  const sandbox = loader.createSandbox({}, {
    globals: { Map: CountedMap },
    overrides: { "../ui/diff": { ...diff, diffKeys(...args) { work.diffs++; return diff.diffKeys(...args); } } },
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
  const index = otherPieces(gone, fresh);
  for (const x of gone) for (const y of fresh) {
    if (!y.text.includes(x.text) && !resembles(x, y)) continue;
    assert.ok(new Set(index.targets(x)).has(y), x.text);
    assert.ok(new Set(index.sources(y)).has(x), y.text);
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
