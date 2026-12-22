import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createRandom } from "../../orbit-testkit/random.mjs";

const require = createRequire(import.meta.url);
const { replay, roundAt, reviewState, reviewRequester } = require("../collab/review-state.js");

const DECISION = "50c02042-dfb3-47e1-bc94-597b7f3ab8f5";
const NINE = Date.parse("2026-12-01T09:00:00.000Z"), MINUTE = 60000;
const CHOICES = { approved: "approve", "changes-requested": "revise" };
const isoAt = minutes => new Date(NINE + minutes * MINUTE).toISOString();

function record({ owner = "alice", eligible = ["bob", "carol"] } = {}) {
  const history = [], ballots = new Map();
  let count = 0;
  const write = (actor, minutes, patch, after) => {
    count += 1;
    const event = { id: `event-${String(count).padStart(3, "0")}`, actor, at: isoAt(minutes), parents: after, patch };
    history.push(event);
    return [event.id];
  };
  const vote = (actor, minutes, choice) => {
    count += 1;
    if (!ballots.has(actor)) ballots.set(actor, { id: `${DECISION}--${actor}`, values: { decisionId: DECISION, owner: actor }, history: [] });
    const own = ballots.get(actor).history;
    own.push({ id: `event-${String(count).padStart(3, "0")}`, actor, at: isoAt(minutes), parents: own.length ? [own.at(-1).id] : [], patch: { choices: [choice], withdrawn: false } });
  };
  const created = write(owner, 0, { owner, eligible, status: "open", outcome: "" }, []);
  const verdict = (actor, minutes, state, after, { reopens = false } = {}) => {
    const open = reopens ? write(actor, minutes, { status: "open", outcome: "" }, after) : after;
    vote(actor, minutes + 0.001, CHOICES[state]);
    return write(actor, minutes + 0.002, { status: "closed", outcome: CHOICES[state] }, open);
  };
  const reopen = (actor, minutes, after) => write(actor, minutes, { status: "open", outcome: "" }, after);
  const read = (until = undefined) => replay({ id: DECISION, values: {}, history }, [...ballots.values()], until);
  return { created, write, vote, verdict, reopen, read, history, ballots, decision: { id: DECISION, values: { owner }, conflicts: {}, history }, list: () => [...ballots.values()] };
}

const shown = ({ state, round, by }) => `${state}, round ${round}${by ? `, ${by}` : ""}`;

