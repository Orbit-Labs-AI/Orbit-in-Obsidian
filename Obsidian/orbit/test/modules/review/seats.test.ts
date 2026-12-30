import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Actor as AccessActor, RecordChange } from "../../../src/contracts/access.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { listWaiting } from "../../../src/contracts/inbox.ts";
import {
  approveReview, checkReview, evaluateReview, giveBackReview, listReviews, matchSeats, reopenReview, reviseReview, reviews, sendBackReview, submitReview, updateReview, versionOf,
  type Review, type ReviewDecision, type ReviewRequest, type ReviewSeat,
} from "../../../src/contracts/review.ts";
import { updateSettings, type Stamp } from "../../../src/kernel/index.ts";
import { mayChangeReview } from "../../../src/modules/review/rule.ts";
import { seatsSentence } from "../../../src/modules/review/told.ts";
import { teamDesk } from "./crew.ts";

const plan = "Notes/Plan.md", other = "Notes/Two.md", third = "Notes/Three.md";

async function seating(t: TestContext, seed = 501, notes: Record<string, string> = { [plan]: "# Plan\nDraft.\n", [other]: "# Two\nDraft.\n", [third]: "# Three\nDraft.\n" }) {
  const crew = await teamDesk(t, seed), { world, hub, openDevice, members } = crew;
  const a = await openDevice("alice", notes);
  a.orbit.setRole("maintainer");
  await world.finish(a.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const meet = async (...devices: (typeof a)[]) => {
    for (let round = 0; round < 2; round += 1) for (const d of devices) { await world.finish(hub.meet(d.dev, "git")); await world.run(); }
  };
  const as = (orbit: (typeof a)["orbit"], person: string) => orbit.as({ person }, "window");
  const check = async (orbit: (typeof a)["orbit"], person?: string, path = plan) =>
    (await world.finish((person ? as(orbit, person) : orbit.me).call(checkReview, { path }))).out;
  return { ...crew, a, meet, as, check };
}

const group = (members: readonly { key: string }[], person: string, groups: readonly string[]) => {
  const found = members.find(one => one.key === person);
  assert.ok(found);
  Object.assign(found, { groups: [...groups] });
};

test("matchSeats finds the largest matching: one approval fills one seat and both orders fill two seats", { tags: ["review.several"] }, () => {
  const dev = { id: "dev", count: 1, qualified: ["alpha", "beta"] }, maint = { id: "maint", count: 1, qualified: ["alpha"] };
  for (const order of [["alpha", "beta"], ["beta", "alpha"]]) {
    const match = matchSeats([dev, maint], order);
    assert.equal(match.complete, true);
    assert.equal(match.filled, 2);
    assert.deepEqual(match.seats, [{ id: "dev", people: ["beta"] }, { id: "maint", people: ["alpha"] }]);
  }
  const one = matchSeats([dev, maint], ["alpha"]);
  assert.equal(one.complete, false);
  assert.equal(one.filled, 1);
  const three = [
    { id: "a", count: 1, qualified: ["alpha", "beta"] }, { id: "b", count: 1, qualified: ["alpha"] }, { id: "c", count: 1, qualified: ["beta"] },
  ];
  assert.equal(matchSeats(three, ["alpha", "beta"]).filled, 2);
  assert.equal(matchSeats(three, ["alpha", "beta"]).complete, false);
  assert.equal(matchSeats([{ id: "two", count: 2, qualified: ["alpha", "beta"] }], ["alpha", "beta"]).complete, true);
});

test("two seats with alpha able to fill both and beta only development are filled in either approval order", { tags: ["review.request", "review.several", "review.approve"] }, async t => {
  const { world, a, check } = await seating(t);
  const seats = [{ role: "Development", count: 1, people: ["bob", "carol"] }, { role: "Maintenance", count: 1, people: ["bob"] }];
  const first = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats }))).out;
  let now = await check(a.orbit);
  assert.equal(now.rule, "seats-v1");
  assert.equal(now.round, 1);
  assert.equal(now.state, "waiting");
  assert.deepEqual(now.seats.map(one => [one.role, one.count, one.filled, one.waiting]), [["Development", 1, [], ["bob", "carol"]], ["Maintenance", 1, [], ["bob"]]]);
  await assert.rejects(world.finish(a.orbit.me.call(approveReview, { path: plan, version: first.version }, { press: a.orbit.press() })), { code: "self-review" });
  await assert.rejects(world.finish(a.orbit.me.call(submitReview, { path: other, seats: [{ role: "Development", count: 1, people: ["alice"] }] })), { code: "self-review" });

  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version: first.version }, { press: a.orbit.press() }));
  now = await check(a.orbit);
  assert.equal(now.state, "waiting");
  assert.equal(now.approved, false);
  assert.deepEqual(now.seats, [
    { id: "seat-1", role: "Development", count: 1, filled: [], waiting: ["carol"] },
    { id: "seat-2", role: "Maintenance", count: 1, filled: ["bob"], waiting: [] },
  ]);
  await assert.rejects(world.finish(a.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent").call(approveReview, { path: plan, version: first.version }, { press: a.orbit.press() })), { code: "person-only" });
  await assert.rejects(world.finish(a.orbit.as({ person: "dan" }, "window").call(approveReview, { path: plan, version: first.version }, { press: a.orbit.press() })), { code: "not-asked" });
  await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version: first.version }, { press: a.orbit.press() }));
  now = await check(a.orbit);
  assert.equal(now.state, "approved");
  assert.deepEqual(now.seats.map(one => one.filled), [["carol"], ["bob"]]);

  const second = (await world.finish(a.orbit.me.call(submitReview, { path: other, seats }))).out;
  await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: other, version: second.version }, { press: a.orbit.press() }));
  assert.equal((await check(a.orbit, undefined, other)).approved, false);
  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: other, version: second.version }, { press: a.orbit.press() }));
  const done = await check(a.orbit, undefined, other);
  assert.equal(done.state, "approved");
  assert.deepEqual(done.seats.map(one => one.filled), [["carol"], ["bob"]]);
});

