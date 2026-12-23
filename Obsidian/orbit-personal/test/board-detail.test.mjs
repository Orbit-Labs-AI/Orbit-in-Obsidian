import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { boardApp, deferred, settle } from "./helpers/board-view.mjs";

let board = null;
const start = async options => (board = await boardApp(options));
afterEach(() => { board?.dispose(); board = null; });

const pane = view => view.detailEl;
const title = view => pane(view).querySelector(".ob-t-in");
const text = view => pane(view).querySelector("textarea");
const press = (view, label) => board.click(board.button(pane(view), label));
const change = (node, value) => { node.value = value; node.dispatchEvent(board.env.event("change", { bubbles: true })); };
const undo = async () => { board.click(board.button(board.toasts().at(-1), "Undo")); await settle(20); };

async function taskPane(values = {}) {
  const { workspace, openView } = await start(), view = await openView();
  workspace.assertRelations = () => {};
  const task = await workspace.createTask({ title: "Water the plants", description: "Twice a week", ...values });
  view.openTaskPane(task.id);
  return { view, task, workspace, stored: () => workspace.get(task.id).values };
}

async function choicePane(values = {}) {
  const { choices, openView } = await start(), view = await openView();
  const choice = await choices.create({ title: "Pick an editor", options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }], ...values });
  view.openChoicePane(choice.id);
  return { view, choice, choices, stored: () => choices.get(choice.id) };
}

