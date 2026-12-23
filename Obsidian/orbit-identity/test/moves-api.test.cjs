"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost } = require("./helpers/identity-host.cjs");

const PLAN = "Notes/Plan.md", ASIDE = "Notes/Last year's plan.md";
const commit = (count, status, path, oldPath) => ({ sha: String(count).repeat(40), login: "bob", email: "bob@users.noreply.github.com", at: 0, changes: [{ status, path, oldPath, oldBlob: "a".repeat(40), newBlob: "a".repeat(40) }] });

test("another plugin can note what is known of a path and find that page later, also after its name went to a new page", async t => {
  const host = await createIdentityHost(t);
  await host.plugin.load();
  const { moves } = host.plugin.api;
  assert.equal(moves.leftFrom(PLAN), null, "nothing is known before the index has been read");
  host.state.moves.ready = true;
  const before = moves.leftFrom(PLAN);
  host.state.moves.pages.record([commit(1, "R", ASIDE, PLAN), commit(2, "A", PLAN, "")]);
  assert.deepEqual([before, moves.leftFrom(PLAN)], [{ gone: "", reused: false }, { gone: "1".repeat(40), reused: true }]);
  assert.deepEqual([moves.isCommitted(PLAN), moves.isCommitted("Notes/New.md")], [true, false]);
  assert.deepEqual([moves.trail(PLAN, before), moves.trail(PLAN, moves.leftFrom(PLAN))], [[ASIDE], [PLAN]]);
});
