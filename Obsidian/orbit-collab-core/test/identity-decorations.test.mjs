import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { parseCss, specificity, compareSpecificity } from "../../orbit-core/test/helpers/kit-css-rules.mjs";

const require = createRequire(import.meta.url);
const collabDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadLocal } = require("./load.cjs");

const A = "Notes/a.md";
const B = "Notes/b.md";
const OTHER = "Notes/c.md";
const KEYS = ["Author", "Owner", "Reviewer"];
const pageText = (owner, reviewers = []) => [
  "---", "Author:", `  - ${owner}`, `Owner: ${owner}`,
  ...(reviewers.length ? ["Reviewer:", ...reviewers.map(login => `  - ${login}`)] : ["Reviewer: []"]),
  "---", "", "Body", "",
].join("\n");

function harness(t) {
  const env = renderEnv();
  const previous = globalThis.MutationObserver;
  globalThis.MutationObserver = env.win.MutationObserver;
  t.after(() => { globalThis.MutationObserver = previous; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  class MarkdownView {}
  const opened = [];
  const base = {
    MarkdownView,
    Modal: class { constructor(app) { this.app = app; } open() { opened.push(this); } },
    EditorSuggest: class { constructor(app) { this.app = app; } },
    setIcon() {},
    moment: Object.assign(() => ({}), { locale: () => "en" }),
  };
  const obsidian = new Proxy(base, { get: (target, key) => (key in target ? target[key] : typeof key === "string" && /^[A-Z]/.test(key) ? class {} : undefined) });
  const { IdentityExtension } = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian);
  const texts = new Map([[A, pageText("alice")], [B, pageText("alice")], [OTHER, pageText("alice")]]);
  const files = new Map([...texts.keys()].map(file => [file, { path: file, extension: "md", basename: path.basename(file, ".md") }]));
  const listeners = new Map();
  const on = (name, fn) => { listeners.set(name, [...(listeners.get(name) || []), fn]); return { name, fn }; };
  const fire = (name, ...args) => { for (const fn of listeners.get(name) || []) fn(...args); };
  const leaves = [];
  const state = { members: [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }], verdict: { ok: true } };
  const app = {
    workspace: { on, offref() {}, trigger: fire, getLeavesOfType: type => (type === "markdown" ? leaves : []), getActiveViewOfType: () => null },
    metadataCache: { on: (name, fn) => on(`metadata:${name}`, fn), offref() {}, getFileCache: () => null },
    vault: { on: () => ({}), offref() {}, getAbstractFileByPath: file => files.get(file) ?? null },
    plugins: { plugins: {}, enabledPlugins: new Set() },
  };
  const plugin = {
    app,
    api: { getMembers: () => state.members },
    getMembers: () => state.members,
    getActor: () => "alice",
    isAdmin: () => false,
    validateNotePath: file => file,
    access: { can: () => state.verdict },
    registerEvent() {},
    registerEditorSuggest() {},
    registerMarkdownPostProcessor() {},
    registerEditorExtension() {},
    notifyError(error) { throw error; },
    workspaceService: { dispose() {} },
  };
  const drawRows = view => {
    const container = view.containerEl.querySelector(".metadata-container");
    container.replaceChildren();
    for (const key of KEYS) {
      const row = env.element("div", { className: "metadata-property", parent: container, attributes: { "data-property-key": key.toLowerCase() } });
      env.element("div", { className: "metadata-property-key", parent: row });
      env.element("div", { className: "multi-select-container", parent: env.element("div", { className: "metadata-property-value", parent: row }) });
    }
  };
  const open = file => {
    const root = env.element("div", { className: "workspace-leaf-content", parent: env.doc.body });
    env.element("div", { className: "view-header-title-container", parent: env.element("div", { className: "view-header", parent: root }) });
    env.element("div", { className: "metadata-container", parent: root });
    const view = Object.assign(new MarkdownView(), { file: files.get(file), containerEl: root, getViewData: () => texts.get(file) });
    drawRows(view);
    leaves.push({ view });
    return view;
  };
  const views = [open(A), open(B)];
  const ext = new IdentityExtension(plugin);
  ext.registerEditor();
  t.after(() => ext.dispose());
  const flush = async () => { for (let step = 0; step < 4; step += 1) await Promise.resolve(); };
  const round = async () => { t.mock.timers.tick(100); await flush(); };
  const calls = [];
  const writes = [];
  const watcher = new env.win.MutationObserver(records => writes.push(...records));
  const watch = () => {
    const { drawing } = ext, { decorateView } = drawing;
    drawing.decorateView = function (view) { calls.push(view.file.path); return decorateView.call(this, view); };
    for (const view of views) watcher.observe(view.containerEl, { subtree: true, childList: true, attributes: true });
  };
  const takeWrites = view => {
    writes.push(...watcher.takeRecords());
    const taken = writes.filter(record => !view || view.containerEl.contains(record.target) || view.containerEl === record.target);
    for (const record of taken) writes.splice(writes.indexOf(record), 1);
    return taken.map(record => record.attributeName || record.type);
  };
  const control = (view, key) => view.containerEl.querySelector(`.metadata-property[data-property-key="${key}" i] .metadata-property-value > .orbit-author-control`);
  return { env, ext, views, texts, files, fire, state, drawRows, flush, round, calls, watch, takeWrites, control, opened };
}