test("a seat by group follows the group and somebody who left fills no waiting seat", { tags: ["review.new-reviewer", "review.request", "review.approve"] }, async t => {
  const { world, a, members, check } = await seating(t);
  group(members, "carol", ["qa"]);
  const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "QA", count: 1, group: "qa" }] }))).out;
  let now = await check(a.orbit);
  assert.deepEqual(now.seats.map(one => [one.filled, one.waiting]), [[[], ["carol"]]]);
  assert.deepEqual(now.turn, ["carol"]);

  group(members, "dan", ["qa"]);
  now = await check(a.orbit);
  assert.deepEqual(now.seats[0]!.waiting, ["carol", "dan"]);
  assert.deepEqual(now.turn, ["carol", "dan"]);

  members.find(one => one.key === "carol")!.left = true;
  now = await check(a.orbit);
  assert.deepEqual(now.seats[0]!.waiting, ["dan"]);
  assert.deepEqual(now.turn, ["dan"]);
  await assert.rejects(world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version }, { press: a.orbit.press() })), { code: "not-asked" });
  await world.finish(a.orbit.as({ person: "dan" }, "window").call(approveReview, { path: plan, version }, { press: a.orbit.press() }));
  now = await check(a.orbit);
  assert.equal(now.state, "approved");
  assert.deepEqual(now.seats[0]!.filled, ["dan"]);
  await assert.rejects(world.finish(a.orbit.me.call(submitReview, { path: other, seats: [{ role: "QA", count: 1, group: "missing" }] })), { code: "unknown-group" });
  await assert.rejects(world.finish(a.orbit.me.call(submitReview, { path: other, seats: [{ role: "QA", count: 1 }] })), { code: "seat-empty" });
});

