"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, blockOf } = require("./helpers/decision-host.cjs");

const PAGE = "Notes/Plan.md", TASK_ID = "33333333-3333-4333-8333-333333333333";
const VOTE = { title: "Pick", options: ["First", "Second"] };
const PROTECTED = { ok: false, reason: "protected", enforced: true };
const TASK = {
  title: "Linked task", description: "", status: "todo", assignee: "alice", priority: "none",
  labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1000, archived: false,
};
const createIn = (host, insert = {}) => host.request({ operation: "decision.create", values: VOTE, insert: { path: PAGE, ...insert } });
const idsOf = host => host.api.list("decision").map(({ id }) => id);
const referenceOf = id => `Agent/collaboration/decisions/${id}.md`;

async function pageHost(t, text) {
  const host = await decisionHost(t, { files: { [PAGE]: text } }), access = { ok: true };
  host.api.access = { can: () => ({ ...access }) };
  return { host, protect: () => Object.assign(access, PROTECTED) };
}

async function createDialog(t, defaults = {}) {
  const host = await decisionHost(t), { CreateDecisionModal } = host.source("orbit-decisions/src/modals.js");
  const modal = new CreateDecisionModal(host.plugin, null, "alice", defaults);
  modal.open();
  return { host, modal };
}

async function proposal(t) {
  const host = await decisionHost(t);
  await host.device.journal.mutate("task", TASK_ID, TASK);
  const result = host.plugin.proposeFromTask(TASK_ID);
  await host.settle();
  return { host, modal: host.onlyModal(), result };
}

