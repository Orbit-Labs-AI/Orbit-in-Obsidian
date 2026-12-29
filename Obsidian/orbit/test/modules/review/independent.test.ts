import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { recordRules, type MayChange } from "../../../src/contracts/access.ts";
import { createComment } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import {
  approveReview, checkReview, giveBackReview, keepSeen, listReviews, reopenReview, reviewLimits,
  reviews, reviewSeen, reviewTexts, reviseReview, sendBackReview, submitReview, updateReview, versionOf, withdrawReview,
} from "../../../src/contracts/review.ts";
import {
  agentEntry, contract, implement, undo, updateSettings,
  type AgentEntry, type Context, type Module, type Of, type Operation, type Options, type Setup, type Speaker,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { reviewFor } from "../../../src/modules/review/index.ts";
import { remember } from "../../../src/modules/review/seen.ts";
import { screens } from "../../../src/ui/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { unconfirmedList } from "../guard/unconfirmed.ts";

const path = "Plans/Fees.md", first = "Fee: 325\n", second = "Fee: 425\n";
const alice = "gh-alice", bob = "gh-bob", carol = "gh-carol", dan = "gh-dan", due = "2027-01-08" as const;
const review = modules.find(m => m.of.id === "review")!;
const host = contract({ id: "tool", name: { en: "Review desk", zh: "审阅台" }, uses: [agentEntry] });

function desk(t: TestContext, text = first) {
  const world = new World(103), hub = new Hub(world);
  async function open(person: string, mode: "team" | "solo" | "unconfigured" = "team") {
    let entry!: AgentEntry;
    const tool: Module = { of: host, load: async () => ({ default: implement(host, context => {
      entry = context.use(agentEntry);
      return {};
    }) }) };
    const { when: _when, ...both } = review.of;
    let context!: Context;
    const members = [alice, bob, carol, dan].map(key => ({ key, name: key, ids: [key], also: [], left: false }));
    const pane: { text: string | null } = { text: null };
    const parts = modules.filter(m => m.of.id !== "document" && m.of.id !== "tool")
      .map((m): Module => m !== review || mode === "solo" ? m : {
        of: both, load: async () => ({ default: (ctx, caller) => {
          context = Object.create(ctx, {
            has: { value: (service: typeof screens) => service === screens || ctx.has(service) },
            use: { value: (service: typeof screens) => service !== screens ? ctx.use(service) : {
              notes: { text: async () => pane.text }, stay: () => device.orbit.me,
            } },
          }) as Context;
          return reviewFor(() => members)(context, caller);
        } }),
      });
    const device = new VaultDevice(world, [...parts, tool], person);
    const setup = device.setup.bind(device);
    if (mode !== "solo") device.setup = (): Setup => ({ ...setup(), workspace: { kind: "team", name: "Press" } });
    device.vault.seed(path, text, 1000);
    const start = async () => {
      const orbit = await device.open();
      for (const name of ["access", "guard", "tool", "review"]) await world.finish(orbit.part(name).start());
      return orbit;
    };
    let orbit = await start();
    t.after(() => device.close());
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(orbit.me.call(op, input, { press: orbit.press(), ...options }));
    const policy = async (folder: string) => {
      orbit.setRole("maintainer");
      try { await call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } }); }
      finally { orbit.setRole(null); }
      await world.run();
    };
    if (mode === "team") await policy("");
    const run = (at: "own-chat" | "comment:shared" = "own-chat") => entry.open({
      from: orbit.me, agent: { id: "alphaino" }, signal: orbit.me.signal, bounds: () => ({ yes: true }), answer: { at },
    });
    const ask = (people: string[], enough: "one" | "every" = "one") => {
      const input = { path, people, enough, due };
      return call(submitReview, input);
    };
    return {
      device, call, policy, run, ask, pane, get context() { return context; }, get orbit() { return orbit; }, get entry() { return entry; },
      check: async (withText = false) => (await call(checkReview, { path, withText })).out,
      restart: async () => { await device.close(); orbit = await start(); },
    };
  }
  type Desk = Awaited<ReturnType<typeof open>>;
  const meet = async (a: Desk, b: Desk) => {
    for (const { device } of [a, b, a, b]) await world.finish(hub.meet(device, "git"));
  };
  const meetAll = async (...all: Desk[]) => {
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) await meet(all[i]!, all[j]!);
  };
  return { world, open, meet, meetAll };
}

