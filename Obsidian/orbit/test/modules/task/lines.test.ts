import test from "node:test";
import assert from "node:assert/strict";
import { ensureFile } from "../../../src/contracts/document.ts";
import { pageChanged } from "../../../src/contracts/services.ts";
import { finishSeen, finishTask, tasks, updateTask, promoteCheckbox } from "../../../src/contracts/task.ts";
import { checkboxes, takeLine, readSource, updateCheckbox, writeLine } from "../../../src/contracts/task-notes.ts";
import { createSignalBridge } from "../../../src/platform/services/bridge.ts";
import { desk } from "../docmodel/desk.ts";
import { taskModules } from "./fixture.ts";

const path = "Write.md";
const raw = "# Draft\r\n\r\n- [ ] Proofread\r\n\t- [ ] Shorten\r\n\r\nMine.\r\n";
async function setup() {
  const bridge = createSignalBridge();
  const one = await desk({ [path]: raw }, true, [...taskModules, bridge.module]);
  const { orbit, pages, world } = one;
  await world.finish(orbit.part("host").start());
  const { file } = await one.finish(orbit.me.call(ensureFile, { path }));
  const rows = async () => (await one.finish(orbit.me.call(checkboxes, { file }))).rows;
  const at = (await rows())[0]!.at;
  const promote = () => one.finish(orbit.me.call(promoteCheckbox, { file, at, due: "2027-02-03" }));
  const now = () => pages.files.get(path)!;
  const outside = async (after: string) => {
    const before = now();
    pages.outside(path, after.replaceAll("\r\n", "\n"));
    assert.ok(bridge.emit(pageChanged, { path, origin: { is: "other" }, before, after, saved: true }));
    await world.run();
  };
  return { one, me: orbit.me, file, rows, promote, at, now, outside };
}

test("an outside writer wins a race with promotion; the new words are not claimed by the task", { tags: ["task.minimal-rewrite"] }, async () => {
  const { one, promote, now } = await setup();
  const replacement = raw.replace("Proofread", "Other words");
  let changed = false;
  one.pages.meanwhile = (moment, file) => {
    if (moment === "decided" && file === path && !changed) {
      changed = true;
      one.pages.files.set(path, replacement);
    }
  };
  const { line, task } = await promote();
  assert.equal(line, "changed");
  assert.equal(now(), replacement);
  assert.equal((await one.finish(one.orbit.me.call(writeLine, { task }))).line, "missing-id");
  assert.equal(now(), replacement);
  await one.close();
});

test("adding a day promotes once; the task and its children stay on the same line and a board tick is mirrored", { tags: ["task.checkbox", "task.hand-edit", "task.minimal-rewrite"] }, async () => {
  const { one, me, file, rows, promote, at, now } = await setup();
  const { task } = await promote();
  const id = "^orbit-" + task.slice(5);
  const expected = raw.replace("Proofread", "Proofread 📅 2027-02-03 " + id);
  assert.equal(now(), expected);
  assert.equal((await rows())[0]?.parent, task);
  await assert.rejects(one.finish(me.call(updateCheckbox, { file, at, ticked: true })), { code: "changed" });
  const get = () => me.get(tasks, task)!;
  await one.finish(me.call(updateTask, { tasks: [task], set: { title: "Read", priority: "high" } }, { expect: get().$.revision }));
  assert.equal(now(), expected.replace("Proofread", "Read").replace(id, "⏫ " + id));
  const seen = finishSeen([get()]);
  await one.finish(me.call(finishTask, seen.input, { ...seen.options, press: one.orbit.press() }));
  assert.ok(now().includes("- [x] Read"));
  assert.equal(get().status, "done");
  await one.close();
});

test("only a person can take reviewed words and an untick, and only at the task and line versions shown", { tags: ["task.hand-edit"] }, async () => {
  const { one, me, promote, now, outside } = await setup();
  const { task } = await promote();
  const get = () => me.get(tasks, task)!;
  const first = now();
  await outside(first.replace("[ ]", "[x]"));
  await outside(first.replace("Proofread", "Recheck"));
  const read = async () => {
    const { at } = await one.finish(me.call(readSource, { task }));
    return { task, at: at!, revision: get().$.revision };
  };
  const given = await read();
  await assert.rejects(one.finish(me.call(takeLine, given)));
  await outside(first.replace("Proofread", "Check again"));
  await assert.rejects(one.finish(me.call(takeLine, given, { press: one.orbit.press() })), { code: "changed" });
  assert.equal(get().title, "Proofread");
  await one.finish(me.call(takeLine, await read(), { press: one.orbit.press() }));
  assert.equal(get().title, "Check again");
  assert.notEqual(get().status, "in-review");
  assert.equal(now(), first.replace("Proofread", "Check again"));
  await one.close();
});

test("an unwitnessed tick submits once; unticking, rewording or copying an ID never silently wins", { tags: ["task.hand-edit", "task.open-source"] }, async () => {
  const { one, me, promote, now, outside } = await setup();
  const { task } = await promote();
  const get = () => me.get(tasks, task)!;
  const original = now(), tick = original.replace("[ ]", "[x]");
  await outside(tick);
  assert.equal(get().status, "in-review");
  const revision = get().$.revision;
  await outside(tick);
  await outside(original);
  assert.equal(get().$.revision, revision);
  const hand = original.replace("Proofread", "My title");
  await outside(hand);
  assert.equal(get().title, "Proofread");
  const source = await one.finish(me.call(readSource, { task }));
  assert.equal(source.state, "changed");
  assert.match(source.words, /My title/);
  assert.equal((await one.finish(me.call(writeLine, { task }))).line, "changed");
  await outside(hand + hand);
  assert.equal((await one.finish(me.call(writeLine, { task }))).line, "duplicate-id");
  assert.equal(now(), hand + hand);
  await outside(raw);
  assert.equal((await one.finish(me.call(writeLine, { task }))).line, "missing-id");
  assert.equal(now(), raw);
  await one.close();
});
