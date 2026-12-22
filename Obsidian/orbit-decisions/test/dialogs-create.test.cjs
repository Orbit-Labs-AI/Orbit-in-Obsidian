"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost } = require("./helpers/dialogs-host.cjs");

function liveEditorStub(counts) {
  return {
    createLiveEditor(_app, parent, options = {}) {
      counts.editors += 1;
      const el = parent.ownerDocument.createElement("div");
      parent.appendChild(el);
      let value = String(options.value || "");
      return { el, options, disabled: false, getValue: () => value, setValue: next => { value = String(next); }, focus() {}, destroy: () => el.remove() };
    },
  };
}

async function createDialog(defaults = {}) {
  const host = await dialogHost({ overrides: { "orbit-core/ui/live-editor.js": liveEditorStub } });
  const { CreateDecisionModal } = host.load("orbit-decisions/src/modals.js");
  const opened = [];
  host.plugin.saveReference = async () => "Collaboration/decisions/x.md";
  host.plugin.openDecision = id => { opened.push(id); return true; };
  const modal = new CreateDecisionModal(host.plugin, null, "alice", defaults);
  modal.open();
  return { host, modal, opened };
}

async function proposal() {
  const host = await dialogHost();
  const id = "33333333-3333-4333-8333-333333333333";
  await host.device.journal.mutate("task", id, {
    title: "Linked task", description: "", status: "todo", assignee: "alice", priority: "none",
    labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1000, archived: false,
  });
  host.plugin.saveReference = async () => "Notes/Ref.md";
  host.plugin.openDecision = () => {};
  const result = host.plugin.proposeFromTask(id);
  await host.settle();
  const [modal] = host.plugin.modals;
  assert.ok(modal);
  return { host, id, modal, result };
}

