"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal, createSandbox } = require("./load.cjs");
const { newId } = require("../../orbit-core/runtime/ids");

class Node {
  constructor(tag, document) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase(); this.ownerDocument = document;
    this.children = []; this.dataset = {}; this.attributes = {}; this.events = new Map();
    this.className = ""; this.hidden = false; this.open = false; this.disabled = false; this._text = ""; this._value = "";
    this.style = { setProperty() {} };
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" "); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(value => !names.includes(value)).join(" "); },
      toggle: (name, enabled) => (enabled ?? !this.classList.contains(name)) ? this.classList.add(name) : this.classList.remove(name),
      replace: (from, to) => { if (this.classList.contains(from)) { this.classList.remove(from); this.classList.add(to); } },
    };
  }
  appendChild(node) { node.remove(); node.parentNode = this; this.children.push(node); return node; }
  insertBefore(node, before) { if (!before) return this.appendChild(node); node.remove(); node.parentNode = this; this.children.splice(this.children.indexOf(before), 0, node); return node; }
  prepend(node) { return this.insertBefore(node, this.children[0] || null); }
  before(node) { return this.parentNode.insertBefore(node, this); }
  get nextSibling() { const siblings = this.parentNode?.children || []; return siblings[siblings.indexOf(this) + 1] || null; }
  get firstChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children.at(-1) || null; }
  get childElementCount() { return this.children.length; }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === this.ownerDocument.body; }
  getClientRects() { return this.hidden ? [] : [{}]; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  closest(selector) { let node = this; while (node && node.tagName) { if (node.matches(selector)) return node; node = node.parentNode; } return null; }
  matches(selector) { return selector.split(",").some(raw => { const [tag, ...classes] = raw.trim().split("."); return (!tag || this.tagName === tag.toUpperCase()) && classes.every(name => this.classList.contains(name)); }); }
  removeEventListener() {}
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getAttribute(key) { return this.attributes[key] ?? null; }
  replaceChildren(...nodes) {
    if (this.ownerDocument.activeElement !== this && this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
    for (const child of this.children) child.parentNode = null; this.children = []; this._text = "";
    for (const node of nodes) this.appendChild(node);
  }
  set disabled(value) { this._disabled = value; if (value && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  get disabled() { return this._disabled; }
  set textContent(text) { this.replaceChildren(); this._text = String(text); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(""); }
  set value(value) {
    this._value = String(value);
    if (this.tagName === "OPTION" && this.parentNode?.tagName === "SELECT" && this.parentNode.children[0] === this && !this.parentNode.value) this.parentNode.value = value;
  }
  get value() { return this._value; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  removeAttribute(key) { delete this.attributes[key]; }
  addEventListener(name, action) { this.events.set(name, [...(this.events.get(name) || []), action]); }
  emit(name) { for (const action of this.events.get(name) || []) action({ target: this, preventDefault() {}, stopPropagation() {} }); }
  focus() { this.ownerDocument.activeElement = this; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  querySelectorAll(selector) {
    const matches = node => selector === "[data-focus-key]" ? node.dataset.focusKey !== undefined : node.matches(selector);
    return this.children.flatMap(child => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
}
function documentFixture() {
  const document = { activeElement: null, addEventListener() {}, removeEventListener() {} };
  document.createElement = tag => new Node(tag, document); document.createElementNS = (namespace, tag) => new Node(tag, document);
  document.body = document.createElement("body"); document.activeElement = document.body;
  document.defaultView = { innerWidth: 1200, innerHeight: 800, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, requestAnimationFrame: callback => setImmediate(callback) };
  return document;
}
class Component {
  constructor() { this.children = []; this.cleanups = []; }
  load() { this.loaded = true; }
  unload() { for (const child of [...this.children]) child.unload(); for (const cleanup of this.cleanups) cleanup(); this.cleanups = []; }
  addChild(child) { this.children.push(child); child.load(); return child; }
  removeChild(child) { child.unload(); this.children = this.children.filter(item => item !== child); }
  register(callback) { this.cleanups.push(callback); }
}
const host = {
  Component, MarkdownRenderer: { async render(_app, text, el) { el.textContent = text; } },
  Plugin: class extends Component {}, ItemView: class extends Component { registerDomEvent() {} }, MarkdownView: class {},
  Modal: class { constructor(app) { this.app = app; const doc = documentFixture(); this.contentEl = doc.createElement("div"); this.modalEl = doc.createElement("div"); this.titleEl = doc.createElement("h2"); } },
  MarkdownRenderChild: class extends Component { constructor(container) { super(); this.containerEl = container; } },
  EditorSuggest: class {}, FuzzySuggestModal: class {}, TFile: class {}, Notice: class {}, setIcon() {},
};
const obsidianRoot = path.join(__dirname, "../..");
const boardSandbox = createSandbox(host);
const Board = boardSandbox.require(path.join(obsidianRoot, "orbit-board/src/plugin.js"));
boardSandbox.require(path.join(obsidianRoot, "orbit-core/runtime/i18n.js")).configureI18n(() => "en");
const boardUi = loadLocal(path.join(obsidianRoot, "orbit-board/src/ui.js"), host);
const decisionsSandbox = createSandbox(host);
decisionsSandbox.require(path.join(obsidianRoot, "orbit-decisions/src/plugin.js"));
decisionsSandbox.require(path.join(obsidianRoot, "orbit-core/runtime/i18n.js")).configureI18n(() => "en");
const Decisions = Object.assign({}, ...["dialog/shell.js", "modals.js", "tasks.js"].map(rel => decisionsSandbox.require(path.join(obsidianRoot, "orbit-decisions/src", rel))));
const discussion = loadLocal(path.join(__dirname, "../../orbit-core/comments/discussion.js"), host);
const commentsPlugin = () => ({ api: { version: 1, renderDiscussion: discussion.renderDiscussion, openDiscussion: discussion.openDiscussion, topics: () => [] } });
function renderPerson(parent, login, options = {}) {
  const circle = parent.ownerDocument.createElement(options.onClick ? "button" : "span");
  circle.className = "orbit-person"; circle.dataset.login = login; circle.textContent = login.slice(0, 2);
  if (options.onClick) circle.addEventListener("click", () => options.onClick(login));
  return parent.appendChild(circle);
}
function visibleText(node) {
  if (node.hidden || node.classList.contains("orbit-decisions-sr-only")) return "";
  if (node.tagName === "DETAILS" && !node.open) return visibleText(node.children[0]);
  return [node._text, ...node.children.map(visibleText)].join(" ");
}
function task(id, assignees) {
  return { id, assignees, conflicts: {}, heads: ["revision"], values: {
    title: id, assignee: assignees[0] || "", status: "todo", priority: "none", labels: [], blockedBy: [], rank: 1,
  } };
}
async function boardFixture(t) {
  const snapshot = { available: true, canWrite: true, actor: "alice", reason: "", errors: [], views: [], decisions: [], comments: [],
    members: ["alice", "bob"].map(id => ({ id, values: { label: id }, conflicts: {} })),
    tasks: [task("registered", ["alice"]), task("source-only", ["package-name", "2026"]), task("mixed", ["package-name", "bob"]), task("unassigned", [])],
  };
  const api = { version: 1, renderPerson, getActor: () => "alice", errors: () => [], list: () => [], get: (_kind, id) => snapshot.tasks.find(task => task.id === id), mutate: async (kind, id, patch) => { Object.assign(snapshot.tasks.find(task => task.id === id).values, patch); } };
  const subscribers = new Set();
  const plugin = { app: { plugins: { plugins: { "orbit-identity": { api, settings: { language: "en" } }, "orbit-comments": commentsPlugin() } }, workspace: {} }, drafts: new Map(), snapshot: () => snapshot, provider: () => api, subscribe: callback => { subscribers.add(callback); return () => subscribers.delete(callback); },
    notify: () => { for (const callback of subscribers) callback(); }, readyProvider: async () => api, run: Board.prototype.run, assertActor: Board.prototype.assertActor };
  const view = new Board.OrbitBoardView({}, plugin);
  const doc = documentFixture();
  view.contentEl = doc.body.appendChild(doc.createElement("div"));
  t.after(() => { view.onClose(); view.unload(); });
  await view.onOpen();
  return { view, snapshot };
}

test("Board header: tabs, search and display in row 1, members, filters and progress in row 2, without inferring members from task text", async t => {
  const { view, snapshot } = await boardFixture(t);
  const bar = view.contentEl.querySelectorAll(".orbit-board-bar")[0], sub = view.contentEl.querySelectorAll(".orbit-board-sub")[0];
  assert.ok(bar.contains(view.search)); assert.ok(bar.contains(view.tabs.get("tasks")));
  assert.ok(sub.contains(view.memberBar)); assert.ok(sub.contains(view.progress));
  assert.equal(view.contentEl.ownerDocument.body.querySelectorAll(".orbit-ui-popover").length, 0);
  assert.deepEqual(boardUi.memberEntries(snapshot).map(([id]) => id), ["alice", "bob"]);
  assert.deepEqual(view.memberBar.querySelectorAll(".orbit-person").map(node => node.dataset.login), ["alice", "bob"]);
  assert.equal(view.board.querySelectorAll(".orbit-person").some(node => ["package-name", "2026"].includes(node.dataset.login)), false);
  const circle = view.memberBar.querySelectorAll(".orbit-person")[0]; circle.focus(); circle.emit("click");
  assert.equal(view.state.filters.assignee, "alice");
  assert.equal(view.contentEl.ownerDocument.activeElement.dataset.member, "alice");
  assert.equal(view.contentEl.ownerDocument.activeElement.attributes["aria-pressed"], "true");
});

test("Unregistered references remain visible in assignee grouping without becoming assignment destinations", async t => {
  const { view, snapshot } = await boardFixture(t); const before = JSON.stringify(snapshot.tasks);
  view.state.groupBy = "assignee"; view.state.filters.assignee = ""; view.renderData();
  assert.deepEqual([...new Set(view.board.querySelectorAll(".orbit-board-task-row").map(node => node.dataset.taskId))].sort(), snapshot.tasks.map(record => record.id).sort());
  assert.equal(view.groupEntries(snapshot, true).some(([id]) => id === "@unregistered"), true);
  assert.equal(view.groupEntries(snapshot).some(([id]) => id === "@unregistered"), false);
  const other = view.board.querySelectorAll(".orbit-ui-group").find(node => node.dataset.group === "@unregistered");
  assert.equal(other.querySelectorAll(".orbit-ui-group-actions").length, 0);
  await assert.rejects(view.move("source-only", "@unregistered", null, ["revision"]), /display group/);
  assert.equal(JSON.stringify(snapshot.tasks), before);
});

test("A status changed in place keeps keyboard focus on the task's status control after the list is drawn again", async t => {
  const { view, snapshot } = await boardFixture(t);
  const control = view.board.querySelectorAll("button").find(node => node.dataset.focusKey === "registered-status");
  control.focus();
  await view.editTask(snapshot.tasks.find(task => task.id === "registered"), { status: "done" }, control, "Change status");
  const focused = view.contentEl.ownerDocument.activeElement;
  assert.equal(focused.dataset.focusKey, "registered-status");
  assert.equal(snapshot.tasks.find(task => task.id === "registered").values.status, "done");
  assert.equal(focused.closest(".orbit-ui-group").dataset.key, "done");
});

test("Duplicate task titles get human-readable context and stable disambiguation, never UUID labels", () => {
  const tasks = [
    { source: { path: "Notes/Review.md", line: 3 } },
    { source: { path: "Notes/Review.md", line: 9 } },
    {}, {},
  ].map(extra => ({ id: newId(), values: { title: "Review proposal", project: "Launch" }, conflicts: {}, ...extra }));
  tasks.push({ id: newId(), values: { title: "Review proposal — Launch (1)" }, conflicts: {} });
  const entries = Decisions.tasksFor({ list: () => tasks });
  assert.equal(new Set(entries.map(task => task.title)).size, 5);
  assert.ok(entries.some(task => task.title.includes("Notes/Review.md:4")));
  assert.ok(entries.some(task => task.title.includes("Notes/Review.md:10")));
  for (const entry of entries) assert.equal(entry.title.includes(entry.id), false);
  assert.deepEqual(entries, Decisions.tasksFor({ list: () => [...tasks].reverse() }));
});

function decisionFixture(t) {
  const id = newId();
  const record = { id, kind: "decision", heads: ["revision"], conflicts: {}, values: { owner: "alice", title: "Which approach?", status: "open",
    options: [{ id: "a", label: "First approach" }, { id: "b", label: "Second approach" }], allowOther: true, mode: "single", eligible: [], quorum: 1, closesAt: "", outcome: "", rationale: "", taskId: "" } };
  const ballot = { id: `${id}--bob`, conflicts: {}, history: [], values: { owner: "bob", decisionId: id, choices: ["a"], otherText: "", withdrawn: false } };
  const api = { version: 1, workspace: { version: 1 }, getActor: () => "alice", refresh: async () => {}, errors: () => [], renderPerson,
    get: (kind, key) => kind === "decision" && key === id ? record : null,
    list: kind => kind === "ballot" ? [ballot] : [], mutate: () => { throw new Error("Rendering must not write"); } };
  const app = { workspace: { on: () => ({}), offref() {} }, plugins: { plugins: { "orbit-identity": { api, settings: { language: "en" } }, "orbit-comments": commentsPlugin() } } };
  const plugin = { app, active: true, modals: new Set(), guard: action => action() };
  const child = new Decisions.DecisionRenderChild(documentFixture().createElement("div"), plugin, id);
  t.after(() => child.unload());
  child.alive = true; child.buildShell(); child.refresh();
  return { child, record, api, plugin };
}

test("Decision essentials stay visible; properties sit beside them, the tie choice and context editor wait and references stay collapsed, without IDs", async t => {
  const { child, record } = decisionFixture(t);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(child.bannerEl.hidden, true);
  assert.equal(child.advanced.open, false);
  assert.equal(child.sideEl.contains(child.factsEl), true);
  for (const control of [child.referenceButton, child.resolveCheck]) assert.equal(child.advanced.contains(control), true);
  assert.equal(child.ownerEl.hidden, true);
  assert.equal(child.contextEditor.hidden, true); assert.equal(child.rationaleInput.created, false);
  assert.equal(child.statusEl.textContent, "Voting");
  const text = visibleText(child.root);
  for (const required of ["Which approach?", "First approach", "Second approach", "1 voted", "You have not voted yet."]) assert.ok(text.includes(required), required);
  for (const noise of [record.id, "No outcome recorded", "No counted voters", "Owner controls", "Selections are never"]) assert.equal(text.includes(noise), false, noise);
  assert.deepEqual(child.optionElements.get("a").voters.children.map(node => node.dataset.login), ["bob"]);
  assert.equal(child.optionElements.get("b").voters.hidden, true);
  assert.equal(child.outcomeEl.hidden, true);
});

test("Opening Advanced and refreshing preserves ballot text and owner drafts", t => {
  const { child } = decisionFixture(t);
  child.optionElements.get("other").control.emit("click");
  const type = (field, text) => { field.editor.input.value = text; field.editor.input.emit("input"); };
  type(child.otherInput, "A written alternative");
  const input = child.otherInput;
  child.advanced.open = true;
  child.editContext(true);
  type(child.rationaleInput, "Draft rationale");
  child.refresh();
  assert.equal(child.advanced.open, true);
  assert.equal(child.otherInput, input);
  assert.equal(child.otherInput.value, "A written alternative");
  assert.equal(child.rationaleInput.value, "Draft rationale");
  assert.equal(child.draft.dirty, true); assert.equal(child.mine.context.dirty, true);
  child.advanced.open = false; child.refresh();
  assert.equal(child.advanced.open, false);
  assert.equal(child.otherInput.value, "A written alternative");
});

test("Decision read failures disable Advanced writes while leaving refresh and copying available", t => {
  const { child, api } = decisionFixture(t); const get = api.get;
  api.get = () => { throw new Error("Read failed"); }; child.refresh();
  assert.equal(child.bannerEl.hidden, false); assert.equal(child.statusEl.dataset.state, "unavailable");
  for (const control of [child.saveButton, child.closeButton, child.rationaleInput, child.contextSave]) assert.equal(control.disabled, true);
  assert.equal(child.refreshButton.disabled, false); assert.equal(child.referenceButton.disabled, false);
  api.get = get; child.refresh();
  assert.equal(child.bannerEl.hidden, true); assert.equal(child.closeButton.disabled, false);
});

test("Outcome application shows the option label instead of its internal ID", async t => {
  const { plugin, api, record } = decisionFixture(t); const get = api.get;
  record.values.status = "closed"; record.values.outcome = "a"; record.values.taskId = newId();
  api.get = (kind, id) => kind === "task" ? { values: { title: "Linked task", status: "todo" } } : get(kind, id);
  const modal = new Decisions.ApplyOutcomeModal(plugin, record.id); modal.onOpen();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(modal.contentEl.querySelectorAll("strong")[0].textContent, "Outcome");
  assert.ok(visibleText(modal.contentEl).includes("First approach"));
  assert.equal(visibleText(modal.contentEl).includes(record.id), false);
});

test("decision modal keeps comments inline under the decision card instead of a separate panel", t => {
  const { plugin, record } = decisionFixture(t); const modal = new Decisions.DecisionModal(plugin, record.id);
  plugin.openDiscussion = () => assert.fail("Decision comments must not open a separate panel");
  modal.onOpen(); modal.child.alive = true; modal.child.buildShell();
  assert.equal(modal.child.openAdjacentDiscussion, undefined);
  assert.equal(modal.contentEl.contains(modal.child.discussionEl), true);
  modal.onClose(); assert.equal(plugin.modals.has(modal), false);
});

test("Decision creation shows the question and option rows; every other setting stays under More settings", t => {
  const { plugin } = decisionFixture(t);
  const modal = new Decisions.CreateDecisionModal(plugin, null, "alice", { title: "New question?", draft: true });
  modal.onOpen();
  const advanced = modal.contentEl.querySelectorAll("details")[0];
  assert.equal(advanced.open, false);
  for (const control of [modal.titleInput, ...modal.rows]) assert.equal(advanced.contains(control), false);
  for (const control of [modal.modeInput, modal.deadlineInput, modal.priorityInput, modal.otherInput, modal.quorumInput, modal.taskBox, modal.permissionInput]) assert.equal(advanced.contains(control), true);
  assert.equal(modal.rationaleInput.created, false);
  advanced.open = true; advanced.emit("toggle");
  assert.equal(advanced.contains(modal.rationaleInput.el), true);
  assert.equal(modal.definition().status, "draft");
  assert.deepEqual(modal.definition().options.map(item => item.id), ["yes", "no"]);
});