test("a colleague cannot join a running review, vote or undo another person's decision; neither agent can vote", { tags: ["review.people-decide"] }, async t => {
  const { open, world, meet } = desk(t), a = await open(alice), b = await open(bob);
  const { out: { version, review } } = await a.ask([bob]);
  await meet(a, b);
  await assert.rejects(b.ask([bob, alice]), { code: "already-asked" });
  const input = { path, version, reason: "Check the fee" };
  for (const op of [approveReview, sendBackReview]) {
    await assert.rejects(a.call(op, input), { code: "self-review" });
    await assert.rejects(world.finish(b.orbit.me.call(op, input)), { code: "person-only" });
    for (const d of [a, b]) await assert.rejects(world.finish(d.run().call(op, input, { press: d.orbit.press() })), { code: "person-only" });
  }
  const { act } = await b.call(sendBackReview, input);
  await meet(b, a);
  await assert.rejects(a.call(undo, { act: act! }));
  await assert.rejects(a.call(updateReview, { path, people: { remove: [bob] } }), { code: "answered" });
  const row = a.orbit.me.get(reviews, review)!;
  assert.deepEqual(row.decisions.map(d => [d.by, d.kind, d.reason]), [[bob, "send-back", input.reason]]);
  assert.equal((await a.check()).approved, false);
  await assert.rejects(world.finish(b.run().call(undo, { act: act! })));
  const rule = <C extends typeof reviews | typeof reviewTexts>(of: C) => {
    let may: MayChange<C> | undefined;
    const stop = b.orbit.me.items(recordRules, items => {
      const found = items.find(item => item.id === of.id)!;
      may = (found.data.may === "owner" ? found.code : found.data.may) as MayChange<C>;
    });
    stop();
    assert.ok(may);
    return may;
  };
  const person = { person: bob, device: row.$.last.device!, now: world.now, maintains: false, solo: false, restores: false };
  const change = { is: "change", field: "decisions", before: row, key: review, old: row.decisions,
    wrote: () => row.$.last, other: () => null } as const;
  const verdict = rule(reviews);
  assert.equal(verdict({ ...change, new: [] }, person).yes, false);
  assert.equal(verdict({ ...change, new: [{ ...row.decisions[0]!, reason: "Different" }] }, person).yes, false);
  const kept = [...b.orbit.me.all(reviewTexts)][0]!;
  assert.equal(rule(reviewTexts)({ is: "change", field: "text", before: kept, key: kept.kept,
    old: kept.text, new: second, wrote: () => kept.$.last, other: () => null }, person).yes, false);
});

test("undoing the first of two approvals leaves the other reader's entire megabyte intact after sync and restart", { tags: ["review.approve", "review.two-devices"] }, async t => {
  const text = "a".repeat(1_048_575) + "z", { open, meet, meetAll } = desk(t, text), a = await open(alice), b = await open(bob), c = await open(carol);
  const { out: { version, review } } = await c.ask([alice, bob]);
  await meetAll(a, b, c);
  const { act } = await a.call(approveReview, { path, version });
  await meet(a, b);
  await b.call(approveReview, { path, version });
  await meet(b, a);
  assert.equal([...a.orbit.me.all(reviewTexts)].length, 1);
  await a.call(undo, { act: act! });
  await meet(a, b);
  for (const d of [a, b]) {
    await d.restart();
    const now = await d.check(true);
    assert.deepEqual(d.orbit.me.get(reviews, review)!.decisions.map(one => one.by), [bob]);
    assert.equal(now.approved, true);
    assert.ok(now.answeredText === text, "Bob must still be able to compare the text Alice first stored");
  }
});