test("one page's change decorates that page once and leaves the other open pages untouched", async t => {
  const h = harness(t);
  await h.round();
  for (const view of h.views) for (const key of KEYS) assert.ok(h.control(view, key), `${view.file.path} has no ${key} control`);
  h.watch();
  h.texts.set(A, pageText("alice", ["bob"]));
  h.drawRows(h.views[0]);
  await h.flush();
  assert.equal(h.control(h.views[0], "Reviewer").querySelectorAll(".orbit-author-chip").length, 1);
  h.takeWrites(h.views[0]);
  h.fire("metadata:changed", h.files.get(A));
  h.fire("orbit-workspace:changed", { revision: 2 });
  await h.round();
  assert.deepEqual(h.calls, [A]);
  assert.deepEqual(h.takeWrites(h.views[0]), []);
  assert.deepEqual(h.takeWrites(h.views[1]), []);
});

test("events that do not change what the identity fields show decorate nothing and write nothing", async t => {
  const h = harness(t);
  await h.round();
  h.watch();
  h.fire("layout-change");
  h.fire("file-open", h.files.get(A));
  h.fire("metadata:changed", h.files.get(OTHER));
  h.fire("orbit-workspace:changed", { revision: 2 });
  h.fire("orbit-collab:changed", { keys: [], places: [] });
  await h.round();
  h.ext.decorate();
  await h.flush();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.takeWrites(), []);
});

test("a decoration whose result equals what is drawn writes nothing to the DOM", async t => {
  const h = harness(t);
  await h.round();
  h.watch();
  for (const view of h.views) h.ext.drawing.decorateView(view);
  await h.flush();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.takeWrites(), []);
});

test("a change of the access rules or of the roster draws every open page again", async t => {
  const h = harness(t);
  await h.round();
  assert.ok(h.control(h.views[0], "Author").querySelector(".orbit-author-remove"));
  h.watch();
  h.state.verdict = { ok: false, enforced: true, reason: "rule" };
  h.fire("orbit-access:changed");
  await h.round();
  assert.deepEqual([...h.calls].sort(), [A, B]);
  for (const view of h.views) assert.equal(view.containerEl.querySelectorAll(".orbit-author-remove").length, 0);
  h.calls.length = 0;
  h.state.members = [...h.state.members, { id: "carol", label: "Carol" }];
  h.fire("orbit-identity:changed");
  await h.round();
  assert.deepEqual([...h.calls].sort(), [A, B]);
});

test("a removable person carries a named remove button with an icon and no text, opens the member picker when clicked, and the choose button is the quiet add button", async t => {
  const h = harness(t);
  await h.round();
  const author = h.control(h.views[0], "Author");
  const chip = author.querySelector(".orbit-author-chip");
  const remove = chip.querySelector(":scope > button.orbit-author-remove");
  assert.ok(chip.classList.contains("is-removable"));
  assert.equal(remove.type, "button");
  assert.equal(remove.getAttribute("aria-label"), "Remove Alice from the document authors");
  assert.equal(remove.textContent, "");
  assert.equal(remove.hasAttribute("title"), false);
  const person = chip.querySelector(":scope > button.orbit-person");
  assert.equal(person.getAttribute("aria-label"), "Alice · @alice");
  assert.equal(person.getAttribute("aria-haspopup"), "dialog");
  assert.equal(person.hasAttribute("title"), false, "the circle has Obsidian's tooltip only, no native one beside it");
  person.dispatchEvent({ type: "click", bubbles: true, preventDefault() {}, stopPropagation() { this.propagationStopped = true; } });
  assert.deepEqual(h.env.errors, []);
  assert.deepEqual(h.opened.map(picker => [...picker.selected]), [["alice"]]);
  const add = author.querySelector(":scope > button.orbit-person");
  assert.ok(add.classList.contains("orbit-person-add"));
  assert.equal(add.getAttribute("aria-label"), "Choose document authors");
  h.state.verdict = { ok: false, enforced: true, reason: "rule" };
  h.fire("orbit-access:changed");
  await h.round();
  const locked = h.control(h.views[0], "Author");
  assert.equal(locked.querySelectorAll(".orbit-author-chip.is-removable, button.orbit-author-remove, button.orbit-person-add, button.orbit-person").length, 0);
});

