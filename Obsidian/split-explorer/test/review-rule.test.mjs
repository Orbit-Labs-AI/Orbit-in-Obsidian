import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const obsidian = new Proxy({ moment: Object.assign(() => ({}), { locale: () => "en" }) }, { get: (stubs, name) => (name in stubs ? stubs[name] : (stubs[name] = function Stub() {})) });
const splitView = loadLocal(path.resolve(here, "../src/collab/reviews.js"), obsidian);
const board = loadLocal(path.resolve(here, "../../orbit-board/src/reviews-panel.js"), obsidian);
const { waitsFor } = require("../../orbit-core/collab/review-waits.js");
const rule = (row, actor) => waitsFor({ state: row.state, reviewers: row.reviewers, authors: row.authors }, actor, row.requester);

const rows = [];
for (const state of ["pending", "revised", "changes-requested", "approved"]) {
  for (const reviewers of [[], ["bob"], ["maint"], ["bob", "maint"]]) {
    for (const authors of [[], ["bob"], ["maint"]]) {
      for (const requester of ["", "bob", "maint"]) rows.push({ path: `${state}-${reviewers}-${authors}-${requester}.md`, state, reviewers, authors, requester });
    }
  }
}

test("Split View's 待审阅 and the Board's Reviews tab decide by one rule which pages wait for a member", () => {
  for (const actor of ["bob", "maint"]) {
    for (const row of rows) {
      const expected = rule(row, actor);
      assert.equal(splitView.waitingFor(row, actor), expected, `Split View, ${actor}, ${row.path}`);
      assert.equal(board.waitingFor(row, actor), expected, `Board, ${actor}, ${row.path}`);
    }
  }
});

test("a page that asks for changes and names no member author waits for the member who asked for the review, in both views", () => {
  const row = { path: "agent-page.md", state: "changes-requested", reviewers: ["maint"], authors: [], requester: "bob" };
  assert.equal(splitView.waitingFor(row, "bob"), true);
  assert.equal(board.waitingFor(row, "bob"), true);
  assert.equal(splitView.waitingFor(row, "maint"), false);
});

test("Identity's waiting flag, which follows the same rule for the current member, is what Split View reads when the row carries it", () => {
  for (const row of rows) {
    const listed = { ...row, waiting: rule(row, "bob") };
    assert.equal(splitView.waitingFor(listed, "bob"), board.waitingFor(listed, "bob"), listed.path);
  }
});
