import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { documentModule, ensureFile, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { approveReview, checkReview, keepSeen, listReviews, openReview, reviews, reviewSeen, reviewTextKeyOf, reviewTexts, reviseReview, sendBackReview, submitReview, versionOf } from "../../../src/contracts/review.ts";
import { inboxModule, listWaiting, waiting as waitingPoint, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { createComment, replyTo } from "../../../src/contracts/comment.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import {
  agentEntry, contract, files, filesChanged, implement, offer, resolveConflict, undo, updateSettings,
  type AgentEntry, type Context, type FileChange, type Module, type Stay,
} from "../../../src/kernel/index.ts";
import { changesOf } from "../../../src/modules/review/diff.ts";
import { alterText, batch, bridgeContract, teamDesk } from "./crew.ts";
import { modules } from "../../../src/modules/index.ts";
import { follow } from "../../../src/modules/review/follow.ts";
import { attachReviewLine } from "../../../src/modules/review/line.ts";
import { Names } from "../../../src/modules/review/names.ts";
import { remember } from "../../../src/modules/review/seen.ts";
import { Reviews } from "../../../src/modules/review/read.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("an obsolete provider cannot replace the current reviewer's name after it loads", { tags: ["review.flow"] }, async () => {
  const identity = (name: string) => ({ byline: () => ({ name, person: "other", sure: "known" }) });
  type Provider = ReturnType<typeof identity>;
  const old = Promise.withResolvers<Provider>();
  const life = new AbortController();
  let publish!: (items: { code?: Provider; load?: () => Promise<Provider> }[]) => void;
  const names = new Names({
    signal: life.signal, me: "me", workspace: { kind: "team" },
    defer() {}, items(_: unknown, tell: typeof publish) { publish = tell; return () => {}; },
  } as unknown as Context);
  publish([{ load: () => old.promise }]);
  publish([{ code: identity("Current") }]);
  old.resolve(identity("Earlier"));
  await old.promise;
  assert.equal(names.of("other").en, "Current");
  life.abort();
});
import { VaultFiles } from "../document/harness.ts";

const agentHostContract = contract({
  id: "agent",
  uses: [agentEntry],
  name: { en: "Agent", zh: "智能体" },
  what: { en: "Agent", zh: "智能体" },
});

async function privacyDesk(t: TestContext, workspace: "solo" | "team" = "solo", shown?: Screens["notes"]["text"]) {
  const world = new World(51);
  let emitChange: ((c: FileChange) => void) | undefined;
  let entry!: AgentEntry;
  const vault = new VaultFiles(() => world.now, c => emitChange?.(c));
  vault.seed("Orbit-Ob/private/secret.md", "# Top Secret\nSalary: $999,999\n", 1000);
  vault.seed("Private/secret.md", "# Personal Secret\nKey: XYZ-123\n", 1000);
  vault.seed("Notes/Public.md", "# Public\nHello team\n", 1000);

  const bridge: Module = {
    of: bridgeContract,
    load: async () => ({
      default: implement(bridgeContract, ctx => {
        emitChange = c => { if (!ctx.signal.aborted) ctx.emit(filesChanged, c); };
        return {};
      }),
    }),
  };
  const agentHost: Module = {
    of: agentHostContract,
    load: async () => ({
      default: implement(agentHostContract, ctx => {
        entry = ctx.use(agentEntry);
        return {};
      }),
    }),
  };

  let reviewContext!: Context;
  const parts = modules.filter(m => m.of.id !== "agent").map((m): Module => m.of.id !== "review" ? m : {
    ...m, load: async () => ({ default: async (ctx, caller) => {
      reviewContext = shown ? Object.create(ctx, {
        has: { value: (service: typeof screens) => service === screens || ctx.has(service) },
        use: { value: (service: typeof screens) => service === screens ? { notes: { text: shown }, stay: () => dev.orbit.me } : ctx.use(service) },
      }) as Context : ctx;
      return (await m.load()).default(reviewContext, caller);
    } }),
  });
  const dev = new Device(world, [...parts, bridge, agentHost], "me");
  const baseSetup = dev.setup.bind(dev);
  dev.setup = () => {
    const s = baseSetup();
    return {
      ...s,
      workspace: { kind: workspace, name: workspace === "solo" ? "Solo" : "Team" },
      services: [...(s.services ?? []), offer(files, vault.service)],
    };
  };

  const orbit = await dev.open();
  t.after(() => dev.close());
  await world.finish(orbit.part(bridgeContract.id).start());
  await world.finish(orbit.part(agentHostContract.id).start());
  await world.finish(orbit.part(documentModule.id).start());
  if (workspace === "solo") await world.finish(orbit.part("review").start());
  await world.finish(orbit.part("task").start());
  let reg: FileRegister | undefined;
  orbit.me.items(fileRegister, all => { reg = all[0]?.code; });
  await world.run();

  const openRun = (at?: "own-chat" | `comment:${string}`) => {
    const stop = new AbortController();
    t.after(() => stop.abort());
    return entry.open({
      from: orbit.me,
      agent: { id: "alphaino", session: "s1", model: "local" },
      bounds: () => ({ yes: true } as const),
      signal: stop.signal,
      ...(at ? { answer: { at } } : {}),
    });
  };
  return { world, dev, orbit, vault, entry, openRun, reg: () => reg, reviewContext };
}

