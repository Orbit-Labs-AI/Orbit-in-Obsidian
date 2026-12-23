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
const undoable = view => dispatched(view).filter(spec => !spec.annotations.some(annotation => annotation.addToHistory === false));
const behind = view => { assert.deepEqual(undoable(view), []); return view.sides.source; };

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
  assert.deepEqual([behind(view), view.getViewData()], ["new\n", "new\n"]);
});

test("the editor behind Reading view follows a text that Reading view shows already, without an undo step", () => {
  const view = pane("new\n", { mode: "preview", behind: "old\n" });
  assert.equal(showText(view, "new\n"), true);
  assert.deepEqual([behind(view), view.getViewData()], ["new\n", "new\n"]);
});

test("a box that the member ticks in Reading view stays out of the editor behind it, before and after its save, while what arrives goes in: so Obsidian makes the tick alone an undo step on the way back", () => {
  const before = "- [ ] one\n- [ ] two\n- [ ] three\n", tick = text => text.replace("[ ] two", "[x] two");
  for (const arrive of [text => `team\n${text}`, text => `${text}team\n`, text => text.replace("one", "one, team").replace("[ ] three", "[x] three"), text => text.replace("two\n", "two, team\n")]) {
    const view = pane(tick(before), { mode: "preview", behind: before, saved: before });
    assert.equal(showText(view, tick(before)), true);
    assert.deepEqual([behind(view), dispatched(view)], [before, []], "the save of the tick");
    view.lastSavedData = tick(before);
    assert.equal(showText(view, arrive(tick(before))), true);
    assert.deepEqual([behind(view), view.getViewData()], [arrive(before), arrive(tick(before))]);
  }
});

test("a box ticked in Reading view that somebody else changes again leaves nothing in the editor behind it that differs from Reading view", () => {
  const before = "- [ ] one\n- [ ] two\nend\n", ticked = before.replace("[ ] one", "[x] one");
  for (const arrived of [before, "- [ ] two\n- [x] one\nend\n", "end\n"]) {
    const view = pane(ticked, { mode: "preview", behind: before, saved: before });
    assert.equal(showText(view, arrived), true);
    assert.deepEqual([behind(view), view.getViewData()], [arrived, arrived]);
  }
});

test("words that stand only in the editor behind Reading view stay there when a text arrives, so an undo brings them back after Obsidian has taken them out", () => {
  for (const arrive of [text => `team\n${text}`, text => text.replace("saved\n", "saved\nteam\n")]) {
    const view = pane("saved\n", { mode: "preview", behind: "saved\ntyped\n", dirty: true });
    assert.equal(showText(view, arrive("saved\n")), true);
    assert.equal(view.getViewData(), arrive("saved\n"));
    assert.deepEqual([...behind(view).split("\n")].sort(), ["", "saved", "team", "typed"]);
  }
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
