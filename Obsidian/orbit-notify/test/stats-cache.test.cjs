"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { notifyHost } = require("./helpers/notify.cjs");

test("a statistics reload waits for the previous saves and failed renames leave no temporary files", async t => {
  const folder = ".obsidian/plugins/orbit-notify";
  const { app, host: { disk }, source } = notifyHost(t, { now: "2026-12-04T12:00:00Z", files: { [folder + "/manifest.json"]: "{}" } });
  const { createStatsCache } = source("orbit-notify/src/stats-cache.js");
  const cachePath = folder + "/stats-cache/days-v1.json";
  const gitReader = async () => ({ ignored: async () => true });
  const firstWrite = disk.faults.hold("writeFile", { path: /days-v1\.json\..*\.tmp$/ });
  const c1 = createStatsCache({ app, gitReader });
  const g1 = await c1.open();
  g1.days.set("2026-12-01", { day: "2026-12-01", key: "1:aaa", commits: 1, series: {} });
  g1.dirty = true;
  const savePromise = c1.save();
  await firstWrite.reached;

  g1.days.set("2026-12-02", { day: "2026-12-02", key: "1:bbb", commits: 1, series: {} });
  g1.dirty = true;
  const disposePromise = c1.dispose();

  const c2 = createStatsCache({ app, gitReader });
  const open2Promise = c2.open();
  firstWrite.release();
  await Promise.all([savePromise, disposePromise]);
  const g2 = await open2Promise;
  assert.equal(g2.days.has("2026-12-01"), true, "Hot-reloaded instance sees first flushed day");
  assert.equal(g2.days.has("2026-12-02"), true, "dispose() flushed dirty changes queued during in-flight write");
  assert.equal(c2.stats.removedTemporaries, 0, "Hot-reloaded instance must not delete active .tmp from prior instance");

  g2.days.set("2026-12-03", { day: "2026-12-03", key: "1:ccc", commits: 1, series: {} });
  g2.dirty = true;
  assert.equal(c2.flushSync(), true, "flushSync() writes synchronously and returns true");
  const saved = JSON.parse(disk.text(cachePath));
  assert.ok(saved.days["2026-12-03"], "flushSync() persisted new day synchronously");
  await c2.dispose();

  const c3 = createStatsCache({ app, gitReader });
  const g3 = await c3.open();
  disk.faults.fail("rename", { times: 2, code: "EPERM" });
  g3.dirty = true;
  await c3.save();
  assert.equal(g3.dirty, true, "Failed async rename restores dirty=true");
  const tmpsAfterAsync = disk.paths(folder + "/stats-cache").filter(f => f.endsWith(".tmp"));
  assert.equal(tmpsAfterAsync.length, 0, "Failed async rename cleans up its .tmp file");

  assert.equal(c3.flushSync(), false, "Failed flushSync returns false");
  assert.equal(g3.dirty, true);
  const tmpsAfterSync = disk.paths(folder + "/stats-cache").filter(f => f.endsWith(".tmp"));
  assert.equal(tmpsAfterSync.length, 0, "Failed flushSync cleans up its .tmp file");
  await c3.dispose();
});
