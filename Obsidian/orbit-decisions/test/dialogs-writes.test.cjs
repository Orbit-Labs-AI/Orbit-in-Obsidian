"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, DECISION_ID } = require("./helpers/dialogs-host.cjs");

describe("decision dialog writes", () => {
  it("a vote from the dialog writes once and lists the journal no extra time before the write", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog();
    host.click(modal.child.optionElements.get("b").control);
    await host.settle();
    assert.equal(host.device.counts.refresh, 0);
    assert.equal(host.device.counts.mutate, 1);
    assert.deepEqual(host.api.get("ballot", `${DECISION_ID}--alice`).values.choices, ["b"]);
    assert.equal(modal.child.ballotStatus.textContent, "Your vote was saved.");
    modal.close();
  });

  it("a ballot saved meanwhile on another device is never overwritten by the dialog", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog();
    const laptop = host.another();
    await laptop.journal.refresh();
    await laptop.journal.mutate("ballot", `${DECISION_ID}--alice`, { decisionId: DECISION_ID, choices: ["a"], otherText: "", withdrawn: false });
    host.click(modal.child.optionElements.get("b").control);
    await host.settle();
    assert.deepEqual(host.api.get("ballot", `${DECISION_ID}--alice`).values.choices, ["a"]);
    assert.match(modal.child.ballotStatus.textContent, /changed during (this|your) action/);
    assert.equal(modal.child.ballotStatus.dataset.kind, "error");
    modal.close();
  });

  it("a vote moves its option's count and shows its voter at once, before the write lands, and a refused write takes them back", async () => {
    const host = await dialogHost();
    await host.decision();
    await host.ballot(DECISION_ID, ["a"], { as: "bob" });
    const modal = host.openDialog(), child = modal.child;
    const gate = host.device.holdNextWrite();
    host.click(child.optionElements.get("b").control);
    await host.settle();
    assert.equal(child.optionElements.get("b").count.textContent, "1");
    assert.deepEqual(child.optionElements.get("b").voters.querySelectorAll(".orbit-person").map(node => node.dataset.login), ["alice"]);
    const laptop = host.another();
    await laptop.journal.refresh();
    await laptop.journal.mutate("ballot", `${DECISION_ID}--alice`, { decisionId: DECISION_ID, choices: ["a"], otherText: "", withdrawn: false });
    gate.resolve();
    await host.settle();
    assert.equal(child.optionElements.get("b").count.textContent, "0");
    assert.equal(child.optionElements.get("b").voters.hidden, true);
    assert.equal(child.ballotStatus.dataset.kind, "error");
    modal.close();
  });

  it("starting voting, saving the context and archiving write without refreshing Orbit Identity first", async () => {
    const host = await dialogHost();
    await host.decision({ status: "draft" });
    const modal = host.openDialog(), child = modal.child;
    host.click(child.closeButton);
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.status, "open");
    child.editContext(true);
    child.rationaleInput.value = "Background for voters";
    child.ownerDraft.rationale = "Background for voters";
    child.ownerDraft.dirty = true;
    host.click(child.contextSave);
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.rationale, "Background for voters");
    host.click(child.archiveButton);
    await host.settle();
    assert.ok(host.api.get("decision", DECISION_ID).archived);
    assert.equal(host.device.counts.refresh, 0);
    modal.close();
  });

  it("an owner change against a decision changed on another device is refused, and the newer version stays", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    const laptop = host.another();
    await laptop.journal.refresh();
    await laptop.journal.mutate("decision", DECISION_ID, { priority: "high" });
    child.priorityInput.value = "low";
    child.priorityInput.dispatchEvent(new host.FakeEvent("change"));
    await host.settle();
    await host.device.journal.refresh();
    assert.equal(host.api.get("decision", DECISION_ID).values.priority, "high");
    assert.equal(child.ownerStatus.dataset.kind, "error");
    modal.close();
  });
});
