import assert from "node:assert/strict";
import { test } from "node:test";
import { createAnchor, passages as anchorPassages, type AnchorKey, type FileKey } from "../../../src/contracts/anchor.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import {
  addTaskPassages, createTask, getTask, listTasks, openFromSelection, taskModule, tasks, updateTask, type Origin, type TaskKey,
} from "../../../src/contracts/task.ts";
import { undo, type Module, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { createTaskModule } from "../../../src/modules/task/index.ts";
import { isPlainCheckboxLine, taskMarksOf, visiblePassages } from "../../../src/modules/task/passages.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import type { Shown } from "../../../src/contracts/anchor.ts";
import { anchorStand, engine, NOTE, read as standRead, SINCE } from "../comment/anchor-stand.ts";

class TeamDevice extends Alone {
  override setup(): Setup { return { ...super.setup(), workspace: { kind: "team", name: "Spring guide" } }; }
}

const project = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };
const detail = { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") };
const editor = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
const access = modules.find(m => m.of.id === "access")!;

async function start(device: Alone, names: readonly string[]) {
  const orbit = await device.open();
  for (const name of names) await device.world.finish(orbit.part(name).start());
  return orbit;
}

test("task passages attach fresh selections and existing anchors, undo together, remove cleanly, and show in list filter", async () => {
  const world = new World(31), hub = new Hub(world);
  const asked = new Map<string, string | null>();
  const taskMod: Module = {
    of: taskModule,
    load: async () => ({
      default: createTaskModule({
        anchors: () => engine,
        askers: () => ({ who: async (origin: Origin) => asked.get(typeof origin === "string" ? origin : origin.place) ?? null }),
        fileKnown: (file, eye) => eye.nameOf(file) !== file || file === NOTE,
      }),
    }),
  };
  const a = new TeamDevice(world, [project, detail, editor, access, anchorStand, taskMod], "gh-alice");
  const b = new TeamDevice(world, [project, detail, editor, access, anchorStand, taskMod], "gh-bob");
  const oa = await start(a, ["anchor", "task"]), ob = await start(b, ["anchor", "task"]);

  const first = await world.finish(oa.me.call(createTask, {
    title: "Check harbour note",
    passages: [{ at: `${NOTE}/p/abc`, since: SINCE, span: { from: 0, to: 5 } }],
  }));
  const taskKey = first.out.tasks[0]! as TaskKey;
  const row = oa.me.get(tasks, taskKey)!;
  assert.equal(row.passages.length, 1);
  assert.equal(row.askedBy, null);
  const anchorKey = row.passages[0]!.anchor;
  assert.equal(oa.me.get(anchorPassages, anchorKey)?.$.made.act, first.act);

  const added = await world.finish(oa.me.call(addTaskPassages, {
    task: taskKey,
    passages: [{ at: `${NOTE}/p/abc`, since: SINCE, span: { from: 6, to: 11 } }],
  }));
  assert.equal(oa.me.get(tasks, taskKey)!.passages.length, 2);
  const secondAnchor = added.out.anchors[0]!;
  assert.equal(oa.me.get(anchorPassages, secondAnchor)?.$.made.act, added.act);

  await world.finish(oa.me.call(undo, { act: added.act! }, { press: oa.press() }));
  assert.equal(oa.me.get(tasks, taskKey)!.passages.length, 1);
  assert.equal(oa.me.get(anchorPassages, secondAnchor), undefined);

  const list = await world.finish(oa.me.call(listTasks, { filters: { file: [NOTE] } }));
  assert.deepEqual(list.out.tasks.map(one => one.key), [taskKey]);

  const kept = oa.me.get(tasks, taskKey)!.passages[0]!;
  await world.finish(oa.me.call(updateTask, { tasks: [taskKey], set: { passages: { remove: [kept] } } }));
  assert.equal(oa.me.get(tasks, taskKey)!.passages.length, 0);

  await world.finish(hub.meet(a, "git"));
  await world.finish(hub.meet(b, "git"));
  assert.equal(ob.me.get(tasks, taskKey)!.passages.length, 0);
});

test("private, missing, renamed and deleted note passages never leak words to unauthorized readers", async () => {
  const world = new World(41), hub = new Hub(world);
  const aliceTask: Module = {
    of: taskModule,
    load: async () => ({ default: createTaskModule({ fileKnown: file => file === "file:secret0001" }) }),
  };
  const bobTask: Module = {
    of: taskModule,
    load: async () => ({ default: createTaskModule({ fileKnown: () => false }) }),
  };
  const alice = new TeamDevice(world, [project, detail, editor, access, anchorStand, aliceTask], "gh-alice");
  const bob = new TeamDevice(world, [project, detail, editor, access, anchorStand, bobTask], "gh-bob");
  const oa = await start(alice, ["anchor", "task"]), ob = await start(bob, ["anchor", "task"]);

  const secretAnchor = (await world.finish(oa.me.call(createAnchor, {
    file: "file:secret0001" as FileKey,
    read: standRead("Top secret budget number"),
  }))).out.anchor;
  const madePrivate = await world.finish(oa.me.call(createAnchor, {
    file: "file:secret0002" as FileKey,
    read: standRead("Hidden private passage"),
  }));
  const shared = await world.finish(oa.me.call(createTask, {
    title: "Review notes",
    passages: [{ anchor: secretAnchor, words: "Top secret budget number" }],
  }));
  const taskKey = shared.out.tasks[0]! as TaskKey;

  const aliceProfile = await world.finish(oa.me.call(getTask, { task: taskKey }));
  assert.equal(aliceProfile.out.passages.rows.length, 1);
  assert.equal(aliceProfile.out.passages.rows[0]!.words, "Top secret budget number");

  const leaked = visiblePassages(ob.me, oa.me.get(tasks, taskKey)!.passages, () => false);
  assert.equal(leaked.shown.length, 0);
  assert.equal(leaked.partial, true);

  await world.finish(hub.meet(alice, "git"));
  await world.finish(hub.meet(bob, "git"));
  const bobWithHiddenFile = await world.finish(ob.me.call(getTask, { task: taskKey }));
  assert.equal(bobWithHiddenFile.out.passages.rows.length, 0);
  assert.equal(bobWithHiddenFile.out.partial, true);
  assert.equal(JSON.stringify(bobWithHiddenFile.out).includes("Top secret"), false);
  const bobHiddenAnchor = visiblePassages(ob.me, [{ anchor: "anchor:other0001" as AnchorKey, words: "Hidden secret words" }], () => true);
  assert.equal(bobHiddenAnchor.shown.length, 0);
  assert.equal(bobHiddenAnchor.partial, true);

  const missingAnchor = "anchor:missing0001" as AnchorKey;
  const missingOnly = visiblePassages(ob.me, [{ anchor: missingAnchor, words: "Should never appear" }], () => true);
  assert.equal(missingOnly.shown.length, 0);
  assert.equal(missingOnly.partial, true);
  const hiddenFile = visiblePassages(ob.me, [{ anchor: madePrivate.out.anchor, words: "Hidden private passage" }], () => false);
  assert.equal(hiddenFile.shown.length, 0);
  assert.equal(hiddenFile.partial, true);
});

test("reusing a shared mention anchor with private:true refuses scope mismatch without leaking passage text", { tags: ["task.create"] }, async () => {
  const world = new World(51), hub = new Hub(world);
  const fileMod = (): Module => ({
    of: taskModule,
    load: async () => ({ default: createTaskModule({ fileKnown: () => true }) }),
  });
  const alice = new TeamDevice(world, [project, detail, editor, access, anchorStand, fileMod()], "gh-alice", { privacy: { tell() {} } });
  const bob = new TeamDevice(world, [project, detail, editor, access, anchorStand, fileMod()], "gh-bob", { privacy: { tell() {} } });
  const oa = await start(alice, ["anchor", "task"]), ob = await start(bob, ["anchor", "task"]);

  const anchorA = (await world.finish(oa.me.call(createAnchor, { file: NOTE, read: standRead("Public mention") }))).out.anchor;
  const anchorB = (await world.finish(oa.me.call(createAnchor, { file: NOTE, read: standRead("Second anchor") }))).out.anchor;
  const shared = await world.finish(oa.me.call(createTask, {
    title: "Shared mention task",
    mention: anchorA,
    passages: [{ anchor: anchorA, words: "Public mention" }],
  }));
  const taskKey = shared.out.tasks[0]! as TaskKey;
  const sharedLogBefore = alice.disk.names("log/").map(p => alice.disk.peek(p)).join("");

  await assert.rejects(world.finish(oa.me.call(createTask, {
    title: "Private reuse attempt",
    private: true,
    mention: anchorA,
    passages: [{ anchor: anchorA, words: "Public mention" }, { anchor: anchorB, words: "CONFIDENTIAL_PRIVATE_QUOTE" }],
  })), { code: "private" });

  assert.equal(alice.disk.names("log/").map(p => alice.disk.peek(p)).join(""), sharedLogBefore);
  assert.equal(alice.disk.names("log/").some(p => alice.disk.peek(p)?.includes("CONFIDENTIAL_PRIVATE_QUOTE")), false);
  await world.finish(hub.meet(alice, "git"));
  await world.finish(hub.meet(bob, "git"));
  const bobView = await world.finish(ob.me.call(getTask, { task: taskKey }));
  assert.equal(JSON.stringify(bobView.out).includes("CONFIDENTIAL_PRIVATE_QUOTE"), false);
  assert.equal(bobView.out.passages.rows.length, 1);

  const privAnchor = (await world.finish(oa.me.call(createAnchor, { file: NOTE, read: standRead("Private mention") }))).out.anchor;
  await world.finish(oa.me.call(createTask, {
    title: "Private mention task",
    private: true,
    mention: privAnchor,
    passages: [{ anchor: privAnchor, words: "Private mention" }],
  }));
  await assert.rejects(world.finish(oa.me.call(createTask, {
    title: "Shared reuse attempt",
    mention: privAnchor,
    passages: [{ anchor: privAnchor, words: "Private mention" }, { anchor: anchorB, words: "Extra quote" }],
  })), { code: "private" });
  await alice.close();
  await bob.close();
});

test("a checkbox selection points to the board list instead of a nonexistent promotion command", () => {
  const reason = openFromSelection.refuses!["checkbox-line"]!;
  assert.match(reason.en, /Checkboxes in notes/);
  assert.match(reason.zh, /笔记中的复选框/);
});

test("plain checkbox lines stay out of passage tasks and quiet task marks show state", () => {
  const note = "Intro paragraph\n- [ ] Plain task\n- [x] Tracked task ^orbit-abc123\n> - [ ] Quoted box";
  const plainStart = note.indexOf("- [ ] Plain");
  const trackedStart = note.indexOf("- [x] Tracked");
  const quotedStart = note.indexOf("> - [ ] Quoted");
  const introEnd = note.indexOf("\n");

  assert.equal(isPlainCheckboxLine(note, { from: 0, to: introEnd }), false);
  assert.equal(isPlainCheckboxLine(note, { from: plainStart, to: plainStart + 16 }), true);
  assert.equal(isPlainCheckboxLine(note, { from: trackedStart, to: trackedStart + 18 }), false);
  assert.equal(isPlainCheckboxLine(note, { from: quotedStart, to: quotedStart + 18 }), true);
  assert.equal(isPlainCheckboxLine(note, { from: 0, to: note.length }), false);

  const shownHere = { standing: { is: "here" as const, proven: true, words: "same", at: { words: { from: 0, to: 5 } } }, span: { from: 0, to: 5 }, version: "v1", target: null, choices: [], at: null, was: null, now: { is: "here" as const, version: "v1", text: "Hello", length: 5, headings: [], words: "same" as const, around: "same" as const, target: null } } as unknown as Shown;
  const marks = taskMarksOf([
    { one: { task: "task:1" as TaskKey, title: "Open task", status: "in-progress", anchor: "anchor:1" as AnchorKey, nth: 1, of: 1, shown: shownHere }, id: "anchor:1", span: { from: 0, to: 5 }, sure: true },
    { one: { task: "task:2" as TaskKey, title: "Done task", status: "done", anchor: "anchor:2" as AnchorKey, nth: 1, of: 1, shown: shownHere }, id: "anchor:2", span: { from: 0, to: 5 }, sure: true },
  ], word => word.en);
  assert.equal(marks.length, 1);
  assert.equal(marks[0]!.tone, "accent");
  assert.match(marks[0]!.title ?? "", /In progress · Open task/);
  assert.match(marks[0]!.title ?? "", /Several tasks point here/);
});
