"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, DECISION_ID } = require("./helpers/dialogs-host.cjs");

const KEY = `${DECISION_ID}--alice`;
const undoOf = host => { host.env.flushFrames(); return host.doc.body.querySelector("[data-action=\"toast-action\"]"); };
const LOCKED = () => new Error("EBUSY: resource busy or locked, rename");
const onlyModal = host => { const all = [...host.plugin.modals]; assert.equal(all.length, 1); return all[0]; };

const FIELDS = {
  context: { write(host, child, text) { host.click(child.contextButton); host.type(child.rationaleInput.editor.input, text); }, read: child => (child.contextEditor.hidden ? null : child.rationaleInput.value) },
  question: { write(host, child, text) { host.click(child.editButton); host.type(child.titleInput, text); }, read: child => (child.titleInput.hidden ? null : child.titleInput.value) },
  answer: { write(host, child, text) { host.click(child.optionElements.get("other").control); host.type(child.otherInput.editor.input, text); }, read: child => (child.otherField.hidden ? null : child.otherInput.value) },
};

async function openVote(t, values = {}) {
  const host = await dialogHost();
  await host.decision(values);
  t.after(() => { for (const modal of [...host.plugin.modals]) modal.close(); });
  const modal = host.openDialog();
  return { host, modal, child: modal.child };
}

async function openForm(t, defaults = {}) {
  const host = await dialogHost(), { CreateDecisionModal } = host.load("orbit-decisions/src/modals.js");
  host.plugin.saveReference = async () => "Notes/Ref.md";
  t.after(() => { for (const modal of [...host.plugin.modals]) modal.close(); });
  const modal = new CreateDecisionModal(host.plugin, null, "alice", defaults);
  modal.open();
  return { host, modal };
}

describe("closing a vote with unsaved words in it", () => {
  for (const [name, field] of Object.entries(FIELDS)) it(`offers to open it again with the unsaved ${name}, and saves nothing`, async t => {
    const { host, modal, child } = await openVote(t);
    field.write(host, child, "Two paragraphs");
    modal.close();
    await host.settle();
    const undo = undoOf(host);
    assert.match(host.doc.querySelector(".orbit-ui-toast").textContent, /Closed without saving your draft\./);
    host.click(undo);
    await host.settle();
    assert.equal(field.read(onlyModal(host).child), "Two paragraphs");
    assert.equal(host.device.counts.mutate, 0);
  });

  it("gives them back to the account that wrote them only", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.answer.write(host, child, "Private words");
    modal.close();
    await host.settle();
    host.device.as("bob");
    host.click(undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    assert.match(host.counts.notices.join(), /account that wrote them/);
  });

  it("offers nothing when nothing is unsaved, when closing saves the ticks, and when the vote was deleted", async t => {
    const cases = {
      "only opened": () => {},
      "forms without a change": ({ host, child }) => { host.click(child.contextButton); host.click(child.editButton); },
      "ticks": ({ host, child }) => { for (const id of ["a", "b"]) host.click(child.optionElements.get(id).control); },
      "deleted": async ({ host, child }) => { FIELDS.context.write(host, child, "Gone with the vote"); await host.device.journal.purge("decision", DECISION_ID, { expectedHeads: host.api.get("decision", DECISION_ID).heads }); },
    };
    for (const [name, run] of Object.entries(cases)) {
      const vote = await openVote(t, { mode: "multiple" }), { host, modal } = vote;
      await run(vote);
      modal.close();
      await host.settle(20);
      assert.equal(undoOf(host), null, name);
      if (name === "ticks") assert.deepEqual(host.api.get("ballot", KEY)?.values.choices, ["a", "b"]);
    }
  });

  it("offers the words of a save that fails only after the dialog is gone, and none once it has succeeded", async t => {
    for (const fails of [true, false]) {
      const { host, modal, child } = await openVote(t), gate = host.device.holdNextWrite();
      FIELDS.context.write(host, child, "Two paragraphs");
      host.click(child.contextSave);
      await host.settle();
      modal.close();
      await host.settle();
      assert.equal(undoOf(host), null, "the save decides");
      if (fails) gate.reject(LOCKED()); else gate.resolve();
      await host.settle(20);
      assert.equal(Boolean(undoOf(host)), fails);
      if (!fails) continue;
      host.click(undoOf(host));
      assert.equal(FIELDS.context.read(onlyModal(host).child), "Two paragraphs");
    }
  });

  it("offers nothing while the plugin unloads", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.question.write(host, child, "Two paragraphs");
    host.plugin.active = false;
    modal.close();
    await host.settle();
    assert.equal(undoOf(host), null);
  });
});

