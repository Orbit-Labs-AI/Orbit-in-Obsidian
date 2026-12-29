import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approveReview, checkReview, compareDecisions, evaluateReview, listReviews, reopenReview,
  reviewKeyOf, reviews, reviseReview, sendBackReview, submitReview, versionOf,
  type ReviewDecision, type ReviewKey,
} from "../../../src/contracts/review.ts";
import { items, type ItemCode, type ItemNow, type Row } from "../../../src/contracts/detail.ts";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { documentModule, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { countWaiting, inboxModule, listWaiting, updateEntries, waiting as waitingPoint, type WaitingSource } from "../../../src/contracts/inbox.ts";
import {
  contract, files, filesChanged, implement, offer, undo,
  type FileChange, type Module, type Operation, type Options, type Stay,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import type { Actor as AccessActor, RecordChange } from "../../../src/contracts/access.ts";
import { mayChangeReview } from "../../../src/modules/review/rule.ts";
import { VaultFiles } from "../document/harness.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { only } from "../task/fixture.ts";

const bridgeContract = contract({
  id: "test-review-signals",
  fixed: true,
  name: { en: "Review test host signals", zh: "审阅测试宿主信号" },
  what: { en: "Emits filesChanged signals in review tests.", zh: "在审阅测试中发出文件变更信号。" },
});

async function desk(seed = 51) {
  const world = new World(seed), hub = new Hub(world);
  const open = async (existing?: { readonly device: Device; readonly vault: VaultFiles }, seedFiles: Record<string, string> = {}) => {
    let emitChange: ((change: FileChange) => void) | undefined;
    const vault = existing?.vault ?? new VaultFiles(() => world.now, change => emitChange?.(change));
    if (!existing) for (const [path, text] of Object.entries(seedFiles)) vault.seed(path, text, 1000);
    const bridge: Module = {
      of: bridgeContract,
      load: async () => ({
        default: implement(bridgeContract, context => {
          emitChange = change => { if (!context.signal.aborted) context.emit(filesChanged, change); };
          return {};
        }),
      }),
    };
    let device = existing?.device;
    if (!device) {
      device = new Device(world, [...modules, bridge], "me");
      const baseSetup = device.setup.bind(device);
      device.setup = () => {
        const s = baseSetup();
        return { ...s, services: [...(s.services ?? []), offer(files, vault.service)] };
      };
    }
    const orbit = await device.open(), { me } = orbit;
    await world.finish(orbit.part(bridgeContract.id).start());
    await world.finish(orbit.part(documentModule.id).start());
    await world.finish(orbit.part("review").start());
    let reg: FileRegister | undefined;
    me.items(fileRegister, all => { reg = all[0]?.code; });
    await world.run();
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(me.call(op, input, { press: orbit.press(), ...options }));
    const agent = orbit.as({ person: me.me, agent: { id: "alphaino" } }, "agent");
    const agentCall = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(agent.call(op, input, options));
    return { device, vault, orbit, me, agent, reg: () => reg, call, agentCall };
  };
  const a = await open(undefined, {
    "Notes/Plan.md": "---\ntitle: Plan\n---\n# Plan\nFirst draft.\n",
    "Notes/Spec.md": "# Spec\nOriginal spec.\n",
  });
  const meet = async (b: typeof a) => {
    for (const dev of [a.device, b.device, a.device, b.device]) {
      await world.finish(hub.meet(dev, "git"));
      await world.run();
    }
  };
  return { world, hub, a, open, meet };
}

test("pure ordering picks the newer version and prefers send-back on the exact same version", { tags: ["review.flow", "review.two-devices"] }, () => {
  const v1 = versionOf("draft 1"), v2 = versionOf("draft 2");
  const d = (over: Partial<ReviewDecision>): ReviewDecision => ({
    id: "d1", round: 1, kind: "approve", version: v1, versionAt: 1000, reason: "", by: "me", at: "2026-12-29T01:00:00.000Z", supersedes: [], ...over,
  });
  const oldApprove = d({ id: "a", kind: "approve", version: v1, versionAt: 1000 });
  const newSendBack = d({ id: "b", kind: "send-back", version: v2, versionAt: 2000, reason: "Fix intro" });
  assert.ok(compareDecisions(newSendBack, oldApprove, v2) < 0);

  const oldSendBack = d({ id: "a", kind: "send-back", version: v1, versionAt: 1000, reason: "Old issue" });
  const newApprove = d({ id: "b", kind: "approve", version: v2, versionAt: 2000 });
  const evNew = evaluateReview({ requests: [], decisions: [oldSendBack, newApprove] }, v2);
  assert.equal(evNew.state, "approved");
  assert.equal(evNew.holding?.id, "b");
  assert.deepEqual(evNew.others.map(x => x.id), ["a"]);

  const sameApprove = d({ id: "a", kind: "approve", version: v1, versionAt: 1000, at: "2026-12-29T02:00:00.000Z" });
  const sameSendBack = d({ id: "b", kind: "send-back", version: v1, versionAt: 1000, reason: "Needs chart", at: "2026-12-29T01:00:00.000Z" });
  const evSame = evaluateReview({ requests: [], decisions: [sameApprove, sameSendBack] }, v1);
  assert.equal(evSame.state, "sent-back");
  assert.equal(evSame.holding?.id, "b");
  assert.deepEqual(evSame.others.map(x => x.id), ["a"]);
});

test("agent submits, person sends back with reason, agent revises, person approves, external edit flags changed without Git", {
  tags: ["review.request", "review.changes", "review.revised", "review.approve", "review.check", "review.list", "review.in-order", "review.reopen"],
}, async () => {
  const { a, open } = await desk();
  const submitted = (await a.agentCall(submitReview, { path: "Notes/Plan.md", note: "Added rollout steps" })).out;
  assert.equal(submitted.state, "waiting");
  assert.equal(submitted.round, 1);

  const listed1 = (await a.agentCall(listReviews, { waitingOnly: true })).out;
  assert.equal(listed1.reviews.length, 1);
  assert.equal(listed1.reviews[0]!.state, "waiting");
  assert.equal(listed1.reviews[0]!.waiting, true);
  assert.equal(listed1.reviews[0]!.note, "Added rollout steps");

  await assert.rejects(a.call(sendBackReview, { path: "Notes/Plan.md", version: submitted.version, reason: "   " }), only("no-reason"));
  const sent = (await a.call(sendBackReview, { path: "Notes/Plan.md", version: submitted.version, reason: "Clarify timeline" })).out;
  assert.equal(sent.state, "sent-back");

  const checkedSent = (await a.agentCall(checkReview, { path: "Notes/Plan.md" })).out;
  assert.equal(checkedSent.approved, false);
  assert.equal(checkedSent.state, "sent-back");
  assert.equal(checkedSent.reason, "Clarify timeline");
  assert.equal(checkedSent.waiting, false);

  a.vault.edit("Notes/Plan.md", "---\ntitle: Plan\n---\n# Plan\nClarified timeline.\n", { is: "other" }, 2000);
  const revised = (await a.agentCall(reviseReview, { path: "Notes/Plan.md", note: "Timeline clarified" })).out;
  assert.equal(revised.state, "revised");
  assert.equal(revised.round, 2);
  const again = (await a.call(checkReview, { path: "Notes/Plan.md", withText: true })).out;
  assert.equal(again.answeredText, "---\ntitle: Plan\n---\n# Plan\nFirst draft.\n", "he compares with the text for which he asked for changes");
  assert.equal(again.approvedVersion, null);
  assert.deepEqual([again.people, again.turn, again.askedBy], [[], [], { person: a.me.me, agent: "alphaino" }]);
  assert.deepEqual(again.can, ["submit", "approve", "send-back", "withdraw"]);

  await assert.rejects(a.call(approveReview, { path: "Notes/Plan.md", version: submitted.version }), only("changed"));
  const approved = (await a.call(approveReview, { path: "Notes/Plan.md", version: revised.version })).out;
  assert.equal(approved.state, "approved");
  assert.equal(approved.round, 2);

  const checkedOk = (await a.call(checkReview, { path: "Notes/Plan.md", withText: true })).out;
  assert.equal(checkedOk.approved, true);
  assert.equal(checkedOk.state, "approved");
  assert.equal(checkedOk.answeredText, "---\ntitle: Plan\n---\n# Plan\nClarified timeline.\n");
  assert.equal(checkedOk.currentText, checkedOk.answeredText);

  a.vault.seed("Notes/Plan.md", "\uFEFF---\r\ntitle: Plan\r\n---\r\n# Plan\r\nClarified timeline.\r\n", 2500);
  assert.equal((await a.call(checkReview, { path: "Notes/Plan.md" })).out.approved, true, "Git on Windows writes other line ends, and nobody has changed the note");
  a.vault.seed("Notes/Plan.md", "---\ntitle: Plan\n---\n# Plan\nEdited outside Obsidian!\n", 3000);
  const checkedChanged = (await a.call(checkReview, { path: "Notes/Plan.md", withText: true })).out;
  assert.equal(checkedChanged.approved, false);
  assert.equal(checkedChanged.state, "changed");
  assert.equal(checkedChanged.waiting, true);
  assert.equal(checkedChanged.answeredText, "---\ntitle: Plan\n---\n# Plan\nClarified timeline.\n");
  assert.equal(checkedChanged.currentText, "---\ntitle: Plan\n---\n# Plan\nEdited outside Obsidian!\n");

  const reApproved = (await a.call(approveReview, { path: "Notes/Plan.md", version: checkedChanged.currentVersion! })).out;
  assert.equal(reApproved.state, "approved");
  assert.equal(reApproved.round, 2, "an answer begins no round");

  const reopened = (await a.call(reopenReview, { path: "Notes/Plan.md" })).out;
  assert.equal(reopened.state, "waiting");
  assert.equal(reopened.round, 3);
  await assert.rejects(a.call(reopenReview, { path: "Notes/Plan.md" }), only("not-approved"));

  await a.device.close();
  const b = await open({ device: a.device, vault: a.vault });
  const afterRestart = (await b.call(checkReview, { path: "Notes/Plan.md" })).out;
  assert.equal(afterRestart.state, "waiting");
  assert.equal(afterRestart.round, 3);
});

test("the line stands above a note as soon as Orbit has started, before anybody asks for a review", { tags: ["review.line"] }, async () => {
  const world = new World(52), device = new Device(world, modules, "me"), orbit = await device.open();
  orbit.me.items(startsWithOrbit, () => {});
  await world.run();
  assert.equal(orbit.part("review").state, "running");
});

test("whoever takes back his first answer or his request can give it again, for the same text, on every device", { tags: ["review.approve", "review.request", "review.what-changed", "review.two-devices"] }, async () => {
  const { a, open, meet, world } = await desk(), path = "Notes/Spec.md", checked = async (one: typeof a) => (await one.call(checkReview, { path, withText: true })).out;
  const version = versionOf("# Spec\nOriginal spec.\n");
  for (const [op, input, state] of [[approveReview, { path, version }, "approved"], [sendBackReview, { path, version, reason: "Name the source" }, "sent-back"], [submitReview, { path }, "waiting"]] as const) {
    const first = await a.call(op as typeof approveReview, input);
    await a.call(undo, { act: first.act! });
    assert.equal((await checked(a)).exists, false, "nothing of it is left");
    const again = await a.call(op as typeof approveReview, input);
    assert.equal(again.out.state, state);
    await a.call(undo, { act: again.act! });
  }
  const kept = await a.call(approveReview, { path, version });
  assert.equal((await checked(a)).state, "approved", "what was taken back stays taken back, and what came after it counts");
  assert.equal((await checked(a)).others.length, 0);
  const b = await open();
  b.vault.seed(path, "# Spec\nOriginal spec.\n", 1000);
  await meet(b);
  await world.run();
  assert.deepEqual([(await checked(b)).review, (await checked(b)).state], [kept.out.review, "approved"]);
  a.vault.edit(path, "# Spec\nAnother spec.\n");
  await world.run();
  assert.equal((await checked(a)).answeredText, "# Spec\nOriginal spec.\n", "its text is there to compare with");
});

test("final decisions require a person with a press; agents cannot approve, send back, reopen, undo or clear an approval", {
  tags: ["review.people-decide"],
}, async () => {
  const { a, world } = await desk();
  await a.agentCall(submitReview, { path: "Notes/Plan.md" });

  await assert.rejects(a.agentCall(approveReview, { path: "Notes/Plan.md" }, { press: a.orbit.press() }), only("person-only"));
  await assert.rejects(a.agentCall(sendBackReview, { path: "Notes/Plan.md", reason: "No" }, { press: a.orbit.press() }), only("person-only"));
  await assert.rejects(world.finish(a.me.call(approveReview, { path: "Notes/Plan.md" })), only("person-only"));
  await assert.rejects(world.finish(a.me.call(sendBackReview, { path: "Notes/Plan.md", reason: "No" })), only("person-only"));

  const { act: approveAct } = await a.call(approveReview, { path: "Notes/Plan.md", version: versionOf("---\ntitle: Plan\n---\n# Plan\nFirst draft.\n") });
  await assert.rejects(a.agentCall(reopenReview, { path: "Notes/Plan.md" }, { press: a.orbit.press() }), only("person-only"));
  await assert.rejects(world.finish(a.me.call(reopenReview, { path: "Notes/Plan.md" })), only("person-only"));
  await assert.rejects(a.agentCall(undo, { act: approveAct! }), only("person-only|forbidden"));
  await assert.rejects(a.agentCall(submitReview, { path: "Notes/Plan.md" }), only("already-approved"));

  a.vault.edit("Notes/Plan.md", "# Plan\nChanged by agent\n", { is: "other" }, 2500);
  const resubmitted = (await a.agentCall(submitReview, { path: "Notes/Plan.md", note: "Updated draft" })).out;
  assert.equal(resubmitted.state, "waiting");
  assert.equal(resubmitted.round, 2);

  const row = a.me.get(reviews, resubmitted.review)!;
  const agentActor: AccessActor = { person: a.me.me, agent: { id: "alphaino" }, device: "d1", maintains: true, solo: true, now: 3000, restores: false };
  const dummyChange = (field: "decisions" | "requests", next: unknown): RecordChange<typeof reviews> => ({
    key: row.review, is: "change", field, old: row[field], new: next, before: row,
    wrote: (f: keyof typeof reviews.fields, m?: string) => a.me.wrote(reviews, row.review, f, m), other: () => null,
  } as unknown as RecordChange<typeof reviews>);
  assert.equal(mayChangeReview(dummyChange("decisions", [...row.decisions, { id: "d-agent", round: 2, kind: "approve", version: resubmitted.version, versionAt: 2500, reason: "", by: a.me.me, at: "2026-12-29T10:00:00.000Z", supersedes: [] }]), agentActor).yes, false);
  assert.equal(mayChangeReview(dummyChange("requests", [...row.requests, { id: "r-agent", round: 2, kind: "submit", version: resubmitted.version, versionAt: 2500, note: "retry", by: a.me.me, agent: "alphaino", at: "2026-12-29T10:01:00.000Z" }]), agentActor).yes, true);
});

test("review follows renamed pages, preserves each review across name swaps, and never leaks to copies or deleted pages", {
  tags: ["review.follows-page", "review.check"],
}, async () => {
  const { a, world } = await desk();
  await a.agentCall(submitReview, { path: "Notes/Plan.md" });
  const planApproved = (await a.call(approveReview, { path: "Notes/Plan.md", version: versionOf("---\ntitle: Plan\n---\n# Plan\nFirst draft.\n") })).out;

  await a.agentCall(submitReview, { path: "Notes/Spec.md" });
  const specSent = (await a.call(sendBackReview, { path: "Notes/Spec.md", version: versionOf("# Spec\nOriginal spec.\n"), reason: "Add examples" })).out;

  a.vault.rename("Notes/Plan.md", "Notes/Plan-Renamed.md");
  await world.run();
  const moved = (await a.call(checkReview, { path: "Notes/Plan-Renamed.md" })).out;
  assert.equal(moved.approved, true);
  assert.equal(moved.review, planApproved.review);
  assert.equal((await a.call(checkReview, { path: "Notes/Plan.md" })).out.exists, false);

  a.vault.create("Notes/Plan.md", "---\ntitle: Plan\n---\n# Plan\nFirst draft.\n");
  await world.run();
  const copy = (await a.call(checkReview, { path: "Notes/Plan.md" })).out;
  assert.equal(copy.exists, false);
  assert.equal(copy.approved, false);

  a.vault.rename("Notes/Plan-Renamed.md", "Notes/_swap.md");
  await world.run();
  a.vault.rename("Notes/Spec.md", "Notes/Plan-Renamed.md");
  await world.run();
  a.vault.rename("Notes/_swap.md", "Notes/Spec.md");
  await world.run();

  const nowAtSpec = (await a.call(checkReview, { path: "Notes/Spec.md" })).out;
  const nowAtPlan = (await a.call(checkReview, { path: "Notes/Plan-Renamed.md" })).out;
  assert.equal(nowAtSpec.review, planApproved.review);
  assert.equal(nowAtSpec.approved, true);
  assert.equal(nowAtPlan.review, specSent.review);
  assert.equal(nowAtPlan.state, "sent-back");
  assert.equal(nowAtPlan.reason, "Add examples");

  a.vault.remove("Notes/Spec.md");
  await world.run();
  const deletedCheck = (await a.call(checkReview, { review: planApproved.review })).out;
  assert.equal(deletedCheck.approved, false);
  assert.equal(deletedCheck.fileState, "deleted");
});

test("two devices deciding at once: newer version holds, other is shown, none is lost, and same-version prefers send-back", {
  tags: ["review.two-devices"],
}, async () => {
  const { a, open, meet } = await desk();
  const submitted = (await a.agentCall(submitReview, { path: "Notes/Plan.md" })).out;
  const b = await open(undefined, {
    "Notes/Plan.md": "---\ntitle: Plan\n---\n# Plan\nFirst draft.\n",
    "Notes/Spec.md": "# Spec\nOriginal spec.\n",
  });
  await meet(b);

  await a.call(approveReview, { review: submitted.review, version: submitted.version });
  const v2Text = "---\ntitle: Plan\n---\n# Plan\nSecond draft on device B.\n";
  b.vault.edit("Notes/Plan.md", v2Text, { is: "typed" }, 5000);
  await b.call(approveReview, { review: submitted.review, version: versionOf(v2Text), reason: "Looks good in v2" });
  a.vault.edit("Notes/Plan.md", v2Text, { is: "carrier" }, 5000);
  await meet(b);

  for (const dev of [a, b]) {
    const res = (await dev.call(checkReview, { review: submitted.review, withText: true })).out;
    assert.equal(res.state, "approved");
    assert.equal(res.approved, true);
    assert.equal(res.approvedVersion, versionOf(v2Text));
    assert.equal(res.reason, "Looks good in v2");
    assert.equal(res.answeredText, v2Text);
    assert.equal(res.others.length, 1);
    assert.equal(res.others[0]!.version, submitted.version);
  }

  const specSub = (await a.agentCall(submitReview, { path: "Notes/Spec.md" })).out;
  await meet(b);
  await a.call(approveReview, { review: specSub.review, version: specSub.version });
  await b.call(sendBackReview, { review: specSub.review, version: specSub.version, reason: "Needs section 3" });
  await meet(b);

  for (const dev of [a, b]) {
    const res = (await dev.call(checkReview, { review: specSub.review })).out;
    assert.equal(res.state, "sent-back");
    assert.equal(res.approved, false);
    assert.equal(res.reason, "Needs section 3");
    assert.equal(res.others.length, 1);
    assert.equal(res.others[0]!.kind, "approve");
  }

  await a.call(approveReview, { review: specSub.review, version: specSub.version });
  await meet(b);
  const settled = (await b.call(checkReview, { review: specSub.review })).out;
  assert.equal(settled.state, "approved");
  assert.equal(settled.others.length, 0);
});

test("detail item exposes state, competing notice and round history", { tags: ["review.line", "review.flow"] }, async () => {
  const { a, world } = await desk();
  const submitted = (await a.agentCall(submitReview, { path: "Notes/Plan.md", note: "Initial pass" })).out;
  let code: ItemCode | undefined;
  a.me.items(items, all => { code = all.find(one => one.id === "review.item")?.code; });
  await world.run();
  assert.ok(code);

  const ac = new AbortController();
  const stay: Stay = a.orbit.stay(a.me, ac.signal);
  let shown: ItemNow | undefined;
  let histRows: readonly Row[] = [];
  const stopWatch = code.watch(submitted.review, stay, now => { shown = now; });
  const stopHist = code.parts.history!.rows!(submitted.review, stay, rows => { histRows = rows; });
  await world.run();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(shown?.fate, "here");
  if (shown?.fate === "here") {
    assert.equal(shown.values["title"], "Plan");
    assert.equal(shown.values["round"], 1);
    assert.equal(shown.state.mark, "in-review");
  }
  assert.equal(histRows.length, 1);
  assert.equal(reviewKeyOf(submitted.file), submitted.review);
  stopWatch();
  stopHist();
  ac.abort();
});

test("listReviews filters by state, search, waitingOnly and paginates; invalid transitions and folders are refused", {
  tags: ["review.list", "review.revised", "review.check"],
}, async () => {
  const { a } = await desk();
  a.vault.seedFolder("Notes/Sub");
  await assert.rejects(a.agentCall(submitReview, { path: "Notes/Sub" }), only("folder"));
  await assert.rejects(a.agentCall(submitReview, { path: "Notes/Missing.md" }), only("no-note"));

  await a.agentCall(submitReview, { path: "Notes/Plan.md", note: "Alpha rollout" });
  await assert.rejects(a.agentCall(reviseReview, { path: "Notes/Plan.md" }), only("not-sent-back"));

  await a.agentCall(submitReview, { path: "Notes/Spec.md", note: "Beta spec" });
  await a.call(sendBackReview, { path: "Notes/Spec.md", version: versionOf("# Spec\nOriginal spec.\n"), reason: "Clarify scope" });

  const all = (await a.call(listReviews, {})).out;
  assert.equal(all.reviews.length, 2);
  assert.equal(all.reviews[0]!.title, "Plan");
  assert.equal(all.reviews[1]!.title, "Spec");

  const waiting = (await a.call(listReviews, { waitingOnly: true })).out;
  assert.deepEqual(waiting.reviews.map(r => r.title), ["Plan"]);

  const byReason = (await a.call(listReviews, { search: "SCOPE", states: ["sent-back"] })).out;
  assert.deepEqual(byReason.reviews.map(r => r.title), ["Spec"]);

  const p1 = (await a.call(listReviews, { limit: 1 })).out;
  assert.equal(p1.reviews.length, 1);
  assert.ok(p1.more);
  const p2 = (await a.call(listReviews, { limit: 1, after: p1.more! })).out;
  assert.equal(p2.reviews.length, 1);
  assert.equal(p2.more, null);
  assert.notEqual(p1.reviews[0]!.review, p2.reviews[0]!.review);
});

test("two devices: newer approval holds over older send-back while keeping the send-back reason visible", {
  tags: ["review.two-devices"],
}, async () => {
  const { a, open, meet } = await desk(73);
  const submitted = (await a.agentCall(submitReview, { path: "Notes/Plan.md" })).out;
  const b = await open(undefined, {
    "Notes/Plan.md": "---\ntitle: Plan\n---\n# Plan\nFirst draft.\n",
    "Notes/Spec.md": "# Spec\nOriginal spec.\n",
  });
  await meet(b);

  await a.call(sendBackReview, { review: submitted.review, version: submitted.version, reason: "Typo in v1" });
  const v2 = "---\ntitle: Plan\n---\n# Plan\nFixed draft v2.\n";
  b.vault.edit("Notes/Plan.md", v2, { is: "typed" }, 8000);
  await b.call(approveReview, { review: submitted.review, version: versionOf(v2) });
  a.vault.edit("Notes/Plan.md", v2, { is: "carrier" }, 8000);
  await meet(b);

  for (const dev of [a, b]) {
    const res = (await dev.call(checkReview, { review: submitted.review, withText: true })).out;
    assert.equal(res.state, "approved");
    assert.equal(res.approved, true);
    assert.equal(res.answeredText, v2);
    assert.equal(res.others.length, 1);
    assert.equal(res.others[0]!.kind, "send-back");
    assert.equal(res.others[0]!.reason, "Typo in v1");
  }
});

test("waiting reviews appear in inbox.waiting, clear on send-back or approval, and resurface on revision or post-approval edits", {
  tags: ["inbox.review-actions", "review.list"],
}, async () => {
  const { a, world } = await desk(89);
  await world.finish(a.orbit.part(inboxModule.id).start());
  let source: WaitingSource | undefined;
  a.me.items(waitingPoint, all => { source = all.find(one => one.id === "review.waiting")?.code; });
  await world.run();
  assert.ok(source);

  assert.deepEqual((await a.call(countWaiting, {})).out, { count: 0 });
  const submitted = (await a.agentCall(submitReview, { path: "Notes/Plan.md", note: "Initial rollout draft" })).out;
  const first = (await a.call(listWaiting, {})).out;
  assert.equal(first.entries.length, 1);
  assert.equal(first.entries[0]!.kind, "review");
  assert.equal(first.entries[0]!.item, submitted.review);
  assert.equal(first.entries[0]!.title, "Plan");
  assert.equal(first.entries[0]!.where, "Notes/Plan.md");
  assert.equal(first.entries[0]!.line, "Initial rollout draft");
  assert.equal(first.entries[0]!.from?.agent, "alphaino");
  assert.deepEqual((await a.call(countWaiting, {})).out, { count: 1 });

  const ac = new AbortController();
  const stay = a.orbit.stay(a.me, ac.signal);
  const openSteps = source.steps!(first.entries[0]!, stay);
  assert.equal(openSteps.length, 0, "the Inbox cannot approve a version never displayed on this device");

  await a.call(updateEntries, { entries: [{ entry: first.entries[0]!.entry, round: first.entries[0]!.round }], set: { away: true } });
  assert.equal((await a.call(listWaiting, {})).out.entries.length, 0);

  await a.call(sendBackReview, { review: submitted.review, version: submitted.version, reason: "Add rollback" });
  assert.deepEqual((await a.call(countWaiting, {})).out, { count: 0 });
  assert.equal((await a.call(listWaiting, { of: "away" })).out.entries.length, 0);

  a.vault.edit("Notes/Plan.md", "---\ntitle: Plan\n---\n# Plan\nRevised with rollback.\n", { is: "typed" }, 3000);
  const revision = (await a.agentCall(reviseReview, { path: "Notes/Plan.md", note: "Added rollback" })).out;
  const revised = (await a.call(listWaiting, {})).out;
  assert.equal(revised.entries.length, 1);
  assert.equal(revised.entries[0]!.line, "Added rollback");
  assert.equal(revised.entries[0]!.read, false);
  assert.deepEqual((await a.call(countWaiting, {})).out, { count: 1 });

  await a.call(approveReview, { review: submitted.review, version: revision.version });
  assert.equal((await a.call(listWaiting, {})).out.entries.length, 0);
  assert.deepEqual((await a.call(countWaiting, {})).out, { count: 0 });

  a.vault.edit("Notes/Plan.md", "---\ntitle: Plan\n---\n# Plan\nEdited outside Obsidian.\n", { is: "other" }, 5000);
  const changed = (await a.call(listWaiting, {})).out;
  assert.equal(changed.entries.length, 1);
  assert.equal(changed.entries[0]!.kind, "review");
  assert.notEqual(changed.entries[0]!.round, revised.entries[0]!.round);
  assert.equal(source.steps!(changed.entries[0]!, stay).length, 0);
  assert.deepEqual((await a.call(countWaiting, {})).out, { count: 1 });

  await a.call(approveReview, { review: submitted.review, version: versionOf("---\ntitle: Plan\n---\n# Plan\nEdited outside Obsidian.\n") });
  assert.equal((await a.call(listWaiting, {})).out.entries.length, 0);
  assert.deepEqual((await a.call(countWaiting, {})).out, { count: 0 });
  ac.abort();
});