test("a versionless press requires a version shown here, not a check, a list, an agent or an older version", {
  tags: ["review.in-order", "review.approve", "review.changes"],
}, async t => {
  const { world, orbit, vault, openRun, reviewContext } = await privacyDesk(t);
  const path = "Notes/Public.md";
  const { file, version } = (await world.finish(orbit.me.call(submitReview, { path }))).out;
  const checked = async () => (await world.finish(orbit.me.call(checkReview, { file }))).out;
  const listed = async () => (await world.finish(orbit.me.call(listReviews, {}))).out.reviews[0]!;
  const approve = () => world.finish(orbit.me.call(approveReview, { file }, { press: orbit.press() }));
  await world.finish(orbit.part(inboxModule.id).start());
  let source: WaitingSource | undefined;
  orbit.me.items(waitingPoint, all => { source = all.find(one => one.id === "review.waiting")?.code; });
  await world.run();
  const steps = async () => {
    const inbox = (await world.finish(orbit.me.call(listWaiting, {}))).out;
    const row = inbox.entries.find(one => one.kind === "review")!;
    return source!.steps!(row, orbit.me).map(step => step.id);
  };
  assert.deepEqual(await steps(), []);
  assert.equal((await checked()).seen, false);
  assert.equal((await listed()).seen, false);
  await assert.rejects(approve(), { code: "unseen" });
  await assert.rejects(world.finish(orbit.me.call(sendBackReview, { file, reason: "More" }, { press: orbit.press() })), { code: "unseen" });
  await assert.rejects(world.finish(orbit.me.call(keepSeen, { file, version }, { press: orbit.press() })), { code: "unseen" });
  await world.finish(remember(reviewContext, file, version));
  const receipt = reviewContext.own.get(reviewSeen, file);
  assert.equal(receipt?.version, version);
  assert.equal(receipt?.person, orbit.me.me);
  await world.finish(remember(reviewContext, file, version));
  assert.equal(reviewContext.own.get(reviewSeen, file)?.$.last.act, receipt?.$.last.act);
  assert.equal((await checked()).seen, true);
  assert.equal((await listed()).seen, true);
  assert.deepEqual(await steps(), ["approve"]);
  assert.equal((await world.finish(openRun("own-chat").call(checkReview, { file }))).out.seen, undefined);
  assert.equal((await world.finish(orbit.as({ person: "other" }, "window").call(checkReview, { file }))).out.seen, undefined);
  const edited = "# Revised\n";
  vault.edit(path, edited, { is: "typed" }, 2100);
  await world.run();
  assert.equal((await listed()).seen, false);
  await assert.rejects(approve(), { code: "changed" });
  assert.deepEqual(await steps(), []);
  await world.finish(remember(reviewContext, file, versionOf(edited)));
  assert.equal((await approve()).out.version, versionOf(edited));
});


