"use strict";

// Offline DOM/API fixtures only. They do not establish native Obsidian rendering.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { loadLocal } = require("./load.cjs");
const { newId } = require("../core");

class Node {
  constructor(tag, document) {
    this.tagName = tag.toUpperCase(); this.ownerDocument = document; this.children = []; this.dataset = {}; this.attributes = {}; this.events = new Map();
    this.className = ""; this.hidden = false; this.open = false; this._text = ""; this._value = ""; this.scrollTop = this.scrollLeft = 0;
    this.style = { values: {}, setProperty(name, value) { this.values[name] = value; } };
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" "); },
      remove: name => { this.className = this.className.split(/\s+/).filter(value => value !== name).join(" "); },
      toggle: (name, enabled) => (enabled ?? !this.classList.contains(name)) ? this.classList.add(name) : this.classList.remove(name),
    };
  }
  appendChild(node) { node.remove(); node.parentNode = this; this.children.push(node); return node; }
  remove() {
    if (!this.parentNode) return;
    if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.parentNode.children = this.parentNode.children.filter(node => node !== this); this.parentNode = null;
  }
  replaceChildren() { for (const child of [...this.children]) child.remove(); this._text = ""; }
  set textContent(text) { this.replaceChildren(); this._text = String(text); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(""); }
  set value(value) { this._value = String(value); }
  get value() { return this._value; }
  set disabled(value) { this._disabled = value; if (value && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  get disabled() { return this._disabled; }
  get options() { return this.children; }
  get selectedOptions() { return this.children.filter(child => child.selected); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  removeAttribute(key) { delete this.attributes[key]; }
  addEventListener(name, callback) { this.events.set(name, [...(this.events.get(name) || []), callback]); }
  emit(name) { for (const callback of this.events.get(name) || []) callback({ target: this, preventDefault() {}, stopPropagation() {} }); }
  focus() { this.ownerDocument.activeElement = this; }
  setSelectionRange(start, end, direction) { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  querySelectorAll(selector) {
    const matches = node => selector.split(",").some(raw => {
      const part = raw.trim();
      if (part.startsWith(".")) return node.classList.contains(part.slice(1));
      if (part === "[data-focus-key]") return node.dataset.focusKey !== undefined;
      return node.tagName === part.toUpperCase();
    });
    return this.children.flatMap(child => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
}
function documentFixture() {
  const document = { activeElement: null, addEventListener() {} };
  document.createElement = tag => new Node(tag, document); document.body = document.createElement("body"); document.activeElement = document.body;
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
  setIcon(node, icon) { node.dataset.icon = icon; },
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
  const view = new Board.test.OrbitBoardView({}, plugin); view.contentEl = app.document.createElement("div"); view.load(); await view.onOpen();
  app.workspace.getLeavesOfType = () => [{ view }];
  const cleanup = () => { view.onClose(); view.unload(); plugin.unload(); };
  return { app, plugin, view, data, api, writes, events, cleanup, as: value => { actor = value; }, errors: value => { errors = value; } };
}
function icon(root, name) { return root.querySelectorAll("button").find(node => node.dataset.icon === name); }
function allText(root) { return [root.textContent, ...root.querySelectorAll("button,select,option").map(node => `${node.title || ""} ${node.attributes["aria-label"] || ""}`)].join(" "); }

// Every test uses synthetic records. None writes notes, bundles, or installed files.
test("four core status lanes; backlog and canceled lanes only when shown; cards have no move buttons", async () => {
  const f = await fixture();
  f.view.layout = "board"; f.view.renderData();
  const lanes = () => f.view.board.querySelectorAll(".orbit-board-lane");
  assert.deepEqual(lanes().map(lane => lane.children[0].querySelectorAll("h3")[0].textContent), ["Todo", "In progress", "In review", "Done"]);
  f.view.showSecondary = true; f.view.renderData();
  assert.deepEqual(lanes().map(lane => lane.dataset.group), ["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
  assert.deepEqual([...f.view.tabs.keys()], ["tasks", "mentions", "reviews", "decisions", "posts"]);
  const card = f.view.board.querySelectorAll(".orbit-board-card")[0];
  for (const name of ["panel-right-open", "more-horizontal", "message-square"]) assert.ok(icon(card, name), name);
  for (const name of ["arrow-up-right", "move", "pencil"]) assert.equal(icon(card, name), undefined, name);
  assert.ok(markdown.some(call => call.text === "**Plan** $x^2$"));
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

test("mentions use full Markdown blocks and source paths, not task columns; promotion uses the provider", async () => {
  const mention = task("First line"); mention.nativeKind = "mention";
  mention.source = { path: "Notes/Design.md", line: 4, depth: 2, text: "## @alice Proposal\n\nFull paragraph with $x$.\n\n- Parent\n  - Nested **detail**", documentHash: "a".repeat(64) };
  const f = await fixture({ tasks: [mention] }); f.view.mode = "mentions"; f.view.layout = "board"; f.view.renderData();
  assert.equal(f.view.board.querySelectorAll(".orbit-board-column").length, 0);
  const row = f.view.board.querySelectorAll(".orbit-board-mention-row")[0]; assert.equal(row.style.values["--orbit-depth"], 2);
  assert.ok(markdown.some(call => call.text === mention.source.text && call.sourcePath === mention.source.path));
  // Converting opens the "Convert to task" dialog; creating from it promotes through the provider.
  icon(row, "list-plus").emit("click"); await tick(); assert.deepEqual(f.writes, []);
  [...f.plugin.modals].at(-1).form.emit("submit"); await tick(); await tick(); assert.deepEqual(f.writes, [{ promote: mention.id }]);
  assert.equal(mention.source.text.includes("Nested **detail**"), true);
  f.cleanup();
});

test("decisions render active and closed lanes without status sub-sections, separate title/people and record priority", async () => {
  const records = [decision("Draft", "draft"), decision("Open", "open", "urgent"), decision("Closed", "closed", "high")];
  const f = await fixture({ decisions: records }); f.view.mode = "decisions"; f.view.renderData();
  const lanes = f.view.board.querySelectorAll(".orbit-board-lane");
  assert.equal(lanes.length, 2); assert.ok(f.view.board.classList.contains("is-lanes"));
  assert.equal(f.view.board.querySelectorAll(".orbit-board-column").length, 0);
  assert.deepEqual(lanes.map(lane => lane.querySelectorAll(".orbit-board-decision-row").length), [2, 1]);
  const rows = f.view.board.querySelectorAll(".orbit-board-decision-row"); assert.deepEqual(rows.map(row => row.dataset.priority), ["urgent", "none", "none"]);
  assert.deepEqual(rows.map(row => row.querySelectorAll(".orbit-ui-chip")[0].textContent), ["Voting", "Draft", "Closed"]);
  for (const row of rows) {
    assert.ok(row.children[0].children[1].classList.contains("orbit-board-row-title"));
    assert.equal(row.querySelectorAll(".orbit-board-people").length, 1);
  }
  f.cleanup();
});

test("inline drafts, reply parent, selection, focus and renderer lifecycle survive poll refresh", async () => {
  const item = task("Commented task"), root = comment(item.id, "Existing comment");
  item.source = { managed: true, path: "Notes/Personal.md", text: "Full task" };
  const f = await fixture({ tasks: [item], comments: [root] });
  const card = f.view.board.querySelectorAll(".orbit-board-card")[0]; icon(card, "message-square").emit("click");
  icon(card, "reply").emit("click");
  const editor = card.querySelectorAll(".orbit-discussion-input")[0]; editor.value = "**draft** $\\alpha$"; editor.emit("input"); editor.focus(); editor.setSelectionRange(2, 7, "forward");
  const oldOwner = f.view.cardsOwner, count = f.view.children.size;
  for (let i = 0; i < 5; i++) f.plugin.notify();
  assert.equal(f.app.document.activeElement, editor); assert.deepEqual([editor.selectionStart, editor.selectionEnd], [2, 7]);
  assert.equal(f.view.children.size, count); assert.equal(oldOwner.loaded, false);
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
  let card = f.view.board.querySelectorAll(".orbit-board-card")[0]; icon(card, "message-square").emit("click");
  icon(card.querySelectorAll(".orbit-discussion-comment")[0], "pencil").emit("click");
  const edit = card.querySelectorAll(".orbit-discussion-edit")[0], input = edit.querySelectorAll("textarea")[0]; input.value = "My edit"; input.emit("input");
  own.heads = [newId()]; edit.querySelectorAll("button").find(node => node.textContent === "Save comment").emit("click"); await tick(); assert.equal(f.writes.length, 0);
  const draft = f.plugin.drafts.get(`task:${item.id}`); assert.equal(draft.editText, "My edit");
  draft.editId = ""; f.plugin.notify(); card = f.view.board.querySelectorAll(".orbit-board-card")[0];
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
    const card = f.view.board.querySelectorAll(".orbit-board-card")[0], input = card.querySelectorAll("textarea")[0];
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
  let cleanup = Board.test.renderDiscussion(parent, args);
  const input = parent.querySelectorAll("textarea")[0]; input.value = "Keep across mounts"; input.emit("input");
  cleanup(); cleanup(); assert.equal(owner.children.size, 0); assert.equal(parent.children.length, 0);
  cleanup = Board.test.renderDiscussion(parent, args); assert.equal(parent.querySelectorAll("textarea")[0].value, "Keep across mounts");
  cleanup(); owner.unload(); f.cleanup();
});

test("decision discussions write decisionId and posts group by actual topic, including member comments", async () => {
  const first = task("Same title"), second = task("Same title"), chosen = decision("Decision", "open");
  first.assignees = ["alice"]; second.assignees = ["bob"];
  const f = await fixture({ tasks: [first, second], decisions: [chosen], comments: [comment(first.id, "Bob contributes", { owner: "bob" }), comment(second.id, "Second topic"), comment("", "Decision thread", { decisionId: chosen.id })] });
  f.view.mode = "posts"; f.view.state.filters.assignee = "bob"; f.view.renderData();
  assert.equal(f.view.board.querySelectorAll(".orbit-board-thread").length, 3);
  const decisionThread = f.view.board.querySelectorAll(".orbit-board-thread")[2];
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
  const card = f.view.board.querySelectorAll(".orbit-board-card").find(card => card.dataset.taskId === locked.id);
  const menu = f.view.taskMenu(locked, f.plugin.snapshot()), entry = name => menu.find(item => item.icon === name);
  assert.equal(entry("pencil").disabled, true); assert.equal(entry("list-plus").disabled, true); assert.equal(card.draggable, false);
  assert.equal(card.querySelectorAll("input")[0].disabled, true);
  const editor = new Board.test.TaskEditorModal(f.plugin, null, { parentId: parent.id }); editor.onOpen();
  assert.equal(editor.controls.parentId.value, parent.id); assert.equal(editor.controls.priority.parentNode.parentNode.parentNode.tagName, "FORM");
  assert.deepEqual(editor.controls.permission.options.map(option => option.value), ["team", "participants", "owner"]);
  assert.equal(allText(editor.contentEl).includes(parent.id), false);
  editor.controls.title.value = "New child";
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
  const control = f.view.board.querySelectorAll("select")[0]; control.value = "urgent"; control.emit("change"); await tick();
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
  const css = fs.readFileSync(path.join(__dirname, "../../orbit-board/styles.css"), "utf8");
  assert.ok(css.includes("grid-template-columns: auto minmax(0, 1fr)"));
  // Shared discussion CSS is consolidated in Comments, which renders every discussion.
  assert.ok(fs.readFileSync(path.join(__dirname, "../../orbit-comments/styles.css"), "utf8").includes("--discussion-depth")); assert.equal(css.includes("button:not(:first-child) { display: none"), false); f.cleanup();
});

test("Posts includes document and orphan topics, source/comment navigation, and searches reply members", async () => {
  const id = newId(), anchor = { path: "Notes/Prose.md", quote: "Selected prose" };
  const root = comment("", "Ask @bob for a review", { documentId: id, anchor }); root.id = id;
  const f = await fixture({ tasks: [], comments: [root, comment(newId(), "Orphan discussion")] });
  const opened = [];
  f.api.comments = { location: () => ({ status: "attached", path: anchor.path }), revision: () => ({ expectedTopicHeads: root.heads, expectedSourceHash: "a".repeat(64) }), canWrite: () => true, open: async (...args) => opened.push(args) };
  f.view.mode = "posts"; f.view.renderData(); assert.equal(f.view.board.querySelectorAll(".orbit-board-thread").length, 2);
  f.view.state.filters.assignee = "bob"; f.view.renderData();
  const row = f.view.board.querySelectorAll(".orbit-board-thread")[0]; assert.ok(row.textContent.includes("Document")); assert.ok(row.textContent.includes("Selected prose"));
  icon(row, "panel-right-open").emit("click"); await tick(); row.querySelectorAll(".orbit-board-post-header")[0].emit("click"); await tick();
  assert.deepEqual(opened.map(([topic, options]) => [topic, options?.source]), [[id, undefined], [id, true]]);
  assert.equal(opened[0][1].anchor, row);
  f.view.state.filters.query = "not present"; f.view.renderData(); assert.equal(f.view.board.querySelectorAll(".orbit-board-thread").length, 0); f.cleanup();
});

const Comments = loadLocal(path.join(__dirname, "../../orbit-comments/src/plugin.js"), {
  ...host, MarkdownRenderChild: class extends Component { constructor(container) { super(); this.containerEl = container; } },
  ItemView: class extends Component { registerEvent(ref) { this.register(() => this.app.workspace.offref(ref)); } },
}, { overrides: require("./comment-dom.cjs").cm, append: "\nmodule.exports.test = { CommentsView };" });

test("Comments sidebar keeps drafts across refresh/filter/provider reload and discards them only on close", async () => {
  const id = newId(), root = comment("", "Saved document comment", { documentId: id, anchor: { path: "Notes/Prose.md", quote: "Selected" } }); root.id = id;
  const f = await fixture({ tasks: [], comments: [root] });
  const anchor = { path: "Notes/Prose.md", quote: "Selected", documentHash: "a".repeat(64) }, posts = [];
  f.api.comments = { version: 1, revision: () => ({ expectedTopicHeads: root.heads, expectedSourceHash: anchor.documentHash }), canWrite: () => true,
    query: ({ path }) => !path || path === anchor.path ? [{ kind: "document", id, record: root, source: { path: anchor.path, status: "attached" }, originalPath: anchor.path }] : [],
    add: async args => { posts.push(args); return root; } };
  const plugin = new Comments(); plugin.app = f.app; plugin.active = true;
  const view = new Comments.test.CommentsView({}, plugin); view.app = f.app; view.contentEl = f.app.document.createElement("div"); view.load(); await view.onOpen();
  view.stage(anchor, f.api, "alice"); view.editor.input.value = "Unsent new comment";
  const input = view.list.querySelectorAll("textarea")[0]; input.value = "Unsent reply"; input.emit("input"); input.focus();
  view.refresh(); assert.equal(view.list.querySelectorAll("textarea")[0], input); assert.equal(input.value, "Unsent reply");
  f.app.plugins.plugins["orbit-identity"].api = { ...f.api }; await view.submit(); assert.equal(posts.length, 0); assert.equal(view.editor.input.value, "Unsent new comment");
  view.path = "Another.md"; view.refresh(); view.path = anchor.path; view.refresh(); assert.equal(view.list.querySelectorAll("textarea")[0].value, "Unsent reply");
  view.stage(anchor, f.app.plugins.plugins["orbit-identity"].api, "alice"); await view.submit(); assert.equal(posts.length, 1); assert.equal(posts[0].expectedSourceHash, anchor.documentHash);
  assert.equal(view.editor.input.value, ""); await view.onClose(); view.unload(); assert.equal(view.drafts.size, 0); assert.equal(view.contentEl.children.length, 0); f.cleanup();
});

test("shared document discussion uses explicit topic/parent/source revisions and keeps a failed draft", async () => {
  const id = newId(), root = comment("", "Saved", { documentId: id, anchor: { path: "Notes/Prose.md", quote: "Selected" } }); root.id = id;
  const f = await fixture({ tasks: [], comments: [root] }), calls = [];
  f.api.comments = { revision: () => ({ expectedTopicHeads: [...root.heads], expectedSourceHash: "a".repeat(64) }), canWrite: () => true,
    add: async args => { calls.push(args); throw new Error("Source revision changed"); } };
  const owner = new Component(); owner.load(); const el = f.app.document.createElement("div"), drafts = new Map();
  const cleanup = Board.test.renderDiscussion(el, { app: f.app, owner, topicKind: "document", topicId: id, sourcePath: "Notes/Prose.md", drafts });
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
  assert.deepEqual(commands.map(command => command.id), ["open-comments", "comment-document", "comment-selection", "toggle-margin"]);
  assert.equal(plugin.api.version, 1); assert.equal(markdownView.contentEl.querySelectorAll(".orbit-comments-bubble").length, 1);
  assert.ok(plugin.editorExtension); assert.deepEqual(commands[2].hotkeys, [{ modifiers: ["Mod", "Shift"], key: "m" }]);
  plugin.updateBubbles(); assert.equal(markdownView.contentEl.querySelectorAll(".orbit-comments-bubble").length, 1);
  const section = f.app.document.createElement("div"); let child;
  plugin.processor(section, { sourcePath: markdownView.file.path, getSectionInfo: () => ({ text: "Source", lineStart: 0, lineEnd: 0 }), addChild(value) { child = value; value.onload(); } });
  assert.equal(section.querySelectorAll(".orbit-comments-passage").length, 1); child.onunload(); assert.equal(section.children.length, 0);
  allowed = false; f.app.workspace.trigger("orbit-workspace:changed"); assert.equal(markdownView.contentEl.children.length, 0); assert.equal(markdownView.contentEl.classList.contains("orbit-comments-source"), false);
  allowed = true; plugin.updateBubbles(); f.app.plugins.plugins["orbit-identity"].api = undefined; f.app.workspace.trigger("orbit-identity:changed"); assert.equal(markdownView.contentEl.children.length, 0);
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
  const catalogs = fs.readdirSync(path.join(__dirname, "../locales")).filter(name => name.endsWith(".js")).map(name => require(`../locales/${name}`));
  const missing = new Set();
  const boardSources = fs.readdirSync(path.join(__dirname, "../../orbit-board/src")).filter(name => name.endsWith(".js")).map(name => `../../orbit-board/src/${name}`);
  for (const file of [...boardSources, "../discussion.js"]) {
    const source = fs.readFileSync(path.join(__dirname, file), "utf8");
    for (const match of source.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
      const text = match[1];
      if (text === "Escape" || !/^[A-Z][a-z]/.test(text) || text.includes("\\") || text.includes("/") && !text.includes(" ")) continue;
      if (!catalogs.some(catalog => Object.hasOwn(catalog, text))) missing.add(text);
    }
  }
  assert.deepEqual([...missing].sort(), []);
});
