import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Actor as AccessActor, RecordChange } from "../../../src/contracts/access.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import {
  approveReview, checkReview, evaluateReview, oldReviewWriter, reopenReview, reviews, reviseReview, sendBackReview, submitReview, updateReview, versionOf, withdrawReview,
  type Review, type ReviewDecision, type ReviewRequest, type ReviewTeam,
} from "../../../src/contracts/review.ts";
import { undo, updateSettings, type Day, type Orbit, type Stamp } from "../../../src/kernel/index.ts";
import { buildReviewerOptions } from "../../../src/modules/review/ask-dialog.ts";
import { domHost } from "../../ui/dom-host.ts";
import { mayDo } from "../../../src/modules/review/rights.ts";
import { toldOf } from "../../../src/modules/review/told.ts";
import { mayChangeReview } from "../../../src/modules/review/rule.ts";
import { desk } from "./desk.ts";
import { teamDesk } from "./crew.ts";

const sharedPath = "Notes/Plan.md", sharedBody = "# Plan\nFirst draft.\n";

async function reviewCrew(t: TestContext, seed: number, notes: Record<string, string> = { [sharedPath]: sharedBody }) {
  const crew = await teamDesk(t, seed), { world, hub, openDevice, members } = crew;
  const a = await openDevice("alice", notes);
  a.orbit.setRole("maintainer");
  await world.finish(a.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const meet = async (...devices: (typeof a)[]) => {
    for (const d of [...devices, ...devices]) await world.finish(hub.meet(d.dev, "git"));
  };
  const as = (orbit: Orbit, person: string) => orbit.as({ person }, "window");
  const check = async (orbit: Orbit, person?: string) =>
    (await world.finish((person ? as(orbit, person) : orbit.me).call(checkReview, { path: sharedPath }))).out;
  return { ...crew, a, meet, as, check, members };
}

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

test("a non-maintainer reviewer can reopen by naming another member", { tags: ["review.request", "review.approve"] }, async t => {
  const { world, a, as, check } = await reviewCrew(t, 503);
  const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: sharedPath, people: ["bob"] }))).out;
  await world.finish(as(a.orbit, "bob").call(approveReview, { path: sharedPath, version }, { press: a.orbit.press() }));
  assert.equal((await check(a.orbit)).approved, true);

  await assert.rejects(world.finish(as(a.orbit, "bob").call(reopenReview, { path: sharedPath }, { press: a.orbit.press() })), { code: "self-review" });
  await world.finish(as(a.orbit, "bob").call(reopenReview, { path: sharedPath, people: ["carol"] }, { press: a.orbit.press() }));
  const r2 = await check(a.orbit, "bob");
  assert.deepEqual(r2.turn, ["carol"]);
  assert.equal(r2.can.includes("approve"), false);
});

