"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { notifyHost, identityApi, captureDelivery } = require("./helpers/notify.cjs");

const BASE = "a".repeat(40), HEAD = "b".repeat(40), NEXT = "c".repeat(40);

function fixture(t, { env = notifyHost(t, { now: 1_000_000 }), current = () => true, same = () => true, units = () => [], analyze = async () => ({ rows: [], notices: [] }), accept } = {}) {
  const { app, clock, source, host } = env;
  const { ActivityFeed, FEED_BUSY_RETRY_MS, IDENTITY_BUSY } = source("orbit-notify/src/feed.js");
  const { initialState } = source("orbit-collab-core/notifications.js");
  const state = initialState();
  state.actors.bob = { feed: 2, cursor: { head: BASE, at: 1 }, inbox: [], recent: [], receipts: {}, folds: {}, rebaseline: false };
  const { delivery } = captureDelivery(t, env, { state });
  let head = HEAD, signature = "sig-1";
  const ingests = [], thaws = [];
  const persist = delivery.ingest.bind(delivery);
  delivery.ingest = async (actor, batch, api) => {
    ingests.push(batch);
    if (accept && batch.rows?.length) return accept(actor, batch);
    return persist(actor, batch, api);
  };
  const graph = () => new Map([[head, [BASE]]]);
  const git = { root: host.disk.base, gitPath: "git", available: async () => true, head: async () => head, log: async () => [{ sha: head, paths: [] }], graph: async () => graph(), isAncestor: async () => true, blobs: async () => new Map() };
  const api = { ...identityApi({ members: [] }), thaw: async spec => { thaws.push(spec.keys); return spec.keys.length; } };
  const feed = new ActivityFeed({ app, delivery, current, sameIdentity: same, parseYaml: host.obsidian.parseYaml,
    git: async () => git, headSignature: async () => signature, clock: clock.now });
  t.after(() => feed.dispose());
  feed.modules = () => ({
    planBatch: async () => ({ action: "analyze", base: delivery.cursor("bob").head, head }),
    groupChanges: commits => ({ units: units(commits) }),
    analyzeBatch: analyze,
    sameText: () => false,
    watchHead: () => () => {},
  });
  return {
    feed, api, ingests, thaws, FEED_BUSY_RETRY_MS, IDENTITY_BUSY,
    advance: ms => clock.advance(ms),
    move: sha => { head = sha; signature = `sig-${sha.slice(0, 3)}`; },
    get now() { return clock.now(); },
  };
}
const unit = (key, last, sender = "alice") => ({ type: "change", key, sender, paths: [`Notes/${key}.md`], first: last, last, base: BASE, at: 1, finished: true });

test("a moment of Identity diagnostics during a feed run, for the same actor and API, is no Git failure: the status, the failure count and the inbox stay, and the run is asked again soon", async t => {
  let healthy = true;
  const f = fixture(t, { current: () => healthy });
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
  assert.equal(f.feed.retryAt, f.now + f.FEED_BUSY_RETRY_MS);
  healthy = true;
  assert.deepEqual(await f.feed.run("bob", f.api), {}, "the feed waits out the short retry");
  await f.advance(f.FEED_BUSY_RETRY_MS);
  assert.deepEqual(await f.feed.run("bob", f.api), { more: false });
  assert.equal(f.feed.status.state, "ok");
});

test("an identity that really changed during a run counts as a failure: the cursor stays and the feed backs off", async t => {
  let healthy = true;
  const f = fixture(t, { current: () => healthy, same: () => false });
  await f.feed.run("bob", f.api);
  f.move(NEXT);
  healthy = false;
  assert.deepEqual(await f.feed.run("bob", f.api), { retryIn: 5000 }, "the caller learns when the next try is due");
  assert.equal(f.feed.status.state, "unavailable");
  assert.equal(f.feed.status.failures, 1);
  assert.notEqual(f.feed.identityError("bob", f.api).code, f.IDENTITY_BUSY);
});

