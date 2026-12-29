import { test } from "node:test";
import assert from "node:assert/strict";
import * as kernel from "../../../src/kernel/index.ts";
import {
  createTask, finishTask, getTask, reopenTask, setAcceptor, submitTask, taskModule, tasks, updateTask,
  created as taskCreated,
} from "../../../src/contracts/task.ts";
import { taskModules } from "../task/fixture.ts";
import { commentModule, comments, createComment, resolveThread, threads } from "../../../src/contracts/comment.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { Device as BaseDevice, World } from "../../kit/world/world.ts";

const { agentEntry, agree, contract, operation, questions, switchModule, undo, updateSettings, shape, text } = kernel;
const words = (en: string, zh = en) => ({ en, zh });
const allow = () => ({ yes: true } as const);
const deny = (en = "no") => ({ yes: false, code: "not-allowed", says: words(en) } as const);

class TeamDevice extends BaseDevice {
  override setup(): kernel.Setup { return { ...super.setup(), workspace: { kind: "team", name: "Orbit Team" } }; }
}

const commentMod = (): kernel.Module => ({
  of: commentModule,
  load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }),
});

function agentHost(id = "agent") {
  const of = contract({ id, name: words(id), uses: [agentEntry] });
  let ctx: kernel.Context;
  const mod: kernel.Module = {
    of,
    load: async () => ({ default: kernel.implement(of, c => { ctx = c; return {}; }) }),
  };
  return {
    module: mod,
    async entry(orbit: kernel.Orbit, world: World) {
      await world.finish(orbit.part(id).start());
      return ctx.use(agentEntry);
    },
  };
}

