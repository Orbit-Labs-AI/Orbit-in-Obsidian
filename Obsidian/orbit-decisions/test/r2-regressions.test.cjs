"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, DECISION_ID } = require("./helpers/dialogs-host.cjs");

const TASK_ID = "44444444-4444-4444-8444-444444444444";

function liveEditorStub(counts) {
  return {
    createLiveEditor(_app, parent, options = {}) {
      counts.editors += 1;
      const doc = parent.ownerDocument, el = doc.createElement("div"), input = doc.createElement("textarea");
      el.className = `orbit-live-editor ${options.className || ""}`;
      el.appendChild(input);
      parent.appendChild(el);
      let value = String(options.value || "");
      input.value = value;
      input.addEventListener("input", () => { value = input.value; options.onChange?.(value); });
      return { el, input, options, native: false, disabled: false, getValue: () => value, setValue: next => { value = String(next); input.value = value; }, focus: () => input.focus(), destroy: () => el.remove() };
    },
  };
}

describe("orbit-decisions R2 regressions", () => {
  it("BN-P1-3: embedded openTask preserves Board detail pane and plugin onunload skips flushBallot while closing embedded shell", async () => {
    const host = await dialogHost();
    await host.device.journal.mutate("task", TASK_ID, {
      title: "Linked task", description: "", status: "todo", assignee: "alice", priority: "none",
      labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1000, archived: false,
    });
    await host.decision({ mode: "multiple", taskId: TASK_ID });

    let closedCount = 0;
    const openedTasks = [];
    host.app.plugins.plugins["orbit-board"] = {
      api: { version: 1, openTask: async id => { openedTasks.push(id); return true; } },
    };
    const box = host.doc.createElement("div");
    host.doc.body.appendChild(box);
    const { mountDecisionDetail } = host.load("orbit-decisions/src/dialog/shell.js");
    const handle = mountDecisionDetail(box, host.plugin, DECISION_ID, {
      close: () => { closedCount += 1; },
      embedded: true,
    });
    const child = handle.child;

    await child.openTask(TASK_ID);
    assert.deepEqual(openedTasks, [TASK_ID]);
    assert.equal(closedCount, 0, "Embedded openTask must not invoke closeDialog");

    host.click(child.optionElements.get("a").control);
    assert.ok(child.ballotTimer, "Multi-choice click arms debounced ballotTimer");
    const mutatesBeforeUnload = host.device.counts.mutate;

    host.plugin.onunload();
    await host.settle();
    assert.equal(host.device.counts.mutate, mutatesBeforeUnload, "onunload must not flush pending ballot");
    assert.equal(host.counts.notices.length, 0, "onunload must not raise CLOSED_BALLOT Notice");
    assert.equal(closedCount, 1, "onunload must close embedded Board detail shell");
  });

  it("in a multiple-choice vote a tick is saved a moment later, but not while a written answer waits for Save answer", async () => {
    const host = await dialogHost({ overrides: { "orbit-core/ui/live-editor.js": liveEditorStub } });
    await host.decision({ mode: "multiple", allowOther: true });
    const modal = host.openDialog(), child = modal.child, tick = id => host.click(child.optionElements.get(id).control);
    const waits = () => [Boolean(child.ballotTimer), Boolean(child.ballotQueued)];

    tick("a");
    assert.deepEqual(waits(), [true, false]);
    tick("other");
    assert.deepEqual(waits(), [false, false], "Other without words");
    host.type(child.otherInput.editor.input, "Initial written answer");
    tick("b");
    assert.deepEqual(waits(), [false, false], "words nobody has pressed Save for");
    host.click(child.saveButton);
    await host.settle(12);
    assert.deepEqual(host.api.get("ballot", `${DECISION_ID}--alice`).values.choices, ["a", "other", "b"]);
    tick("b");
    assert.deepEqual(waits(), [true, false], "the words are saved already");
    host.type(child.otherInput.editor.input, "Updated written answer");
    assert.deepEqual(waits(), [false, false], "typing takes the pending save back");
    modal.close();
    await host.settle(12);
    assert.equal(host.api.get("ballot", `${DECISION_ID}--alice`).values.otherText, "Initial written answer");
  });

  it("BN-P2-1: switching language while editing releases keymap scope before clearing editing state", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog();
    const child = modal.child;

    child.startEdit();
    assert.ok(child.editing, "Edit mode entered");
    assert.equal(host.app.keymap.stack.length, 1, "Edit mode pushed one keymap scope");

    host.load("orbit-core/runtime/i18n.js").configureI18n({ language: "zh" });
    child.refresh();
    assert.equal(child.editing, null, "Language switch exits edit mode");
    assert.equal(host.app.keymap.stack.length, 0, "Keymap scope must be popped on language switch");
    modal.close();
  });
});
