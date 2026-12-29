import { documentModule } from "../../../src/contracts/document.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { connection, forgeModule, gitHubEntry, readGitHub } from "../../../src/contracts/forge.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { mergePull, react, resolveThread, updateItem, type Account } from "../../../src/contracts/forge-act.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, issue, repo, response } from "./fake-github.ts";

async function desk(t: TestContext, fake = new FakeGitHub()) {
  const world = new World();
  const device = new Device(world, [...taskModules, { of: authModule, load: () => import("../../../src/modules/auth/index.ts") }, { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") }, { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }, { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") }], "alice");
  const values = new Map<string, string>();
  const vault: Secrets = {
    get: async name => values.get(name),
    set: async (name, value) => { if (value === null) values.delete(name); else values.set(name, value); },
  };
  device.orbit = await world.finish(Orbit.open(device.host(), device.modules, {
    ...device.setup(), services: [offer(net, fake.controller.service), offer(secrets, vault)],
  }));
  await world.finish(device.orbit.caughtUp());
  t.after(() => device.close());
  await world.finish(device.orbit.me.call(createProject, { name: "Tools", repositories: [repo] }));
  await world.finish(device.orbit.me.call(readGitHub, { repository: repo, mode: "copy" }));
  let entry: { change: (t: string | null, c: typeof device.orbit.me, p: ReturnType<typeof device.orbit.press>) => Promise<unknown> } | undefined;
  const stop = device.orbit.me.items(gitHubEntry, all => { entry = all[0]?.code; });
  await world.run();
  stop();
  await world.finish(entry!.change("synthetic-first-entry", device.orbit.me, device.orbit.press()));
  const row = device.orbit.me.get(connection, "connection:github")!;
  const account: Account = { host: row.host ?? "github.com", login: "alice", connection: row.revision };
  return { fake, world, device, me: device.orbit.me, press: () => device.orbit.press(), account };
}

test("mergePull pins commit and base, turns 405/409 into refused/changed, detects merge by another, and refreshes item", { tags: ["forge.merge", "forge.commit-pinned"] }, async t => {
  const { fake, world, me, press, account } = await desk(t);
  fake.items = [issue(1, true)];
  fake.pulls.set(1, { head: { sha: "sha-1", ref: "feat" }, base: { ref: "main" }, draft: true });
  const seen = { head: "sha-1", base: "main" };

  await assert.rejects(world.finish(me.call(mergePull, { account, repository: repo, number: 1, seen, method: "squash" }, { key: "m-draft", press: press() })), { code: "changed" });

  fake.pulls.set(1, { head: { sha: "sha-1", ref: "feat" }, base: { ref: "main" }, draft: false });
  fake.intercept = (url, _, ans) => url.pathname.endsWith("/merge") ? response(409, { message: "Head branch was modified" }) : ans;
  await assert.rejects(world.finish(me.call(mergePull, { account, repository: repo, number: 1, seen, method: "merge" }, { key: "m-409", press: press() })), { code: "changed" });

  fake.items = [issue(1, true)];
  fake.pulls.set(1, { head: { sha: "sha-1", ref: "feat" }, base: { ref: "main" }, draft: false });
  fake.intercept = (url, _, ans) => url.pathname.endsWith("/merge") ? response(405, { message: "Merge conflict" }) : ans;
  await assert.rejects(world.finish(me.call(mergePull, { account, repository: repo, number: 1, seen, method: "rebase" }, { key: "m-405", press: press() })), { code: "refused" });
  delete fake.intercept;
  fake.items = [issue(1, true)];
  fake.pulls.set(1, { head: { sha: "sha-1", ref: "feat" }, base: { ref: "main" }, draft: false });

  fake.next = "drop";
  const merged = await world.finish(me.call(mergePull, { account, repository: repo, number: 1, seen, method: "squash" }, { key: "m-ok", press: press() }));
  assert.ok(merged.out.commit.length > 0);
  const after = (await world.finish(me.call(readGitHub, { repository: repo, number: 1, mode: "copy" }))).out;
  assert.equal(after.items[0]?.state, "merged");
});