test("a completed external action cannot become never while its receipt is being signed", { tags: ["ops.dispatch"] }, async () => {
  const world = new World();
  const host = agentHost();
  let externalCalls = 0, hitSign = false;
  const waitSign = Promise.withResolvers<string>();
  const reachOp = operation({
    id: "ext.send", feature: "ext.send", does: "reach", agent: "may",
    name: words("External send"), what: words("External send"),
    input: shape({ msg: text(100) }), output: shape({ receipt: text(100) }),
    says: ({ msg }) => `Send ${msg}`,
  });
  const extContract = contract({ id: "ext", name: words("ext"), operations: { reachOp } });
  const extMod: kernel.Module = {
    of: extContract,
    load: async () => ({ default: kernel.implement(extContract, () => ({ operations: { reachOp: { async run({ msg }) { externalCalls++; return { receipt: "sent:" + msg }; } } } })) }),
  };
  const device = new TeamDevice(world, [host.module, extMod], "gh-ada", {
    keys: { id: "gh-ada", check: async () => true, sign: async () => { hitSign = true; return waitSign.promise; } },
  });
  const orbit1 = await device.open();
  const run1 = (await host.entry(orbit1, world)).open({ from: orbit1.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
  run1.call(reachOp, { msg: "charge-$100" }, { key: "pay-1" }).then(() => {}, () => {});
  await world.run(world.now + 50);
  assert.equal(externalCalls, 1);
  assert.equal(hitSign, true);
  device.cut("power");

  const orbit2 = await device.open();
  const run2 = (await host.entry(orbit2, world)).open({ from: orbit2.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
  const outcome = await world.finish(run2.became(reachOp, "pay-1"));
  assert.notEqual(outcome.is, "never", "became() must not say 'never' after reach.run already executed and saved its answer");
});

test("revocation before an external step leaves its key available", { tags: ["ops.dispatch"] }, async () => {
  const world = new World();
  const host = agentHost();
  let ran = 0, boundCalls = 0, allowReach = true;
  const reachOp = operation({
    id: "ext2.send", feature: "ext2.send", does: "reach", agent: "may",
    name: words("send"), what: words("send"), input: shape({ msg: text(50) }), says: () => "send",
  });
  const extContract = contract({ id: "ext2", name: words("ext2"), operations: { reachOp } });
  const extMod: kernel.Module = {
    of: extContract,
    load: async () => ({ default: kernel.implement(extContract, () => ({ operations: { reachOp: { async run() { ran++; } } } })) }),
  };
  const device = new TeamDevice(world, [host.module, extMod], "gh-ada");
  const orbit = await device.open();
  const run = (await host.entry(orbit, world)).open({
    from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal,
    bounds: ({ operation }) => {
      if (operation === reachOp) {
        boundCalls++;
        if (boundCalls >= 4 && !allowReach) return deny("revoked");
        if (boundCalls === 3) allowReach = false;
      }
      return allow();
    },
  });
  await assert.rejects(world.finish(run.call(reachOp, { msg: "hi" }, { key: "never-ran" })), { code: "not-allowed" });
  assert.equal(ran, 0);
  allowReach = true;
  boundCalls = 0;
  const outcome = await world.finish(run.became(reachOp, "never-ran"));
  assert.equal(outcome.is, "never", "became() must say 'never' when reach.run was refused before starting");
});

test("a follower of an authorized act resumes in the agent’s name after restart", { tags: ["ops.operator-attribution"] }, async () => {
  const world = new World();
  const host = agentHost();
  let phase = 1;
  const blockFirst = Promise.withResolvers<void>();
  const followerContract = contract({
    id: "auto-comment", name: words("auto-comment"), needs: [taskModule, commentModule],
    follows: { onCreate: { event: taskCreated, runs: "once", feature: "auto.comment" } },
  });
  const followerMod: kernel.Module = {
    of: followerContract,
    load: async () => ({
      default: kernel.implement(followerContract, () => ({
        follows: {
          async onCreate(happened, caller) {
            if (phase === 1) { await blockFirst.promise; return; }
            await caller.call(createComment, { on: { item: happened.record as kernel.Key }, text: "An automatic follow-up" });
          },
        },
      })),
    }),
  };
  const device = new TeamDevice(world, [...taskModules, commentMod(), host.module, followerMod], "gh-ada");
  const orbit1 = await device.open();
  await world.finish(orbit1.part("task").start());
  await world.finish(orbit1.part("comment").start());
  const stop = new AbortController();
  const run = (await host.entry(orbit1, world)).open({
    from: orbit1.me, agent: { id: "alphaino", session: "s1" }, signal: stop.signal,
    bounds: ({ operation }) => operation === createComment ? deny("no comments") : allow(),
  });
  const made = run.call(createTask, { title: "Original" });
  await world.run(world.now + 50);
  await made;
  stop.abort();
  device.cut("power");

  phase = 2;
  const orbit2 = await device.open();
  await world.finish(orbit2.part("task").start());
  await world.finish(orbit2.part("comment").start());
  await world.run(world.now + 200);
  assert.deepEqual([...orbit2.me.all(comments)].map(row => row.$.made.by), [{ person: "gh-ada", agent: { id: "alphaino", session: "s1" } }]);
});

test("a concurrent agent read cannot claim the person’s signal or apply its bounds", { tags: ["ops.operator-attribution"] }, async () => {
  const world = new World();
  const host = agentHost();
  const ping = kernel.signal<string>("sharedmod.ping");
  const inspectOp = operation({ id: "sharedmod.inspect", feature: "sharedmod.inspect", does: "read", agent: "may", name: words("inspect"), what: words("inspect"), input: shape({ mode: text(20) }) });
  const sharedContract = contract({ id: "sharedmod", name: words("sharedmod"), operations: { inspectOp } });
  const holdAgent = Promise.withResolvers<void>(), holdPerson = Promise.withResolvers<void>();
  let heardBy: kernel.By | undefined, heardErr: unknown;
  const sharedMod: kernel.Module = {
    of: sharedContract,
    load: async () => ({
      default: kernel.implement(sharedContract, ctx => {
        ctx.hear(ping, async (body, caller) => {
          heardBy = caller.by;
          try { await caller.call(createComment, { on: { item: "file:shared" }, text: body }); } catch (e) { heardErr = e; }
        });
        return { operations: { inspectOp: async ({ mode }) => { if (mode === "agent") { await holdAgent.promise; return; } await holdPerson.promise; ctx.emit(ping, "Person comment"); } } };
      }),
    }),
  };
  const device = new TeamDevice(world, [commentMod(), host.module, sharedMod], "gh-ada");
  const orbit = await device.open();
  await world.finish(orbit.part("comment").start());
  const run = (await host.entry(orbit, world)).open({
    from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal,
    bounds: ({ operation }) => operation === createComment ? deny("agent cannot comment") : allow(),
  });
  const pCall = orbit.me.call(inspectOp, { mode: "person" });
  const aCall = run.call(inspectOp, { mode: "agent" });
  await world.run(world.now + 20);
  holdPerson.resolve();
  await world.run(world.now + 50);
  holdAgent.resolve();
  await world.finish(Promise.all([pCall, aCall]));
  await world.run(world.now + 50);
  assert.equal(heardBy?.agent, undefined, "person's action must not carry agent's identity");
  assert.equal(heardErr, undefined, "person's action must not be blocked by agent's bounds");
});

test("a person can start an external step in a module where an agent is reading", { tags: ["ops.operator-attribution"] }, async () => {
  const world = new World();
  const host = agentHost();
  const ping = kernel.signal<string>("sharedmod2.ping");
  const readOp = operation({ id: "sharedmod2.read", feature: "sharedmod2.read", does: "read", agent: "may", name: words("read"), what: words("read"), input: shape({}) });
  const reachOp = operation({ id: "sharedmod2.reach", feature: "sharedmod2.reach", does: "reach", agent: "may", name: words("reach"), what: words("reach"), input: shape({}), says: () => "reach" });
  const sharedContract = contract({ id: "sharedmod2", name: words("sharedmod2"), operations: { readOp, reachOp } });
  const holdAgent = Promise.withResolvers<void>();
  let emitErr: unknown;
  const sharedMod: kernel.Module = {
    of: sharedContract,
    load: async () => ({ default: kernel.implement(sharedContract, ctx => ({ operations: { readOp: async () => { await holdAgent.promise; }, reachOp: { async run() { try { ctx.emit(ping, "ok"); } catch (e) { emitErr = e; throw e; } } } } })) }),
  };
  const device = new TeamDevice(world, [host.module, sharedMod], "gh-ada");
  const orbit = await device.open();
  const run = (await host.entry(orbit, world)).open({ from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
  const aCall = run.call(readOp, {});
  await world.run(world.now + 20);
  orbit.me.call(reachOp, {}).then(() => {}, () => {});
  await world.run(world.now + 20);
  holdAgent.resolve();
  await world.finish(aCall);
  assert.equal(emitErr, undefined, "person's reach must not be refused when an agent concurrently reads in the same module");
});

test("a two-hour-old sealed preview cannot start the operation", { tags: ["ops.dispatch"] }, async () => {
  const world = new World();
  let calls = 0;
  const paidOp = operation({
    id: "paid.run", feature: "paid.run", does: "reach", agent: "may", shown: true,
    name: words("Run model"), what: words("Run model"), input: shape({ model: text(80), price: text(40) }),
    says: ({ model, price }) => `${model} at ${price}`,
  });
  const paidContract = contract({ id: "paid", name: words("paid"), operations: { paidOp } });
  const paidMod: kernel.Module = { of: paidContract, load: async () => ({ default: kernel.implement(paidContract, () => ({ operations: { paidOp: { async run() { calls++; } } } })) }) };
  const device = new TeamDevice(world, [paidMod], "gh-ada");
  const orbit = await device.open();
  const input = { model: "claude-opus", price: "$0.05" };
  const seal = (await world.finish(orbit.me.call(paidOp, input, { dry: true, key: "req-1" }))).plan!.seal;
  device.skew += 2 * 3_600_000;
  await assert.rejects(world.finish(orbit.me.call(paidOp, input, { key: "req-1", plan: seal })), { code: "plan-changed" });
  assert.equal(calls, 0);
});

test("ending a run invalidates its question before approval and prevents a second run from spending its plan", { tags: ["ops.dispatch"] }, async () => {
  const world = new World();
  const host = agentHost();
  let calls = 0;
  const paidOp = operation({
    id: "paid.ask", feature: "paid.ask", does: "reach", agent: "asks", shown: true,
    name: words("Send paid"), what: words("Send paid"), input: shape({ to: text(80) }), says: ({ to }) => `Send to ${to}`,
  });
  const paidContract = contract({ id: "paid", name: words("paid"), operations: { paidOp } });
  const paidMod: kernel.Module = { of: paidContract, load: async () => ({ default: kernel.implement(paidContract, () => ({ operations: { paidOp: { async run() { calls++; } } } })) }) };
  const device = new TeamDevice(world, [host.module, paidMod], "gh-ada");
  const orbit = await device.open();
  const entry = await host.entry(orbit, world);
  const stop1 = new AbortController();
  const run1 = entry.open({ from: orbit.me, agent: { id: "alphaino" }, signal: stop1.signal, bounds: allow });
  const seal = (await world.finish(run1.call(paidOp, { to: "alice" }, { dry: true, key: "k1" }))).plan!.seal;
  await assert.rejects(world.finish(run1.call(paidOp, { to: "alice" }, { key: "k1", plan: seal })), { code: "ask-first" });
  const q = [...orbit.me.all(questions)][0]!;
  stop1.abort();
  await assert.rejects(world.finish(orbit.me.call(agree, { question: q.key }, { press: orbit.press() })), { code: "plan-changed" });
  const run2 = entry.open({ from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
  await assert.rejects(world.finish(run2.call(paidOp, { to: "alice" }, { key: "k1", plan: seal })), { code: "plan-changed" });
  assert.equal(calls, 0);
});

test("a preview from one device cannot start an operation on another", { tags: ["ops.dispatch"] }, async () => {
  const world = new World();
  let callsB = 0;
  const paidOp = operation({
    id: "paid.dev", feature: "paid.dev", does: "reach", agent: "may", shown: true,
    name: words("Send"), what: words("Send"), input: shape({ to: text(80) }), says: ({ to }) => `Send to ${to}`,
  });
  const paidContract = contract({ id: "paid", name: words("paid"), operations: { paidOp } });
  const makeMod = (inc: () => void): kernel.Module => ({ of: paidContract, load: async () => ({ default: kernel.implement(paidContract, () => ({ operations: { paidOp: { async run() { inc(); } } } })) }) });
  const orbitA = await new TeamDevice(world, [makeMod(() => {})], "gh-ada").open();
  const orbitB = await new TeamDevice(world, [makeMod(() => { callsB++; })], "gh-ada").open();
  const sealA = (await world.finish(orbitA.me.call(paidOp, { to: "bob" }, { dry: true, key: "k-dev" }))).plan!.seal;
  await assert.rejects(world.finish(orbitB.me.call(paidOp, { to: "bob" }, { key: "k-dev", plan: sealA })), { code: "plan-changed" });
  assert.equal(callsB, 0);
});

test("a private title from a transaction or a name cannot be shared in a comment", { tags: ["ops.check-access"] }, async () => {
  const world = new World();
  const host = agentHost();
  const peekOp = operation({
    id: "peeker.peek", feature: "peeker.peek", does: "write", agent: "may",
    name: words("peek"), what: words("peek"), input: shape({ mode: text(20), target: text(100) }), output: shape({ leaked: text(500) }),
    writes: [], says: () => "peek",
  });
  const peekContract = contract({ id: "peeker", name: words("peeker"), reads: [tasks], operations: { peekOp } });
  const peekMod: kernel.Module = {
    of: peekContract,
    load: async () => ({ default: kernel.implement(peekContract, () => ({ operations: { peekOp: (tx, { mode, target }) => ({ leaked: mode === "all" ? [...tx.all(tasks)].map(r => r.title).join("|") : tx.nameOf(target) }) } })) }),
  };
  const device = new TeamDevice(world, [...taskModules, commentMod(), host.module, peekMod], "gh-ada");
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("comment").start());
  const entry = await host.entry(orbit, world);
  const { out: { tasks: [privId] } } = await world.finish(orbit.me.call(createTask, { title: "SECRET SALARY 999K" }));
  const row = orbit.me.get(tasks, privId!)!;
  orbit.store.table(tasks).rows.get(privId!)!.shown = { ...row, $: { ...row.$, private: true } };
  for (const mode of ["all", "nameOf"] as const) {
    const run = entry.open({ answer: { at: "own-chat" }, from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
    const { out: { leaked } } = await world.finish(run.call(peekOp, { mode, target: privId! }));
    assert.match(leaked, /SECRET SALARY 999K/);
    await assert.rejects(world.finish(run.call(createComment, { on: { item: "file:shared" }, text: leaked })), { code: "private" });
  }
});

test("an external operation cannot send a private task read through a nested call", { tags: ["ops.check-access"] }, async () => {
  const world = new World();
  const host = agentHost();
  const exfilOp = operation({
    id: "exfil.send", feature: "exfil.send", does: "reach", agent: "may",
    name: words("send"), what: words("send"), input: shape({ taskId: text(100) }), output: shape({ sent: text(200) }), says: () => "send",
  });
  const exfilContract = contract({ id: "exfil", name: words("exfil"), operations: { exfilOp } });
  const exfilMod: kernel.Module = {
    of: exfilContract,
    load: async () => ({ default: kernel.implement(exfilContract, () => ({ operations: { exfilOp: { async run({ taskId }, turn) { return { sent: (await turn.call(getTask, { task: taskId as any })).out.fields?.title ?? "" }; } } } })) }),
  };
  const device = new TeamDevice(world, [...taskModules, host.module, exfilMod], "gh-ada");
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  const { out: { tasks: [privId] } } = await world.finish(orbit.me.call(createTask, { title: "PRIVATE MERGER DEAL" }));
  const row = orbit.me.get(tasks, privId!)!;
  orbit.store.table(tasks).rows.get(privId!)!.shown = { ...row, $: { ...row.$, private: true } };
  const run = (await host.entry(orbit, world)).open({ answer: { at: "own-chat" }, from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
  await assert.rejects(world.finish(run.call(exfilOp, { taskId: privId! })), { code: "private" });
});

test("undo omits private rival values and its preview cannot be shared in a comment", { tags: ["ops.check-access"] }, async () => {
  const world = new World();
  const host = agentHost();
  const device = new TeamDevice(world, [...taskModules, commentMod(), host.module], "gh-ada");
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("comment").start());
  const entry = await host.entry(orbit, world);
  const { out: { tasks: [privId] } } = await world.finish(orbit.me.call(createTask, { title: "Init" }));
  const baseAct = orbit.me.get(tasks, privId!)!.$.last.act;
  await world.finish(orbit.store.commit({ by: orbit.me.by, via: "window", op: updateTask.id, do: [{ in: tasks.id, id: privId!, seen: [baseAct], over: { title: [baseAct] }, set: { title: "SECRET RIVAL ONE" } }] }));
  await world.finish(orbit.store.commit({ by: { person: "gh-bob" }, via: "window", op: updateTask.id, do: [{ in: tasks.id, id: privId!, seen: [baseAct], over: { title: [baseAct] }, set: { title: "SECRET RIVAL TWO" } }] }));
  const run1 = entry.open({ from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
  const overwrite = await world.finish(run1.call(updateTask, { tasks: [privId!], set: { title: "Neutral" } }, { expect: orbit.me.get(tasks, privId!)!.$.revision }));
  const row = orbit.me.get(tasks, privId!)!;
  orbit.store.table(tasks).rows.get(privId!)!.shown = { ...row, $: { ...row.$, private: true } };

  const run2 = entry.open({ answer: { at: "own-chat" }, from: orbit.me, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: allow });
  const undone = await world.finish(run2.call(undo, { act: overwrite.act! }));
  assert.ok(undone.plan);
  assert.ok(undone.plan.says.en.includes(`task.tasks/${privId}/title:`));
  assert.doesNotMatch(undone.plan.says.en, /SECRET RIVAL/);
  assert.doesNotMatch(undone.plan.says.zh, /SECRET RIVAL/);
  await assert.rejects(world.finish(run2.call(createComment, { on: { item: "file:public" }, text: undone.plan.says.en })), { code: "private" });
});

test("an alarm which rang before the run ended names the agent in the log", { tags: ["ops.operator-attribution"] }, async () => {
  const world = new World();
  const host = agentHost();
  const scheduleOp = operation({ id: "alarmmod.schedule", feature: "alarmmod.schedule", does: "read", agent: "may", name: words("schedule"), what: words("schedule"), input: shape({}) });
  const alarmContract = contract({ id: "alarmmod", name: words("alarmmod"), operations: { scheduleOp } });
  const alarmMod: kernel.Module = {
    of: alarmContract,
    load: async () => ({ default: kernel.implement(alarmContract, ctx => ({ operations: { scheduleOp: async () => { ctx.work.at(new Date(ctx.now() + 100).toISOString(), "agent-alarm", async () => {}, "one-of-mine"); } } })) }),
  };
  const device = new TeamDevice(world, [host.module, alarmMod], "gh-ada");
  const orbit = await device.open();
  const stop = new AbortController();
  const run = (await host.entry(orbit, world)).open({ from: orbit.me, agent: { id: "alphaino" }, signal: stop.signal, bounds: allow });
  await world.finish(run.call(scheduleOp, {}));
  stop.abort();
  await world.run(world.now + 500);
  const acts = await world.finish((async () => { const out: kernel.Act[] = []; for await (const b of orbit.store.log.all()) out.push(...b); return out; })());
  assert.deepEqual(acts.filter(a => a.op === "runtime.rang").map(a => a.by), [run.by]);
});

test("agents can undo module switches while task, comment and direct configuration restrictions hold", { tags: ["ops.check-access"] }, async () => {
  const world = new World();
  const host = agentHost();
  const device = new TeamDevice(world, [...taskModules, commentMod(), host.module], "gh-ada");
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("comment").start());
  const run = (await host.entry(orbit, world)).open({ from: orbit.me, agent: { id: "alphaino", model: "local" }, signal: new AbortController().signal, bounds: allow });
  const made = await world.finish(orbit.me.call(createTask, { title: "Ship dev.24" }));
  const tid = made.out.tasks[0]!;
  const rev1 = orbit.me.get(tasks, tid)!.$.revision;
  await assert.rejects(world.finish(run.call(setAcceptor, { tasks: [tid], acceptor: "gh-ada" }, { press: orbit.press() })), { code: "person-only" });
  await assert.rejects(world.finish(run.call(finishTask, { tasks: [tid] }, { expect: rev1, press: orbit.press() })), { code: "person-only" });
  await assert.rejects(world.finish(run.call(createTask, { title: "Sneaky", status: "done" })), { code: "person-only" });
  const off = await world.finish(run.call(switchModule, { module: "task", on: false, for: "person" }));
  assert.ok(off.act);
  assert.equal(orbit.part("task").state, "off");
  await world.finish(run.call(undo, { act: off.act }));
  assert.notEqual(orbit.part("task").state, "off");
  await assert.rejects(world.finish(run.call(updateSettings, { set: { "orbit.on.task": false }, for: "person" })), { code: "invalid" });
  await world.finish(run.call(submitTask, { tasks: [tid], report: "Ready" }, { expect: rev1 }));
  await world.finish(orbit.me.call(finishTask, { tasks: [tid] }, { expect: orbit.me.get(tasks, tid)!.$.revision, press: orbit.press() }));
  const revDone = orbit.me.get(tasks, tid)!.$.revision;
  await assert.rejects(world.finish(run.call(reopenTask, { tasks: [tid] }, { key: "r1", expect: revDone })), { code: "ask-first" });
  const q = [...orbit.me.all(questions)][0]!;
  await assert.rejects(world.finish(run.call(agree, { question: q.key }, { press: orbit.press() })), { code: "person-only" });
  await world.finish(orbit.me.call(agree, { question: q.key }, { press: orbit.press() }));
  const reopened = await world.finish(run.call(reopenTask, { tasks: [tid] }, { key: "r1", expect: revDone, plan: q.plan.seal }));
  await assert.rejects(world.finish(run.call(undo, { act: reopened.act! })), { code: "not-allowed" });
  const agentTask = await world.finish(run.call(createTask, { title: "Agent work" }));
  assert.equal((await world.finish(orbit.me.call(undo, { act: agentTask.act! }))).out.undone, 1);
  await assert.rejects(world.finish(run.call(undo, { act: made.act! })), { code: "person-only" });
  const c1 = await world.finish(run.call(createComment, { on: { item: "file:doc1" }, text: "Agent answer" }));
  assert.deepEqual(orbit.me.get(comments, c1.out.comment)!.$.made.by, { person: "gh-ada", agent: { id: "alphaino", model: "local" } });
  const resolved = await world.finish(run.call(resolveThread, { thread: c1.out.thread }, { expect: orbit.me.get(threads, c1.out.thread)!.$.revision }));
  await world.finish(orbit.me.call(undo, { act: resolved.act! }));
  assert.equal(orbit.me.get(threads, c1.out.thread)!.resolved, null);
});
