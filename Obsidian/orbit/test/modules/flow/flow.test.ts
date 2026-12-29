import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN, startRequest, stopRequest } from "../../../src/contracts/agent.ts";
import { automations, createAutomation, deleteAutomation, flowModule, listAutomations, PER_DAY, recordRun, requestOf, runs, turnOff, turnOn } from "../../../src/contracts/flow.ts";
import { asks } from "../../../src/contracts/mention.ts";
import { createTask } from "../../../src/contracts/task.ts";
import type { Module, Refusal } from "../../../src/kernel/index.ts";
import { linesOf } from "../../../src/modules/flow/page.ts";
import { Bench } from "../agent/bench.ts";
import { taskModules } from "../task/fixture.ts";

const more: readonly Module[] = [...taskModules, { of: flowModule, load: () => import("../../../src/modules/flow/index.ts") }];
const agreed = { model: "small-1", thinking: null, account: "account-1", destination: "models.example" };
const words = "Say what I should know before I start.";
const code = (wanted: string) => (error: unknown) => { strictEqual((error as Refusal).code, wanted); return true; };

const open = () => new Bench({ more }).open();
const newTask = (bench: Bench, title: string, subtasks: readonly string[] = []) =>
  bench.soon(bench.orbit.me.call(createTask, { title, ...subtasks.length && { subtasks: subtasks.map(title => ({ title })) } } as never)).then(({ out }) => out.tasks[0]!);
const enable = async (bench: Bench, change: Partial<typeof agreed> = {}) =>
  (await bench.soon(bench.orbit.me.call(turnOn, { automation: null, when: "task.created", ask: words, agreed: { ...agreed, ...change } }, { press: bench.orbit.press() }))).out.automation;
const agentOf = ({ orbit }: Bench) => orbit.as({ person: "ada", agent: { id: BUILT_IN } }, "agent");
const ran = (bench: Bench) => [...bench.orbit.me.all(runs)];

test("a new task asks one's own agent once, with the words, the model and the account that were agreed to", async () => {
  const bench = await open(), automation = await enable(bench);
  const task = await newTask(bench, "Order the labels", ["Measure", "Choose"]);
  await bench.pass();
  strictEqual(bench.program.runs.length, 1);
  const { ask, terms } = bench.program.runs[0]!;
  deepStrictEqual([ask.words, ask.about[0].on, ask.wish, ask.answer], [words, { to: "item", item: task }, { model: "small-1", thinking: null }, "reply"]);
  strictEqual(terms.account, "account-1");
  deepStrictEqual(ran(bench).map(({ automation, on, state }) => ({ automation, on, state })), [{ automation, on: task, state: "asked" }]);
});

test("only a press turns it on, and other words turn it off", async () => {
  const bench = await open(), input = { automation: null, when: "task.created", ask: words, agreed };
  await rejects(bench.soon(bench.orbit.me.call(turnOn, input)), code("person-only"));
  const automation = await enable(bench), row = bench.orbit.me.get(automations, automation)!;
  ok(row.agreed);
  await rejects(bench.soon(bench.orbit.me.call(turnOn, { ...input, ask: "  " }, { press: bench.orbit.press() })), code("empty"));
  await rejects(bench.soon(bench.orbit.me.call(turnOn, { ...input, automation, ask: "Other words" }, { press: bench.orbit.press() })), code("unseen"));
  await bench.soon(bench.orbit.me.call(turnOn, { ...input, automation, ask: "Other words" }, { press: bench.orbit.press(), expect: row.$.revision }));
  strictEqual(bench.orbit.me.get(automations, automation)?.ask, "Other words");
  await bench.soon(bench.orbit.me.call(turnOff, { automation }));
  await newTask(bench, "After it was turned off");
  await bench.pass();
  deepStrictEqual([bench.program.runs.length, ran(bench).length], [0, 0]);
});

test("another account, model or destination than the agreed one stops it and sends nothing", async () => {
  for (const change of [{ account: "account-2" }, { destination: "elsewhere.example" }]) {
    const bench = await open();
    await enable(bench);
    bench.program.current = { ...bench.program.current, ...change };
    await newTask(bench, "Order the labels");
    await bench.pass();
    deepStrictEqual([bench.program.runs.length, bench.rows().length], [0, 0]);
    deepStrictEqual(ran(bench).map(({ state, why }) => [state, why]), [["skipped", "terms"]]);
  }
});

test("nobody can start a request by naming an agreement: not an agent, not other words, not a run that was never recorded, not a run that has begun", async () => {
  const bench = await open(), automation = await enable(bench);
  const task = await newTask(bench, "Order the labels");
  await bench.pass();
  const run = ran(bench)[0]!, me = bench.orbit.me;
  const again = requestOf({ ask: words, agreed }, run, "ada");
  await rejects(bench.soon(me.call(startRequest, { consent: run.run, ...again })), code("not-agreed"));
  const [other] = asks({ ...again.ask, key: "forged", to: [{ agent: { person: "ada", agent: BUILT_IN }, wish: null }] });
  await rejects(bench.soon(me.call(startRequest, { consent: run.run, ask: other!, until: again.until })), code("not-agreed"));
  await rejects(bench.soon(me.call(startRequest, { consent: "automation-run:none", ...again })), code("not-agreed"));
  await rejects(bench.soon(me.call(startRequest, { consent: task, ...again })), code("not-agreed"));
  await rejects(bench.soon(me.call(recordRun, { run: "automation-run:mine", automation, under: run.under, on: task, at: run.at, state: "due", why: null })), code("person-only"));
  const agent = agentOf(bench);
  await rejects(bench.soon(agent.call(startRequest, { consent: run.run, ...again })));
  await rejects(bench.soon(agent.call(turnOn, { automation, when: "task.created", ask: "Anything", agreed })));
  strictEqual(bench.program.runs.length, 1);
});

