import test from "node:test";
import assert from "node:assert/strict";
import { ensureFile } from "../../../src/contracts/document.ts";
import { pageChanged } from "../../../src/contracts/services.ts";
import { finishSeen, finishTask, tasks, updateTask, promoteCheckbox } from "../../../src/contracts/task.ts";
import { checkboxes, takeLine, readSource, updateCheckbox, writeLine } from "../../../src/contracts/task-notes.ts";
import { desk, deskWithRuns } from "../docmodel/desk.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { undo } from "../../../src/kernel/index.ts";
import { authorOf } from "../../../src/shared/author.ts";
import { boxes } from "../../../src/modules/task/checkbox.ts";
import { taskModules } from "./fixture.ts";

const path = "Write.md";
const raw = "# Draft\r\n\r\n- [ ] Proofread\r\n\t- [ ] Shorten\r\n\r\nMine.\r\n";
for (const allowed of [false, true]) test("a patch by an agent " + (allowed ? "submits under its name" : "cannot borrow the note owner's right to submit"), { tags: ["task.hand-edit"] }, async t => {
  const { one, bounded } = await deskWithRuns({ [path]: "- [ ] Real box\n" }, taskModules);
  t.after(() => one.close());
  await one.world.finish(one.orbit.part("host").start());
  const me = one.orbit.me;
  const { file } = await one.finish(me.call(ensureFile, { path }));
  const at = (await one.finish(me.call(checkboxes, { file }))).rows[0]!.at;
  const { task } = await one.finish(me.call(promoteCheckbox, { file, at, due: "2027-09-01" }));
  const bot = bounded("checker", ({ operation }) => allowed || operation.id === getBlocks.id || operation.id === patchNote.id).speaker;
  const { blocks, version } = await one.finish(bot.call(getBlocks, { file }));
  const before = one.pages.files.get(path)!;
  await one.finish(bot.call(patchNote, { file, since: version, edits: [{ do: "words", at: blocks.find(b => b.text.includes("Real box"))!.at, find: "[ ]", text: "[x]" }] }));
  const after = one.pages.files.get(path)!;
  assert.match(after, /\[x\]/);
  one.bridge.emit(pageChanged, { path, before, after, saved: true, origin: { is: "orbit", module: "docmodel", by: bot.by } });
  await one.world.run();
  if (!allowed) {
    one.pages.outside(path, after + "\nNotes\n");
    one.bridge.emit(pageChanged, { path, before: after, after: after + "\nNotes\n", saved: true, origin: { is: "typed" } });
    await one.world.run();
  }
  assert.equal(me.get(tasks, task)!.status === "in-review", allowed);
  assert.equal(authorOf(me.wrote(tasks, task, "status"))?.agent?.id, allowed ? "checker" : undefined);
});

test("an agent limited to tasks cannot promote a checkbox or move its words by updating a task", { tags: ["task.checkbox", "task.minimal-rewrite"] }, async t => {
  const { one, bounded } = await deskWithRuns({ [path]: raw }, taskModules);
  t.after(() => one.close());
  const me = one.orbit.me;
  const { file } = await one.finish(me.call(ensureFile, { path }));
  const { rows } = await one.finish(me.call(checkboxes, { file }));
  const bot = bounded("limited", ({ operation }) => operation.id !== patchNote.id && operation.id !== writeLine.id).speaker;
  await assert.rejects(one.finish(bot.call(promoteCheckbox, { file, at: rows[0]!.at, due: "2027-09-01" })), { code: "not-allowed" });
  assert.equal([...me.all(tasks)].length, 0);
  assert.equal(one.pages.files.get(path), raw);
  const { task } = await one.finish(me.call(promoteCheckbox, { file, at: rows[0]!.at, due: "2027-09-01" }));
  const before = one.pages.files.get(path), revision = me.get(tasks, task)!.$.revision;
  await assert.rejects(one.finish(bot.call(updateTask, { tasks: [task], set: { title: "Moved" } }, { expect: revision })), { code: "not-allowed" });
  assert.equal(me.get(tasks, task)!.$.revision, revision);
  assert.equal(one.pages.files.get(path), before);
});

async function setup() {
  const one = await desk({ [path]: raw }, true, taskModules);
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
    assert.ok(one.bridge.emit(pageChanged, { path, origin: { is: "other" }, before, after, saved: true }));
    await world.run();
  };
  return { one, me: orbit.me, file, rows, promote, at, now, outside };
}

for (const changed of [false, true]) test("a restart after task creation " + (changed ? "takes back the task if the line moved on" : "marks the same line once, including retries"), { tags: ["task.checkbox", "task.minimal-rewrite"] }, async t => {
  const { one, me, file, at, now } = await setup();
  t.after(() => one.close());
  const input = { file, at, due: "2027-02-03" } as const;
  const turn = one.pages.turn.bind(one.pages);
  one.pages.turn = (path, origin, work, signal) => {
    if (origin.is === "orbit" && origin.module === "task") throw new Error("Power cut before marking");
    return turn(path, origin, work, signal);
  };
  const refused = assert.rejects(Promise.resolve(me.call(promoteCheckbox, input, { key: "prom-k1" })), /Power cut/);
  await one.world.run(one.world.now + 500);
  await refused;
  one.pages.turn = turn;
  const made = [...me.all(tasks)];
  assert.equal(made.length, 1);
  assert.equal(now(), raw);
  await one.close();
  const newer = raw.replace("Proofread", "Something else");
  if (changed) one.pages.files.set(path, newer);
  await one.open();
  await one.world.finish(one.orbit.part("task").start());
  await one.world.run();
  const caller = one.orbit.me;
  if (changed) {
    assert.equal([...caller.all(tasks)].length, 0);
    assert.equal(now(), newer);
    return;
  }
  assert.match(now(), /\^orbit-/);
  for (const options of [{ key: "prom-k1" }, undefined]) {
    const retried = await one.finish(caller.call(promoteCheckbox, input, options));
    assert.equal(retried.task, made[0]!.key);
    assert.equal(retried.line, "written");
  }
  assert.equal([...caller.all(tasks)].length, 1);
  assert.equal(now().match(/\^orbit-/g)?.length, 1);
});