test("the third failure in a row adds one inbox notice; the cursor stays and the retries back off", async t => {
  const f = fixture(t);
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

test("the feed remembers analyzed changes only while they are in its window, so its session memory stays bounded", async t => {
  let current = [unit("c:one", HEAD), unit("c:two", HEAD)];
  const f = fixture(t, { units: () => current });
  await f.feed.run("bob", f.api);
  assert.equal(f.feed.memory.done.size, 2);
  f.move(NEXT);
  current = [unit("c:three", NEXT)];
  await f.feed.run("bob", f.api);
  assert.deepEqual([...f.feed.memory.done].map(key => key.split("\0")[0]), ["c:three"]);
});

test("records that several changes of one window refer to are thawed once in that window", async t => {
  const f = fixture(t, { units: () => [unit("c:one", HEAD), unit("c:two", HEAD)],
    analyze: async ({ journal }) => { await journal.thaw({ keys: ["comment/x", "decision/y"] }); return { rows: [], notices: [] }; } });
  await f.feed.run("bob", f.api);
  assert.deepEqual(f.thaws, [["comment/x", "decision/y"]]);
});

test("the Git feed runs in plain Node: neither it nor what it requires loads Obsidian", () => {
  const { execFileSync } = require("node:child_process");
  const script = "const Module = require('module'); const load = Module._load; Module._load = function (name, ...rest) { if (name === 'obsidian') throw new Error('obsidian loaded'); return load.call(this, name, ...rest); }; require(process.argv[1]); console.log('ok');";
  assert.equal(execFileSync(process.execPath, ["-e", script, require.resolve("../src/feed")], { encoding: "utf8" }).trim(), "ok");
});

test("a batch the delivery refuses for a moment that it marks transient is no Git failure either: the run is asked again soon and nothing is counted", async t => {
  const f = fixture(t, { same: () => false });
  assert.deepEqual(await f.feed.run("bob", f.api), { more: false });
  const ingest = f.feed.delivery.ingest;
  let refused = 0;
  f.feed.delivery.ingest = async () => { refused++; return { status: "unavailable", transient: true, added: 0, folded: 0, duplicates: 0 }; };
  f.move(NEXT);
  assert.deepEqual(await f.feed.run("bob", f.api), { retry: true });
  assert.ok(refused >= 1);
  assert.equal(f.feed.status.state, "ok");
  assert.equal(f.feed.status.failures, 0);
  assert.equal(f.feed.retryAt, f.now + f.FEED_BUSY_RETRY_MS);
  f.feed.delivery.ingest = async () => ({ status: "unavailable", added: 0, folded: 0, duplicates: 0 });
  await f.advance(f.FEED_BUSY_RETRY_MS);
  await f.feed.run("bob", f.api);
  assert.equal(f.feed.status.state, "unavailable", "a refusal without the transient mark still counts");
  assert.equal(f.feed.status.failures, 1);
  f.feed.delivery.ingest = ingest;
});

test("the feed retries an unsaved change and the whole slice after a sibling fails", async t => {
  const env = notifyHost(t, { now: 1_000_000 });
  const unit1 = { type: "change", key: "c:1", sender: "alice", path: "Notes/a.md", paths: ["Notes/a.md"], first: HEAD, last: HEAD, base: BASE, at: 10, finished: true };
  let failIngest = true;
  const ingestedRows = [];
  const f1 = fixture(t, { env,
    units: () => [unit1],
    analyze: async ({ scope }) => ({
      rows: scope?.paths?.includes("Notes/a.md") ? [{ id: "r1", kind: "mention", path: "Notes/a.md", at: 10 }] : [],
      notices: [],
    }),
    accept: async (_actor, batch) => {
      if (batch.rows?.length && failIngest) throw new Error("disk error");
      ingestedRows.push(...(batch.rows || []));
      return { status: "ingested" };
    },
  });
  await f1.feed.run("bob", f1.api, { force: true });
  assert.equal(f1.feed.memory.done.size, 0, "Failed ingest must not mark unit done in mem.done");
  assert.equal(ingestedRows.length, 0);

  failIngest = false;
  await f1.feed.run("bob", f1.api, { force: true });
  assert.equal(f1.feed.memory.done.size, 1, "Retry must re-process and commit doneKey after ingest succeeds");
  assert.equal(ingestedRows.length, 1);

  const unitA = { type: "change", key: "c:a", sender: "alice", path: "Notes/a.md", paths: ["Notes/a.md"], first: HEAD, last: HEAD, base: BASE, at: 10, finished: true };
  const unitB = { type: "change", key: "c:b", sender: "carol", path: "Notes/b.md", paths: ["Notes/b.md"], first: HEAD, last: HEAD, base: BASE, at: 11, finished: true };
  let fatalOnB = true;
  const rows2 = [];
  const f2 = fixture(t, { env,
    units: () => [unitA, unitB],
    analyze: async ({ scope }) => {
      if (!scope?.paths?.length) return { rows: [], notices: [] };
      if (scope.paths.includes("Notes/b.md") && fatalOnB) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return { rows: [{ id: `row-${scope.paths[0]}`, kind: "mention", path: scope.paths[0], at: 10 }], notices: [] };
    },
    accept: async (_actor, batch) => { rows2.push(...(batch.rows || [])); return { status: "ingested" }; },
  });
  await f2.feed.run("bob", f2.api, { force: true });
  assert.equal(f2.feed.memory.done.size, 0, "FATAL rejection in slice must not commit earlier unit to mem.done");
  fatalOnB = false;
  await f2.feed.run("bob", f2.api, { force: true });
  assert.equal(f2.feed.memory.done.size, 2);
  assert.ok(rows2.some(r => r.id === "row-Notes/a.md"));
  assert.ok(rows2.some(r => r.id === "row-Notes/b.md"));
});
