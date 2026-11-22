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

describe("new decision", () => {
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
