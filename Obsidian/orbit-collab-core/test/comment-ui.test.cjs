"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const { documentFixture, Component, host, cm, workspaceFixture } = require("./comment-dom.cjs");
const { stackedRanges, underlineStyle, exactSectionMap, attachedRanges } = require("../../orbit-core/comments/comment-ranges");
const { personHue } = require("../person-style");
const { SelectionToolbar } = require("../../orbit-core/comments/comment-selection");
const tick = () => new Promise(resolve => setImmediate(resolve));
const load = (file, options) => loadLocal(path.join(__dirname, file), host, options);
const { liveMarkdown } = load("../comment-render.js");
function fixture(kind = "task") {
  const doc = documentFixture(), owner = new Component(); owner.load();
  const record = { id: "topic", values: { owner: "alice", documentId: kind === "document" ? "topic" : "", text: "**Saved** $x$" }, heads: ["head"], conflicts: {} };
  const comment = { id: "comment", values: { owner: "bob", taskId: kind === "task" ? "topic" : "", decisionId: kind === "decision" ? "topic" : "", documentId: kind === "document" ? "topic" : "", text: "**Saved** $x$" }, heads: ["comment-head"], conflicts: {} };
  const writes = [], records = [comment], reactions = [];
  const api = { version: 1, getActor: () => "alice", errors: () => [], refresh: async () => {}, workspace: { diagnostics: [] },
    list: kind => kind === "comment" ? records : kind === "reaction" ? reactions : [], get: kind => kind === "reaction" ? reactions[0] : record,
    comments: { canWrite: () => true, revision: () => ({ expectedTopicHeads: ["head"] }), reactions: () => ({ like: 2, dislike: 1, own: "like" }), react: async (...args) => writes.push(args) },
  };
  const app = { document: doc, workspace: workspaceFixture(doc), plugins: { plugins: { "orbit-identity": { api, settings: { language: "en" } } } } };
  const card = doc.createElement("article"); doc.body.appendChild(card);
  return { doc, owner, api, app, card, writes, records, reactions };
}

test("native live preview awaits newest generation, contains late success/failure and unloads children", async () => {
  const f = fixture(), target = f.doc.createElement("div"), pending = [], original = host.MarkdownRenderer.render;
  host.MarkdownRenderer.render = (app, text, el, sourcePath, owner) => new Promise((resolve, reject) => pending.push({ text, el, sourcePath, owner, resolve, reject }));
  try {
    const preview = liveMarkdown(f.app, f.owner, target, "Notes/math.md");
    const first = preview.update("**old** $a$"), next = preview.update("**new** $$b^2$$");
    assert.equal(pending[0].owner.loaded, false); assert.equal(target.textContent, "");
    pending[1].el.textContent = "Native math result"; pending[1].resolve(); assert.equal(await next, true);
    pending[0].el.textContent = "late result"; pending[0].resolve(); assert.equal(await first, false); assert.equal(target.textContent, "Native math result");
    const stale = preview.update("stale failure"), final = preview.update("latest"); pending[2].reject(new Error("Old failure")); await stale;
    pending[3].el.textContent = "Latest native"; pending[3].resolve(); await final; assert.equal(target.textContent, "Latest native");
    const closing = preview.update("Close race"); preview.dispose(); pending[4].resolve(); assert.equal(await closing, false); assert.equal(f.owner.children.size, 0);
    assert.ok(pending.every(job => job.sourcePath === "Notes/math.md"));
  } finally { host.MarkdownRenderer.render = original; f.owner.unload(); }
});

