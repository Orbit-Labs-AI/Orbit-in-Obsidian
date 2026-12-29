import assert from "node:assert/strict";
import { test } from "node:test";
import { dated, listDated, listReminders, markRead, type Listed } from "../../../src/contracts/calendar.ts";
import { conclude, createDecision, decisionModule, decisions, getDecision } from "../../../src/contracts/decision.ts";
import type { Act } from "../../../src/contracts/detail.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { archiveTask, cancelTask, createTask, tasks, updateTask, type NewTask } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Day, type Of, type Operation, type Options } from "../../../src/kernel/index.ts";
import { calendarModule } from "../../../src/contracts/calendar.ts";
import { datedTasks } from "../../../src/modules/task/dated.ts";
import { Work } from "../../../src/modules/task/work.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Device as Member, taskModules, only } from "../task/fixture.ts";

const calendar = { of: calendarModule, load: () => import("../../../src/modules/calendar/index.ts") };
const decision = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const broken = contract({ id: "broken", gives: [give(dated, { id: "broken.dated", feature: "calendar.agent-list", data: {} })] });
const breaks = { of: broken, load: async () => ({ default: implement(broken, () => ({ gives: { "broken.dated": { read() { throw new Error("no records here"); } } } })) }) };

async function desk(device: Device) {
  const world = device.world, orbit = await device.open(), today = localDay(world.now) as Day, on = (days: number) => addDays(today, days) as Day;
  const call = <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => world.finish(orbit.me.call(operation, input, { press: orbit.press(), ...options })).then(done => done.out);
  const task = async (title: string, set: Omit<NewTask, "title"> = {}) => (await call(createTask, { title, ...set })).tasks[0]!;
  const week = async (input: Partial<Of<typeof listDated.input>> = {}) => call(listDated, { from: on(-1), to: on(5), ...input });
  return { world, orbit, call, task, week, on };
}
const said = (entries: readonly Listed[], on: (days: number) => Day) => entries.map(({ sort, title, day, over }) => [title, sort, day && [-9, -1, 0, 1, 2, 3, 5].find(days => on(days) === day), ...(over ? ["over"] : [])]);

test("a week holds what has a date in it, what is late while today is one of its days, and what has no date when somebody asks", { tags: ["calendar.agent-list", "calendar.choice-revisit"] }, async () => {
  const { call, task, week, on } = await desk(new Device(new World(5), [...taskModules, decision, calendar]));
  const { project } = await call(createProject, { name: "Harbour guide" });
  await task("Order the maps", { due: on(-9), project });
  await task("Call the printer", { due: on(0) });
  await task("Walk the quay", { start: on(2) });
  await task("Read the proofs", { due: on(5), start: on(1) });
  await task("Far away", { due: on(40) });
  await task("Some day");
  const canceled = await task("Give it up", { due: on(1) }), archived = await task("Put away", { due: on(1) });
  await call(cancelTask, { tasks: [canceled], reason: "" });
  await call(archiveTask, { tasks: [archived] });
  await call(createDecision, { question: "Which paper?", options: [{ words: "Matte" }, { words: "Gloss" }], closes: on(1) });
  const { decisions: [kept] } = await call(createDecision, { question: "Which harbour?", options: [{ words: "North" }, { words: "South" }] });
  const { wording, options } = await call(getDecision, { decision: kept! });
  await call(conclude, { decision: kept!, wording, outcome: [options[0]!.id], reason: "Close by", again: on(3) });

  const seen = await week({ undated: true });
  assert.deepEqual(said(seen.entries, on), [
    ["Order the maps", "due", -9], ["Call the printer", "due", 0], ["Which paper?", "closes", 1], ["Walk the quay", "start", 2], ["Which harbour?", "again", 3], ["Read the proofs", "due", 5], ["Some day", "due", null],
  ]);
  assert.deepEqual([seen.entries[0]!.under, seen.entries[2]!.time, seen.all, seen.missing], ["Harbour guide", null, 7, []]);
  assert.deepEqual(said((await week({ from: on(1), to: on(5) })).entries, on).map(([title]) => title), ["Which paper?", "Walk the quay", "Which harbour?", "Read the proofs"]);
  assert.deepEqual((await week({ project })).entries.map(one => one.title), ["Order the maps"]);
  await assert.rejects(week({ from: on(5), to: on(1) }), only("span"));
});

test("a source that can't be read is named, and the others stay", { tags: ["calendar.agent-list"] }, async () => {
  const { task, week, on } = await desk(new Device(new World(6), [...taskModules, calendar, breaks]));
  await task("Call the printer", { due: on(0) });
  const { entries, missing } = await week();
  assert.deepEqual([entries.map(one => one.title), missing.map(one => one.source)], [["Call the printer"], ["broken.dated"]]);
});

