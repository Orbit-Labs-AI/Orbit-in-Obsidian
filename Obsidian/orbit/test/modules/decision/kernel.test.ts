import { test } from "node:test";
import { taskRead } from "../../../src/modules/decision/proposal.ts";
import assert from "node:assert/strict";
import { archiveDecision, conclude, createDecision, decisions, deleteDecision, getDecision, listDecisions, propose, reopenDecision, restoreDecision, updateDecision, type DecisionKey } from "../../../src/contracts/decision.ts";
import { cameOf, items, type ItemCode, type ItemNow, type Row } from "../../../src/contracts/detail.ts";
import { archiveTask, createTask, deleteTask, getTask, tasks, TieSources, updateTask } from "../../../src/contracts/task.ts";
import { resolveConflict, undo, type Operation, type Options } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Tasks } from "../../../src/modules/board/tasks.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { ActiveWorld, Device } from "../../kit/world/world.ts";
import { only } from "../task/fixture.ts";
import { asks } from "./fixture.ts";

async function desk() {
  const world = new ActiveWorld(41), hub = new Hub(world);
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

test("a task and its board card wait, become ready, wait again and follow a replacement through trash and archive", { tags: ["decision.waits","decision.archive","decision.delete","store.record-flags"] }, async () => {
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

test("alone, a draft survives a background edit but never follows a new question or a reopened decision", { tags: ["decision.outcome", "decision.edit"] }, async () => {
  const { a, decision } = await desk();
  const prepare = async () => {
    const { wording, revision: review } = await a.get(decision);
    await a.call(propose, { decision, wording, review, words: "Try another printer", reason: "Shorter delivery time" });
  };
  await prepare();
  await a.call(updateDecision, { decision, set: { background: "One more quote" } });
  assert.equal((await a.get(decision)).proposal?.words, "Try another printer");
  await a.call(updateDecision, { decision, set: { question: "Which supplier?" } });
  assert.equal((await a.get(decision)).proposal, undefined);
  await prepare();
  await a.decide(decision, 0, "North is quicker");
  assert.equal((await a.get(decision)).proposal, undefined);
  await a.call(reopenDecision, { decision });
  assert.equal((await a.get(decision)).proposal, undefined);
});

test("a person answers only the wording shown; corrections keep the answer and the reason can be found after restart", { tags: ["decision.edit","decision.query","decision.outcome","store.choice-records"] }, async () => {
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

test("concurrent options and points survive, and two decisions still offer both answers", { tags: ["decision.record","decision.outcome","store.choice-records"] }, async () => {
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
  await assert.rejects(world.finish(a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent").call(resolveConflict, input, { expect: row.$.revision })), only("decided"));
  await a.call(resolveConflict, input, { expect: row.$.revision });
  assert.deepEqual(a.me.get(decisions, decision)!.outcome, other.value);
});

test("removing an option while a point arrives does not block the next edit, even after Undo", { tags: ["decision.edit"] }, async () => {
  for (const undoAddition of [false, true]) {
    const { a, open, decision, meet } = await desk(), b = await open();
    const { act } = await a.call(updateDecision, { decision, options: { add: [{ words: "East" }] } });
    const option = (await a.get(decision)).options.find(one => one.words === "East")!.id;
    await meet(b);
    await (undoAddition ? a : b).call(updateDecision, { decision, points: { add: [{ option, side: "for", words: "Near" }] } });
    if (undoAddition) await a.call(undo, { act: act! });
    else await a.call(updateDecision, { decision, options: { remove: [option] } });
    await meet(b);
    const points = () => a.me.get(decisions, decision)!.points.map(point => point.words).sort();
    assert.deepEqual(points(), ["Fast", "Near"]);
    await a.call(updateDecision, { decision, set: { background: "Print in May" } });
    assert.deepEqual(points(), ["Fast"]);
    await assert.rejects(a.call(updateDecision, { decision, points: { add: [{ option, side: "for", words: "Cheap" }] } }), only("no-option"));
  }
});

test("two devices can add equal options and still edit the question, but not add a third copy", { tags: ["decision.edit"] }, async () => {
  const { a, open, decision, meet } = await desk(), b = await open();
  await meet(b);
  for (const device of [a, b]) await device.call(updateDecision, { decision, options: { add: [{ words: "East" }] } });
  await meet(b);
  await a.call(updateDecision, { decision, set: { question: "Which press?" } });
  const { options } = await a.get(decision);
  assert.equal(new Set(options.filter(one => one.words === "East").map(one => one.id)).size, 2);
  await assert.rejects(a.call(updateDecision, { decision, options: { words: [{ id: options[0]!.id, words: " East " }] } }), only("same-option"));
});

test("the earlier answer names what was chosen even when the option disappeared on the other device", { tags: ["decision.record","store.choice-records"] }, async () => {
  const { a, open, decision, meet } = await desk(), b = await open();
  await meet(b);
  await a.call(updateDecision, { decision, options: { remove: [(await a.get(decision)).options[0]!.id] } });
  await b.decide(decision, 0, "Fast");
  await meet(b);
  assert.deepEqual((await a.get(decision)).earlier?.words, ["North"]);
});

test("an agent cannot change a decision or use it to settle another question", { tags: ["decision.edit","decision.waits"] }, async () => {
  const { a, decision, world, task } = await desk();
  const agent = a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent");
  const other = (await a.call(createDecision, { question: "When?" })).out.decisions[0]!;
  await a.call(conclude, { decision: other, wording: (await a.get(other)).wording, words: "May", reason: "Before summer" });
  assert.equal(agent.may(reopenDecision, { decision: other }).yes, false);
  await assert.rejects(world.finish(agent.call(reopenDecision, { decision: other }, { expect: a.me.get(decisions, other)!.$.revision })), only("person-only"));
  const ask = (set: { reason: string } | { replaces: { add: DecisionKey[] } } | { background: string }) =>
    world.finish(agent.call(updateDecision, { decision: other, set }, { expect: a.me.get(decisions, other)!.$.revision }));
  await assert.rejects(ask({ replaces: { add: [decision] } }), only("decided|ask-first"));
  await assert.rejects(ask({ reason: "June is busy" }), only("decided|ask-first"));
  await assert.rejects(ask({ background: "A surprise" }), only("decided|ask-first"));
  assert.equal((await a.call(getTask, { task })).out.facts!.ready, false);
  assert.equal((await a.get(other)).reason, "Before summer");
});

test("an agent cannot mark a person's answer replaced from another question", { tags: ["decision.edit","decision.create"] }, async () => {
  const { a, decision, world } = await desk();
  await a.decide(decision, 0, "Sooner");
  const agent = a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent");
  await assert.rejects(world.finish(agent.call(createDecision, { question: "Another printer?", replaces: [decision] })), only("decided"));
  const other = (await a.call(createDecision, { question: "When?" })).out.decisions[0]!;
  await assert.rejects(world.finish(agent.call(updateDecision, { decision: other, set: { replaces: { add: [decision] } } }, { expect: a.me.get(decisions, other)!.$.revision })), only("decided"));
  assert.equal((await a.get(decision)).state, "decided");
});

test("the rule for Undo and conflict resolution reserves corrections and an existing answer for the person", { tags: ["decision.outcome"] }, async () => {
  const { a, decision, world } = await desk(), agent = { person: a.me.me, agent: { id: "alphaino" } };
  const may = (field: keyof typeof decisions.fields) => asks(a.me, decision, world.now, true)(agent, field);
  assert.equal(may("options"), true);
  assert.equal(may("same"), false);
  await a.decide(decision, 0, "Now");
  for (const field of ["reason", "options", "points", "question", "replaces", "same"] as const) assert.equal(may(field), false, field);
});

test("an agent cannot undo an option after a person has answered that wording", { tags: ["decision.outcome"] }, async () => {
  const { a, decision, world } = await desk();
  const agent = a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent");
  const { act } = await world.finish(agent.call(updateDecision, { decision, options: { add: [{ words: "East" }] } }, { expect: a.me.get(decisions, decision)!.$.revision }));
  await a.decide(decision, 0, "Now");
  await assert.rejects(world.finish(agent.call(undo, { act: act! }, { expect: a.me.get(decisions, decision)!.$.revision })), only("decided"));
  assert.equal((await a.get(decision)).state, "decided");
});

for (const edit of ["renamed", "started", "deleted", "archived", "tagged"] as const) {
  test(`reviewed task effects after a task is ${edit}`, { tags: ["decision.apply"] }, async () => {
    const { a, task, decision } = await desk(), shown = await a.get(decision);
    const read = taskRead(a.me.get(tasks, task)!);
    const decide = () => a.call(conclude, {
      decision, wording: shown.wording, outcome: [shown.options[0]!.id], reason: "Keep these words",
      apply: { cancel: [task], create: ["Ship it"], checks: [read] },
    });
    const target = { tasks: [task] }, expect = a.me.get(tasks, task)!.$.revision;
    if (edit === "deleted") await a.call(deleteTask, target, { expect });
    if (edit === "archived") await a.call(archiveTask, target, { expect });
    if (edit === "renamed") await a.call(updateTask, { ...target, set: { title: "New task" } }, { expect });
    if (edit === "started") await a.call(updateTask, { ...target, status: "in-progress" }, { expect });
    if (edit === "tagged") {
      await a.call(updateTask, { ...target, set: { tags: { add: ["new"] } } }, { expect });
      await decide();
      assert.equal(a.me.get(tasks, task)!.status, "canceled");
      assert.deepEqual(a.me.get(tasks, task)!.tags, ["new"]);
      return;
    }
    await assert.rejects(decide(), (failure: { code: string; says: { zh: string; en: string } }) => {
      assert.equal(failure.code, "task-changed");
      for (const line of [failure.says.en, failure.says.zh]) {
        assert.ok(line);
        if (edit === "deleted" || edit === "archived") assert.ok(!line.includes("Send files"));
        else assert.ok(line.includes(edit === "renamed" ? "New task" : "Send files"));
      }
      return true;
    });
    assert.equal((await a.get(decision)).state, "open");
    assert.equal([...a.me.all(tasks)].some(row => row.title === "Ship it"), false);
  });
}

test("alone, too, one press decides and starts what waited, and one undo takes both back", { tags: ["decision.outcome","decision.apply"] }, async () => {
  const { a, decision, task } = await desk(), { wording, options } = await a.get(decision);
  const { act } = await a.call(conclude, { decision, wording, outcome: [options[0]!.id], reason: "Sooner", apply: { start: [task], create: ["Tell the author"], checks: [taskRead(a.me.get(tasks, task)!)] } });
  assert.deepEqual([(await a.get(decision)).state, a.me.get(tasks, task)!.status, [...a.me.all(tasks)].length], ["decided", "in-progress", 2]);
  await a.call(undo, { act: act! });
  assert.deepEqual([(await a.get(decision)).state, a.me.get(tasks, task)!.status, [...a.me.all(tasks)].length], ["open", "todo", 1]);
});

test("reopening offers the last reason but deciding without one clears it", { tags: ["decision.outcome"] }, async () => {
  const { a, decision } = await desk();
  await a.decide(decision, 0, "Sooner");
  await a.call(reopenDecision, { decision });
  const { wording, options, reason } = await a.get(decision);
  assert.equal(reason, "Sooner");
  await a.call(conclude, { decision, wording, outcome: [options[1]!.id] });
  assert.equal((await a.get(decision)).reason, "");
});

test("the decision page shows which decisions it follows and can remove a link", { tags: ["decision.edit"] }, async () => {
  const { a, decision, world } = await desk();
  const previous = (await a.call(createDecision, { question: "Which paper?" })).out.decisions[0]!;
  await a.call(updateDecision, { decision, set: { follows: { add: [previous] } } });
  let code: ItemCode | undefined;
  a.me.items(items, all => { code = all.find(one => one.id === "decision.item")?.code; });
  await world.run();
  assert.ok(code?.parts?.["follows"]?.rows);
  let rows: readonly Row[] = [];
  const stop = code.parts["follows"].rows(decision, a.me, shown => { rows = shown; });
  await world.run();
  assert.deepEqual(rows.map(row => row.title), ["Which paper?"]);
  const { by, input, expect } = rows[0]!.remove!.act;
  await a.call(by, input, { expect });
  await world.run();
  assert.equal(rows.length, 0);
  assert.deepEqual((await a.get(decision)).follows, []);
  stop();
});

test("the line after Delete names the tasks that no longer wait, and Restore brings back the same question and reason from the trash", { tags: ["decision.delete"] }, async () => {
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
  assert.equal(cameOf(step("delete")).en, "Moved to the trash; 1 task no longer waits for it");
  await call(createTask, { title: "Bind the book", prerequisites: [decision] });
  await world.run();
  assert.equal(cameOf(step("delete")).en, "Moved to the trash; 2 tasks no longer wait for it");
  await decide(decision, 1, "Less waste");
  await world.run();
  assert.equal(cameOf(step("delete")).en, "Moved to the trash");
  await take("delete");
  assert.equal(shown.at(-1)?.fate, "deleted");
  await take("restore");
  const restored = shown.at(-1)!;
  assert.ok(restored.fate === "here");
  assert.equal(restored.texts["reason"]?.text, "Less waste");
  stop();
});

test("an agent prepares points, a deadline is local, and the list finds a due decision and pages by priority", { tags: ["decision.create","decision.browse","decision.query","store.record-flags"] }, async () => {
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

test("an agent can archive, delete, and restore decisions directly with Undo while conclude and reopen stay person-only", { tags: ["decision.archive", "decision.delete"] }, async () => {
  const { a, world, decision } = await desk();
  const agent = a.orbit.as({ person: a.me.me, agent: { id: "alphaino" } }, "agent");
  const { act: archAct } = await world.finish(agent.call(archiveDecision, { decisions: [decision] }, { expect: a.me.get(decisions, decision)!.$.revision }));
  assert.equal((await a.get(decision)).archived, true);
  await world.finish(agent.call(undo, { act: archAct! }, { expect: a.me.get(decisions, decision)!.$.revision }));
  assert.equal((await a.get(decision)).archived, false);
  await world.finish(agent.call(archiveDecision, { decisions: [decision] }, { expect: a.me.get(decisions, decision)!.$.revision }));
  await world.finish(agent.call(restoreDecision, { decisions: [decision] }, { expect: a.me.get(decisions, decision)!.$.revision }));
  assert.equal((await a.get(decision)).archived, false);
  await world.finish(agent.call(deleteDecision, { decisions: [decision] }, { expect: a.me.get(decisions, decision)!.$.revision }));
  assert.equal(a.me.get(decisions, decision), undefined);
  await world.finish(agent.call(restoreDecision, { decisions: [decision] }, { expect: a.orbit.store.table(decisions).revision(decision) }));
  assert.equal((await a.get(decision)).archived, false);
});
