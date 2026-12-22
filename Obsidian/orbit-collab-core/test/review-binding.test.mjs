import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";

const COPY = "Docs/next report.md";
const ask = (device, path = PAGE) => device.run(reviews => reviews.request(path));

async function approved(t) {
  const team = reviewTeam(t);
  const alice = await team.device("alice"), bob = await team.device("bob");
  const { decisionId } = await ask(alice);
  await team.sync();
  await bob.step("approved");
  await team.sync();
  return { team, alice, bob, decisionId };
}

test("a copy of an approved report waits for a separate review; a request on it never reopens the original", async t => {
  const { team, alice, bob, decisionId } = await approved(t);
  alice.write(COPY, alice.text().replace("Body", "New body"));
  await team.sync();
  assert.equal(bob.review(COPY), "pending, round 1");
  assert.equal(bob.row(COPY).waiting, true);
  assert.equal(bob.row(COPY).decisionId, "");
  assert.equal(bob.reviews.pageOf(decisionId), PAGE);
  const second = await ask(alice, COPY);
  assert.notEqual(second.decisionId, decisionId);
  assert.equal(second.round, 1);
  await team.sync();
  assert.equal(bob.review(), "approved, round 1");
  await bob.step("changes-requested", { file: COPY, expected: "pending" });
  await team.sync();
  assert.equal(alice.review(), "approved, round 1");
  assert.equal(alice.review(COPY), "changes-requested, round 1");
});

for (const [name, change] of [
  ["a member deletes the green line from the finished page", text => text.replace(/^> \[!success.*\n\n/m, "")],
  ["an agent writes the finished page anew without its line", () => pageText(["bob"], { line: "" })],
]) test(`a copy that nobody has read stays unapproved when ${name}`, async t => {
  const { team, alice, bob, decisionId } = await approved(t);
  alice.write(COPY, alice.text().replace("Body", "Text that nobody has read"));
  await team.sync();
  assert.equal(bob.review(COPY), "pending, round 1");
  alice.edit(change);
  await team.sync();
  assert.equal(bob.review(COPY), "pending, round 1");
  assert.equal((await bob.run(reviews => reviews.check(COPY))).state, "pending");
  assert.equal(bob.reviews.pageOf(decisionId), "");
  assert.notEqual((await ask(alice, COPY)).decisionId, decisionId);
});

test("a first check on a cold device cannot publish a copy with the original's approval", async t => {
  const { team, alice, decisionId } = await approved(t);
  alice.write(COPY, alice.text());
  await team.sync();
  const cold = await team.device("bob", { start: false });
  const check = await cold.run(reviews => reviews.check(COPY));
  assert.equal(check.state, "pending");
  assert.equal(check.decisionId, "");
  await cold.step("approved", { file: COPY, expected: "pending" });
  assert.notEqual(cold.row(COPY).decisionId, decisionId);
  assert.equal(cold.review(), "approved, round 1");
});

test("a rename keeps the review even when a copy takes the old path", async t => {
  const { team, alice, decisionId } = await approved(t);
  await team.pass(60000);
  alice.rename(PAGE, COPY);
  alice.write(PAGE, alice.text(COPY));
  await alice.refresh();
  assert.equal(alice.reviews.pageOf(decisionId), COPY);
  assert.equal(alice.review(COPY), "approved, round 1");
  assert.equal(alice.review(), "pending, round 1");
  alice.write(PAGE, pageText(["bob"]));
  assert.equal(alice.row().decisionId, "");
  assert.equal(alice.row(COPY).decisionId, decisionId);
});

test("when a copy takes the old path, a recorded move still identifies the original after it loses its banner", async t => {
  const { team, alice } = await approved(t);
  await team.pass(60000);
  alice.moves.ready = true;
  alice.rename(PAGE, COPY);
  alice.write(PAGE, alice.text(COPY));
  await alice.refresh();
  assert.equal(alice.review(), "pending, round 1");
  alice.write(COPY, pageText(["bob"], { line: "" }));
  assert.equal((await alice.run(reviews => reviews.check(PAGE))).state, "pending");
});

test("a copy with the earlier review properties starts in its own first round", async t => {
  const team = reviewTeam(t, { files: { [PAGE]: "---\norigin: agent\nstatus: review\norbit_reviewers: [bob]\norbit_review: pending\norbit_review_round: 1\n---\n\nBody\n" } });
  const bob = await team.device("bob");
  await bob.step("approved");
  const id = bob.row().decisionId;
  bob.write(COPY, bob.text());
  assert.equal(bob.review(COPY), "pending, round 1");
  const attached = await bob.run(reviews => reviews.ensureDecision(COPY));
  assert.equal(attached.state, "pending");
  assert.notEqual(attached.decisionId, id);
  assert.equal(bob.review(), "approved, round 1");
  assert.equal(bob.review(COPY), "pending, round 1");
});

test("a copied hook is resolved after thawing, before a request can reopen the original", async t => {
  const { alice, decisionId } = await approved(t);
  alice.write(COPY, alice.text());
  const api = alice.plugin.api, get = api.get;
  let cold = true;
  api.isCold = (kind, id) => cold && kind === "decision" && id === decisionId;
  api.thaw = async () => { cold = false; };
  api.get = (kind, id) => api.isCold(kind, id) ? null : get(kind, id);
  const result = await ask(alice, COPY);
  assert.notEqual(result.decisionId, decisionId);
  assert.equal(alice.review(), "approved, round 1");
});

for (const [reviewers, verdict] of [[["carol"], "changes-requested"], [["bob", "carol"], "approved"]]) {
  test(`a newly named reviewer can give a verdict (${verdict}) without changing the earlier decision or losing the requester`, async t => {
    const team = reviewTeam(t), alice = await team.device("alice");
    const { decisionId } = await ask(alice);
    alice.write(PAGE, pageText(reviewers, { line: alice.text().split("\n").find(line => line.startsWith("> [!")) }));
    await team.sync();
    const carol = await team.device("carol");
    assert.equal(carol.row().waiting, true);
    const next = await carol.step(verdict, { expected: "pending" });
    assert.equal(next.state, verdict);
    assert.notEqual(next.decisionId, decisionId);
    assert.deepEqual([...carol.decision().values.eligible], reviewers);
    assert.equal(carol.journal.get("decision", decisionId).values.status, "open");
    await team.sync();
    assert.equal(alice.row().requester, "alice");
    assert.equal(alice.row().waiting, verdict === "changes-requested");
    if (!reviewers.includes("bob")) {
      const bob = await team.device("bob");
      assert.equal(bob.row().canReview, false);
    }
    if (verdict === "approved") {
      assert.equal((await ask(alice)).state, "pending");
      await team.sync();
      assert.equal((await carol.step("approved", { expected: "pending" })).state, "approved");
    }
  });
}

test("a new reviewer's vote is never stranded behind a failed page write; retry reuses the unbound decision", async t => {
  const team = reviewTeam(t), alice = await team.device("alice");
  await ask(alice);
  alice.edit(raw => raw.replace("  - bob\n", "  - carol\n"));
  await team.sync();
  const carol = await team.device("carol"), before = carol.text();
  carol.hooks.set("process", () => { throw new Error("disk full"); });
  await assert.rejects(carol.step("changes-requested"), /disk full/);
  assert.equal(carol.text(), before);
  assert.equal(carol.journal.list("ballot").length, 0);
  assert.equal(carol.journal.list("decision").length, 2);
  carol.hooks.clear();
  team.pass(120000);
  await carol.step("changes-requested");
  assert.equal(carol.journal.list("decision").length, 2);
  assert.equal(carol.row().requester, "alice");
});
