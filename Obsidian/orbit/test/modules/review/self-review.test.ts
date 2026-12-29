import assert from "node:assert/strict";
import { test } from "node:test";
import type { Actor as AccessActor, RecordChange } from "../../../src/contracts/access.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import {
  approveReview, checkReview, evaluateReview, reopenReview, reviews, reviseReview, sendBackReview, submitReview, updateReview,
  type Review, type ReviewDecision, type ReviewRequest, type ReviewTeam,
} from "../../../src/contracts/review.ts";
import { updateSettings, type Day, type Stamp } from "../../../src/kernel/index.ts";
import { mayDo } from "../../../src/modules/review/rights.ts";
import { toldOf } from "../../../src/modules/review/told.ts";
import { mayChangeReview } from "../../../src/modules/review/rule.ts";
import { desk } from "./desk.ts";
import { teamDesk } from "./crew.ts";

test("team submission refuses unnamed agent reviewers and self-review, while solo keeps both", { tags: ["review.request", "review.people-decide"] }, async t => {
  const crew = await teamDesk(t, 311);
  const { world } = crew, { orbit } = await crew.openDevice("alice", { "a.md": "# A\n", "b.md": "# B\n", "c.md": "# C\n" });
  orbit.setRole("maintainer");
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const agent = orbit.as({ person: "alice", agent: { id: "alphaino" } }, "agent");

  await assert.rejects(world.finish(orbit.me.call(submitReview, { path: "a.md", people: ["alice"] })), { code: "self-review" });
  await assert.rejects(world.finish(agent.call(submitReview, { path: "b.md" })), { code: "nobody-asked" });

  const ok = (await world.finish(orbit.me.call(submitReview, { path: "c.md", people: ["bob"] }))).out;
  assert.equal(ok.state, "waiting");
  await assert.rejects(world.finish(orbit.me.call(updateReview, { path: "c.md", people: { add: ["alice"] } })), { code: "self-review" });

  const solo = await desk(312);
  try {
    const submitted = (await solo.a.agentCall(submitReview, { path: "Notes/Plan.md" })).out;
    const approved = (await solo.a.call(approveReview, { path: "Notes/Plan.md", version: submitted.version })).out;
    assert.equal(approved.state, "approved");
  } finally {
    await solo.a.device.close();
  }
});

test("mayDo and the store guard refuse a team asker's approve or send-back verdict and self-addition to asked", { tags: ["review.approve", "review.people-decide"] }, () => {
  const review = {
    state: "waiting" as const,
    people: [
      { person: "alice", is: "waiting" as const, decision: null },
      { person: "bob", is: "waiting" as const, decision: null },
    ],
  };
  const canAlice = mayDo({ person: "alice", solo: false, maintains: false, writes: true }, review, "alice");
  assert.ok(!canAlice.includes("approve") && !canAlice.includes("send-back"));
  assert.ok(canAlice.includes("withdraw"));
  const canBob = mayDo({ person: "bob", solo: false, maintains: false, writes: true }, review, "alice");
  assert.ok(canBob.includes("approve") && canBob.includes("send-back"));
  const soloCan = mayDo({ person: "alice", solo: true, maintains: true, writes: true }, review, "alice");
  assert.ok(soloCan.includes("approve") && soloCan.includes("send-back"));

  const st = (person: string): Stamp => ({ act: "a.1", n: 1, by: { person }, device: person }) as Stamp;
  const act = (person: string): AccessActor => ({ person, device: person, maintains: false, solo: false, now: 1000, restores: false });
  const askReq: ReviewRequest = { id: "ask-1", round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by: "alice", agent: null, at: "2026-12-29T01:00:00.000Z" };
  const bobDec: ReviewDecision = { id: "dec-bob", round: 1, kind: "approve", version: "v1", versionAt: 1, reason: "", by: "bob", at: "2026-12-29T02:00:00.000Z", supersedes: [] };
  const baseRow = {
    review: "review:1", file: "file:1", requests: [askReq], decisions: [], asked: ["bob"], enough: "one", due: null,
    $: { of: reviews.id, revision: "r1", made: st("alice"), last: st("alice"), private: false, open: [] },
  } as unknown as Review;
  const writers: Record<string, Stamp> = { [`requests:${askReq.id}`]: st("alice"), "asked:bob": st("alice") };
  const change = (field: "decisions" | "asked", next: readonly unknown[]): RecordChange<typeof reviews> => ({
    key: baseRow.review, is: "change", field, old: baseRow[field], new: next, before: baseRow,
    wrote: (f: keyof typeof reviews.fields, m?: string) => writers[m ? `${f}:${m}` : f] ?? null, other: () => null,
  } as unknown as RecordChange<typeof reviews>);

  const aliceDec = { ...bobDec, id: "dec-alice", by: "alice" };
  const selfVerdict = mayChangeReview(change("decisions", [aliceDec]), act("alice"));
  assert.equal(selfVerdict.yes, false);
  assert.equal(selfVerdict.yes ? null : selfVerdict.code, "self-review");
  assert.equal(mayChangeReview(change("decisions", [bobDec]), act("bob")).yes, true);

  const selfAsked = mayChangeReview(change("asked", ["bob", "alice"]), act("alice"));
  assert.equal(selfAsked.yes, false);
  assert.equal(selfAsked.yes ? null : selfAsked.code, "self-review");
});

