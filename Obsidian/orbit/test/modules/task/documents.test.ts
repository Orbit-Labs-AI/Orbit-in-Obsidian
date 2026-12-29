import test from "node:test";
import assert from "node:assert/strict";
import { ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { createTask, getTask, listTasks, promoteCheckbox, tasks, TieSources, updateTask } from "../../../src/contracts/task.ts";
import { checkboxes, listCheckboxes, makeNoteTask, readSource, reconcileNote, takeLine, writeLine, writePage } from "../../../src/contracts/task-notes.ts";
import { pageChanged } from "../../../src/contracts/services.ts";
import { filesChanged, undo } from "../../../src/kernel/index.ts";
import { Tasks } from "../../../src/modules/board/tasks.ts";
import { taskPage } from "../../../src/shared/orbit-root.ts";
import { peopleOfNote } from "../../../src/modules/task/notebook.ts";
import { Desk, deskWithRuns } from "../docmodel/desk.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { named } from "../identity/named.ts";
import { taskModules } from "./fixture.ts";

class Team extends Desk {
  override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Books" } }; }
}

const path = "Team/Guide.md", other = "New/Manual.md";

test("a task moved to Private leaves the readable page without blocking later shared tasks", { tags: ["task.readable-copy"] }, async t => {
  const { one, me, file } = await setup("- [ ] Move me\n");
  t.after(() => one.close());
  const at = (await one.finish(me.call(checkboxes, { file }))).rows[0]!.at;
  await one.finish(me.call(promoteCheckbox, { file, at, due: "2027-05-01" }));
  const page = () => one.pages.files.get(taskPage) ?? "";
  await one.finish(me.call(writePage, {}));
  assert.match(page(), /Move me/);
  await one.move(path, "Private/Diary.md");
  await one.finish(me.call(createTask, { title: "Another task" }));
  await one.finish(me.call(writePage, {}));
  assert.doesNotMatch(page(), /Move me|Diary/);
  assert.match(page(), /Another task/);
});

test("the source and checkboxes of a private home never disclose words or paths to a colleague or shared answer", { tags: ["task.open-source", "task.checkbox"] }, async t => {
  const { one, bounded, entry } = await deskWithRuns({ [path]: "- [ ] Hidden title\n" }, taskModules);
  t.after(() => one.close());
  const me = one.orbit.me, { file } = await one.finish(me.call(ensureFile, { path }));
  const at = (await one.finish(me.call(checkboxes, { file }))).rows[0]!.at;
  const { task } = await one.finish(me.call(promoteCheckbox, { file, at, due: "2027-05-01" }));
  await one.move(path, "Private/Diary.md");
  const shared = bounded("ao", () => true, { at: "comment:shared" }).speaker;
  for (const who of [one.orbit.as({ person: "bea" }, "window"), shared]) {
    for (const request of [() => one.finish(who.call(readSource, { task })), () => one.finish(who.call(checkboxes, { file })), () => one.finish(who.call(getTask, { task }))]) {
      const response = await request().catch((error: Error) => ({ ...error, message: error.message }));
      assert.doesNotMatch(JSON.stringify(response), /Hidden title|Diary|Private\/|Guide/, who.by.person + (who.by.agent?.id ?? ""));
    }
  }
  assert.equal(entry.drew(shared), false);
  const own = bounded("ao", () => true, { at: "own-chat" }).speaker;
  await assert.rejects(one.finish(own.call(readSource, { task })), { code: "private" });
  assert.equal(entry.drew(own), true);
});

async function setup(body: string) {
  const world = new World(), one = new Desk(world, undefined, true, taskModules);
  one.pages.files.set(path, body);
  await one.open();
  await world.finish(one.orbit.part("host").start());
  const me = one.orbit.me;
  const ensure = async (path: string) => (await one.finish(me.call(ensureFile, { path }))).file;
  const file = await ensure(path);
  const taskOf = async () => (await one.finish(me.call(makeNoteTask, { file }))).task;
  const all = () => one.finish(me.call(listTasks, {}));
  return { one, bridge: one.bridge, world, me, file, ensure, taskOf, all };
}

test("a note with existing task front matter cannot create a task during a merge conflict", { tags: ["task.document-task"] }, async t => {
  const header = "---\norbit_kind: document-task\n---\n";
  const { one, me, taskOf } = await setup(header + "<<<<<<< ours\nFirst\n=======\nSecond\n>>>>>>> theirs\n");
  t.after(() => one.close());
  await assert.rejects(taskOf(), { code: "in-conflict" });
  assert.equal([...me.all(tasks)].length, 0);
  one.pages.outside(path, header + "First\n");
  assert.equal(me.get(tasks, await taskOf())!.home?.as, "note");
});

test("one YAML reader accepts a commented title and nested properties without moving any of them", { tags: ["task.document-task"] }, async t => {
  const body = "---\n# team note\norbit_title: 'Send: report' # title\nlabels:\n  - name: docs\n    depth: 2\n---\nKeep me\n";
  const { one, taskOf, me } = await setup(body);
  t.after(() => one.close());
  const task = await taskOf();
  assert.equal(me.get(tasks, task)?.title, "Send: report");
  assert.equal(one.pages.files.get(path)!.replace("orbit_kind: document-task\n", ""), body);
});

test("solo checkboxes and whole notes retain only agents this person owns", { tags: ["task.note-assignment", "task.checkbox-signs"] }, async t => {
  const one = new Desk(new World(), undefined, true, [...taskModules, named(new Map(), "ada", undefined, [{ id: "alphaino", name: "AlphainO", answers: true }])]);
  t.after(() => one.close());
  one.pages.files.set(path, "@alphaino @outside\n\n- [ ] Proofread @alphaino @outside\n");
  await one.open();
  const me = one.orbit.me, { file } = await one.finish(me.call(ensureFile, { path }));
  const { rows } = await one.finish(me.call(checkboxes, { file }));
  assert.deepEqual(rows[0]!.names, ["alphaino"]);
  const note = await one.finish(me.call(makeNoteTask, { file }));
  const line = await one.finish(me.call(promoteCheckbox, { file, at: rows[0]!.at }));
  for (const { task } of [note, line]) {
    const names = me.get(tasks, task)!.assignees.map(one => one.to === "agent" ? one.agent : one.person);
    assert.deepEqual(names, ["alphaino"]);
  }
});

test("a private note makes private note and checkbox tasks, never leaks to shared logs or readable copy, and unknown team scope stays refused", { tags: ["task.document-task", "task.checkbox", "task.readable-copy"] }, async t => {
  const world = new World(), team = new Team(world, undefined, true, taskModules);
  t.after(() => team.close());
  team.pages.files.set(path, "No scope");
  await team.open();
  await assert.rejects(team.finish(team.orbit.me.call(ensureFile, { path })), { code: "private" });
  const { one, bounded, entry } = await deskWithRuns({ [path]: "- [ ] Public box\n", "Private/Proof.md": "- [ ] Secret step\n- [ ] Undo step\n" }, taskModules);
  t.after(() => one.close());
  await one.world.finish(one.orbit.part("host").start());
  const me = one.orbit.me, privatePath = "Private/Proof.md";
  const sharedFile = (await one.finish(me.call(ensureFile, { path }))).file;
  const { file } = await one.finish(me.call(ensureFile, { path: privatePath }));
  const noteTask = (await one.finish(me.call(makeNoteTask, { file }))).task;
  assert.equal((await one.finish(me.call(makeNoteTask, { file }))).task, noteTask);
  assert.equal(me.get(tasks, noteTask)?.$.private, true);
  assert.match(one.pages.files.get(privatePath)!, /orbit_kind: document-task/);
  const boxes = (await one.finish(me.call(checkboxes, { file }))).rows;
  assert.equal(boxes[0]?.parent, noteTask);
  const promoted = await one.finish(me.call(promoteCheckbox, { file, at: boxes[0]!.at, priority: "high" }));
  const child = me.get(tasks, promoted.task)!;
  assert.equal(child.$.private, true);
  assert.equal(child.parent, noteTask);
  assert.match(one.pages.files.get(privatePath)!, new RegExp("\\^orbit-" + promoted.task.slice(5)));
  assert.equal((await one.finish(me.call(readSource, { task: promoted.task }))).state, "here");
  await one.finish(me.call(updateTask, { tasks: [promoted.task], set: { title: "Secret renamed" } }, { expect: child.$.revision }));
  assert.match(one.pages.files.get(privatePath)!, /Secret renamed/);
  const beforeTick = one.pages.files.get(privatePath)!, afterTick = beforeTick.replace("[ ] Secret renamed", "[x] Secret renamed");
  one.pages.outside(privatePath, afterTick);
  assert.ok(one.bridge.emit(pageChanged, { path: privatePath, origin: { is: "other" }, before: beforeTick, after: afterTick, saved: true }));
  await one.world.run();
  assert.equal(me.get(tasks, promoted.task)!.status, "in-review");
  const unticked = one.pages.files.get(privatePath)!.replace("[x] Secret renamed", "[ ] Secret revised");
  one.pages.outside(privatePath, unticked);
  await one.world.run();
  const src = await one.finish(me.call(readSource, { task: promoted.task }));
  await one.finish(me.call(takeLine, { task: promoted.task, at: src.at!, revision: me.get(tasks, promoted.task)!.$.revision }, { press: one.orbit.press() }));
  assert.deepEqual([me.get(tasks, promoted.task)!.title, me.get(tasks, promoted.task)!.status], ["Secret revised", "todo"]);
  const second = await one.finish(me.call(promoteCheckbox, { file, at: (await one.finish(me.call(checkboxes, { file }))).rows[0]!.at, priority: "low" }));
  assert.equal(me.get(tasks, second.task)?.$.private, true);
  await one.finish(me.call(undo, { act: second.undo }, { press: one.orbit.press() }));
  assert.equal(me.get(tasks, second.task), undefined);
  assert.doesNotMatch(one.pages.files.get(privatePath)!, new RegExp("\\^orbit-" + second.task.slice(5)));
  const ownBoxes = await one.finish(me.call(listCheckboxes, {}));
  assert.ok(ownBoxes.rows.some(row => row.file === file && row.title === "Undo step"));
  const sharedRun = bounded("ao", () => true, { at: "comment:shared" }).speaker;
  const ownRun = bounded("ao", () => true, { at: "own-chat" }).speaker;
  for (const who of [one.orbit.as({ person: "bea" }, "window"), sharedRun, ownRun]) {
    const listed = await one.finish(who.call(listCheckboxes, {}));
    assert.ok(listed.rows.every(row => row.file === sharedFile));
    assert.doesNotMatch(JSON.stringify(listed), new RegExp(file + "|Undo step|Secret"));
  }
  assert.equal(entry.drew(ownRun), false);
  await assert.rejects(one.finish(ownRun.call(promoteCheckbox, { file, at: (await one.finish(me.call(checkboxes, { file }))).rows[0]!.at, priority: "medium" })), { code: "private" });
  await one.finish(me.call(writePage, {}));
  const readablePage = one.pages.files.get(taskPage) ?? "";
  assert.doesNotMatch(readablePage, /Secret|Proof|Undo step/);
  assert.equal([...me.all(tasks, "shared")].length, 0);
  const sharedLog = one.disk.names("log/").map(name => one.disk.peek(name)).join("");
  for (const token of [noteTask, promoted.task, file, "Secret", "Proof.md"]) assert.ok(!sharedLog.includes(token), "leaked to shared log: " + token);
});

test("a private task ID is never mirrored into a shared note after moving or mid-conversion", { tags: ["task.document-task", "task.checkbox", "task.minimal-rewrite"] }, async t => {
  const world = new World(), one = new Desk(world, undefined, true, taskModules);
  t.after(() => one.close());
  const privatePath = "Private/Carry.md", sharedPath = "Team/Carry.md";
  one.pages.files.set(privatePath, "- [ ] Stay private\n- [ ] Plain line\n");
  await one.open();
  const me = one.orbit.me;
  const { file } = await one.finish(me.call(ensureFile, { path: privatePath }));
  const rows = (await one.finish(me.call(checkboxes, { file }))).rows;
  const { task } = await one.finish(me.call(promoteCheckbox, { file, at: rows[0]!.at, priority: "high" }));
  assert.equal(me.get(tasks, task)?.$.private, true);
  await one.move(privatePath, sharedPath);
  const { file: sharedFile } = await one.finish(me.call(ensureFile, { path: sharedPath }));
  await one.finish(me.call(updateTask, { tasks: [task], set: { title: "Do not mirror" } }, { expect: me.get(tasks, task)!.$.revision }));
  await assert.rejects(one.finish(me.call(writeLine, { task })), { code: "private" });
  assert.doesNotMatch(one.pages.files.get(sharedPath)!, /Do not mirror/);
  one.pages.outside(sharedPath, one.pages.files.get(sharedPath)!.replace("[ ] Stay private", "[x] Stay private"));
  await one.world.run();
  await one.finish(me.call(reconcileNote, { file: sharedFile }));
  assert.equal(me.get(tasks, task)!.status, "todo");
  const sharedBoxes = (await one.finish(me.call(checkboxes, { file: sharedFile }))).rows;
  assert.equal(sharedBoxes.find(box => box.title === "Plain line")?.parent, null);
  const racePrivate = "Private/Race.md", raceShared = "Team/Race.md";
  one.pages.files.set(racePrivate, "- [ ] Race step\n");
  const { file: raceFile } = await one.finish(me.call(ensureFile, { path: racePrivate }));
  const raceAt = (await one.finish(me.call(checkboxes, { file: raceFile }))).rows[0]!.at;
  let moved = false;
  one.pages.meanwhile = (moment, notePath) => {
    if (moment === "decided" && notePath === racePrivate && !moved) {
      moved = true;
      void one.move(racePrivate, raceShared);
    }
  };
  await assert.rejects(one.finish(me.call(promoteCheckbox, { file: raceFile, at: raceAt, priority: "high" })), { code: "no-note" });
  await one.world.run();
  assert.doesNotMatch(one.pages.files.get(raceShared)!, /\^orbit-/);
  assert.equal([...me.all(tasks)].filter(row => row.title === "Race step").length, 0);
  const retryPrivate = "Private/Retry.md", retryShared = "Team/Retry.md";
  one.pages.files.set(retryPrivate, "- [ ] Retry step\n");
  const { file: retryFile } = await one.finish(me.call(ensureFile, { path: retryPrivate }));
  const retryAt = (await one.finish(me.call(checkboxes, { file: retryFile }))).rows[0]!.at;
  await one.finish(me.call(promoteCheckbox, { file: retryFile, at: retryAt, priority: "high" }));
  const retryTask = [...me.all(tasks)].find(row => row.title === "Retry step")!;
  await one.move(retryPrivate, retryShared);
  one.pages.outside(retryShared, "- [ ] Retry step\n");
  await assert.rejects(one.finish(me.call(promoteCheckbox, { file: retryFile, at: retryAt, priority: "high" })), { code: "private" });
  assert.doesNotMatch(one.pages.files.get(retryShared)!, new RegExp("\\^orbit-" + retryTask.key.slice(5)));
  const sharedHost = "Team/Host.md";
  one.pages.files.set(sharedHost, `- [ ] Private ^orbit-${task.slice(5)}\n  - [ ] Child in shared\n`);
  const { file: hostFile } = await one.finish(me.call(ensureFile, { path: sharedHost }));
  const hostBoxes = (await one.finish(me.call(checkboxes, { file: hostFile }))).rows;
  assert.equal(hostBoxes[0]?.parent, null);
});

test("a whole note keeps its properties and body, assigns only a line of names and owns its checklist", { tags: ["task.document-task", "task.note-assignment"] }, async () => {
  for (const [names, expects] of [["@kai, @sam", ["gh-kai", "gh-sam"]], ["Ask @kai tomorrow", []]] as const) {
    const body = "\ufeff---\r\nplace: Spain\r\n---\r\n\r\n" + names + "\r\n\r\n- [ ] Read\r\n";
    const { one, file, me, taskOf } = await setup(body);
    const key = await taskOf();
    assert.equal(await taskOf(), key);
    assert.equal(one.pages.files.get(path), body.replace("place: Spain", "orbit_kind: document-task\r\nplace: Spain"));
    assert.deepEqual(peopleOfNote(path, one.pages.files.get(path)!.slice(1)).assignees.map(one => one.person).sort(), expects);
    assert.equal(me.get(tasks, key)?.assignees.length, 0);
    const [box] = (await one.finish(me.call(checkboxes, { file }))).rows;
    assert.equal(box?.parent, key);
    const { task } = await one.finish(me.call(promoteCheckbox, { file, at: box!.at, priority: "high" }));
    assert.equal(me.get(tasks, task)?.parent, key);
    await one.close();
  }
});

test("a second device gets the same whole-note task and key, including after a restart", { tags: ["task.document-task", "task.documents-follow"] }, async () => {
  const { one, world, file, taskOf } = await setup("Instructions.\n");
  const task = await taskOf(), hub = new Hub(world);
  const other = new Desk(world, undefined, true, taskModules);
  other.pages.files.set(path, one.pages.files.get(path)!);
  await other.open();
  for (const device of [one, other]) await world.finish(hub.meet(device, "sync"));
  await other.close();
  await other.open();
  const me = other.orbit.me;
  await other.finish(me.call(writePage, {}));
  const after = await other.finish(me.call(makeNoteTask, { file }));
  assert.equal(after.task, task);
  assert.equal((await other.finish(me.call(listTasks, {}))).tasks.length, 1);
  assert.equal(other.pages.files.get(path), one.pages.files.get(path));
  await one.close();
  await other.close();
});

test("ordered files and a note task follow a rename, never the new occupant; deleting and restoring follows the register", { tags: ["task.documents", "task.documents-follow", "task.follows-page"] }, async () => {
  const { one, bridge, world, me, file, ensure, taskOf, all } = await setup("Words\n");
  const key = await taskOf();
  const ties = new TieSources(me);
  const board = () => new Tasks([...me.all(tasks)], { look: me, me: me.me, device: "here", workspace: "solo", today: "2026-12-29", ties });
  const pages = one.pages.files;
  pages.set("cover.png", "image");
  const cover = await ensure("cover.png");
  const { tasks: [linked] } = await one.finish(me.call(createTask, { title: "Linked", files: [cover, file] }));
  const origin = { is: "other" as const };
  const words = pages.get(path)!;
  pages.set(other, words);
  pages.delete(path);
  bridge.emit(filesChanged, { files: [], moved: [{ from: path, to: other, folder: false, origin }] });
  await world.run();
  pages.set(path, "Replacement");
  const replacement = await ensure(path);
  assert.notEqual(file, replacement);
  assert.equal((await one.finish(me.call(readSource, { task: key }))).path, other);
  const profile = await one.finish(me.call(getTask, { task: linked! }));
  assert.deepEqual(profile.files.rows.map(row => row.name), ["cover.png", other]);
  pages.delete(other);
  bridge.emit(filesChanged, { files: [{ path: other, is: "deleted", origin }], moved: [] });
  await world.run();
  assert.equal(me.get(registeredFiles, file)?.gone, true);
  assert.deepEqual((await all()).tasks.map(row => row.key), [linked]);
  assert.deepEqual(board().items.map(row => row.key), [linked]);
  await assert.rejects(one.finish(me.call(getTask, { task: key })), { code: "missing" });
  pages.set(other, words);
  bridge.emit(filesChanged, { files: [{ path: other, is: "created", origin }], moved: [] });
  await world.run();
  assert.equal(await ensure(other), file);
  assert.equal((await all()).tasks.length, 2);
  assert.equal(board().items.length, 2);
  await one.close();
});