describe("new decision", () => {
  for (const entry of ["agent", "quick", "form"]) it(`a page protected while the ${entry} vote waits for the journal gets neither a vote nor a block`, async t => {
    const { host, protect } = await pageHost(t, "Title"), { plugin } = host, view = await host.openNote(PAGE);
    const source = host.source("orbit-decisions/src/blocks.js").commandSource(host.app, view.editor, view), gate = host.device.holdNextWrite();
    let write;
    if (entry === "agent") write = createIn(host);
    else if (entry === "quick") write = plugin.createInPlace(source, "alice", { title: VOTE.title, labels: VOTE.options });
    else {
      const { CreateDecisionModal } = host.source("orbit-decisions/src/modals.js"), modal = new CreateDecisionModal(plugin, source, "alice", { title: VOTE.title });
      modal.open();
      write = modal.create();
    }
    await host.settle();
    assert.equal(host.counts.mutate, 1);
    protect();
    gate.resolve();
    await assert.rejects(write, error => (error.detail || error.code) === "access");
    assert.deepEqual([idsOf(host), view.editor.getValue(), host.disk.text(PAGE)], [[], "Title", "Title"]);
  });

  it("a vote after a closed example sees the same first line at read and write even when the file has a byte order mark", async t => {
    const raw = "\uFEFF```js\r\nexample\r\n```\r\n", { host } = await pageHost(t, raw);
    const { decision, line } = await createIn(host);
    assert.equal(line, 5);
    assert.deepEqual(idsOf(host), [decision.id]);
    assert.equal(host.disk.text(PAGE), raw + "\r\n" + blockOf(decision.id).replaceAll("\n", "\r\n"));
  });

  it("a blocked section refuses the vote before creation and keeps a reference if the fence appears later", async t => {
    const blocked = "# Sprint\n\n```sh\nrun\n", { host } = await pageHost(t, blocked);
    for (const insert of [{}, { heading: "Sprint" }]) {
      await assert.rejects(createIn(host, insert), error => error.detail === "invalid" && error.message.includes("line 3"));
      assert.deepEqual(idsOf(host), []);
    }
    await host.vault.modify(host.vault.getFileByPath(PAGE), "# Sprint\n");
    const gate = host.device.holdNextWrite(), created = createIn(host, { heading: "Sprint" });
    await host.settle();
    host.disk.outside.write(PAGE, blocked);
    gate.resolve();
    await assert.rejects(created, error => error.detail === "insert-failed" && error.message.includes("line 3"));
    assert.equal(host.disk.text(PAGE), blocked);
    const [id] = idsOf(host);
    assert.ok(host.disk.text(referenceOf(id)).includes(blockOf(id)));
  });

  it("protection applied after the journal write leaves the page untouched and saves the agent's reference", async t => {
    const { host, protect } = await pageHost(t, "Plan"), { api } = host, { mutate } = api;
    api.mutate = async (...args) => { const saved = await mutate(...args); protect(); return saved; };
    let reference;
    await assert.rejects(createIn(host), error => { reference = error.values.reference; return error.detail === "insert-failed"; });
    assert.equal(host.disk.text(PAGE), "Plan");
    const [id] = idsOf(host);
    assert.deepEqual([reference, host.disk.text(reference).includes(blockOf(id))], [referenceOf(id), true]);
  });

  it("an agent's vote goes into an open note without losing what the member types before and while it is written", async t => {
    const { host } = await pageHost(t, "Intro\nEnd\n"), { editor } = await host.openNote(PAGE), gate = host.device.holdNextWrite();
    const type = text => editor.replaceRange(text, { line: 1, ch: 0 });
    type("Typed before\n");
    const created = createIn(host);
    await host.settle();
    assert.equal(host.counts.mutate, 1);
    assert.equal(host.disk.text(PAGE), "Intro\nTyped before\nEnd\n");
    type("Typed meanwhile\n");
    gate.resolve();
    const { decision } = await created;
    await host.settle();
    assert.equal(host.disk.text(PAGE), "Intro\nTyped meanwhile\nTyped before\nEnd\n\n" + blockOf(decision.id));
    assert.equal(editor.getValue(), host.disk.text(PAGE));
  });

  it("an agent's vote is refused before it is published while the open note and its file both hold new text", async t => {
    const { host } = await pageHost(t, "Intro\nEnd\n"), view = await host.openNote(PAGE);
    view.editor.replaceRange("Typed\n", { line: 1, ch: 0 });
    host.disk.outside.write(PAGE, "Pulled\nIntro\nEnd\n");
    await assert.rejects(createIn(host), error => error.detail === "stale");
    assert.deepEqual([host.counts.mutate, idsOf(host)], [0, []]);
    assert.deepEqual([host.disk.text(PAGE), view.editor.getValue()], ["Pulled\nIntro\nEnd\n", "Intro\nTyped\nEnd\n"]);
    assert.deepEqual([view.lastSavedData, view.dirty], ["Intro\nEnd\n", true]);
  });

  it("a cancelled task proposal resolves without creating a decision", async t => {
    const { host, modal, result } = await proposal(t);
    modal.close();
    assert.equal(await result, null);
    assert.deepEqual(idsOf(host), []);
  });

  it("closing a task proposal during its write waits for the created decision", async t => {
    const { host, modal, result } = await proposal(t), gate = host.device.holdNextWrite();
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
    assert.equal(record?.values.taskId, TASK_ID);
    assert.equal(host.api.get("decision", record.id).values.taskId, TASK_ID);
  });

  it("closing a task proposal during a failed write reports no creation", async t => {
    const { host, modal, result } = await proposal(t), gate = host.device.holdNextWrite(), write = modal.create();
    await host.settle();
    modal.close();
    gate.reject(new Error("Write refused"));
    await assert.rejects(write, /Write refused/);
    assert.equal(await result, null);
    assert.deepEqual(idsOf(host), []);
  });

  it("builds a decision's definition from the form's values alone", async t => {
    const host = await decisionHost(t);
    const { decisionDefinition } = host.source("orbit-decisions/src/modals.js");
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

  it("preset IDs apply only while the preset's option labels remain unchanged; custom wordings get numbered option IDs", async t => {
    const host = await decisionHost(t);
    const { decisionDefinition } = host.source("orbit-decisions/src/modals.js");
    const ids = (preset, labels) => decisionDefinition({ title: "Q?", labels, preset }).options.map(option => option.id);
    assert.deepEqual(ids("yesno", ["Yes", "No"]), ["yes", "no"]);
    assert.deepEqual(ids("abcd", ["A", "B", "C", "D"]), ["a", "b", "c", "d"]);
    assert.deepEqual(ids("yesno", ["Yes", "Not now"]), ["option-1", "option-2"]);
    assert.deepEqual(ids("abcd", ["A", "B", "C"]), ["option-1", "option-2", "option-3"]);
    assert.deepEqual(ids("custom", ["Yes", "No"]), ["option-1", "option-2"]);
  });

  it("the context of a new decision starts voting on Mod+Enter like the rest of the dialog", async t => {
    const { host, modal } = await createDialog(t, { title: "Lunch?", expand: true });
    host.click(modal.rationaleInput.editor.input);
    host.press("Enter", { mod: true });
    await host.settle();
    const [id] = idsOf(host);
    assert.equal(host.api.get("decision", id).values.status, "open");
    assert.equal(host.onlyModal().id, id, "the new vote is shown");
  });

  it("builds its context editor only when More settings opens", async t => {
    const editorsIn = modal => host.all(modal.contentEl, ".orbit-live-editor").length, { host, modal } = await createDialog(t);
    assert.equal(editorsIn(modal), 0);
    await host.unfold(modal.advanced);
    assert.equal(editorsIn(modal), 1);
    assert.equal(modal.advanced.contains(modal.rationaleInput.el), true);
    const expanded = (await createDialog(t, { expand: true, context: "Kept from the quick vote" })).modal;
    assert.equal(editorsIn(expanded), 1);
    assert.equal(expanded.rationaleInput.value, "Kept from the quick vote");
  });

  it("Start voting marks only its own button busy, takes no more typing while it saves and writes once however often it is pressed", async t => {
    const { host, modal } = await createDialog(t, { title: "Lunch?" }), gate = host.device.holdNextWrite();
    host.click(modal.openButton, { count: 2 });
    await host.settle();
    assert.equal(modal.openButton.classList.contains("is-pressed"), true);
    assert.equal(modal.openButton.disabled, false);
    for (const field of [modal.titleInput, modal.rows[0], modal.advanced]) assert.ok(field.closest("[inert]"), "what is typed now could not be saved any more");
    assert.ok(!modal.openButton.closest("[inert]"));
    assert.equal(modal.createButton.disabled, false);
    gate.resolve();
    await host.settle();
    assert.deepEqual([host.counts.mutate, host.counts.refresh], [1, 0]);
    const [id] = idsOf(host);
    assert.equal(host.onlyModal().id, id);
    assert.equal(host.api.get("decision", id).values.status, "open");
  });

  it("a decision saved after its dialog closed says so in a toast, and no second decision can follow", async t => {
    const { host, modal } = await createDialog(t, { title: "Lunch?" }), gate = host.device.holdNextWrite();
    host.click(modal.openButton);
    await host.settle();
    modal.close();
    gate.resolve();
    await host.settle();
    await host.frame();
    assert.equal(host.toast().getAttribute("data-tone"), "warning");
    assert.match(host.toast().textContent, /do not create a duplicate/);
    assert.equal(host.modals().length, 0);
    assert.equal(idsOf(host).length, 1);
    modal.submit(true);
    await host.settle();
    assert.equal(host.counts.mutate, 1);
  });
});
