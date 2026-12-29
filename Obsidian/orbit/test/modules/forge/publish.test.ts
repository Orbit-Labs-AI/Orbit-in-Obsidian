import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { connection, forgeModule, gitHubEntry, readGitHub } from "../../../src/contracts/forge.ts";
import type { Account } from "../../../src/contracts/forge-act.ts";
import { checkNote, listPublished, publishNote, recordPublication } from "../../../src/contracts/forge-publish.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { files, offer, Orbit, type FileInfo, type Files } from "../../../src/kernel/index.ts";
import { keyOf } from "../../../src/modules/forge/once.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, repo, response } from "./fake-github.ts";

class MemoryVault implements Files {
  readonly data = new Map<string, Uint8Array>();
  readonly enc = new TextEncoder();
  readonly dec = new TextDecoder();
  put(path: string, text: string | Uint8Array) {
    this.data.set(path, typeof text === "string" ? this.enc.encode(text) : text);
  }
  del(path: string) { this.data.delete(path); }
  *all(): Iterable<FileInfo> {
    for (const [path, bytes] of this.data) yield { path, bytes: bytes.byteLength, changed: 1, folder: false };
  }
  get(path: string): FileInfo | undefined {
    const bytes = this.data.get(path);
    return bytes ? { path, bytes: bytes.byteLength, changed: 1, folder: false } : undefined;
  }
  async read(path: string): Promise<string> {
    const bytes = this.data.get(path);
    if (!bytes) throw new Error("missing");
    return this.dec.decode(bytes);
  }
  async bytes(path: string): Promise<Uint8Array> {
    const bytes = this.data.get(path);
    if (!bytes) throw new Error("missing");
    return bytes;
  }
  async write(path: string, _seen: string | null, text: string): Promise<boolean> {
    this.put(path, text);
    return true;
  }
  async move(from: string, to: string): Promise<boolean> {
    const bytes = this.data.get(from);
    if (!bytes) return false;
    this.data.delete(from);
    this.data.set(to, bytes);
    return true;
  }
  async trash(path: string): Promise<void> { this.data.delete(path); }
}

async function desk(t: TestContext, kind: "solo" | "team" = "team", fake = new FakeGitHub()) {
  const world = new World();
  const vault = new MemoryVault();
  const mods = [...taskModules, { of: authModule, load: () => import("../../../src/modules/auth/index.ts") }, { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") }, { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }, { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") }];
  const device = new Device(world, mods, "alice");
  const secretStore = new Map<string, string>();
  const sec: Secrets = {
    get: async name => secretStore.get(name),
    set: async (name, value) => { if (value === null) secretStore.delete(name); else secretStore.set(name, value); },
  };
  async function open(first: boolean) {
    device.orbit = await world.finish(Orbit.open(device.host(), device.modules, {
      ...device.setup(), workspace: { kind, name: kind === "team" ? "Team" : "" },
      services: [offer(net, fake.controller.service), offer(secrets, sec), offer(files, vault)],
    }));
    await world.finish(device.orbit.caughtUp());
    if (first) await world.finish(device.orbit.me.call(createProject, { name: "Docs", repositories: [repo] }));
  }
  await open(true);
  t.after(() => device.close());
  await world.finish(device.orbit.me.call(readGitHub, { repository: repo, mode: "copy" }));
  let entry: { change: (t: string | null, c: typeof device.orbit.me, p: ReturnType<typeof device.orbit.press>) => Promise<unknown> } | undefined;
  const stop = device.orbit.me.items(gitHubEntry, all => { entry = all[0]?.code; });
  await world.run();
  stop();
  await world.finish(entry!.change("synthetic-first-entry", device.orbit.me, device.orbit.press()));
  const account = (): Account => {
    const row = [...device.orbit.me.all(connection)][0]!;
    return { host: row.host ?? "github.com", login: "alice", connection: row.revision };
  };
  return { fake, world, vault, device, me: () => device.orbit.me, press: () => device.orbit.press(), account, async crash() { device.cut("power"); await open(false); } };
}

test("publish guard blocks private notes, embedded private notes, in-review notes, read-only repos, changed sums and agents", { tags: ["forge.publish-guard", "forge.no-agent-posts"] }, async t => {
  const { fake, world, vault, device, me, press, account } = await desk(t, "team");
  vault.put("Private/secret.md", "# Secret");
  vault.put("guide.md", "---\norbit_review_status: waiting\n---\n# Guide\nBody");
  vault.put("public.md", "# Public\n![[Private/secret.md]]");
  vault.put("ok.md", "# Hello\nClean words");

  const privPlan = (await world.finish(me().call(checkNote, { path: "Private/secret.md" }))).out;
  assert.ok(privPlan.stops.includes("stays-here"));

  const revPlan = (await world.finish(me().call(checkNote, { path: "guide.md" }))).out;
  assert.ok(revPlan.stops.includes("in-review"));

  const embedPlan = (await world.finish(me().call(checkNote, { path: "public.md", ticked: { keep: [], along: [], notes: ["Private/secret.md"] } }))).out;
  assert.ok(embedPlan.stops.includes("stays-here"));

  const agent = device.orbit.as({ person: "alice", agent: { id: "helper" } }, "tool");
  const agentPlan = (await world.finish(agent.call(checkNote, { path: "ok.md" }))).out;
  assert.equal(agentPlan.text, null);

  const okPlan = (await world.finish(me().call(checkNote, { path: "ok.md" }))).out;
  assert.deepEqual(okPlan.stops, []);
  vault.put("ok.md", "# Hello\nModified after preview");
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file: okPlan.file, path: "ok.md", as: "pull", repository: repo, sum: okPlan.sum,
  }, { key: "p-changed", press: press() })), { code: "changed" });
  assert.equal(fake.items.length, 1);

  fake.repoInfo = { default_branch: "main", private: false, permissions: { push: false } };
  const roPlan = (await world.finish(me().call(checkNote, { path: "ok.md" }))).out;
  assert.ok(roPlan.stops.includes("read-only"));
});

