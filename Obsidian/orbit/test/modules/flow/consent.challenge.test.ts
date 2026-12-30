import { test } from "node:test";
import assert from "node:assert/strict";
import { cannot, requests, startRequest, type Terms } from "../../../src/contracts/agent.ts";
import { threads } from "../../../src/contracts/comment.ts";
import {
  automations, flowModule, listAutomations, recordRun, requestOf, runs, turnOff, turnOn,
} from "../../../src/contracts/flow.ts";
import { archiveTask, createTask, created, deleteTask, tasks } from "../../../src/contracts/task.ts";
import { Refusal, switchModule, undo, type Change } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device } from "../../kit/world/world.ts";
import { Desk, TEXT } from "../agent/desk.ts";
import { hands } from "../decision/fixture.ts";
import { anchor, detail, editor, module as task, project, proven } from "../task/fixture.ts";

const day = 86_400_000;
const ask = "Check the printing notes for the new task.";
const flow = { of: flowModule, load: () => import("../../../src/modules/flow/index.ts") };

async function enabled() {
  const tool = hands(), desk = new Desk({ more: [editor, detail, project, anchor, task, flow, tool.module, proven("ada")] });
  const { world, device, program } = desk, advance = world.run.bind(world);
  world.run = (until = world.now + 2_000) => advance(until);
  world.now += day / 2;
  const host = device.host.bind(device), setup = device.setup.bind(device);
  device.host = () => ({ ...host(), privacy: { tell() {} } });
  device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Print shop" } });
  const open = async () => {
    await desk.open();
    for (const id of ["tool", "task", "flow"]) await desk.soon(desk.orbit.part(id).start());
  };
  await open();
  const { model, thinking, account, destination } = program.current;
  const agreed = { model, thinking, account, destination }, when = created.id;
  const press = () => ({ press: desk.orbit.press() });
  const { automation } = (await desk.soon(desk.orbit.me.call(turnOn, { automation: null, when, ask, agreed }, press()))).out;
  const make = async (title: string, count = 0) => {
    const subtasks = Array.from({ length: count }, (_, n) => ({ title: title + " part " + n }));
    return desk.soon(desk.orbit.me.call(createTask, { title, ...count && { subtasks } }, press()));
  };
  const restart = async () => { await device.close(); await open(); };
  const history = () => [...desk.orbit.me.all(runs)];
  const last = async () => (await desk.soon(desk.orbit.me.call(listAutomations, {}))).out.automations[0]!.last;
  const off = () => desk.soon(desk.orbit.me.call(turnOff, { automation }, { expect: desk.orbit.me.get(automations, automation)!.$.revision }));
  const termsPending = () => {
    const pending = Promise.withResolvers<Terms>();
    let began = false;
    program.terms = async () => { began = true; return pending.promise; };
    return () => { assert.ok(began, "the driver was looking up terms"); pending.resolve(program.current); };
  };
  return { desk, program, device, world, make, press, history, last, open, restart, automation, agreed, off, termsPending, tool };
}

test("one act with ten subtasks asks once, replies on the parent, survives restart and lets me undo the answer", { tags: ["flow.automation", "flow.run"] }, async () => {
  const { desk, make, program, restart, history, press } = await enabled();
  const parent = (await make("Print the book", 10)).out.tasks[0]!;
  await desk.pass();
  assert.deepEqual(history().map(row => [row.on, row.state]), [[parent, "asked"]]);
  assert.deepEqual(program.runs.map(one => one.ask.words), [ask]);
  const [answer] = desk.by(TEXT);
  assert.equal(desk.all().length, 1);
  assert.equal(desk.orbit.me.get(threads, answer!.thread!)!.on, parent);
  const takeBack = await desk.soon(desk.answering.undoing(program.runs[0]!.request, desk.orbit.me));
  assert.ok(takeBack);
  await desk.soon(takeBack(press().press));
  await restart();
  assert.equal(desk.by(TEXT).length, 0);
  assert.equal(program.runs.length, 1);
});