test("undoing the promotion restores the exact plain line and all its original signs", { tags: ["task.checkbox", "task.minimal-rewrite"] }, async t => {
  const { one, me, promote, now } = await setup();
  t.after(() => one.close());
  const { task, undo: act } = await promote();
  assert.match(now(), /📅.*\^orbit-/);
  await one.finish(me.call(undo, { act }, { press: one.orbit.press() }));
  assert.equal(me.get(tasks, task), undefined);
  assert.equal(now(), raw);
});

test("title signs round trip as words; one unwriteable title does not block another line's tick and retitle", { tags: ["task.checkbox-signs", "task.hand-edit"] }, async t => {
  const { one, me, file, rows, promote, now, outside } = await setup();
  t.after(() => one.close());
  const { task } = await promote();
  const second = await one.finish(me.call(promoteCheckbox, { file, at: (await rows())[0]!.at, priority: "urgent" }));
  const title = (words: string) => one.finish(me.call(updateTask, { tasks: [task], set: { title: words } }, { expect: me.get(tasks, task)!.$.revision }));
  for (const words of ["Email @alice", "Plan 📅 2027-04-01", "Urgent 🔺 now", "Repeat 🔁 daily", "Check ^myid", "Type &#64; @kai"]) {
    await title(words);
    assert.equal((await one.finish(me.call(writeLine, { task }))).line, "written");
    const box = boxes(now()).find(box => box.task === task)!;
    assert.equal(box.title, words);
    assert.deepEqual([box.names, box.due, box.priority, box.repeats], [[], "2027-02-03", "none", false]);
  }
  await title("Cannot\nfit");
  assert.equal((await one.finish(me.call(writeLine, { task }))).line, "changed");
  await outside(now().replace("[ ] Shorten", "[x] Shorter"));
  const row = me.get(tasks, second.task)!;
  assert.equal(row.status, "in-review");
  assert.equal(row.title, "Shorter");
  assert.equal((await one.finish(me.call(readSource, { task: second.task }))).state, "here");
});

test("signs inside an HTML comment are not instructions", { tags: ["task.checkbox-signs"] }, () => {
  const box = boxes("- [ ] Read <!-- @kai 🔁 🔺 📅 2027-03-04 --> tomorrow")[0]!;
  assert.deepEqual([box.names, box.due, box.priority, box.repeats], [[], null, "none", false]);
});

const conflict = "<<<<<<< ours\nA\n=======\nB\n>>>>>>> theirs\n";

test("a conflict anywhere in a note defers ticks and retitles until the note is resolved", { tags: ["task.hand-edit"] }, async t => {
  const { one, me, promote, outside, now } = await setup();
  t.after(() => one.close());
  const { task } = await promote(), before = me.get(tasks, task)!;
  const edited = now().replace("[ ] Proofread", "[x] Verify");
  await outside(edited + conflict);
  assert.equal(me.get(tasks, task)!.$.revision, before.$.revision);
  await outside(edited + "B\n");
  const after = me.get(tasks, task)!;
  assert.deepEqual([after.title, after.status], ["Verify", "in-review"]);
});

test("a conflict cannot leave a newly promoted task behind", { tags: ["task.checkbox"] }, async t => {
  const { one, me, promote, outside, now } = await setup();
  t.after(() => one.close());
  await outside(now() + conflict);
  await assert.rejects(promote(), { code: "in-conflict" });
  assert.equal([...me.all(tasks)].length, 0);
});

test("a saved Reading view tick counts while a second pane still has the same line unticked", { tags: ["task.hand-edit"] }, async t => {
  const { one, me, promote, now } = await setup();
  t.after(() => one.close());
  const { task } = await promote();
  const before = now(), after = before.replace("[ ]", "[x]");
  one.bridge.emit(pageChanged, { path, before, after, saved: true, origin: { is: "other" } });
  await one.world.run();
  assert.equal(me.get(tasks, task)!.status, "in-review");
  assert.equal(now(), before, "never echo the saved tick through a stale pane");
});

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
  await assert.rejects(promote(), { code: "changed" });
  assert.equal([...one.orbit.me.all(tasks)].length, 0);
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

test("a reviewed untick and title change on a finished task are one edit", { tags: ["task.hand-edit"] }, async t => {
  const { one, me, promote, now, outside } = await setup();
  t.after(() => one.close());
  const { task } = await promote();
  const row = () => me.get(tasks, task)!;
  const seen = finishSeen([row()]);
  await one.finish(me.call(finishTask, seen.input, { ...seen.options, press: one.orbit.press() }));
  await outside(now().replace("[x] Proofread", "[ ] Revise"));
  const { at } = await one.finish(me.call(readSource, { task }));
  await one.finish(me.call(takeLine, { task, at: at!, revision: row().$.revision }, { press: one.orbit.press() }));
  assert.deepEqual([row().title, row().status], ["Revise", "todo"]);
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