for (const kind of ["task", "decision", "document"]) test(`${kind} discussion opens adjacent, previews every draft and has like AND dislike with own revisions`, async () => {
  const f = fixture(kind), { renderDiscussion } = load("../../orbit-comments/src/discussion.js"), drafts = new Map(), renders = [], original = host.MarkdownRenderer.render;
  host.MarkdownRenderer.render = async (app, text, target, source, owner) => { renders.push({ text, source, owner }); target.textContent = text; };
  try {
    const cleanup = renderDiscussion(f.card, { app: f.app, owner: f.owner, topicKind: kind, topicId: "topic", sourcePath: "Notes/topic.md", drafts, anchor: f.card });
    cleanup.toggle.emit("click"); await tick();
    const panel = f.card.querySelector(".orbit-discussion-body"); assert.ok(panel); assert.equal(panel.hidden, false); assert.equal(panel.parentNode.parentNode, f.card);
    assert.equal(panel.querySelector("textarea"), null); panel.querySelector(".orbit-discussion-start").emit("click");
    const input = panel.querySelector("textarea"); input.value = "**Draft** $\\alpha$"; input.emit("input"); await tick();
    assert.equal(panel.querySelector(".orbit-discussion-preview").textContent, input.value); assert.ok(renders.some(call => call.text === "**Saved** $x$"));
    const like = panel.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "Like · 2"), dislike = panel.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "Dislike · 1");
    assert.ok(like && dislike); assert.equal(like.getAttribute("aria-pressed"), "true"); like.emit("click"); await tick();
    assert.deepEqual(f.writes[0], ["comment", "neutral", { expectedTopicHeads: ["head"], expectedCommentHeads: ["comment-head"], expectedHeads: [] }]);
    cleanup(); assert.equal(panel.isConnected, false); assert.equal(drafts.get(`${kind}:topic`).text, input.value); assert.equal(f.owner.children.size, 0);
  } finally { host.MarkdownRenderer.render = original; f.owner.unload(); }
});

test("navigated panels release prior Component ownership instead of accumulating cleanup registrations", async () => {
  const f = fixture(), { openDiscussion } = load("../../orbit-comments/src/discussion.js"), drafts = new Map();
  for (let i = 0; i < 8; i++) {
    openDiscussion({ app: f.app, owner: f.owner, topicKind: "task", topicId: "topic", anchor: f.card, drafts });
    assert.equal(f.owner.children.size, 1); assert.equal(f.owner.cleanups.length, 0);
    assert.equal(f.doc.body.querySelectorAll(".orbit-discussion").length, 1);
  }
  await tick(); f.owner.unload(); assert.equal(f.doc.body.querySelectorAll(".orbit-discussion").length, 0); assert.equal(f.owner.orbitDiscussion, null);
});

test("source rename updates native preview resolution without replacing the active draft control", async () => {
  const f = fixture(), { renderDiscussion } = load("../../orbit-comments/src/discussion.js"), rendered = [], original = host.MarkdownRenderer.render;
  const topic = f.api.get("task", "topic"); topic.source = { path: "Notes/old.md" };
  host.MarkdownRenderer.render = async (app, text, target, sourcePath) => { rendered.push({ text, sourcePath }); target.textContent = text; };
  try {
    const cleanup = renderDiscussion(f.card, { app: f.app, owner: f.owner, topicKind: "task", topicId: "topic", drafts: new Map() }); cleanup.compose();
    const panel = f.card.querySelector(".orbit-discussion-body"), input = panel.querySelector("textarea"); input.value = "[relative](./link.md) $x$"; input.emit("input"); input.focus();
    topic.source.path = "Moved/new.md"; cleanup.refresh(); await tick();
    assert.equal(f.doc.activeElement, input); assert.ok(rendered.some(call => call.text === input.value && call.sourcePath === "Moved/new.md")); cleanup();
  } finally { host.MarkdownRenderer.render = original; f.owner.unload(); }
});

test("overlap partition preserves every author's lane/color including identical ranges and adjacent boundaries", () => {
  const ranges = [{ from: 0, to: 8, owner: "alice", id: "a" }, { from: 2, to: 6, owner: "bob", id: "b" }, { from: 2, to: 6, owner: "carol", id: "c" }, { from: 8, to: 10, owner: "alice", id: "d" }];
  const segments = stackedRanges(ranges, 10); assert.deepEqual(segments.map(s => [s.from, s.to]), [[0, 2], [2, 6], [6, 8], [8, 10]]);
  const overlap = segments[1].marks; assert.equal(new Set(overlap.map(m => m.lane)).size, 3); assert.equal(overlap[0].hue, personHue("ALICE"));
  assert.ok(underlineStyle(overlap).includes("left bottom 6px")); assert.equal(segments[3].marks[0].lane, 0);
  assert.deepEqual(stackedRanges([...ranges].reverse(), 10), segments);
  assert.deepEqual(stackedRanges([{ id: "x", owner: "alice", from: -1, to: 20 }], 10), []);
});

