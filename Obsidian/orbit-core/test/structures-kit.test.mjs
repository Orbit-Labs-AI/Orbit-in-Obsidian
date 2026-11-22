import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const KIT_KEY = Symbol.for("orbit.kitStyles.v1");

function setup() {
  const environment = createEnvironment();
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = environment.element("div", { className: "modal" });
      this.titleEl = environment.element("div", { parent: this.modalEl, className: "modal-title" });
      this.contentEl = environment.element("div", { parent: this.modalEl, className: "modal-content" });
      this.scope = { register: () => ({}), unregister() {} };
    }
    open() { this.onOpen?.(); }
    close() { this.onClose?.(); this.modalEl.remove(); }
  }
  const structures = loadOrbitModule("ui/structures.js", { build: "0.1.0-dev.12+2026.11.22", obsidian: { Modal } });
  return Object.assign(environment, { structures });
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve(); };

afterEach(() => {
  delete globalThis[KIT_KEY];
});

describe("dialog body that loads", () => {
  it("a dialog body that loads shows a skeleton from its first frame, then the content, and nothing is left loading after close", async () => {
    const environment = setup();
    const { structures } = environment;
    const pending = deferred();
    const dialog = structures.dialog({}, { title: "Clean up" }).open();
    dialog.load(() => pending.promise, { render: (content, value) => { content.textContent = `${value} files`; } });
    assert.ok(dialog.body.querySelector(".orbit-ui-skeleton"));
    assert.equal(dialog.body.getAttribute("aria-busy"), "true");
    pending.resolve(12);
    await settle();
    assert.equal(dialog.body.querySelector(".orbit-ui-skeleton"), null);
    assert.equal(dialog.body.querySelector(".orbit-ui-load-content").textContent, "12 files");
    assert.equal(dialog.body.getAttribute("aria-busy"), null);
    dialog.close();
    assert.equal(environment.counters.timers, 0);
  });

  it("a body whose load fails shows the error with Retry instead of the skeleton", async () => {
    const environment = setup();
    const { structures } = environment;
    let attempts = 0;
    const dialog = structures.dialog({}, { title: "Clean up" }).open();
    dialog.load(async () => { attempts++; if (attempts === 1) throw new Error("disk"); return "ok"; }, { render: (content, value) => { content.textContent = value; } });
    await settle();
    assert.equal(dialog.body.querySelector(".orbit-ui-skeleton"), null);
    const retry = dialog.body.querySelector("[data-action='retry']");
    assert.ok(retry);
    retry.click();
    await settle();
    assert.equal(attempts, 2);
    assert.equal(dialog.body.querySelector(".orbit-ui-load-content").textContent, "ok");
    dialog.close();
  });
});

describe("sections and re-renders for status panels", () => {
  it("a section outside a dialog is the dialog's section: a titled block", () => {
    const environment = setup();
    const host = environment.element("div");
    const box = environment.structures.section(host, "Changes waiting");
    assert.equal(box.parentNode, host);
    assert.ok(box.classList.contains("orbit-ui-modal-section"));
    assert.equal(box.querySelector(".orbit-ui-modal-section-title").textContent, "Changes waiting");
  });

  it("a re-render keeps the focus on the control that has the same hook, and the caret in a field", () => {
    const environment = setup();
    const { doc, structures } = environment;
    const panel = environment.element("div");
    const draw = () => {
      panel.replaceChildren();
      const sync = environment.element("button", { parent: panel, text: "Sync now", attributes: { "data-action": "sync" } });
      const note = environment.element("input", { parent: panel, attributes: { "data-field": "note" } });
      note.setSelectionRange = (start, end) => { note.selection = [start, end]; };
      return { sync, note };
    };
    const first = draw();
    first.sync.focus();
    const second = structures.keepFocus(panel, draw);
    assert.equal(doc.activeElement, second.sync);
    second.note.focus();
    second.note.selectionStart = 2; second.note.selectionEnd = 4; second.note.selectionDirection = "forward";
    const third = structures.keepFocus(panel, draw);
    assert.equal(doc.activeElement, third.note);
    assert.deepEqual(third.note.selection, [2, 4]);
  });

  it("a re-render leaves the focus alone when it was outside the container or its node survived", () => {
    const environment = setup();
    const { doc, structures } = environment;
    const panel = environment.element("div");
    const outside = environment.element("button", { text: "Elsewhere" });
    const kept = environment.element("button", { parent: panel, text: "Kept", attributes: { "data-action": "kept" } });
    outside.focus();
    structures.keepFocus(panel, () => environment.element("span", { parent: panel }));
    assert.equal(doc.activeElement, outside);
    kept.focus();
    let moves = environment.counts.focusMoves;
    structures.keepFocus(panel, () => environment.element("span", { parent: panel }));
    assert.equal(doc.activeElement, kept);
    assert.equal(environment.counts.focusMoves, moves);
  });
});
