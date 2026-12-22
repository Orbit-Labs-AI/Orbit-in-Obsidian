"use strict";

const { createClock } = require("../../../orbit-testkit/clock.mjs");
const { createPageHost } = require("./page-host.cjs");

async function openPane(t, { path, disk, actor = "bob" }) {
  const clock = createClock({ now: "2026-12-10T12:00:00Z" });
  let listen;
  const host = await createPageHost(t, {
    actor, files: { [path]: disk }, clock,
    overrides: { "@codemirror/view": { EditorView: { updateListener: { of: listener => { listen = listener; return listener; } } } } },
  });
  host.extension.registerEditor();
  await host.plugin.access.ready();
  const file = host.fileAt(path);
  async function open() {
    const leaf = host.workspace.getLeaf("tab");
    await leaf.openFile(file);
    const { view } = leaf, { editor } = view, { cm } = editor;
    const dispatch = cm.dispatch;
    cm.dispatch = spec => {
      const startState = cm.state;
      dispatch(spec);
      if (startState.doc === cm.state.doc) return;
      const state = cm.state, event = spec.userEvent || "";
      const { from, to = from, insert = "" } = spec.changes;
      listen({
        docChanged: true, view: cm, state: { field: field => field === host.obsidian.editorInfoField ? view : null },
        transactions: [{
          docChanged: true, startState, state,
          isUserEvent: name => event === name || event.startsWith(name + "."),
          changes: { iterChangedRanges: visit => visit(from, to, from, from + insert.length) },
        }],
      });
    };
    function change(text, userEvent = "set", from = editor.getValue().indexOf("Plan")) {
      if (userEvent !== "set") { host.workspace.setActiveLeaf(leaf); cm.focus(); }
      cm.dispatch({
        changes: { from, to: cm.state.doc.length, insert: text.slice(from) },
        selection: { anchor: Math.max(0, text.length - 1) }, userEvent,
      });
    }
    return { change, getValue: editor.getValue, view };
  }
  const one = await open(), text = one.getValue;
  return {
    ...host, open, one, file, text,
    type: more => one.change(text() + more, "input.type", text().length),
    takeBack: typed => one.change(text().slice(0, -typed.length), "undo", text().lastIndexOf(typed)),
  };
}

module.exports = { openPane };
