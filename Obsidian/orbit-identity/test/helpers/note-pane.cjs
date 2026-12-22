"use strict";

const { createClock } = require("../../../orbit-testkit/clock.mjs");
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

function difference(before, after) {
  let from = 0, end = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  while (end < before.length - from && end < after.length - from && before.at(-1 - end) === after.at(-1 - end)) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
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
  const text = () => state.doc.toString();
  const cm = {
    state, hasFocus: true,
    dispatch({ changes, userEvent = "" }) {
      const before = state.doc, { from, to = from, insert = "" } = changes;
      state.doc = docOf(before.sliceString(0, from) + insert + before.toString().slice(to));
      listen({ docChanged: true, state, view: cm, transactions: [{
        docChanged: true, isUserEvent: name => userEvent === name || userEvent.startsWith(`${name}.`), startState: { doc: before }, state,
        changes: { iterChangedRanges: visit => visit(from, to, from, from + insert.length) },
      }] });
      if (userEvent !== "set" && !view.dirty) { view.dirty = true; clock.globals().setTimeout(save, SAVE_MS); }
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
    takeBack: typed => { const from = text().lastIndexOf(typed); cm.dispatch({ changes: { from, to: from + typed.length }, userEvent: "undo" }); },
  };
}

module.exports = { openPane };