test("work-48: review.check never reads Orbit-Ob/private or Private notes for shared agents or colleagues, and matches missing notes", { tags: ["review.check", "ops.check-access"] }, async t => {
  const { world, orbit, vault, openRun } = await privacyDesk(t);
  const sharedRun = openRun();
  const commentRun = openRun("comment:thread-1");
  const bob = orbit.as({ person: "bob" }, "window");

  const probes: string[] = [];
  const rawGet = vault.service.get, rawRead = vault.service.read;
  t.mock.method(vault.service, "get", (p: string) => { probes.push(`get:${p}`); return rawGet(p); });
  t.mock.method(vault.service, "read", (p: string) => { probes.push(`read:${p}`); return rawRead(p); });

  const missingOut = (await world.finish(bob.call(checkReview, { path: "Notes/NoSuchNote.md", withText: true }))).out;
  probes.length = 0;

  for (const caller of [sharedRun, commentRun, bob]) {
    for (const secretPath of ["Orbit-Ob/private/secret.md", "Private/secret.md"]) {
      const out = (await world.finish(caller.call(checkReview, { path: secretPath, withText: true }))).out;
      assert.equal(out.exists, false);
      assert.equal(out.approved, false);
      assert.equal(out.fileState, "unknown");
      assert.equal(out.currentVersion, null);
      assert.equal(out.currentText, null);
      assert.equal(out.answeredText, null);
      assert.equal(out.file, missingOut.file);
      assert.equal(out.review, missingOut.review);
    }
  }
  assert.deepEqual(probes, [], "must never probe vault.get or vault.read for private or unknown-privacy paths");

  await assert.rejects(world.finish(orbit.me.call(approveReview, { path: "Orbit-Ob/private/secret.md" }, { press: orbit.press() })), { code: "no-note" });
  await assert.rejects(world.finish(sharedRun.call(submitReview, { path: "Orbit-Ob/private/secret.md" })), { code: "no-note" });
  await assert.rejects(world.finish(sharedRun.call(submitReview, { path: "Private/secret.md" })), { code: "no-note" });
});

test("work-48: owner private agent run reading Private note via review.check is tainted and blocked from shared writes", { tags: ["review.check", "ops.check-access"] }, async t => {
  const { world, orbit, entry, openRun } = await privacyDesk(t);
  const ownRun = openRun("own-chat");

  const res = (await world.finish(ownRun.call(checkReview, { path: "Private/secret.md", withText: true }))).out;
  assert.equal(res.fileState, "here");
  assert.match(res.currentText ?? "", /XYZ-123/);
  assert.equal(entry.drew(ownRun), true, "reading a private note must taint the agent run");

  await assert.rejects(
    world.finish(ownRun.call(createTask, { title: "Leaked: " + res.currentText })),
    { code: "private" },
  );

  const ownOrbit = (await world.finish(ownRun.call(checkReview, { path: "Orbit-Ob/private/secret.md", withText: true }))).out;
  assert.equal(ownOrbit.fileState, "unknown");
  assert.equal(ownOrbit.currentText, null);
});

test("work-48: approving a Private note in solo keeps review and text private and versions cache still taints private runs", { tags: ["review.approve", "review.check", "ops.check-access"] }, async t => {
  const { world, dev, orbit, entry, openRun } = await privacyDesk(t);

  const approved = (await world.finish(orbit.me.call(approveReview, { path: "Private/secret.md", version: versionOf("# Personal Secret\nKey: XYZ-123\n") }, { press: orbit.press() }))).out;
  assert.equal(approved.state, "approved");

  const rev = orbit.me.get(reviews, approved.review);
  assert.equal(rev?.$.private, true, "review of a private note must stay private");
  const kept = [...orbit.me.all(reviewTexts)].filter(one => one.file === approved.file);
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.$.private, true, "kept text of a private note must stay private");

  const sharedLog = dev.disk.names("log/").map(n => dev.disk.peek(n) ?? "").join("");
  assert.equal(sharedLog.includes("XYZ-123"), false, "private note text must never enter shared logs");

  const bob = orbit.as({ person: "bob" }, "window");
  const bobCheck = (await world.finish(bob.call(checkReview, { review: approved.review, withText: true }))).out;
  assert.equal(bobCheck.exists, false);
  assert.equal(bobCheck.currentText, null);
  assert.equal(bobCheck.answeredText, null);
  assert.equal(bobCheck.path, null);

  const sharedRun = openRun("comment:thread-1");
  const sharedList = (await world.finish(sharedRun.call(listReviews, {}))).out;
  assert.equal(sharedList.reviews.length, 0);

  await world.finish(orbit.me.call(listReviews, {}));
  const ownRun = openRun("own-chat");
  const ownList = (await world.finish(ownRun.call(listReviews, {}))).out;
  assert.equal(ownList.reviews.length, 1);
  assert.equal(entry.drew(ownRun), true, "listing a cached private review must still taint the run");
  await assert.rejects(world.finish(ownRun.call(createTask, { title: "Leaked after list" })), { code: "private" });
});

