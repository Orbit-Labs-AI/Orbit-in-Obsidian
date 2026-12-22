import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { withSyncHold, whyNotSettled } = require("../sync-hold.js");

function vault({ refuse = null, state = "synced", old = false, status = {}, syncNow = async () => {} } = {}) {
  const log = [];
  let stopped;
  const engineStops = new Promise(resolve => { stopped = resolve; });
  const api = {
    status: () => ({ state, behind: 0, paused: null, ...status }),
    async syncNow() { log.push(["sync"]); await syncNow(status); },
    async hold(reason, options) {
      log.push(["hold", reason, options]);
      await engineStops;
      if (refuse) throw new Error(refuse);
      return { async release() { log.push(["release"]); }, leave() { log.push(["leave"]); } };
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
  const error = await withSyncHold(app, { reason: "clean-up" }, async () => { throw new Error("The disk is full"); }).catch(failure => failure);
  assert.deepEqual([error.message, error.beforeWork], ["The disk is full", undefined]);
  assert.deepEqual(steps(log), ["hold", "release"]);
});

test("work does not start when Orbit Sync does not stop, and the error says that nothing began", async () => {
  const { app, log, stopped } = vault({ refuse: "Orbit Sync did not stop in time." });
  stopped();
  let started = false;
  const error = await withSyncHold(app, { reason: "clean-up" }, async () => { started = true; }).catch(failure => failure);
  assert.deepEqual([error.message, error.beforeWork], ["Orbit Sync did not stop in time.", true]);
  assert.equal(started, false);
  assert.deepEqual(steps(log), ["hold"]);
});

test("work that stops half way can leave Orbit Sync waiting", async () => {
  const { app, log, stopped } = vault();
  stopped();
  await assert.rejects(withSyncHold(app, { reason: "store move", keep: true }, async ({ leave }) => { leave(); throw new Error("Stopped half way"); }), /Stopped half way/);
  assert.deepEqual(log, [["hold", "store move", { operationId: "", keep: true }], ["leave"]]);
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

test("an Orbit Sync of an earlier build or one that has not started refuses the work, and the member reads what to do", async () => {
  let started = false;
  const work = async () => { started = true; }, starting = { plugins: { plugins: { "orbit-sync": {} } } };
  await assert.rejects(withSyncHold(vault({ old: true }).app, { reason: "clean-up" }, work), { code: "PLUGIN_DISABLED", message: /^Nothing was changed: .* Restart Obsidian to finish it, then try again\.$/ });
  for (const required of [false, true]) await assert.rejects(withSyncHold(starting, { reason: "clean-up", required }, work), { code: "NOT_READY", message: /not started yet\..* restart Obsidian\.$/ });
  assert.equal(started, false);
});

test("sync is settled only after a cycle that left nothing to pull, unless nothing here syncs at all", async () => {
  const broken = async () => { throw new Error("offline"); }, late = async status => { status.behind = 1; };
  for (const [options, answer, log] of [
    [{}, "", ["sync"]], [{ state: "offline" }, "sync-not-settled", ["sync"]], [{ status: {}, syncNow: late }, "sync-not-settled", ["sync"]],
    [{ syncNow: broken }, "sync-failed", ["sync"]], [{ status: { paused: { until: 0 } } }, "sync-paused", []], [{ state: "off" }, "", []],
  ]) {
    const { app, log: calls } = vault(options);
    assert.deepEqual([await whyNotSettled(app), steps(calls)], [answer, log]);
  }
  assert.equal(await whyNotSettled({ plugins: { plugins: {} } }), "");
});