test("reopening or resubmitting refuses the original author while the record rule blocks the new asker self-adding", { tags: ["review.request", "review.approve"] }, async t => {
  const { world, a, as, check } = await reviewCrew(t, 508);
  const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: sharedPath, people: ["bob"] }))).out;
  await world.finish(as(a.orbit, "bob").call(approveReview, { path: sharedPath, version }, { press: a.orbit.press() }));
  assert.equal((await check(a.orbit)).state, "approved");

  await assert.rejects(world.finish(as(a.orbit, "bob").call(reopenReview, { path: sharedPath, people: ["alice"] }, { press: a.orbit.press() })), { code: "self-review" });
  await world.finish(as(a.orbit, "bob").call(reopenReview, { path: sharedPath, people: ["carol"] }, { press: a.orbit.press() }));
  const reopened = await check(a.orbit, "bob");
  assert.equal(reopened.state, "waiting");
  assert.deepEqual(reopened.turn, ["carol"]);
  assert.equal(reopened.askedBy?.person, "bob");

  await world.finish(as(a.orbit, "bob").call(withdrawReview, { path: sharedPath }, { press: a.orbit.press() }));
  assert.equal((await check(a.orbit)).state, "withdrawn");
  await assert.rejects(world.finish(as(a.orbit, "bob").call(submitReview, { path: sharedPath, people: ["alice"] }, { press: a.orbit.press() })), { code: "self-review" });
  await world.finish(as(a.orbit, "bob").call(submitReview, { path: sharedPath, people: ["carol"] }, { press: a.orbit.press() }));
  const fresh = await check(a.orbit, "bob");
  assert.equal(fresh.state, "waiting");
  assert.deepEqual(fresh.turn, ["carol"]);

  const st = (person: string, act: string): Stamp => ({ act, n: 1, by: { person }, device: person }) as Stamp;
  const act = (person: string): AccessActor => ({ person, device: "dev", maintains: false, solo: false, now: 1000, restores: false });
  const aliceAsk: ReviewRequest = { id: "ask-alice", round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by: "alice", agent: null, at: "2026-12-29T01:00:00.000Z" };
  const carolDec: ReviewDecision = { id: "dec-carol", round: 1, kind: "approve", version: "v1", versionAt: 1, reason: "", by: "carol", at: "2026-12-29T01:30:00.000Z", supersedes: [] };
  const reopenBob: ReviewRequest = { id: "reopen-bob", round: 2, kind: "reopen", version: "v1", versionAt: 2, note: "", by: "bob", agent: null, at: "2026-12-29T03:00:00.000Z" };
  const approvedRow = {
    review: "review:r1", file: "file:r1", requests: [aliceAsk], decisions: [carolDec], asked: ["carol"], enough: "one", due: null,
    $: { of: reviews.id, revision: "r1", made: st("alice", "m1"), last: st("carol", "m2"), private: false, open: [] },
  } as unknown as Review;
  const reopenChange = {
    key: approvedRow.review, is: "change", field: "asked", old: ["carol"], new: ["carol", "bob"], before: approvedRow,
    after: { asked: ["carol", "bob"], requests: [aliceAsk, reopenBob] },
    batch: [{ in: reviews.id, id: approvedRow.review, set: { [`requests/${reopenBob.id}`]: reopenBob, "asked/bob": "bob" } }],
    wrote: (field: string, member?: string) => member === reopenBob.id || field === "requests" ? st("bob", "w-rb") : st("carol", "w-c"),
    other: () => null,
  } as unknown as RecordChange<typeof reviews>;
  const selfAdd = mayChangeReview(reopenChange, act("bob"));
  assert.equal(selfAdd.yes, false);
  assert.equal(selfAdd.yes ? null : selfAdd.code, "self-review");
});

test("the record rule merges same-file peer rows even when a tx batch touches only one concurrent row", { tags: ["review.approve", "review.people-decide"] }, () => {
  const st = (person: string, act: string): Stamp => ({ act, n: 1, by: { person }, device: person }) as Stamp;
  const aliceReq: ReviewRequest = { id: "req-a", round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by: "alice", agent: null, at: "2026-12-29T01:00:00.000Z" };
  const bobReq: ReviewRequest = { id: "req-b", round: 1, kind: "submit", version: "v1", versionAt: 1, note: "", by: "bob", agent: null, at: "2026-12-29T02:00:00.000Z" };
  const rowA = {
    review: "review:a", file: "file:shared", requests: [aliceReq], decisions: [], asked: ["bob"], enough: "one", due: null,
    $: { of: reviews.id, revision: "ra", made: st("alice", "m1"), last: st("alice", "m1"), private: false, open: [] },
  } as unknown as Review;
  const rowB = {
    review: "review:b", file: "file:shared", requests: [bobReq], decisions: [], asked: ["alice"], enough: "one", due: null,
    $: { of: reviews.id, revision: "rb", made: st("bob", "m2"), last: st("bob", "m2"), private: false, open: [] },
  } as unknown as Review;
  const bobDec: ReviewDecision = { id: "dec-bob", round: 1, kind: "approve", version: "v1", versionAt: 1, reason: "", by: "bob", at: "2026-12-29T02:30:00.000Z", supersedes: [] };
  const peer = (row: Review, owner: string) => ({
    key: row.review, before: row,
    wrote: (field: string, member?: string) => field === "decisions" && member === bobDec.id ? st("bob", "wd") : st(owner, "wr-" + row.review),
  });
  const change = {
    key: rowA.review, is: "change", field: "decisions", old: [], new: [bobDec], before: rowA,
    after: { decisions: [bobDec] },
    batch: [{ in: reviews.id, id: rowA.review, set: { [`decisions/${bobDec.id}`]: bobDec } }],
    peers: [peer(rowA, "alice"), peer(rowB, "bob")],
    wrote: (field: string, member?: string) => field === "decisions" && member === bobDec.id ? st("bob", "wd") : st("alice", "wa"),
    other: () => null,
  } as unknown as RecordChange<typeof reviews>;
  const res = mayChangeReview(change, { person: "bob", device: "dev", maintains: false, solo: false, now: 1000, restores: false });
  assert.equal(res.yes, false);
  assert.equal(res.yes ? null : res.code, "self-review");
});

