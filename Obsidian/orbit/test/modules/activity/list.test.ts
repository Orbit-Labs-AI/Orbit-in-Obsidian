import assert from "node:assert/strict";
import { test } from "node:test";
import { noteDays } from "../../../src/contracts/activity.ts";
import { comments, createComment, deleteComment, resolveThread, threads } from "../../../src/contracts/comment.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, reopenTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { World } from "../../kit/world/world.ts";
import { asksFor } from "../../../src/modules/activity/page.ts";
import { DAY, desk, HOUR, told } from "./fixture.ts";

const quick = { timeout: 45_000 };

test("what has happened stands newest first, in the words of whoever declared it, with who did it", { ...quick, tags: ["activity.timeline"] }, async () => {
  const world = new World(3), { me, agent, list, finish, orbit } = await desk(world);
  assert.deepEqual((await list()).lines, []);
  const { project } = await me(createProject, { name: "Harbour guide" });
  const { tasks: [task] } = await me(createTask, { title: "Order the labels", project });
  world.now += HOUR;
  await agent(updateTask, { tasks: [task!], set: { due: "2027-01-08" } }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  world.now += HOUR;
  await finish(task!);
  const { lines, next, since, missing } = await list({ each: true });
  assert.deepEqual(told(lines), ["ada | Task finished | Order the labels", "alphaino | Task changed | Order the labels", "ada | New task | Order the labels", "ada | New project | Harbour guide"]);
  assert.deepEqual([next, missing, since], [null, [], [...orbit.me.all(noteDays)][0]!.began], "changes of notes are known only since this device notes them");
  assert.deepEqual([lines[0]!.item, lines[0]!.under, lines[0]!.place, lines[0]!.from], [task, "Harbour guide", project, "here"]);
  assert.deepEqual(lines.map(one => one.concerns), [false, true, false, false], "only what an agent did to his task concerns him");
});

test("several changes of one item by one person on one day are one line, named by what says the most and still holds", { ...quick, tags: ["activity.aggregate"] }, async () => {
  const world = new World(4), { me, agent, list, finish, orbit } = await desk(world);
  const { tasks: [task] } = await me(createTask, { title: "Print the book", due: null });
  for (const due of ["2027-01-02", "2027-01-03"] as const) { world.now += HOUR; await me(updateTask, { tasks: [task!], set: { due } }, { expect: orbit.me.get(tasks, task!)!.$.revision }); }
  world.now += HOUR;
  await finish(task!);
  const [line, ...rest] = (await list()).lines;
  assert.deepEqual([told([line!]), rest.length, line!.first], [["ada | Task finished | Print the book | 4"], 0, orbit.me.get(tasks, task!)!.$.made.at]);
  world.now += HOUR;
  await me(reopenTask, { tasks: [task!] }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  assert.deepEqual(told((await list()).lines), ["ada | New task | Print the book | 5"], "a task that was opened again isn’t called finished");
  await agent(updateTask, { tasks: [task!], set: { due: null } }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  assert.equal((await list()).lines.length, 2, "another hand makes a line of its own");
});

test("five and more that were made in one go are one line that says how many; four are four", { ...quick, tags: ["activity.aggregate"] }, async () => {
  const world = new World(5), { agent, list } = await desk(world);
  for (const n of [1, 2, 3, 4]) await agent(createTask, { title: `Label ${n}` });
  assert.equal((await list()).lines.length, 4);
  await agent(createTask, { title: "Label 5" });
  const { lines } = await list();
  assert.deepEqual([told(lines), lines[0]!.item], [["alphaino | New task | Label 5 | 5"], null]);
  assert.equal((await list({ each: true })).lines.length, 5);
});

test("comments stand under the words that were written and what they are about; deleted words are said nowhere", { ...quick, tags: ["activity.timeline"] }, async () => {
  const world = new World(6), { me, agent, list, orbit } = await desk(world);
  const { tasks: [task] } = await me(createTask, { title: "Order the labels" });
  world.now += DAY;
  const { thread, comment } = await agent(createComment, { on: { item: task! }, text: "Which  harbour\nis meant?" });
  const [line] = (await list({ what: ["comment"] })).lines;
  assert.deepEqual([told([line!]), line!.under, line!.item, line!.part, line!.concerns], [["alphaino | A comment was written | Which harbour is meant?"], "Order the labels", thread, comment, true]);
  await me(resolveThread, { thread }, { expect: orbit.me.get(threads, thread)!.$.revision });
  assert.deepEqual(told((await list({ record: thread })).lines), ["ada | A thread was resolved | Order the labels", "alphaino | A comment was written | Which harbour is meant?"]);
  await me(deleteComment, { comment }, { expect: [orbit.me.get(comments, comment)!.$.revision, orbit.me.get(threads, thread)!.$.revision] });
  assert.equal(JSON.stringify(await list({ each: true })).includes("harbour is meant"), false);
});

test("an item that is gone keeps its line and the title that it had", { ...quick, tags: ["activity.timeline"] }, async () => {
  const world = new World(7), { me, list, orbit } = await desk(world);
  const { tasks: [task] } = await me(createTask, { title: "A mistake" });
  world.now += DAY;
  await me(deleteTask, { tasks: [task!] }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  assert.deepEqual(told((await list()).lines), ["ada | Task deleted | A mistake", "ada | New task | A mistake"]);
});

test("filters by time, by who, by kind, by place and by words", { ...quick, tags: ["activity.filters"] }, async () => {
  const world = new World(8), { me, agent, list } = await desk(world);
  const { project } = await me(createProject, { name: "Harbour guide" });
  await agent(createTask, { title: "Old one", project });
  world.now += 9 * DAY;
  await me(createTask, { title: "Mine today" });
  await agent(createTask, { title: "Print the map", project });
  const titles = async (asked: Parameters<typeof list>[0]) => (await list(asked)).lines.map(one => one.title);
  assert.deepEqual(await titles({ period: "today" }), ["Print the map", "Mine today"]);
  assert.deepEqual(await titles({ period: "week", who: ["agents"] }), ["Print the map"]);
  assert.deepEqual(await titles({ who: ["me"] }), ["Mine today", "Harbour guide"]);
  assert.deepEqual(await titles({ who: ["ada/alphaino"], what: ["task.created"] }), ["Print the map", "Old one"]);
  assert.deepEqual(await titles({ what: ["project"] }), ["Harbour guide"]);
  assert.deepEqual(await titles({ where: project }), ["Print the map", "Old one", "Harbour guide"]);
  assert.deepEqual(await titles({ search: "HARBOUR map" }), []);
  assert.deepEqual(await titles({ search: "the MAP" }), ["Print the map"]);
  assert.deepEqual(await titles({ own: false }), ["Print the map", "Old one"], "what he did himself stays out if he doesn’t want it");
  const { who, what } = await list({ period: "today" });
  assert.deepEqual([who.map(one => one.id).sort(), what.map(one => one.event)], [["ada", "ada/alphaino"], ["task.created"]]);
});

test("in a team the page shows what the others and the agents did, and his own only when he asks for it or for somebody; alone it shows everything", { tags: ["activity.filters"] }, () => {
  assert.deepEqual(asksFor({ period: "week" }, true), { period: "week", own: false });
  assert.deepEqual(asksFor({ period: "week", own: true }, true), { period: "week" });
  assert.deepEqual(asksFor({ who: ["me"] }, true), { who: ["me"] });
  assert.deepEqual([asksFor({}, false), asksFor({ own: true }, false)], [{}, {}]);
});
