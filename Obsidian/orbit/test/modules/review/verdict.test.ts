import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { documentModule, ensureFile, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { approveReview, checkReview, listReviews, reviews, reviewTexts, submitReview } from "../../../src/contracts/review.ts";
import { createTask } from "../../../src/contracts/task.ts";
import {
  agentEntry, contract, files, filesChanged, implement, offer,
  type AgentEntry, type Context, type FileChange, type Module, type Stay,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { follow } from "../../../src/modules/review/follow.ts";
import { attachReviewLine } from "../../../src/modules/review/line.ts";
import { Names } from "../../../src/modules/review/names.ts";
import { Reviews } from "../../../src/modules/review/read.ts";
import { state } from "../../../src/ui/index.ts";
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

const bridgeContract = contract({
  id: "test-verdict-signals",
  fixed: true,
  name: { en: "Signals", zh: "信号" },
  what: { en: "Signals", zh: "信号" },
});
const agentHostContract = contract({
  id: "agent",
  uses: [agentEntry],
  name: { en: "Agent", zh: "智能体" },
  what: { en: "Agent", zh: "智能体" },
});

async function privacyDesk(t: TestContext, workspace: "solo" | "team" = "solo") {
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

  const dev = new Device(world, [...modules.filter(m => m.of.id !== "agent"), bridge, agentHost], "me");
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
  return { world, dev, orbit, vault, entry, openRun, reg: () => reg };
}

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

  const approved = (await world.finish(orbit.me.call(approveReview, { path: "Private/secret.md" }, { press: orbit.press() }))).out;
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

  const approvedPriv = (await world.finish(orbit.me.call(approveReview, { path: "Private/Already.md" }, { press: orbit.press() }))).out;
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
  const reads = new Reviews(fakeContext, async () => undefined);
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
