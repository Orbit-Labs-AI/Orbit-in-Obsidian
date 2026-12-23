import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsHost } from "./helpers-host.mjs";

async function scene(t) {
  const path = "Notes/a.md", text = "First paragraph.\n\nSecond paragraph.\n";
  const host = commentsHost(t, { files: { [path]: text } }), { app, dom, clock, doc, win } = host;
  const { StructureMode } = host.core("structure-mode.js");
  await host.start();
  const leaf = host.workspace.getLeaf();
  await leaf.openFile(host.vault.getFileByPath(path));
  const { view } = leaf, { cm } = view.editor, { scrollDOM: scroller, contentDOM: content } = cm;
  dom.place(scroller, { left: 0, top: 0, width: 600, height: 400 });
  dom.place(content, { left: 0, top: 0, width: 600, height: 400 });
  const records = app.orbitDiagnostics = [];
  const plugin = { app, sourceSnapshots: new Map(), readingSections: new Map(), toolbar: () => ({ show() {}, hide() {}, schedulePlace() {} }) };
  const listeners = () => dom.listeners().length;
  const resources = () => ({
    listeners: listeners(), observers: dom.observers().length,
    frames: clock.pending().filter(entry => entry.kind === "frame").length,
    children: scroller.childElementCount, elements: view.containerEl.childElementCount,
  });
  const before = resources();
  const removed = () => {
    assert.deepEqual(resources(), before);
    assert.ok(!doc.body.classList.contains("orbit-comments-structure-mode"));
    assert.ok(!scroller.classList.contains("orbit-comments-structure-host"));
  };
  return { view, content, win, records, removed, listening: () => listeners() > before.listeners, start: () => new StructureMode(plugin, view) };
}

test("a structure selection that fails while it starts removes its listeners, frame and sink, reports the failure and rethrows it", async t => {
  const s = await scene(t), container = s.view.containerEl;
  const append = container.appendChild.bind(container);
  t.mock.method(container, "appendChild", child => {
    if (child.classList.contains("orbit-comments-structure-sink")) child.focus = () => { throw new Error("planted failure"); };
    return append(child);
  });
  assert.throws(s.start, /planted failure/);
  s.removed();
  assert.equal(s.records.length, 1);
  assert.equal(s.records[0].event, "comments.structure-mode-failed");
  assert.equal(s.records[0].data.phase, "start");
});

test("a failure inside a pointer handler ends the structure selection completely and gives the note its clicks back", async t => {
  const s = await scene(t), mode = s.start();
  assert.equal(mode.alive, true);
  assert.ok(s.listening());
  const focused = t.mock.method(s.view.editor, "focus");
  s.view.editor.cm.posAtCoords = () => { throw new Error("planted failure"); };
  s.content.dispatchEvent(new s.win.PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: 5 }));
  assert.equal(mode.alive, false);
  s.removed();
  assert.equal(s.records.at(-1).data.phase, "pointerdown");
  assert.equal(focused.mock.callCount(), 1);
  assert.ok(s.view.editor.hasFocus());
});
