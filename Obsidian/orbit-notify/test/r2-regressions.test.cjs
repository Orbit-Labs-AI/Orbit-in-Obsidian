"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ActivityFeed } = require("../src/feed");
const { createStatsCache } = require("../src/stats-cache");
const { Navigation } = require("../src/navigate");

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const SHARED_KEY = Symbol.for("orbit.shared.v1");

function feedFixture({ units, analyze, ingest }) {
  let now = 1_000_000;
  let cursor = { head: BASE, at: 1 };
  const delivery = {
    state: { actors: { bob: { feed: 2, inbox: [], recent: [] } } },
    cursor: () => cursor,
    ingest: async (actor, batch) => {
      const res = await ingest(actor, batch);
      if (batch.cursor) cursor = batch.cursor;
      return res || { status: "ingested" };
    },
    shared: {},
  };
  const git = {
    root: "/vault", gitPath: "git",
    available: async () => true,
    head: async () => HEAD,
    log: async () => [{ sha: HEAD, paths: [] }],
    graph: async () => new Map([[HEAD, [BASE]]]),
    isAncestor: async () => true,
    blobs: async () => new Map(),
  };
  const api = { getMembers: () => [], workspace: { allowedSource: () => true }, get: () => null, list: () => [] };
  const feed = new ActivityFeed({
    app: { vault: { adapter: { getBasePath: () => "/vault" } } },
    delivery,
    current: () => true,
    sameIdentity: () => true,
    parseYaml: () => ({}),
    git: async () => git,
    headSignature: async () => "sig-1",
    clock: () => now,
  });
  feed.modules = () => ({
    planBatch: async () => ({ action: "analyze", base: cursor.head, head: HEAD }),
    groupChanges: () => ({ units: units() }),
    analyzeBatch: analyze,
    sameText: () => false,
    watchHead: () => () => {},
  });
  return { feed, api, advance: ms => { now += ms; } };
}

