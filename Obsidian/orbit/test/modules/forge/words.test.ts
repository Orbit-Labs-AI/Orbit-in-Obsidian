import { documentModule } from "../../../src/contracts/document.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { connection, forgeModule, gitHubEntry, readGitHub } from "../../../src/contracts/forge.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { createComment, createIssue, reviewPull, type Account } from "../../../src/contracts/forge-act.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { commentAct, createComposerSender } from "../../../src/modules/forge/acts/words.ts";
import { keyOf } from "../../../src/modules/forge/once.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { comment, FakeGitHub, issue, repo } from "./fake-github.ts";

async function desk(t: TestContext, fake = new FakeGitHub()) {
  const world = new World();
  const device = new Device(world, [...taskModules, { of: authModule, load: () => import("../../../src/modules/auth/index.ts") }, { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") }, { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }, { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") }], "alice");
  const values = new Map<string, string>();
  const vault: Secrets = {
    get: async name => values.get(name),
    set: async (name, value) => { if (value === null) values.delete(name); else values.set(name, value); },
  };
  async function open(first: boolean) {
    device.orbit = await world.finish(Orbit.open(device.host(), device.modules, {
      ...device.setup(), services: [offer(net, fake.controller.service), offer(secrets, vault)],
    }));
    await world.finish(device.orbit.caughtUp());
    if (first) await world.finish(device.orbit.me.call(createProject, { name: "Tools", repositories: [repo] }));
  }
  await open(true);
  t.after(() => device.close());
  async function connect(token: string | null) {
    await world.finish(device.orbit.me.call(readGitHub, { repository: repo, mode: "copy" }));
    let entry: { change: (t: string | null, c: typeof device.orbit.me, p: ReturnType<typeof device.orbit.press>) => Promise<unknown> } | undefined;
    const stop = device.orbit.me.items(gitHubEntry, all => { entry = all[0]?.code; });
    await world.run();
    stop();
    await world.finish(entry!.change(token, device.orbit.me, device.orbit.press()));
  }
  await connect("synthetic-first-entry");
  const account = (): Account => {
    const row = device.orbit.me.get(connection, "connection:github")!;
    return { host: row.host ?? "github.com", login: "alice", connection: row.revision };
  };
  return {
    fake, world, device, connect, account,
    me: () => device.orbit.me,
    press: () => device.orbit.press(),
    async crash() { device.cut("power"); await open(false); },
  };
}

test("comment posts once across drop, crash, double click, account switch, locked item and agent refusal", { tags: ["forge.comment", "forge.outbox", "forge.no-agent-posts"] }, async t => {
  const { fake, world, device, me, press, account, connect, crash } = await desk(t);
  const acc = account();
  const agent = device.orbit.as({ person: "alice", agent: { id: "helper" } }, "tool");
  const req = { account: acc, repository: repo, number: 1, text: "Line 1\r\nLine 2" };
  await assert.rejects(world.finish(agent.call(createComment, req, { key: keyOf(createComment, req, "a") })), { code: "person-only" });

  fake.next = "drop";
  const key = keyOf(createComment, req, "d1");
  const res = await world.finish(me().call(createComment, req, { key, press: press() }));
  assert.ok(res.out.comment > 1);
  assert.equal(fake.comments.filter(c => c.body === req.text).length, 1);

  const req2 = { ...req, text: "After crash" };
  fake.next = "drop";
  const key2 = keyOf(createComment, req2, "d2");
  let stopReLook = true;
  fake.intercept = (url, _, ans) => stopReLook && url.pathname.endsWith("/comments") && fake.comments.some(c => c.body === "After crash")
    ? { status: 503, headers: {}, out: (async function* () {})() } : ans;
  await assert.rejects(world.finish(me().call(createComment, req2, { key: key2, press: press() })), { code: "unsure" });
  stopReLook = false;
  delete fake.intercept;
  await crash();
  const afterCrash = await world.finish(me().call(createComment, req2, { key: key2, press: press() }));
  assert.ok(afterCrash.out.comment > 1);
  assert.equal(fake.comments.filter(c => c.body === "After crash").length, 1);

  fake.items[0]!.locked = true;
  const req3 = { ...req, text: "Locked" };
  await assert.rejects(world.finish(me().call(createComment, req3, { key: keyOf(createComment, req3, "d3"), press: press() })), { code: "changed" });

  fake.items[0]!.locked = false;
  await connect("synthetic-second-entry");
  await assert.rejects(world.finish(me().call(createComment, { ...req, text: "Wrong acct" }, { key: keyOf(createComment, req, "d4"), press: press() })), { code: "account" });
  assert.equal(fake.comments.some(c => c.body === "Wrong acct"), false);
});

