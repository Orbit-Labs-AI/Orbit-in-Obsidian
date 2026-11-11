"use strict";
// The pure parts of the changes view (changes.js, 0.1.0-dev.6): lanes of the history rail, range selection, node
// summaries, property chips, the blocks and folds of a diff with their heading context, and who made which hunk.
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const changes = loadLocal(path.join(__dirname, "../changes.js"), {});
const { lineDiff } = require("../diff");

const at = minutes => new Date(Date.UTC(2026, 10, 11, 9, 0) + minutes * 60000).toISOString();
const change = (editor, minutes, head) => ({ editor, at: at(minutes), firstAt: at(minutes), head, base: "b", path: "n.md", oldPath: "n.md" });

test("lanes: a history without overlap is one line; overlapping work forks into a second lane and joins again", () => {
  const one = changes.laneLayout([change("maint", 120, "c"), change("bob", 60, "b"), change("maint", 0, "a")]);
  assert.equal(one.lanes, 1);
  assert.deepEqual(one.lane, [0, 0, 0]);
  assert.deepEqual(one.edges, [{ from: 0, to: -1, branch: -1 }, { from: 1, to: 0, branch: -1 }, { from: 2, to: 1, branch: -1 }]);
  // carol works from 0 to 20 minutes and bob changes the note at 10: bob's stretch takes lane 1, forks from carol's first
  // change and joins her last one, while the trunk runs on behind it.
  const two = changes.laneLayout([change("maint", 90, "m"), change("carol", 20, "c2"), change("bob", 10, "b1"), change("carol", 0, "c1")]);
  assert.equal(two.lanes, 2);
  assert.deepEqual(two.lane, [0, 0, 1, 0]);
  assert.deepEqual(two.edges.filter(edge => edge.branch === 2), [{ from: 3, to: 2, branch: 2 }, { from: 2, to: 1, branch: 2 }]);
  assert.ok(two.edges.some(edge => edge.from === 3 && edge.to === 1 && edge.branch === -1));
});

test("range selection: a click picks one node, Shift the nodes from the anchor to it, and a range is one net change", () => {
  const keys = ["k1", "k2", "k3", "k4"];
  assert.deepEqual(changes.rangeKeys(keys, "k1", "k3"), ["k3"]);
  assert.deepEqual(changes.rangeKeys(keys, "k1", "k3", true), ["k1", "k2", "k3"]);
  assert.deepEqual(changes.rangeKeys(keys, "k4", "k2", true), ["k2", "k3", "k4"]);
  assert.deepEqual(changes.rangeKeys(keys, "gone", "k2", true), ["k2"]);
  const net = changes.netChange([{ ...change("bob", 30, "h3"), base: "h2", path: "new.md" }, { ...change("carol", 0, "h1"), base: "h0", oldPath: "old.md" }]);
  assert.deepEqual([net.base, net.head, net.oldPath, net.path], ["h0", "h3", "old.md", "new.md"]);
});

test("node summary: the first words written, else the first removed, else the property keys that changed", () => {
  const summary = (a, b, base = "x") => changes.changeSummary(lineDiff(a, b), { base, path: "n.md", oldPath: "n.md" });
  assert.deepEqual(summary("- a\n- b\n", "- a\n- b\n- ==好的！==\n"), { kind: "added", text: "好的！", keys: [] });
  assert.deepEqual(summary("alpha beta\n", "alpha gamma\n"), { kind: "changed", text: "gamma", keys: [] });
  // Words cut out of a line keep no punctuation at their edges.
  assert.deepEqual(summary("- 目标第 1 条\n", "- 目标第 1 条：先完成核心流程\n"), { kind: "added", text: "先完成核心流程", keys: [] });
  assert.deepEqual(summary("- 背景第 1 条\n", "- 背景第 1 条（carol 改写）\n"), { kind: "added", text: "carol 改写", keys: [] });
  assert.deepEqual(summary("keep\ngone line\n", "keep\n"), { kind: "removed", text: "gone line", keys: [] });
  assert.deepEqual(summary("---\nupdated: 1\nAuthor:\n  - bob\n---\nbody\n", "---\nupdated: 2\nAuthor:\n  - bob\n  - carol\n---\nbody\n"), { kind: "properties", text: "", keys: ["updated", "Author"] });
  assert.equal(summary("", "new\n", "").kind, "created");
});

test("property chips: a date of the same year drops it, a list names who joined or left, a key added or removed stands alone", () => {
  assert.deepEqual(changes.propertyChanges({ updated: "2026-11-08", Author: ["bob"], status: "draft", old: 1 }, { updated: "2026-11-10", Author: ["bob", "alphainfix"], status: "draft", tags: ["x"] }), [
    { key: "updated", kind: "changed", from: "11-08", to: "11-10" },
    { key: "Author", kind: "list", added: ["alphainfix"], removed: [] },
    { key: "tags", kind: "list", added: ["x"], removed: [] },
    { key: "old", kind: "removed", from: "1" },
  ]);
});

test("diff blocks: each names the headings above its first change, unchanged runs fold, front matter stays out unless 含属性", () => {
  const lines = (word, count) => Array.from({ length: count }, (_, index) => `${word} ${index}`);
  const before = ["---", "updated: 2026-11-08", "---", "", "# Plan", "## Goals", ...lines("goal", 30), "## Risks", ...lines("risk", 30), ""].join("\n");
  const after = before.replace("updated: 2026-11-08", "updated: 2026-11-10").replace("goal 5\n", "goal 5 (new)\n").replace("risk 20\n", "risk 20 (new)\n");
  const diff = lineDiff(before, after), model = changes.diffModel(diff), blocks = model.segments.filter(segment => segment.type === "block");
  assert.deepEqual(model.segments.map(segment => segment.type), ["fold", "block", "fold", "block", "fold"]);
  assert.deepEqual(blocks.map(block => block.trail), [["Plan", "Goals"], ["Plan", "Risks"]]);
  assert.deepEqual(model.segments.filter(segment => segment.type === "fold").map(segment => [segment.to - segment.from, segment.leading, segment.trailing]), [[5, true, false], [39, false, false], [6, false, true]]);
  assert.ok(blocks.flatMap(block => block.rows).every(row => (row.kind === "context" ? row.b : Math.min(...row.added)) > 2));
  const all = changes.diffModel(diff, { props: true }).segments.flatMap(segment => segment.rows || []);
  assert.ok(all.some(row => row.kind === "change" && row.added.includes(1)));
  assert.deepEqual(changes.trailAt(changes.headingsOf(["# A", "```", "# not a heading", "```", "## B", "text"]), 5), ["A", "B"]);
});

test("member filter: the hunks of a net diff belong to the members whose changes wrote them", () => {
  const start = "a\nb\nc\n", middle = "a\nB by carol\nc\n", end = "a\nB by carol\nc\nd by maint\n";
  const owners = changes.lineOwners([{ before: start, after: middle, editor: "carol" }, { before: middle, after: end, editor: "maint" }]);
  const diff = lineDiff(start, end);
  assert.deepEqual(diff.hunks.map(h => changes.hunkOwners(diff, h, owners)), [["carol"], ["maint"]]);
});
