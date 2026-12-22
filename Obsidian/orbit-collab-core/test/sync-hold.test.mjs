import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { withSyncHold } = require("../sync-hold.js");

function vault({ refuse = null, releaseFails = null, state = "synced", old = false } = {}) {
  const log = [];
  let stopped;
  const engineStops = new Promise(resolve => { stopped = resolve; });
  const api = {
    status: () => ({ state }),
    async hold(reason, options) {
      log.push(["hold", reason, options]);
      await engineStops;
      if (refuse) throw new Error(refuse);
      return { async release() { if (releaseFails) throw new Error(releaseFails); log.push(["release"]); } };
    },
  };
  if (old) delete api.hold;
  return { app: { plugins: { plugins: { "orbit-sync": { api } } } }, log, stopped: () => stopped() };
}
const steps = log => log.map(([name]) => name);

test("work starts only once Orbit Sync has stopped, and Orbit Sync goes on when the work ends", async () => {
  const { app, log, stopped } = vault();
  const run = withSyncHold(app, { reason: "clean-up", operationId: "op-1" }, async () => { log.push(["work"]); return "done"; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(log, [["hold", "clean-up", { operationId: "op-1", keep: false }]]);
  stopped();
  assert.equal(await run, "done");
  assert.deepEqual(steps(log), ["hold", "work", "release"]);
});

test("work that fails lets Orbit Sync go on and keeps its own error", async () => {
  const { app, log, stopped } = vault();
  stopped();
  await assert.rejects(withSyncHold(app, { reason: "clean-up" }, async () => { throw new Error("The disk is full"); }), /The disk is full/);
  assert.deepEqual(steps(log), ["hold", "release"]);
});

test("work does not start when Orbit Sync does not stop", async () => {
  const { app, log, stopped } = vault({ refuse: "Orbit Sync did not stop in time." });
  stopped();
  let started = false;
  await assert.rejects(withSyncHold(app, { reason: "clean-up" }, async () => { started = true; }), /did not stop in time/);
  assert.equal(started, false);
  assert.deepEqual(steps(log), ["hold"]);
});

test("work that stops half way can leave Orbit Sync waiting", async () => {
  const { app, log, stopped } = vault();
  stopped();
  await assert.rejects(withSyncHold(app, { reason: "store move", keep: true }, async ({ leave }) => { leave(); throw new Error("Stopped half way"); }), /Stopped half way/);
  assert.deepEqual(log, [["hold", "store move", { operationId: "", keep: true }]]);
});

test("a hold that cannot be released is told, and the work's own result or error stays", async () => {
  const told = [], onReleaseFailed = error => told.push(error.message);
  const ended = vault({ releaseFails: "The pause file is locked" }), failed = vault({ releaseFails: "The pause file is locked" }), untold = vault({ releaseFails: "The pause file is locked" });
  for (const each of [ended, failed, untold]) each.stopped();
  assert.equal(await withSyncHold(ended.app, { reason: "clean-up", onReleaseFailed }, async () => "done"), "done");
  await assert.rejects(withSyncHold(failed.app, { reason: "clean-up", onReleaseFailed }, async () => { throw new Error("The disk is full"); }), /The disk is full/);
  assert.deepEqual(told, ["The pause file is locked", "The pause file is locked"]);
  await assert.rejects(withSyncHold(untold.app, { reason: "clean-up" }, async () => "done"), /The pause file is locked/);
});

test("without Orbit Sync the work runs, unless it has to reach the team as a whole", async () => {
  const none = { plugins: { plugins: {} } }, off = vault({ state: "off" });
  off.stopped();
  assert.equal(await withSyncHold(none, { reason: "clean-up" }, async () => "done"), "done");
  assert.equal(await withSyncHold(off.app, { reason: "clean-up" }, async () => "done"), "done");
  let started = false;
  const work = async () => { started = true; };
  for (const app of [none, vault({ state: "off" }).app, vault({ state: "unsupported" }).app]) {
    await assert.rejects(withSyncHold(app, { reason: "store move", required: true }, work), { code: "PLUGIN_DISABLED" });
  }
  assert.equal(started, false);
});

test("an Orbit Sync that cannot be held, because it is of an earlier build or has not started, refuses the work", async () => {
  let started = false;
  const starting = { plugins: { plugins: { "orbit-sync": {} } } };
  for (const app of [vault({ old: true }).app, starting]) {
    await assert.rejects(withSyncHold(app, { reason: "clean-up" }, async () => { started = true; }), { code: "PLUGIN_DISABLED" });
  }
  assert.equal(started, false);
});