test("a list cannot silently approve an unseen or changed note; a press waits only for the exact pending save", { tags: ["review.in-order"] }, async t => {
  const { world, open, meet, meetAll } = desk(t), a = await open(alice), b = await open(bob), c = await open(carol);
  const { out: { file, version } } = await c.ask([alice, bob]);
  await meetAll(a, b, c);
  await assert.rejects(b.call(approveReview, { path }), { code: "unseen" });
  await assert.rejects(world.finish(b.run().call(keepSeen, { file, version })));
  await assert.rejects(a.call(keepSeen, { file, version }), { code: "unseen" });
  await world.finish(remember(a.context, file, version));
  await meet(a, b);
  for (const d of [a, b]) {
    const row = (await d.call(listReviews, {})).out.reviews.find(one => one.file === file)!;
    assert.equal(!!row.seen, d === a);
  }
  a.device.vault.seed(path, second, 1000);
  await assert.rejects(a.call(approveReview, { path }), { code: "changed" });
  const edit = { path, version: versionOf(second) };
  b.pane.text = second;
  const before = world.now;
  await assert.rejects(b.call(approveReview, edit), { code: "unsaved" });
  assert.ok(world.now - before >= 5_000 && world.now - before < 6_000);
  world.later(800, () => b.device.vault.edit(path, second));
  await b.call(approveReview, edit);
  assert.equal((await b.check(true)).answeredText, second);
});

test("the publishing check fails closed for mismatched archived words, unreadable files and an old answer with no version", { tags: ["review.check"] }, async t => {
  const { open, meet, meetAll, world } = desk(t), a = await open(alice), b = await open(bob), c = await open(carol);
  const { out: { version, review } } = await c.ask([alice, bob], "every");
  await meetAll(a, b, c);
  await a.call(approveReview, { path, version });
  await meet(a, b);
  await b.call(approveReview, { path, version });
  await meet(b, a);
  await a.restart();
  assert.equal((await a.check()).approved, true);
  const archive = a.orbit.store.archive, { text, texts } = archive;
  const wrong = t.mock.method(archive, "text", async (...args: Parameters<typeof text>) => ({ ...await text(...args), text: second }));
  const others = t.mock.method(archive, "texts", async (...args: Parameters<typeof texts>) =>
    new Map([...await texts(...args)].map(([key]) => [key, second])));
  assert.equal((await a.check()).approved, false, "same version identifier, different full text");
  wrong.mock.restore();
  others.mock.restore();
  a.device.vault.seed(path, second, 1000);
  assert.equal((await a.check()).approved, false, "equal size and modification time");
  a.device.vault.seed(path, first, 1000);
  const failed = t.mock.method(a.device.vault.service, "read", async () => { throw new Error("offline"); });
  const approved = await a.check().then(now => now.approved, error => { assert.ok(error instanceof Error); return false; });
  assert.equal(approved, false, "the last good result must not survive a failed read");
  failed.mock.restore();
  const older = b.orbit.me.get(reviews, review)!.decisions.find(d => d.by === bob)!;
  await world.finish(b.orbit.store.commit({
    by: { person: bob }, via: "window", op: approveReview.id,
    do: [b.orbit.store.table(reviews).change(review, { ["decisions/" + older.id]: { ...older, version: "" } })],
  }));
  await meet(b, a);
  await a.restart();
  assert.equal(a.orbit.me.get(reviews, review)!.decisions.find(d => d.by === bob)!.version, "");
  assert.equal((await a.check()).approved, false, "an unversioned legacy answer");
});