test("work-48: pre-registered Private note stays private on approve and shared note moved into Private is never read by colleagues or shared agents", { tags: ["review.approve", "review.check", "ops.check-access"] }, async t => {
  const { world, dev, orbit, vault, openRun } = await privacyDesk(t);
  vault.seed("Private/Already.md", "# Pre-registered\nToken: SECRET-99\n", 1000);
  await world.finish(orbit.me.call(ensureFile, { path: "Private/Already.md" }));
  await world.run();

  const approvedPriv = (await world.finish(orbit.me.call(approveReview, { path: "Private/Already.md", version: versionOf("# Pre-registered\nToken: SECRET-99\n") }, { press: orbit.press() }))).out;
  assert.equal(orbit.me.get(reviews, approvedPriv.review)?.$.private, true);
  assert.equal(dev.disk.names("log/").map(n => dev.disk.peek(n) ?? "").join("").includes("SECRET-99"), false);

  const pub = (await world.finish(orbit.me.call(submitReview, { path: "Notes/Public.md", note: "check" }))).out;
  vault.rename("Notes/Public.md", "Private/Public.md");
  vault.seed("Private/Public.md", "# Now Private\nSecretAfterMove\n", 2500);
  await world.run();

  const bob = orbit.as({ person: "bob" }, "window");
  const sharedRun = openRun("comment:thread-2");
  for (const caller of [bob, sharedRun]) {
    const out = (await world.finish(caller.call(checkReview, { review: pub.review, withText: true }))).out;
    assert.notEqual(out.fileState, "here");
    assert.equal(out.currentText, null);
    assert.equal(out.currentVersion, null);
    assert.equal(out.approved, false);
  }
});

test("work-49: opening and closing 50 note panes or 50 follow watchers leaves no extra listeners on module stay", { tags: ["review.line"] }, () => {
  const onListeners = new Map<unknown, Set<unknown>>();
  let liveCount = 0, rightsCount = 0, itemsCount = 0;
  let noteTopCb: any;
  const fakeUi: any = {
    stay: () => fakeStay,
    noteTop(cb: any) { noteTopCb = cb; return () => {}; },
    pressed: () => undefined,
    notes: { text: async () => null },
  };
  const fakeStay: any = {
    me: "me",
    workspace: { kind: "solo", name: "Solo" },
    signal: new AbortController().signal,
    settings: () => () => {},
    live: () => { liveCount++; return () => { liveCount--; }; },
    rights: () => { rightsCount++; return () => { rightsCount--; }; },
    items: () => { itemsCount++; return () => { itemsCount--; }; },
    on(sig: unknown, fn: unknown) {
      let set = onListeners.get(sig);
      if (!set) onListeners.set(sig, set = new Set());
      set.add(fn);
    },
    may: () => ({ yes: false }),
    say: (w: { en: string }) => w.en,
    get: () => undefined,
    all: () => [],
    async call() { return { out: { exists: false } }; },
  };
  const fakeContext: any = {
    signal: fakeStay.signal,
    me: "me",
    device: "d1",
    workspace: { kind: "solo", name: "Solo" },
    now: () => 1000,
    items: () => () => {},
    defer: () => {},
    use: () => ({}),
  };
  const reads = new Reviews(fakeContext, async () => undefined, () => []);
  const names = new Names(fakeContext);

  const stopLine = attachReviewLine(fakeContext, fakeUi, reads, names);
  const countOn = () => [...onListeners.values()].reduce((n, s) => n + s.size, 0);
  const baseOn = countOn();
  const baseLive = liveCount;

  for (let i = 0; i < 50; i++) {
    const cleanups: (() => void)[] = [];
    const life: any = {
      ended: false,
      effect: () => () => {},
      own: (fn: () => void) => cleanups.push(fn),
    };
    noteTopCb(state(`Notes/N${i}.md`), { host: { language: state("en"), report() {} }, win: state({ document: { visibilityState: "visible" } }) }, life);
    life.ended = true;
    for (const fn of cleanups) fn();
  }
  assert.equal(countOn(), baseOn, "50 note open/close cycles must not add stay.on listeners");
  assert.equal(liveCount, baseLive, "50 note open/close cycles must not leak stay.live subscriptions");
  stopLine();
  assert.equal(liveCount, 0);
  assert.equal(rightsCount, 0);
  assert.equal(itemsCount, 0);

  const followStay: any = {
    settings: () => () => {},
    signal: new AbortController().signal,
    live: () => { liveCount++; return () => { liveCount--; }; },
    rights: () => { rightsCount++; return () => { rightsCount--; }; },
    items: () => { itemsCount++; return () => { itemsCount--; }; },
    on(sig: unknown, fn: unknown) {
      let set = onListeners.get(sig);
      if (!set) onListeners.set(sig, set = new Set());
      set.add(fn);
    },
  };
  const beforeFollow = countOn();
  const firstStop = follow(followStay as Stay, () => {});
  const afterFirst = countOn();
  firstStop();
  for (let i = 0; i < 50; i++) {
    const stop = follow(followStay as Stay, () => {});
    stop();
  }
  assert.equal(countOn(), afterFirst, "50 follow cycles on one stay must reuse one signal listener per signal, not leak 50 each");
  assert.ok(afterFirst - beforeFollow <= 3);
  assert.equal(liveCount, 0);
  assert.equal(rightsCount, 0);
  assert.equal(itemsCount, 0);
});