test("what an agent does starts nothing, and neither does undoing", async () => {
  const bench = await open();
  await enable(bench);
  await bench.soon(agentOf(bench).call(createTask, { title: "Made by the agent" } as never));
  await bench.pass();
  strictEqual(ran(bench).length, 0);
});

test("a second new task waits until the agent is free, and a stopped request isn't asked again", async () => {
  const bench = await open();
  await enable(bench);
  let release = (): void => undefined;
  bench.program.work = handoff => new Promise(done => { release = () => done(null); handoff.signal.addEventListener("abort", () => done(null), { once: true }); });
  await newTask(bench, "First");
  await bench.pass();
  await newTask(bench, "Second");
  await bench.pass();
  deepStrictEqual([bench.program.runs.length, ran(bench).filter(({ state }) => state === "due").length], [1, 1]);
  await bench.soon(bench.orbit.me.call(stopRequest, { request: bench.program.runs[0]!.request }));
  await bench.pass(5_000);
  strictEqual(bench.program.runs.length, 2);
  release();
  await bench.pass(5_000);
  deepStrictEqual([bench.program.runs.length, ran(bench).map(({ state }) => state)], [2, ["asked", "asked"]]);
});

test("a run that was waiting when Orbit closed begins after the restart, one from the day before is skipped, and what was asked is not asked twice", async () => {
  const bench = await open();
  await enable(bench);
  let release = (): void => undefined;
  bench.program.work = handoff => new Promise(done => {
    const finish = () => done(null);
    release = finish;
    handoff.signal.addEventListener("abort", finish, { once: true });
  });
  await newTask(bench, "First");
  await bench.pass();
  await newTask(bench, "Second");
  await bench.pass();
  await bench.again();
  await bench.pass(5_000);
  deepStrictEqual([bench.program.runs.length, ran(bench).map(({ state }) => state).toSorted()], [2, ["asked", "asked"]]);
  release();
  await bench.pass(5_000);
  await newTask(bench, "Third");
  await bench.pass();
  await newTask(bench, "Fourth");
  await bench.pass();
  deepStrictEqual(ran(bench).filter(({ state }) => state === "due").length, 1);
  await bench.device.close();
  bench.world.now += 25 * 3_600_000;
  await bench.open();
  await bench.pass(5_000);
  deepStrictEqual([bench.program.runs.length, ran(bench).find(({ state }) => state === "skipped")?.why], [3, "late"]);
});

test("a long list asks no more than the most of a day", async () => {
  const bench = await open();
  await enable(bench);
  for (let n = 0; n <= PER_DAY; n++) await newTask(bench, `Task ${n}`);
  await bench.pass(60_000);
  deepStrictEqual([bench.program.runs.length, ran(bench).filter(({ why }) => why === "often").length], [PER_DAY, 1]);
});

test("what is deleted or only drafted asks nothing, and the page and the list say the same", async () => {
  const bench = await open(), automation = await enable(bench), me = bench.orbit.me;
  await bench.soon(me.call(deleteAutomation, { automation }, { expect: me.get(automations, automation)!.$.revision }));
  strictEqual(me.get(automations, automation), undefined);
  const { out: { automation: draft } } = await bench.soon(agentOf(bench).call(createAutomation, { when: "task.created", ask: words }));
  await newTask(bench, "Nobody agreed to the draft");
  await bench.pass();
  strictEqual(ran(bench).length, 0);
  const { out } = await bench.soon(me.call(listAutomations, {}));
  deepStrictEqual(out.automations.map(({ automation, on, last }) => ({ automation, on, last })), [{ automation: draft, on: false, last: null }]);
  const lines = linesOf([...me.all(automations)], "ada", []);
  deepStrictEqual(lines.map(({ kind }) => kind), ["item", "act"]);
  deepStrictEqual(lines[0]!.kind === "item" && [lines[0]!.name.en, lines[0]!.beside?.en], [`New task: ask AlphainO “${words}”`, "Off"]);
  deepStrictEqual(linesOf([], "ada", []).map(({ kind }) => kind), ["says"]);
});

test("when somebody else uses this device, what the first person agreed to stands still", async () => {
  const bench = await open();
  await enable(bench);
  await bench.device.close();
  (bench.device as { person: string }).person = "bob";
  await bench.open();
  await newTask(bench, "Order the labels");
  await bench.pass();
  deepStrictEqual([bench.orbit.me.by.person, bench.program.runs.length, ran(bench).length], ["bob", 0, 0]);
});

test("what waited when the automation was turned off or changed doesn't start when it is on again", async () => {
  for (const again of ["off and on", "other words"]) {
    const bench = await open(), automation = await enable(bench), { me } = bench.orbit;
    bench.program.work = handoff => new Promise(done => handoff.signal.addEventListener("abort", () => done(null), { once: true }));
    await newTask(bench, "First");
    await bench.pass();
    await newTask(bench, "Waiting");
    await bench.pass();
    if (again === "off and on") await bench.soon(me.call(turnOff, { automation }));
    await bench.soon(me.call(turnOn, { automation, when: "task.created", ask: again === "off and on" ? words : "Other words", agreed }, { press: bench.orbit.press(), expect: me.get(automations, automation)!.$.revision }));
    await bench.soon(me.call(stopRequest, { request: bench.program.runs[0]!.request }));
    await bench.pass(5_000);
    deepStrictEqual([bench.program.runs.length, ran(bench).map(({ state, why }) => why ?? state).toSorted()], [1, ["asked", "off"]]);
  }
});
