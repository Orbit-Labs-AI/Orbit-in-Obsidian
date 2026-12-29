import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { Reviews } from "../../../src/modules/review/read.ts";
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
  const { orbit, dev, vault, context } = await openDevice("alice", notes);
  orbit.setRole("maintainer");
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const who = (person: string) => orbit.as({ person }, "window");
  const agent = (person: string) => orbit.as({ person, agent: { id: "alphaino" } }, "agent");
  const check = async () => (await world.finish(orbit.me.call(checkReview, { path }))).out;
  return { ...crew, dev, orbit, vault, context, who, agent, check };
}

test("team submission requires named non-self reviewers and a valid day, refuses unnamed agent submissions, and the team sets a minimum", {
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
  await assert.rejects(world.finish(agent("alice").call(submitReview, { path, due })), { code: "nobody-asked" });
  await world.finish(agent("alice").call(submitReview, { path, people: ["bob"], due }));
  const now = await check();
  assert.deepEqual(now.turn, ["bob"]);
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

test("two devices asking concurrently keep both reviewers, the earlier due day and the stricter rule; an update reaches all copies", {
  tags: ["review.request", "review.several", "review.two-devices"],
}, async t => {
  const { dev, world, hub, openDevice, orbit, check } = await desk(t);
  const other = await openDevice("alice", notes);
  const meet = async () => {
    for (const side of [dev, other.dev, dev, other.dev]) await world.finish(hub.meet(side, "sync"));
    await world.run();
  };
  await meet();
  await world.finish(orbit.me.call(submitReview, { path, people: ["bob"], due, enough: "every" as const }));
  await world.finish(other.orbit.me.call(submitReview, { path, people: ["carol"], due: "2027-02-14" as const, enough: "one" as const }));
  await meet();
  const now = await check();
  assert.deepEqual(now.turn.toSorted(), ["bob", "carol"]);
  assert.equal(now.due, due);
  assert.equal(now.enough, "every");
  await world.finish(orbit.me.call(updateReview, { path, enough: "one" as const, due: null }));
  await meet();
  const there = (await world.finish(other.orbit.me.call(checkReview, { path }))).out;
  assert.equal(there.due, null);
  assert.equal(there.enough, "one");
  for (const row of other.orbit.me.all(reviews)) {
    assert.equal(row.enough, "one");
    assert.equal(row.due, null);
  }
});

test("each author of a simultaneous cross-request answers on the review record while the round's asker cannot self-approve", {
  tags: ["review.two-devices", "review.approve", "review.withdraw"],
}, async t => {
  const { dev, world, hub, openDevice, orbit, check } = await desk(t);
  const other = await openDevice("bob", notes);
  const meet = async () => {
    for (const side of [dev, other.dev, dev, other.dev]) await world.finish(hub.meet(side, "sync"));
    await world.run();
  };
  await meet();
  const { version } = (await world.finish(orbit.me.call(submitReview, { path, people: ["bob"], enough: "every" as const }))).out;
  await world.finish(other.orbit.me.call(submitReview, { path, people: ["alice"], enough: "every" as const }));
  await meet();
  const askerId = (await check()).askedBy!.person;
  for (const one of [orbit, other.orbit]) {
    const before = (await world.finish(one.me.call(checkReview, { path }))).out;
    assert.ok(before.can.includes("withdraw"));
    if (one.me.me === askerId) {
      assert.ok(!before.can.includes("approve"));
      await assert.rejects(world.finish(one.me.call(approveReview, { path, version }, { press: one.press() })), { code: "not-asked" });
      continue;
    }
    await world.finish(one.me.call(approveReview, { path, version }, { press: one.press() }));
    for (const row of one.me.all(reviews)) for (const decision of row.decisions) assert.ok(row.asked.includes(decision.by));
  }
  await meet();
  const after = await check();
  assert.equal(after.people.find(one => one.person !== askerId)?.is, "approved");
});

test("a departed member cannot answer or silently approve; if the asker has left, a maintainer acts", {
  tags: ["review.new-reviewer", "review.several", "review.approve"],
}, async t => {
  const { world, orbit, members, check, who } = await desk(t);
  const { version } = (await world.finish(orbit.me.call(submitReview, { path, people: ["bob", "carol"], enough: "every" as const }))).out;
  await world.finish(who("bob").call(approveReview, { path, version }, { press: orbit.press() }));
  members.find(one => one.key === "carol")!.left = true;
  assert.deepEqual((await check()).turn, ["alice"]);
  assert.equal((await check()).approved, false);
  await assert.rejects(world.finish(who("carol").call(approveReview, { path, version }, { press: orbit.press() })), { code: "not-asked" });
  members.find(one => one.key === "alice")!.left = true;
  assert.deepEqual((await check()).turn, ["keeper"]);
});

test("suggested reviewers come only from the note's Reviewer property and active, unambiguous members", {
  tags: ["review.request", "review.new-reviewer"],
}, async t => {
  const { world, orbit, vault, context, members } = await desk(t);
  let register: FileRegister | undefined;
  orbit.me.items(fileRegister, all => { register = all[0]?.code; });
  await world.run();
  const reads = new Reviews(context, async () => register, () => members);
  members.find(one => one.key === "bob")!.also.push("Robert");
  members.find(one => one.key === "alice")!.also.push("Sam");
  members.find(one => one.key === "dan")!.also.push("Sam");
  const raw = "---\nReviewer: [Robert, '[[Team/Carol]]', bob, former, unknown, Sam]\n---\nReviewer: dan";
  vault.edit(path, raw);
  assert.deepEqual(await world.finish(reads.suggested(path, orbit.me)), ["bob", "carol"]);
  assert.equal(await vault.service.read(path), raw);
});
