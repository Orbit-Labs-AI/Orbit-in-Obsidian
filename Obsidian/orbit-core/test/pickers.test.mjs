import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { createRequire } from "node:module";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const { memberError } = createRequire(import.meta.url)("../runtime/error-text.js");

const KIT_KEY = Symbol.for("orbit.kitStyles.v1");

function obsidianHost(environment) {
  const notices = [];
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = environment.element("div", { className: "modal" });
      this.contentEl = environment.element("div", { parent: this.modalEl, className: "modal-content" });
      this.titleEl = { setText: text => { this.title = text; } };
    }
    open() { this.isOpen = true; this.onOpen(); }
    close() { if (!this.isOpen) return; this.isOpen = false; this.onClose(); this.modalEl.remove(); }
  }
  class Notice { constructor(message) { notices.push(message); } }
  return { notices, Modal, Notice };
}

function setup(options = {}) {
  const environment = createEnvironment(options);
  const host = obsidianHost(environment);
  const pickers = loadOrbitModule("ui/pickers.js", { build: "0.1.0-dev.12+2026.11.22", obsidian: { Modal: host.Modal, Notice: host.Notice } });
  return Object.assign(environment, { pickers, notices: host.notices });
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

afterEach(() => {
  delete globalThis[KIT_KEY];
});

describe("list picker", () => {
  it("a write refused while the dialog is open shows inline, and one refused after it was closed shows a notice", async () => {
    const { pickers, notices } = setup();
    const first = deferred();
    const open = pickers.openListPicker({}, { items: [{ id: "a", title: "Alpha" }], onApply: () => first.promise });
    open.contentEl.querySelector(".orbit-picker-row").click();
    first.reject(memberError("Not allowed"));
    await first.promise.catch(() => {});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(open.contentEl.querySelector(".orbit-picker-error")?.textContent, "Not allowed");
    assert.deepEqual(notices, []);
    const second = deferred();
    const closing = pickers.openListPicker({}, { items: [{ id: "a", title: "Alpha" }], onApply: () => second.promise });
    closing.contentEl.querySelector(".orbit-picker-row").click();
    closing.close();
    second.reject(memberError("Not allowed"));
    await second.promise.catch(() => {});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(notices, ["Not allowed"]);
  });

  for (const [name, choose] of [
    ["the list picker", (source, app, save) => source("orbit-core/ui/pickers.js").openListPicker(app, { items: [{ id: "a", title: "Alpha" }], onApply: save })],
    ["the member picker", (source, app, save) => source("orbit-core/collab/people.js").pickMember(app, save, true)],
    ["the picker of several members", (source, app, save) => source("orbit-core/collab/people.js").pickMembers(app, [], save)],
  ]) it(`${name} says that the choice is not saved when the system refuses, without its message or a path, and leaves the cause to the diagnostics`, async t => {
    const host = createObsidian();
    t.after(() => host.dispose());
    await host.start([]);
    const records = [];
    host.app.orbitDiagnostics = { version: 2, push: record => records.push(record) };
    const denied = Object.assign(new Error("EACCES: permission denied, open '/Users/reader/vault/a.jsonl'"), { code: "EACCES", errno: -13, syscall: "open" });
    choose(host.sandbox().source, host.app, async () => { throw denied; });
    const modal = [...host.modals][0], error = () => modal.contentEl.querySelector('[role="alert"]').textContent;
    (modal.contentEl.querySelector(".orbit-picker-row, .orbit-member-row") ?? modal.contentEl.querySelector(".mod-primary")).click();
    await host.clock.advance(100);
    assert.equal(error(), "未保存。");
    assert.deepEqual(records.map(({ event, data }) => [event, data.error.code]), [["save.failed", "EACCES"]]);
  });

  it("folds each item's text once when it opens, and only the query on each keystroke, drawing once per frame", () => {
    const environment = setup();
    const { pickers } = environment;
    const items = Array.from({ length: 500 }, (_, index) => ({ id: `n${index}`, title: `Note ${index}`, meta: `Folder ${index % 7}` }));
    const original = String.prototype.normalize;
    let folds = 0;
    String.prototype.normalize = function (...args) { folds++; return original.apply(this, args); };
    let picker;
    try {
      picker = pickers.openListPicker({}, { items, multiple: true });
      assert.equal(folds, items.length + 1);
      folds = 0;
      for (const text of ["n", "no", "not", "note 4"]) {
        picker.search.value = text;
        environment.event(picker.search, "input");
      }
      assert.equal(folds, 0);
      environment.flushFrames();
      assert.equal(folds, 1);
    } finally {
      String.prototype.normalize = original;
    }
    const rows = picker.contentEl.querySelectorAll(".orbit-picker-row");
    assert.equal(rows[0].querySelector(".orbit-picker-title").textContent, "Note 4");
    assert.ok(rows.every(row => /note/i.test(row.textContent) && /4/.test(row.textContent)));
  });

  it("pickNotes never lists Archive, private, hidden or Orbit's own data", () => {
    const { pickers } = setup();
    const app = { vault: { getMarkdownFiles: () => ["Notes/Plan.md", "Archive/Old.md", "私有/Diary.md", "Private/Keys.md", ".trash/Gone.md", "Notes/.hidden/Secret.md", "Orbit/store.md", "Personal/Tasks.md"].map(path => ({ path })) }, metadataCache: { getFileCache: file => (file.path === "Personal/Tasks.md" ? { frontmatter: { orbit_kind: "personal-tasks" } } : null) } };
    assert.deepEqual(pickers.linkableNotes(app).map(file => file.path), ["Notes/Plan.md"]);
  });
});

describe("suggestion list of the label and combo fields", () => {
  it("opens as a listbox on the overlay stack that the input controls, without observing the document", () => {
    const environment = setup();
    const { doc, pickers, counters } = environment;
    const field = pickers.tokenField(environment.element("div"), { label: "Labels", suggestions: () => ["design", "docs"] });
    const input = field.querySelector("input");
    input.focus();
    const list = doc.querySelector(".orbit-picker-suggest");
    assert.ok(list);
    assert.equal(list.getAttribute("role"), "listbox");
    assert.ok(list.classList.contains("orbit-ui-overlay"));
    assert.equal(input.getAttribute("aria-controls"), list.id);
    assert.equal(input.getAttribute("aria-activedescendant"), `${list.id}-0`);
    assert.equal(doc.activeElement, input);
    assert.equal(counters.mutationObservers, 0);
    field.remove();
    environment.fireResize();
    assert.equal(doc.querySelector(".orbit-picker-suggest"), null);
    assert.equal(environment.listenerCount(doc), 0);
  });

  it("is at least as wide as its field, from 200 to 360 px", () => {
    const environment = setup();
    const { doc, pickers } = environment;
    const field = pickers.comboField(environment.element("div"), { label: "Project", options: () => ["Orbit", "Board"] });
    const input = field.querySelector("input");
    input.rect = { left: 10, top: 10, width: 120, height: 28 };
    input.focus();
    assert.equal(doc.querySelector(".orbit-picker-suggest").style.minWidth, "200px");
  });

  for (const name of ["tokenField", "comboField"]) {
    it(`${name} confirms a real blur, not a blur from removal or disposal`, async () => {
      const env = setup(), changes = [];
      const field = env.pickers[name](env.element("div"), { options: () => ["Web"], onChange: value => changes.push(value) });
      const input = field.querySelector("input");
      input.focus();
      input.value = "Web";
      env.event(input, "blur", { relatedTarget: null });
      field.remove();
      await Promise.resolve();
      assert.deepEqual(changes, []);
      assert.equal(input.value, "Web");
      const parent = env.element("div");
      parent.appendChild(field);
      input.focus();
      env.event(input, "blur", { relatedTarget: null });
      await Promise.resolve();
      assert.equal(changes.length, 1);
      field.value = name === "tokenField" ? [] : "";
      input.value = "Web";
      field.destroy();
      env.event(input, "blur");
      assert.equal(changes.length, 1);
    });
  }

  it("leaving a known project selects its original spelling once, including a full-width match", () => {
    const env = setup(), changes = [];
    const field = env.pickers.comboField(env.element("div"), { options: () => ["Web", "Website"], onChange: value => changes.push(value) });
    const input = field.querySelector("input");
    input.focus();
    input.value = "  ＷＥＢsite  ";
    env.event(input, "input");
    input.blur();
    assert.equal(input.value, "Website");
    assert.equal(field.value, "Website");
    assert.deepEqual(changes, ["Website"]);
  });

  it("a dialog that saves takes the label or interval still being typed, and a new project name waits for its Enter", () => {
    const env = setup(), changes = [];
    const field = (name, options = {}) => env.pickers[name](env.element("div"), { ...options, onChange: value => changes.push(value) });
    const type = (el, text) => { const input = el.querySelector("input"); input.focus(); input.value = text; env.event(input, "input"); return input; };
    const labels = field("tokenField", { value: ["design"], suggestions: () => ["design", "docs"] });
    const label = type(labels, " docs ");
    assert.equal(labels.acceptDraft(), true);
    assert.deepEqual([labels.value, label.value, env.doc.querySelector(".orbit-picker-suggest")], [["design", "docs"], "", null]);
    const cycle = field("frequencyField", { value: "every 2 weeks" });
    type(cycle, "3");
    assert.equal(cycle.acceptDraft(), true);
    assert.equal(cycle.value, "every 3 weeks");
    const project = field("comboField", { options: () => ["Web"] });
    const name = type(project, "web");
    assert.equal(project.acceptDraft(), true);
    assert.equal(project.value, "Web");
    type(project, "Winter campaign");
    assert.equal(project.acceptDraft(), false);
    assert.deepEqual([project.value, name.value, env.doc.querySelector(".orbit-picker-suggest")], ["Web", "Winter campaign", null]);
    assert.deepEqual(changes, [["design", "docs"], "every 3 weeks", "Web"]);
    for (const el of [labels, cycle]) assert.equal(el.acceptDraft(), true);
    assert.equal(changes.length, 3, "nothing typed changes nothing");
  });

  it("a new project survives blur as uncommitted text and Enter after refocus chooses it, not the first other project", () => {
    const env = setup(), changes = [];
    const field = env.pickers.comboField(env.element("div"), { value: "Web", options: () => ["Web"], onChange: value => changes.push(value) });
    const input = field.querySelector("input");
    input.focus();
    input.value = "Winter campaign";
    env.event(input, "input");
    input.blur();
    assert.equal(input.value, "Winter campaign");
    assert.equal(field.value, "Web");
    assert.deepEqual(changes, []);
    const hint = field.querySelector('[role="status"]');
    assert.ok(hint && !hint.hidden && hint.textContent.includes("Enter"));
    assert.equal(input.getAttribute("aria-describedby"), hint.id);
    input.focus();
    env.event(input, "keydown", { key: "Enter" });
    input.blur();
    assert.equal(field.value, "Winter campaign");
    assert.deepEqual(changes, ["Winter campaign"]);
    assert.ok(hint.hidden);
  });

  it("Escape in a combo field closes its list and puts back the chosen value", () => {
    const app = { scope: {}, keymap: { scopes: [], pushScope(scope) { this.scopes.push(scope); }, popScope(scope) { this.scopes.splice(this.scopes.indexOf(scope), 1); } } };
    const environment = setup({ app });
    const { doc, pickers } = environment;
    const field = pickers.comboField(environment.element("div"), { label: "Project", value: "Orbit", options: () => ["Orbit", "Board"] });
    const input = field.querySelector("input");
    input.focus();
    input.value = "Bo";
    environment.event(input, "input");
    assert.ok(doc.querySelector(".orbit-picker-suggest"));
    const escape = app.keymap.scopes.at(-1).handlers.find(entry => entry.key === "Escape");
    escape.handler({ isComposing: false });
    assert.equal(doc.querySelector(".orbit-picker-suggest"), null);
    assert.equal(input.value, "Orbit");
    assert.equal(input.getAttribute("aria-expanded"), "false");
  });

  it("a press on a suggestion keeps the focus in the field, and its click picks it", () => {
    const environment = setup();
    const { doc, pickers } = environment;
    const changes = [];
    const field = pickers.tokenField(environment.element("div"), { label: "Labels", suggestions: () => ["design"], onChange: value => changes.push(value) });
    const input = field.querySelector("input");
    input.focus();
    const row = doc.querySelector(".orbit-picker-suggest-row");
    assert.equal(environment.press(row).defaultPrevented, true);
    row.click();
    assert.deepEqual(changes, [["design"]]);
  });
});