test("a changed text asks every seat again, and sending back begins the next round with the same seats", { tags: ["review.revised", "review.approve", "review.what-counts"] }, async t => {
  const { world, a, check } = await seating(t);
  const seats = [{ role: "Development", count: 1, people: ["bob"] }, { role: "Maintenance", count: 1, people: ["carol"] }];
  const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats }))).out;
  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }));
  await world.finish(a.orbit.as({ person: "carol" }, "window").call(sendBackReview, { path: plan, version: sent.version, reason: "Fix the numbers" }, { press: a.orbit.press() }));
  let now = await check(a.orbit);
  assert.equal(now.state, "sent-back");
  await world.finish(a.orbit.me.call(reviseReview, { path: plan }, { press: a.orbit.press() }));
  now = await check(a.orbit);
  assert.equal(now.round, 2);
  assert.equal(now.state, "revised");
  assert.deepEqual(now.seats.map(one => [one.role, one.filled, one.waiting]), [["Development", [], ["bob"]], ["Maintenance", [], ["carol"]]]);
  assert.deepEqual(now.turn.toSorted(), ["bob", "carol"]);
  const round2 = await check(a.orbit);
  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version: round2.currentVersion! }, { press: a.orbit.press() }));
  await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version: round2.currentVersion! }, { press: a.orbit.press() }));
  now = await check(a.orbit);
  assert.equal(now.state, "approved");
  const original = await a.vault.service.read(plan);
  a.vault.edit(plan, original + "\nOne more line.\n");
  now = await check(a.orbit);
  assert.equal(now.state, "changed");
  assert.equal(now.approved, false);
  assert.deepEqual(now.seats.map(one => [one.filled, one.waiting]), [[[], ["bob"]], [[], ["carol"]]]);
  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version: now.currentVersion! }, { press: a.orbit.press() }));
  await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version: now.currentVersion! }, { press: a.orbit.press() }));
  assert.equal((await check(a.orbit)).approved, true);
});

test("two offline devices fill different seats and meet to one approved review", { tags: ["review.two-devices", "review.approve", "review.several"] }, async t => {
  const crew = await teamDesk(t, 511), { world, openDevice } = crew;
  const notes = { [plan]: "# Plan\nDraft.\n" };
  const alice = await openDevice("alice", notes), bob = await openDevice("bob", notes), carol = await openDevice("carol", notes);
  alice.orbit.setRole("maintainer");
  await world.finish(alice.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const meet = async (...devices: (typeof alice)[]) => {
    for (const d of devices) await world.finish(crew.hub.meet(d.dev, "git"));
    for (const d of devices) await world.finish(crew.hub.meet(d.dev, "git"));
    await world.run();
  };
  await meet(alice, bob, carol);
  const seats = [{ role: "Development", count: 1, people: ["bob"] }, { role: "Maintenance", count: 1, people: ["carol"] }];
  const sent = (await world.finish(alice.orbit.me.call(submitReview, { path: plan, seats }))).out;
  await meet(alice, bob, carol);
  await world.finish(bob.orbit.me.call(approveReview, { path: plan, version: sent.version }, { press: bob.orbit.press() }));
  await world.finish(carol.orbit.me.call(approveReview, { path: plan, version: sent.version }, { press: carol.orbit.press() }));
  assert.equal((await world.finish(alice.orbit.me.call(checkReview, { path: plan }))).out.approved, false);
  await meet(alice, bob, carol);
  for (const device of [alice, bob, carol]) {
    const now = (await world.finish(device.orbit.me.call(checkReview, { path: plan }))).out;
    assert.equal(now.state, "approved");
    assert.deepEqual(now.seats.map(one => one.filled), [["bob"], ["carol"]]);
  }
});

test("flat reviews keep one-approval or every semantics and report their rule, while an old single verdict stays single", { tags: ["review.legacy", "review.several"] }, async t => {
  const { world, a, check } = await seating(t);
  const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, people: ["bob", "carol"], enough: "one" as const }))).out;
  let now = await check(a.orbit);
  assert.equal(now.rule, "flat-one");
  assert.deepEqual(now.seats, []);
  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }));
  assert.equal((await check(a.orbit)).state, "approved");
  const v1 = versionOf("old"), ask: ReviewRequest = { id: "r1", round: 1, kind: "submit", version: v1, versionAt: 1, note: "", by: "alice", agent: null, at: "2026-12-29T01:00:00.000Z" };
  const bob: ReviewDecision = { id: "d1", round: 1, kind: "approve", version: v1, versionAt: 1, reason: "", by: "bob", at: "2026-12-29T02:00:00.000Z", supersedes: [] };
  const old = evaluateReview({ requests: [ask], decisions: [bob] }, v1, { team: { asked: ["bob", "carol"], enough: "one", asker: "alice", author: "alice" } });
  assert.equal(old.state, "approved");
  assert.equal(old.rule, "legacy-single-verdict");
  assert.deepEqual(old.seats, []);
  const every = evaluateReview({ requests: [ask], decisions: [bob] }, v1, { team: { asked: ["bob", "carol"], enough: "every", asker: "alice", author: "alice" } });
  assert.equal(every.state, "waiting");
  assert.equal(every.rule, "flat-every");
});