test("the owner of a task moves it, its start only goes along where it would stand behind the new day, and nothing moves that changed meanwhile", { tags: ["calendar.move"] }, async () => {
  const { orbit, call, task, week, on } = await desk(new Device(new World(7), [...taskModules, calendar]));
  const key = await task("Read the proofs", { due: on(5), start: on(2) }), source = datedTasks(new Work(orbit.me as never));
  const [before] = (await week()).entries, move = (to: Day) => source.move!(before!, to, orbit.me as never) as Act;
  const { by, input, expect } = move(on(1));
  await call(by, input, { expect });
  assert.deepEqual([orbit.me.get(tasks, key)!.due, orbit.me.get(tasks, key)!.start], [on(1), on(1)]);
  const [after] = (await week()).entries, again = source.move!(after!, on(3), orbit.me as never) as Act;
  await call(updateTask, { tasks: [key], set: { due: on(5) } });
  await assert.rejects(call(again.by, again.input, { expect: again.expect }), only("changed"));
  assert.equal(orbit.me.get(tasks, key)!.due, on(5));
});

test("whoever may not see a project or a parent learns neither its name nor its key", { tags: ["calendar.agent-list"] }, async () => {
  const hidden = new Set<string>(), access = contract({ id: "access", words: { zh: "权限", en: "Access" }, guards: true });
  const guard = { of: access, load: async () => ({ default: implement(access, () => ({ guard: { sees: (by, _, key) => by.person !== "bob" || !hidden.has(key), may: () => ({ yes: true }) } })) }) };
  const { world, orbit, call, task, on } = await desk(new Member(new World(9), [...taskModules, calendar, guard], "ada"));
  const { project } = await call(createProject, { name: "Secret harbour" }), parent = await task("Quiet plan", { project });
  await call(createTask, { title: "Buy rope", parent, due: on(1) });
  await task("Buy tar", { project, due: on(1) });
  hidden.add(project).add(parent);
  const bob = orbit.as({ person: "bob", agent: { id: "alpha" } }, "agent"), { out } = await world.finish(bob.call(listDated, { from: on(0), to: on(5) }));
  assert.deepEqual(out.entries.map(one => [one.title, one.under, one.project]), [["Buy rope", null, null], ["Buy tar", null, null]]);
  assert.ok([project, parent, "Secret", "Quiet"].every(words => !JSON.stringify(out).includes(words)));
});

test("in a team a task is up to whoever has it, and to who accepts it as long as nobody has it", { tags: ["calendar.agent-list"] }, async () => {
  const { task, week, on } = await desk(new Member(new World(8), [...taskModules, calendar], "gh-alice"));
  await task("Mine alone", { due: on(1) });
  await task("Given to Bob", { due: on(1), assignees: [{ to: "person", person: "gh-bob" }] });
  await task("Given to me", { due: on(1), assignees: [{ to: "person", person: "gh-alice" }] });
  assert.deepEqual((await week()).entries.map(one => [one.title, one.mine]), [["Given to Bob", false], ["Given to me", true], ["Mine alone", true]]);
  assert.deepEqual((await week({ mine: true })).entries.length, 2);
});

test("my reminder list starts three days before the due date, keeps overdue dates first, and skips starts and other people's tasks", { tags: ["calendar.due"] }, async () => {
  const { call, task, on } = await desk(new Member(new World(13), [...taskModules, calendar], "gh-alice"));
  await task("Later", { start: on(0), due: on(4) });
  await task("Soon", { due: on(3) });
  await task("Today", { due: on(0) });
  await task("Late", { due: on(-9) });
  await task("Bob", { due: on(0), assignees: [{ to: "person", person: "gh-bob" }] });
  const { reminders, counts, unread } = await call(listReminders, {});
  assert.deepEqual(reminders.map(r => [r.title, r.stage]), [["Late", "overdue"], ["Today", "today"], ["Soon", "soon"]]);
  assert.deepEqual(counts, { overdue: 1, today: 1, soon: 1, again: 0 });
  assert.equal(unread, 3);
});

test("reading survives a restart but does not hide a changed date today or an overdue item tomorrow", { tags: ["calendar.acknowledge", "calendar.returns"] }, async () => {
  const device = new Device(new World(14), [...taskModules, calendar]);
  const { task, call, on } = await desk(device);
  const key = await task("Deliver", { due: on(-9) });
  const first = (await call(listReminders, {})).reminders[0]!;
  await call(markRead, { reminders: [first.reminder] });
  await device.close();
  const again = await desk(device);
  assert.equal((await again.call(listReminders, {})).unread, 0);
  assert.equal((await again.call(listReminders, { day: on(1) })).unread, 1);
  await again.call(updateTask, { tasks: [key], set: { due: on(-1) } });
  const moved = (await again.call(listReminders, {})).reminders[0]!;
  assert.notEqual(moved.reminder, first.reminder);
  assert.equal(moved.read, false);
});