test("the remove control sits on the top-right corner of its chip without taking room, shows on hover and keyboard focus, and out-specifies Obsidian's button rule", () => {
  const sheet = parseCss(fs.readFileSync(path.join(collabDir, "../orbit-core/styles/collab-people.css"), "utf8"));
  const rules = sheet.rules.filter(rule => !rule.context.length);
  const declared = (selector, property) => rules.filter(rule => rule.selectors.some(item => item.trim() === selector)).flatMap(rule => rule.declarations).filter(item => item.property === property).map(item => item.value).pop();
  const obsidianButton = specificity("button:not(.clickable-icon)");
  const base = "body button.orbit-author-remove";
  assert.ok(compareSpecificity(specificity(base), obsidianButton) > 0);
  assert.equal(declared(base, "position"), "absolute");
  assert.equal(declared(base, "top"), "-9px");
  assert.equal(declared(base, "inset-inline-end"), "-9px");
  assert.equal(declared(base, "opacity"), "0");
  assert.equal(declared(base, "pointer-events"), "none");
  assert.equal(declared(base, "width"), "24px");
  assert.equal(declared(base, "height"), "24px");
  assert.equal(declared(base, "background"), "transparent");
  assert.equal(declared(base, "box-shadow"), "none");
  for (const shown of ["body .orbit-author-chip:hover > button.orbit-author-remove", "body button.orbit-author-remove:focus-visible"]) {
    assert.equal(declared(shown, "opacity"), "1", shown);
    assert.equal(declared(shown, "pointer-events"), "auto", shown);
  }
  const add = "body button.orbit-person-add";
  assert.ok(compareSpecificity(specificity(add), obsidianButton) > 0);
  assert.ok(rules.some(rule => rule.selectors.some(item => item.trim() === add) && rule.selectors.some(item => compareSpecificity(specificity(item.trim()), specificity(".theme-dark .orbit-person")) > 0)));
  const order = selector => rules.findIndex(rule => rule.selectors.some(item => item.trim() === selector));
  const kitHover = "body button.orbit-person:hover", addHover = "body button.orbit-person-add:hover";
  assert.ok(compareSpecificity(specificity(addHover), specificity(kitHover)) >= 0 && order(addHover) > order(kitHover));
  assert.equal(declared(addHover, "box-shadow"), "none");
  assert.equal(declared(add, "background"), "transparent");
  assert.equal(declared(add, "box-shadow"), "none");
  assert.match(declared(add, "border"), /var\(--background-modifier-border-hover\)/);
  assert.match(declared(add, "color"), /^var\(--text-/);
});

test("the member circles and the add button of a people field are round, 26 px wide and close together, whatever Obsidian's button rule says", () => {
  const sheet = parseCss(fs.readFileSync(path.join(collabDir, "../orbit-core/styles/collab-people.css"), "utf8"));
  const rules = sheet.rules.filter(rule => !rule.context.length);
  const declared = (selector, property) => rules.filter(rule => rule.selectors.some(item => item.trim() === selector)).flatMap(rule => rule.declarations).filter(item => item.property === property).map(item => item.value).pop();
  const circle = "body .orbit-author-control button.orbit-person";
  assert.ok(compareSpecificity(specificity(circle), specificity("button:not(.clickable-icon)")) > 0);
  for (const [property, value] of [["width", "26px"], ["height", "26px"], ["min-width", "26px"], ["padding", "0"], ["border-radius", "50%"]]) assert.equal(declared(circle, property), value, property);
  assert.equal(declared("body button.orbit-person", "corner-shape"), "round", "Obsidian's superellipse corners of buttons would make a member circle a squircle");
  assert.equal(declared("body button.orbit-author-remove", "corner-shape"), "round");
  assert.equal(declared(".orbit-author-control", "gap"), "4px");
  assert.equal(rules.some(rule => rule.selectors.some(item => /orbit-author-chip.*(margin|\+)/.test(item)) || (rule.selectors.some(item => item.includes("orbit-author-chip")) && rule.declarations.some(item => item.property.startsWith("margin")))), false, "no margin widens the gap between people");
});
