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

  const LOCKED = () => new Error("EBUSY: resource busy or locked, rename");
  const chosenIn = child => [...child.optionElements].filter(([, option]) => option.control.getAttribute("aria-checked") === "true").map(([id]) => id);
  const savedIn = host => host.api.get("ballot", `${DECISION_ID}--alice`)?.values.choices || null;
  const leaveBallot = (host, child) => { child.ballotEl.dispatchEvent(new host.FakeEvent("focusout")); return host.settle(12); };

  it("a vote that could not be saved is not shown as cast and says so, and the same click tries again", async () => {
    for (const before of [null, "a"]) {
      const host = await dialogHost();
      await host.decision();
      if (before) await host.ballot(DECISION_ID, [before]);
      const modal = host.openDialog(), child = modal.child, gate = host.device.holdNextWrite();
      host.click(child.optionElements.get("b").control);
      await host.settle();
      assert.deepEqual(chosenIn(child), ["b"], "shown at once while the write runs");
      gate.reject(LOCKED());
      await host.settle(12);
      assert.deepEqual([chosenIn(child), savedIn(host)], [before ? [before] : [], before ? [before] : null]);
      assert.match(child.ballotStatus.textContent, /^Your vote was not saved: .*EBUSY.*Choose the option again to retry/);
      host.click(child.optionElements.get("b").control);
      await host.settle(12);
      assert.deepEqual([chosenIn(child), savedIn(host), child.ballotStatus.textContent], [["b"], ["b"], "Your vote was saved."]);
      modal.close();
    }
  });

  it("two quick clicks on one option cast one ballot", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    host.click(child.optionElements.get("b").control);
    host.click(child.optionElements.get("b").control);
    await host.settle(12);
    assert.deepEqual([host.device.counts.mutate, savedIn(host)], [1, ["b"]]);
    modal.close();
  });

  it("a choice made while an earlier one is being saved is saved also when that save fails", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog(), child = modal.child, gate = host.device.holdNextWrite();
    host.click(child.optionElements.get("a").control);
    await host.settle();
    host.click(child.optionElements.get("b").control);
    await host.settle();
    gate.reject(LOCKED());
    await host.settle(20);
    assert.deepEqual([savedIn(host), chosenIn(child), host.device.counts.mutate, child.ballotStatus.textContent], [["b"], ["b"], 2, "Your vote was saved."]);
    modal.close();
  });

  it("a choice made during a save never replaces a ballot that another device saved meanwhile: that ballot is shown, and a further click decides", async () => {
    const host = await dialogHost();
    await host.decision({ options: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }] });
    const modal = host.openDialog(), child = modal.child, gate = host.device.holdNextWrite();
    host.click(child.optionElements.get("a").control);
    await host.settle();
    host.click(child.optionElements.get("b").control);
    const laptop = host.another();
    await laptop.journal.refresh();
    await laptop.journal.mutate("ballot", `${DECISION_ID}--alice`, { decisionId: DECISION_ID, choices: ["c"], otherText: "", withdrawn: false });
    gate.resolve();
    await host.settle(20);
    assert.deepEqual([savedIn(host), chosenIn(child)], [["c"], ["c"]]);
    assert.match(child.ballotStatus.textContent, /changed during (this|your) action/);
    host.click(child.optionElements.get("b").control);
    await host.settle(12);
    assert.deepEqual([savedIn(host), chosenIn(child)], [["b"], ["b"]]);
    modal.close();
  });

  for (const press of ["Save answer", "Withdraw"]) for (const foreign of [true, false]) {
    it(`${press} during a save follows the last local write but never an unseen answer from another device (${foreign ? "remote" : "local"})`, async () => {
      const host = await dialogHost(), key = `${DECISION_ID}--alice`;
      await host.decision();
      if (press === "Withdraw") await host.ballot(DECISION_ID, ["a"]);
      const modal = host.openDialog(), child = modal.child, gate = host.device.holdNextWrite();
      host.click(child.optionElements.get("b").control);
      await host.settle();
      if (press === "Save answer") {
        host.click(child.optionElements.get("other").control);
        host.type(child.otherInput.editor.input, "Local answer");
        host.click(child.saveButton);
      } else host.click(child.withdrawButton);
      await host.settle();
      if (foreign) {
        const laptop = host.another();
        await laptop.journal.refresh();
        await laptop.journal.mutate("ballot", key, { decisionId: DECISION_ID, choices: ["other"], otherText: "保留原文", withdrawn: false });
      }
      gate.resolve();
      await host.settle(20);
      modal.close();
      const saved = host.api.get("ballot", key).values;
      assert.equal(saved.otherText, foreign ? "保留原文" : press === "Save answer" ? "Local answer" : "");
      assert.equal(saved.withdrawn, !foreign && press === "Withdraw");
      assert.equal(host.device.counts.mutate, foreign ? 1 : 2);
    });
  }

  for (const timing of ["before the timer", "during a write", "after a successful write with a queued choice"]) {
    it(`a newer written answer arriving ${timing} survives blur and closing the multiple-choice dialog`, async () => {
      const host = await dialogHost(), key = `${DECISION_ID}--alice`;
      await host.decision({ mode: "multiple" });
      const modal = host.openDialog(), child = modal.child;
      const writeElsewhere = async () => {
        const laptop = host.another();
        await laptop.journal.refresh();
        await laptop.journal.mutate("ballot", key, { decisionId: DECISION_ID, choices: ["other"], otherText: "保留原文", withdrawn: false });
      };
      host.click(child.optionElements.get("b").control);
      if (timing === "before the timer") {
        await writeElsewhere();
        await host.api.refresh();
        child.refresh();
      } else {
        const gate = host.device.holdNextWrite(), mutate = host.api.mutate;
        if (timing === "after a successful write with a queued choice") host.api.mutate = async (...args) => {
          const saved = await mutate(...args);
          await writeElsewhere();
          await host.api.refresh();
          return saved;
        };
        await leaveBallot(host, child);
        if (timing === "during a write") await writeElsewhere();
        else {
          host.click(child.optionElements.get("a").control);
          await leaveBallot(host, child);
        }
        gate.resolve();
        await host.settle(20);
      }
      await leaveBallot(host, child);
      assert.deepEqual(chosenIn(child), ["other"]);
      assert.equal(child.otherInput.value, "保留原文");
      assert.equal(child.saveAgainButton.hidden, true);
      assert.match(child.ballotStatus.textContent, /changed/);
      modal.close();
      await host.settle(20);
      assert.equal(host.api.get("ballot", key).values.otherText, "保留原文");
      assert.equal(host.device.counts.mutate, timing === "before the timer" ? 0 : 1);
    });
  }

  it("several choices that could not be saved stay ticked and are marked as not saved, until Save again or closing the dialog saves them", async () => {
    for (const save of [(host, modal) => host.click(modal.child.saveAgainButton), (host, modal) => modal.close()]) {
      const host = await dialogHost();
      await host.decision({ mode: "multiple" });
      const modal = host.openDialog(), child = modal.child, gate = host.device.holdNextWrite();
      for (const id of ["a", "b"]) {
        host.click(child.optionElements.get(id).control);
        assert.equal(child.saveAgainButton.hidden, true, "nothing to repeat while the first save is still to come");
      }
      await leaveBallot(host, child);
      gate.reject(LOCKED());
      await host.settle(12);
      assert.deepEqual([savedIn(host), chosenIn(child), child.saveAgainButton.hidden], [null, ["a", "b"], false]);
      assert.equal(child.ballotSaved.textContent, "Not saved yet: First approach, Second approach");
      save(host, modal);
      await host.settle(12);
      assert.deepEqual(savedIn(host), ["a", "b"]);
      if (child.alive) assert.equal(child.saveAgainButton.hidden, true);
      if (child.alive) modal.close();
    }
  });

  it("several choices that could not be saved are not shown as cast once voting has ended", async () => {
    const host = await dialogHost();
    await host.decision({ mode: "multiple" });
    const modal = host.openDialog(), child = modal.child, gate = host.device.holdNextWrite();
    host.click(child.optionElements.get("a").control);
    await leaveBallot(host, child);
    gate.reject(LOCKED());
    await host.settle(12);
    await host.device.journal.mutate("decision", DECISION_ID, { status: "closed", outcome: "" });
    child.refresh();
    assert.deepEqual([chosenIn(child), child.saveAgainButton.hidden, child.ballotSaved.textContent], [[], true, ""]);
    modal.close();
  });

  it("the reason why a vote was not saved reaches the diagnostics", async () => {
    const host = await dialogHost(), logged = [];
    host.plugin.logger = { warn: (event, details) => logged.push([event, details.error]) };
    await host.decision();
    const modal = host.openDialog(), child = modal.child, gate = host.device.holdNextWrite();
    host.click(child.optionElements.get("b").control);
    gate.reject(LOCKED());
    await host.settle(12);
    assert.deepEqual(logged, [["decisions.action-failed", LOCKED().message]]);
    modal.close();
  });

  it("a written answer that could not be saved keeps its text, and choosing Other again saves it", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    host.click(child.optionElements.get("other").control);
    await host.settle();
    host.type(child.otherInput.editor.input, "A third way");
    const gate = host.device.holdNextWrite();
    host.click(child.saveButton);
    await host.settle();
    gate.reject(LOCKED());
    await host.settle(12);
    assert.deepEqual([savedIn(host), chosenIn(child), child.otherInput.value], [null, ["other"], "A third way"]);
    host.click(child.optionElements.get("other").control);
    await host.settle(12);
    assert.deepEqual([savedIn(host), host.api.get("ballot", `${DECISION_ID}--alice`).values.otherText], [["other"], "A third way"]);
    modal.close();
  });

  it("a written answer is saved, changed and withdrawn as one ballot each time", async () => {
    const host = await dialogHost(), key = `${DECISION_ID}--alice`;
    await host.decision();
    const modal = host.openDialog(), child = modal.child, saved = () => { const { values, history } = host.api.get("ballot", key); return [values.choices, values.otherText, values.withdrawn, history.length]; };
    host.click(child.optionElements.get("other").control);
    for (const [text, events] of [["My alternative", 1], ["Edited alternative", 2]]) {
      host.type(child.otherInput.editor.input, text);
      host.click(child.saveButton);
      await host.settle(12);
      assert.deepEqual(saved(), [["other"], text, false, events]);
    }
    host.click(child.withdrawButton);
    await host.settle(12);
    assert.deepEqual([saved(), chosenIn(child), child.ballotStatus.textContent], [[[], "", true, 3], [], "Your ballot was withdrawn. History is preserved."]);
    modal.close();
  });

  it("a member whose two devices voted differently settles it with one choice and one confirmation, in either order", async () => {
    for (const confirmFirst of [false, true]) {
      const host = await dialogHost(), key = `${DECISION_ID}--alice`, desktop = await dialogHost();
      await host.decision();
      for (const [file, text] of host.store.files) desktop.store.files.set(file, text);
      await desktop.device.journal.refresh();
      for (const [device, choice] of [[host.device, "a"], [desktop.device, "b"]]) await device.journal.mutate("ballot", key, { decisionId: DECISION_ID, choices: [choice], otherText: "", withdrawn: false });
      for (const [file, text] of desktop.store.files) host.store.files.set(file, text);
      await host.device.journal.refresh();
      assert.deepEqual(Object.keys(host.api.get("ballot", key).conflicts), ["choices"]);
      const modal = host.openDialog(), child = modal.child;
      const choose = () => { host.click(child.optionElements.get("b").control); return host.settle(12); };
      const confirm = () => { child.resolveCheck.checked = true; child.resolveCheck.dispatchEvent(new host.FakeEvent("change")); return host.settle(12); };
      if (confirmFirst) { await confirm(); await choose(); } else {
        await choose();
        assert.match(child.ballotStatus.textContent, /confirm resolution of every conflicting ballot field first/);
        assert.deepEqual(chosenIn(child), ["b"], "the choice waits for the confirmation");
        await confirm();
      }
      assert.deepEqual([host.api.get("ballot", key).conflicts, savedIn(host), child.ballotStatus.textContent], [{}, ["b"], "Your vote was saved."]);
      modal.close();
    }
  });

  it("starting voting, saving the context and archiving write without refreshing Orbit Identity first", async () => {
    const host = await dialogHost();
    await host.decision({ status: "draft" });
    const modal = host.openDialog(), child = modal.child;
    host.click(child.closeButton);
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.status, "open");
    child.editContext(true);
    host.type(child.rationaleInput.editor.input, "Background for voters");
    host.click(child.contextSave);
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.rationale, "Background for voters");
    host.click(child.archiveButton);
    await host.settle();
    assert.ok(host.api.get("decision", DECISION_ID).archived);
    assert.equal(host.device.counts.refresh, 0);
    modal.close();
  });

  it("adding options in two dialogs preserves the local input and requires a choice before replacing the other option", async t => {
    const host = await dialogHost(), id = await host.decision();
    const left = host.openDialog(id), right = host.openDialog(id);
    t.after(() => { left.close(); right.close(); });
    for (const [child, label] of [[left.child, "江边"], [right.child, "旧城"]]) {
      host.click(child.editButton);
      host.click(child.editEl.querySelectorAll("button").find(b => b.textContent === "Add option"));
      host.type(child.editing.rows[2].input, label);
    }
    host.click(left.child.editSaveButton);
    await host.settle();
    const saved = () => host.api.get("decision", id).values.options[2];
    const first = saved();
    assert.equal(first.label, "江边");
    const { child } = right;
    const input = child.editing.rows[2].input;
    input.focus();
    input.dispatchEvent(new host.FakeEvent("compositionstart"));
    host.type(input, "旧城南门");
    child.refresh();
    assert.ok(input === child.editing.rows[2].input);
    assert.equal(input.value, "旧城南门");
    input.dispatchEvent(new host.FakeEvent("compositionend"));
    assert.equal(child.editSaveButton.disabled, true);
    assert.match(child.editing.effects.textContent, /江边/);
    host.click(child.editing.effects.querySelector('[data-action="keep-mine"]'));
    host.click(child.editSaveButton);
    await host.settle();
    assert.equal(saved().label, "旧城南门");
    assert.notEqual(saved().id, first.id);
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