test("a change of sharing policy covers paths, registered files and kept answers before reading; only a private run may see the text", { tags: ["review.check"] }, async t => {
  const { open, meet, world } = desk(t), a = await open(alice, "unconfigured"), b = await open(bob);
  await unconfirmedList(world, a.orbit);
  const { vault } = a.device;
  const other = a.orbit.as({ person: bob }, "window");
  const check = async (who: Speaker, target: Of<typeof checkReview.input>) =>
    world.finish(who.call(checkReview, { ...target, withText: true })).then(
      result => [result.out.exists, result.out.approved, result.out.currentText ?? null, result.out.answeredText ?? null],
      (error: { code: string }) => [error.code],
    );
  const before = vault.counts.reads;
  assert.deepEqual(await check(other, { path }), await check(other, { path: "Plans/Missing.md" }));
  assert.equal(vault.counts.reads, before, "no policy yet");
  await a.policy("");
  const { out: { file, review, version } } = await a.ask([bob]);
  await meet(a, b);
  await b.call(approveReview, { path, version });
  await meet(b, a);
  assert.equal((await a.check(true)).answeredText, first);
  await a.policy("Plans");
  const blocked = vault.counts.reads;
  const disclosed: string[] = [];
  for (const who of [other, a.run("comment:shared")]) {
    const absent = await check(who, { path: "Plans/Missing.md" });
    for (const target of [{ path }, { file }, { review }]) {
      const found = await check(who, target);
      if (JSON.stringify(found) !== JSON.stringify(absent)) disclosed.push(
        [who.by.agent ? "shared run" : "colleague", Object.keys(target)[0], found.includes(first) ? "text" : "status"].join(": "),
      );
    }
  }
  assert.equal(vault.counts.reads, blocked);
  const owner = a.run();
  assert.equal(a.entry.drew(owner), false);
  const answer = await world.finish(owner.call(checkReview, { path, withText: true }));
  assert.equal(answer.out.currentText, first);
  assert.equal(a.entry.drew(owner), true);
  vault.seed("Public.md", "public");
  await assert.rejects(world.finish(owner.call(ensureFile, { path: "Public.md" })), { code: "private" });
  assert.deepEqual(disclosed, []);
});

test("only remarks by this reviewer in this round replace a reason, and revising preserves the day and people", { tags: ["review.changes", "review.revised"] }, async t => {
  const { open, meet, world } = desk(t), a = await open(alice), b = await open(bob);
  const { out: { file, version } } = await a.ask([bob]);
  await a.call(createComment, { on: { item: file }, text: "Author's note" });
  await meet(a, b);
  const input = { path, version, reason: "  " };
  await assert.rejects(b.call(sendBackReview, input), { code: "no-reason" });
  await b.call(createComment, { on: { item: file }, text: "Which fee applies?" });
  await b.call(sendBackReview, input);
  await meet(b, a);
  await world.run(world.now + 1_000);
  await a.call(reviseReview, { path, note: "Added the rate" });
  await meet(a, b);
  await b.restart();
  const next = await b.check();
  assert.deepEqual([next.round, next.due, next.turn], [2, due, [bob]]);
  await assert.rejects(b.call(sendBackReview, input), { code: "no-reason" });
});