describe("new decision", () => {
  for (const entry of ["agent", "quick", "form"]) it(`a page protected while the ${entry} vote waits for the journal gets neither a vote nor a block`, async () => {
    const { createEditor } = require("./helpers/mock-env.cjs");
    const host = await dialogHost(), { app, api, plugin, obsidian } = host;
    const file = Object.assign(new obsidian.TFile(), { path: "Notes/Plan.md", extension: "md" });
    const editor = createEditor("Title"), view = { editor, file };
    app.workspace.getLeavesOfType = () => [{ view }];
    app.vault.getAbstractFileByPath = () => file;
    app.vault.read = async () => editor.getValue();
    app.vault.process = async (_, change) => editor.replaceRange(change(editor.getValue()), { line: 0, ch: 0 }, { line: 0, ch: 5 });
    plugin.offerStartUndo = () => {};
    let locked = false;
    api.access = { can: () => locked ? { ok: false, reason: "protected", enforced: true } : { ok: true } };
    const source = host.load("orbit-decisions/src/blocks.js").commandSource(app, editor, view);
    const gate = host.device.holdNextWrite();
    let write, modal;
    if (entry === "agent") write = plugin.request({ operation: "decision.create", values: { title: "Pick", options: ["First", "Second"] }, insert: { path: file.path } });
    else if (entry === "quick") write = plugin.createInPlace(source, "alice", { title: "Pick", labels: ["First", "Second"] });
    else {
      const { CreateDecisionModal } = host.load("orbit-decisions/src/modals.js");
      modal = new CreateDecisionModal(plugin, source, "alice", { title: "Pick" });
      modal.open();
      write = modal.create();
    }
    await host.settle();
    assert.equal(host.device.counts.mutate, 1);
    locked = true;
    gate.resolve();
    await assert.rejects(write, error => (error.detail || error.code) === "access");
    assert.equal(api.list("decision").length, 0);
    assert.equal(editor.getValue(), "Title");
    modal?.close();
  });

  it("protection applied after the journal write leaves the page untouched and saves the agent's reference", async () => {
    const host = await dialogHost(), { app, api, plugin, obsidian } = host;
    const file = Object.assign(new obsidian.TFile(), { path: "Notes/Plan.md", extension: "md" });
    let text = "Plan", saved = "", locked = false;
    app.workspace.getLeavesOfType = () => [];
    app.vault.getAbstractFileByPath = () => file;
    app.vault.read = async () => text;
    app.vault.process = async (_, change) => { locked = true; text = change(text); };
    api.access = { can: () => locked ? { ok: false, reason: "protected", enforced: true } : { ok: true } };
    plugin.saveReference = async id => { saved = id; return "Notes/Ref.md"; };
    await assert.rejects(plugin.request({
      operation: "decision.create", values: { title: "Pick", options: ["First", "Second"] }, insert: { path: file.path },
    }), error => error.detail === "insert-failed" && error.values.reference === "Notes/Ref.md");
    assert.equal(text, "Plan");
    assert.deepEqual(api.list("decision").map(d => d.id), [saved]);
  });

  async function openNote() {
    const { createEditor } = require("./helpers/mock-env.cjs");
    const host = await dialogHost(), { app, obsidian } = host, editor = createEditor("Intro\nEnd\n"), disk = { text: editor.getValue() };
    const file = Object.assign(new obsidian.TFile(), { path: "Notes/Plan.md", extension: "md" });
    const saved = () => { view.lastSavedData = disk.text; view.dirty = false; };
    const view = { file, editor, getViewData: () => editor.getValue(), save: async () => { disk.text = editor.getValue(); saved(); } };
    const type = text => { editor.replaceRange(text, { line: 1, ch: 0 }); view.dirty = true; };
    saved();
    app.workspace.getLeavesOfType = () => [{ view }];
    app.vault.getAbstractFileByPath = () => file;
    app.vault.adapter = { read: async () => disk.text };
    app.vault.read = async () => disk.text;
    app.vault.process = async (_, change) => {
      disk.text = change(disk.text);
      editor.replaceRange(disk.text, { line: 0, ch: 0 }, { line: editor.lineCount(), ch: 0 });
      saved();
    };
    const create = () => host.plugin.request({ operation: "decision.create", values: { title: "Pick", options: ["First", "Second"] }, insert: { path: file.path } });
    return { host, disk, editor, type, create };
  }

  it("an agent's vote goes into an open note without losing what the member types before and while it is written", async () => {
    const { host, disk, editor, type, create } = await openNote(), gate = host.device.holdNextWrite();
    type("Typed before\n");
    const created = create();
    await host.settle();
    type("Typed meanwhile\n");
    gate.resolve();
    const { decision } = await created;
    assert.equal(disk.text, `Intro\nTyped meanwhile\nTyped before\nEnd\n\n\`\`\`orbit-decision\n{"id":"${decision.id}"}\n\`\`\`\n`);
    assert.equal(editor.getValue(), disk.text);
  });

  it("an agent's vote is refused before it is published while the open note and its file both hold new text", async () => {
    const { host, disk, editor, type, create } = await openNote();
    type("Typed\n");
    disk.text = "Pulled\nIntro\nEnd\n";
    await assert.rejects(create(), error => error.detail === "stale");
    assert.equal(host.api.list("decision").length, 0);
    assert.deepEqual([disk.text, editor.getValue()], ["Pulled\nIntro\nEnd\n", "Intro\nTyped\nEnd\n"]);
  });

  it("a cancelled task proposal resolves without creating a decision", async () => {
    const { host, modal, result } = await proposal();
    modal.close();
    assert.equal(await result, null);
    assert.equal(host.api.list("decision").length, 0);
  });

  it("closing a task proposal during its write waits for the created decision", async () => {
    const { host, id, modal, result } = await proposal();
    const gate = host.device.holdNextWrite();
    let finished = false;
    void result.then(() => { finished = true; });
    const write = modal.create();
    await host.settle();
    modal.close();
    await host.settle();
    const answeredEarly = finished;
    gate.resolve();
    await write;
    assert.equal(answeredEarly, false);
    const record = await result;
    assert.equal(record?.values.taskId, id);
    assert.equal(host.api.get("decision", record.id).values.taskId, id);
  });

  it("closing a task proposal during a failed write reports no creation", async () => {
    const { host, modal, result } = await proposal();
    const gate = host.device.holdNextWrite(), write = modal.create();
    await host.settle();
    modal.close();
    gate.reject(new Error("Write refused"));
    await assert.rejects(write, /Write refused/);
    assert.equal(await result, null);
    assert.equal(host.api.list("decision").length, 0);
  });
  it("builds a decision's definition from the form's values alone", async () => {
    const host = await dialogHost();
    const { decisionDefinition } = host.load("orbit-decisions/src/modals.js");
    const now = Date.parse("2026-11-22T00:00:00.000Z");
    const base = { title: "  Ready? ", labels: ["Yes", "No"], preset: "yesno", eligible: ["alice", "bob", "alice"], quorum: "2" };
    const draft = decisionDefinition(base, { now });
    assert.deepEqual(draft.options, [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }]);
    assert.deepEqual(draft.eligible, ["alice", "bob"]);
    assert.equal(draft.title, "Ready?");
    assert.equal(draft.status, "draft");
    assert.equal(draft.quorum, 2);
    assert.deepEqual(decisionDefinition({ ...base, labels: ["Ship now", "Hold"], preset: "yesno" }, { now }).options.map(option => option.id), ["option-1", "option-2"]);
    assert.equal(decisionDefinition({ ...base, open: true }, { now }).status, "open");
    assert.throws(() => decisionDefinition({ ...base, labels: ["Yes"] }, { now }), /2–20/);
    assert.throws(() => decisionDefinition({ ...base, labels: ["Yes", "yes"] }, { now }), /own wording/);
    assert.throws(() => decisionDefinition({ ...base, quorum: "-1" }, { now }), /nonnegative/);
    assert.throws(() => decisionDefinition({ ...base, title: " " }, { now }), /title/);
    assert.throws(() => decisionDefinition({ ...base, eligible: ["Alice Smith"] }, { now }), /GitHub logins/);
    assert.throws(() => decisionDefinition({ ...base, open: true, deadline: "2026-11-01", time: "10:00" }, { now }), /future/);
  });

  it("preset IDs apply only while the preset's option labels remain unchanged; custom wordings get numbered option IDs", async () => {
    const host = await dialogHost();
    const { decisionDefinition } = host.load("orbit-decisions/src/modals.js");
    const ids = (preset, labels) => decisionDefinition({ title: "Q?", labels, preset }).options.map(option => option.id);
    assert.deepEqual(ids("yesno", ["Yes", "No"]), ["yes", "no"]);
    assert.deepEqual(ids("abcd", ["A", "B", "C", "D"]), ["a", "b", "c", "d"]);
    assert.deepEqual(ids("yesno", ["Yes", "Not now"]), ["option-1", "option-2"]);
    assert.deepEqual(ids("abcd", ["A", "B", "C"]), ["option-1", "option-2", "option-3"]);
    assert.deepEqual(ids("custom", ["Yes", "No"]), ["option-1", "option-2"]);
  });

  it("the context of a new decision starts voting on Mod+Enter like the rest of the dialog", async () => {
    const { host, modal, opened } = await createDialog({ title: "Lunch?", expand: true });
    modal.rationaleInput.editor.options.onSubmit();
    await host.settle();
    assert.equal(opened.length, 1);
    assert.equal(host.api.get("decision", opened[0]).values.status, "open");
  });

  it("builds its context editor only when More settings opens", async () => {
    const { host, modal } = await createDialog();
    assert.equal(host.counts.editors, 0);
    modal.advanced.open = true;
    modal.advanced.dispatchEvent(new host.FakeEvent("toggle"));
    assert.equal(host.counts.editors, 1);
    assert.equal(modal.advanced.contains(modal.rationaleInput.el), true);
    modal.close();
    const expanded = await createDialog({ expand: true, context: "Kept from the quick vote" });
    assert.equal(expanded.host.counts.editors, 1);
    assert.equal(expanded.modal.rationaleInput.value, "Kept from the quick vote");
    expanded.modal.close();
  });

  it("Start voting marks only its own button busy, keeps the form enabled and writes once however often it is pressed", async () => {
    const { host, modal, opened } = await createDialog({ title: "Lunch?" });
    const gate = host.device.holdNextWrite();
    const submit = () => modal.form.dispatchEvent(new host.FakeEvent("submit"));
    submit();
    submit();
    await host.settle();
    assert.equal(modal.openButton.classList.contains("is-pressed"), true);
    assert.equal(modal.openButton.disabled, false);
    assert.equal(modal.titleInput.disabled, false);
    assert.equal(modal.createButton.disabled, false);
    gate.resolve();
    await host.settle();
    assert.equal(host.device.counts.mutate, 1);
    assert.equal(host.device.counts.refresh, 0);
    assert.equal(opened.length, 1);
    assert.equal(host.api.get("decision", opened[0]).values.status, "open");
  });

  it("a decision saved after its dialog closed says so in a toast, and no second decision can follow", async () => {
    const { host, modal, opened } = await createDialog({ title: "Lunch?" });
    const gate = host.device.holdNextWrite();
    modal.form.dispatchEvent(new host.FakeEvent("submit"));
    await host.settle();
    modal.close();
    gate.resolve();
    await host.settle();
    host.env.flushFrames();
    const toast = host.doc.querySelector(".orbit-ui-toast");
    assert.ok(toast);
    assert.equal(toast.getAttribute("data-tone"), "warning");
    assert.match(toast.textContent, /do not create a duplicate/);
    assert.equal(opened.length, 0);
    assert.equal(host.api.list("decision").length, 1);
    modal.submit(true);
    await host.settle();
    assert.equal(host.device.counts.mutate, 1);
  });
});
