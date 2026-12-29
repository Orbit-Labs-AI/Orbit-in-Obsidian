import assert from "node:assert/strict";
import test from "node:test";
import { homeAt } from "../../../src/modules/task/follow-move.ts";
import { MoveDesk, old, target } from "../compose/desk.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { createTask, followTask, tasks } from "../../../src/contracts/task.ts";
import { taskModules } from "./fixture.ts";
import { digest } from "../../../src/kernel/index.ts";

const from = "file:abcdefghij" as const, to = "file:klmnopqrst" as const;
const pair = { was: "/a", is: "/b", now: 0, until: 200 };

test("only a unique task line within the move follows, by ID before place; reversing restores the old home", { tags: ["compose.follow"] }, () => {
  const key = "task:abcdef1234", words = "- [ ] Read the tide ^orbit-abcdef1234", line = "- [ ] Read the tide";
  const bounds = [{ ...pair, now: 0, until: words.length, start: 0, end: words.length }];
  const home = { as: "line" as const, file: from, at: digest(words), words };
  assert.deepEqual(homeAt(key, home, words, bounds, to, false), { ...home, file: to });
  assert.deepEqual(homeAt(key, { ...home, file: to }, words, bounds, from, true), home);
  assert.equal(homeAt(key, home, line, bounds, to, false), null);
  const plain = { ...home, at: digest(line), words: line };
  assert.deepEqual(homeAt(key, plain, line, bounds, to, false), { ...plain, file: to });
  assert.equal(homeAt(key, plain, line + "\n" + line, bounds, to, false), null);
  assert.equal(homeAt(key, plain, line, [{ ...pair, now: 4 }], to, false), null);
});

test("a move changes only the task home; an unrelated caller cannot transfer it and undo restores it exactly", { tags: ["compose.follow"] }, async t => {
  const words = "- [ ] Read the tide";
  const desk = await new MoveDesk(taskModules).begin({ [old]: words + "\n", [target]: "# Notes\n" });
  t.after(() => desk.close());
  desk.incoming = [];
  await desk.world.finish(desk.orbit.part("task").start());
  const me = desk.orbit.me;
  const { file } = await desk.finish(me.call(ensureFile, { path: old }));
  const destination = (await desk.finish(me.call(ensureFile, { path: target }))).file;
  const home = { as: "line" as const, file, at: digest(words), words };
  const key = (await desk.finish(me.call(createTask, { title: "Read the tide", home }))).tasks[0]!;
  const fields = () => {
    const { $, ...row } = me.get(tasks, key)!;
    return row;
  };
  const before = fields();
  await assert.rejects(desk.finish(me.call(followTask, { move: "move:fake" })), { code: "not-prepared" });
  const done = await desk.transfer(await desk.selection("Read the tide"));
  assert.equal(done.along.tasks, 1);
  assert.deepEqual(fields(), { ...before, home: { ...home, file: destination } });
  await desk.undo(done.work);
  assert.deepEqual(fields(), before);
});