test("underlines include distinct reply authors but exclude detached, resolved, deleted and disallowed ranges", () => {
  const root = { id: "root", values: { documentId: "root", owner: "alice" }, conflicts: {} }, reply = { id: "reply", values: { documentId: "root", parentId: "root", owner: "bob" }, conflicts: {} };
  let status = "attached", allowed = true;
  const api = { list: () => [root, reply, reply], comments: { documents: () => allowed ? [{ path: "a.md", documentHash: "hash" }] : [], location: () => ({ path: "a.md", documentHash: "hash", status, from: 0, to: 10 }) } };
  assert.deepEqual(attachedRanges(api, "a.md", "hash").map(r => r.owner), ["alice", "bob"]);
  status = "detached"; assert.deepEqual(attachedRanges(api, "a.md", "hash"), []); status = "attached";
  root.values.resolved = true; assert.deepEqual(attachedRanges(api, "a.md", "hash"), []); root.values.resolved = false;
  reply.values.deleted = true; assert.equal(attachedRanges(api, "a.md", "hash").length, 1);
  allowed = false; assert.deepEqual(attachedRanges(api, "a.md", "hash"), []);
});

test("Reading selection mapping accepts complete exact sections only, never quote search or Markdown guesses", () => {
  const text = "Prefix\nplain passage\nEnd", info = { text, lineStart: 1, lineEnd: 1 };
  assert.deepEqual(exactSectionMap(text, info, "plain passage"), { from: 7, length: 13 });
  assert.equal(exactSectionMap(text, info, "passage"), null);
  assert.equal(exactSectionMap("Prefix\n**plain passage**\nEnd", { ...info, text: "Prefix\n**plain passage**\nEnd" }, "plain passage"), null);
  assert.equal(exactSectionMap(text + "changed", info, "plain passage"), null);
});

test("selection toolbar appears without context menu or focus stealing and preserves capture after pointer focus", () => {
  const f = fixture(); f.card.focus(); const toolbar = new SelectionToolbar(f.doc, f.owner); let selected = null;
  const snapshot = { source: f.card, anchor: f.card, activate: () => { selected = [2, 12]; } };
  toolbar.show(snapshot); assert.equal(toolbar.control.hidden, false); assert.equal(f.doc.activeElement, f.card);
  let prevented = false; toolbar.control.emit("pointerdown", { preventDefault: () => { prevented = true; } }); toolbar.control.focus(); toolbar.control.emit("click");
  assert.equal(prevented, true); assert.deepEqual(selected, [2, 12]);
  toolbar.show({ ...snapshot, refused: true }); assert.match(toolbar.control.textContent, /source|源/);
  f.owner.unload(); assert.equal(toolbar.control.isConnected, false); assert.equal(f.doc.listeners.get("scroll").size, 0);
});

test("the selection toolbar stays busy until its capture settles, so pressing it again captures nothing twice", async () => {
  const f = fixture(), source = { file: { path: "a.md" }, contentEl: f.card }, raw = "A selected passage", captured = [];
  const createElement = f.doc.createElement;
  f.doc.createElement = tag => Object.assign(createElement(tag), { nodeType: 1 });
  let settle = null;
  const plugin = { app: f.app, sourceSnapshots: new Map([["a.md", { file: source.file, text: raw, hash: "hash" }]]), toolbars: new Map(), provider: () => f.api,
    toolbar(doc) { if (!this.toolbars.has(doc)) this.toolbars.set(doc, new SelectionToolbar(doc, f.owner)); return this.toolbars.get(doc); },
    run: action => new Promise(resolve => { settle = resolve; action(); }), captureOffsets: (...args) => captured.push(args) };
  f.api.comments.documents = () => [{ path: "a.md", documentHash: "hash" }]; f.api.comments.location = () => ({ status: "detached" }); f.app.workspace.getLeavesOfType = () => [{ view: source }];
  const { createCommentsExtension } = load("../../orbit-core/comments/editor-extension.js", { overrides: cm });
  const extension = createCommentsExtension(plugin), dom = f.doc.createElement("div"); f.card.appendChild(dom);
  const view = { dom, hasFocus: true, state: { doc: { toString: () => raw }, selection: { ranges: [{}], main: { from: 2, to: 10, empty: false } } },
    coordsAtPos: pos => ({ left: 100 + pos, right: 101 + pos, top: 100, bottom: 120 }),
    requestMeasure: job => job.write(job.read()), dispatch() {} };
  new extension.Type(view);
  const toolbar = plugin.toolbars.get(f.doc);
  toolbar.activate(); await new Promise(resolve => setTimeout(resolve, 0)); toolbar.activate();
  assert.equal(captured.length, 1);
  settle(true); await new Promise(resolve => setTimeout(resolve, 0));
  toolbar.activate();
  assert.equal(captured.length, 2);
  settle(true); await new Promise(resolve => setTimeout(resolve, 0));
});

