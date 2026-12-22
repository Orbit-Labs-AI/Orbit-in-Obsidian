import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { withSyncHold, settleHold, whyNotSettled } = require("../sync-hold.js");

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
      const later = async step => { await new Promise(resolve => setImmediate(resolve)); log.push([step]); };
      return { release: () => later("release"), leave: () => later("leave") };
    },
    async releaseHold(id) { log.push(["releaseHold", id]); },
  };
  if (old) delete api.hold;
  return { app: { plugins: { plugins: { "orbit-sync": { api } } } }, log, stopped: () => stopped() };
}
const steps = log => log.map(([name]) => name);

test("work starts only once Orbit Sync has stopped, and Orbit Sync goes on when the work ends", async () => {
  const { app, log, stopped } = vault();
  const run = withSyncHold(app, { reason: "clean-up" }, async () => { log.push(["work"]); return "done"; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(log, [["hold", "clean-up", { operationId: "" }]]);
  stopped();
  assert.equal(await run, "done");
  assert.deepEqual(steps(log), ["hold", "work", "release"]);
});

test("work that fails before changing anything keeps its error and lets sync go on after checking the record", async () => {
  for (const recorded of [false, true]) {
    const { app, log, stopped } = vault();
    const operation = recorded ? { id: "op-1", isOver: () => { log.push(["check"]); return true; } } : null;
    stopped();
    const error = await withSyncHold(app, { reason: "clean-up", operation }, async () => { throw new Error("The disk is full"); }).catch(failure => failure);
    assert.deepEqual([error.message, error.beforeWork, error.syncWaits], ["The disk is full", undefined, undefined]);
    assert.deepEqual(steps(log), recorded ? ["hold", "check", "release"] : ["hold", "release"]);
  }
});

test("the hold of an operation ends only when its own record says that it is over, whether the work ended or failed; a record that cannot be read leaves it", async () => {
  const unreadable = async () => { throw Object.assign(new Error("locked"), { code: "EBUSY" }); };
  for (const fails of [false, true]) for (const [isOver, end] of [[async () => true, "release"], [async () => false, "leave"], [unreadable, "leave"], [async () => undefined, "leave"]]) {
    const { app, log, stopped } = vault(), asked = [];
    stopped();
    const operation = { id: "op-1", isOver: () => { asked.push(steps(log).join()); return isOver(); } };
    const outcome = await withSyncHold(app, { reason: "archiving", operation }, async () => { log.push(["work"]); if (fails) throw new Error("The disk is full"); return "done"; }).catch(error => error);
    assert.deepEqual(log, [["hold", "archiving", { operationId: "op-1" }], ["work"], [end]]);
    assert.deepEqual(asked, ["hold,work"], "the record is asked once, when the work has ended");
    if (!fails) assert.equal(outcome, "done");
    else if (end === "release") assert.deepEqual([outcome.message, outcome.syncWaits], ["The disk is full", undefined]);
    else assert.deepEqual([outcome.message, outcome.syncWaits], ["The disk is full. Sync stays paused until this is finished, so that the team does not receive half of it.", true]);
  }
});

test("an operation that is refused before it began leaves the hold of an earlier attempt alone and never asks for its record", async () => {
  const { app, log, stopped } = vault({ refuse: "Orbit Sync did not stop in time." });
  stopped();
  const error = await withSyncHold(app, { reason: "archiving", operation: { id: "op-1", isOver: () => assert.fail("nothing began") } }, () => assert.fail("nothing begins")).catch(failure => failure);
  assert.deepEqual([error.message, error.beforeWork, error.syncWaits], ["Orbit Sync did not stop in time.", true, undefined]);
  assert.deepEqual(steps(log), ["hold"]);
});

test("a hold that an interrupted operation left behind ends by the same rule", async () => {
  for (const [isOver, ends] of [[async () => true, true], [async () => false, false], [async () => { throw new Error("locked"); }, false]]) {
    const { app, log } = vault();
    await settleHold(app, { id: "op-1", isOver });
    assert.deepEqual(log, ends ? [["releaseHold", "op-1"]] : []);
  }
  await settleHold({ plugins: { plugins: {} } }, { id: "op-1", isOver: async () => true });
});

test("an operation has to name itself and its record, or it does not start", async () => {
  const { app, log, stopped } = vault();
  stopped();
  for (const operation of [{ id: "op-1" }, { id: "", isOver: async () => true }, "op-1"]) await assert.rejects(withSyncHold(app, { reason: "archiving", operation }, () => assert.fail("it starts")), { name: "TypeError" });
  assert.deepEqual(log, []);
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

test("without Orbit Sync the work runs, unless it has to reach the team as a whole", async () => {
  const none = { plugins: { plugins: {} } }, off = vault({ state: "off" });
  off.stopped();
  assert.equal(await withSyncHold(none, { reason: "clean-up" }, async () => "done"), "done");
  assert.equal(await withSyncHold(off.app, { reason: "clean-up" }, async () => "done"), "done");
  const halfDone = { id: "op-1", isOver: async () => false }, stops = async () => { throw new Error("The disk is full"); };
  for (const app of [none, off.app]) await assert.rejects(withSyncHold(app, { reason: "archiving", operation: halfDone }, stops), { message: "The disk is full" }, "nothing is said about a sync that does not run");
  assert.deepEqual(steps(off.log), ["hold", "release", "hold", "leave"], "turning sync on later must not share an interrupted operation");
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