describe("A task being edited in Board's detail pane", () => {
  it("keeps what is being typed when the task changes elsewhere, and shows the new values of the other fields", async () => {
    const { view, task, workspace } = await taskPane();
    const description = text(view);
    board.type(description, "Twice a week, more in summer");
    await workspace.updateTask(task.id, { status: "in-progress", project: "Garden" });
    await board.draw();
    assert.equal(text(view).value, "Twice a week, more in summer");
    assert.ok(text(view) === description, "the field in use stays in place, so the cursor stays too");
    assert.equal(board.field(pane(view), "Status").value, "in-progress");
  });

  it("keeps what is being typed when a subtask is ticked", async () => {
    const { view, task, workspace } = await taskPane();
    const child = await workspace.createTask({ title: "Fill the can", parentId: task.id });
    await board.draw();
    board.type(text(view), "Not saved yet");
    const tick = pane(view).querySelector(".ob-rel input");
    tick.checked = true;
    tick.dispatchEvent(board.env.event("change", { bubbles: true }));
    await settle(20);
    await board.draw();
    assert.equal(workspace.get(child.id).values.status, "done");
    assert.equal(text(view).value, "Not saved yet");
  });

  it("saves only what the person changed, so a newer value of another field stays", async () => {
    const { view, task, workspace, stored } = await taskPane();
    board.type(title(view), "Water all plants");
    await workspace.updateTask(task.id, { status: "in-review", due: "2027-03-01" });
    press(view, "Save");
    await settle(20);
    assert.equal(stored().title, "Water all plants");
    assert.equal(stored().status, "in-review");
    assert.equal(stored().due, "2027-03-01");
  });

  it("asks before it replaces a text that was changed elsewhere meanwhile: the first Save shows the newer text, the second keeps the person's", async () => {
    const { view, task, workspace, stored } = await taskPane();
    board.type(text(view), "My text");
    await workspace.updateTask(task.id, { description: "Text from an agent" });
    await board.draw();
    press(view, "Save");
    await settle(20);
    assert.equal(stored().description, "Text from an agent");
    assert.equal(text(view).value, "My text");
    assert.match(pane(view).textContent, /Text from an agent/);
    assert.match(view.banner.textContent, /Changed elsewhere: Description/);
    press(view, "Save");
    await settle(20);
    assert.equal(stored().description, "My text");
  });

  it("takes the newer text over when the person chooses the latest values", async () => {
    const { view, task, workspace, stored } = await taskPane();
    board.type(text(view), "My text");
    await workspace.updateTask(task.id, { description: "Text from an agent" });
    press(view, "Save");
    await settle(20);
    press(view, "Replace inputs with latest");
    assert.equal(text(view).value, "Text from an agent");
    assert.equal(stored().description, "Text from an agent");
  });

  it("keeps what is typed while a save is running, as unsaved text", async () => {
    const { view, workspace, stored } = await taskPane(), gate = deferred(), update = workspace.updateTask.bind(workspace);
    workspace.updateTask = async (...args) => { await gate.promise; return update(...args); };
    board.type(text(view), "First half");
    press(view, "Save");
    await settle();
    board.type(text(view), "First half and the second");
    gate.resolve();
    await settle(20);
    await board.draw();
    assert.equal(stored().description, "First half");
    assert.equal(text(view).value, "First half and the second");
    press(view, "Save");
    await settle(20);
    assert.equal(stored().description, "First half and the second");
  });

  it("stays open with its text while Orbit in Obsidian Personal restarts, and when the task is deleted elsewhere", async () => {
    const { view, task, workspace } = await taskPane();
    board.type(text(view), "Still here");
    board.service.ready = false;
    await board.draw();
    assert.equal(text(view)?.value, "Still here");
    board.service.ready = true;
    await board.draw();
    assert.equal(text(view)?.value, "Still here");
    await workspace.removeTask(task.id);
    await board.draw();
    assert.equal(text(view)?.value, "Still here");
    assert.match(view.banner.textContent, /Task unavailable\. Your inputs are kept\./);
  });

  it("removes two linked notes in quick succession, and the first does not come back", async () => {
    const { view, stored } = await taskPane({ links: ["Notes/A.md", "Notes/B.md", "Notes/C.md"] });
    const remove = name => board.click(board.button([...pane(view).querySelectorAll(".ob-rel")].find(node => node.textContent.includes(name)), "Remove"));
    const [first, second] = ["A", "B"].map(name => [...pane(view).querySelectorAll(".ob-rel")].find(node => node.textContent === name));
    assert.ok(first && second);
    remove("A");
    remove("B");
    await settle(20);
    assert.deepEqual([...stored().links], ["Notes/C.md"]);
  });

  it("puts a subtask's box back when ticking it is refused", async () => {
    const { view, task, workspace } = await taskPane();
    await workspace.createTask({ title: "Fill the can", parentId: task.id });
    await board.draw();
    workspace.toggleTask = async () => { throw new Error("Task title is required."); };
    const tick = pane(view).querySelector(".ob-rel input");
    tick.checked = true;
    tick.dispatchEvent(board.env.event("change", { bubbles: true }));
    await settle(20);
    assert.equal(pane(view).querySelector(".ob-rel input").checked, false);
  });

  it("shows a renamed checkbox of a note under its new title", async () => {
    const { workspace, openView } = await start({ files: { "Notes/Garden.md": "# Garden\n\n- [ ] Buy soil\n" } }), view = await openView();
    view.openTaskPane(workspace.list()[0].id);
    board.type(title(view), "Buy good soil");
    press(view, "Save");
    await settle(20);
    assert.equal(board.app.files.get("Notes/Garden.md"), "# Garden\n\n- [ ] Buy good soil\n");
    assert.equal(title(view)?.value, "Buy good soil");
  });

  it("says why a task that is a note cannot be deleted, instead of closing as if it were gone", async () => {
    const { workspace, openView, app } = await start(), view = await openView();
    app.metadataCache.getFileCache = file => (file.path === "Notes/Trip.md" ? { frontmatter: { orbit_kind: "document-task" } } : null);
    app.put("Notes/Trip.md", "---\norbit_kind: document-task\n---\nPack\n");
    await workspace.scan();
    view.openTaskPane(workspace.list()[0].id);
    press(view, "Delete");
    await settle(20);
    assert.equal(title(view)?.value, "Trip");
    assert.match(view.banner.textContent, /This task (?:lives in its|is a) note/);
  });

  it("shows field names, not stored keys, in the history", async () => {
    const { view, task, workspace } = await taskPane();
    workspace.history = async () => [{ at: "2026-12-01T00:00:00.000Z", event: "changed", after: { due: "2027-01-01", blockedBy: [] } }];
    view.renderDetail(true);
    const history = pane(view).querySelector("details");
    history.open = true;
    history.dispatchEvent(board.env.event("toggle"));
    await settle(20);
    assert.match(history.textContent, /Due date, Blocked by changed/);
    assert.ok(task.id);
  });
});

