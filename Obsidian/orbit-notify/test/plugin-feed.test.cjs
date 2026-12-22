"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { ActivityFeed, FEED_BUSY_RETRY_MS, IDENTITY_BUSY } = require("../src/feed");

const BASE = "a".repeat(40), HEAD = "b".repeat(40), NEXT = "c".repeat(40);

function fixture({ current = () => true, same = () => true, units = () => [], analyze = async () => ({ rows: [], notices: [] }), thaw = null } = {}) {
  let now = 1_000_000, cursor = { head: BASE, at: 1 }, head = HEAD, signature = "sig-1";
  const ingests = [], thaws = [];
  const delivery = {
    state: { actors: { bob: { feed: 2, inbox: [], recent: [] } } },
    cursor: () => cursor,
    ingest: async (actor, batch) => { ingests.push(batch); if (batch.cursor) cursor = batch.cursor; return { status: "ingested" }; },
    shared: {},
  };
  const graph = () => new Map([[head, [BASE]]]);
  const git = { root: "/vault", gitPath: "git", available: async () => true, head: async () => head, log: async () => [{ sha: head, paths: [] }], graph: async () => graph(), isAncestor: async () => true, blobs: async () => new Map() };
  const api = { getMembers: () => [], workspace: { allowedSource: () => true }, get: () => null, list: () => [], thaw: thaw || (async spec => { thaws.push(spec.keys); return spec.keys.length; }) };
  const feed = new ActivityFeed({ app: { vault: { adapter: { getBasePath: () => "/vault" } } }, delivery, current, sameIdentity: same, parseYaml: () => ({}),
    git: async () => git, headSignature: async () => signature, clock: () => now });
  feed.modules = () => ({
    planBatch: async () => ({ action: "analyze", base: cursor.head, head }),
    groupChanges: commits => ({ units: units(commits) }),
    analyzeBatch: analyze,
    sameText: () => false,
    watchHead: () => () => {},
  });
  return {
    feed, api, ingests, thaws,
    advance: ms => { now += ms; },
    move: sha => { head = sha; signature = `sig-${sha.slice(0, 3)}`; },
    get now() { return now; },
  };
}
const unit = (key, last, sender = "alice") => ({ type: "change", key, sender, paths: [`Notes/${key}.md`], first: last, last, base: BASE, at: 1, finished: true });

test("a moment of Identity diagnostics during a feed run, for the same actor and API, is no Git failure: the status, the failure count and the inbox stay, and the run is asked again soon", async () => {
  let healthy = true;
  const f = fixture({ current: () => healthy });
  const first = await f.feed.run("bob", f.api);
  assert.deepEqual(first, { more: false });
  assert.equal(f.feed.status.state, "ok");
  f.move(NEXT);
  healthy = false;
  const busy = await f.feed.run("bob", f.api);
  assert.deepEqual(busy, { retry: true });
  assert.equal(f.feed.status.state, "ok");
  assert.equal(f.feed.status.failures, 0);
  assert.equal(f.ingests.some(batch => (batch.notices || []).length), false);
  assert.equal(f.feed.retryAt, f.now + FEED_BUSY_RETRY_MS);
  healthy = true;
  assert.deepEqual(await f.feed.run("bob", f.api), {}, "the feed waits out the short retry");
  f.advance(FEED_BUSY_RETRY_MS);
  assert.deepEqual(await f.feed.run("bob", f.api), { more: false });
  assert.equal(f.feed.status.state, "ok");
});

test("an identity that really changed during a run counts as a failure: the cursor stays and the feed backs off", async () => {
  let healthy = true;
  const f = fixture({ current: () => healthy, same: () => false });
  await f.feed.run("bob", f.api);
  f.move(NEXT);
  healthy = false;
  assert.deepEqual(await f.feed.run("bob", f.api), { retryIn: 5000 }, "the caller learns when the next try is due");
  assert.equal(f.feed.status.state, "unavailable");
  assert.equal(f.feed.status.failures, 1);
  assert.notEqual(f.feed.identityError("bob", f.api).code, IDENTITY_BUSY);
});

test("the third failure in a row adds one inbox notice; the cursor stays and the retries back off", async () => {
  const f = fixture();
  f.feed.modules = () => ({ planBatch: async () => { throw new Error("git exploded"); }, groupChanges: () => ({ units: [] }), analyzeBatch: async () => ({ rows: [], notices: [] }), sameText: () => false });
  const delays = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    await f.feed.run("bob", f.api, { force: true });
    delays.push(f.feed.retryAt - f.now);
  }
  assert.deepEqual(delays, [5000, 30000, 120000, 300000]);
  const notices = f.ingests.flatMap(batch => batch.notices || []);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].reason, "feed-unavailable");
  assert.equal(f.ingests.some(batch => batch.cursor), false);
});

test("the feed remembers analyzed changes only while they are in its window, so its session memory stays bounded", async () => {
  let current = [unit("c:one", HEAD), unit("c:two", HEAD)];
  const f = fixture({ units: () => current });
  await f.feed.run("bob", f.api);
  assert.equal(f.feed.memory.done.size, 2);
  f.move(NEXT);
  current = [unit("c:three", NEXT)];
  await f.feed.run("bob", f.api);
  assert.deepEqual([...f.feed.memory.done].map(key => key.split("\0")[0]), ["c:three"]);
});

test("records that several changes of one window refer to are thawed once in that window", async () => {
  const f = fixture({ units: () => [unit("c:one", HEAD), unit("c:two", HEAD)],
    analyze: async ({ journal }) => { await journal.thaw({ keys: ["comment/x", "decision/y"] }); return { rows: [], notices: [] }; } });
  await f.feed.run("bob", f.api);
  assert.deepEqual(f.thaws, [["comment/x", "decision/y"]]);
});

test("the Git feed runs in plain Node: neither it nor what it requires loads Obsidian", () => {
  const { execFileSync } = require("node:child_process");
  const script = "const Module = require('module'); const load = Module._load; Module._load = function (name, ...rest) { if (name === 'obsidian') throw new Error('obsidian loaded'); return load.call(this, name, ...rest); }; require(process.argv[1]); console.log('ok');";
  assert.equal(execFileSync(process.execPath, ["-e", script, require.resolve("../src/feed")], { encoding: "utf8" }).trim(), "ok");
});

test("a batch the delivery refuses for a moment that it marks transient is no Git failure either: the run is asked again soon and nothing is counted", async () => {
  const f = fixture({ same: () => false });
  assert.deepEqual(await f.feed.run("bob", f.api), { more: false });
  const ingest = f.feed.delivery.ingest;
  let refused = 0;
  f.feed.delivery.ingest = async () => { refused++; return { status: "unavailable", transient: true, added: 0, folded: 0, duplicates: 0 }; };
  f.move(NEXT);
  assert.deepEqual(await f.feed.run("bob", f.api), { retry: true });
  assert.ok(refused >= 1);
  assert.equal(f.feed.status.state, "ok");
  assert.equal(f.feed.status.failures, 0);
  assert.equal(f.feed.retryAt, f.now + FEED_BUSY_RETRY_MS);
  f.feed.delivery.ingest = async () => ({ status: "unavailable", added: 0, folded: 0, duplicates: 0 });
  f.advance(FEED_BUSY_RETRY_MS);
  await f.feed.run("bob", f.api);
  assert.equal(f.feed.status.state, "unavailable", "a refusal without the transient mark still counts");
  assert.equal(f.feed.status.failures, 1);
  f.feed.delivery.ingest = ingest;
});
