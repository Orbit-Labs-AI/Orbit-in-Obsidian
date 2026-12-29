import { documentModule } from "../../../src/contracts/document.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { forgeModule, gitHubEntry, readGitHub } from "../../../src/contracts/forge.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { getPull, getRepository } from "../../../src/contracts/forge-act.ts";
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
  return { fake, world, device, me: device.orbit.me };
}

test("getPull caps 1001 files, drops 210k patches, handles renamed/empty/binary, isolates failed checks, and invalidates on push", { tags: ["forge.partial-lists", "forge.threads", "forge.item"] }, async t => {
  const { fake, world, me } = await desk(t);
  fake.items = [issue(1, true)];
  fake.pulls.set(1, { head: { sha: "commit-1", ref: "feat" }, base: { ref: "main" } });
  const bigFiles = [
    { filename: "huge.txt", status: "modified", additions: 500, deletions: 0, changes: 500, patch: "a".repeat(210_000) },
    { filename: "renamed.ts", previous_filename: "old.ts", status: "renamed", additions: 1, deletions: 1, changes: 2, patch: "@@ -1 +1 @@\n-a\n+b" },
    { filename: "empty.txt", status: "added", additions: 0, deletions: 0, changes: 0 },
    { filename: "logo.png", status: "added", additions: 0, deletions: 0, changes: 0, binary: true },
    ...Array.from({ length: 997 }, (_, i) => ({ filename: `f${i}.ts`, status: "modified", additions: 1, deletions: 0, changes: 1, patch: "+x" })),
  ];
  assert.equal(bigFiles.length, 1001);
  fake.files.set(1, bigFiles);
  fake.commits.set(1, [{ sha: "commit-1", commit: { message: "First line\n\nSecond", author: { name: "Alice", date: "2026-11-28T10:00:00Z" } }, author: { login: "alice" } }]);
  fake.checkRuns.set("commit-1", [
    ...Array.from({ length: 59 }, (_, i) => ({ name: `job-${i}`, status: "completed", conclusion: "success", app: { name: "CI" } })),
    { name: "lint", status: "completed", conclusion: "failure", app: { name: "CI" }, html_url: "https://github.com/Orbit/Tools/runs/9" },
  ]);
  fake.reviewThreads.set(1, [{
    id: "TH1", path: "renamed.ts", line: null, isOutdated: true, isResolved: false,
    comments: [{ databaseId: 7, author: { login: "bob" }, body: "Outdated note", createdAt: "2026-11-28T11:00:00Z" }],
  }]);

  const files = (await world.finish(me.call(getPull, { repository: repo, number: 1, part: "files" }))).out;
  assert.equal(files.head, "commit-1");
  assert.equal(files.files.length, 1000);
  assert.equal(files.partial, true);
  assert.equal(files.files[0]?.without, "large");
  assert.equal(files.files[0]?.patch, undefined);
  assert.equal(files.files[1]?.before, "old.ts");
  assert.equal(files.files[2]?.without, undefined);
  assert.equal(files.files[3]?.without, "binary");

  const checks = (await world.finish(me.call(getPull, { repository: repo, number: 1, part: "checks" }))).out;
  assert.equal(checks.checks.length, 60);
  assert.equal(checks.checks.some(c => c.state === "failure" && c.name === "lint"), true);

  fake.intercept = (url, _, ans) => url.pathname.includes("/check-runs") ? response(503) : ans;
  const failedChecks = (await world.finish(me.call(getPull, { repository: repo, number: 1, part: "checks", mode: "refresh" }))).out;
  assert.equal(failedChecks.partial, true);
  assert.equal(failedChecks.problem, "failed");
  delete fake.intercept;

  const threads = (await world.finish(me.call(getPull, { repository: repo, number: 1, part: "threads" }))).out;
  assert.equal(threads.threads[0]?.line, null);
  assert.equal(threads.threads[0]?.outdated, true);

  fake.pulls.set(1, { head: { sha: "commit-2", ref: "feat" }, base: { ref: "main" } });
  fake.files.set(1, [{ filename: "new.ts", status: "added", additions: 2, deletions: 0, changes: 2, patch: "+new" }]);
  const nextFiles = (await world.finish(me.call(getPull, { repository: repo, number: 1, part: "files" }))).out;
  assert.equal(nextFiles.head, "commit-2");
  assert.equal(nextFiles.files.length, 1);
  assert.equal(nextFiles.files[0]?.path, "new.ts");
});

test("getRepository reads default branch, head checks, private flag, write permission and falls back to copy offline", { tags: ["forge.health"] }, async t => {
  const { fake, world, me } = await desk(t);
  fake.repoInfo = { default_branch: "main", private: true, permissions: { push: true } };
  fake.branches.set("main", { sha: "main-sha-1" });
  fake.checkRuns.set("main-sha-1", [{ name: "build", status: "completed", conclusion: "success", app: { name: "CI" } }]);

  const live = (await world.finish(me.call(getRepository, { repository: repo }))).out;
  assert.equal(live.source, "live");
  assert.equal(live.branch, "main");
  assert.equal(live.head, "main-sha-1");
  assert.equal(live.checks, "success");
  assert.equal(live.private, true);
  assert.equal(live.writes, true);

  fake.online = false;
  const copy = (await world.finish(me.call(getRepository, { repository: repo, mode: "refresh" }))).out;
  assert.equal(copy.source, "copy");
  assert.equal(copy.problem, "offline");
  assert.equal(copy.checks, "success");
});