test("the store rule refuses an author's or an unqualified person's decision and allows a seat's qualifier", { tags: ["review.people-decide", "review.approve"] }, () => {
  const seat = { id: "dev", role: "Development", count: 1, people: ["bob"] };
  const ask: ReviewRequest = { id: "ask-1", round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by: "alice", agent: null, at: "2026-12-29T01:00:00.000Z" };
  const stamp = (person: string): Stamp => ({ act: "a.1", n: 1, by: { person }, device: person }) as Stamp;
  const row = {
    review: "review:1", file: "file:1", requests: [ask], decisions: [], asked: [], enough: "one", seats: [seat], rule: "seats-v1", due: null,
    $: { of: reviews.id, revision: "r1", made: stamp("alice"), last: stamp("alice"), private: false, open: [] },
  } as unknown as Review;
  const history: Record<string, Stamp | undefined> = { [`requests:${ask.id}`]: stamp("alice") };
  const change = (next: readonly unknown[]): RecordChange<typeof reviews> => ({
    key: row.review, is: "change", field: "decisions", old: row.decisions, new: next, before: row,
    wrote: (field: keyof typeof reviews.fields, member?: string) => history[member ? `${field}:${member}` : field] ?? null, other: () => null,
  } as unknown as RecordChange<typeof reviews>);
  const act = (person: string): AccessActor => ({ person, device: person, maintains: false, solo: false, now: 1000, restores: false });
  const decision = (by: string): ReviewDecision => ({ id: `d-${by}`, round: 1, kind: "approve", version: "v1", versionAt: 1, reason: "", by, at: "2026-12-29T02:00:00.000Z", supersedes: [] });
  const author = mayChangeReview(change([decision("alice")]), act("alice"));
  assert.equal(author.yes, false);
  assert.equal(author.yes ? null : author.code, "self-review");
  const outsider = mayChangeReview(change([decision("dan")]), act("dan"));
  assert.equal(outsider.yes, false);
  assert.equal(outsider.yes ? null : outsider.code, "not-asked");
  assert.equal(mayChangeReview(change([decision("bob")]), act("bob")).yes, true);
  const added = { ...row, seats: [{ ...seat, group: "qa" }] } as unknown as Review;
  const groupChange = { ...change([]), before: added, field: "seats", old: row.seats, new: added.seats } as unknown as RecordChange<typeof reviews>;
  assert.equal(mayChangeReview(groupChange, act("alice")).yes, true);
});

test("only people whose approval can fill a waiting seat change the turn and the count of seats", { tags: ["review.several", "review.approve"] }, async t => {
  const { world, a, check } = await seating(t);
  const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "Development", count: 1, people: ["bob", "carol"] }, { role: "Maintenance", count: 1, people: ["bob"] }] }))).out;
  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }));
  const now = await check(a.orbit);
  assert.deepEqual(now.turn, ["carol"], "only carol can still add a matching approval");
  assert.deepEqual(now.people.map(one => [one.person, one.is]).filter(([person]) => person === "dan"), []);
  await assert.rejects(world.finish(a.orbit.me.call(updateReview, { path: plan, seats: [{ role: "Development", count: 1, people: ["bob", "carol"] }, { role: "Maintenance", count: 1, people: ["bob", "carol"] }] }, { press: a.orbit.press() })), { code: "answered" });
  await assert.rejects(world.finish(a.orbit.me.call(reopenReview, { path: plan }, { press: a.orbit.press() })), { code: "not-approved" });
});

