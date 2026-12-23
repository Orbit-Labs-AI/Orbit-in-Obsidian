"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { showText, isComposing } = require("../storage/pane-text");

function pane(text, { mode = "source", behind = text, saved = text, dirty = false, composing = false, dispatch = null, loses = false } = {}) {
  const sides = { source: behind, preview: behind, [mode]: text };
  const view = {
    data: text, lastSavedData: saved, dirty, sides, log: [], getMode: () => mode, getViewData: () => sides[mode],
    setViewData(next) { view.log.push("setViewData"); if (!loses) sides[mode] = next; },
  };
  const apply = changes => [].concat(changes).sort((a, b) => b.from - a.from).forEach(c => { sides.source = sides.source.slice(0, c.from) + c.insert + sides.source.slice(c.to); });
  view.editor = { getValue: () => sides.source, cm: {
    composing, Transaction: { addToHistory: { of: value => ({ addToHistory: value }) } },
    dispatch: dispatch || (spec => { view.log.push(spec); if (!loses) apply(spec.changes); }),
  } };
  return view;
}
const dispatched = view => view.log.filter(entry => entry !== "setViewData");
const undoable = view => dispatched(view).filter(spec => !spec.annotations.some(annotation => annotation.addToHistory === false)).map(spec => spec.changes);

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

test("a text that arrives in Reading view goes into the editor behind it as well, without an undo step", () => {
  const view = pane("old\n", { mode: "preview" });
  assert.equal(showText(view, "new\n"), true);
  assert.deepEqual(view.sides, { source: "new\n", preview: "new\n" });
  assert.deepEqual([dispatched(view).length, undoable(view)], [1, []]);
});

test("the editor behind Reading view follows a text that Reading view shows already, without an undo step", () => {
  const view = pane("new\n", { mode: "preview", behind: "old\n" });
  assert.equal(showText(view, "new\n"), true);
  assert.deepEqual(view.sides, { source: "new\n", preview: "new\n" });
  assert.deepEqual([dispatched(view).length, undoable(view)], [1, []]);
});

test("a box that the member has just ticked in Reading view is an undo step in the editor behind it, and what arrives with it is none", () => {
  const before = "- [ ] task\n\nlast\n", ticked = before.replace("[ ]", "[x]");
  for (const arrived of [ticked, `${ticked}team\n`]) {
    const view = pane(ticked, { mode: "preview", behind: before, saved: before });
    assert.equal(showText(view, arrived), true);
    assert.deepEqual(view.sides, { source: arrived, preview: arrived });
    assert.deepEqual(undoable(view), [{ from: 3, to: 4, insert: "x" }]);
  }
});

test("words that stand only in the editor behind Reading view can be brought back by an undo after a text has arrived", () => {
  const view = pane("saved\n", { mode: "preview", behind: "saved\ntyped\n", dirty: true });
  assert.equal(showText(view, "saved\nteam\n"), true);
  assert.deepEqual(view.sides, { source: "saved\nteam\n", preview: "saved\nteam\n" });
  assert.deepEqual(undoable(view), [{ from: 6, to: 12, insert: "" }]);
});

test("Reading view shows a text also when the editor behind it does not take it", () => {
  for (const options of [{ loses: true }, { dispatch: () => { throw new RangeError("an editor extension failed"); } }]) {
    const view = pane("old", { mode: "preview", ...options });
    view.setViewData = next => { view.sides.preview = next; };
    assert.equal(showText(view, "new"), true);
    assert.deepEqual([view.sides, view.data], [{ source: "old", preview: "new" }, "new"]);
  }
});

test("a composition is never touched", () => {
  for (const [text, isShown] of [["new", false], ["n", true]]) {
    const view = pane("n", { composing: true });
    assert.equal(isComposing(view), true);
    assert.equal(showText(view, text), isShown);
    assert.deepEqual([view.log, view.getViewData(), view.data], [[], "n", "n"]);
  }
});

test("an editor that does not take the text, with an error or without one, is reported and keeps its own", () => {
  for (const view of [pane("old", { loses: true }), pane("old", { loses: true, dispatch: () => { throw new RangeError("an editor extension failed"); } })]) {
    assert.equal(showText(view, "new"), false);
    assert.deepEqual([view.getViewData(), view.data], ["old", "old"]);
  }
});
