import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";

const PLAIN = "Docs/plain.md";
const check = (device, path = PAGE) => device.run(reviews => reviews.check(path));

test("a first lookup starts reading the review line even if nobody opens a list", async t => {
  const team = reviewTeam(t);
  const bob = await team.device("bob", { start: false });
  assert.ok(bob.row() === null);
  await team.settle(bob.reviews.warming);
  assert.equal(bob.row()?.state, "pending");
  assert.ok(bob.heard.some(([event, path]) => event === "orbit-reviews:changed" && path === PAGE));
});

test("while the line of an approved page is still being read after a start, the page does not wait for its reviewer again", async t => {
  const team = reviewTeam(t), bob = await team.device("bob");
  await bob.step("approved");
  await team.sync();
  const cold = await team.device("bob", { start: false });
  await team.settle(cold.plugin.currentRefresh());
  assert.equal(cold.row().state, "approved");
  await team.settle(cold.reviews.warming);
  assert.equal(cold.row().state, "approved");
});

test("before the first index a review check reads the journal and the page, and distinguishes a page outside review", async t => {
  const team = reviewTeam(t);
  const alice = await team.device("alice");
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  const bob = await team.device("bob", { start: false });
  bob.write(PLAIN, "Plain text");
  const row = await check(bob);
  assert.deepEqual({ ...row }, { state: "pending", decisionId, round: 1, incomplete: false, conflicted: false });
  assert.ok(bob.plugin.lastChecked);
  assert.deepEqual({ ...await check(bob, PLAIN) }, { state: "none", decisionId: "", round: 0, incomplete: false, conflicted: false });
  await bob.step("approved");
  const api = bob.plugin.api;
  let cold = true;
  api.isCold = (kind, id) => cold && kind === "decision" && id === decisionId;
  api.thaw = async spec => { assert.equal(spec.keys[0], "decision/" + decisionId); cold = false; };
  assert.deepEqual({ ...await check(bob) }, { ...row, state: "approved" });
  assert.equal(cold, false);
  const get = api.get;
  api.get = (kind, id) => kind === "decision" ? { ...get(kind, id), conflicts: { status: [{ value: "closed" }, { value: "open" }] } } : get(kind, id);
  assert.equal((await check(bob)).conflicted, true);
});

test("a success line cannot stand in for a readable approval, and an unavailable journal or page cannot mean no review", async t => {
  const team = reviewTeam(t);
  const bob = await team.device("bob");
  bob.write(PAGE, pageText(["bob"], { line: "> [!success] Agent 撰写 · bob 已审阅通过" }));
  assert.equal((await check(bob)).incomplete, true);
  await assert.rejects(check(bob, PLAIN), { code: "NOT_READY" });
  bob.plugin.currentRefresh = async () => { throw new Error("offline"); };
  await assert.rejects(check(bob), { code: "NOT_READY" });
});

test("a refused review check explains which properties need attention without exposing storage errors", async t => {
  const team = reviewTeam(t), bob = await team.device("bob");
  bob.edit(raw => raw.replace("Reviewer:", "Reviewer: []\nReviewer:"));
  await assert.rejects(check(bob), { code: "NOT_READY", message: /a property appears twice/ });
  bob.hooks.set("read", () => { throw new Error("internal file details"); });
  await assert.rejects(check(bob), { code: "NOT_READY", message: /review could not be verified/ });
});

test("a request made at startup reads the existing decision instead of replacing it while the journal is still empty", async t => {
  const team = reviewTeam(t);
  const alice = await team.device("alice");
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  const bob = await team.device("bob", { start: false }), before = bob.text();
  const row = await bob.run(reviews => reviews.request(PAGE));
  assert.equal(row.decisionId, decisionId);
  assert.equal(bob.text(), before);
  assert.equal(bob.journal.list("decision").length, 1);
});