test("maintainers fill a maintainer seat only when they are not the submitter, and seats can change before an answer", { tags: ["review.several", "review.new-reviewer", "review.approve"] }, async t => {
  const { world, a, members, check } = await seating(t);
  Object.assign(members.find(one => one.key === "alice")!, { maintains: true });
  const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "Maintenance", count: 1, maintainers: true }, { role: "Development", count: 2, people: ["bob", "carol", "dan"] }] }))).out;
  let now = await check(a.orbit);
  assert.deepEqual(now.seats.map(one => one.waiting), [["keeper"], ["bob", "carol", "dan"]]);
  assert.ok(!now.turn.includes("alice"));
  await assert.rejects(world.finish(a.orbit.me.call(approveReview, { path: plan, version }, { press: a.orbit.press() })), { code: "self-review" });
  await world.finish(a.orbit.me.call(updateReview, { path: plan, seats: [{ role: "Maintenance", count: 1, maintainers: true }, { role: "Development", count: 1, people: ["bob"] }] }, { press: a.orbit.press() }));
  now = await check(a.orbit);
  assert.deepEqual(now.seats.map(one => one.waiting), [["keeper"], ["bob"]]);
  await world.finish(a.orbit.as({ person: "keeper" }, "window").call(approveReview, { path: plan, version }, { press: a.orbit.press() }));
  await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version }, { press: a.orbit.press() }));
  now = await check(a.orbit);
  assert.equal(now.state, "approved");
  assert.deepEqual(now.seats.map(one => one.filled), [["keeper"], ["bob"]]);
});

test("a group or maintainer seat review can be sent back and revised, reopened after approval, and a group reviewer can give it back", { tags: ["review.several", "review.revised", "review.reopen", "review.give-back"] }, async t => {
  await t.test("group seat send-back then revise", async t => {
    const { world, a, members, check } = await seating(t, 705);
    group(members, "carol", ["qa"]);
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "QA", count: 1, group: "qa" }] }))).out;
    const out = (await world.finish(a.orbit.as({ person: "carol" }, "window").call(sendBackReview, { path: plan, version: sent.version, reason: "Fix QA" }, { press: a.orbit.press() }))).out;
    assert.equal(out.state, "sent-back");
    assert.equal((await check(a.orbit)).state, "sent-back");
    const revised = (await world.finish(a.orbit.me.call(reviseReview, { path: plan }, { press: a.orbit.press() }))).out;
    assert.equal(revised.round, 2);
    assert.equal(revised.state, "revised");
    assert.equal((await check(a.orbit)).state, "revised");
  });
  await t.test("maintainer seat send-back then revise", async t => {
    const { world, a, check } = await seating(t, 706);
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "Maintenance", count: 1, maintainers: true }] }))).out;
    const out = (await world.finish(a.orbit.as({ person: "keeper" }, "window").call(sendBackReview, { path: plan, version: sent.version, reason: "Fix M" }, { press: a.orbit.press() }))).out;
    assert.equal(out.state, "sent-back");
    assert.equal((await check(a.orbit)).state, "sent-back");
    const revised = (await world.finish(a.orbit.me.call(reviseReview, { path: plan }, { press: a.orbit.press() }))).out;
    assert.equal(revised.round, 2);
    assert.equal(revised.state, "revised");
  });
  await t.test("group seat reopen after approval", async t => {
    const { world, a, members, check } = await seating(t, 707);
    group(members, "carol", ["qa"]);
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "QA", count: 1, group: "qa" }] }))).out;
    const approved = (await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }))).out;
    assert.equal(approved.state, "approved");
    assert.equal((await check(a.orbit)).approved, true);
    const reopened = (await world.finish(a.orbit.me.call(reopenReview, { path: plan }, { press: a.orbit.press() }))).out;
    assert.equal(reopened.state, "waiting");
    assert.equal(reopened.round, 2);
    assert.equal((await check(a.orbit)).state, "waiting");
  });
  await t.test("maintainer seat reopen after approval", async t => {
    const { world, a, check } = await seating(t, 708);
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "Maintenance", count: 1, maintainers: true }] }))).out;
    const approved = (await world.finish(a.orbit.as({ person: "keeper" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }))).out;
    assert.equal(approved.state, "approved");
    assert.equal((await check(a.orbit)).approved, true);
    const reopened = (await world.finish(a.orbit.me.call(reopenReview, { path: plan }, { press: a.orbit.press() }))).out;
    assert.equal(reopened.state, "waiting");
    assert.equal(reopened.round, 2);
    assert.equal((await check(a.orbit)).state, "waiting");
  });
  await t.test("group seat give-back releases the reviewer", async t => {
    const { world, a, members, check } = await seating(t, 709);
    group(members, "carol", ["qa"]);
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "QA", count: 1, group: "qa" }] }))).out;
    const gave = (await world.finish(a.orbit.as({ person: "carol" }, "window").call(giveBackReview, { path: plan, note: "On holiday" }, { press: a.orbit.press() }))).out;
    assert.equal(gave.state, "waiting");
    const now = await check(a.orbit);
    assert.equal(now.turn.includes("carol"), false);
    assert.deepEqual(now.seats[0]!.waiting, []);
  });
});