test("host CM extension handles selectionSet, Shift+arrows, exact offsets and disposal without bundling CM", () => {
  const f = fixture(), source = { file: { path: "a.md" }, contentEl: f.card }, raw = "A selected passage", captured = [];
  const plugin = { app: f.app, sourceSnapshots: new Map([["a.md", { file: source.file, text: raw, hash: "hash" }]]), toolbars: new Map(), provider: () => f.api,
    toolbar(doc) { if (!this.toolbars.has(doc)) this.toolbars.set(doc, new SelectionToolbar(doc, f.owner)); return this.toolbars.get(doc); },
    run: action => action(), captureOffsets: (...args) => captured.push(args) };
  f.api.comments.documents = () => [{ path: "a.md", documentHash: "hash" }]; f.api.comments.location = () => ({ status: "detached" }); f.app.workspace.getLeavesOfType = () => [{ view: source }];
  const { createCommentsExtension } = load("../../orbit-core/comments/editor-extension.js", { overrides: cm });
  const extension = createCommentsExtension(plugin), dom = f.doc.createElement("div"); f.card.appendChild(dom);
  let writingMeasure = false;
  const view = { dom, hasFocus: true, state: { doc: { toString: () => raw }, selection: { ranges: [{}], main: { from: 2, to: 10, empty: false } } },
    coordsAtPos: pos => { if (writingMeasure) throw new Error("Reading layout during the CM write phase is forbidden"); return { left: 100 + pos, right: 101 + pos, top: 100, bottom: 120 }; },
    requestMeasure: job => { const measured = job.read(); writingMeasure = true; try { job.write(measured); } finally { writingMeasure = false; } }, dispatch() {} };
  const instance = new extension.Type(view), toolbar = plugin.toolbars.get(f.doc);
  assert.equal(toolbar.control.hidden, false); assert.equal(f.doc.activeElement, f.doc.body);
  view.state.selection.main = { from: 2, to: 12, empty: false }; instance.update({ selectionSet: true, transactions: [] });
  assert.equal(extension.spec.eventHandlers?.keyup, undefined); toolbar.activate();
  assert.equal(captured[0][0], source); assert.deepEqual(captured[0].slice(1, 4), [raw, 2, 12]);
  assert.deepEqual(captured[0][5], { file: source.file, path: "a.md" });
  toolbar.control.focus(); view.hasFocus = false; instance.update({ focusChanged: true, transactions: [] }); assert.equal(toolbar.control.hidden, false);
  view.hasFocus = true; const measures = []; view.requestMeasure = job => measures.push(job);
  instance.selection(); view.state.selection.main.to = 14; instance.selection();
  measures[1].write(measures[1].read()); measures[0].write(measures[0].read()); toolbar.activate();
  assert.equal(captured.at(-1)[3], 14);
  view.state.selection.ranges = [{}, {}]; instance.selection(); assert.equal(toolbar.control.hidden, true);
  instance.destroy(); f.owner.unload(); assert.equal(toolbar.control.isConnected, false);
});

