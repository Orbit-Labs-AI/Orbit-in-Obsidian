import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const SERVICE = "orbit-personal/plugins/orbit-personal", BOARD = "orbit-personal/plugins/orbit-board", SETTINGS = ".obsidian/plugins/orbit-personal/data.json";
const button = (root, label) => [...root.querySelectorAll("button")].find(node => node.textContent === label);

async function vault(t, { files = {}, order = [SERVICE, BOARD] } = {}) {
  const host = createObsidian({ files: { [SETTINGS]: "{\"language\":\"en\",\"guide\":\"dismissed\"}", ...files } }), { app, clock, dom } = host, wait = promise => clock.until(promise);
  t.after(() => wait(host.dispose()));
  await wait(host.start(order));
  await clock.advance(5000);
  const plugin = id => app.plugins.plugins[id];
  const openBoard = async () => {
    await wait(plugin("orbit-board").api.openBoard());
    await clock.advance(300);
    return app.workspace.getLeavesOfType("orbit-board")[0].view;
  };
  const events = [], trigger = app.workspace.trigger.bind(app.workspace);
  app.workspace.trigger = (name, ...given) => { events.push(name); return trigger(name, ...given); };
  return { host, app, clock, dom, wait, plugin, openBoard, events, service: () => plugin("orbit-personal").api, text: path => host.disk.text(path) };
}
const redraws = events => events.filter(name => name === "orbit-workspace:changed").length;

describe("Obsidian quits right after Save was pressed in Board", () => {
  it("and waits for the task, also while a note is still being read before", async t => {
    const { host, app, clock, dom, wait, openBoard, service } = await vault(t), task = await wait(service().workspace.createTask({ title: "Trip" })), view = await openBoard();
    view.openTaskPane(task.id);
    dom.type(" to Rome", view.detailEl.querySelector(".ob-t-in"));
    await wait(host.vault.create("New.md", "- [ ] One\n"));
    const { cachedRead } = host.vault;
    host.vault.cachedRead = async file => { await new Promise(resolve => clock.globals().setTimeout(resolve, 700)); return cachedRead.call(host.vault, file); };
    dom.click(button(view.detailEl, "Save"));
    const waits = [];
    app.workspace.trigger("quit", { addPromise: promise => waits.push(promise) });
    let atEnd = "";
    void Promise.all(waits).then(() => { atEnd = service().workspace.get(task.id).values.title; });
    await clock.advance(2500);
    assert.equal(atEnd, "Trip to Rome");
  });
});

describe("The field that is being typed in", () => {
  it("keeps the focus and the cursor when the task is archived elsewhere, and when a new task becomes a stored one", async t => {
    const { clock, dom, wait, openBoard, service } = await vault(t), task = await wait(service().workspace.createTask({ title: "Trip", description: "By train" })), view = await openBoard();
    const note = () => view.detailEl.querySelector("textarea"), typing = () => dom.document.activeElement === note();
    view.openTaskPane(task.id);
    dom.click(note());
    note().setSelectionRange(3, 3);
    dom.press("n");
    await wait(service().workspace.updateTask(task.id, { archived: true }));
    await clock.advance(500);
    assert.ok(typing());
    dom.press("t");
    assert.equal(note().value, "By nttrain");
    view.dropDetail();
    view.openTaskPane(null);
    dom.type("Pack", view.detailEl.querySelector(".ob-t-in"));
    const saving = view.savePane;
    view.savePane = function (...given) { dom.type("Socks", note()); return saving.apply(this, given); };
    dom.click(button(view.detailEl, "Create task"));
    dom.type(" and", note());
    await clock.advance(500);
    assert.ok(view.detail.id && typing());
    dom.press("!");
    assert.equal(note().value, "Socks and!");
  });

  it("does not take the letters over into another task that opens", async t => {
    const { clock, dom, wait, openBoard, service } = await vault(t), first = await wait(service().workspace.createTask({ title: "First" })), second = await wait(service().workspace.createTask({ title: "Second" })), view = await openBoard();
    view.openTaskPane(first.id);
    dom.click(view.detailEl.querySelector(".ob-t-in"));
    view.openTaskPane(second.id);
    await clock.advance(100);
    assert.notEqual(dom.document.activeElement.className, "ob-t-in");
  });
});

describe("Board that is turned on before Orbit in Obsidian Personal", () => {
  it("speaks the chosen language as soon as it is known, in its commands and its tab, and keeps it when the other is turned off", async t => {
    const { app, clock, wait, host, openBoard } = await vault(t, { order: [BOARD] }), view = await openBoard();
    const command = () => app.commands.commands["orbit-board:open-board"].name, shown = () => view.contentEl.textContent;
    await wait(host.load(SERVICE));
    await clock.advance(5000);
    assert.match(command(), /Open board/);
    assert.match(shown(), /Tasks.*Choices/);
    assert.doesNotMatch(shown(), /[\u4e00-\u9fff]/);
    await wait(host.unload("orbit-personal"));
    await clock.advance(500);
    assert.match(shown(), /Enable Orbit in Obsidian Personal first/);
  });
});

describe("Typing in a note", () => {
  it("that holds no checkbox draws nothing again, while a checkbox is still followed", async t => {
    const { host, clock, wait, openBoard, service, events } = await vault(t, { files: { "Plain.md": "One\n", "List.md": "- [ ] Call\n" } });
    await wait(service().workspace.createTask({ title: "Trip" }));
    const view = await openBoard(), { renderHeader } = view;
    let drawn = 0;
    view.renderHeader = function (...given) { drawn++; return renderHeader.apply(this, given); };
    const edit = async (path, text) => {
      const leaf = host.workspace.getLeaf("tab");
      await wait(leaf.openFile(host.vault.getFileByPath(path)));
      await clock.advance(1000);
      events.length = drawn = 0;
      leaf.view.editor.setValue(text);
      await clock.advance(5000);
      assert.equal(host.disk.text(path), text);
      return redraws(events);
    };
    assert.equal(await edit("Plain.md", "One two\n"), 0);
    assert.equal(drawn, 0);
    assert.equal(await edit("List.md", "- [ ] Call Ann\n"), 1);
    assert.equal(await edit("Plain.md", "- [ ] New\n"), 1);
    assert.equal(await edit("Plain.md", "Nothing left\n"), 1);
    assert.deepEqual(service().list("task").map(({ values }) => values.title).sort(), ["Call Ann", "Trip"]);
    events.length = 0;
    host.disk.outside.remove("List.md");
    await clock.advance(5000);
    assert.equal(redraws(events), 1);
    assert.deepEqual(service().list("task").map(({ values }) => values.title), ["Trip"]);
  });
});

describe("A task that is a note", () => {
  it("stays one task when its note is renamed after it was changed in Board", async t => {
    const { host, clock, wait, service, text } = await vault(t, { files: { "Trip.md": "---\norbit_kind: document-task\norbit_status: todo\n---\nPack\n" } });
    const shown = () => service().list("task").map(({ id, values }) => [id, values.status, values.note]), [[id]] = shown();
    await wait(service().workspace.updateTask(id, { status: "in-progress" }));
    await wait(host.fileManager.renameFile(host.vault.getFileByPath("Trip.md"), "Tour.md"));
    await clock.advance(3000);
    assert.deepEqual(shown(), [[id, "in-progress", "Tour.md"]]);
    assert.match(text("Tour.md"), new RegExp(`^---\\norbit_kind: document-task\\norbit_status: todo\\norbit_id: ${id}\\n---\\nPack\\n$`));
  });
});