describe("Closing Board's detail pane", () => {
  it("offers Undo for unsaved text, and Undo brings the text back", async () => {
    const { view, stored } = await taskPane();
    board.type(text(view), "A long text");
    press(view, "Close");
    assert.equal(view.detail, null);
    assert.equal(board.toasts().length, 1);
    await undo();
    assert.equal(text(view).value, "A long text");
    assert.equal(stored().description, "Twice a week");
    press(view, "Save");
    await settle(20);
    assert.equal(stored().description, "A long text");
  });

  it("offers nothing when nothing was typed", async () => {
    const { view } = await taskPane();
    press(view, "Close");
    assert.equal(board.toasts().length, 0);
  });

  it("offers nothing for texts that an agent stored with other line ends and spaces, or a date and a state the fields cannot show", async () => {
    const { workspace, choices, openView } = await start({ files: { "Notes/Garden.md": "- [-] Buy soil\n" } }), view = await openView();
    const task = await workspace.createTask({ title: "Order seeds", description: "One\r\nTwo", project: " Garden ", due: "2027-02-28" });
    const choice = await choices.create({ title: "Pick a bike", context: "One\r\nTwo", rationale: "Light \n" });
    for (const open of [() => view.openTaskPane(task.id), () => view.openChoicePane(choice.id), () => view.openTaskPane(workspace.list().find(record => record.nativeKind === "todo").id)]) {
      open();
      press(view, "Save");
      await settle(20);
      assert.equal(board.toasts().length, 0);
      press(view, "Close");
      assert.equal(board.toasts().length, 0);
    }
    assert.equal(workspace.get(task.id).values.description, "One\r\nTwo");
    assert.equal(choices.get(choice.id).rationale, "Light \n");
    assert.equal(board.app.files.get("Notes/Garden.md"), "- [-] Buy soil\n");
  });

  it("keeps the text of a new task that is left for another one, with a label that was still being typed", async () => {
    const { view, task } = await taskPane();
    view.openTaskPane(null, { status: "in-progress" });
    board.type(title(view), "Order seeds");
    board.type(board.field(pane(view), "Labels").querySelector("input"), "garden");
    view.openTaskPane(task.id);
    assert.equal(title(view).value, "Water the plants");
    await undo();
    assert.equal(title(view).value, "Order seeds");
    assert.deepEqual(board.field(pane(view), "Labels").value, ["garden"]);
    assert.equal(board.field(pane(view), "Status").value, "in-progress");
  });

  it("opens the same task again without losing its unsaved text", async () => {
    const { view, task } = await taskPane();
    board.type(text(view), "Typed");
    view.openTaskPane(task.id);
    assert.equal(text(view).value, "Typed");
    assert.equal(board.toasts().length, 0);
  });

  it("leaves Escape to an input method that is showing its candidates", async () => {
    const { view } = await taskPane();
    board.type(text(view), "浇水");
    board.env.key(text(view), "Escape", { isComposing: true });
    assert.equal(text(view)?.value, "浇水");
    board.env.key(text(view), "Escape");
    assert.equal(view.detail, null);
    assert.equal(board.toasts().length, 1);
  });

  it("offers the text again when the whole Board tab was closed, and Undo opens Board with it", async () => {
    const { view, task } = await taskPane();
    board.type(text(view), "Typed before the tab closed");
    await board.closeView(view);
    assert.equal(board.toasts().length, 1);
    const again = await board.openView();
    await undo();
    assert.equal(again.detail.id, task.id);
    assert.equal(text(again).value, "Typed before the tab closed");
  });

  it("offers the text again when its save fails after the pane was closed", async () => {
    const { view, workspace } = await taskPane(), gate = deferred();
    workspace.updateTask = async () => { await gate.promise; throw new Error("Task title is required."); };
    board.type(text(view), "Text of a failed save");
    press(view, "Save");
    await settle();
    press(view, "Close");
    assert.equal(board.toasts().length, 0, "the text is being saved");
    gate.resolve();
    await settle(20);
    assert.equal(board.toasts().length, 1);
    await undo();
    assert.equal(text(view).value, "Text of a failed save");
  });

  it("keeps the pane, its text and the search when the language changes", async () => {
    const { view } = await taskPane();
    view.setSearch("plants");
    board.type(text(view), "Typed before the switch");
    await view.relabel();
    assert.equal(text(view)?.value, "Typed before the switch");
    assert.equal(view.search.value, "plants");
    assert.equal(board.toasts().length, 0);
  });
});

describe("A new task in Board's detail pane", () => {
  it("is created once however often the button is pressed, and text typed meanwhile stays", async () => {
    const { workspace, openView } = await start(), view = await openView(), gate = deferred();
    const create = workspace.createTask.bind(workspace);
    workspace.createTask = async (...args) => { await gate.promise; return create(...args); };
    view.openTaskPane(null);
    board.type(title(view), "Order seeds");
    press(view, "Create task");
    press(view, "Create task");
    await settle();
    board.type(text(view), "Tomatoes and basil");
    gate.resolve();
    await settle(20);
    assert.deepEqual(workspace.list().map(task => task.values.title), ["Order seeds"]);
    assert.equal(view.detail.id, workspace.list()[0].id);
    assert.equal(text(view).value, "Tomatoes and basil");
  });

  it("can be written as soon as tasks can be saved again", async () => {
    const { openView, plugin } = await start(), view = await openView(), { errors } = board.api;
    board.api.errors = () => [{ message: "The store is moving." }];
    plugin.changed("service");
    view.openTaskPane(null);
    assert.equal(title(view).disabled, true);
    board.api.errors = errors;
    plugin.changed("service");
    await board.draw();
    assert.equal(title(view).disabled, false);
  });

  it("does not take the place of the task that the person opened meanwhile", async () => {
    const { view, task, workspace } = await taskPane(), gate = deferred(), create = workspace.createTask.bind(workspace);
    workspace.createTask = async (...args) => { await gate.promise; return create(...args); };
    view.openTaskPane(null);
    board.type(title(view), "Order seeds");
    press(view, "Create task");
    await settle();
    view.openTaskPane(task.id);
    gate.resolve();
    await settle(20);
    assert.equal(workspace.list().length, 2);
    assert.equal(view.detail.id, task.id);
    assert.equal(board.toasts().length, 0);
  });
});