test("simultaneous cross-request gives non-asker approve and send-back in checkReview.can and ends approved", { tags: ["review.approve", "review.people-decide"] }, async t => {
  const { world, openDevice, a, meet } = await reviewCrew(t, 504), b = await openDevice("bob", { [sharedPath]: sharedBody });
  await meet(a, b);
  const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: sharedPath, people: ["bob"], enough: "every" as const }))).out;
  await world.finish(b.orbit.me.call(submitReview, { path: sharedPath, people: ["alice"], enough: "every" as const }));
  await meet(a, b);

  const checkPath = async (orbit: Orbit) => (await world.finish(orbit.me.call(checkReview, { path: sharedPath }))).out;
  const aView = await checkPath(a.orbit), bView = await checkPath(b.orbit), askerId = aView.askedBy!.person;
  assert.equal(bView.askedBy!.person, askerId);
  const askerDev = askerId === "alice" ? a : b, reviewerDev = askerId === "alice" ? b : a;
  const askerView = askerId === "alice" ? aView : bView, reviewerView = askerId === "alice" ? bView : aView;
  assert.equal(askerView.can.includes("approve"), false);
  assert.equal(askerView.can.includes("send-back"), false);
  assert.ok(reviewerView.can.includes("approve") && reviewerView.can.includes("send-back"));
  assert.equal(reviewerView.turn.includes(askerId === "alice" ? "bob" : "alice"), true);

  await assert.rejects(world.finish(askerDev.orbit.me.call(approveReview, { path: sharedPath, version }, { press: askerDev.orbit.press() })));
  await world.finish(reviewerDev.orbit.me.call(approveReview, { path: sharedPath, version }, { press: reviewerDev.orbit.press() }));
  await meet(a, b);
  assert.equal((await checkPath(a.orbit)).approved, true);
});

test("removing the last non-asker reviewer and naming asker on reopen both refuse self-review", { tags: ["review.request", "review.new-reviewer"] }, async t => {
  {
    const { world, openDevice, a, meet, as, check } = await reviewCrew(t, 505), keeper = await openDevice("keeper", { [sharedPath]: sharedBody });
    keeper.orbit.setRole("maintainer");
    await meet(a, keeper);
    const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: sharedPath, people: ["keeper"] }))).out;
    await meet(a, keeper);
    await world.finish(keeper.orbit.me.call(approveReview, { path: sharedPath, version }, { press: keeper.orbit.press() }));
    await meet(a, keeper);
    await world.finish(keeper.orbit.me.call(reopenReview, { path: sharedPath, people: ["carol"] }, { press: keeper.orbit.press() }));
    await assert.rejects(
      world.finish(keeper.orbit.me.call(updateReview, { path: sharedPath, people: { remove: ["carol"] } }, { press: keeper.orbit.press() })),
      { code: /^(?:nobody-asked|self-review)$/ },
    );
    await world.finish(as(keeper.orbit, "carol").call(sendBackReview, { path: sharedPath, version, reason: "Fix" }, { press: keeper.orbit.press() }));
    assert.equal((await check(keeper.orbit)).state, "sent-back");
  }
  {
    const { world, openDevice, a, meet, as } = await reviewCrew(t, 506), keeper = await openDevice("keeper", { [sharedPath]: sharedBody });
    keeper.orbit.setRole("maintainer");
    await meet(a, keeper);
    const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: sharedPath, people: ["carol"] }))).out;
    await world.finish(as(a.orbit, "carol").call(approveReview, { path: sharedPath, version }, { press: a.orbit.press() }));
    await meet(a, keeper);
    await assert.rejects(
      world.finish(keeper.orbit.me.call(reopenReview, { path: sharedPath, people: ["keeper", "carol"] }, { press: keeper.orbit.press() })),
      { code: "self-review" },
    );
  }
});

