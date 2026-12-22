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

it("the structures module exposes only the dialog sizes and the four builders the plugins use", () => {
  const { structures } = setup();
  assert.deepEqual(Object.keys(structures).sort(), ["DIALOG_SIZES", "dialog", "disclosure", "meta", "props"]);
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