describe("A choice in Board's detail pane", () => {
  it("keeps what is being typed when the choice changes elsewhere, and saves only that", async () => {
    const { view, choice, choices, stored } = await choicePane();
    board.type(text(view), "My reasons");
    await choices.update(choice.id, { priority: "high" });
    await board.draw();
    assert.equal(text(view).value, "My reasons");
    assert.equal(board.field(pane(view), "Priority").value, "high");
    press(view, "Save");
    await settle(20);
    assert.equal(stored().context, "My reasons");
    assert.equal(stored().priority, "high");
  });

  it("saves an option that was typed without pressing Add option", async () => {
    const { view, stored } = await choicePane();
    const [label, pros] = pane(view).querySelectorAll(".ob-opt-add input");
    board.type(label, "Gamma");
    board.type(pros, "Fast");
    press(view, "Save");
    await settle(20);
    assert.deepEqual(stored().options.map(option => [option.label, option.pros]), [["Alpha", ""], ["Beta", ""], ["Gamma", "Fast"]]);
  });

  it("asks before it replaces a context that another device saved meanwhile", async () => {
    const { view, choice, choices, stored } = await choicePane();
    board.type(text(view), "My context");
    const file = choices.pathOf(choice.id), other = { ...JSON.parse(board.app.files.get(file)), context: "Context from the laptop", updatedAt: "2099-01-01T00:00:00.000Z", rev: 2 };
    board.app.files.set(file, JSON.stringify(other));
    press(view, "Save");
    await settle(20);
    assert.equal(JSON.parse(board.app.files.get(file)).context, "Context from the laptop");
    assert.match(pane(view).textContent, /Context from the laptop/);
    assert.equal(text(view).value, "My context");
    press(view, "Save");
    await settle(20);
    assert.equal(stored().context, "My context");
  });

  it("keeps unsaved text when an option is picked while another is typed, and offers Undo when it closes", async () => {
    const { view, stored } = await choicePane();
    press(view, "Pick option");
    await settle(20);
    assert.equal(stored().chosenId, "a");
    board.type(text(view), "Because it is small");
    press(view, "Close");
    await undo();
    assert.equal(text(view).value, "Because it is small");
    assert.equal(stored().chosenId, "a");
  });

  it("names what happened in the timeline in words", async () => {
    const { view, choice, choices } = await choicePane();
    await choices.conclude(choice.id, "b", "Better keys");
    await choices.update(choice.id, { context: "More", priority: "low" });
    await choices.renameNote("Notes/A.md", "Notes/B.md");
    await board.draw();
    const timeline = [...pane(view).querySelectorAll("details")].at(-1);
    timeline.open = true;
    timeline.dispatchEvent(board.env.event("toggle"));
    await settle(20);
    assert.match(timeline.textContent, /Picked “Beta”/);
    assert.match(timeline.textContent, /Context, Priority changed/);
    assert.doesNotMatch(timeline.textContent, /settled:|context, priority/);
  });
});

describe("The Choices tab", () => {
  it("keeps the title being typed in the quick field while the list changes", async () => {
    const { choices, openView, type } = await start(), view = await openView();
    view.selectTab("choices");
    const input = view.board.querySelector(".ob-quick input");
    input.focus();
    type(input, "Which bike");
    await choices.create({ title: "Pick an editor" });
    await board.draw();
    const now = view.board.querySelector(".ob-quick input");
    assert.equal(now.value, "Which bike");
    assert.ok(board.env.doc.activeElement === now, "the field keeps the focus");
    assert.match(view.board.textContent, /Pick an editor/);
  });

  it("adds a quick choice once however often it is submitted", async () => {
    const { choices, openView, type, env } = await start(), view = await openView();
    view.selectTab("choices");
    const form = view.board.querySelector(".ob-quick");
    type(form.querySelector("input"), "Which bike");
    form.dispatchEvent(env.event("submit", { bubbles: true }));
    form.dispatchEvent(env.event("submit", { bubbles: true }));
    await settle(20);
    assert.deepEqual(choices.list().map(choice => choice.title), ["Which bike"]);
    assert.ok(change);
  });
});
