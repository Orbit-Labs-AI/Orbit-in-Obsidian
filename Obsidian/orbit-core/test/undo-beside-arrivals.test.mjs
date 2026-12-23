import assert from "node:assert/strict";
import { test } from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { source } = loader.createSandbox({}), { showText } = source("orbit-core/storage/pane-text.js");
const { appendTask, updatePersonalTask, parsePersonalTasks } = source("orbit-core/collab/personal-tasks.js");
const TITLES = ["Call the printer", "Book the room", "Order the paper"], STAMP = "2026-12-01T08:00:00.000Z", IS_TASK = /^[\s>]*(?:[-*+]|\d+\.)\s+\[.\] /;
const idOf = index => `0000000${index + 1}-0000-4000-8000-000000000001`;
const other = mark => (mark === " " ? "x" : " ");

function pane(text) {
  const editor = createEditor({ text }), arrivals = [], { dispatch } = editor.cm;
  const view = { editor, arrivals, data: text, lastSavedData: text, saving: false, dirty: false, getMode: () => "source", getViewData: () => editor.getValue(), setViewData() {} };
  editor.cm.dispatch = spec => { arrivals.push([spec.changes].flat()); return dispatch(spec); };
  view.edit = (from, to, insert) => { dispatch({ changes: { from, to, insert } }); view.data = view.lastSavedData = editor.getValue(); };
  view.boxOf = title => editor.getValue().indexOf(`] ${title}`) - 1;
  view.click = title => { const at = view.boxOf(title); view.edit(at, at + 1, other(editor.getValue()[at])); };
  view.arrive = edit => { assert.equal(showText(view, edit(editor.getValue())), true); view.data = view.lastSavedData = editor.getValue(); return editor.getValue(); };
  return view;
}

function stepsBack(view) {
  const texts = [];
  for (let before = null; before !== view.getViewData();) { before = view.getViewData(); view.editor.undo(); if (before !== view.getViewData()) texts.push(view.getViewData()); }
  return texts;
}

for (const prefix of ["- ", "* ", "12. ", "\t- ", "> - "]) {
  test(`a box ticked in the editor after "${prefix}" and changed elsewhere stays a box, however often the member presses undo`, () => {
    for (const clicks of [1, 2, 3]) for (const mark of [clicks % 2 ? " " : "x", "-"]) {
      const view = pane(`above\n${prefix}[ ] task\nbelow\n`);
      view.edit(view.boxOf("task") + 3, view.boxOf("task") + 3, "my ");
      for (let n = 0; n < clicks; n++) view.click("my task");
      const arrived = view.arrive(text => text.replace(/\[.\]/, `[${mark}]`)), texts = stepsBack(view);
      assert.ok(texts.length > 0);
      for (const text of texts) {
        const [above, line, below] = text.split("\n");
        assert.deepEqual([above, below], ["above", "below"]);
        assert.match(line, IS_TASK);
        assert.ok(line.startsWith(`${prefix}[${mark}] `), JSON.stringify(line));
      }
      for (const _ of texts) view.editor.redo();
      assert.equal(view.getViewData(), arrived);
    }
  });
}

