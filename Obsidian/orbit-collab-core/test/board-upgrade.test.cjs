"use strict";

// Offline DOM/API fixtures only. They do not establish native Obsidian rendering.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { loadLocal } = require("./load.cjs");
const { newId } = require("../core");

// Selectors this stand-in understands: .class (several joined: .a.b), tag, tag.class, [data-focus-key] and lists of them.
function matchesSelector(node, selector) {
  return selector.split(",").some(raw => {
    const part = raw.trim();
    if (part === "[data-focus-key]") return node.dataset.focusKey !== undefined;
    const [tag, ...classes] = part.split(".");
    return (!tag || node.tagName === tag.toUpperCase()) && classes.every(name => node.classList.contains(name));
  });
}
class Node {
  constructor(tag, document) {
    this.tagName = tag.toUpperCase(); this.ownerDocument = document; this.children = []; this.dataset = {}; this.attributes = {}; this.events = new Map();
    this.className = ""; this.hidden = false; this.open = false; this._text = ""; this._value = ""; this.scrollTop = this.scrollLeft = 0;
    this.style = { values: {}, setProperty(name, value) { this.values[name] = value; }, getPropertyValue(name) { return this.values[name] || ""; } };
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" "); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(value => !names.includes(value)).join(" "); },
      toggle: (name, enabled) => (enabled ?? !this.classList.contains(name)) ? this.classList.add(name) : this.classList.remove(name),
      replace: (from, to) => { if (this.classList.contains(from)) { this.classList.remove(from); this.classList.add(to); } },
    };
  }
  appendChild(node) { node.remove(); node.parentNode = this; this.children.push(node); return node; }
  insertBefore(node, before) {
    if (!before) return this.appendChild(node);
    node.remove(); node.parentNode = this; this.children.splice(this.children.indexOf(before), 0, node); return node;
  }
  prepend(node) { return this.insertBefore(node, this.children[0] || null); }
  after(node) { const parent = this.parentNode, next = this.nextSibling; return next ? parent.insertBefore(node, next) : parent.appendChild(node); }
  before(node) { return this.parentNode.insertBefore(node, this); }
  get nextSibling() { const siblings = this.parentNode?.children || []; return siblings[siblings.indexOf(this) + 1] || null; }
  get firstChild() { return this.children[0] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children.at(-1) || null; }
  get childElementCount() { return this.children.length; }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === this.ownerDocument.body; }
  remove() {
    if (!this.parentNode) return;
    if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.parentNode.children = this.parentNode.children.filter(node => node !== this); this.parentNode = null;
  }
  replaceChildren(...nodes) { for (const child of [...this.children]) child.remove(); this._text = ""; for (const node of nodes) this.appendChild(node); }
  set textContent(text) { this.replaceChildren(); this._text = String(text); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(""); }
  set value(value) { this._value = String(value); }
  get value() { return this._value; }
  set disabled(value) { this._disabled = value; if (value && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  get disabled() { return this._disabled; }
  get options() { return this.children; }
  get selectedOptions() { return this.children.filter(child => child.selected); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return Object.hasOwn(this.attributes, key) ? this.attributes[key] : null; }
  removeAttribute(key) { delete this.attributes[key]; }
  addEventListener(name, callback) { this.events.set(name, [...(this.events.get(name) || []), callback]); }
  removeEventListener(name, callback) { this.events.set(name, (this.events.get(name) || []).filter(item => item !== callback)); }
  emit(name) { for (const callback of this.events.get(name) || []) callback({ target: this, preventDefault() {}, stopPropagation() {} }); }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  getClientRects() { return this.isConnected && !this.hidden ? [{}] : []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  setSelectionRange(start, end, direction) { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  closest(selector) { let node = this; while (node && node.tagName) { if (matchesSelector(node, selector)) return node; node = node.parentNode; } return null; }
  matches(selector) { return matchesSelector(this, selector); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(matchesSelector(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
}
function documentFixture() {
  const document = { activeElement: null, addEventListener() {}, removeEventListener() {} };
  document.createElement = tag => new Node(tag, document); document.createElementNS = (namespace, tag) => new Node(tag, document);
  document.body = document.createElement("body"); document.activeElement = document.body;
  document.defaultView = { innerWidth: 1200, innerHeight: 800, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout,
    requestAnimationFrame: callback => setImmediate(callback), getComputedStyle: () => ({ getPropertyValue: () => "", rowGap: "0" }) };
  return document;
}
class Component {
  constructor() { this.children = new Set(); this.cleanups = []; this.loaded = false; }
  load() { this.loaded = true; for (const child of this.children) child.load(); }
  addChild(child) { this.children.add(child); if (this.loaded) child.load(); return child; }
  removeChild(child) { child.unload(); this.children.delete(child); }
  register(callback) { this.cleanups.push(callback); }
  registerDomEvent() {}
  unload() { for (const child of this.children) child.unload(); for (const cleanup of this.cleanups.splice(0)) cleanup(); this.children.clear(); this.loaded = false; }
}
const markdown = [], notices = [];
const host = {
  Component,
  Plugin: class extends Component {
    registerView(type, create) { this.createView = create; }
    registerEvent(ref) { this.register(() => this.app.workspace.offref(ref)); } addRibbonIcon() {} addCommand() {}
    registerObsidianProtocolHandler(name, callback) { this.protocol = callback; }
  },
  ItemView: class extends Component {},
  Modal: class { constructor(app) { this.app = app; this.contentEl = app.document.createElement("div"); this.modalEl = app.document.createElement("div"); } open() { this.onOpen(); } close() { this.onClose(); } },
  Notice: class { constructor(message) { notices.push(message); } },
  // Records the last menu's entries so a test can choose one; nothing is shown.
  Menu: class {
    constructor() { this.items = []; host.Menu.last = this; }
    addItem(build) {
      const item = { setTitle(value) { this.title = value; return this; }, setIcon(value) { this.icon = value; return this; }, setWarning(value) { this.warning = value; return this; },
        setDisabled(value) { this.disabled = value; return this; }, setChecked() { return this; }, onClick(callback) { this.click = callback; return this; } };
      build(item); this.items.push(item); return this;
    }
    addSeparator() { return this; } showAtPosition() {} showAtMouseEvent() {}
  },
  TFile: class {}, MarkdownView: class {},
  // Like Obsidian's: the element's content becomes the icon (an svg element that names it).
  setIcon(node, icon) { node.replaceChildren(); const svg = node.ownerDocument.createElement("svg"); svg.dataset.icon = icon; node.appendChild(svg); node.dataset.icon = icon; },
  MarkdownRenderer: { render(app, text, target, sourcePath, owner) { assert.ok(owner instanceof Component); assert.ok(owner.loaded); markdown.push({ text, sourcePath, owner }); target.textContent = text; return Promise.resolve(); } },
};
const Board = loadLocal(path.join(__dirname, "../../orbit-board/src/plugin.js"), host, {
  append: "\nmodule.exports.test = { OrbitBoardView, TaskEditorModal, TaskDetailModal, hierarchy, recordEntries, fieldValue, configureI18n, t };",
});
// Board renders every thread through the Orbit Comments API; the shared modules stand in for that plugin.
const discussion = loadLocal(path.join(__dirname, "../discussion.js"), host);
const { discussionTopics } = require("../comments");
Board.test.renderDiscussion = discussion.renderDiscussion;
function task(title, status = "todo", extra = {}) {
  const id = newId();
  return { id, kind: "task", heads: [newId()], conflicts: {}, assignees: ["alice"], values: {
    title, owner: "alice", status, priority: "none", assignee: "alice", rank: 1024, parentId: "", permission: "team", labels: [], blockedBy: [], ...extra,
  } };
}
function comment(topic, text, extra = {}) {
  return { id: newId(), kind: "comment", heads: [newId()], conflicts: {}, values: { owner: "alice", taskId: topic, decisionId: "", parentId: "", text, deleted: false, ...extra } };
}
function decision(title, status, priority = "none") {
  return { ...task(title), kind: "decision", values: { title, owner: "alice", eligible: ["bob"], status, priority } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
async function fixture({ tasks = [task("**Plan** $x^2$")], decisions = [], comments = [], language = "en" } = {}) {
  let actor = "alice", errors = [];
  const data = { task: tasks, decision: decisions, comment: comments, view: [], member: [] }, writes = [], events = new Map();
  const api = {
    version: 1, getActor: () => actor, errors: () => errors,
    getMembers: () => ["alice", "bob"].map(id => ({ id, label: id })),
    list: kind => data[kind] || [], get: (kind, id) => data[kind]?.find(record => record.id === id), refresh: async () => {},
    renderPerson: (parent, login, options = {}) => {
      const node = parent.ownerDocument.createElement(options.onClick ? "button" : "span"); node.className = "orbit-person"; node.textContent = login || "Unassigned";
      if (options.onClick) node.addEventListener("click", options.onClick); return parent.appendChild(node);
    },
    mutate: async (kind, id, patch, options = {}) => {
      const current = api.get(kind, id);
      if (options.expectedHeads) assert.deepEqual(options.expectedHeads, current?.heads);
      writes.push({ kind, id, patch, options });
      if (current) { Object.assign(current.values, patch); current.heads = [newId()]; current.conflicts = {}; }
      else data[kind].push({ id, kind, values: { owner: actor, ...patch }, heads: [newId()], conflicts: {} });
    },
    workspace: { version: 1, diagnostics: [], scan: async () => {}, openSource: async () => {},
      promote: async id => { writes.push({ promote: id }); },
      updateDocument: async (path, patch, hash) => { writes.push({ path, patch, hash }); },
    },
  };
  const commentsApi = { version: 1, renderDiscussion: discussion.renderDiscussion, openDiscussion: discussion.openDiscussion,
    topics: filters => discussionTopics({ tasks: api.list("task"), decisions: api.list("decision"), comments: api.list("comment"), actor: api.getActor(), members: api.getMembers(),
      location: id => api.comments?.location?.(id) || { status: "detached" }, archived: (kind, id) => Boolean(api.comments?.archived?.(kind, id)) }, filters) };
  const app = { document: documentFixture(), plugins: { plugins: { "orbit-identity": { api, settings: { language } }, "orbit-comments": { api: commentsApi } } }, vault: { getName: () => "Test vault" }, workspace: {
    on(name, callback) { const ref = { name, callback }; if (!events.has(name)) events.set(name, new Set()); events.get(name).add(ref); return ref; },
    offref(ref) { events.get(ref.name)?.delete(ref); },
    trigger(name) { for (const ref of [...(events.get(name) || [])]) ref.callback(); },
    getLeavesOfType: () => [], revealLeaf: async () => {}, detachLeavesOfType() {},
  } };
  const plugin = new Board(); plugin.app = app; plugin.load(); await plugin.onload();
  const view = new Board.test.OrbitBoardView({}, plugin); view.contentEl = app.document.body.appendChild(app.document.createElement("div")); view.load(); await view.onOpen();
  app.workspace.getLeavesOfType = () => [{ view }];
  plugin.notifySoon?.flush(); // Redraws are batched per frame (0.1.0): the fixture starts from the settled view.
  const cleanup = () => { view.onClose(); view.unload(); plugin.unload(); };
  return { app, plugin, view, data, api, writes, events, cleanup, as: value => { actor = value; }, errors: value => { errors = value; } };
}
// A button by its icon: one setIcon drew into, or one whose icon the kit moved into it.
function icon(root, name) { return root.querySelectorAll("button").find(node => node.dataset.icon === name || node.children.some(child => child.tagName === "SVG" && child.dataset.icon === name)); }
function allText(root) { return [root.textContent, ...root.querySelectorAll("button,select,option").map(node => `${node.title || ""} ${node.attributes["aria-label"] || ""}`)].join(" "); }
// Folding groups (the kit's) build their rows when first opened; opens every folded one.
function openGroups(view) { for (const group of view.board.querySelectorAll(".orbit-ui-group")) if (!group.classList.contains("is-open")) group.querySelectorAll(".orbit-ui-group-toggle")[0].emit("click"); }

// Every test uses synthetic records. None writes notes, bundles, or installed files.
test("the task list groups by status as Display says, rows edit in place and the board layout keeps its columns", async () => {
  const f = await fixture({ tasks: [task("**Plan** $x^2$"), task("Shipped", "done"), task("Dropped", "canceled"), task("Someday", "backlog")] });
  const groups = () => f.view.board.querySelectorAll(".orbit-ui-group").map(group => group.dataset.key);
  // Done shows and canceled hides until Display says otherwise (this device's choice).
  assert.deepEqual(groups(), ["backlog", "todo", "done"]);
  f.view.setOpt("showCanceled", true, "tasks"); f.view.setOpt("showDone", false, "tasks"); f.view.renderData();
  assert.deepEqual(groups(), ["backlog", "todo", "canceled"]);
  assert.deepEqual([...f.view.tabs.keys()], ["tasks", "mentions", "reviews", "decisions", "posts"]);
  const row = f.view.board.querySelectorAll(".orbit-board-task-row").find(node => node.dataset.taskId === f.data.task[0].id);
  // Titles are plain text in rows; the thread toggle and the menu are there, no move buttons.
  assert.equal(row.querySelectorAll(".orbit-board-title")[0].textContent, "Plan $x^2$");
  for (const name of ["more-horizontal", "message-square"]) assert.ok(icon(row, name), name);
  for (const name of ["arrow-up-right", "move", "pencil"]) assert.equal(icon(row, name), undefined, name);
  // Priority in place: a popover of choices; choosing one writes the task and the row shows it without a full redraw.
  const priority = row.querySelectorAll(".orbit-board-cell-edit").find(node => node.dataset.focusKey === `${f.data.task[0].id}-priority`);
  priority.emit("click");
  const high = f.app.document.body.querySelectorAll(".orbit-ui-pop-row").find(node => node.textContent === "High"); high.emit("click"); await tick(); await tick();
  assert.deepEqual(f.writes.map(write => write.patch), [{ priority: "high" }]);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row").find(node => node.dataset.taskId === f.data.task[0].id), row);
  assert.equal(row.dataset.priority, "high");
  // The board layout: one column per group (empty ones too, so a card can be dropped there), compact cards.
  f.view.setLayout("board");
  assert.deepEqual(f.view.board.querySelectorAll(".orbit-board-lane").map(lane => lane.querySelectorAll("h3")[0].textContent), ["Backlog", "Todo", "In progress", "In review", "Canceled"]);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-card").length, 3);
  assert.equal(allText(f.view.contentEl).includes(f.data.task[0].id), false); f.cleanup();
});

test("hierarchy orders parents before children without dropping orphans, other-status parents or cycles", () => {
  const parent = task("Parent"), child = task("Child", "todo", { parentId: parent.id }), orphan = task("Orphan", "todo", { parentId: newId() });
  const a = task("Cycle A"), b = task("Cycle B", "todo", { parentId: a.id }); a.values.parentId = b.id;
  const result = Board.test.hierarchy([child, orphan, parent, a, b]);
  assert.equal(result.length, 5); assert.ok(result.findIndex(item => item.record === parent) < result.findIndex(item => item.record === child));
  assert.equal(result.find(item => item.record === child).depth, 1);
  assert.equal(Board.test.hierarchy([child])[0].depth, 0);
});

test("mentions list a plain row per block under its document, nested by depth; converting uses the provider", async () => {
  const mention = task("First line"); mention.nativeKind = "mention";
  mention.source = { path: "Notes/Design.md", line: 4, depth: 2, text: "## @alice Proposal\n\nFull paragraph with $x$.\n\n- Parent\n  - Nested **detail**", documentHash: "a".repeat(64) };
  const f = await fixture({ tasks: [mention] }); f.view.mode = "mentions"; f.view.renderData();
  assert.equal(f.view.board.querySelectorAll(".orbit-board-lane").length, 0);
  // A folded group builds its rows when it first opens.
  assert.equal(f.view.board.querySelectorAll(".orbit-board-mention").length, 0);
  openGroups(f.view);
  const row = f.view.board.querySelectorAll(".orbit-board-mention")[0]; assert.equal(row.style.values["--orbit-board-depth"], "2");
  assert.equal(row.querySelectorAll(".orbit-board-title")[0].textContent, "@alice Proposal");
  assert.ok(row.textContent.includes("Full paragraph with $x$. Parent Nested detail"));
  // Converting opens the "Convert to task" dialog; creating from it promotes through the provider.
  icon(row, "list-plus").emit("click"); await tick(); assert.deepEqual(f.writes, []);
  [...f.plugin.modals].at(-1).form.emit("submit"); await tick(); await tick(); assert.deepEqual(f.writes, [{ promote: mention.id }]);
  assert.equal(mention.source.text.includes("Nested **detail**"), true);
  f.cleanup();
});

test("decisions list Active and Closed groups of rows with their state, title, voters and the priority of running votes", async () => {
  const records = [decision("Draft", "draft"), decision("Open", "open", "urgent"), decision("Closed", "closed", "high")];
  // All members: "Related to me" leaves out the open vote, which only bob may answer.
  const f = await fixture({ decisions: records }); f.view.mode = "decisions"; f.view.state.filters.assignee = ""; f.view.renderData();
  const groups = f.view.board.querySelectorAll(".orbit-ui-group");
  assert.deepEqual(groups.map(group => group.dataset.group), ["active", "closed"]);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-lane").length, 0);
  assert.deepEqual(groups.map(group => group.querySelectorAll(".orbit-board-decision").length), [2, 1]);
  const rows = f.view.board.querySelectorAll(".orbit-board-decision"); assert.deepEqual(rows.map(row => row.dataset.priority), ["urgent", "none", "none"]);
  assert.deepEqual(rows.map(row => row.querySelectorAll(".orbit-board-kind")[0].attributes["aria-label"]), ["Voting", "Draft", "Closed"]);
  for (const row of rows) {
    assert.equal(row.querySelectorAll(".orbit-board-title").length, 1);
    assert.equal(row.querySelectorAll(".orbit-ui-avatars").length, 1);
  }
  f.cleanup();
});

test("inline drafts, reply parent, selection, focus and renderer lifecycle survive poll refresh", async () => {
  const item = task("Commented task"), root = comment(item.id, "Existing comment");
  item.source = { managed: true, path: "Notes/Personal.md", text: "Full task" };
  const f = await fixture({ tasks: [item], comments: [root] });
  const card = f.view.board.querySelectorAll(".orbit-board-task-row")[0]; icon(card, "message-square").emit("click");
  icon(card, "reply").emit("click");
  const editor = card.querySelectorAll(".orbit-discussion-input")[0]; editor.value = "**draft** $\\alpha$"; editor.emit("input"); editor.focus(); editor.setSelectionRange(2, 7, "forward");
  const oldOwner = f.view.cardsOwner, count = f.view.children.size;
  // notify() batches per frame (0.1.0); notifyNow() is the refresh it runs. Data changes that leave the list as it
  // was keep its rows: no full redraw, so the renderer owner and the row stay.
  for (let i = 0; i < 5; i++) { f.app.workspace.trigger("orbit-workspace:changed"); f.plugin.notifyNow(); }
  assert.equal(f.app.document.activeElement, editor); assert.deepEqual([editor.selectionStart, editor.selectionEnd], [2, 7]);
  assert.equal(f.view.children.size, count); assert.equal(oldOwner.loaded, true); assert.equal(f.view.board.querySelectorAll(".orbit-board-task-row")[0], card);
  assert.deepEqual(f.plugin.drafts.get(`task:${item.id}`).parentId, root.id);
  assert.ok(markdown.some(call => call.text === editor.value && call.sourcePath === "Notes/Personal.md"));
  const post = f.view.board.querySelectorAll("button").find(node => node.textContent === "Send"); post.emit("click"); await tick();
  const write = f.writes.find(write => write.kind === "comment"); assert.deepEqual(write.patch, { taskId: item.id, decisionId: "", parentId: root.id, text: "**draft** $\\alpha$", deleted: false });
  assert.equal(editor.value, ""); f.cleanup();
  assert.equal([...f.events.values()].reduce((n, refs) => n + refs.size, 0), 0);
});

test("shared discussion keeps a deleted comment with live replies as a placeholder, nests its replies and guards cycles", async () => {
  const item = task("Topic"), removed = comment(item.id, "Never render this deleted body", { deleted: true });
  const child = comment(item.id, "Visible reply", { parentId: removed.id, owner: "bob" });
  const a = comment(item.id, "Cycle A"), b = comment(item.id, "Cycle B", { parentId: a.id }); a.values.parentId = b.id;
  const f = await fixture({ tasks: [item], comments: [removed, child, a, b] });
  // The deleted comment stays in place as a muted placeholder (no body); its live reply keeps its depth under it.
  const rows = f.view.board.querySelectorAll(".orbit-discussion-comment"); assert.equal(rows.length, 4);
  assert.ok(rows[0].classList.contains("is-placeholder")); assert.ok(rows[0].textContent.includes("This comment was deleted")); assert.equal(rows[0].style.values["--discussion-depth"], 0);
  assert.ok(rows[1].textContent.includes("Visible reply")); assert.equal(rows[1].style.values["--discussion-depth"], 1);
  assert.equal(rows[1].querySelectorAll("button").some(node => node.dataset.icon === "pencil"), false);
  assert.equal(rows[3].style.values["--discussion-depth"], 1);
  assert.equal(f.view.board.textContent.includes("Never render this deleted body"), false);
  assert.equal(f.view.board.textContent.includes("Visible reply"), true); f.cleanup();
});

test("discussion rejects missing/conflicted topics, stale own edits, actor switches and provider replacement", async () => {
  const item = task("Topic"), own = comment(item.id, "Saved text");
  const f = await fixture({ tasks: [item], comments: [own] });
  let card = f.view.board.querySelectorAll(".orbit-board-task-row")[0]; icon(card, "message-square").emit("click");
  icon(card.querySelectorAll(".orbit-discussion-comment")[0], "pencil").emit("click");
  const edit = card.querySelectorAll(".orbit-discussion-edit")[0], input = edit.querySelectorAll("textarea")[0]; input.value = "My edit"; input.emit("input");
  own.heads = [newId()]; edit.querySelectorAll("button").find(node => node.textContent === "Save comment").emit("click"); await tick(); assert.equal(f.writes.length, 0);
  const draft = f.plugin.drafts.get(`task:${item.id}`); assert.equal(draft.editText, "My edit");
  draft.editId = ""; f.plugin.notifyNow(); card = f.view.board.querySelectorAll(".orbit-board-task-row")[0];
  // The composer is built on first use: the thread's start control opens it.
  card.querySelectorAll(".orbit-discussion-start")[0].emit("click");
  const composer = card.querySelectorAll(".orbit-discussion-editor")[0].querySelectorAll("textarea")[0]; composer.value = "Keep this draft"; composer.emit("input");
  const submit = () => f.view.board.querySelectorAll("button").find(node => node.textContent === "Send").emit("click");
  f.api.refresh = async () => { f.as("bob"); }; submit(); await tick(); assert.equal(f.writes.length, 0);
  f.as("alice"); f.api.refresh = async () => { f.app.plugins.plugins["orbit-identity"].api = { ...f.api }; }; submit(); await tick(); assert.equal(f.writes.length, 0);
  f.app.plugins.plugins["orbit-identity"].api = f.api; f.api.refresh = async () => {}; item.conflicts.title = [{ value: "Other" }]; submit(); await tick(); assert.equal(f.writes.length, 0);
  f.data.task.length = 0; submit(); await tick(); assert.equal(f.writes.length, 0); assert.equal(draft.text, "Keep this draft"); f.cleanup();
});

test("own comments edit with reviewed heads and are deleted for good after a two-step confirm, replies included", async () => {
  const item = task("Topic"), own = comment(item.id, "Before"), child = comment(item.id, "Child", { parentId: own.id, owner: "bob" });
  const f = await fixture({ tasks: [item], comments: [own, child] }), purged = [];
  f.api.purge = async (kind, id, options) => { purged.push([kind, id, options]); f.data.comment.length = 0; return [`comment/${own.id}`, `comment/${child.id}`]; };
  const firstHeads = [...own.heads];
  const row = () => f.view.board.querySelectorAll(".orbit-discussion-comment")[0];
  icon(row(), "pencil").emit("click");
  let editor = row().querySelectorAll(".orbit-discussion-edit")[0]; const input = editor.querySelectorAll("textarea")[0];
  input.value = "After $x$"; input.emit("input"); editor.querySelectorAll("button").find(node => node.textContent === "Save comment").emit("click"); await tick();
  assert.deepEqual(f.writes[0].options.expectedHeads, firstHeads); assert.equal(own.values.text, "After $x$");
  // The owner's ⋯ offers Delete (soft) and Delete permanently; the latter first asks inline and says what goes with it.
  icon(row(), "more-horizontal").emit("click");
  const menu = host.Menu.last; assert.deepEqual(menu.items.map(item => item.title), ["Delete", "Delete permanently"]);
  menu.items.find(item => item.title === "Delete permanently").click(); await tick();
  const confirm = row().querySelectorAll(".orbit-discussion-confirm")[0];
  assert.equal(purged.length, 0); assert.match(confirm.textContent, /and its reply\?/);
  confirm.querySelectorAll("button").find(node => node.textContent === "Delete permanently").emit("click"); await tick();
  assert.deepEqual(purged, [["comment", own.id, { expectedHeads: own.heads }]]); assert.equal(f.writes.length, 1);
  assert.equal(f.view.board.querySelectorAll(".orbit-discussion-comment").length, 0);
  assert.equal(f.view.board.textContent.includes("After $x$"), false); assert.equal(f.view.board.textContent.includes("Child"), false); f.cleanup();
});

test("late async Markdown previews cannot append into a newer draft preview", async () => {
  const f = await fixture(); const renderer = host.MarkdownRenderer.render, pending = [];
  try {
    host.MarkdownRenderer.render = (app, text, target, sourcePath, owner) => new Promise(resolve => pending.push({ text, target, owner, resolve }));
    const card = f.view.board.querySelectorAll(".orbit-board-task-row")[0];
    [...f.view.discussions.values()][0].cleanup.compose(); // The composer is built on first use.
    const input = card.querySelectorAll("textarea")[0];
    input.value = "Older draft"; input.emit("input"); input.value = "Newer draft"; input.emit("input");
    await new Promise(resolve => setTimeout(resolve, 200)); // The fallback preview is debounced (~150 ms).
    assert.equal(pending[0].owner.loaded, false);
    pending[1].target.textContent = pending[1].text; pending[1].resolve();
    pending[0].target.textContent = pending[0].text; pending[0].resolve(); await tick();
    const preview = card.querySelectorAll(".orbit-discussion-preview")[0];
    assert.equal(preview.textContent, "Newer draft");
  } finally { host.MarkdownRenderer.render = renderer; f.cleanup(); }
});

test("discussion cleanup is idempotent and draft text survives remount", async () => {
  const f = await fixture(); const owner = new Component(); owner.load();
  const parent = f.app.document.createElement("div"), drafts = new Map();
  const args = { app: f.app, owner, topicKind: "task", topicId: f.data.task[0].id, sourcePath: "Notes/Topic.md", drafts };
  let cleanup = Board.test.renderDiscussion(parent, args); cleanup.compose(); // The composer is built on first use.
  const input = parent.querySelectorAll("textarea")[0]; input.value = "Keep across mounts"; input.emit("input");
  cleanup(); cleanup(); assert.equal(owner.children.size, 0); assert.equal(parent.children.length, 0);
  cleanup = Board.test.renderDiscussion(parent, args); assert.equal(parent.querySelectorAll("textarea")[0].value, "Keep across mounts");
  cleanup(); owner.unload(); f.cleanup();
});

test("decision discussions write decisionId and posts group by actual topic, including member comments", async () => {
  const first = task("Same title"), second = task("Same title"), chosen = decision("Decision", "open");
  first.assignees = ["alice"]; second.assignees = ["bob"];
  const f = await fixture({ tasks: [first, second], decisions: [chosen], comments: [comment(first.id, "Bob contributes", { owner: "bob" }), comment(second.id, "Second topic"), comment("", "Decision thread", { decisionId: chosen.id })] });
  f.view.mode = "posts"; f.view.state.filters.assignee = "bob"; f.view.renderData(); openGroups(f.view);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-thread").length, 3);
  const decisionThread = f.view.board.querySelectorAll(".orbit-board-thread")[2];
  // The row's write button builds the composer on first use.
  icon(decisionThread, "message-square-plus").emit("click"); await tick();
  const input = decisionThread.querySelectorAll("textarea")[0]; input.value = "Decision reply"; input.emit("input");
  decisionThread.querySelectorAll("button").find(node => node.textContent === "Send").emit("click"); await tick();
  assert.deepEqual(f.writes[0].patch, { taskId: "", decisionId: chosen.id, parentId: "", text: "Decision reply", deleted: false }); f.cleanup();
});

test("Post member filters include alias mentions in replies without requiring authorship", async () => {
  const f = await fixture();
  const topic = task("Other members' topic", "todo", { owner: "carol" }); topic.assignees = ["carol"];
  const snapshot = { actor: "alice", members: [{ id: "bob", values: { label: "小波", aliases: ["Bob Old"] } }] };
  f.view.state.filters.assignee = "bob";
  assert.equal(f.view.memberMatches(topic, "task", snapshot, [comment(topic.id, "Please check @小波", { owner: "alice" })]), true);
  assert.equal(f.view.memberMatches(topic, "task", snapshot, [comment(topic.id, "Please check @{Bob Old}", { owner: "alice" })]), true);
  assert.equal(f.view.memberMatches(topic, "task", snapshot, [comment(topic.id, "Unrelated", { owner: "alice" })]), false);
  f.cleanup();
});

test("permissions disable individual writes; task relations keep real IDs behind friendly labels", async () => {
  const parent = task("Parent"), locked = task("Locked", "todo", { owner: "bob", permission: "owner", parentId: parent.id });
  const f = await fixture({ tasks: [parent, locked] });
  const card = f.view.board.querySelectorAll(".orbit-board-task-row").find(card => card.dataset.taskId === locked.id);
  const menu = f.view.taskMenu(locked, f.plugin.snapshot()), entry = name => menu.find(item => item.icon === name);
  assert.equal(entry("pencil").disabled, true); assert.equal(entry("list-plus").disabled, true); assert.equal(card.draggable, false);
  // In-place controls stay visible, disabled, and say why.
  const status = card.querySelectorAll(".orbit-board-cell-edit")[0];
  assert.equal(status.attributes["aria-disabled"], "true"); assert.match(status.attributes["aria-label"], /permission/);
  status.emit("click"); assert.equal(f.app.document.body.querySelectorAll(".orbit-ui-popover").length, 0);
  const editor = new Board.test.TaskEditorModal(f.plugin, null, { parentId: parent.id }); editor.onOpen();
  assert.equal(editor.rawField("parentId"), parent.id); assert.equal(editor.fields.priority.el.parentNode.parentNode.parentNode.tagName, "FORM");
  assert.deepEqual(editor.fields.permission.el.options.map(option => option.value), ["team", "participants", "owner"]);
  assert.equal(allText(editor.contentEl).includes(parent.id), false);
  editor.setField("title", "New child");
  assert.equal(editor.draft().parentId, parent.id);
  editor.onClose(); f.cleanup();
});

test("friendly conflict references and current values never expose hashes or UUIDs", async () => {
  const parent = task("Human parent"), item = task("Needs review", "todo", { parentId: parent.id, blockedBy: [parent.id], note: "" });
  item.conflicts.parentId = [{ actor: "alice", value: parent.id, at: new Date().toISOString() }, { actor: "bob", value: newId(), at: new Date().toISOString() }];
  const f = await fixture({ tasks: [parent, item] });
  const editor = new Board.test.TaskEditorModal(f.plugin, item); editor.onOpen();
  const text = allText(editor.contentEl); assert.equal(text.includes(parent.id), false); assert.ok(text.includes("Human parent")); assert.ok(text.includes("Unavailable task"));
  assert.equal(Board.test.fieldValue("decisionId", newId(), {}), "Unavailable decision");
  editor.onClose(); f.cleanup();
});

test("personal links validate exact vault and canonical member and always select Tasks", async () => {
  const f = await fixture(); const url = new URL(f.plugin.personalLink("alice"));
  assert.equal(url.protocol, "obsidian:"); assert.equal(url.hostname, "orbit-board"); assert.equal(url.searchParams.get("vault"), "Test vault");
  for (const member of ["Alice", "@alice", "alice ", "../alice", ""]) assert.throws(() => f.plugin.personalLink(member), /canonical/);
  f.view.mode = "decisions"; await f.plugin.openForMember("alice"); assert.equal(f.view.mode, "tasks");
  f.view.mode = "mentions"; f.plugin.protocol({ vault: "Other vault", member: "alice", panel: "tasks" }); await tick(); assert.equal(f.view.mode, "mentions");
  f.plugin.protocol({ vault: "Test vault", member: "bob", panel: "tasks" }); await tick(); assert.equal(f.view.mode, "tasks"); assert.equal(f.view.state.filters.assignee, "bob"); f.cleanup();
});

test("document property controls call the optional guarded API with the full source hash", async () => {
  const item = task("Mention"); item.nativeKind = "mention"; item.source = { path: "Notes/Source.md", documentHash: "e".repeat(64), text: "@alice mention" };
  const f = await fixture({ tasks: [item] }); f.view.mode = "mentions"; f.view.renderData();
  // The document's properties open from its group header, in a popover.
  icon(f.view.board, "sliders-horizontal").emit("click");
  const control = f.app.document.body.querySelectorAll(".orbit-ui-popover")[0].querySelectorAll("select")[0]; control.value = "urgent"; control.emit("change"); await tick();
  assert.deepEqual(f.writes[0], { path: "Notes/Source.md", patch: { priority: "urgent" }, hash: "e".repeat(64) }); f.cleanup();
});

test("default Chinese and English option translate Board/discussion templates, not source Markdown", async () => {
  const f = await fixture({ language: "zh-CN" });
  assert.equal(f.view.tabs.get("tasks").children[0].textContent, "任务");
  assert.equal(f.view.tabs.get("posts").children[0].textContent, "讨论");
  delete f.app.plugins.plugins["orbit-identity"].settings.language;
  assert.equal(Board.test.t("Edit task"), "编辑任务"); assert.equal(Board.test.t("Discussion ({count})", { count: 3 }), "讨论（3）");
  f.app.plugins.plugins["orbit-identity"].settings.language = "en"; assert.equal(Board.test.t("Edit task"), "Edit task");
  const catalog = require("../locales/board");
  for (const [source, translated] of Object.entries(catalog)) {
    assert.notEqual(source, translated); assert.ok(translated.trim());
    assert.deepEqual([...source.matchAll(/\{\w+\}/g)].map(match => match[0]).sort(), [...translated.matchAll(/\{\w+\}/g)].map(match => match[0]).sort());
  }
  // The stylesheet's parts (build.mjs joins them into styles.css): rows hang their padding on the column edge.
  const parts = path.join(__dirname, "../../orbit-board/styles"), css = fs.readdirSync(parts).sort().map(name => fs.readFileSync(path.join(parts, name), "utf8")).join("\n");
  assert.ok(css.includes(".orbit-board-rows { margin-inline: -8px; }"));
  // Shared discussion CSS is consolidated in Comments, which renders every discussion.
  assert.ok(fs.readFileSync(path.join(__dirname, "../../orbit-comments/styles.css"), "utf8").includes("--discussion-depth")); assert.equal(css.includes("button:not(:first-child) { display: none"), false); f.cleanup();
});

test("Posts includes document and orphan topics, source/comment navigation, and searches reply members", async () => {
  const id = newId(), anchor = { path: "Notes/Prose.md", quote: "Selected prose" };
  const root = comment("", "Ask @bob for a review", { documentId: id, anchor }); root.id = id;
  const f = await fixture({ tasks: [], comments: [root, comment(newId(), "Orphan discussion")] });
  const opened = [];
  f.api.comments = { location: () => ({ status: "attached", path: anchor.path }), revision: () => ({ expectedTopicHeads: root.heads, expectedSourceHash: "a".repeat(64) }), canWrite: () => true };
  // A card and its title go to the thread's passage through Orbit Comments (no sidebar, no details page).
  f.app.plugins.plugins["orbit-comments"].api.reveal = async (...args) => opened.push(args);
  f.view.mode = "posts"; f.view.renderData(); openGroups(f.view); assert.equal(f.view.board.querySelectorAll(".orbit-board-thread").length, 2);
  f.view.state.filters.assignee = "bob"; f.view.renderData(); openGroups(f.view);
  const row = f.view.board.querySelectorAll(".orbit-board-thread")[0]; assert.equal(row.dataset.kind, "document"); assert.ok(row.textContent.includes("Selected prose"));
  row.emit("click"); await tick();
  assert.deepEqual(opened, [[id]]);
  f.view.state.filters.query = "not present"; f.view.renderData(); assert.equal(f.view.board.querySelectorAll(".orbit-board-thread").length, 0); f.cleanup();
});

const Comments = loadLocal(path.join(__dirname, "../../orbit-comments/src/plugin.js"), {
  ...host, MarkdownRenderChild: class extends Component { constructor(container) { super(); this.containerEl = container; } },
  ItemView: class extends Component { registerEvent(ref) { this.register(() => this.app.workspace.offref(ref)); } },
}, { overrides: require("./comment-dom.cjs").cm });

test("shared document discussion uses explicit topic/parent/source revisions and keeps a failed draft", async () => {
  const id = newId(), root = comment("", "Saved", { documentId: id, anchor: { path: "Notes/Prose.md", quote: "Selected" } }); root.id = id;
  const f = await fixture({ tasks: [], comments: [root] }), calls = [];
  f.api.comments = { revision: () => ({ expectedTopicHeads: [...root.heads], expectedSourceHash: "a".repeat(64) }), canWrite: () => true,
    add: async args => { calls.push(args); throw new Error("Source revision changed"); } };
  const owner = new Component(); owner.load(); const el = f.app.document.createElement("div"), drafts = new Map();
  const cleanup = Board.test.renderDiscussion(el, { app: f.app, owner, topicKind: "document", topicId: id, sourcePath: "Notes/Prose.md", drafts });
  cleanup.compose(); // The composer is built on first use.
  const input = el.querySelectorAll("textarea")[0]; input.value = "Draft reply"; input.emit("input");
  el.querySelectorAll("button").find(node => node.textContent === "Send").emit("click"); await tick();
  assert.equal(calls[0].topicKind, "document"); assert.equal(calls[0].parentId, id); assert.deepEqual(calls[0].expectedParentHeads, root.heads); assert.equal(calls[0].expectedSourceHash, "a".repeat(64));
  assert.equal(input.value, "Draft reply");
  root.heads = [newId()]; f.as("bob"); cleanup.refresh();
  assert.equal(el.querySelectorAll("button").find(node => node.textContent === "Send").disabled, true);
  el.querySelectorAll("button").find(node => node.textContent === "Review latest topic (keep draft)").emit("click");
  assert.equal(input.value, "Draft reply"); assert.deepEqual(drafts.get(`document:${id}`).topicRevision.expectedTopicHeads, root.heads);
  assert.equal(drafts.get(`document:${id}`).actor, "bob"); cleanup(); owner.unload(); f.cleanup();
});

test("Comments source capture never follows a switched editor and reading passages reject stale rendered context", async () => {
  const f = await fixture({ tasks: [] }), raw = "First line\nSelected line\nLast line", file = { path: "Notes/Prose.md" };
  f.app.vault.read = async () => raw; f.app.vault.getAbstractFileByPath = () => file;
  const view = { file }, editor = { getValue: () => raw, getCursor: which => which === "from" ? 11 : 24, posToOffset: value => value };
  f.api.comments = { version: 1, documents: () => [{ path: file.path, documentHash: "hash" }], capture: async () => { view.file = { path: "Notes/Other.md" }; return {}; } };
  const plugin = new Comments(); plugin.app = f.app; plugin.active = true; let opened = false; plugin.open = async () => { opened = true; };
  await assert.rejects(plugin.captureEditor(editor, view), /changed/); assert.equal(opened, false);
  await assert.rejects(plugin.capturePassage(file.path, { text: "stale", lineStart: 1, lineEnd: 1 }), /stale/); assert.equal(opened, false); f.cleanup();
});

test("Comments registers real entry points and source bubbles clean up on exclusion, provider unload and plugin unload", async () => {
  const f = await fixture({ tasks: [] }), markdownView = { file: { path: "Notes/Prose.md" }, contentEl: f.app.document.createElement("div") };
  let allowed = true;
  f.api.comments = { version: 1, documents: () => allowed ? [{ path: markdownView.file.path }] : [], query: () => [{ kind: "document", resolved: false }] };
  f.app.workspace.getLeavesOfType = type => type === "markdown" ? [{ view: markdownView }] : [];
  f.app.workspace.getActiveViewOfType = () => markdownView; f.app.workspace.onLayoutReady = callback => callback();
  const plugin = new Comments(); plugin.app = f.app; plugin.load(); const commands = [];
  plugin.registerEditorExtension = extension => { plugin.editorExtension = extension; };
  plugin.addCommand = command => commands.push(command); plugin.registerMarkdownPostProcessor = callback => { plugin.processor = callback; };
  await plugin.onload();
  assert.deepEqual(commands.map(command => command.id), ["comment-document", "comment-selection", "toggle-margin"]);
  assert.equal(plugin.api.version, 1); assert.equal(markdownView.contentEl.querySelectorAll(".orbit-comments-bubble").length, 1);
  assert.ok(plugin.editorExtension); assert.deepEqual(commands[1].hotkeys, [{ modifiers: ["Mod", "Shift"], key: "m" }]);
  plugin.updateBubbles(); assert.equal(markdownView.contentEl.querySelectorAll(".orbit-comments-bubble").length, 1);
  const section = f.app.document.createElement("div"); let child;
  plugin.processor(section, { sourcePath: markdownView.file.path, getSectionInfo: () => ({ text: "Source", lineStart: 0, lineEnd: 0 }), addChild(value) { child = value; value.onload(); } });
  assert.equal(section.querySelectorAll(".orbit-comments-passage").length, 1); child.onunload(); assert.equal(section.children.length, 0);
  // Bubble updates after workspace events wait about 80 ms (debounced); updateBubbles() is the immediate update.
  const settled = () => new Promise(resolve => setTimeout(resolve, 120));
  allowed = false; f.app.workspace.trigger("orbit-workspace:changed"); await settled(); assert.equal(markdownView.contentEl.children.length, 0); assert.equal(markdownView.contentEl.classList.contains("orbit-comments-source"), false);
  allowed = true; plugin.updateBubbles(); f.app.plugins.plugins["orbit-identity"].api = undefined; f.app.workspace.trigger("orbit-identity:changed"); await settled(); assert.equal(markdownView.contentEl.children.length, 0);
  f.app.plugins.plugins["orbit-identity"].api = f.api; plugin.updateBubbles(); plugin.onunload(); plugin.unload(); assert.equal(markdownView.contentEl.children.length, 0); assert.equal(plugin.api, undefined); f.cleanup();
});

test("task detail keeps its discussion inline instead of routing to another panel", async () => {
  const f = await fixture(), modal = new Board.test.TaskDetailModal(f.plugin, f.data.task[0].id), opened = [];
  f.plugin.openDiscussion = id => { opened.push(id); };
  modal.open(); assert.equal(modal.discussion.isOpen, true);
  modal.discussion.toggle.emit("click"); await tick();
  assert.deepEqual(opened, []); assert.equal(modal.disposed, false); assert.equal(modal.discussion.isOpen, false); f.cleanup();
});

test("static Board and discussion interface strings have Chinese catalog entries", () => {
  const legacyCatalogs = fs.readdirSync(path.join(__dirname, "../locales")).filter(name => name.endsWith(".js")).map(name => require(`../locales/${name}`));
  const coreCollab = name => require(`../../orbit-core/locales/collab/${name}`);
  const boardCatalogs = [
    "board", "board-tasks", "board-panels", "board-posts", "board-links",
    "common", "ui-dialogs", "ui-widgets", "reviews", "discussion",
  ].map(coreCollab).concat(require("../../orbit-board/src/catalog").LOCAL_CATALOG);
  const discussionCatalogs = [...legacyCatalogs, coreCollab("discussion"), coreCollab("common")];
  const missing = new Set();
  const boardSources = fs.readdirSync(path.join(__dirname, "../../orbit-board/src")).filter(name => name.endsWith(".js") && name !== "catalog.js").map(name => `../../orbit-board/src/${name}`);
  for (const [file, catalogs] of [...boardSources.map(file => [file, boardCatalogs]), ["../discussion.js", discussionCatalogs]]) {
    const source = fs.readFileSync(path.join(__dirname, file), "utf8");
    for (const match of source.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
      const text = match[1];
      if (text === "Escape" || !/^[A-Z][a-z]/.test(text) || text.includes("\\") || text.includes("/") && !text.includes(" ")) continue;
      if (!catalogs.some(catalog => Object.hasOwn(catalog, text))) missing.add(text);
    }
  }
  assert.deepEqual([...missing].sort(), []);
});
