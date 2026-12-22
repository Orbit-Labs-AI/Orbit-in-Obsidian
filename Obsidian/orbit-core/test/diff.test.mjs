import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { diffKeys, MAX_EDITS } = require("../runtime/diff-keys.js");
const { words, wordRanges, hunkWords, lineDiff, lineDiffCacheUsage, LINE_DIFF_CACHE_MAX_CHARS } = require("../ui/diff.js");

function applyHunks(a, b, hunks) {
  const out = [];
  let cursor = 0;
  for (const h of hunks) {
    assert.ok(h.a0 >= cursor, "hunks must be strictly ordered");
    for (let i = cursor; i < h.a0; i++) out.push(a[i]);
    for (let j = h.b0; j < h.b1; j++) out.push(b[j]);
    cursor = h.a1;
  }
  for (let i = cursor; i < a.length; i++) out.push(a[i]);
  return out;
}

describe("orbit-core ui/diff", () => {
  it("handles empty, equal, disjoint, prefix/suffix, odd and even delta cases", () => {
    assert.deepEqual(diffKeys([], []), []);
    assert.deepEqual(diffKeys(["a", "b"], ["a", "b"]), []);

    const cases = [
      [[], ["x", "y"]],
      [["x", "y"], []],
      [["a", "b", "c"], ["x", "y"]],
      [["h", "a", "b", "c", "t"], ["h", "a", "d", "c", "e", "t"]],
      [["1", "2", "3", "4"], ["2", "4", "5"]],
      [Array.from({ length: 40 }, (_, i) => `k${i}`), Array.from({ length: 40 }, (_, i) => (i % 5 === 0 ? `m${i}` : `k${i}`))],
    ];

    for (const [a, b] of cases) {
      const hunks = diffKeys(a, b);
      assert.deepEqual(applyHunks(a, b, hunks), b);
    }
  });

  it("falls back cleanly past maxEdits budget", () => {
    const a = ["head", ...Array.from({ length: 20 }, (_, i) => `a${i}`), "tail"];
    const b = ["head", ...Array.from({ length: 20 }, (_, i) => `b${i}`), "tail"];
    const hunks = diffKeys(a, b, 6);
    assert.equal(hunks.length, 1);
    assert.deepEqual(hunks[0], { a0: 1, a1: 21, b0: 1, b1: 21 });
    assert.ok(MAX_EDITS >= 1000);
  });

  it("supports deferred word diffs via lineDiff({ words: false }) + hunkWords()", () => {
    const before = "hello world\nkeep line\nfoo bar";
    const after = "hello Orbit\nkeep line\nfoo baz qux";
    const deferred = lineDiff(before, after, { words: false });
    assert.equal(deferred.hunks.length, 2);
    assert.equal(deferred.hunks[0].words, null);
    assert.equal(deferred.hunks[1].words, null);

    const w0 = hunkWords(deferred, deferred.hunks[0]);
    assert.equal(w0.length, 1);
    assert.equal(deferred.a[w0[0].a].slice(...w0[0].removed[0]), "world");
    assert.equal(deferred.b[w0[0].b].slice(...w0[0].added[0]), "Orbit");
    assert.equal(deferred.hunks[1].words, null);

    const eager = lineDiff(before, after);
    assert.ok(Array.isArray(eager.hunks[0].words));
    assert.ok(Array.isArray(eager.hunks[1].words));
    assert.deepEqual(words("中文 testing 123"), ["中", "文", " ", "testing", " ", "123"]);
    const cjk = wordRanges("今日计划：完成模块", "今日计划：重构核心");
    assert.ok(cjk.removed.length >= 1 && cjk.added.length >= 1);
  });
});

describe("orbit-core ui/diff: the line diff cache", () => {
  const note = (seed, lines) => Array.from({ length: lines }, (_, index) => `line ${seed}-${index} ${"x".repeat(60)}`).join("\n");

  it("the line diff cache holds a bounded number of characters, however many large notes the changes view opens", () => {
    for (let index = 0; index < 40; index++) lineDiff(note(index, 1700), `${note(index, 1700)}\nadded`);
    const usage = lineDiffCacheUsage();
    assert.ok(usage.chars <= LINE_DIFF_CACHE_MAX_CHARS, `${usage.chars} characters cached`);
    assert.ok(usage.entries >= 1);
  });

  it("keeps the newest diffs cached and answers them again without diffing", () => {
    const before = note("a", 20), after = `${before}\nmore`;
    const first = lineDiff(before, after);
    const second = lineDiff(before, after);
    assert.equal(second._cacheId, first._cacheId);
  });

  it("weighs a diff keyed by blob ids by its lines only, since it keeps no raw text", () => {
    const before = note("b", 400), after = `${before}\nmore`;
    const startUsage = lineDiffCacheUsage().chars;
    lineDiff(before, after, { oidA: "1111111", oidB: "2222222" });
    const byBlob = lineDiffCacheUsage().chars - startUsage;
    lineDiff(`${before} `, `${after} `);
    const byText = lineDiffCacheUsage().chars - startUsage - byBlob;
    assert.ok(byText > byBlob * 1.5, `${byText} vs ${byBlob}`);
  });

  it("a line diff asked for without words leaves the word ranges to render time", () => {
    const diff = lineDiff("alpha\nbeta\n", "alpha\nbeta two\n", { words: false });
    assert.equal(diff.hunks.length, 1);
    assert.equal(diff.hunks[0].words, null);
    assert.ok(Array.isArray(hunkWords(diff, diff.hunks[0])));
  });
});
