"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost } = require("./helpers/dialogs-host.cjs");

const UNDO_SHOWN_MS = 10000;
const TOAST_EXIT_MS = 100;

function pluginOf(host) {
  const OrbitDecisionsPlugin = host.load("orbit-decisions/src/plugin.js");
  return Object.assign(Object.create(OrbitDecisionsPlugin.prototype), { app: host.app, active: true, modals: new Set(), renderers: new Set() });
}

describe("undo toasts", () => {
  it("an undo toast offers Undo for ten seconds, runs it once and then leaves", async () => {
    const host = await dialogHost();
    const ui = host.load("orbit-decisions/src/ui.js");
    let undone = 0;
    ui.undoToast(host.doc, { text: "Vote started", undoName: "Undo: delete this vote and take it out of the note", onUndo: () => { undone += 1; } });
    host.env.flushFrames();
    const toast = host.doc.querySelector(".orbit-ui-toast"), undo = toast.querySelector("[data-action=\"toast-action\"]");
    assert.match(toast.textContent, /Vote started/);
    assert.equal(undo.classList.contains("orbit-decisions-undo"), true);
    assert.equal(undo.getAttribute("aria-label"), "Undo: delete this vote and take it out of the note");
    host.env.tick(UNDO_SHOWN_MS - 1000);
    assert.ok(toast.isConnected);
    host.click(undo);
    host.click(undo);
    assert.equal(undone, 1);
    host.env.tick(TOAST_EXIT_MS);
    assert.equal(toast.isConnected, false);
  });

  it("an undo toast that nobody uses leaves by itself after ten seconds", async () => {
    const host = await dialogHost();
    const ui = host.load("orbit-decisions/src/ui.js");
    ui.undoToast(host.doc, { text: "Decision deleted.", onUndo: () => {} });
    host.env.flushFrames();
    const toast = host.doc.querySelector(".orbit-ui-toast");
    host.env.tick(UNDO_SHOWN_MS + TOAST_EXIT_MS);
    assert.equal(toast.isConnected, false);
  });
  it("a vote started in a note offers Undo in a toast, and Undo takes that vote back once", async () => {
    const host = await dialogHost();
    const plugin = pluginOf(host);
    const undone = [];
    plugin.undoStart = async (id, placement) => { undone.push([id, placement]); };
    host.withDocument(() => plugin.offerStartUndo("decision-1", { path: "Notes/Plan.md" }));
    host.env.flushFrames();
    const toast = host.doc.querySelector(".orbit-ui-toast"), undo = toast.querySelector("[data-action=\"toast-action\"]");
    assert.match(toast.textContent, /Vote started/);
    assert.equal(undo.getAttribute("aria-label"), "Undo: delete this vote and take it out of the note");
    host.click(undo);
    host.click(undo);
    await host.settle();
    assert.deepEqual(undone, [["decision-1", { path: "Notes/Plan.md" }]]);
  });

  it("a deleted decision offers Undo in a toast that restores it and says so, and unloading the plugin closes its toasts", async () => {
    const host = await dialogHost();
    const plugin = pluginOf(host);
    const restored = [];
    host.api.hidden = () => ({ receipt: "receipt-1" });
    host.api.restore = async receipt => { restored.push(receipt); };
    const previous = globalThis.activeDocument;
    globalThis.activeDocument = host.doc;
    try {
      plugin.offerUndo("decision-1");
      host.env.flushFrames();
      host.click(host.doc.querySelector(".orbit-ui-toast [data-action=\"toast-action\"]"));
      await host.settle();
      host.env.flushFrames();
      assert.deepEqual(restored, ["receipt-1"]);
      assert.ok([...host.doc.querySelectorAll(".orbit-ui-toast")].some(toast => /Decision restored\./.test(toast.textContent)));
      plugin.onunload();
      host.env.tick(TOAST_EXIT_MS);
      assert.equal(host.doc.querySelector(".orbit-ui-toast"), null);
    } finally {
      if (previous === undefined) delete globalThis.activeDocument; else globalThis.activeDocument = previous;
    }
  });
});
