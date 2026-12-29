import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveDecision, conclude, createDecision, decisions, deleteDecision, getDecision, listDecisions, reopenDecision, restoreDecision, updateDecision, type DecisionKey } from "../../../src/contracts/decision.ts";
import { items, type ItemCode, type ItemNow } from "../../../src/contracts/detail.ts";
import { createTask, getTask, tasks, TieSources } from "../../../src/contracts/task.ts";
import { resolveConflict, undo, type Operation, type Options } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Tasks } from "../../../src/modules/board/tasks.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { only } from "../task/fixture.ts";

async function desk() {
  const world = new World(41), hub = new Hub(world);
  const open = async (device = new Device(world, modules)) => {
    const orbit = await device.open(), { me } = orbit;
    await world.finish(orbit.part("decision").start());
    await world.finish(orbit.part("board").start());
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => world.finish(me.call(op, input, { press: orbit.press(), ...options }));
    const get = async (decision: DecisionKey) => (await call(getDecision, { decision })).out;
    const decide = async (decision: DecisionKey, n: number, reason: string) => {
      const { wording, options } = await get(decision);
      return call(conclude, { decision, wording, outcome: [options[n]!.id], reason });
    };
    return { device, orbit, me, call, get, decide };
  };
  const a = await open(), meet = async (b: typeof a) => {
    for (const device of [a.device, b.device, a.device, b.device]) { await world.finish(hub.meet(device, "git")); await world.run(); }
  };
  const task = (await a.call(createTask, { title: "Send files" })).out.tasks[0]!;
  const decision = (await a.call(createDecision, { question: "Which printer?", options: [{ words: "North", for: ["Fast"] }, { words: "Lotus" }], waiting: [task] })).out.decisions[0]!;
  return { a, world, task, decision, meet, open };
}

test("a task and its board card wait, become ready, wait again and follow a replacement through trash and archive", { tags: ["decision.waits","decision.archive","decision.delete"] }, async () => {
  const { a: { me, orbit, get, call, decide }, task, decision, world } = await desk();
  const ties = new TieSources(me);
  await world.run();
  let scans = 0;
  const look = Object.create(me, { all: { value: (of: typeof decisions) => {
    if (of === decisions) scans++;
    return me.all(of);
  } } });
  const ready = async (wanted: boolean) => {
    scans = 0;
    const board = new Tasks([...me.all(tasks)], { look, ties, me: me.me, device: orbit.store.device, workspace: "solo", today: "2026-12-29" });
    assert.ok(scans <= 1, `Read all decisions ${scans} times for one board`);
    assert.equal((await call(getTask, { task })).out.facts!.ready, wanted);
    assert.equal(board.byKey.get(task)!.ready, wanted);
  };
  const another = (await call(createDecision, { question: "How many copies?" })).out.decisions[0]!;
  await call(createTask, { title: "Quote", prerequisites: [another] });
  assert.equal((await get(decision)).waiting[0]!.key, task);
  await ready(false);
  await decide(decision, 0, "Sooner");
  await ready(true);
  await call(reopenDecision, { decision });
  assert.equal((await get(decision)).reason, "Sooner");
  await ready(false);
  const key = (await call(createDecision, { question: "Which press?", replaces: [decision] })).out.decisions[0]!;
  assert.equal((await get(decision)).state, "replaced");
  await assert.rejects(decide(decision, 0, "Too late"), only("replaced"));
  await assert.rejects(call(updateDecision, { decision, set: { replaces: { add: [key] } } }), only("circle"));
  await call(conclude, { decision: key, wording: (await get(key)).wording, words: "South" });
  await ready(true);
  await call(reopenDecision, { decision: key });
  await ready(false);
  for (const op of [archiveDecision, deleteDecision]) {
    await call(op, { decisions: [key] }, { expect: me.get(decisions, key)!.$.revision });
    await call(archiveDecision, { decisions: [decision] });
    await ready(true);
    await call(restoreDecision, { decisions: [decision] }, { expect: me.get(decisions, decision)!.$.revision });
    const deleted = op === deleteDecision;
    const listed = (await call(listDecisions, { trash: deleted, archiveOnly: !deleted })).out.decisions;
    assert.equal(listed[0]?.key, key);
    await call(restoreDecision, { decisions: [key] }, { expect: listed[0]!.revision });
    await ready(false);
  }
});

test("a person answers only the wording shown; corrections keep the answer and the reason can be found after restart", { tags: ["decision.edit","decision.query","decision.outcome"] }, async () => {
  const { a, open, world, decision } = await desk(), { wording } = await a.get(decision);
  await a.call(updateDecision, { decision, set: { question: "Which press?" }, closes: "2027-02-10" });
  await assert.rejects(a.call(conclude, { decision, wording, words: "North" }), only("reworded"));
  await assert.rejects(a.call(updateDecision, { decision, options: { add: [{ words: " North " }] } }), only("same-option"));
  const agent = a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent");
  const input = { decision, wording: (await a.get(decision)).wording, words: "North" };
  await assert.rejects(world.finish(agent.call(conclude, input, { press: a.orbit.press() })), only("person-only"));
  await assert.rejects(world.finish(a.me.call(conclude, input)), only("person-only|press-required|not-allowed"));
  await a.decide(decision, 1, "Recycled paper");
  await assert.rejects(world.finish(agent.call(updateDecision, { decision, set: { question: "Other" } }, { expect: a.me.get(decisions, decision)!.$.revision })), only("decided"));
  await a.call(updateDecision, { decision, set: { question: "Which printing press?" } });
  await a.call(updateDecision, { decision, options: { words: [{ id: (await a.get(decision)).options[1]!.id, words: "Lotus Press" }] } });
  await a.device.close();
  const b = await open(a.device), list = (await b.call(listDecisions, { search: "PAPER", states: ["decided"] })).out;
  assert.deepEqual(list.decisions.map(row => row.outcome), [["Lotus Press"]]);
  const { act } = await b.call(reopenDecision, { decision });
  await assert.rejects(world.finish(b.orbit.as({ person: b.me.me, agent: { id: "alphaino" } }, "agent").call(undo, { act: act! })), only("person-only|forbidden"));
});