test("each different model, thinking level, paying account or destination stops a start and explains it", { tags: ["flow.automation", "flow.run"] }, async () => {
  for (const changed of [{ model: "larger" }, { thinking: "high" }, { account: "second" }, { destination: "elsewhere.example" }]) {
    const { program, make, last, desk } = await enabled();
    program.current = { ...program.current, ...changed };
    await make("Order ink");
    const skipped = await last();
    assert.deepEqual([program.runs.length, desk.rows().length, skipped?.state], [0, 0, "skipped"], JSON.stringify(changed));
    assert.ok(skipped?.why, JSON.stringify(changed));
  }
});

test("revocation, an archived or deleted task, and a disabled module stop a start already getting terms", { tags: ["flow.automation", "flow.run"] }, async () => {
  const started: string[] = [];
  for (const what of ["off", "archive", "delete", "module", "new words"]) {
    const { desk, program, make, press, termsPending, off, automation, agreed } = await enabled();
    const release = termsPending(), key = (await make("Reprint")).out.tasks[0]!, { me } = desk.orbit;
    if (what === "off") await off();
    else if (what === "new words") {
      const changed = await desk.soon(me.call(turnOn, { automation, when: created.id, ask: "Compare the two quotes.", agreed },
        { ...press(), expect: me.get(automations, automation)!.$.revision })).catch((error: unknown) => {
        if (!(error instanceof Refusal)) throw error;
        started.push(error.message);
      });
      if (!changed) { release(); await desk.pass(); continue; }
    } else if (what === "module") await desk.soon(me.call(switchModule, { module: "flow", for: "person", on: false }, press()));
    else {
      const options = { ...press(), expect: me.get(tasks, key)!.$.revision };
      if (what === "archive") await desk.soon(me.call(archiveTask, { tasks: [key] }, options));
      else await desk.soon(me.call(deleteTask, { tasks: [key] }, options));
    }
    release();
    await desk.pass(60_000);
    if (desk.rows().length || program.runs.length) started.push(what + ": requests " + desk.rows().length + ", handoffs " + program.runs.length);
  }
  assert.deepEqual(started, []);
});

test("a due run is not permission for another question, another module or an agent to start one", { tags: ["flow.automation", "flow.run"] }, async () => {
  const { desk, program, agreed, make, off, history, tool } = await enabled();
  const normal = program.terms;
  program.terms = async () => { throw cannot("limit"); };
  await make("Index");
  const [due] = history();
  assert.equal(due?.state, "due");
  const { me } = desk.orbit, consent = due!.run;
  const request = (words: string) => ({ consent, ...requestOf({ agreed, ask: words }, due!, me.by.person) });
  const elsewhere = (words: string) => desk.soon(program.context.work.run({ lane: "now", signal: me.signal }, async caller => caller.call(startRequest, request(words))));
  const agent = tool.open(me);
  await assert.rejects(desk.soon(agent.call(turnOn, { automation: null, when: created.id, ask, agreed })), Refusal);
  await assert.rejects(desk.soon(me.call(recordRun, { run: consent, automation: due!.automation, under: due!.under, on: due!.on, at: due!.at, state: "asked", why: null }, { expect: due!.$.revision })), Refusal);
  program.terms = normal;
  await assert.rejects(elsewhere("Send the whole manuscript instead"), Refusal);
  await assert.rejects(desk.soon(agent.call(startRequest, request(ask))), Refusal);
  await off();
  await assert.rejects(elsewhere(ask), Refusal);
  assert.deepEqual([desk.rows().length, program.runs.length], [0, 0]);
  const automation = due!.automation;
  await desk.soon(me.call(turnOn, { automation, when: created.id, ask, agreed },
    { press: desk.orbit.press(), expect: me.get(automations, automation)!.$.revision }));
  await desk.pass();
  assert.equal(program.runs.length, 0, "turning it back on is not consent to a previously revoked run");
});

test("the twentieth handoff survives restart and clock rollback; a monthly refusal expires instead of sending tomorrow", { tags: ["flow.automation", "flow.run"] }, async () => {
  const { device, desk, make, history, last, program, restart, open } = await enabled();
  for (let n = 0; n < 20; n++) await make("Sheet " + n);
  assert.equal(program.runs.length, 20);
  await restart();
  device.skew = -60_000;
  await make("Over the limit");
  assert.equal(program.runs.length, 20);
  assert.ok(history().some(run => run.why === "often"));
  device.skew = 0;
  await desk.pass(day);
  const normal = program.terms;
  program.terms = async () => { throw cannot("limit"); };
  await make("Next day");
  assert.equal((await last())?.state, "due");
  await device.close();
  await desk.pass(day + 1);
  program.terms = normal;
  await open();
  await desk.pass(60_000);
  assert.deepEqual([program.runs.length, (await last())?.why], [20, "late"]);
});

