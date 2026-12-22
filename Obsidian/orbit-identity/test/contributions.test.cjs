"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createClock } = require("../../orbit-testkit/clock.mjs");
const { openPane } = require("./helpers/note-pane.cjs");
const { createPageHost, page } = require("./helpers/page-host.cjs");

const path = "Notes/Plan.md";
const original = page({ Author: ["alice"], Owner: "alice" }, "Plan");

function doc(text) {
  const lines = text.split("\n");
  return {
    toString: () => text, sliceString: (a, b) => text.slice(a, b), length: text.length, lines: lines.length,
    line: n => ({ text: lines[n - 1], to: lines.slice(0, n).join("\n").length }),
  };
}

async function editors(t, initial = original) {
  const clock = createClock({ now: "2026-12-10T12:00:00Z" });
  const key = { of: value => value };
  const sandbox = {
    globals: { ...clock.globals(), MutationObserver: class { observe() {} disconnect() {} } },
    overrides: {
      "@codemirror/view": { EditorView: { updateListener: { of: listener => listener } } },
      "@codemirror/state": { Transaction: { addToHistory: key, userEvent: key } },
    },
  };
  const h = createPageHost({ actor: "bob", files: { [path]: initial }, obsidianExtra: { editorInfoField: "info" }, sandbox });
  const file = h.fileAt(path);
  let listen;
  h.plugin.registerEditorExtension = value => { listen = value; };
  h.extension.registerEditor();
  t.after(() => h.extension.dispose());
  await h.plugin.access.ready();
  function open() {
    const state = { doc: doc(initial), field: () => ({ file }), changes: change => change,
      get selection() { return { ranges: [{ from: state.doc.length - 1 }], map() { return this; } }; } };
    const getValue = () => state.doc.toString();
    const cm = {
      state,
      dispatch({ changes: { to, insert }, filter }) {
        const cursor = state.selection.ranges[0].from - to + insert.length;
        if (filter !== false && !insert && cursor < to) return;
        change(insert + getValue().slice(to), "orbit.contributors", 0);
      },
    };
    const view = { editor: { cm, getValue }, file, getMode: () => "source", getViewData: getValue, lastSavedData: initial };
    h.leaves.push({ view });
    const change = (text, event = "set", from = getValue().indexOf("Plan")) => {
      const start = state.doc;
      state.doc = doc(text);
      cm.hasFocus = event !== "set";
      listen({ docChanged: true, state, view: cm, transactions: [{
        docChanged: true, isUserEvent: name => name === event, startState: { doc: start }, state,
        changes: { iterChangedRanges: fn => fn(from, start.length, from, text.length) },
      }] });
      h.disk.set(path, text);
      view.lastSavedData = text;
    };
    return { change, getValue };
  }
  const one = open(), two = open();
  h.app.vault.on("modify", () => {
    for (const pane of [one, two]) pane.change(h.disk.get(path), "set", 0);
  });
  async function mirrored(text, event = "input", source = one) {
    source.change(text, event);
    await clock.advance(15);
    (source === one ? two : one).change(text);
  }
  return { ...h, clock, one, two, file, mirrored };
}

test("typing in either of two panes credits one contribution and undo in the other restores the original properties", async t => {
  const { one, two, mirrored, clock, load } = await editors(t);
  const changed = original.replace("Plan", "Plan A");
  await mirrored(changed);
  await mirrored(changed.replace("Plan A", "Plan AB"), "input", two);
  await clock.advance(1500);
  const front = load("orbit-core/collab/properties.js").parse(one.getValue()).frontmatter;
  assert.deepEqual(front.Author, ["alice", "bob"]);
  assert.notEqual(front.updated, "2026-12-01");
  two.change(one.getValue(), "set", 0);
  await mirrored(one.getValue().replace("Plan AB", "Plan"), "undo", two);
  await clock.advance(1500);
  assert.equal(one.getValue(), original);
});

test("undo near the top of a short note takes the whole added property block back, outside the editor filter", async t => {
  const { one, mirrored, clock, disk, writes } = await editors(t, "Plan\n");
  await mirrored("Plan A\n");
  await clock.advance(1500);
  assert.match(one.getValue(), /^---/);
  await mirrored(one.getValue().replace("Plan A", "Plan"), "undo");
  await clock.advance(1500);
  assert.equal(one.getValue(), "Plan\n");
  assert.equal(disk.get(path), "Plan\n");
  assert.equal(writes.length, 2);
});