test("concurrent options and points survive, and two decisions still offer both answers", { tags: ["decision.record","decision.outcome"] }, async () => {
  const { a, open, world, decision, meet } = await desk(), b = await open();
  await meet(b);
  const option = (await a.get(decision)).options[0]!.id;
  for (const [device, words] of [[a, "East"], [b, "West"]] as const) {
    await device.call(updateDecision, { decision, options: { add: [{ words }] }, points: { add: [{ option, side: "against", words }] } });
  }
  await meet(b);
  for (const device of [a, b]) {
    const { options } = await device.get(decision);
    assert.deepEqual(options.map(x => x.words).sort(), ["East", "Lotus", "North", "West"]);
    assert.deepEqual(options.find(x => x.id === option)!.against.map(x => x.words).sort(), ["East", "West"]);
  }
  await a.decide(decision, 0, "Sooner");
  await b.decide(decision, 1, "Cheaper");
  await meet(b);
  const row = a.me.get(decisions, decision)!, other = row.$.open.find(x => x.is === "other-value" && x.field === "outcome");
  assert.ok(other && other.is === "other-value");
  assert.deepEqual(row.outcome, b.me.get(decisions, decision)!.outcome);
  let page: ItemCode | undefined;
  a.me.items(items, all => { page = all.find(one => one.id === "decision.item")?.code; });
  await world.run();
  const answers = [row.outcome, other.value].map(value => page?.version?.(decision, "outcome", value, a.me));
  assert.deepEqual(answers.sort(), row.options.slice(0, 2).map(one => one.words).sort());
  const input = { of: decisions.id, key: decision, field: "outcome", take: other.wrote.act };
  await assert.rejects(world.finish(a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent").call(resolveConflict, input, { expect: row.$.revision })), only("person-only"));
  await a.call(resolveConflict, input, { expect: row.$.revision });
  assert.deepEqual(a.me.get(decisions, decision)!.outcome, other.value);
});

test("the dialog refreshes the consequences of Delete and restores the same question and reason from the trash", { tags: ["decision.delete"] }, async () => {
  const { a: { me, call, decide }, world, decision } = await desk();
  let code: ItemCode | undefined;
  me.items(items, all => { code = all.find(one => one.id === "decision.item")?.code; });
  await world.run();
  const shown: ItemNow[] = [];
  const stop = code!.watch(decision, me, now => shown.push(now));
  const step = (id: string) => {
    const now = shown.at(-1)!;
    assert.ok("steps" in now, now.fate);
    return now.steps.find(one => one.id === id)!;
  };
  const take = async (id: string) => {
    const { by, input, expect } = step(id).act({ words: "", along: [] });
    await call(by, input, { expect });
    await world.run();
  };
  await world.run();
  assert.equal(step("delete").says?.[1]?.with?.["title"], "Send files");
  await call(createTask, { title: "Bind the book", prerequisites: [decision] });
  await world.run();
  assert.equal(step("delete").says?.length, 3);
  await decide(decision, 1, "Less waste");
  await world.run();
  assert.equal(step("delete").says?.length, 1);
  await take("delete");
  assert.equal(shown.at(-1)?.fate, "deleted");
  await take("restore");
  const restored = shown.at(-1)!;
  assert.ok(restored.fate === "here");
  assert.equal(restored.texts["reason"]?.text, "Less waste");
  stop();
});

test("an agent prepares points, a deadline is local, and the list finds a due decision and pages by priority", { tags: ["decision.create","decision.browse","decision.query"] }, async () => {
  const { a, world, decision, task } = await desk();
  const agent = a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent");
  const { decisions: [key] } = (await world.finish(agent.call(createDecision, { question: "Binding?", options: [{ words: "Glue", against: ["Not flat"] }], closes: "2028-02-29", priority: "high" }))).out;
  const binding = await a.get(key!);
  assert.equal(binding.options[0]?.against[0]?.words, "Not flat");
  assert.equal(new Date(binding.closes!).getHours(), 23);
  await a.call(updateDecision, { decision, closes: "2028-02-29", set: { again: "2020-02-01" } });
  const { decisions: rows, more } = (await a.call(listDecisions, { limit: 1 })).out;
  assert.equal(rows[0]?.key, key);
  assert.ok(more);
  assert.equal((await a.call(listDecisions, { after: more })).out.decisions[0]?.key, decision);
  await a.decide(decision, 0, "Ready");
  assert.deepEqual((await a.call(listDecisions, { due: true, about: task })).out.decisions.map(row => row.key), [decision]);
  await assert.rejects(a.call(updateDecision, { decision, closes: "2027-02-29" }), only("invalid"));
});
