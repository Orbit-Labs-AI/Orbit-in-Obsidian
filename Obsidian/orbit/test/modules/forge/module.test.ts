import { documentModule } from "../../../src/contracts/document.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { offer, Orbit, type Gesture } from "../../../src/kernel/index.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { items, type ItemCode, type ItemNow, type Row } from "../../../src/contracts/detail.ts";
import { createProject, projects } from "../../../src/contracts/project.ts";
import { archiveTask, createTask, getTask, tasks, ties } from "../../../src/contracts/task.ts";
import { changed, forgeModule, gitHubEntry, linkItem, readGitHub, type Entry } from "../../../src/contracts/forge.ts";
import { bound } from "../../../src/modules/forge/display.ts";
import { observe } from "../../../src/modules/forge/view.ts";
import { FakeGitHub, issue, repo, response } from "./fake-github.ts";

async function start() {
  const world = new World(), modules = [...taskModules, { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }, { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") }];
  const device = new Device(world, modules, "ada");
  const fake = new FakeGitHub(), raw = new Map<string, string>();
  const vault: Secrets = {
    get: async key => raw.get(key),
    set: async (key, value) => { if (value === null) raw.delete(key); else raw.set(key, value); },
  };
  const begin = async () => {
    device.orbit = await world.finish(Orbit.open(device.host(), modules, {
      ...device.setup(), services: [offer(net, fake.controller.service), offer(secrets, vault)],
    }));
    await world.finish(device.orbit.caughtUp());
  };
  await begin();
  const me = () => device.orbit.me;
  const { out: { project } } = await world.finish(me().call(createProject, { name: "Tools", repositories: [repo] }));
  let load: (() => Promise<Entry>) | undefined;
  const stop = me().items(gitHubEntry, items => { load = items[0]?.load; });
  await world.run();
  stop();
  const entry = await world.finish(load!());
  const change = (token: string | null, press: Gesture = device.orbit.press()) => entry.change(token, me(), press).then(result => "login" in result ? result.login : result.problem);
  const read = async (name = repo) => (await world.finish(me().call(readGitHub, { repository: name, mode: "refresh" }))).out;
  return { device, world, me, fake, raw, vault, change, project, begin, read };
}

test("connecting needs a press, only the device keychain holds the key, and only a bound project is read", { tags: ["forge.account-pinned"] }, async () => {
  const { world, device, raw, change, read, fake, begin } = await start();
  assert.equal((await read()).problem, "signed-out");
  assert.equal(fake.requests.length, 0);
  await assert.rejects(world.finish(change("synthetic-first-entry", {} as Gesture)), { code: "person-only" });
  assert.equal(fake.requests.length, 0);
  assert.equal(await world.finish(change("synthetic-first-entry")), "alice");
  assert.equal(raw.size, 1);
  const answer = await read();
  assert.equal(answer.items.length, 1);
  assert.equal(answer.items[0]?.facts?.mine, true);
  assert.equal((await read("private/other")).problem, "denied");
  assert.ok(fake.requests.every(req => req.user === "alice" && !req.path.includes("private")));
  assert.ok(!JSON.stringify([...device.orbit.me.all(tasks)]).includes("synthetic-first-entry"));
  await device.close();
  for (const disk of [device.disk, device.local]) {
    for (const path of await world.finish(disk.list(""))) assert.ok(!disk.peek(path)?.includes("synthetic-first-entry"));
  }
  await begin();
  assert.equal((await read()).items.length, 1);
  await device.close();
});

test("after a day and a restart offline the list, open item, conversation and waiting task keep their last reading", { tags: ["forge.snapshots"] }, async () => {
  const { fake, world, device, project, change, read, begin, me } = await start();
  await world.finish(change("synthetic-first-entry"));
  fake.items = [{ ...issue(1, true), title: "Only on Alice's device", state: "closed", pull_request: { merged_at: "2026-11-28T12:00:00Z" } }];
  const list = await read();
  const detail = async () => (await world.finish(me().call(readGitHub, { repository: repo, number: 1 }))).out;
  const item = await detail();
  const { out: { task } } = await world.finish(me().call(linkItem, { repository: repo, number: 1, project, wait: true }));
  const ready = async () => (await world.finish(me().call(getTask, { task }))).out.facts?.ready;
  assert.equal(await ready(), true);
  const requests = fake.requests.length;
  await device.close();
  world.now += 86_400_000;
  fake.online = false;
  await begin();
  let loaded = false;
  const stop = me().items(ties, all => { loaded = all.some(item => item.data.kind === "github" && !!item.code); });
  await world.run();
  stop();
  assert.equal(loaded, true, "the task view eagerly loads the GitHub tie source");
  assert.equal(await ready(), true);
  const copy = await read(), thread = await detail();
  assert.equal(copy.source, "copy");
  assert.equal(copy.problem, "offline");
  assert.equal(copy.checked, list.checked);
  assert.equal(copy.partial, false);
  assert.equal(copy.items[0]?.state, "merged");
  assert.equal(thread.checked, item.checked);
  assert.equal(thread.conversation[0]?.body, "Message 1");
  assert.equal(fake.requests.length, requests);
  for (const path of device.disk.names()) assert.ok(!device.disk.peek(path)?.includes("Only on Alice's device"));
  await device.close();
});

for (const how of ["sign out", "switch", "rejection", "withdrawal"] as const) {
  test("device copies cannot survive " + how + " and restart", async () => {
    const { fake, world, device, change, read, begin, me } = await start();
    await world.finish(change("synthetic-first-entry"));
    fake.items[0]!.title = "Retired private title";
    await read();
    const persisted = () => device.local.names().some(path => device.local.peek(path)?.includes("Retired private title"));
    assert.equal(persisted(), true);
    if (how === "sign out" || how === "switch") await world.finish(change(how === "switch" ? "synthetic-second-entry" : null));
    else {
      fake.intercept = () => response(how === "withdrawal" ? 410 : 401);
      await world.finish(me().call(readGitHub, { repository: repo, number: 1 }));
    }
    await world.run();
    assert.equal(persisted(), false);
    await device.close();
    fake.online = false;
    await begin();
    assert.equal((await read()).items.length, 0);
    await device.close();
  });
}

test("switching account aborts a held private answer, rejects an obsolete observer and sign-out drops the secret", { tags: ["forge.account-pinned"] }, async () => {
  const { world, fake, me, device, change, read, raw } = await start();
  await world.finish(change("synthetic-first-entry"));
  fake.items[0]!.title = "Alice only";
  await read();
  const pause = Promise.withResolvers<void>(), seen = Promise.withResolvers<void>();
  fake.intercept = async (url, _, answer) => {
    if (url.pathname.endsWith("/issues")) { seen.resolve(); await pause.promise; }
    return answer;
  };
  const held = me().call(readGitHub, { repository: repo, mode: "refresh" });
  await seen.promise;
  assert.equal(await world.finish(change("synthetic-second-entry")), "bob");
  assert.equal((await held).out.items.length, 0);
  pause.resolve();
  delete fake.intercept;
  fake.items[0]!.title = "Bob only";
  assert.equal((await read()).items[0]?.title, "Bob only");
  assert.equal(fake.requests.at(-1)?.user, "bob");
  const other = device.orbit.as({ person: "someone" }, "window");
  assert.equal((await world.finish(other.call(readGitHub, { repository: repo }))).out.items.length, 0);
  await world.finish(change(null));
  assert.equal(raw.size, 0);
  assert.equal((await read()).problem, "signed-out");
  await device.close();
});

test("the project selected in the view wins when two projects share a repository", async () => {
  const { me, project, world, device } = await start();
  const { out: other } = await world.finish(me().call(createProject, { name: "Docs", repositories: [repo.toLowerCase()] }));
  assert.equal(bound(me(), repo, project)?.key, project);
  assert.equal(bound(me(), repo, other.project)?.key, other.project);
  assert.equal(bound(me(), "another/project", project), undefined);
  await device.close();
});

test("a temporary keychain read failure offers a real retry without asking for a new token", async () => {
  const { world, vault, change, read, begin, device } = await start();
  await world.finish(change("synthetic-first-entry"));
  await device.close();
  const get = vault.get;
  vault.get = async () => { throw new Error("opaque marker"); };
  await begin();
  assert.equal((await read()).problem, "storage");
  vault.get = get;
  assert.equal((await read()).source, "live");
  await device.close();
});

test("the opening read runs through the gate even when the project arrives while drawing the live view", async () => {
  const { world, me, device, change, fake } = await start();
  await world.finish(change("synthetic-first-entry"));
  const end = new AbortController(), stay = device.orbit.stay(me(), end.signal), seen: string[] = [];
  const reader = observe({ now: () => world.now, work: { minute: () => {} }, has: () => true }, stay, end.signal, reading => {
    if (reading) seen.push(reading.problem ?? reading.source);
  });
  const stop = stay.live(projects, {}, rows => reader.start({ repository: rows[0]!.repositories[0]! }));
  await world.run();
  assert.deepEqual(seen, ["live"]);
  assert.equal(fake.requests.filter(req => req.path.includes("/issues")).length, 1);
  stop(); end.abort();
  await device.close();
});

test("one missing issue leaves an open list intact and names the changed repository and number", async () => {
  const { world, me, device, change } = await start();
  await world.finish(change("synthetic-first-entry"));
  const end = new AbortController(), stay = device.orbit.stay(me(), end.signal);
  const events: string[] = [];
  stay.on(changed, event => events.push([event.repository?.toLowerCase(), event.number, event.problem].join(":")));
  let last = "";
  observe({ now: () => world.now, work: { minute: () => {} }, has: () => true }, stay, end.signal, reading => {
    last = reading?.problem ?? reading?.items.map(item => item.number).join(",") ?? "";
  }).start({ repository: repo });
  await world.run();
  assert.equal(last, "1");
  await world.finish(me().call(readGitHub, { repository: repo.toLowerCase(), number: 999 }));
  await world.run();
  assert.equal(last, "1");
  assert.deepEqual(events, ["orbit/tools::", "orbit/tools:999:missing"]);
  end.abort();
  await device.close();
});

test("creating a task skips an archived link but reuses its active replacement", async () => {
  const { me, world, device, change, read, project } = await start();
  await world.finish(change("synthetic-first-entry"));
  await read();
  const point = { repository: repo, number: 1, project };
  const create = async () => (await world.finish(me().call(linkItem, point))).out.task;
  const original = await create();
  await world.finish(me().call(archiveTask, { tasks: [original] }));
  const next = await create();
  assert.notEqual(next, original);
  assert.equal(next, await create());
  assert.equal(me().get(tasks, original)?.archived, true);
  await device.close();
});

test("item actions offer refresh and the two actions of the verified item", async () => {
  const { me, world, device, change } = await start();
  await world.finish(change("synthetic-first-entry"));
  let code: ItemCode | undefined;
  const off = me().items(items, all => { code = all.find(item => item.data.kind === "github")?.code; });
  await world.run();
  const end = new AbortController(), stay = device.orbit.stay(me(), end.signal);
  let now: ItemNow | undefined;
  const stop = code!.watch("github:orbit/tools#1", stay, item => { now = item; });
  await world.run(world.now + 100);
  assert.equal(now?.fate, "here");
  if (now?.fate === "here") assert.deepEqual(now.tools?.map(tool => tool.id), ["refresh", "browser", "copy"]);
  stop(); off(); end.abort();
  await device.close();
});

test("a held login cannot restore a signed-out account or leave its token behind", async () => {
  const { world, fake, raw, change, read, device } = await start();
  const pause = Promise.withResolvers<void>(), seen = Promise.withResolvers<void>();
  fake.intercept = async (_, __, answer) => { seen.resolve(); await pause.promise; return answer; };
  const late = change("synthetic-first-entry");
  await world.run(world.now + 80);
  await seen.promise;
  await world.finish(change(null));
  pause.resolve();
  await world.finish(late);
  assert.equal(raw.size, 0);
  assert.equal((await read()).problem, "signed-out");
  await device.close();
});

test("refused tokens are not retried, and failures of device secrets never show their text", async () => {
  const { world, device, fake, vault, read, change } = await start();
  await world.finish(change("synthetic-first-entry"));
  fake.intercept = () => response(401, { message: "opaque marker" });
  assert.equal((await read()).problem, "rejected");
  const before = fake.requests.length;
  assert.equal((await read()).items.length, 0);
  assert.equal(fake.requests.length, before);
  delete fake.intercept;
  vault.set = async () => { throw new Error("opaque marker"); };
  assert.equal(await world.finish(change("synthetic-second-entry")), "storage");
  assert.ok(!JSON.stringify(device.orbit.problems).includes("opaque marker"));
  await device.close();
});

test("one repository and number create at most one neutral task; a closed or merged item alone satisfies its prerequisite", { tags: ["forge.create-task"] }, async () => {
  const { me, world, device, project, change, read, fake } = await start();
  await world.finish(change("synthetic-first-entry"));
  fake.items = [{ ...issue(1, true), title: "Private title" }, { ...issue(2), title: "Private title", state: "closed" }];
  await read();
  const point = { repository: repo, number: 1, project };
  const { out: made } = await world.finish(me().call(linkItem, point));
  const { out: again } = await world.finish(me().call(linkItem, { ...point, repository: repo.toLowerCase() }));
  assert.equal(made.task, again.task);
  assert.equal([...me().all(tasks)].length, 1);
  assert.ok(!me().get(tasks, made.task)?.title.includes("Private"));
  assert.deepEqual(me().get(tasks, made.task)?.related, ["github:orbit/tools#1"]);
  const { out: { tasks: [task] } } = await world.finish(me().call(createTask, { title: "Release", status: "todo", project }));
  await world.finish(me().call(linkItem, { ...point, task: task!, wait: true }));
  let code: ItemCode | undefined, row: Row | undefined;
  const off = me().items(items, all => { code = all.find(item => item.data.kind === "task")?.code; });
  await world.run();
  const end = new AbortController(), stay = device.orbit.stay(me(), end.signal);
  const stop = code!.parts.prerequisites!.rows!(task!, stay, rows => { row = rows[0]; });
  await world.run();
  const current = () => row;
  assert.equal(current()?.to, "github:orbit/tools#1");
  assert.ok(!current()?.over);
  const ready = async () => (await world.finish(me().call(getTask, { task: task! }))).out.facts?.ready;
  assert.equal(await ready(), false);
  fake.items[0]!.state = "closed";
  fake.items[0]!.pull_request!.merged_at = "2026-11-28T12:00:00Z";
  await read();
  assert.equal(await ready(), true);
  assert.equal(current()?.over, true);
  await world.finish(me().call(readGitHub, { repository: repo, number: 999 }));
  assert.equal(await ready(), true);
  await world.finish(change(null));
  assert.equal(await ready(), false);
  assert.ok(!current()?.over);
  assert.equal(current()?.title, "orbit/tools#1");
  stop(); off(); end.abort();
  await device.close();
});