test("reopen and revise rounds never wait on their own asker and name nobody left when only the asker remains", { tags: ["review.request", "review.approve"] }, async t => {
  const crew = await teamDesk(t, 411);
  const { world, hub } = crew, a = await crew.openDevice("alice", { "r1.md": "# R1\n", "rev.md": "# Rev\n" }), b = await crew.openDevice("bob", { "r1.md": "# R1\n", "rev.md": "# Rev\n" });
  a.orbit.setRole("maintainer");
  await world.finish(a.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  b.orbit.setRole("maintainer");
  const meet = async () => {
    for (const side of [a.dev, b.dev, a.dev, b.dev]) await world.finish(hub.meet(side, "sync"));
    await world.run();
  };
  await meet();

  const r1 = (await world.finish(a.orbit.me.call(submitReview, { path: "r1.md", people: ["bob"] }))).out;
  await meet();
  await world.finish(b.orbit.me.call(approveReview, { path: "r1.md", version: r1.version }, { press: b.orbit.press() }));
  await meet();
  assert.equal((await world.finish(a.orbit.me.call(checkReview, { path: "r1.md" }))).out.state, "approved");

  await assert.rejects(world.finish(b.orbit.me.call(reopenReview, { path: "r1.md" }, { press: b.orbit.press() })), { code: "self-review" });
  await world.finish(b.orbit.me.call(reopenReview, { path: "r1.md", people: ["carol"] }, { press: b.orbit.press() }));
  await meet();
  const reopened = (await world.finish(a.orbit.me.call(checkReview, { path: "r1.md" }))).out;
  assert.deepEqual(reopened.turn, ["carol"]);
  assert.deepEqual(reopened.people.map(one => one.person), ["carol"]);

  const rev = (await world.finish(a.orbit.me.call(submitReview, { path: "rev.md", people: ["bob"] }))).out;
  await meet();
  await world.finish(b.orbit.me.call(sendBackReview, { path: "rev.md", version: rev.version, reason: "Fix intro" }, { press: b.orbit.press() }));
  b.vault.seed("rev.md", "# Rev\nCorrected\n");
  await world.finish(b.orbit.me.call(reviseReview, { path: "rev.md", note: "Corrected intro" }, { press: b.orbit.press() }));
  const revised = (await world.finish(b.orbit.me.call(checkReview, { path: "rev.md" }))).out;
  assert.deepEqual(revised.turn, ["bob"]);
  assert.ok(!revised.can.includes("approve"));
  const looker = { me: "bob", solo: false, today: "2026-12-30" as Day, nameOf: (p: string) => ({ zh: p, en: p }), agentOf: (p: string) => ({ zh: p, en: p }) };
  assert.deepEqual(toldOf(revised, looker)?.words, { zh: "没有人可以审阅了，请另请一位。", en: "Nobody is left to review this. Ask somebody else." });
});

test("evaluateReview leaves an unanswered team asker out of people and missing but keeps stored decisions counting", { tags: ["review.approve", "review.people-decide"] }, () => {
  const request = (by: string): ReviewRequest => ({ id: "req-" + by, round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by, agent: null, at: "2026-12-30T10:00:00.000Z" });
  const approve = (by: string, id: string): ReviewDecision => ({ id, round: 1, kind: "approve", version: "v1", versionAt: 1, reason: "", by, at: "2026-12-30T10:05:00.000Z", supersedes: [] });
  const team: ReviewTeam = { asked: ["alice", "bob"], enough: "every", asker: "alice" };
  const afterBob = evaluateReview({ requests: [request("alice")], decisions: [approve("bob", "d-bob")] }, "v1", { team });
  assert.equal(afterBob.state, "approved");
  assert.equal(afterBob.approvedVersion, "v1");
  assert.deepEqual(afterBob.people.map(one => one.person), ["bob"]);
  assert.deepEqual(afterBob.turn, []);

  const withAskerDecision = evaluateReview({ requests: [request("alice")], decisions: [approve("bob", "d-bob"), approve("alice", "d-alice")] }, "v1", { team });
  assert.equal(withAskerDecision.state, "approved");
  assert.ok(withAskerDecision.people.some(one => one.person === "alice" && one.is === "approved"));
});

test("a maintainer who did not ask can add himself as reviewer and approve", { tags: ["review.new-reviewer", "review.approve"] }, async t => {
  const crew = await teamDesk(t, 412);
  const { world, hub } = crew, first = await crew.openDevice("alice", { "m.md": "# M\n" }), second = await crew.openDevice("bob", { "m.md": "# M\n" });
  first.orbit.setRole("maintainer");
  await world.finish(first.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  second.orbit.setRole("maintainer");
  const meet = async () => {
    for (const side of [first.dev, second.dev, first.dev, second.dev]) await world.finish(hub.meet(side, "sync"));
    await world.run();
  };
  await meet();
  const { version } = (await world.finish(first.orbit.me.call(submitReview, { path: "m.md", people: ["carol"] }))).out;
  await meet();
  await world.finish(second.orbit.me.call(updateReview, { path: "m.md", people: { add: ["bob"] } }, { press: second.orbit.press() }));
  await world.finish(second.orbit.me.call(approveReview, { path: "m.md", version }, { press: second.orbit.press() }));
  assert.equal((await world.finish(second.orbit.me.call(checkReview, { path: "m.md" }))).out.approved, true);
});
