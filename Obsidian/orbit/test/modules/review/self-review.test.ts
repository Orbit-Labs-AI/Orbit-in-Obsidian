import assert from "node:assert/strict";
import { test } from "node:test";
import type { Actor as AccessActor, RecordChange } from "../../../src/contracts/access.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import {
  approveReview, reviews, submitReview, updateReview, type Review, type ReviewDecision, type ReviewRequest,
} from "../../../src/contracts/review.ts";
import { updateSettings, type Stamp } from "../../../src/kernel/index.ts";
import { mayDo } from "../../../src/modules/review/rights.ts";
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