test("ask dialog reopen passes chosen reviewers to reopenReview in one call and options omit refused people", { tags: ["review.ask", "review.reopen"] }, async t => {
  const optionsList = buildReviewerOptions([
    { key: "alice", name: "Alice", ids: ["alice"], also: [], left: false },
    { key: "bob", name: "Bob", ids: ["bob"], also: [], left: false },
  ], [], new Set<string>(), "alice", "alice");
  assert.equal(optionsList.some(o => o.id === "alice"), false);

  const { world, openDevice, a, meet, check } = await reviewCrew(t, 507), keeper = await openDevice("keeper", { [sharedPath]: sharedBody });
  keeper.orbit.setRole("maintainer");
  await meet(a, keeper);
  const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: sharedPath, people: ["keeper"] }))).out;
  await meet(a, keeper);
  await world.finish(keeper.orbit.me.call(approveReview, { path: sharedPath, version }, { press: keeper.orbit.press() }));
  await meet(a, keeper);

  const env = domHost();
  const el = env.dom.document.createElement("div") as unknown as HTMLElement;
  env.dom.document.body.appendChild(el as unknown as Node);
  const stop = new AbortController();
  const stay = keeper.orbit.stay(keeper.orbit.me, stop.signal);
  const draw = keeper.orbit.part("review").living?.handlers.gives?.["review.ask"];
  assert.ok(typeof draw === "function");
  let closed = false;
  (draw as (s: unknown, st: unknown) => void)({ el, signal: stop.signal, input: { path: sharedPath, people: ["carol"] }, title() {}, close() { closed = true; }, pressed: () => keeper.orbit.press(), host: env.host }, stay);
  t.after(() => { stop.abort(); el.remove(); env.dispose(); });
  for (let i = 0; i < 4; i++) { await world.run(); await new Promise(r => setTimeout(r, 5)); env.flushFrames(); }
  const submitBtn = [...el.querySelectorAll("button")].find(b => /Ask|再次|审阅/i.test(b.textContent ?? "") && !b.className.includes("picker"));
  assert.ok(submitBtn);
  submitBtn.click();
  for (let i = 0; i < 5; i++) { await world.run(); await new Promise(r => setTimeout(r, 5)); env.flushFrames(); }

  const after = await check(keeper.orbit);
  assert.equal(closed, true);
  assert.equal(after.state, "waiting");
  assert.deepEqual(after.turn, ["carol"]);
});

test("a departed asker does not turn an assigned maintainer-reviewer into the asker", { tags: ["review.approve"] }, async t => {
  const { world, openDevice, a, meet, check, members } = await reviewCrew(t, 508), keeper = await openDevice("keeper", { [sharedPath]: sharedBody });
  keeper.orbit.setRole("maintainer");
  await meet(a, keeper);
  const { version } = (await world.finish(a.orbit.me.call(submitReview, { path: sharedPath, people: ["keeper"] }))).out;
  await meet(a, keeper);
  members.find(m => m.key === "alice")!.left = true;
  const view = await check(keeper.orbit);
  assert.equal(view.can.includes("approve"), true);
  await world.finish(keeper.orbit.me.call(approveReview, { path: sharedPath, version }, { press: keeper.orbit.press() }));
  assert.equal((await check(keeper.orbit)).approved, true);
});