describe("the state of a page's review, read from its decision and ballots", () => {
  it("two verdicts of one round given without seeing each other: the request for changes stands, whichever clock is later", () => {
    for (const [approving, requesting] of [[1, 5], [5, 1]]) {
      const review = record();
      review.verdict("bob", approving, "approved", review.created);
      review.verdict("carol", requesting, "changes-requested", review.created);
      assert.equal(shown(review.read()), "changes-requested, round 1, carol", `approved at ${approving}, changes requested at ${requesting}`);
    }
  });

  it("the review goes on after two such verdicts: whoever saw both decides with the next step", () => {
    const review = record();
    const both = [...review.verdict("bob", 1, "approved", review.created), ...review.verdict("carol", 2, "changes-requested", review.created)];
    const again = review.verdict("bob", 10, "approved", both, { reopens: true });
    assert.equal(shown(review.read()), "approved, round 2, bob");
    review.reopen("alice", 20, again);
    assert.equal(shown(review.read()), "pending, round 3, alice");
  });

  it("a verdict on the version before does not touch the round that began meanwhile, not even when its reviewer changed their mind", () => {
    const review = record();
    const asked = review.verdict("bob", 1, "changes-requested", review.created);
    review.verdict("carol", 4, "approved", asked, { reopens: true });
    const revised = review.reopen("alice", 3, asked);
    assert.equal(shown(review.read()), "revised, round 2, alice");
    review.verdict("carol", 2, "approved", review.created);
    assert.equal(shown(review.read()), "revised, round 2, alice");
    review.verdict("bob", 9, "approved", revised);
    assert.equal(shown(review.read()), "approved, round 2, bob");
  });

  it("a step written after another counts after it, whatever the clocks say", () => {
    const review = record();
    const asked = review.verdict("bob", 1, "changes-requested", review.created), revised = review.reopen("alice", 10, asked);
    review.verdict("bob", 6, "changes-requested", revised);
    assert.equal(shown(review.read()), "changes-requested, round 2, bob");
    const late = record();
    late.verdict("bob", -5, "approved", late.reopen("alice", 10, late.verdict("bob", 1, "changes-requested", late.created)));
    assert.equal(shown(late.read()), "approved, round 2, bob");
  });

  it("a change of another field, written beside a step, lets no earlier verdict stand again", () => {
    const review = record();
    const asked = review.verdict("bob", 1, "changes-requested", review.created);
    review.write("alice", 8, { priority: "high" }, asked);
    review.verdict("carol", 5, "approved", asked, { reopens: true });
    assert.equal(shown(review.read()), "approved, round 2, carol");
  });

  it("a decision closed as approved approves the page only with a reviewer's approving vote in that round", () => {
    const review = record();
    const concluded = review.write("alice", 1, { status: "closed", outcome: "approve" }, review.created);
    assert.equal(shown(review.read()), "pending, round 1, alice", "nobody has voted");
    const reopened = review.reopen("bob", 2, concluded);
    assert.equal(review.read().round, 1, "opening it again starts no round");
    const approved = review.verdict("bob", 3, "approved", reopened), second = review.reopen("alice", 30, approved);
    review.write("alice", 40, { status: "closed", outcome: "approve" }, second);
    assert.equal(shown(review.read()), "pending, round 2, alice", "bob's vote was for the round before");
    const stranger = record({ eligible: ["bob"] });
    stranger.verdict("mallory", 1, "approved", stranger.created);
    assert.equal(stranger.read().state, "pending", "only a reviewer's vote counts");
  });

  it("an approval names the reviewer who voted, also when a maintainer closed the decision in its owner's name", () => {
    const review = record();
    review.vote("bob", 1, "approve");
    review.write("alice", 1.01, { status: "closed", outcome: "approve" }, review.created);
    assert.equal(shown(review.read()), "approved, round 1, bob");
  });

  it("a request for changes that was not closed counts until the next step, and only in its own round", () => {
    const review = record();
    review.vote("bob", 1, "revise");
    assert.equal(shown(review.read()), "changes-requested, round 1, bob");
    const revised = review.reopen("alice", 5, review.created);
    assert.equal(shown(review.read()), "revised, round 2, alice");
    review.vote("carol", 6, "revise");
    assert.equal(shown(review.read()), "changes-requested, round 2, carol");
    review.vote("carol", 7, "approve");
    review.write("carol", 7.01, { status: "closed", outcome: "approve" }, revised);
    assert.equal(shown(review.read()), "approved, round 2, carol");
  });

  it("a request for changes from a clock that runs ahead does not reach into the round after it", () => {
    const review = record();
    const asked = review.verdict("bob", 9, "changes-requested", review.created);
    review.reopen("alice", 5, asked);
    assert.equal(shown(review.read()), "revised, round 2, alice");
  });

  it("the round at a time counts the steps up to then", () => {
    const review = record();
    const approved = review.verdict("bob", 1, "approved", review.created), second = review.reopen("alice", 10, approved);
    review.verdict("bob", 20, "approved", second);
    const at = minutes => roundAt(review.decision, review.list(), isoAt(minutes));
    assert.deepEqual([0, 5, 10, 15, 60].map(at), [1, 1, 2, 2, 2]);
    assert.equal(roundAt(review.decision, review.list()), 2);
  });

  it("every device finds the same state, in whatever order the records arrive, and one line of steps reads as it did by the clock", () => {
    const random = createRandom(23);
    for (let trial = 0; trial < 300; trial += 1) {
      const review = record(), heads = [review.created];
      let line = true, minutes = 0;
      for (let step = random.int(1, 9); step > 0; step -= 1) {
        const at = random.int(0, heads.length - 1), after = heads[at], fork = random.bool(0.35), who = random.pick(["bob", "carol"]);
        minutes += 7;
        const next = random.weighted([[3, "approved"], [3, "changes-requested"], [4, "open"]]);
        const done = next === "open" ? review.reopen("alice", minutes, after) : review.verdict(who, minutes, next, after, { reopens: random.bool(0.5) });
        if (fork) { heads.push(done); line = false; } else heads[at] = done;
      }
      const first = review.read(), votes = review.list();
      if (line) assert.equal(`${first.state} ${first.round}`, byTheClock(review.history, votes), JSON.stringify(review.history.map(event => event.patch)));
      for (let turn = 0; turn < 4; turn += 1) {
        const again = replay({ id: DECISION, values: {}, history: random.shuffle(review.history) }, random.shuffle(votes));
        assert.deepEqual(again, first);
      }
    }
  });
});

function byTheClock(history, ballots) {
  const steps = [...history.slice(1), ...ballots.flatMap(ballot => ballot.history)].sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  let state = "pending", round = 1;
  for (const { patch } of steps) {
    if (patch.choices?.[0] === "revise" && state !== "approved") state = "changes-requested";
    else if (patch.status === "closed") state = patch.outcome === "approve" ? "approved" : "changes-requested";
    else if (patch.status === "open" && (state === "approved" || state === "changes-requested")) { state = state === "approved" ? "pending" : "revised"; round += 1; }
  }
  return `${state} ${round}`;
}

describe("whom a page waits for after a request for changes", () => {
  it("the member who asked for the review, also while two verdicts disagree and after a new reviewer's own decision replaced the first", () => {
    const page = { reviewers: ["bob", "carol"], authors: [] };
    const asked = { values: { owner: "alice", rationale: "审阅 [[Notes/p|p]] · @alice" }, conflicts: { outcome: [{ value: "approve" }, { value: "revise" }] }, history: [{ at: isoAt(0) }] };
    assert.equal(reviewRequester(page, asked, null), "alice");
    const replaced = { values: { owner: "carol", rationale: "审阅 [[Notes/p|p]] · @alice" }, conflicts: {}, history: [{ at: isoAt(5) }] };
    assert.equal(reviewRequester(page, replaced, { history: [{ at: isoAt(5.01) }] }), "alice");
    const own = { ...replaced, values: { owner: "carol", rationale: "审阅 [[Notes/p|p]]" } };
    assert.equal(reviewRequester(page, own, { history: [{ at: isoAt(5.01) }] }), "", "a reviewer who gave the first verdict unasked asked for nothing");
  });

  it("a verdict that cannot be read keeps the page in the state its round began with", () => {
    const review = record(), asked = review.verdict("bob", 1, "changes-requested", review.created), revised = review.reopen("alice", 5, asked);
    review.verdict("bob", 9, "approved", revised);
    const info = reviewState({ Reviewer: ["bob", "carol"] }, { decision: review.decision, ballots: review.list(), held: 1 });
    assert.deepEqual([info.state, info.round, info.incomplete], ["revised", 2, true]);
  });
});
