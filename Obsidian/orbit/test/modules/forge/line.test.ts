import assert from "node:assert/strict";
import { test } from "node:test";
import { net, secrets } from "../../../src/contracts/services.ts";
import { Work } from "../../../src/kernel/work.ts";
import type { Context, Speaker } from "../../../src/kernel/index.ts";
import { Session } from "../../../src/modules/forge/session.ts";
import { Device, World } from "../../kit/world/world.ts";
import { FakeGitHub, issue, repo, response } from "./fake-github.ts";

const alice = { host: "github.com", login: "alice", connection: 1 };
const path = "/repos/" + repo, comments = path + "/issues/1/comments";
function start(unlock?: Promise<void>) {
  const world = new World(), stop = new AbortController(), fake = new FakeGitHub();
  const scheduler = new Work(new Device(world, []).clock, (_, error) => { throw error; });
  const changes: string[] = [];
  const work = scheduler.jobs("forge:", stop.signal, () => signal => ({
    signal, call: async (op: { id: string }) => { changes.push(op.id); },
  } as unknown as Speaker), () => async () => assert.fail());
  let revision = 1, sync = () => {};
  const session = new Session({
    work, signal: stop.signal, now: () => world.now, me: "ada", device: "here",
    workspace: { kind: "solo" }, has: (service: unknown) => service === net || service === secrets,
    setting: (setting: { normal: unknown }) => setting.normal, settings() {}, hear() {}, defer() {}, items: () => () => {},
    get: () => ({ revision, cleared: 0, active: {
      base: "https://api.github.com", login: "alice", id: 101, since: new Date(world.now).toISOString(), source: "auto", method: "token", temporary: false,
    } }), live: (_: unknown, __: unknown, changed: () => void) => { sync = changed; },
    use: (service: unknown) => service === net ? fake.controller.service : service === secrets ? {
      get: async () => { await unlock; return JSON.stringify({ revision: 1, base: "https://api.github.com", login: "alice", id: 101, token: "synthetic-first-entry" }); },
      set: async (_: string, value: string | null) => { if (value === null) changes.push("forget"); },
    } : assert.fail(),
    emit: () => {},
  } as unknown as Context);
  return { session, fake, world, stop, scheduler, changes, rotate() { revision++; sync(); } };
}

test("a line is pinned to the confirmed host, login and connection before and after opening", async () => {
  const { fake, session, stop, rotate } = start();
  for (const change of [{ host: "example.org" }, { login: "bob" }, { connection: 2 }])
    await assert.rejects(session.lineOf({ ...alice, ...change }), { code: "account" });
  const line = await session.lineOf(alice);
  for (const target of ["https://example.org/repos/a/b", "//example.org/repos/a/b", "/\\example.org/repos/a/b"])
    assert.equal((await line.get(target, stop.signal)).is, "refused");
  rotate();
  assert.deepEqual(await line.send("POST", comments, { body: "private" }, stop.signal), { is: "refused", why: "account" });
  assert.equal(fake.requests.length, 0);
});

test("one press sends one comment, kept by GitHub but never logged with a credential", async () => {
  const { fake, session, stop } = start(), line = await session.lineOf(alice);
  assert.equal((await line.send("POST", comments, { body: "Add a test" }, stop.signal)).is, "done");
  assert.equal(fake.comments.at(-1)?.body, "Add a test");
  assert.equal(fake.comments.at(-1)?.user.login, alice.login);
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.requests[0]?.follow, false);
  assert.ok(!JSON.stringify(fake).includes("synthetic-first-entry"));
});

test("uncertain deliveries are not retried, and refusals have no effect", async () => {
  const { fake, session, stop } = start(), line = await session.lineOf(alice);
  for (const [next, result, count] of [["refuse", "refused", 1], ["lose", "unsure", 1], ["drop", "unsure", 2]] as const) {
    fake.next = next;
    assert.equal((await line.send("POST", comments, { body: "One" }, stop.signal)).is, result);
    assert.equal(fake.comments.length, count);
  }
  assert.equal(fake.requests.length, 3);
});

test("the stand-in supports pull state, feedback, people and git objects as GitHub resources", async () => {
  const { fake, session, stop } = start(), line = await session.lineOf(alice);
  fake.items = [issue(1, true)];
  const send = async (target: string, body: Record<string, string | string[]>, method: "POST" | "PATCH" | "PUT" = "POST") => {
    const result = await line.send(method, path + target, body, stop.signal);
    assert.equal(result.is, "done", target);
    return result.data as Record<string, unknown>;
  };
  assert.equal((await send("/issues", { title: "New" })).number, 2);
  await send("/issues/1/labels", { labels: ["bug"] });
  await send("/issues/1/assignees", { assignees: ["bob"] });
  await send("/issues/1/reactions", { content: "heart" });
  await send("/pulls/1/reviews", { event: "COMMENT", body: "Test", commit_id: "abc" });
  assert.equal(fake.reviews.at(-1)?.state, "COMMENTED");
  assert.equal((await send("/pulls/1/merge", {}, "PUT")).merged, true);
  assert.equal((await line.graph("mutation { resolveReviewThread(input:{threadId:$id}) { thread{id} } }", { id: "T" }, stop.signal)).is, "done");
  const sha = (await send("/git/blobs", { content: "note" })).sha;
  assert.equal(typeof sha, "string");
  const tree = await send("/git/trees", { base_tree: "old" });
  const commit = await send("/git/commits", { tree: String(tree.sha) });
  await send("/git/refs", { ref: "refs/heads/story", sha: String(commit.sha) });
  assert.equal((await send("/pulls", { title: "Story", head: "story", base: "main" })).number, 3);
  const get = async (target: string) => {
    const answer = await line.get(path + target, stop.signal);
    assert.equal(answer.is, "done", target);
    return JSON.stringify(answer.data);
  };
  assert.match(await get("/issues/1"), /bug/);
  assert.match(await get("/issues/1"), /bob/);
  assert.match(await get("/issues/1/reactions"), /heart/);
  assert.match(await get("/git/ref/heads/story"), new RegExp(String(commit.sha)));
});