test("independent asks converge; a late approval cannot reinstate a withdrawn round or satisfy a fresh request", { tags: ["review.two-devices", "review.give-back", "review.withdraw"] }, async t => {
  for (const concurrent of [false, true]) {
    const { open, meetAll } = desk(t), a = await open(alice), b = await open(bob), c = await open(carol), d = await open(dan);
    if (concurrent) { await c.ask([alice, bob], "every"); await d.ask([alice, bob], "every"); }
    else await c.ask([alice, bob], "every");
    await meetAll(a, b, c, d);
    const { currentVersion: version } = await a.check();
    for (const one of [a, b, c, d]) {
      const row = await one.check();
      assert.deepEqual([...row.turn].sort(), [alice, bob]);
      assert.equal(row.enough, "every");
    }
    const roundAskerId = (await a.check()).askedBy!.person, asker = concurrent ? (roundAskerId === carol ? c : d) : c;
    const step = async (action: string, work: Promise<unknown>) => {
      try { await work; }
      catch (cause) { throw new Error(action + (concurrent ? " after concurrent requests" : " after a single request"), { cause }); }
    };
    if (concurrent) {
      const reader = b;
      await step("approve", reader.call(approveReview, { path, version: version! }));
      await meetAll(a, b, c, d);
      assert.equal((await reader.check()).state, "waiting");
      await step("withdraw", asker.call(withdrawReview, { path }));
      await meetAll(a, b, c, d);
      for (const one of [a, b, c, d]) {
        await one.restart();
        const row = await one.check();
        assert.deepEqual([row.state, row.approved, row.turn], ["withdrawn", false, []]);
      }
      await step("ask again", asker.ask([reader.device.person]));
      await meetAll(a, b, c, d);
      const fresh = await reader.check();
      assert.deepEqual([fresh.round, fresh.approved, fresh.turn], [3, false, [reader.device.person]]);
      continue;
    }
    const giver = a, reader = b;
    await step("give back", giver.call(giveBackReview, { path, note: "I wrote the draft." }));
    await meetAll(a, b, c);
    const waiting = await reader.check();
    assert.deepEqual([waiting.round, waiting.turn], [1, [reader.device.person]]);
    await step("approve", reader.call(approveReview, { path, version: version! }));
    await step("withdraw", asker.call(withdrawReview, { path }));
    await meetAll(a, b, c);
    for (const one of [a, b]) {
      await one.restart();
      const row = await one.check();
      assert.deepEqual([row.state, row.approved, row.turn], ["withdrawn", false, []]);
    }
    await step("ask again", asker.ask([reader.device.person]));
    await meetAll(a, b, c);
    const fresh = await reader.check();
    assert.deepEqual([fresh.round, fresh.approved, fresh.turn], [3, false, [reader.device.person]]);
  }
});

test("the shared records have one guard each, seen versions are device-only, and a solo note over the limit needs no roster", { tags: ["review.in-order", "review.check"] }, async t => {
  for (const ofCollection of [reviews, reviewTexts, reviewSeen]) {
    const count = review.of.gives?.filter(item => item.to === recordRules && item.id === ofCollection.id).length;
    assert.equal(count, ofCollection === reviewSeen ? 0 : 1, ofCollection.id);
  }
  assert.equal(reviewSeen.place, "device");
  const original = "q".repeat(reviewLimits.text + 1), { open, world } = desk(t, original), a = await open(alice, "solo");
  const { out: { version } } = await world.finish(a.run().call(submitReview, { path }));
  const result = await a.call(approveReview, { path, version });
  assert.equal(result.out.state, "approved");
  await a.restart();
  const now = await a.check(true);
  assert.deepEqual(now.people, []);
  assert.equal(now.answeredText, null);
  assert.equal(a.orbit.me.may(giveBackReview).yes, false);
  assert.equal(a.orbit.me.may(updateReview).yes, false);
  await assert.rejects(world.finish(a.run().call(reopenReview, { path })), { code: "person-only" });
  a.device.vault.seed(path, original.slice(0, -1) + "r", 1000);
  assert.equal((await a.check()).approved, false);
});

test("in a solo vault a second person identity cannot submit, approve or send back a review", { tags: ["review.request", "review.approve", "review.changes"] }, async t => {
  const { open, world } = desk(t), a = await open(alice, "solo");
  const bobRun = a.orbit.as({ person: bob }, "window");
  const { out: submitted } = await a.call(submitReview, { path, note: "original ask" });
  await assert.rejects(world.finish(bobRun.call(submitReview, { path, note: "bob note" }, { press: a.orbit.press() })), { code: "not-yours" });
  await assert.rejects(world.finish(bobRun.call(approveReview, { path, version: submitted.version }, { press: a.orbit.press() })), { code: "not-yours" });
  await assert.rejects(world.finish(bobRun.call(sendBackReview, { path, version: submitted.version, reason: "bob says no" }, { press: a.orbit.press() })), { code: "not-yours" });
  assert.deepEqual((await world.finish(bobRun.call(checkReview, { path }))).out.can, []);
  const now = await a.check();
  assert.equal(now.note, "original ask");
  assert.equal(now.state, "waiting");
  assert.equal(now.approved, false);
});