test("Reading pointer/keyboard selection shows exact action or safe refusal and removes excluded overlays/listeners", async () => {
  const f = fixture(), { trackReadingSelection } = load("../../orbit-core/comments/reading-selection.js"), textNode = Object.assign(f.doc.createElement("text"), { nodeType: 3 });
  textNode.textContent = "plain passage"; textNode.parentElement = f.card; f.card.appendChild(textNode);
  f.doc.createTreeWalker = () => { let next = true; return { nextNode: () => { if (!next) return null; next = false; return textNode; } }; };
  f.doc.createRange = () => ({ setStart() {}, setEnd() {}, getClientRects: () => [{ left: 100, right: 160, width: 60, top: 100, bottom: 120 }] });
  const range = { startContainer: textNode, endContainer: textNode, startOffset: 1, endOffset: 4, cloneRange() { return this; }, getBoundingClientRect: () => ({ left: 110, right: 140, top: 100, bottom: 120 }) };
  f.doc.getSelection = () => ({ rangeCount: 1, isCollapsed: false, anchorNode: textNode, focusNode: textNode, getRangeAt: () => range });
  let allowed = true;
  f.api.comments.documents = () => allowed ? [{ path: "a.md", documentHash: "hash" }] : [];
  f.api.comments.location = () => ({ path: "a.md", documentHash: "hash", status: "attached", from: 0, to: 5 });
  f.records.splice(0, 1, { id: "root", values: { documentId: "root", owner: "alice" }, conflicts: {} }, { id: "reply", values: { documentId: "root", parentId: "root", owner: "bob" }, conflicts: {} });
  const capture = [], errors = [], toolbar = new SelectionToolbar(f.doc, f.owner), snapshot = { text: "plain passage", hash: "hash", file: { path: "a.md" } };
  const plugin = { app: f.app, provider: () => f.api, sourceSnapshots: new Map([["a.md", snapshot]]), toolbar: () => toolbar, captureReading: (...args) => capture.push(args), run: action => Promise.resolve().then(action).catch(error => errors.push(error.message)) };
  const info = { text: snapshot.text, lineStart: 0, lineEnd: 0 }; trackReadingSelection({ el: f.card, path: "a.md", info }, plugin, f.owner);
  f.doc.emit("pointerup"); assert.equal(toolbar.control.hidden, false); assert.equal(f.doc.activeElement, f.doc.body); toolbar.activate(); await tick();
  assert.deepEqual(capture[0].slice(0, 4), ["a.md", snapshot, 1, 4]);
  await new Promise(resolve => setTimeout(resolve, 5));
  const lines = f.doc.body.querySelectorAll(".orbit-comment-reading-line"); assert.equal(lines.length, 2); assert.notEqual(lines[0].style.top, lines[1].style.top); assert.notEqual(lines[0].style.backgroundColor, lines[1].style.backgroundColor);
  snapshot.text = info.text = "**plain passage**"; f.doc.emit("keyup", { key: "ArrowRight", shiftKey: true }); assert.equal(toolbar.snapshot.refused, false); toolbar.activate(); await tick(); assert.equal(errors.length, 0); assert.deepEqual(capture[1].slice(2, 4), [3, 6]);
  allowed = false; for (const refresh of plugin.readingRefresh) refresh(); await new Promise(resolve => setTimeout(resolve, 5)); assert.equal(toolbar.control.hidden, true); assert.equal(f.doc.body.querySelectorAll(".orbit-comment-reading-line").length, 0);
  f.owner.unload(); assert.equal(f.doc.listeners.get("selectionchange").size, 0); assert.equal(f.doc.listeners.get("keyup").size, 0); assert.equal(plugin.readingRefresh.size, 0);
});

