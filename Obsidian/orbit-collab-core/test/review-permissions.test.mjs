import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";

const teamFor = (t, enforce = true) => reviewTeam(t, {
  files: { [PAGE]: pageText(["carol"], { authors: ["alice"] }) }, admins: ["maint"],
  access: { schema: 1, enforce, rules: { "Docs/": { owners: ["alice"], editors: ["alice"] } } },
});

function sharedPolicy(one, state) {
  return one.load("orbit-core/runtime/shared.js").registerShared(one.app, "taskStore", {
    read: (path, facts) => {
      assert.equal(path, PAGE);
      return { ...facts, ...state };
    },
  });
}

test("a review request via Notify and a direct request name the same owner and write nothing outside the caller's rights", async t => {
  const team = teamFor(t), bob = await team.device("bob"), before = bob.text();
  for (const method of ["ensureDecision", "request"]) {
    await assert.rejects(bob.run(reviews => reviews[method](PAGE)), { code: "FORBIDDEN", message: /@alice/ });
    assert.equal(bob.text(), before);
    assert.equal(bob.journal.list("decision").length, 0);
  }
  const alice = await team.device("alice");
  const asked = await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  const existing = await bob.run(reviews => reviews.ensureDecision(PAGE));
  assert.equal(existing.decisionId, asked.decisionId);
  assert.equal(existing.requester, "alice", "reading the existing review is not a new request");
  await assert.rejects(bob.run(reviews => reviews.request(PAGE)), { code: "FORBIDDEN" });
});

test("the shared page policy controls requests even without folder enforcement; loading disables every review step", async t => {
  const team = teamFor(t, false), bob = await team.device("bob"), carol = await team.device("carol");
  const policy = { state: "ready", permission: "owner", editors: [], assignees: [] };
  sharedPolicy(bob, policy);
  sharedPolicy(carol, policy);
  assert.equal(bob.row().canRequest, false);
  await assert.rejects(bob.run(reviews => reviews.ensureDecision(PAGE)), { code: "FORBIDDEN" });
  assert.equal(carol.row().canReview, true, "a named reviewer may still record a verdict");
  policy.state = "loading";
  assert.equal(carol.row().canReview, false);
  assert.equal(carol.row().next.length, 0);
  await assert.rejects(carol.run(reviews => reviews.request(PAGE)), { code: "NOT_READY" });
  await assert.rejects(carol.run(reviews => reviews.check(PAGE)), { code: "NOT_READY" });
  assert.equal(carol.journal.list("decision").length, 0);
});

test("if the owner's policy tightens while a review request waits for the journal, it creates neither decision nor hook", async t => {
  const team = teamFor(t, false), bob = await team.device("bob");
  const policy = { state: "ready", permission: "team" }, before = bob.text(), mutate = bob.plugin.api.mutate;
  sharedPolicy(bob, policy);
  bob.plugin.api.mutate = (...args) => { policy.permission = "owner"; return mutate(...args); };
  await assert.rejects(bob.run(reviews => reviews.ensureDecision(PAGE)), { code: "FORBIDDEN" });
  assert.equal(bob.journal.list("decision").length, 0);
  assert.equal(bob.text(), before);
});