test("a connection replaced while unlocking never reaches the stand-in", async () => {
  const held = Promise.withResolvers<void>();
  const { session, rotate, fake } = start(held.promise);
  const line = session.lineOf(alice);
  rotate();
  held.resolve();
  await assert.rejects(line, { code: "account" });
  assert.equal(fake.requests.length, 0);
});

test("a token rejected inside a line forgets both the key and the device copies", async () => {
  const { session, fake, stop, changes, world } = start();
  const line = await session.lineOf(alice);
  await session.read(repo);
  assert.equal(session.copies?.length, 1);
  changes.length = 0;
  fake.intercept = () => response(401);
  assert.deepEqual(await line.get(path + "/issues", stop.signal), { is: "refused", why: "account" });
  await world.run();
  assert.equal(session.copies?.length, 0);
  assert.deepEqual(changes.sort(), ["forge.keep-copies", "forget"]);
});

test("one limit protects both reads and acts and resets exactly when due", async () => {
  const { session, fake, stop, world } = start(), line = await session.lineOf(alice);
  fake.intercept = () => response(429, {}, { "retry-after": "20" });
  assert.equal((await session.read(repo)).problem, "limited");
  const until = world.now + 20_000;
  delete fake.intercept;
  assert.deepEqual(await line.send("POST", comments, { body: "later" }, stop.signal), { is: "refused", why: "limited", until });
  assert.equal(fake.requests.length, 1);
  world.now = until;
  assert.equal((await line.send("POST", comments, { body: "later" }, stop.signal)).is, "done");
});

test("a queued action rechecks its account when a network place opens", async () => {
  const { fake, session, stop, rotate } = start(), line = await session.lineOf(alice);
  const ready = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  fake.intercept = async (_, __, answer) => { if (fake.requests.length === 6) ready.resolve(); await release.promise; return answer; };
  const held = Array.from({ length: 6 }, () => line.get(path + "/issues", stop.signal));
  await ready.promise;
  const sent = line.send("POST", comments, { body: "private" }, stop.signal);
  rotate();
  release.resolve();
  assert.deepEqual(await sent, { is: "refused", why: "account" });
  await Promise.all(held);
  assert.equal(fake.requests.filter(request => request.method === "POST").length, 0);
});

test("background work leaves the last 300 API requests and five searches to the person", async () => {
  const { fake, session, stop, world } = start(), line = await session.lineOf(alice);
  for (const [endpoint, reserve] of [[path + "/issues", "300"], ["/search/issues?q=repo", "5"]] as const) {
    const until = world.now + 60_000;
    fake.intercept = () => response(200, [], { "x-ratelimit-remaining": reserve, "x-ratelimit-reset": String(until / 1000) });
    assert.equal((await line.get(endpoint, stop.signal, true)).is, "done");
    assert.deepEqual(await line.get(endpoint, stop.signal, true), { is: "refused", why: "limited", until });
    assert.equal((await line.get(endpoint, stop.signal)).is, "done");
    world.now = until;
  }
});

test("a request without an answer becomes unsure exactly once at twenty seconds", async () => {
  const { fake, session, stop, world, scheduler } = start(), line = await session.lineOf(alice);
  fake.next = "hang";
  let settled = false;
  const waiting = line.send("POST", comments, { body: "Still here" }, stop.signal).finally(() => { settled = true; });
  await world.run(world.now);
  assert.equal(fake.requests.length, 1);
  await world.run(world.now + 19_999);
  assert.equal(settled, false);
  await world.run(world.now + 1);
  assert.deepEqual(await waiting, { is: "unsure" });
  assert.equal(scheduler.open.timers, 0);
  assert.equal(fake.requests.length, 1);
});

test("only confirmed 4xx refusals are definite after a send; malformed or missing replies are unsure", async () => {
  const { fake, session, stop } = start(), line = await session.lineOf(alice);
  for (const [status, expected] of [[403, "denied"], [404, "missing"], [410, "gone"], [422, "refused"], [503, "unsure"], [201, "unsure"]] as const) {
    fake.intercept = () => status === 201
      ? { status, headers: {}, out: (async function* () { yield new TextEncoder().encode("{"); })() }
      : response(status);
    const reply = await line.send("POST", comments, { body: "comment" }, stop.signal);
    assert.equal(reply.is === "refused" ? reply.why : reply.is, expected);
  }
  fake.online = false;
  assert.deepEqual(await line.send("POST", comments, { body: "comment" }, stop.signal), { is: "refused", why: "offline" });
});
