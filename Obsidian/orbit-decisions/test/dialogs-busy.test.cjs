"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, DECISION_ID } = require("./helpers/decision-host.cjs");

const BUSY_DELAY_MS = 400;
const ACTION_DEADLINE_MS = 15000;

describe("decision dialog busy states", () => {
  it("a pressed action keeps its focus and the kit's pressed state until its write settles, with the spinner only after the busy delay", async t => {
    const host = await decisionHost(t);
    await host.decision({ status: "draft" });
    const modal = host.openDialog(), button = modal.child.closeButton;
    button.focus();
    const gate = host.device.holdNextWrite();
    host.click(button);
    await host.settle();
    assert.ok(host.doc.activeElement === button);
    assert.equal(button.disabled, false);
    assert.equal(button.classList.contains("is-pressed"), true);
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.ok(!button.querySelector(".orbit-ui-spinner"));
    await host.advance(BUSY_DELAY_MS);
    assert.equal(button.classList.contains("is-busy"), true);
    assert.ok(button.querySelector(".orbit-ui-spinner"));
    gate.resolve();
    await host.settle();
    assert.equal(button.classList.contains("is-pressed"), false);
    assert.equal(button.hasAttribute("aria-disabled"), false);
    assert.ok(!button.querySelector(".orbit-ui-spinner"));
    assert.equal(modal.child.ownerStatus.textContent, "Voting started.");
  });

  it("no other control turns disabled while a save runs", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    const watched = [child.editButton, child.archiveButton, child.closeButton, child.priorityInput, child.permissionInput, child.optionElements.get("a").control];
    const before = watched.map(control => control.disabled);
    const gate = host.device.holdNextWrite();
    host.choose(child.permissionInput, "owner");
    await host.settle();
    assert.equal(child.busy, true);
    assert.deepEqual(watched.map(control => control.disabled), before);
    gate.resolve();
    await host.settle();
  });

  it("a property changed while another write runs is saved after it instead of being dropped", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    const gate = host.device.holdNextWrite();
    host.choose(child.permissionInput, "owner");
    await host.settle();
    host.choose(child.priorityInput, "high");
    await host.settle();
    gate.resolve();
    await host.settle();
    const values = host.api.get("decision", DECISION_ID).values;
    assert.equal(values.permission, "owner");
    assert.equal(values.priority, "high");
    assert.equal(host.device.counts.mutate, 2);
  });

  it("a ballot clicked while an owner write runs is saved once that write ends", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    const gate = host.device.holdNextWrite();
    host.choose(child.priorityInput, "low");
    await host.settle();
    host.click(child.optionElements.get("a").control);
    await host.settle();
    gate.resolve();
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.priority, "low");
    assert.deepEqual(host.api.get("ballot", `${DECISION_ID}--alice`)?.values.choices, ["a"]);
  });

  it("a refresh error locks the dialog's writes, leaves the discussion's own controls alone, and the next good refresh unlocks them", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    child.editContext(true);
    const cancel = child.contextEditor.querySelector("[data-action=\"cancel-context\"]");
    const composer = child.discussionEl.ownerDocument.createElement("button");
    child.discussionEl.appendChild(composer);
    const watched = [cancel, child.contextSave, child.editButton, child.archiveButton, child.closeButton, child.priorityInput, child.optionElements.get("a").control];
    const before = watched.map(control => control.disabled);
    const get = host.api.get;
    host.api.get = () => { throw new Error("Read failed"); };
    child.refresh();
    assert.deepEqual(watched.map(control => control.disabled), watched.map(() => true));
    assert.equal(composer.disabled, false);
    assert.equal(child.refreshButton.disabled, false);
    host.api.get = get;
    child.refresh();
    assert.deepEqual(watched.map(control => control.disabled), before);
    assert.equal(cancel.disabled, false);
  });

  it("an edit of the vote that changes nothing writes nothing and says that nothing changed", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    child.startEdit();
    await child.saveEdit();
    assert.equal(host.device.counts.mutate, 0);
    assert.equal(child.ownerStatus.textContent, "Nothing changed.");
  });

  it("an option of a decision shaped like a page review, without its review row, casts no plain ballot", async t => {
    const host = await decisionHost(t);
    await host.decision({ title: "审阅：Notes/Plan.md", options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Request changes" }], allowOther: false });
    const modal = host.openDialog(), child = modal.child;
    host.click(child.optionElements.get("approve").control);
    await host.settle();
    assert.equal(host.api.get("ballot", `${DECISION_ID}--alice`), null);
    assert.equal(host.device.counts.mutate, 0);
    assert.equal(child.ballotStatus.dataset.kind, "error");
  });

  it("a save that outlasts the action deadline ends its indicator, says it is still saving, then reports its outcome", async t => {
    const host = await decisionHost(t);
    await host.decision({ status: "draft" });
    const modal = host.openDialog(), child = modal.child, button = child.closeButton;
    const gate = host.device.holdNextWrite();
    host.click(button);
    await host.settle();
    await host.advance(ACTION_DEADLINE_MS);
    await host.settle();
    assert.equal(button.classList.contains("is-pressed"), false);
    assert.equal(child.ownerStatus.textContent, "Still saving…");
    host.click(button);
    await host.settle();
    assert.equal(host.device.counts.mutate, 1);
    gate.resolve();
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.status, "open");
    assert.equal(child.ownerStatus.textContent, "Voting started.");
  });
});
