"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { viewsEnv } = require("./views-env.cjs");

async function score(roster, login, run) {
  const env = await viewsEnv();
  try {
    const from = file => env.sandbox.require(path.resolve(__dirname, "../src", file));
    const { buildStats } = from("stats-build.js"), model = from("stats-team.js").teamModel();
    const widget = from("stats-widgets.js").catalog(model).find(w => w.id === "score");
    const day = "2026-01-14", author = { commits: 1, hours: Array(24).fill(0), files: 0, terms: [], mentions: [], pages: { "Plan.md": [1000, 0, 0, 0, 0, 0, 0, 0, 8] } };
    const stats = buildStats({ records: { [day]: { day, key: "1:x", commits: 1, series: { [login]: author } } }, roster, range: { days: 7, to: day } });
    const ctx = { stats, model, series: () => model.series(stats), text: (key, values) => values?.count ?? key };
    run({ ctx, widget, stats });
  } finally { env.done(); }
}

test("the score, its parts and ranks count the same people, excluding agents and members who have not started", () => score([
  { id: "alice" }, { id: "bob", joinedAt: "2025-09-01T12:00:00Z" }, { id: "newcomer" }, { id: "robot", agent: true },
], "alice", ({ ctx, widget, stats }) => {
  assert.ok(stats.scores.total > 0);
  assert.equal(widget.caption(ctx), 2);
  assert.deepEqual(ctx.series().filter(i => i.counted).map(i => i.id), ["alice", "bob"]);
  assert.equal(widget.caption({ ...ctx, scope: "newcomer" }), "notCounted");
  assert.equal(widget.caption({ ...ctx, scope: "robot" }), "notCounted");
  const sum = widget.table(ctx).rows.reduce((total, part) => total + part.points, 0);
  assert.ok(Math.abs(sum - stats.scores.total) < 1, "the mean of the parts agrees with the rounded score");
}));

test("an agent alone does not become the average when no member qualifies", () => score([
  { id: "robot", agent: true },
], "robot", ({ widget, ctx, stats }) => {
  assert.equal(stats.scores.total, 0);
  assert.equal(widget.caption(ctx), 0);
  assert.ok(widget.table(ctx).rows.every(part => part.points === 0));
}));
