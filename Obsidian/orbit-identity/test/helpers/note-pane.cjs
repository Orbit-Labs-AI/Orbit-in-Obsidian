"use strict";

const { createClock } = require("../../../orbit-testkit/clock.mjs");
const { difference } = require("../../../orbit-testkit/obsidian/editor.mjs");
const { createUndoHistory } = require("../../../orbit-testkit/obsidian/undo-history.mjs");
const { createPageHost } = require("./page-host.cjs");

const SAVE_MS = 2000;
const shown = text => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");

function docOf(text) {
  const lines = text.split("\n");
  return {
    toString: () => text, sliceString: (from, to) => text.slice(from, to), length: text.length, lines: lines.length, eq: other => other.toString() === text,
    line: number => ({ text: lines[number - 1], to: lines.slice(0, number).join("\n").length }),
  };
}

async function openPane(t, { path, disk, actor = "bob" }) {
  const clock = createClock({ now: "2026-12-10T12:00:00Z" }), annotation = name => ({ of: value => ({ name, value }) });
  const host = createPageHost({
    actor, files: { [path]: disk }, obsidianExtra: { editorInfoField: "info" },
    sandbox: {
      globals: { ...clock.globals(), MutationObserver: class { observe() {} disconnect() {} } },
      overrides: {
        "@codemirror/view": { EditorView: { updateListener: { of: listener => listener } } },
        "@codemirror/state": { Transaction: { addToHistory: annotation("history"), userEvent: annotation("event") } },
      },
    },
  });
  let listen;
  host.plugin.registerEditorExtension = value => { listen = value; };
  host.extension.registerEditor();
  t.after(() => host.extension.dispose());
  await host.plugin.access.ready();
  const file = host.fileAt(path);
  const state = {
    doc: docOf(shown(disk)), field: () => ({ file }), changes: change => change,
    get selection() { return { ranges: [{ from: state.doc.length }], map() { return this; } }; },
  };
  const text = () => state.doc.toString(), history = createUndoHistory(text());
  function change(list, userEvent) {
    const before = state.doc, ranges = [];
    let next = "", at = 0;
    for (const { from, to = from, insert = "" } of list) {
      next += before.sliceString(at, from);
      ranges.push([from, to, next.length, next.length + insert.length]);
      next += insert;
      at = to;
    }
    state.doc = docOf(next + before.toString().slice(at));
    listen({ docChanged: true, state, view: cm, transactions: [{
      docChanged: true, isUserEvent: name => userEvent === name || userEvent.startsWith(`${name}.`), startState: { doc: before }, state,
      changes: { iterChangedRanges: visit => { for (const range of ranges) visit(...range); } },
    }] });
    if (userEvent !== "set" && !view.dirty) { view.dirty = true; clock.globals().setTimeout(save, SAVE_MS); }
  }
  const cm = {
    state, hasFocus: true,
    dispatch({ changes, userEvent = "", annotations = [] }) {
      const list = [changes].flat();
      history.record(list.map(({ from, to = from, insert = "" }) => ({ from, to, insert })), !annotations.some(({ name, value }) => name === "history" && value === false));
      change(list, userEvent);
    },
  };
  const view = { file, getMode: () => "source", getViewData: text, lastSavedData: disk.replace(/^\uFEFF/, ""), dirty: false, editor: { cm, getValue: text } };
  function save() {
    view.dirty = false;
    if (view.lastSavedData === text()) return;
    view.lastSavedData = text();
    host.disk.set(path, text());
    host.emit("modify", file);
  }
  host.leaves.push({ view });
  host.app.vault.on("modify", () => {
    const next = host.disk.get(path).replace(/^\uFEFF/, "");
    if (view.lastSavedData === next) return;
    view.lastSavedData = next;
    if (shown(next) !== text()) cm.dispatch({ changes: difference(text(), shown(next)), userEvent: "set" });
  });
  return {
    ...host, clock, text,
    type: more => cm.dispatch({ changes: { from: state.doc.length, insert: more }, userEvent: "input.type" }),
    undo: () => { const before = text(), after = history.move("undo"); if (after !== null) change([difference(before, after)], "undo"); },
  };
}

module.exports = { openPane };