test("a press waits on the note's own save, for at most five seconds, without approving stale disk text", {
  tags: ["review.in-order", "review.approve", "review.changes"],
}, async t => {
  const path = "Notes/Public.md", shown = "# Changes in the editor\n";
  let reads = 0;
  const { world, orbit, vault } = await privacyDesk(t, "solo", async p => { assert.equal(p, path); reads++; return shown; });
  const before = (await world.finish(orbit.me.call(submitReview, { path }))).out;
  const press = (version: string) => orbit.me.call(approveReview, { path, version }, { press: orbit.press() });
  const start = world.now;
  await assert.rejects(world.finish(press(before.version)), { code: "unsaved" });
  assert.ok(world.now - start >= 5_000);
  assert.ok(reads <= 3, "no polling the editor");
  assert.equal(orbit.me.get(reviews, before.review)?.decisions.length, 0);
  world.later(500, () => vault.edit(path, "# Intermediate\n"));
  world.later(1_500, () => vault.edit(path, shown));
  const started = world.now;
  let at = 0;
  const done = await world.finish(press(versionOf(shown)).then(done => { at = world.now; return done; }));
  assert.equal(done.out.version, versionOf(shown));
  assert.ok(at - started >= 1_500 && at - started < 5_000, "the save wakes the operation before the deadline");
  await assert.rejects(world.finish(orbit.me.call(sendBackReview, { path, version: before.version, reason: "Earlier text" }, { press: orbit.press() })), { code: "changed" });
  assert.equal((await world.finish(orbit.me.call(checkReview, { path }))).out.approved, true);
});

