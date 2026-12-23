"use strict";

const { createClock } = require("../../../orbit-testkit/clock.mjs");
const { difference } = require("../../../orbit-testkit/obsidian/editor.mjs");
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
    const { view } = leaf, { editor } = view, { cm, undo } = editor, { dispatch } = cm;
    function tell(startState, event, changes) {
      const { state } = cm, ranges = [];
      if (startState.doc === state.doc) return;
      let shift = 0;
      for (const { from, to = from, insert = "" } of [changes].flat()) {
        ranges.push([from, to, from + shift, from + shift + insert.length]);
        shift += insert.length - (to - from);
      }
      listen({
        docChanged: true, view: cm, state: { field: field => field === host.obsidian.editorInfoField ? view : null },
        transactions: [{
          docChanged: true, startState, state,
          isUserEvent: name => event === name || event.startsWith(name + "."),
          changes: { iterChangedRanges: visit => { for (const range of ranges) visit(...range); } },
        }],
      });
    }
    cm.dispatch = spec => {
      const start = cm.state;
      dispatch(spec);
      tell(start, spec.userEvent || "", spec.changes);
    };
    editor.undo = () => {
      const start = cm.state;
      undo();
      tell(start, "undo", difference(start.doc.toString(), cm.state.doc.toString()));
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
    undo: () => one.view.editor.undo(),
  };
}

module.exports = { openPane };