test("Identity raw reaction mutation and JSON requests use guarded CommentsService rather than editing comments", async () => {
  const Identity = loadLocal(path.join(__dirname, "../../orbit-identity/src/plugin.js"), new Proxy({}, { get: () => class {} }));
  const calls = [], id = "123e4567-e89b-42d3-a456-426614174000";
  const plugin = { assertActive() {}, getActor: () => "alice", journal: { get: () => null }, commentsService: { react: (...args) => { calls.push(args); return args; }, reactions: id => ({ id }) } };
  const options = { expectedHeads: [], expectedCommentHeads: ["comment"], expectedTopicHeads: ["topic"] };
  await Identity.prototype.mutate.call(plugin, "reaction", `${id}--alice`, { commentId: id, value: "like" }, options);
  assert.deepEqual(calls[0], [id, "like", options]);
  await assert.rejects(Identity.prototype.mutate.call(plugin, "reaction", `${id}--bob`, { commentId: id, value: "like" }, options), /own|只能修改自己的评论回应/);
  await assert.rejects(Identity.prototype.mutate.call(plugin, "reaction", `${id}--alice`, { commentId: id, value: "like", text: "Other's text" }, options), /own|只能修改自己的评论回应/);
  await Identity.prototype.request.call(plugin, { operation: "comment.react", id, value: "neutral", ...options }); assert.equal(calls[1][1], "neutral");
  assert.deepEqual(await Identity.prototype.request.call(plugin, { operation: "comment.reactions", id }), { id });
});

test("captured editor selections cannot transfer to a replacement or renamed file before toolbar activation", async () => {
  const f = fixture(), Plugin = load("../../orbit-comments/src/plugin.js"), original = { path: "a.md" }, view = { file: { path: "a.md" }, editor: { getValue: () => "same text" } };
  const plugin = new Plugin(); plugin.app = f.app; plugin.active = true; f.api.comments.version = 1;
  await assert.rejects(plugin.captureOffsets(view, "same text", 0, 4, null, { file: original, path: "a.md" }), /changed/);
  view.file = original; original.path = "renamed.md";
  await assert.rejects(plugin.captureOffsets(view, "same text", 0, 4, null, { file: original, path: "a.md" }), /changed/); f.owner.unload();
});

test("a selection toolbar registers its cleanup on the lifetime it is given, so closing a window's lifetime leaves nothing in the plugin", () => {
  const f = fixture(), plugin = new Component(); plugin.load();
  const lifetime = plugin.addChild(new Component());
  const before = plugin.cleanups.length, delegate = { selectionLabel: () => "Use as the new range" };
  const toolbar = new SelectionToolbar(f.doc, delegate, { lifetime });
  assert.equal(plugin.cleanups.length, before);
  toolbar.show({ anchor: f.card, activate() {} });
  assert.equal(toolbar.label.textContent, "Use as the new range");
  plugin.removeChild(lifetime);
  assert.equal(toolbar.disposed, true);
  assert.equal(toolbar.control.isConnected, false);
  assert.equal(plugin.cleanups.length, before);
  plugin.unload(); f.owner.unload();
});

test("a thematic break line carries no text into Reading-view offset maps, also when written with spaces", () => {
  const { thematicBreak, formattedSectionMap } = require("../../orbit-core/comments/comment-ranges");
  for (const line of ["---", "***", "___", "- - -", " * * *", "_ _ _ _"]) assert.equal(thematicBreak(line), true, line);
  for (const line of ["--", "-\x01\x01", "- item", "* * x", "-*-"]) assert.equal(thematicBreak(line), false, line);
  const source = "Alpha beta\n- - -", map = formattedSectionMap(source, { text: source, lineStart: 0, lineEnd: 1 }, "Alpha beta");
  assert.equal(map.formatted, true);
  assert.deepEqual(map.sourceRange(0, 10), { from: 0, to: 10 });
});

test("the selection toolbar marks its button busy while the activation runs and refuses a second activation meanwhile", async () => {
  const doc = documentFixture(), lifetime = new Component(); lifetime.load();
  const createElement = doc.createElement;
  doc.createElement = tag => Object.assign(createElement(tag), { nodeType: 1 });
  const toolbar = new SelectionToolbar(doc, {}, { lifetime });
  let calls = 0, finish = null;
  toolbar.show({ anchor: null, activate: () => { calls += 1; return new Promise(resolve => { finish = resolve; }); } });
  toolbar.activate(); toolbar.activate();
  assert.equal(calls, 1);
  assert.equal(toolbar.control.getAttribute("aria-disabled"), "true");
  finish(); await tick(); await tick();
  assert.equal(toolbar.control.getAttribute("aria-disabled"), null);
  toolbar.activate();
  assert.equal(calls, 2);
  finish(); await tick();
  lifetime.unload();
});