describe("closing the New decision dialog", () => {
  it("by accident offers to open it again with every field as it was left", async t => {
    const { host, modal } = await openForm(t, { taskId: "" });
    host.type(modal.titleInput, "Which database for the archive?");
    modal.optionsInput.value = "PostgreSQL, because of the extensions\nSQLite, because of the single file\nNeither";
    modal.advanced.open = true;
    modal.advanced.dispatchEvent(new host.FakeEvent("toggle"));
    host.type(modal.rationaleInput.editor.input, "Ten lines of background");
    Object.assign(modal.modeInput, { value: "multiple" });
    Object.assign(modal.deadlineInput, { value: "2031-05-06" });
    Object.assign(modal.deadlineTime, { value: "10:30" });
    Object.assign(modal.quorumInput, { value: "2" });
    Object.assign(modal.priorityInput, { value: "high" });
    Object.assign(modal.permissionInput, { value: "owner" });
    modal.otherInput.checked = false;
    modal.eligible = ["alice", "bob"];
    const typed = modal.typed();
    modal.close();
    host.click(undoOf(host));
    const again = onlyModal(host);
    assert.ok(again !== modal);
    assert.deepEqual(again.typed(), typed);
    assert.equal(again.advanced.open, true);
    again.submit(true);
    await host.settle(12);
    const [saved] = host.api.list("decision");
    assert.deepEqual([saved.values.title, saved.values.options.length, saved.values.rationale, saved.values.mode, saved.values.quorum], ["Which database for the archive?", 3, "Ten lines of background", "multiple", 2]);
    assert.deepEqual([saved.values.eligible, saved.values.allowOther, saved.values.priority, saved.values.permission], [["alice", "bob"], false, "high", "owner"]);
  });

  it("offers what came from the quick vote or from an earlier Undo also when nothing was added", async t => {
    const { host, modal } = await openForm(t, { title: "Typed in the quick vote", options: ["Tea", "Coffee"], typed: true });
    modal.close();
    host.click(undoOf(host));
    const again = onlyModal(host);
    host.env.tick(10000);
    again.close();
    host.click(undoOf(host));
    assert.deepEqual([onlyModal(host).titleInput.value, onlyModal(host).optionsInput.value], ["Typed in the quick vote", "Tea\nCoffee"]);
  });

  it("offers nothing after Cancel, when nothing was typed, and once the decision exists", async t => {
    const cases = {
      "nothing typed": ({ modal }) => modal.close(),
      "Cancel": ({ host, modal }) => { host.type(modal.titleInput, "Never mind"); host.click(modal.contentEl.querySelectorAll("button").find(button => button.textContent === "Cancel")); },
      "created": async ({ host, modal }) => { host.type(modal.titleInput, "Which one?"); modal.submit(true); await host.settle(12); },
    };
    for (const [name, run] of Object.entries(cases)) {
      const form = await openForm(t);
      await run(form);
      await form.host.settle();
      assert.equal(undoOf(form.host), null, name);
      assert.equal(form.host.api.list("decision").length, name === "created" ? 1 : 0);
    }
  });

  it("during a save that then fails offers the fields once the save has failed", async t => {
    const { host, modal } = await openForm(t), gate = host.device.holdNextWrite();
    host.type(modal.titleInput, "Which one?");
    modal.submit(true);
    await host.settle();
    modal.close();
    assert.equal(undoOf(host), null, "the save decides");
    gate.reject(LOCKED());
    await host.settle(12);
    host.click(undoOf(host));
    assert.equal(onlyModal(host).titleInput.value, "Which one?");
  });

  it("gives the fields back to the account that wrote them only", async t => {
    const { host, modal } = await openForm(t);
    host.type(modal.titleInput, "Private words");
    modal.close();
    host.device.as("bob");
    host.click(undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    assert.match(host.counts.notices.join(), /account that wrote them/);
  });
});
