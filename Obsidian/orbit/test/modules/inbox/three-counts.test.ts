import assert from "node:assert/strict";
import { test } from "node:test";
import { boardModule } from "../../../src/contracts/board.ts";
import { createDecision, decisionModule } from "../../../src/contracts/decision.ts";
import { countWaiting, inboxModule, listWaiting, updateEntries, type Listed } from "../../../src/contracts/inbox.ts";
import { createTask, finishSeen, finishTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import type { Module, Operation, Options } from "../../../src/kernel/index.ts";
import { addDays, localDay, type Day } from "../../../src/shared/day.ts";
import { ActiveWorld as World } from "../../kit/world/world.ts";
import { boardOn } from "../board/stand.ts";
import { Device as InTeam, taskModules } from "../task/fixture.ts";

const HOUR = 3_600_000;
const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") };
const decisionMod: Module = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
const modules: readonly Module[] = [...taskModules, boardMod, decisionMod, inboxMod];

test("ribbon, Inbox Waiting tab and board inbox button show the same number through every act", { tags: ["inbox.badge", "inbox.open", "board.waiting"] }, async t => {
  const world = new World(404), device = new InTeam(world, modules, "alice", { privacy: { tell() {} } }), orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("board").start());
  await world.finish(orbit.part("inbox").start());
  await world.finish(orbit.part("decision").start());
  const me = <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(orbit.me.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options)).then(done => done.out);
  const end = new AbortController(), stops: (() => void)[] = [];
  t.after(() => { for (const stop of stops) stop(); end.abort(); });
  const board = boardOn(orbit, orbit.me, end.signal, stops, { start: "today" });
  const today = localDay(world.now) as Day, on = (days: number) => addDays(today, days) as Day;
  const expectAll = async (count: number, label: string) => {
    await world.run();
    const listed = (await world.finish(orbit.me.call(listWaiting, {}))).out;
    const counted = (await world.finish(orbit.me.call(countWaiting, {}))).out;
    await world.run();
    assert.equal(counted.count, count, "inbox.count-waiting " + label);
    assert.equal(listed.counts.waiting, count, "inbox.list counts.waiting " + label);
    assert.equal(listed.entries.length, count, "Inbox Waiting rows " + label);
    assert.equal(board.inboxWaiting.value, count, "board inbox button " + label);
  };
  const addTask = async (title: string, input: Record<string, unknown> = {}) =>
    (await me(createTask, { title, assignees: [{ to: "person", person: "alice" }], ...input })).tasks[0] as TaskKey;
  const find = async (kind: string, item: TaskKey) => {
    const row = (await me(listWaiting, {})).entries.find(one => one.kind === kind && one.item === item);
    assert.ok(row, "a " + kind + " entry for " + item);
    return row;
  };
  const act = (row: Listed, set: { readonly away: boolean } | { readonly until: string }) =>
    me(updateEntries, { entries: [{ entry: row.entry, round: row.round }], set });

  await expectAll(0, "before anything waits");
  const overdue = await addTask("Overdue", { due: on(-1) });
  const dueToday = await addTask("Due today", { due: on(0) });
  const dueSoon = await addTask("Due in three days", { due: on(3) });
  await addTask("Finished", { due: on(0), status: "done" });
  const { decisions: [decision] } = await me(createDecision, { question: "Which route?", options: [{ words: "North" }, { words: "South" }] });
  await expectAll(4, "with three dated tasks, a waiting decision and a finished task");
  assert.ok((await me(listWaiting, {})).entries.some(one => one.kind === "decide" && one.item === decision), "the decision waits in the Inbox");

  const seen = finishSeen([orbit.me.get(tasks, dueToday)!]);
  await me(finishTask, seen.input, seen.options);
  await expectAll(3, "after finishing the task due today");

  const overdueEntry = await find("due", overdue);
  await act(overdueEntry, { away: true });
  await expectAll(2, "after putting the overdue task away");
  await act(overdueEntry, { away: false });
  await expectAll(3, "after putting it back");

  const soonEntry = await find("due", dueSoon);
  await act(soonEntry, { until: new Date(world.now + HOUR).toISOString() });
  await expectAll(2, "after snoozing the task due in three days");
  await world.run(world.now + 2 * HOUR);
  await expectAll(3, "after the snooze time has come");

  const secret = await addTask("Private appointment", { due: on(0), private: true });
  await expectAll(4, "after adding Alice's private task");
  const colleague = orbit.as({ person: "bob" }, "window");
  const theirCount = (await world.finish(colleague.call(countWaiting, {}))).out.count;
  const theirList = (await world.finish(colleague.call(listWaiting, {}))).out;
  assert.equal(theirCount, 2, "a colleague counts only shared entries that wait for Alice");
  assert.equal(theirList.counts.waiting, 2, "the colleague's Waiting count skips what Alice alone may see");
  assert.ok(!theirList.entries.some(one => one.item === secret), "the private task never stands in a colleague's list");
  const theirEnd = new AbortController(), theirStops: (() => void)[] = [];
  t.after(() => { for (const stop of theirStops) stop(); theirEnd.abort(); });
  const theirBoard = boardOn(orbit, colleague, theirEnd.signal, theirStops, { start: "today" });
  await world.run();
  assert.equal(theirBoard.inboxWaiting.value, theirCount, "a colleague's board inbox button uses the same filtered number");
});
