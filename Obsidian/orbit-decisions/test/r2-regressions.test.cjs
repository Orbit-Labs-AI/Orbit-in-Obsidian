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

  it("BN-P1-4: clicking Other or editing otherInput cancels pending multi-choice ballotTimer and bumps draft.version", async () => {
    const host = await dialogHost({ overrides: { "orbit-core/ui/live-editor.js": liveEditorStub } });
    await host.decision({ mode: "multiple", allowOther: true });
    const modal = host.openDialog();
    const child = modal.child;

    host.click(child.optionElements.get("a").control);
    assert.ok(child.ballotTimer, "Selecting a multi-choice option arms ballotTimer");

    host.click(child.optionElements.get("other").control);
    assert.equal(child.ballotTimer, null, "Clicking Other with empty text cancels pending ballotTimer");
    assert.equal(child.ballotQueued, false);

    host.type(child.otherInput.editor.input, "Initial written answer");
    host.click(child.optionElements.get("b").control);
    assert.ok(child.ballotTimer, "Re-arming ballotTimer on another option once Other text is non-empty");
    const versionBefore = child.draft.version;
    host.type(child.otherInput.editor.input, "Updated written answer");
    assert.equal(child.ballotTimer, null, "Typing in otherInput cancels pending ballotTimer");
    assert.equal(child.ballotQueued, false);
    assert.ok(child.draft.version > versionBefore, "Typing in otherInput increments draft.version");
    modal.close();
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