test("publish as PR creates one commit, resumes cleanly across a dropped PR reply, rejects Bob's branch move, and tracks publication list", { tags: ["forge.publish-pr", "forge.publish-resume", "forge.publish-record", "forge.published-list"] }, async t => {
  const { fake, world, vault, me, press, account } = await desk(t, "solo");
  vault.put("notes/guide.md", "# 指南\n正文内容\n![[pic.png]]");
  vault.put("notes/pic.png", new Uint8Array([1, 2, 3, 4]));
  const { out: { file } } = await world.finish(me().call(ensureFile, { path: "notes/guide.md" }));

  const plan = (await world.finish(me().call(checkNote, {
    path: "notes/guide.md", as: "pull", ticked: { keep: [], along: ["notes/pic.png"], notes: [] }, message: "Publish guide",
  }))).out;
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.files.length, 2);
  assert.ok(plan.files[0]!.to.startsWith("docs/human/zh-CN/"));

  let dropPull = true;
  fake.intercept = (url, _, ans) => {
    if (dropPull && url.pathname.endsWith("/pulls") && ans.status === 201) {
      dropPull = false;
      return response(503);
    }
    return ans;
  };
  const key = keyOf(publishNote, [file, plan.sum], "pr1");
  const first = await world.finish(me().call(publishNote, {
    account: account(), file, path: "notes/guide.md", as: "pull", repository: repo,
    ticked: plan.ticked, to: plan.files[0]!.to, title: plan.title, message: "Publish guide", sum: plan.sum,
  }, { key, press: press() }));
  assert.equal(first.out.as, "pull");
  assert.equal(fake.items.filter(item => item.pull_request).length, 1);

  const listed = (await world.finish(me().call(listPublished, {}))).out.published;
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.changed, "no");

  vault.put("notes/guide.md", "# 指南\n已修改的正文");
  const listedAfterEdit = (await world.finish(me().call(listPublished, {}))).out.published;
  assert.equal(listedAfterEdit[0]?.changed, "yes");

  const plan2 = (await world.finish(me().call(checkNote, { path: "notes/guide.md", as: "pull", into: first.out.number }))).out;
  const openBranch = plan2.branch!;
  fake.refs.set("heads/" + openBranch, "bobs-new-commit-sha");
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file, path: "notes/guide.md", as: "pull", repository: repo,
    into: first.out.number, to: plan2.files[0]!.to, title: plan2.title, sum: plan2.sum,
  }, { key: "pr-bob-conflict", press: press() })), { code: "changed" });
});

test("publish as issue creates and updates the same issue, flags changedThere, and keeps both concurrent records", { tags: ["forge.publish-issue", "forge.publish-record"] }, async t => {
  const { fake, world, vault, me, press, account } = await desk(t, "solo");
  vault.put("bug.md", "# Bug Report\nSteps to reproduce");
  const { out: { file } } = await world.finish(me().call(ensureFile, { path: "bug.md" }));

  const p1 = (await world.finish(me().call(checkNote, { path: "bug.md", as: "issue" }))).out;
  assert.equal(p1.title, "Bug Report");
  assert.equal(p1.text, "Steps to reproduce");

  const created = await world.finish(me().call(publishNote, {
    account: account(), file, path: "bug.md", as: "issue", repository: repo, title: p1.title, sum: p1.sum,
  }, { key: "iss-1", press: press() }));
  assert.equal(created.out.as, "issue");

  fake.items.find(i => i.number === created.out.number)!.body = "Edited on GitHub by Bob";
  const p2 = (await world.finish(me().call(checkNote, { path: "bug.md", as: "issue" }))).out;
  assert.equal(p2.into?.number, created.out.number);
  assert.equal(p2.into?.changedThere, true);

  await world.finish(me().call(publishNote, {
    account: account(), file, path: "bug.md", as: "issue", repository: repo, into: created.out.number, title: p2.title, sum: p2.sum,
  }, { key: "iss-2", press: press() }));
  assert.equal(fake.items.find(i => i.number === created.out.number)!.body, "Steps to reproduce");

  await world.finish(me().call(recordPublication, {
    file, path: "bug.md", host: "github.com", repository: repo, as: "issue", number: 99, login: "bob", sum: "abc".padEnd(64, "0"),
  }));
  const all = (await world.finish(me().call(listPublished, {}))).out.published;
  assert.equal(all.length, 2);
});