test("updateItem handles state, ready, labels, mine, reviewers, title guard and already-so idempotency", { tags: ["forge.actions"] }, async t => {
  const { fake, world, me, press, account } = await desk(t);
  fake.items = [issue(1, true)];
  fake.pulls.set(1, { head: { sha: "sha-1", ref: "feat" }, base: { ref: "main" }, draft: true });
  const base = { account, repository: repo, number: 1, title: "Item 1" };

  await assert.rejects(world.finish(me.call(updateItem, { ...base, title: "Stale title", change: { state: "closed" } }, { key: "u-title", press: press() })), { code: "changed" });

  const ready = await world.finish(me.call(updateItem, { ...base, change: { ready: true } }, { key: "u-ready", press: press() }));
  assert.equal(ready.out.already, false);
  const readyAgain = await world.finish(me.call(updateItem, { ...base, change: { ready: true } }, { key: "u-ready-2", press: press() }));
  assert.equal(readyAgain.out.already, true);

  await assert.rejects(world.finish(me.call(updateItem, { ...base, change: { label: "nonexistent", on: true } }, { key: "u-nolab", press: press() })), { code: "no-label" });
  const addLab = await world.finish(me.call(updateItem, { ...base, change: { label: "bug", on: true } }, { key: "u-lab", press: press() }));
  assert.equal(addLab.out.already, false);
  assert.ok(fake.items[0]!.labels.some(l => l.name === "bug"));

  const mine = await world.finish(me.call(updateItem, { ...base, change: { mine: true } }, { key: "u-mine", press: press() }));
  assert.equal(mine.out.already, false);
  assert.ok(fake.items[0]!.assignees.some(u => u.login === "alice"));

  await assert.rejects(world.finish(me.call(updateItem, { ...base, change: { reviewers: ["ben", "ghost-nobody"] } }, { key: "u-nouser", press: press() })), { code: "no-user" });
  const rev = await world.finish(me.call(updateItem, { ...base, change: { reviewers: ["@ben", "cleo"] } }, { key: "u-rev", press: press() }));
  assert.equal(rev.out.already, false);
  const revAgain = await world.finish(me.call(updateItem, { ...base, change: { reviewers: ["BEN"] } }, { key: "u-rev-2", press: press() }));
  assert.equal(revAgain.out.already, true);

  const close = await world.finish(me.call(updateItem, { ...base, change: { state: "closed" } }, { key: "u-close", press: press() }));
  assert.equal(close.out.already, false);
  assert.equal(fake.items[0]!.state, "closed");
});

test("react adds and removes one reaction and resolveThread verifies file, line and title before toggling", { tags: ["forge.reactions", "forge.threads"] }, async t => {
  const { fake, world, me, press, account } = await desk(t);
  fake.items = [issue(1, true)];
  fake.threadDetails.set("T1", { number: 1, path: "src/app.ts", line: 42 });

  await world.finish(me.call(react, { account, repository: repo, number: 1, reaction: "heart", on: true }, { key: "rx-on", press: press() }));
  assert.equal(fake.reactions.get("/issues/1/reactions")?.length, 1);
  await world.finish(me.call(react, { account, repository: repo, number: 1, reaction: "heart", on: false }, { key: "rx-off", press: press() }));
  assert.equal(fake.reactions.get("/issues/1/reactions")?.length, 0);

  await assert.rejects(world.finish(me.call(resolveThread, { account, repository: repo, number: 1, title: "Item 1", thread: "T1", path: "src/other.ts", line: 42, resolved: true }, { key: "th-bad", press: press() })), { code: "changed" });
  await world.finish(me.call(resolveThread, { account, repository: repo, number: 1, title: "Item 1", thread: "T1", path: "src/app.ts", line: 42, resolved: true }, { key: "th-ok", press: press() }));
  assert.equal(fake.threads.get("T1"), true);
  await world.finish(me.call(resolveThread, { account, repository: repo, number: 1, title: "Item 1", thread: "T1", path: "src/app.ts", line: 42, resolved: false }, { key: "th-reopen", press: press() }));
  assert.equal(fake.threads.get("T1"), false);
});