test("give-back releases a named-seat or group-seat reviewer from turn, waiting seats and the inbox", { tags: ["review.several", "review.give-back"] }, async t => {
  for (const [seed, groupSeat] of [[710, false], [711, true]] as const) {
    const { world, a, members, check } = await seating(t, seed);
    if (groupSeat) { group(members, "bob", ["qa"]); group(members, "carol", ["qa"]); }
    const seats = groupSeat ? [{ role: "QA", count: 1, group: "qa" }] : [{ role: "Development", count: 1, people: ["bob", "carol"] }];
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats }))).out;
    await world.finish(a.orbit.part("inbox").start());
    assert.equal((await world.finish(a.orbit.as({ person: "bob" }, "window").call(listWaiting, {}))).out.entries.some(one => one.item === sent.review), true);
    await world.finish(a.orbit.as({ person: "bob" }, "window").call(giveBackReview, { path: plan, note: "Away" }, { press: a.orbit.press() }));
    const bob = await check(a.orbit, "bob");
    assert.equal(bob.turn.includes("bob"), false);
    assert.equal(bob.seats.some(seat => seat.waiting.includes("bob")), false);
    assert.equal(bob.seats.some(seat => seat.filled.includes("bob")), false);
    assert.equal(bob.can.includes("approve"), false);
    assert.equal(bob.can.includes("send-back"), false);
    const inbox = (await world.finish(a.orbit.as({ person: "bob" }, "window").call(listWaiting, {}))).out;
    assert.equal(inbox.entries.some(one => one.item === sent.review), false);
    const listed = (await world.finish(a.orbit.as({ person: "bob" }, "window").call(listReviews, { person: "bob" }))).out;
    assert.equal(listed.reviews.some(one => one.review === sent.review), false);
  }
});

