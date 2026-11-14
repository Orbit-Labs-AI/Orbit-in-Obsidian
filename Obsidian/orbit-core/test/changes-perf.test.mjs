import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const changes = require("../collab/changes.js");
const diffMod = require("../ui/diff.js");

describe("collab changes shared utilities (V3-33b, V2-COMP-04, S6-03, PERF-06)", () => {
  it("exports stable VIEW_TYPE and maps line/word diffs cleanly without DOM", () => {
    assert.equal(changes.VIEW_TYPE, "orbit-changes");
    const oldLines = ["line 1", "line 2 old", "line 3"];
    const newLines = ["line 1", "line 2 new", "line 3", "line 4"];
    const diff = diffMod.lineDiff(oldLines, newLines);
    const model = changes.diffModel(diff);
    assert.ok(diff.hunks.length >= 1);
    assert.ok(model.segments.some(seg => seg.type === "block"));
    const merged = changes.netChange([
      { path: "a.md", oldPath: "a.md", base: "b1", head: "h1", editor: "alice", at: 1000 },
      { path: "b.md", oldPath: "a.md", base: "h1", head: "h2", editor: "bob", at: 2000 },
    ]);
    assert.equal(merged.base, "b1");
    assert.equal(merged.head, "h2");
    assert.equal(merged.path, "b.md");
    assert.equal(merged.oldPath, "a.md");

    const mapped = changes.lineMap(["a", "b", "c"], ["a", "x", "b", "c"]);
    assert.equal(mapped.get(0), 0);
    assert.equal(mapped.get(1), 2);
    assert.equal(mapped.get(2), 3);
  });
});
