import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { documentModule, ensureFile, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { approveReview, checkReview, listReviews, reviews, reviewTexts, submitReview } from "../../../src/contracts/review.ts";
import { createTask } from "../../../src/contracts/task.ts";
import {
  agentEntry, contract, files, filesChanged, implement, offer,
  type AgentEntry, type FileChange, type Module,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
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
  vault.seed("Orbit/private/secret.md", "# Top Secret\nSalary: $999,999\n", 1000);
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

test("work-48: review.check never reads Orbit/private or Private notes for shared agents or colleagues, and matches missing notes", { tags: ["review.check", "ops.check-access"] }, async t => {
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
    for (const secretPath of ["Orbit/private/secret.md", "Private/secret.md"]) {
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

  await assert.rejects(world.finish(orbit.me.call(approveReview, { path: "Orbit/private/secret.md" }, { press: orbit.press() })), { code: "no-note" });
  await assert.rejects(world.finish(sharedRun.call(submitReview, { path: "Orbit/private/secret.md" })), { code: "no-note" });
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

  const ownOrbit = (await world.finish(ownRun.call(checkReview, { path: "Orbit/private/secret.md", withText: true }))).out;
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

