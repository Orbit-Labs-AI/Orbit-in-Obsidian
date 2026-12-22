import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, reviewTeam } from "./helpers/review-team.mjs";

function reminders(device) {
  const { computeReminders } = device.load("orbit-collab-core/reminders.js"), api = device.plugin.api;
  const pages = device.reviews.list().map(info => ({ path: info.path, frontmatter: {}, info }));
  return computeReminders({ actor: device.login, decisions: api.list("decision"), ballots: api.list("ballot"), members: api.getMembers(), pages }).rows;
}

async function handedOver(t) {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
  await alice.run(reviews => reviews.request(PAGE));
  await team.sync();
  await bob.step("changes-requested");
  await team.sync();
  const [first] = reminders(alice);
  await alice.step("revised");
  assert.equal(alice.review(), "revised, round 2");
  const { since } = alice.row();
  await team.pass(86400000);
  alice.edit(raw => raw.replace("  - bob\n", "  - carol\n"));
  await team.sync();
  const carol = await team.device("carol");
  await carol.step("changes-requested");
  await team.sync();
  return { team, alice, bob, since, first, second: reminders(alice)[0] };
}

test("a second reviewer's request for changes is a new to-do for the member who asked, not the finished one of round 1", async t => {
  const { alice, first, second } = await handedOver(t);
  assert.equal(first.category, "page-revise");
  assert.equal(second.category, "page-revise");
  assert.notEqual(second.id, first.id);
  assert.ok(second.since);
  assert.equal(second.since, alice.row().since);
});

test("the round of a page never goes back when a new reviewer decides", async t => {
  const { team, alice, bob, since } = await handedOver(t);
  assert.equal(alice.review(), "changes-requested, round 2");
  assert.equal(alice.row().since, since);
  assert.equal(alice.row().requester, "alice");
  const { reviewState } = alice.load("orbit-core/collab/review-state.js");
  const held = reviewState({ Reviewer: ["carol"] }, { decision: alice.decision(), held: 1 });
  assert.deepEqual([held.state, held.round, held.since], ["revised", 2, since]);
  await alice.step("revised");
  alice.edit(raw => raw.replace("  - carol\n", "  - bob\n"));
  await team.sync();
  await bob.step("approved");
  await team.sync();
  assert.equal(alice.review(), "approved, round 3");
});

test("a failed handover from an earlier round cannot put a reopened page back in that round", async t => {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
  await alice.run(reviews => reviews.request(PAGE));
  alice.edit(raw => raw.replace("  - bob\n", "  - carol\n"));
  await team.sync();
  const carol = await team.device("carol");
  carol.hooks.set("process", () => { throw new Error("page busy"); });
  await assert.rejects(carol.step("approved"), /page busy/);
  carol.hooks.clear();
  await team.sync();
  alice.edit(raw => raw.replace("  - carol\n", "  - bob\n"));
  await team.sync();
  await bob.step("approved");
  await team.sync();
  const reopened = await alice.run(reviews => reviews.request(PAGE));
  assert.equal(reopened.round, 2);
  alice.edit(raw => raw.replace("  - bob\n", "  - carol\n"));
  await team.sync();
  await carol.step("approved");
  assert.equal(carol.review(), "approved, round 2");
  const { replay } = carol.load("orbit-core/collab/review-state.js");
  const step = replay(carol.decision(), carol.journal.list("ballot").filter(b => b.values.decisionId === carol.row().decisionId));
  assert.deepEqual([step.start, step.since], ["pending", reopened.since]);
});

test("a page with the earlier review properties keeps its round while the new reviewer's vote is being written", async t => {
  const team = reviewTeam(t, { files: { [PAGE]: "---\norigin: agent\nstatus: review\norbit_reviewers: [bob]\norbit_review: revised\norbit_review_round: 3\n---\n\nBody\n" } });
  const bob = await team.device("bob");
  await bob.run(reviews => reviews.request(PAGE));
  bob.edit(raw => raw.replaceAll("bob", "carol"));
  await team.sync();
  const carol = await team.device("carol");
  assert.equal(carol.review(), "revised, round 3");
  await carol.step("changes-requested");
  assert.equal(carol.review(), "changes-requested, round 3");
});