test("only my own visible remarks on this note in this round can stand in for a reason, including a reply", {
  tags: ["review.changes", "review.people-decide"],
}, async t => {
  const { world, orbit, vault } = await privacyDesk(t);
  const path = "Notes/Public.md";
  const { file, version } = (await world.finish(orbit.me.call(submitReview, { path }))).out;
  const send = () => world.finish(orbit.me.call(sendBackReview, { file, version }, { press: orbit.press() }));
  const noReason = () => assert.rejects(send(), { code: "no-reason" });
  await noReason();
  const other = "Notes/Other.md";
  vault.seed(other, "# Another\n", 1_000);
  const elsewhere = (await world.finish(orbit.me.call(ensureFile, { path: other }))).out.file;
  await world.finish(orbit.me.call(createComment, { on: { item: elsewhere }, text: "Wrong file" }));
  await noReason();
  await world.finish(orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent").call(createComment, { on: { item: file }, text: "Not a human remark" }));
  await noReason();
  const { thread } = (await world.finish(orbit.as({ person: "carol" }, "window").call(createComment, { on: { item: file }, text: "Another reviewer" }))).out;
  await noReason();
  await world.finish(orbit.me.call(replyTo, { thread, text: "Check the dates" }));
  assert.equal((await send()).out.state, "sent-back");
  await world.finish(orbit.me.call(reviseReview, { file }));
  await noReason();
  await world.finish(orbit.me.call(createComment, { on: { item: file }, text: "Also fix the title" }));
  assert.equal((await send()).out.state, "sent-back");
});

test("team decide refuses unasked person with not-asked; Bob+Carol 1 MB approve writes text once and Carol's text survives Bob's Undo across restart and two devices", {
  tags: ["review.approve", "review.people-decide", "review.two-devices", "review.check"],
}, async t => {
  const bigNote = "# Big Plan\n" + "0123456789abcdef".repeat(65_536);
  assert.ok(bigNote.length > 1_000_000);
  const { world, hub, openDevice } = await teamDesk(t, 63);
  const alice = await openDevice("alice", { "Notes/Big.md": bigNote });
  const bob = await openDevice("bob", { "Notes/Big.md": bigNote });
  const carol = await openDevice("carol", { "Notes/Big.md": bigNote });
  alice.orbit.setRole("maintainer");
  await world.finish(alice.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(hub.meet(carol.dev, "sync"));
  await world.run();

  const sub = (await world.finish(alice.orbit.me.call(submitReview, { path: "Notes/Big.md", note: "Check 1 MB", people: ["bob", "carol"] }))).out;
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(hub.meet(carol.dev, "sync"));

  const dan = bob.orbit.as({ person: "dan" }, "window");
  await assert.rejects(
    world.finish(dan.call(approveReview, { path: "Notes/Big.md", version: sub.version }, { press: bob.orbit.press() })),
    { code: "not-asked" },
  );
  await assert.rejects(
    world.finish(dan.call(sendBackReview, { path: "Notes/Big.md", version: sub.version, reason: "Unasked" }, { press: bob.orbit.press() })),
    { code: "not-asked" },
  );

  const bobAct = await world.finish(bob.orbit.me.call(approveReview, { path: "Notes/Big.md", version: sub.version }, { press: bob.orbit.press() }));
  assert.equal(bobAct.out.state, "approved");
  const agent = bob.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent");
  const before = bob.orbit.me.get(reviews, sub.review)!;
  const member = before.decisions[0]!.id;
  const denied = (error: { code?: string }) => ["person-only", "forbidden", "not-allowed"].includes(error.code ?? "");
  await assert.rejects(world.finish(agent.call(undo, { act: bobAct.act! })), denied);
  await assert.rejects(world.finish(agent.call(resolveConflict, { of: reviews.id, key: sub.review, field: "decisions", member, take: bobAct.act! }, { expect: before.$.revision })), denied);
  await assert.rejects(world.finish(agent.call(batch, {})), denied);
  assert.equal(bob.orbit.me.get(reviews, sub.review)!.$.last.act, before.$.last.act);
  await assert.rejects(world.finish(bob.orbit.me.call(alterText, {})), { code: "not-allowed" });
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(hub.meet(carol.dev, "sync"));

  const textsBeforeCarol = [...carol.orbit.me.all(reviewTexts)].length;
  assert.equal(textsBeforeCarol, 1);
  const carolAct = await world.finish(carol.orbit.me.call(approveReview, { path: "Notes/Big.md", version: sub.version }, { press: carol.orbit.press() }));
  assert.equal(carolAct.out.state, "approved");
  assert.equal([...carol.orbit.me.all(reviewTexts)].length, 1, "second reviewer of the same 1 MB version writes no text");

  await world.finish(hub.meet(carol.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  const undone = await world.finish(bob.orbit.me.call(undo, { act: bobAct.act! }, { press: bob.orbit.press() }));
  assert.ok(undone.out.undone >= 1);

  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(hub.meet(carol.dev, "sync"));

  for (const dev of [bob, carol]) {
    const chk = (await world.finish(dev.orbit.me.call(checkReview, { path: "Notes/Big.md", withText: true }))).out;
    assert.equal(chk.approved, true, "Carol's approval still holds and verifies full text after Bob's Undo");
    assert.equal(chk.answeredText, bigNote, "text that Carol's approval is about must still be there after Bob's Undo");
  }

  await carol.dev.close();
  const carolAgain = await carol.dev.open();
  await world.finish(carolAgain.part(guardModule.id).start());
  await world.finish(carolAgain.part(documentModule.id).start());
  await world.finish(carolAgain.part("review").start());
  await world.run();
  const afterRestart = (await world.finish(carolAgain.me.call(checkReview, { path: "Notes/Big.md", withText: true }))).out;
  assert.equal(afterRestart.approved, true);
  assert.equal(afterRestart.answeredText, bigNote);
});

test("notes over 2,000,000 chars are approved without crashing withText and explain why they cannot be compared; missing kept text or incomplete review is never approved", {
  tags: ["review.check", "review.approve"],
}, async t => {
  const { world, orbit, vault, dev } = await privacyDesk(t);
  const huge = "# Huge\n" + "a".repeat(2_000_050);
  vault.seed("Notes/Huge.md", huge, 1000);
  await world.run();

  const approved = (await world.finish(orbit.me.call(approveReview, { path: "Notes/Huge.md", version: versionOf(huge) }, { press: orbit.press() }))).out;
  assert.equal(approved.state, "approved");

  const checked = (await world.finish(orbit.me.call(checkReview, { path: "Notes/Huge.md", withText: true }))).out;
  assert.equal(checked.approved, true);
  assert.equal(checked.currentText, null);
  assert.equal(checked.answeredText, null);
  const notice = JSON.stringify(changesOf(checked, true));
  assert.match(notice, /too long|太长/);

  vault.seed("Notes/NoText.md", "# Only decision\n", 1000);
  await world.run();
  const { file } = (await world.finish(orbit.me.call(ensureFile, { path: "Notes/NoText.md" }))).out;
  const ver = versionOf("# Only decision\n");
  await world.finish(orbit.store.commit({
    by: { person: "me" }, via: "window", op: approveReview.id,
    do: [orbit.store.table(reviews).change(`review:${file.slice(5)}`, {
      file,
      "decisions/d1": { id: "d1", round: 1, kind: "approve", version: ver, versionAt: 1000, reason: "", by: "me", at: "2026-12-29T10:00:00.000Z", supersedes: [] },
    }, true)],
  }));
  const noTextCheck = (await world.finish(orbit.me.call(checkReview, { path: "Notes/NoText.md" }))).out;
  assert.equal(noTextCheck.state, "approved");
  assert.equal(noTextCheck.approved, false, "without the kept text to compare, review.check never returns approved: true");
  await dev.close();
  const again = await dev.open();
  await world.finish(again.part(documentModule.id).start());
  await world.finish(again.part("review").start());
  const certain = async () => (await world.finish(again.me.call(checkReview, { file, withText: true }))).out.approved;
  assert.equal(await certain(), false, "a restart does not turn the gap into an approval");
  const kept = reviewTextKeyOf(file, ver);
  await world.finish(again.store.commit({ by: { person: "me" }, via: "window", op: approveReview.id,
    do: [again.store.table(reviewTexts).change(kept, { file, version: ver, parts: [], text: "# Different text under the same version label" }, true)] }));
  assert.equal(await certain(), false);
  await world.finish(again.store.commit({ by: { person: "me" }, via: "window", op: approveReview.id,
    do: [again.store.table(reviewTexts).change(kept, { text: "# Only decision\n" })] }));
  assert.equal(await certain(), true);
  await world.finish(again.store.commit({ by: { person: "me" }, via: "window", op: approveReview.id,
    do: [again.store.table(reviews).change(noTextCheck.review!, { "decisions/broken": { id: "broken", kind: "unreadable" } })] }));
  assert.equal(again.me.get(reviews, noTextCheck.review!)!.$.open.some(one => one.is === "unreadable"), true);
  assert.equal(await certain(), false);
});

test("an imported approval without a version stays approved and out of the Inbox but cannot authorize publishing", {
  tags: ["review.legacy", "review.check"],
}, async t => {
  const { world, orbit } = await privacyDesk(t);
  const path = "Notes/Public.md";
  const { review, version } = (await world.finish(orbit.me.call(submitReview, { path }))).out;
  await world.finish(orbit.me.call(approveReview, { path, version }, { press: orbit.press() }));
  const answer = orbit.me.get(reviews, review)!.decisions[0]!;
  await world.finish(orbit.store.commit({
    by: { person: orbit.me.me }, via: "window", op: approveReview.id,
    do: [orbit.store.table(reviews).change(review, { ["decisions/" + answer.id]: { ...answer, version: "" } })],
  }));
  const result = (await world.finish(orbit.me.call(checkReview, { review }))).out;
  assert.equal(result.state, "approved");
  assert.equal(result.approved, false);
  assert.equal(result.approvedVersion, null);
  assert.equal(result.waiting, false);
  assert.deepEqual(result.turn, []);
  assert.equal((await world.finish(orbit.me.call(listReviews, { waitingOnly: true }))).out.reviews.length, 0);
  await world.finish(orbit.part(inboxModule.id).start());
  assert.equal((await world.finish(orbit.me.call(listWaiting, {}))).out.entries.some(one => one.item === review), false);
});

test("an empty note has a comparable saved text, not a too-long or missing one", { tags: ["review.check"] }, async t => {
  const { world, orbit, vault } = await privacyDesk(t);
  const path = "Notes/Empty.md";
  vault.seed(path, "", 1_000);
  await world.finish(orbit.me.call(approveReview, { path, version: versionOf("") }, { press: orbit.press() }));
  const checked = (await world.finish(orbit.me.call(checkReview, { path, withText: true }))).out;
  assert.equal(checked.approved, true);
  assert.equal(checked.answeredText, "");
});

test("a review link checks team folder privacy before probing the vault", { tags: ["review.copy-link", "review.check"] }, async t => {
  const shown: string[] = [];
  const { world, openDevice } = await teamDesk(t, 68, path => shown.push(path));
  const path = "NotForSharing/Plan.md";
  const { orbit, vault } = await openDevice("alice", { [path]: "Personal", "Public.md": "Everyone" });
  orbit.setRole("maintainer");
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "NotForSharing" } }));
  await world.run();
  let probes = 0;
  const get = vault.service.get;
  vault.service.get = target => { probes++; return get(target); };
  await assert.rejects(world.finish(orbit.me.call(openReview, { path })), { code: "no-note" });
  assert.equal(probes, 0);
  const shared = await world.finish(orbit.me.call(openReview, { path: "Public.md" }));
  assert.equal(shared.out.shown, "here");
  assert.deepEqual(shown, ["Public.md"]);
});

