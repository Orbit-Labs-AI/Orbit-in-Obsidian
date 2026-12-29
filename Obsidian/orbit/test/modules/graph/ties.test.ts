import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { graphModule, cardOf, taskOf } from "../../../src/contracts/graph.ts";
import type { Act } from "../../../src/contracts/detail.ts";
import { createTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { holds, tied, untied, whyNot } from "../../../src/modules/graph/ties.ts";
import type { Tie } from "../../../src/shared/graph/map.ts";
import { Device, World } from "../../kit/world/world.ts";
import { index, taskModules } from "../task/fixture.ts";

async function desk() {
  const world = new World(3), orbit = await new Device(world, [...taskModules], "ada").open(), { me } = orbit;
  await world.finish(orbit.part("task").start());
  const make = async (title: string, more: object = {}) => (await world.finish(me.call(createTask, { title, ...more }))).out.tasks[0] as TaskKey;
  const may = ({ by, input }: Act) => me.may(by, input).yes, read = () => index(me);
  const does = ({ by, input, expect }: Act) => world.finish(me.call(by, input, { expect }));
  return { make, may, read, does, row: (key: TaskKey) => me.get(tasks, key)! };
}

test("a line of each kind is written at the second task and taken away again", { tags: ["graph.connect-by-line", "graph.remove-line"] }, async () => {
  const { make, may, read, does, row } = await desk(), draft = await make("Draft"), print = await make("Print");
  for (const kind of ["blocks", "parent", "related"] as const) {
    const tie: Tie = { kind, from: draft, to: print };
    deepStrictEqual([whyNot(tie, read()), holds(tie, read())], [undefined, false], kind);
    await does(tied(tie, read(), may));
    strictEqual(holds(tie, read()), true, kind);
    await does(untied(tie, read(), may));
    strictEqual(holds(tie, read()), false, kind);
  }
  deepStrictEqual([row(print).prerequisites, row(print).parent, row(print).related, row(draft).related], [[], null, [], []]);
});

test("a related task is noted at the end where the person may write, and taken away from whichever end holds it", { tags: ["graph.connect-by-line"] }, async () => {
  const { make, read, does, row, may } = await desk(), mine = await make("Mine"), theirs = await make("Theirs"), tie: Tie = { kind: "related", from: mine, to: theirs };
  const only = ({ input }: Act) => (input as { tasks: string[] }).tasks[0] === mine;
  await does(tied(tie, read(), only));
  deepStrictEqual([row(mine).related, row(theirs).related], [[theirs], []]);
  await does(untied({ ...tie, from: theirs, to: mine }, read(), may));
  deepStrictEqual([row(mine).related, holds(tie, read())], [[], false]);
});

test("a loop is refused before anybody lets go of the line, with the way back in titles and both languages", { tags: ["graph.connect-by-line", "graph.cycle-mark"] }, async () => {
  const { make, read } = await desk(), a = await make("Measure"), b = await make("Draw", { prerequisites: [a] }), c = await make("Print", { prerequisites: [b] }), part = await make("Bind", { parent: c });
  deepStrictEqual(whyNot({ kind: "blocks", from: c, to: a }, read()), {
    zh: "这样会互相等待，谁都无法开始：“Measure”等待“Print”，“Print”等待“Draw”，“Draw”等待“Measure”",
    en: "They would wait for each other, so none could begin: “Measure” waits for “Print”, “Print” waits for “Draw”, “Draw” waits for “Measure”",
  });
  ok(whyNot({ kind: "blocks", from: c, to: part }, read())!.en.startsWith("A task can't wait for its own parent or subtask: "));
  strictEqual(whyNot({ kind: "blocks", from: a, to: a }, read())!.en, "A task can't be tied to itself");
});

test("the place of a card has one key on every device", { tags: ["graph.positions"] }, () => {
  strictEqual(taskOf(cardOf("task:it12bhwxblp5xmmv")), "task:it12bhwxblp5xmmv");
  strictEqual(graphModule.id, "graph");
});