test("a departed member's approval fills no seat and approves nothing, in pure evaluation and with the roster", { tags: ["review.several", "review.people-decide"] }, async t => {
  const seat = { id: "s1", role: "Dev", count: 1, people: ["bob", "carol"] };
  const req: ReviewRequest = { id: "r1", round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by: "alice", agent: null, at: "2026-12-30T01:00:00.000Z" };
  const dec: ReviewDecision = { id: "d1", round: 1, kind: "approve", version: "v1", versionAt: 1, reason: "", by: "carol", at: "2026-12-30T02:00:00.000Z", supersedes: [] };
  const ev = evaluateReview({ requests: [req], decisions: [dec], seats: [seat] }, "v1", {
    team: { asked: [], enough: "one", asker: "alice", author: "alice", seats: [seat], left: person => person === "carol", qualified: one => one.people },
  });
  assert.equal(ev.state, "waiting");
  assert.deepEqual(ev.seats[0]?.filled, []);
  await t.test("roster named seat", async t => {
    const { world, a, members, check } = await seating(t, 712);
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "Dev", count: 1, people: ["bob", "carol"] }] }))).out;
    await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }));
    assert.equal((await check(a.orbit)).approved, true);
    members.find(one => one.key === "carol")!.left = true;
    const after = await check(a.orbit);
    assert.equal(after.state, "waiting");
    assert.equal(after.approved, false);
    assert.equal(after.seats[0]!.filled.includes("carol"), false);
    assert.equal(after.seats[0]!.waiting.includes("carol"), false);
  });
  await t.test("roster group seat", async t => {
    const { world, a, members, check } = await seating(t, 713);
    group(members, "carol", ["qa"]);
    const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "QA", count: 1, group: "qa" }] }))).out;
    await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }));
    assert.equal((await check(a.orbit)).approved, true);
    members.find(one => one.key === "carol")!.left = true;
    const after = await check(a.orbit);
    assert.equal(after.state, "waiting");
    assert.equal(after.approved, false);
    assert.equal(after.seats[0]!.filled.includes("carol"), false);
    assert.equal(after.seats[0]!.waiting.includes("carol"), false);
  });
});

test("a maintainer re-submitting on a running round leaves every round author out of reviewer seats", { tags: ["review.several", "review.people-decide"] }, async t => {
  const { world, a, openDevice, meet, members, check } = await seating(t, 714);
  group(members, "alice", ["qa"]);
  group(members, "carol", ["qa"]);
  const keeper = await openDevice("keeper", { [plan]: "# Plan\nDraft.\n" });
  keeper.orbit.setRole("maintainer");
  await meet(a, keeper);
  const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "QA", count: 1, group: "qa" }] }))).out;
  await meet(a, keeper);
  await assert.rejects(world.finish(a.orbit.me.call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() })), { code: "self-review" });
  world.now += 60_000;
  await world.finish(keeper.orbit.me.call(submitReview, { path: plan, note: "Maintainer nudge" }, { press: keeper.orbit.press() }));
  await meet(a, keeper);
  const now = await check(a.orbit);
  assert.equal(now.turn.includes("alice"), false);
  assert.deepEqual(now.turn, ["carol"]);
  await assert.rejects(world.finish(a.orbit.me.call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() })), { code: "self-review" });
  assert.equal((await check(a.orbit)).approved, false);
});

test("approve and send-back outputs report the same seat state as review.check", { tags: ["review.several", "review.approve"] }, async t => {
  const { world, a, check } = await seating(t, 715);
  const sent = (await world.finish(a.orbit.me.call(submitReview, { path: plan, seats: [{ role: "Dev", count: 1, people: ["bob"] }, { role: "Maint", count: 1, people: ["carol"] }] }))).out;
  const first = (await world.finish(a.orbit.as({ person: "bob" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }))).out;
  assert.equal(first.state, "waiting");
  assert.equal((await check(a.orbit)).state, "waiting");
  const second = (await world.finish(a.orbit.as({ person: "carol" }, "window").call(approveReview, { path: plan, version: sent.version }, { press: a.orbit.press() }))).out;
  assert.equal(second.state, "approved");
  assert.equal((await check(a.orbit)).state, "approved");
  const otherSent = (await world.finish(a.orbit.me.call(submitReview, { path: other, seats: [{ role: "Dev", count: 1, people: ["bob"] }, { role: "Maint", count: 1, people: ["carol"] }] }))).out;
  const back = (await world.finish(a.orbit.as({ person: "bob" }, "window").call(sendBackReview, { path: other, version: otherSent.version, reason: "Fix" }, { press: a.orbit.press() }))).out;
  assert.equal(back.state, "sent-back");
  assert.equal((await check(a.orbit, undefined, other)).state, "sent-back");
});