test("a private task, another device's act and the automation's device records stay on their own side of sync", { tags: ["flow.automation", "flow.run"] }, async () => {
  const { device, desk, make, history, program, world } = await enabled();
  const { me, store } = desk.orbit, hub = new Hub(world);
  const secret = "Confidential quote";
  const { would, out } = await desk.soon(me.call(createTask, { title: secret }, { dry: true }));
  await desk.soon(store.commit({ by: me.by, via: me.via, op: createTask.id, do: would! }, undefined, undefined, true));
  assert.equal(me.get(tasks, out.tasks[0]!)!.$.private, true);
  const phone = new Device(world, device.modules, device.person);
  phone.setup = device.setup;
  const second = await phone.open();
  await world.finish(second.part("flow").start());
  const meet = async () => { for (const side of [phone, device, phone, device]) await world.finish(hub.meet(side, "git")); };
  const remote = (await world.finish(second.me.call(createTask, { title: "Only on the phone" }))).out.tasks[0]!;
  await meet();
  assert.equal(me.get(tasks, remote)!.title, "Only on the phone");
  assert.deepEqual([history().length, program.runs.length], [0, 0]);
  await make("On the right device");
  await meet();
  assert.equal(program.runs.length, 1);
  assert.deepEqual([[...second.me.all(automations)], [...second.me.all(runs)], [...second.me.all(requests)]], [[], [], []]);
  assert.equal(second.me.get(tasks, out.tasks[0]!), undefined);
  const shared = [...hub.files.values()].join("");
  for (const text of [secret, ask, "flow.automations", "flow.runs"]) assert.ok(!shared.includes(text), text);
});

test("an agent, an automatic step, a legacy takeover and Undo of Undo never start the automation", { tags: ["flow.automation", "flow.run"] }, async () => {
  const { desk, program, history, make, press, tool } = await enabled();
  const { me, store } = desk.orbit;
  await desk.soon(tool.open(me).call(createTask, { title: "Agent step" }));
  await desk.soon(desk.orbit.as(me.by, "automatic").call(createTask, { title: "Automatic step" }));
  const batch: Change[] = [];
  for (let n = 0; n < 100; n++) {
    const title = "From the old vault " + n;
    const { would } = await desk.soon(me.call(createTask, { title }, { dry: true }), 100);
    for (const change of would!) batch.push({ ...change, old: { from: "orbit-personal", place: title, sum: n.toString(16).padStart(20, "0") } });
  }
  await desk.soon(store.commit({ by: me.by, via: me.via, op: "copy.tasks", do: batch }));
  assert.equal([...me.all(tasks)].length, 102);
  const inherited = history().map(run => [me.get(tasks, run.on as `task:${string}`)?.title, run.state]);
  const handedOff = program.runs.length;
  const task = await make("My own task");
  const erased = await desk.soon(me.call(undo, { act: task.act! }, press()));
  await desk.soon(me.call(undo, { act: erased.act! }, press()));
  assert.ok(me.get(tasks, task.out.tasks[0]!));
  assert.deepEqual({ inherited, handedOff, afterRedo: program.runs.length }, { inherited: [], handedOff: 0, afterRedo: 1 });
});

test("a cut after recording or handing off cannot cause a second question for that act", { tags: ["flow.automation", "flow.run"] }, async () => {
  for (const phase of ["getting terms", "agent working", "answer written"]) {
    const { device, desk, program, history, make, open, restart, termsPending } = await enabled();
    const normal = program.terms;
    if (phase === "getting terms") termsPending();
    if (phase === "agent working") program.work = () => new Promise<null>(() => {});
    await make("Bind the volume");
    assert.equal(history().length, 1, phase);
    assert.equal(program.runs.length, phase === "getting terms" ? 0 : 1, phase);
    device.cut("killed");
    program.terms = normal;
    await open();
    await desk.pass(120_000);
    await restart();
    assert.deepEqual([history().length, desk.rows().length, program.runs.length], [1, 1, 1], phase);
  }
});
