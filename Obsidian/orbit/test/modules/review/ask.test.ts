import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { privateFolder } from "../../../src/contracts/guard.ts";
import {
  approveReview, checkReview, enoughApprovals, giveBackReview, reopenReview, reviews, reviseReview,
  sendBackReview, submitReview, updateReview, withdrawReview,
} from "../../../src/contracts/review.ts";
import { undo, updateSettings } from "../../../src/kernel/index.ts";
import { teamDesk } from "./crew.ts";

const path = "Notes/Plan.md", due = "2027-01-12" as const, notes = { [path]: "# Plan\nReview this." };
async function desk(t: TestContext) {
  const crew = await teamDesk(t, 75), { world, openDevice } = crew;
  const { orbit, dev } = await openDevice("alice", notes);
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const who = (person: string) => orbit.as({ person }, "window");
  const agent = (person: string) => orbit.as({ person, agent: { id: "alphaino" } }, "agent");
  const check = async () => (await world.finish(orbit.me.call(checkReview, { path }))).out;
  return { ...crew, dev, orbit, who, agent, check };
}

test("team submission requires a current member and a valid day, agents default to their own person, and the team sets a minimum", {
  tags: ["review.request", "review.several"],
}, async t => {
  const { world, orbit, agent, check } = await desk(t);
  await assert.rejects(world.finish(orbit.me.call(submitReview, { path })), { code: "nobody-asked" });
  await assert.rejects(world.finish(orbit.me.call(submitReview, { path, people: ["unknown"] })), { code: "unknown-person" });
  await assert.rejects(world.finish(orbit.me.call(submitReview, { path, people: ["former"] })), { code: "unknown-person" });
  await assert.rejects(world.finish(orbit.me.call(submitReview, { path, people: ["bob"], due: "2025-01-01" as const })), { code: "past-due" });
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [enoughApprovals.id]: "every" } }));
  await assert.rejects(world.finish(orbit.me.call(submitReview, { path, people: ["bob"], enough: "one" as const })), { code: "too-loose" });
  assert.equal([...orbit.me.all(reviews)].length, 0);
  await world.finish(agent("alice").call(submitReview, { path, due }));
  const now = await check();
  assert.deepEqual(now.turn, ["alice"]);
  assert.equal(now.due, due);
  assert.equal(now.enough, "every");
  assert.equal(now.askedBy?.agent, "alphaino");
});

test("running requests cannot be taken over, reviewers who answered cannot be removed, and neither can undo remove them", {
  tags: ["review.new-reviewer", "review.request", "review.in-order"],
}, async t => {
  const { world, orbit, who, check } = await desk(t);
  const { version } = (await world.finish(orbit.me.call(submitReview, { path, people: ["bob"], enough: "every" as const, due }))).out;
  await assert.rejects(world.finish(who("dan").call(submitReview, { path, people: ["dan"] })), { code: "already-asked" });
  await assert.rejects(world.finish(who("dan").call(updateReview, { path, people: { add: ["dan"] } })), { code: "not-yours" });
  const add = await world.finish(orbit.me.call(updateReview, { path, people: { add: ["carol"] } }));
  await world.finish(who("carol").call(sendBackReview, { path, version, reason: "Clarify the date" }, { press: orbit.press() }));
  await assert.rejects(world.finish(orbit.me.call(updateReview, { path, people: { remove: ["carol"] } })), { code: "answered" });
  await assert.rejects(world.finish(orbit.me.call(undo, { act: add.act! }, { press: orbit.press() })), { code: "answered" });
  assert.equal((await check()).state, "sent-back");
  await world.finish(orbit.me.call(reviseReview, { path }));
  const revised = await check();
  assert.equal(revised.round, 2);
  assert.equal(revised.due, due);
  assert.deepEqual(revised.turn.toSorted(), ["bob", "carol"]);
  await world.finish(who("bob").call(approveReview, { path, version }, { press: orbit.press() }));
  assert.equal((await check()).approved, false);
  await world.finish(who("carol").call(approveReview, { path, version }, { press: orbit.press() }));
  assert.equal((await check()).approved, true);
  await world.finish(orbit.me.call(reopenReview, { path, people: ["dan"] }, { press: orbit.press() }));
  const reopened = await check();
  assert.equal(reopened.round, 3);
  assert.deepEqual(reopened.turn.toSorted(), ["bob", "carol", "dan"]);
  assert.equal(orbit.me.get(reviews, reopened.review!)!.decisions.length, 3);
});

test("giving back changes the people, not the round, and withdrawal cancels the wait without dropping its history", {
  tags: ["review.give-back", "review.withdraw", "review.flow"],
}, async t => {
  const { world, orbit, who, agent, check } = await desk(t);
  await world.finish(orbit.me.call(submitReview, { path, people: ["bob", "carol"] }));
  await assert.rejects(world.finish(who("dan").call(giveBackReview, { path })), { code: "not-asked" });
  await assert.rejects(world.finish(who("bob").call(withdrawReview, { path })), { code: "not-yours" });
  const back = await world.finish(agent("bob").call(giveBackReview, { path, note: "Away" }, { expect: (await check()).revision! }));
  assert.equal(back.out.round, 1);
  assert.deepEqual((await check()).turn, ["carol"]);
  await world.finish(who("bob").call(undo, { act: back.act! }, { press: orbit.press() }));
  assert.deepEqual((await check()).turn.toSorted(), ["bob", "carol"]);
  await world.finish(who("bob").call(giveBackReview, { path, note: "Away" }));
  const gone = await world.finish(agent("alice").call(withdrawReview, { path, note: "No longer needed" }));
  assert.equal(gone.out.round, 2);
  const withdrawn = await check();
  assert.equal(withdrawn.state, "withdrawn");
  assert.deepEqual(withdrawn.turn, []);
  assert.equal(orbit.me.get(reviews, gone.out.review)!.requests.length, 3);
});