test("review pins commit and target branch, blocks self-review and empty request-changes, and recovers across pages", { tags: ["forge.review", "forge.commit-pinned"] }, async t => {
  const { fake, world, me, press, account } = await desk(t);
  fake.items = [{ ...issue(1, true), user: { login: "bob" } }];
  fake.pulls.set(1, { head: { sha: "head-1", ref: "feat" }, base: { ref: "main" } });
  const acc = account(), seen = { head: "head-1", base: "main" };

  await assert.rejects(world.finish(me().call(reviewPull, { account: acc, repository: repo, number: 1, seen, verdict: "changes", text: "   " }, { key: "r-empty", press: press() })), { code: "no-words" });

  fake.pulls.set(1, { head: { sha: "head-2", ref: "feat" }, base: { ref: "main" } });
  await assert.rejects(world.finish(me().call(reviewPull, { account: acc, repository: repo, number: 1, seen, verdict: "approve", text: "LGTM" }, { key: "r-push", press: press() })), { code: "changed" });

  fake.pulls.set(1, { head: { sha: "head-1", ref: "feat" }, base: { ref: "release" } });
  await assert.rejects(world.finish(me().call(reviewPull, { account: acc, repository: repo, number: 1, seen, verdict: "approve", text: "LGTM" }, { key: "r-base", press: press() })), { code: "changed" });

  fake.pulls.set(1, { head: { sha: "head-1", ref: "feat" }, base: { ref: "main" } });
  fake.items[0]!.user = { login: "alice" };
  await assert.rejects(world.finish(me().call(reviewPull, { account: acc, repository: repo, number: 1, seen, verdict: "approve", text: "LGTM" }, { key: "r-own", press: press() })), { code: "own" });

  fake.items[0]!.user = { login: "bob" };
  fake.next = "drop";
  const done = await world.finish(me().call(reviewPull, { account: acc, repository: repo, number: 1, seen, verdict: "approve", text: "Ship it" }, { key: "r-ok", press: press() }));
  assert.ok(done.out.review > 0);
  assert.equal(fake.reviews.filter(r => r.body === "Ship it").length, 1);
});

test("createIssue finds an unanswered issue on page two behind 120 newer issues without duplicating", { tags: ["forge.new-item", "forge.outbox"] }, async t => {
  const { fake, world, me, press, account } = await desk(t);
  const acc = account();
  const req = { account: acc, repository: repo, title: "Need a clock", text: "Exact words" };
  fake.next = "drop";
  const key = keyOf(createIssue, req, "i1");
  let padded = false;
  fake.intercept = (url, _, answer) => {
    if (!padded && url.pathname.endsWith("/issues") && fake.items.some(item => item.title === "Need a clock")) {
      padded = true;
      for (let n = 200; n < 320; n++) fake.items.unshift(issue(n));
    }
    return answer;
  };
  const made = await world.finish(me().call(createIssue, req, { key, press: press() }));
  assert.equal(made.out.number, 2);
  assert.equal(fake.items.filter(item => item.title === "Need a clock").length, 1);
});

test("composer sender checks an edited draft against an earlier unsure post before sending new words", { tags: ["forge.comment", "forge.outbox"] }, async t => {
  const { fake, world, me, press, account } = await desk(t);
  const acc = account();
  let failLookup = true;
  fake.intercept = (url, _, answer) => {
    if (failLookup && url.pathname.endsWith("/comments") && fake.comments.length > 1) return { status: 503, headers: {}, out: (async function* () {})() };
    return answer;
  };
  const { out: read } = await world.finish(me().call(readGitHub, { repository: repo, number: 1 }));
  assert.equal(read.items[0]?.number, 1);
  const send = createComposerSender({
    operation: createComment,
    act: commentAct,
    lineOf: async () => ({
      account: acc,
      get: async path => {
        if (path.includes("/comments")) return { is: "done", data: fake.comments };
        return { is: "done", data: fake.items[0] };
      },
      send: async () => ({ is: "refused", why: "refused" }),
      graph: async () => ({ is: "refused", why: "refused" }),
    }),
    speaker: me(),
    build: text => ({ account: acc, repository: repo, number: 1, text }),
  });

  fake.next = "drop";
  const first = await world.finish(send("Original draft", { key: "draft-1", press: press() }));
  assert.equal(first.ok, false);
  assert.equal(first.code, "unsure");

  failLookup = false;
  delete fake.intercept;
  const second = await world.finish(send("Edited draft", { key: "draft-1", press: press() }));
  assert.equal(second.ok, false);
  assert.equal(second.code, "already");
  assert.equal(fake.comments.some(c => c.body === "Edited draft"), false);
  assert.equal(fake.comments.some(c => c.body === "Original draft"), true);
});