test("a task note stays readable when a member ticks a task, Orbit moves it or somebody sets it back, and the member presses undo", () => {
  const task = (title, index) => ({ version: 1, id: idOf(index), owner: "bob", title, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none", createdAt: STAMP, createdBy: "bob", updatedAt: STAMP, updatedBy: "bob" });
  const context = { path: "Tasks/bob.md" }, note = TITLES.reduce((raw, title, index) => appendTask(raw, task(title, index), "", context), "---\nOwner: bob\n---\n\n# Tasks\n");
  const become = (ticked, status) => text => ticked.reduce((raw, index) => updatePersonalTask(raw, idOf(index), { status, updatedAt: "2026-12-23T09:00:00.000Z" }, context), text);
  const read = text => parsePersonalTasks(text).tasks.map(({ data, section }) => [data.title, data.status, section]);
  const arrivals = {
    "moved to Done": ticked => [become(ticked, "done")],
    "moved to Done and back": ticked => [become(ticked, "done"), become(ticked, "todo")],
    "set back in its place": ticked => [text => ticked.reduce((raw, index) => raw.replace(`- [x] ${TITLES[index]}`, `- [ ] ${TITLES[index]}`), text)],
  };
  for (const [what, edits] of Object.entries(arrivals)) for (const ticked of [[0], [1], [2], [0, 1], [1, 0], [0, 2], [1, 2]]) for (const clicks of [1, 3]) {
    const view = pane(note);
    for (const index of ticked) for (let n = 0; n < clicks; n++) view.click(TITLES[index]);
    for (const edit of edits(ticked)) view.arrive(edit);
    const arrived = read(view.getViewData()), texts = stepsBack(view);
    assert.ok(texts.length > 0);
    for (const text of texts) assert.deepEqual(read(text), arrived, `${ticked}, ${what}`);
  }
});

test("a task note stays readable when a member writes in the details of a task, ticks it, Orbit moves it, and the member presses undo", () => {
  const context = { path: "Tasks/bob.md" }, task = { version: 1, owner: "bob", status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none", createdAt: STAMP, createdBy: "bob", updatedAt: STAMP, updatedBy: "bob" };
  const note = TITLES.reduce((raw, title, index) => appendTask(raw, { ...task, id: idOf(index), title }, `First ${index}\nSecond ${index}`, context), "---\nOwner: bob\n---\n\n# Tasks\n");
  const works = {
    "types on": (view, at, line) => view.edit(at + line.length, at + line.length, " and more"),
    "adds a line": (view, at, line) => view.edit(at + line.length, at + line.length, "\nThird"),
    "cuts a line": (view, at, line) => view.edit(at, at + line.length + 1, ""),
    "deletes a line": (view, at, line) => view.edit(at - 1, at + line.length, ""),
  };
  for (const [what, work] of Object.entries(works)) for (const index of [0, 1, 2]) for (const line of [`First ${index}`, `Second ${index}`]) for (const ticksFirst of [true, false]) {
    const view = pane(note), write = () => work(view, view.getViewData().indexOf(line), line);
    if (ticksFirst) view.click(TITLES[index]);
    write();
    if (!ticksFirst) view.click(TITLES[index]);
    view.arrive(text => updatePersonalTask(text, idOf(index), { status: "done", updatedAt: "2026-12-23T09:00:00.000Z" }, context));
    for (const text of stepsBack(view)) assert.equal(parsePersonalTasks(text).tasks.length, 3, `${what}, ${line}`);
  }
});

test("lines that leave the note take what an undo brings back to an empty line or behind the line above, never before the line below", () => {
  for (const [before, line, spot] of [
    ["- [x] one\n- [ ] two\n- [ ] three\n", "- [ ] two\n", "- [x] one"],
    ["---\nAuthor: bob\nOwner: bob\n---\n", "Author: bob\n", "---"],
    ["above\n\ngone\nbelow\n", "gone\n", "above\n"],
    ["above\ngone\n\nbelow\n", "gone\n", "above\n"],
    ["above\ngone\n", "gone\n", "above\n"],
    ["gone\nbelow\n", "gone\n", ""],
  ]) {
    const view = pane(before), at = before.indexOf(line) + line.length - 2;
    view.edit(at, at + 1, "");
    const arrived = view.arrive(text => text.replace(line.slice(0, -2) + "\n", ""));
    view.editor.undo();
    assert.equal(view.getViewData(), arrived.slice(0, spot.length) + line.at(-2) + arrived.slice(spot.length), JSON.stringify(before));
  }
});

test("a box that arrives is replaced whole, and nothing else around it", () => {
  for (const [before, after, change] of [
    ["- [x] task\n", "- [ ] task\n", { from: 2, to: 6, insert: "[ ] " }],
    ["- [x]\n", "- [ ]\n", { from: 2, to: 5, insert: "[ ]" }],
    ["- [x] task\n", "- [ ] tasks\n", { from: 2, to: 10, insert: "[ ] tasks" }],
    ["- [x] task\n", "- [x] a task\n", { from: 6, to: 6, insert: "a " }],
    ["- task\n", "- [ ] task\n", { from: 2, to: 2, insert: "[ ] " }],
  ]) {
    const view = pane(before);
    view.arrive(() => after);
    assert.deepEqual(view.arrivals, [[change]], `${before} to ${after}`);
  }
});
