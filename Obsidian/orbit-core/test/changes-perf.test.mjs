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

  it("bounds listChanges concurrency (<= 2), deduplicates in-flight calls, and caches per HEAD (PERF-06, PERF-15)", async () => {
    let head = "1111111111111111111111111111111111111111";
    let active = 0;
    let peakActive = 0;
    let noteLogCalls = 0;
    const mockGit = {
      head: async () => head,
      noteLog: async (p) => {
        noteLogCalls++;
        active++;
        peakActive = Math.max(peakActive, active);
        await new Promise(resolve => setTimeout(resolve, 12));
        active--;
        return [{ sha: head, parents: [], at: Date.now(), login: "alice", message: "edit", paths: [{ status: "M", path: p, oldPath: p }] }];
      },
    };
    const app = { vault: { adapter: { getBasePath: () => "/synthetic" } } };

    // Concurrency cap across 5 distinct files <= 2, while duplicate concurrent path shares in-flight promise.
    const results = await Promise.all([
      changes.listChanges(app, "a.md", { git: mockGit }),
      changes.listChanges(app, "a.md", { git: mockGit }),
      changes.listChanges(app, "b.md", { git: mockGit }),
      changes.listChanges(app, "c.md", { git: mockGit }),
      changes.listChanges(app, "d.md", { git: mockGit }),
    ]);
    assert.equal(results.length, 5);
    assert.ok(peakActive <= 2, `peak concurrency ${peakActive} exceeded 2`);
    assert.equal(noteLogCalls, 4, "duplicate in-flight a.md call should share single noteLog");

    // Repeated read with unchanged HEAD hits cache without calling noteLog again.
    await changes.listChanges(app, "a.md", { git: mockGit });
    assert.equal(noteLogCalls, 4);

    // Advancing HEAD invalidates cached entry.
    head = "2222222222222222222222222222222222222222";
    await changes.listChanges(app, "a.md", { git: mockGit });
    assert.equal(noteLogCalls, 5);
  });
});
