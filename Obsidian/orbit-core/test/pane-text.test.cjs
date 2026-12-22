"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { showText, isComposing } = require("../storage/pane-text");

function pane(text, { mode = "source", composing = false, dispatch = null, loses = false } = {}) {
  const view = { data: text, text, log: [], mode, getMode: () => mode, getViewData: () => view.text, setViewData(next) { view.log.push("setViewData"); if (!loses) view.text = next; } };
  const apply = changes => [].concat(changes).sort((a, b) => b.from - a.from).forEach(c => { view.text = view.text.slice(0, c.from) + c.insert + view.text.slice(c.to); });
  view.editor = { getValue: () => view.text, cm: {
    composing, Transaction: { addToHistory: { of: value => ({ addToHistory: value }) } },
    dispatch: dispatch || (spec => { view.log.push(spec); if (!loses) apply(spec.changes); }),
  } };
  return view;
}
const dispatched = view => view.log.filter(entry => entry !== "setViewData");

test("a pane takes in each changed place as the smallest range, past every editor filter, without an undo step and without scrolling", () => {
  const view = pane("line1\nline2\nline3\nline4\nline5\n");
  assert.equal(showText(view, "line1 team\nline2\nline3\nline4\nline5 team\n"), true);
  assert.deepEqual(dispatched(view), [{
    changes: [{ from: 5, to: 5, insert: " team" }, { from: 29, to: 29, insert: " team" }],
    filter: false, userEvent: "set", annotations: [{ addToHistory: false }],
  }]);
  assert.equal(view.data, "line1 team\nline2\nline3\nline4\nline5 team\n", "switching to Reading view shows it too");
});

test("a pair of surrogates is never split", () => {
  for (const [before, after, change] of [["a😀b", "a😁b", { from: 1, to: 3, insert: "😁" }], ["a😀b", "ab", { from: 1, to: 3, insert: "" }], ["ab", "a😀b", { from: 1, to: 1, insert: "😀" }]]) {
    const view = pane(before);
    assert.equal(showText(view, after), true);
    assert.deepEqual(dispatched(view).map(spec => spec.changes), [change], `${before} to ${after}`);
  }
});

test("Reading view takes the text without a change to the hidden editor", () => {
  const view = pane("old\n", { mode: "preview" });
  assert.equal(showText(view, "new\n"), true);
  assert.deepEqual(view.log, ["setViewData"]);
});

test("a composition is never touched", () => {
  const view = pane("n", { composing: true });
  assert.equal(isComposing(view), true);
  assert.equal(showText(view, "new"), false);
  assert.deepEqual([view.log, view.text, view.data], [[], "n", "n"]);
});

test("an editor that does not take the text, with an error or without one, is reported and keeps its own", () => {
  for (const view of [pane("old", { loses: true }), pane("old", { loses: true, dispatch: () => { throw new RangeError("an editor extension failed"); } })]) {
    assert.equal(showText(view, "new"), false);
    assert.deepEqual([view.text, view.data], ["old", "old"]);
  }
});