test("BN-P0-2: ActivityFeed commits doneKey only after flush/ingest succeeds and does not swallow units on FATAL sibling failure", async () => {
  const unit1 = { type: "change", key: "c:1", sender: "alice", paths: ["Notes/a.md"], first: HEAD, last: HEAD, base: BASE, at: 10, finished: true };
  let failIngest = true;
  const ingestedRows = [];
  const f1 = feedFixture({
    units: () => [unit1],
    analyze: async ({ scope }) => ({
      rows: scope?.paths?.includes("Notes/a.md") ? [{ id: "r1", kind: "mention", path: "Notes/a.md", at: 10 }] : [],
      notices: [],
    }),
    ingest: async (_actor, batch) => {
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

  const unitA = { type: "change", key: "c:a", sender: "alice", paths: ["Notes/a.md"], first: HEAD, last: HEAD, base: BASE, at: 10, finished: true };
  const unitB = { type: "change", key: "c:b", sender: "carol", paths: ["Notes/b.md"], first: HEAD, last: HEAD, base: BASE, at: 11, finished: true };
  let fatalOnB = true;
  const rows2 = [];
  const f2 = feedFixture({
    units: () => [unitA, unitB],
    analyze: async ({ scope }) => {
      if (!scope?.paths?.length) return { rows: [], notices: [] };
      if (scope.paths.includes("Notes/b.md") && fatalOnB) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return { rows: [{ id: `row-${scope.paths[0]}`, kind: "mention", path: scope.paths[0], at: 10 }], notices: [] };
    },
    ingest: async (_actor, batch) => { rows2.push(...(batch.rows || [])); return { status: "ingested" }; },
  });
  await f2.feed.run("bob", f2.api, { force: true });
  assert.equal(f2.feed.memory.done.size, 0, "FATAL rejection in slice must not commit earlier unit to mem.done");
  fatalOnB = false;
  await f2.feed.run("bob", f2.api, { force: true });
  assert.equal(f2.feed.memory.done.size, 2);
  assert.ok(rows2.some(r => r.id === "row-Notes/a.md"));
  assert.ok(rows2.some(r => r.id === "row-Notes/b.md"));
});

test("BN-P1-5: stats-cache serializes hot-reload writes, flushes dirty dispose(), cleans failed .tmp, and flushSync() is genuinely synchronous", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-stats-r2-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pluginDir = path.join(dir, ".obsidian", "plugins", "orbit-notify");
  fs.mkdirSync(pluginDir, { recursive: true });
  const cachePath = path.join(pluginDir, "stats-cache", "days-v1.json");
  const app = { vault: { configDir: ".obsidian", adapter: { getBasePath: () => dir } } };
  const gitReader = async () => ({ ignored: async () => true });

  let gateResolve = null;
  let holdFirstWrite = true;
  let firstWriteEnteredResolve = null;
  const firstWriteEntered = new Promise(r => { firstWriteEnteredResolve = r; });
  const gatedFs = {
    ...fs,
    promises: {
      ...fs.promises,
      writeFile: async (p, data, enc) => {
        if (holdFirstWrite) {
          holdFirstWrite = false;
          firstWriteEnteredResolve();
          await new Promise(r => { gateResolve = r; });
        }
        return fs.promises.writeFile(p, data, enc);
      },
    },
  };

  const c1 = createStatsCache({ app, gitReader, fs: gatedFs, paths: path });
  const g1 = await c1.open();
  g1.days.set("2026-12-01", { day: "2026-12-01", key: "1:aaa", commits: 1, series: {} });
  g1.dirty = true;
  const savePromise = c1.save();
  await firstWriteEntered;

  g1.days.set("2026-12-02", { day: "2026-12-02", key: "1:bbb", commits: 1, series: {} });
  g1.dirty = true;
  const disposePromise = c1.dispose();

  const c2 = createStatsCache({ app, gitReader, fs, paths: path });
  const open2Promise = c2.open();
  gateResolve();
  await Promise.all([savePromise, disposePromise]);
  const g2 = await open2Promise;
  assert.equal(g2.days.has("2026-12-01"), true, "Hot-reloaded instance sees first flushed day");
  assert.equal(g2.days.has("2026-12-02"), true, "dispose() flushed dirty changes queued during in-flight write");
  assert.equal(c2.stats.removedTemporaries, 0, "Hot-reloaded instance must not delete active .tmp from prior instance");

  g2.days.set("2026-12-03", { day: "2026-12-03", key: "1:ccc", commits: 1, series: {} });
  g2.dirty = true;
  assert.equal(c2.flushSync(), true, "flushSync() writes synchronously and returns true");
  const disk = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  assert.ok(disk.days["2026-12-03"], "flushSync() persisted new day synchronously");
  await c2.dispose();

  const failRenameFs = {
    ...fs,
    renameSync: () => { throw new Error("EPERM renameSync"); },
    promises: {
      ...fs.promises,
      rename: async () => { throw new Error("EPERM rename"); },
    },
  };
  const c3 = createStatsCache({ app, gitReader, fs: failRenameFs, paths: path });
  const g3 = await c3.open();
  g3.dirty = true;
  await c3.save();
  assert.equal(g3.dirty, true, "Failed async rename restores dirty=true");
  const tmpsAfterAsync = fs.readdirSync(path.dirname(cachePath)).filter(f => f.endsWith(".tmp"));
  assert.equal(tmpsAfterAsync.length, 0, "Failed async rename cleans up its .tmp file");

  assert.equal(c3.flushSync(), false, "Failed flushSync returns false");
  assert.equal(g3.dirty, true);
  const tmpsAfterSync = fs.readdirSync(path.dirname(cachePath)).filter(f => f.endsWith(".tmp"));
  assert.equal(tmpsAfterSync.length, 0, "Failed flushSync cleans up its .tmp file");
  await c3.dispose();
});

test("BN-P1-6: Notify Navigation.openDecision forwards ballot and discussion flags in router payload", async () => {
  const calls = [];
  const router = {
    has: route => route === "board.openDecision",
    open: async (route, payload, options) => { calls.push({ route, payload, options }); return true; },
  };
  const ctx = Object.create(Navigation.prototype);
  ctx.app = { [SHARED_KEY]: { router } };
  ctx.boardApi = () => null;
  ctx.provider = () => null;

  await ctx.openDecision("dec-42", { ballot: true, discussion: true, commentId: "c-7" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].route, "board.openDecision");
  assert.deepEqual(calls[0].payload, { id: "dec-42", ballot: true, discussion: true, focusCommentId: "c-7" });
});