test("a pane behind a pull never adds properties to either version", async t => {
  const { one, mirrored, clock, disk, writes, issues } = await editors(t, "Plan\n");
  await mirrored("Plan A\n");
  disk.set(path, "Plan from Git\n");
  await clock.advance(1500);
  assert.equal(one.getValue(), "Plan A\n");
  assert.equal(disk.get(path), "Plan from Git\n");
  assert.equal(writes.length, 0);
  assert.match(issues.contributors, /changed/);
});

test("a pull between saving the edit and the property write cannot receive the member's name", async t => {
  const { app, mirrored, clock, disk, writes, issues } = await editors(t, "Plan\n");
  const process = app.vault.process;
  app.vault.process = (file, change) => {
    disk.set(path, "Plan from Git\n");
    return process(file, change);
  };
  await mirrored("Plan A\n");
  await clock.advance(1500);
  assert.equal(disk.get(path), "Plan from Git\n");
  assert.equal(writes.length, 0);
  assert.match(issues.contributors, /changed/);
});

test("a property refresh keeps the episode but a pulled body in both panes ends it", async t => {
  const { extension, one, two, file, mirrored } = await editors(t);
  const changed = original.replace("Plan", "Plan B");
  await mirrored(changed);
  const refreshed = changed.replace("Owner: alice", "Owner: carol");
  for (const pane of [one, two]) pane.change(refreshed, "set", 4);
  assert.equal(extension.episodes.get(file)?.ended, false);
  for (const pane of [two, one]) pane.change(refreshed.replace("Plan B", "Plan from Git"), "set", 0);
  assert.equal(extension.episodes.get(file)?.ended, true);
});

test("a pull that lands after the edit was saved and before the properties are written keeps its text and gets no author", async t => {
  const { app, mirrored, clock, disk, writes, issues } = await editors(t, "Plan\n");
  const process = app.vault.process;
  let calls = 0;
  app.vault.process = (file, change) => {
    if (++calls === 2) disk.set(path, "Plan from Git\n");
    return process(file, change);
  };
  await mirrored("Plan A\n");
  await clock.advance(1500);
  assert.equal(disk.get(path), "Plan from Git\n");
  assert.equal(writes.length, 0);
  assert.match(issues.contributors, /changed/);
});

test("typing that Obsidian has not saved yet reaches the file together with its author", async t => {
  const { leaves, mirrored, clock, disk, properties } = await editors(t, "Plan\n");
  await mirrored("Plan A\n");
  disk.set(path, "Plan\n");
  for (const { view } of leaves) Object.assign(view, { lastSavedData: "Plan\n", dirty: true });
  await clock.advance(1500);
  assert.deepEqual(properties(path).Author, ["bob"]);
  assert.match(disk.get(path), /Plan A\n$/);
});

test("text typed before an account switch is never credited to the new account", async t => {
  const { state, mirrored, clock, disk, writes } = await editors(t, "Plan\n");
  await mirrored("Plan A\n");
  state.actor = "carol";
  await clock.advance(1500);
  assert.equal(disk.get(path), "Plan A\n");
  assert.equal(writes.length, 0);
});

for (const [name, disk, eol] of [["a byte order mark", "\uFEFFPlan\n", "\n"], ["a byte order mark and CRLF line ends", "\uFEFFPlan\r\n计划\r\n", "\r\n"]]) {
  test(`a note without properties that another program wrote with ${name} gets its author, and the mark does not end up inside it`, async t => {
    const h = await openPane(t, { path, disk });
    h.type("typed by bob");
    await h.clock.advance(1600);
    assert.deepEqual(h.issues, {});
    const { Author, updated } = h.properties(path), text = h.disk.get(path);
    assert.deepEqual([Author, updated, text.includes("\uFEFF")], [["bob"], "2026-12-10", false]);
    assert.ok(text.endsWith(`---${eol}${disk.slice(1)}typed by bob`), JSON.stringify(text));
    h.takeBack("typed by bob");
    await h.clock.advance(1600);
    assert.equal(h.text(), disk.slice(1).replace(/\r/g, ""));
    if (eol === "\n") assert.equal(h.disk.get(path), disk, "byte for byte, as Obsidian keeps no CRLF without Orbit Sync");
  });
}