test("imported team approvals count in checkReview once maintainer import is allowed", { tags: ["review.legacy"] }, async t => {
  const { world, openDevice, a, meet, check } = await reviewCrew(t, 509), bobDev = await openDevice("bob", { [sharedPath]: sharedBody });
  await meet(a, bobDev);
  const { out: { file } } = await world.finish(a.orbit.me.call(ensureFile, { path: sharedPath }));
  const req: ReviewRequest = { id: "old-req-1", round: 1, kind: "submit", version: "", versionAt: 0, note: "", by: "alice", agent: null, at: "2026-09-01T00:00:00.000Z" };
  const dec: ReviewDecision = { id: "old-dec-1", round: 1, kind: "approve", version: "", versionAt: 0, reason: "", by: "alice", at: "2026-09-01T01:00:00.000Z", supersedes: [] };
  const res = (await world.finish(a.orbit.me.call(oldReviewWriter.team, {
    key: `review:${file.slice(5)}`,
    record: { from: "team:review", place: sharedPath, at: "2026-09-01T01:00:00.000Z", by: { person: "alice" }, values: { file, requests: [req], decisions: [dec], asked: ["alice"], enough: "one" } },
  }, { press: a.orbit.press() }))).out;
  assert.equal(res, "taken");
  await meet(a, bobDev);
  const onBob = await check(bobDev.orbit);
  assert.equal(onBob.state, "approved");
  assert.equal(onBob.people.find(p => p.person === "alice")?.is, "approved");
});

test("pre-existing stored self-approval counts across sync and solo undo restores approval", { tags: ["review.approve", "review.people-decide"] }, async t => {
  const { world, openDevice, a, meet, check } = await reviewCrew(t, 510), bobDev = await openDevice("bob", { [sharedPath]: sharedBody });
  await meet(a, bobDev);
  const { out: { file } } = await world.finish(a.orbit.me.call(ensureFile, { path: sharedPath }));
  const version = versionOf(sharedBody);
  const req: ReviewRequest = { id: "pre-req-1", round: 1, kind: "submit", version, versionAt: 1000, note: "", by: "alice", agent: null, at: "2026-12-20T00:00:00.000Z" };
  const dec: ReviewDecision = { id: "pre-dec-1", round: 1, kind: "approve", version, versionAt: 1000, reason: "", by: "alice", at: "2026-12-20T01:00:00.000Z", supersedes: [] };
  await world.finish(a.orbit.store.commit({
    by: { person: "alice" }, via: "window", op: "review.submit",
    do: [{
      in: reviews.id, id: `review:${file.slice(5)}`, made: true, seen: [],
      set: { file, [`requests/${req.id}`]: req, [`decisions/${dec.id}`]: dec, "asked/alice": true, enough: "every" },
    }],
  }));
  await meet(a, bobDev);
  const onBob = await check(bobDev.orbit);
  assert.equal(onBob.state, "approved");
  assert.equal(onBob.people.find(p => p.person === "alice")?.is, "approved");
  const ev = evaluateReview({ requests: [req], decisions: [dec] }, version, { team: { asked: ["alice"], enough: "every", asker: "alice" } });
  assert.equal(ev.state, "approved");

  const solo = await desk(511);
  try {
    const sub = (await solo.a.agentCall(submitReview, { path: "Notes/Plan.md" })).out;
    await solo.a.call(approveReview, { path: "Notes/Plan.md", version: sub.version });
    const { act } = await solo.a.call(sendBackReview, { path: "Notes/Plan.md", version: sub.version, reason: "check" });
    await solo.world.finish(solo.a.orbit.me.call(undo, { act }, { press: solo.a.orbit.press() }));
    assert.equal((await solo.a.call(checkReview, { path: "Notes/Plan.md" })).out.approved, true);
  } finally {
    await solo.a.device.close();
  }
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