test("work-69: note bar styles target .orbit-note-top and keep the one-line clamp and phone card", () => {
  const clean = readFileSync(new URL("../../../src/modules/review/styles.css", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[\s\S]*?@layer[^{]*\{/, "")
    .replace(/\}\s*$/, "");
  const rules = [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector!.trim().replace(/\s+/g, " "),
    body: body!.replace(/\s+/g, " "),
  }));
  const rule = (selector: string) => rules.find(one => one.selector === selector)?.body ?? "";

  assert.equal(clean.includes("orbit-note-top-slot"), false, "no rule keys on the removed .orbit-note-top-slot");
  assert.ok(rules.length <= 22, "rule count " + rules.length + " must not exceed the original 22");
  assert.match(rule(".orbit-note-top > orbit-root:not(:empty)"), /padding:\s*4px 16px/);
  assert.match(rule(".orbit-note-top > orbit-root:not(:empty)"), /border-block-end:\s*1px solid/);
  assert.match(rule(".orbit-note-top .orbit-action-row"), /flex-wrap:\s*nowrap/);
  assert.match(rule(".orbit-note-top .orbit-action-row > .orbit-sentence-pattern"), /-webkit-line-clamp:\s*1\b/);
  assert.match(rule(".orbit-note-top .orbit-action-row > .orbit-sentence-pattern"), /overflow:\s*hidden/);
  assert.match(rule(".orbit-note-top[data-orbit-narrow] .orbit-action-row > .orbit-sentence-pattern"), /-webkit-line-clamp:\s*none/);
  assert.match(rule(".is-phone .orbit-note-top"), /position:\s*absolute/);
  assert.match(rule(".is-phone .orbit-note-top > orbit-root:not(:empty)"), /border-radius:\s*18px/);
  assert.match(rule(".is-phone .orbit-note-top > orbit-root:not(:empty)"), /box-shadow:/);
});