test("the store rule refuses seat edits after an answer on a maintainer or group seat", { tags: ["review.several", "review.people-decide"] }, () => {
  const st = (person: string): Stamp => ({ act: "a.1", n: 1, by: { person }, device: person }) as Stamp;
  const act = (person: string): AccessActor => ({ person, device: person, maintains: false, solo: false, now: 1000, restores: false });
  const ask: ReviewRequest = { id: "r1", round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by: "alice", agent: null, at: "2026-12-29T01:00:00.000Z" };
  const dec = (by: string, id: string): ReviewDecision => ({ id, round: 1, kind: "approve", version: "v1", versionAt: 1, reason: "", by, at: "2026-12-29T02:00:00.000Z", supersedes: [] });
  const row = (seats: readonly ReviewSeat[], decisions: readonly ReviewDecision[]) => ({
    review: "review:1", file: "file:1", requests: [ask], decisions, asked: [], enough: "one", seats, rule: "seats-v1", due: null,
    $: { of: reviews.id, revision: "r1", made: st("alice"), last: st("alice"), private: false, open: [] },
  }) as unknown as Review;
  const change = (before: Review, field: "seats", next: readonly never[], history: Record<string, Stamp>) => ({
    key: before.review, is: "change", field, old: before[field], new: next, before,
    wrote: (f: keyof typeof reviews.fields, m?: string) => history[m ? f + ":" + m : f] ?? (f === "requests" && m === "r1" ? st("alice") : null), other: () => null,
  }) as unknown as RecordChange<typeof reviews>;
  const keeperSeat = row([{ id: "m", role: "M", count: 1, people: [], maintainers: true }], [dec("keeper", "d-keeper")]);
  const keeperEdit = mayChangeReview(change(keeperSeat, "seats", [{ id: "m", role: "M", count: 1, people: ["bob"] }] as never, { ["decisions:d-keeper"]: st("keeper") }), act("alice"));
  assert.equal(keeperEdit.yes, false);
  assert.equal(keeperEdit.yes ? null : keeperEdit.code, "answered");
  const groupSeat = row([{ id: "q", role: "QA", count: 1, people: [], group: "qa" }], [dec("carol", "d-carol")]);
  const groupEdit = mayChangeReview(change(groupSeat, "seats", [{ id: "q", role: "QA", count: 1, people: ["bob"] }] as never, { ["decisions:d-carol"]: st("carol") }), act("alice"));
  assert.equal(groupEdit.yes, false);
  assert.equal(groupEdit.yes ? null : groupEdit.code, "answered");
});

test("seats sentence shows absent approvals for partial multi-person seats in English and Chinese", { tags: ["review.several", "review.line"] }, () => {
  const looker = { me: "alice", nameOf: (person: string) => ({ zh: person, en: person[0]!.toUpperCase() + person.slice(1) }) };
  assert.deepEqual(seatsSentence([{ id: "dev", role: "Dev", count: 2, filled: ["bob"], waiting: ["carol"] }], looker), { zh: "Dev 1/2：bob 已通过；等待 carol", en: "Dev 1/2: approved by Bob; waiting for Carol" });
  assert.deepEqual(seatsSentence([{ id: "dev", role: "Dev", count: 2, filled: ["bob"], waiting: [] }], looker), { zh: "Dev 1/2：bob 已通过", en: "Dev 1/2: approved by Bob" });
  assert.deepEqual(seatsSentence([{ id: "dev", role: "Dev", count: 1, filled: ["bob"], waiting: [] }], looker), { zh: "Dev：bob 已通过", en: "Dev: approved by Bob" });
  assert.deepEqual(seatsSentence([{ id: "dev", role: "Dev", count: 1, filled: [], waiting: ["bob", "carol"] }], looker), { zh: "Dev：等待 bob、carol", en: "Dev: waiting for Bob and Carol" });
  assert.equal(seatsSentence([], looker), null);
});
