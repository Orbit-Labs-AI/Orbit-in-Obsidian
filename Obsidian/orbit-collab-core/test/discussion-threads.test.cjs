"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const { documentFixture, Component, host, workspaceFixture } = require("./comment-dom.cjs");

const DISCUSSION_PATH = process.env.ORBIT_DISCUSSION_MODULE || path.join(__dirname, "../../orbit-core/comments/discussion.js");
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = () => new Promise(resolve => setTimeout(resolve, 40));
const load = () => loadLocal(DISCUSSION_PATH, host);
const at = minute => new Date(Date.UTC(2026, 10, 1, 10, minute)).toISOString();

function counted() {
  const original = host.MarkdownRenderer.render, calls = [];
  host.MarkdownRenderer.render = async (app, text, el) => { calls.push(text); el.textContent = text; };
  return { calls, restore: () => { host.MarkdownRenderer.render = original; } };
}

function threadFixture({ topics = 1, comments = 10, kind = "task", actor = "alice" } = {}) {
  const doc = documentFixture(), owner = new Component(); owner.load();
  const field = kind === "decision" ? "decisionId" : kind === "document" ? "documentId" : "taskId";
  const topicRecords = Array.from({ length: topics }, (_, index) => ({ id: `topic-${index}`, values: { owner: "alice", title: `Topic ${index}`, permission: "team" }, heads: [`th-${index}`], conflicts: {} }));
  const records = [];
  for (const topic of topicRecords) for (let index = 0; index < comments; index++) {
    records.push({ id: `${topic.id}-c${index}`, values: { owner: index % 2 ? "bob" : "alice", taskId: "", decisionId: "", documentId: "", [field]: topic.id, parentId: "", text: `Comment **${index}** of ${topic.id}`, deleted: false }, heads: [`h-${topic.id}-${index}`], conflicts: {}, history: [{ at: at(index) }] });
  }
  const likes = new Map(), lists = [], writes = [];
  let revision = 1;
  const api = {
    version: 1, getActor: () => actor, errors: () => [], refresh: async () => {}, workspace: { diagnostics: [] },
    journalRevision: () => String(revision),
    list: listed => { lists.push(listed); return listed === "comment" ? records : []; },
    get: (wanted, id) => (wanted === kind ? topicRecords.find(record => record.id === id) || null : wanted === "comment" ? records.find(record => record.id === id) || null : null),
    comments: {
      canWrite: () => true,
      revision: () => ({ expectedTopicHeads: ["th-0"] }),
      reactions: id => ({ like: likes.get(id) || 0, dislike: 0, own: likes.get(id) ? "like" : "neutral" }),
      react: async (id, value) => { writes.push(["react", id, value]); likes.set(id, value === "like" ? 1 : 0); revision++; },
      add: async args => { writes.push(["add", args]); return { id: "new" }; },
    },
  };
  const app = { document: doc, workspace: workspaceFixture(doc), plugins: { plugins: { "orbit-identity": { api, settings: { language: "en" } } } } };
  const bump = () => { revision++; };
  return { doc, owner, api, app, records, topicRecords, likes, lists, writes, bump, kind };
}
const mount = (renderDiscussion, f, topicId = "topic-0", options = {}) => {
  const card = f.doc.createElement("article"); f.doc.body.appendChild(card);
  return { card, thread: renderDiscussion(card, { app: f.app, owner: f.owner, topicKind: f.kind, topicId, drafts: new Map(), ...options }) };
};

test("a closed thread mounts only its toggle with the count: no body, no row and no Markdown render until it opens", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ topics: 50, comments: 10 }), renders = counted();
  try {
    const mounted = f.topicRecords.map(topic => mount(renderDiscussion, f, topic.id));
    await tick();
    assert.equal(renders.calls.length, 0);
    assert.equal(f.doc.body.querySelectorAll(".orbit-discussion-body").length, 0);
    assert.equal(f.doc.body.querySelectorAll(".orbit-discussion-comment").length, 0);
    assert.equal(mounted[0].thread.toggle.querySelector(".orbit-discussion-count").textContent, "10");
    mounted[3].thread.toggle.emit("click"); await tick();
    assert.equal(mounted[3].card.querySelectorAll(".orbit-discussion-comment").length, 10);
    assert.equal(f.doc.body.querySelectorAll(".orbit-discussion-body").length, 1);
    for (const item of mounted) item.thread();
  } finally { renders.restore(); f.owner.unload(); }
});

test("every mounted thread of an app shares one set of workspace listeners, released with the last thread", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ topics: 30, comments: 2 });
  const listeners = () => [...f.app.workspace.events.listeners.values()].reduce((total, set) => total + set.size, 0);
  const mounted = f.topicRecords.map(topic => mount(renderDiscussion, f, topic.id));
  assert.equal(listeners(), 4);
  for (const item of mounted) item.thread();
  assert.equal(listeners(), 0);
  f.owner.unload();
});

test("a closed thread follows its count on a journal change without building any row", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ topics: 3, comments: 2 }), renders = counted();
  try {
    const mounted = f.topicRecords.map(topic => mount(renderDiscussion, f, topic.id));
    f.records.push({ id: "late", values: { owner: "bob", taskId: "topic-1", decisionId: "", documentId: "", parentId: "", text: "Late", deleted: false }, heads: ["late"], conflicts: {}, history: [{ at: at(30) }] });
    f.bump(); f.app.workspace.trigger("orbit-collab:changed"); await settle();
    assert.equal(mounted[1].thread.toggle.querySelector(".orbit-discussion-count").textContent, "3");
    assert.equal(mounted[0].thread.toggle.querySelector(".orbit-discussion-count").textContent, "2");
    assert.equal(f.doc.body.querySelectorAll(".orbit-discussion-comment").length, 0);
    assert.equal(renders.calls.length, 0);
    for (const item of mounted) item.thread();
  } finally { renders.restore(); f.owner.unload(); }
});

test("liking a comment re-renders no comment's Markdown and keeps the other rows as the same nodes", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 10 }), renders = counted();
  try {
    const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
    thread.toggle.emit("click"); await tick();
    const before = card.querySelectorAll(".orbit-discussion-comment");
    assert.equal(before.length, 10);
    renders.calls.length = 0;
    const like = before[4].querySelectorAll("button").find(button => button.getAttribute("aria-label") === "Like");
    like.emit("click"); await tick(); await tick();
    f.app.workspace.trigger("orbit-collab:changed"); await settle();
    assert.deepEqual(f.writes.map(item => item[0]), ["react"]);
    assert.equal(renders.calls.length, 0);
    const after = card.querySelectorAll(".orbit-discussion-comment");
    assert.equal(after.length, 10);
    assert.deepEqual(after.map((row, index) => index === 4 || row === before[index]), after.map(() => true));
    assert.ok(after[4].querySelector(".orbit-discussion-reaction"));
    thread();
  } finally { renders.restore(); f.owner.unload(); }
});

test("a folded thread renders the Markdown of its visible rows only; unfolding renders the rest once", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 6 }), renders = counted();
  try {
    const { thread } = mount(renderDiscussion, f, "topic-0");
    thread.toggle.emit("click"); await tick();
    assert.deepEqual(renders.calls, ["Comment **5** of topic-0"]);
    thread.fold(false); await tick();
    assert.equal(renders.calls.length, 6);
    thread.fold(true); thread.fold(false); await tick();
    assert.equal(renders.calls.length, 6);
    thread();
  } finally { renders.restore(); f.owner.unload(); }
});

test("a row whose rendering failed is drawn on the next refresh while the rows drawn before stay", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 3 });
  const reactions = f.api.comments.reactions;
  let failing = true;
  f.api.comments.reactions = id => { if (failing && id === "topic-0-c1") throw new Error("Identity reloading"); return reactions(id); };
  const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
  thread.toggle.emit("click"); await tick();
  assert.match(card.querySelector(".orbit-discussion-status").textContent, /need attention/);
  failing = false; thread.refresh(); await tick();
  assert.equal(card.querySelectorAll(".orbit-discussion-comment").length, 3);
  assert.equal(card.querySelector(".orbit-discussion-status").hidden, true);
  thread(); f.owner.unload();
});

test("a reply draft on a document thread stays sendable when only its note was saved, and posts with the note's current revision", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ kind: "document", comments: 1 });
  let sourceHash = "a".repeat(64);
  const root = f.records[0]; root.id = "topic-0"; root.values.documentId = "topic-0";
  f.api.comments.revision = () => ({ expectedTopicHeads: [...root.heads], expectedSourceHash: sourceHash });
  const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
  thread.compose();
  const input = card.querySelectorAll("textarea")[0]; input.value = "Reply while the author edits"; input.emit("input");
  sourceHash = "b".repeat(64); thread.refresh();
  const send = card.querySelectorAll("button").find(button => button.textContent === "Send");
  assert.equal(send.disabled, false);
  assert.equal(card.querySelector(".orbit-discussion-stale").hidden, true);
  send.emit("click"); await tick(); await tick();
  const added = f.writes.find(item => item[0] === "add")[1];
  assert.equal(added.expectedSourceHash, "b".repeat(64));
  assert.deepEqual(added.expectedTopicHeads, root.heads);
  thread(); f.owner.unload();
});

test("a reply draft on a document thread turns stale when the thread itself changed", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ kind: "document", comments: 1 });
  const root = f.records[0]; root.id = "topic-0"; root.values.documentId = "topic-0";
  f.api.comments.revision = () => ({ expectedTopicHeads: [...root.heads], expectedSourceHash: "a".repeat(64) });
  const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
  thread.compose();
  const input = card.querySelectorAll("textarea")[0]; input.value = "Reply"; input.emit("input");
  root.heads = ["someone-replied"]; thread.refresh();
  assert.equal(card.querySelectorAll("button").find(button => button.textContent === "Send").disabled, true);
  assert.equal(card.querySelector(".orbit-discussion-stale").hidden, false);
  thread(); f.owner.unload();
});

test("a sent comment shows at once as pending, frees the composer, and becomes the saved comment without a second Markdown render", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 2 }), renders = counted();
  let finish;
  f.api.comments.add = args => { f.writes.push(["add", args]); return new Promise(resolve => { finish = resolve; }); };
  try {
    const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
    thread.compose();
    const input = card.querySelectorAll("textarea")[0]; input.value = "Fresh **note**"; input.emit("input"); await tick();
    renders.calls.length = 0;
    card.querySelectorAll("button").find(button => button.textContent === "Send").emit("click");
    assert.equal(input.value, "");
    const pending = card.querySelectorAll(".orbit-discussion-comment").find(row => row.classList.contains("is-pending"));
    assert.ok(pending);
    await tick(); await tick();
    assert.ok(renders.calls.includes("Fresh **note**"));
    f.records.push({ id: "saved", values: { owner: "alice", taskId: "topic-0", decisionId: "", documentId: "", parentId: "", text: "Fresh **note**", deleted: false }, heads: ["s"], conflicts: {}, history: [{ at: new Date().toISOString() }] });
    f.bump(); finish({ id: "saved" }); await tick(); f.app.workspace.trigger("orbit-collab:changed"); await settle();
    const rows = card.querySelectorAll(".orbit-discussion-comment");
    assert.equal(rows.length, 3);
    assert.equal(rows.some(row => row.classList.contains("is-pending")), false);
    assert.equal(renders.calls.filter(text => text === "Fresh **note**").length, 1);
    thread();
  } finally { renders.restore(); f.owner.unload(); }
});

test("a failed post keeps its text: back in the empty composer with the reason, or as a failed row with Retry and Edit while other text is being written", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 1 });
  let fail = true;
  f.api.comments.add = async args => { f.writes.push(["add", args]); if (fail) throw new Error("Topic changed. Review before commenting."); return { id: "ok" }; };
  const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
  thread.compose();
  let input = card.querySelectorAll("textarea")[0]; input.value = "First try"; input.emit("input");
  card.querySelectorAll("button").find(button => button.textContent === "Send").emit("click"); await tick(); await tick();
  assert.equal(card.querySelectorAll("textarea")[0].value, "First try");
  assert.match(card.querySelector(".orbit-discussion-error").textContent, /Topic changed/);
  card.querySelectorAll("button").find(button => button.textContent === "Send").emit("click");
  input = card.querySelectorAll("textarea")[0]; input.value = "Typed meanwhile"; input.emit("input"); await tick(); await tick();
  const failed = card.querySelectorAll(".orbit-discussion-comment").find(row => row.querySelector(".orbit-ui-mark-failed"));
  assert.ok(failed);
  assert.ok(failed.querySelectorAll("button").some(button => button.dataset.action === "retry"));
  fail = false;
  failed.querySelectorAll("button").find(button => button.dataset.action === "retry").emit("click"); await tick(); await tick(); await tick();
  assert.equal(f.writes.filter(item => item[0] === "add").length, 3);
  assert.equal(card.querySelectorAll(".orbit-discussion-comment").some(row => row.querySelector(".orbit-ui-mark-failed")), false);
  assert.equal(card.querySelectorAll("textarea")[0].value, "Typed meanwhile");
  thread(); f.owner.unload();
});

test("relative times share one formatter per language", () => {
  const { relativeTime } = load(), Original = Intl.RelativeTimeFormat;
  let made = 0;
  Intl.RelativeTimeFormat = class extends Original { constructor(...args) { super(...args); made++; } };
  try {
    for (let index = 0; index < 200; index++) relativeTime(new Date(Date.now() - (index + 2) * 3600000).toISOString());
    assert.equal(made, 1);
  } finally { Intl.RelativeTimeFormat = Original; }
});

test("typing in a composer reads no comment listing per keystroke", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 4 });
  const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
  thread.compose();
  const input = card.querySelectorAll("textarea")[0];
  input.value = "a"; input.emit("input");
  f.lists.length = 0;
  for (let index = 0; index < 20; index++) { input.value += "b"; input.emit("input"); }
  assert.deepEqual(f.lists, []);
  thread(); f.owner.unload();
});

test("threads share one comment listing per provider while Identity's journal revision holds", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ topics: 20, comments: 3 });
  const mounted = f.topicRecords.map(topic => mount(renderDiscussion, f, topic.id));
  f.lists.length = 0;
  for (const item of mounted) item.thread.refresh();
  assert.deepEqual(f.lists, []);
  f.bump();
  for (const item of mounted) item.thread.refresh();
  assert.deepEqual(f.lists, ["comment"]);
  for (const item of mounted) item.thread();
  f.owner.unload();
});

test("the discussion cleanup is idempotent and leaves no node, listener or child component behind", () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 2 });
  const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false, initiallyOpen: true });
  assert.ok(card.querySelector(".orbit-discussion-body"));
  thread(); thread();
  assert.equal(card.children.length, 0);
  assert.equal(f.owner.children.size, 0);
  assert.equal([...f.app.workspace.events.listeners.values()].reduce((total, set) => total + set.size, 0), 0);
  f.owner.unload();
});

test("only catalogued messages reach the thread: a provider error that carries a raw record identifier shows the generic text", async () => {
  const { renderDiscussion } = load(), f = threadFixture({ comments: 1 });
  f.api.comments.add = async () => { throw new Error("Record 6f1c2e9a-0000-4000-8000-000000000000 failed its check"); };
  const { card, thread } = mount(renderDiscussion, f, "topic-0", { collapsed: false });
  thread.compose();
  const input = card.querySelectorAll("textarea")[0]; input.value = "Hello"; input.emit("input");
  card.querySelectorAll("button").find(button => button.textContent === "Send").emit("click"); await tick(); await tick();
  const shown = card.querySelector(".orbit-discussion-error").textContent;
  assert.equal(shown.includes("6f1c2e9a"), false);
  assert.match(shown, /Could not save the comment/);
  assert.equal(card.querySelectorAll("textarea")[0].value, "Hello");
  thread(); f.owner.unload();
});

function documentThread(count) {
  const f = threadFixture({ topics: 1, comments: 0, kind: "document" });
  const base = { owner: "alice", taskId: "", decisionId: "", documentId: "topic-0", deleted: false };
  f.records.push({ id: "topic-0", values: { ...base, parentId: "", text: "First comment", resolved: false }, heads: ["h-root"], conflicts: {}, history: [{ at: at(0) }] });
  for (let index = 1; index < count; index++) f.records.push({ id: `reply-${index}`, values: { ...base, owner: index % 2 ? "bob" : "alice", parentId: "topic-0", text: `Reply ${index}` }, heads: [`h-${index}`], conflicts: {}, history: [{ at: at(index) }] });
  return f;
}

test("a folded card thread shows its first comment, then one line with the count of the earlier replies it folds, then the two newest; no line when nothing is folded", async () => {
  const { renderDiscussion } = load();
  for (const [count, earlier] of [[1, 0], [2, 0], [3, 0], [4, 1], [12, 9]]) {
    const f = documentThread(count);
    try {
      const { card, thread } = mount(renderDiscussion, f, "topic-0", { initiallyOpen: true, collapsed: true, peek: 2, pinRoot: true, foldStyle: "link" });
      await settle();
      const rows = [...card.querySelectorAll(".orbit-discussion-comment")], shown = rows.filter(row => !row.hidden);
      const line = card.querySelector(".orbit-discussion-earlier"), fold = card.querySelector(".orbit-discussion-fold");
      assert.equal(shown.length, Math.min(count, 3), `${count} comments`);
      assert.ok(shown[0].textContent.includes("First comment"), `${count}: the first comment leads`);
      if (!earlier) assert.equal(line, null, `${count}: no fold line`);
      else {
        assert.ok(line && line.textContent.includes(`Earlier replies: ${earlier}`), `${count}: ${line?.textContent}`);
        const siblings = [...line.parentNode.children];
        assert.equal(siblings.indexOf(line), siblings.indexOf(shown[0]) + 1, `${count}: the line follows the first comment`);
        assert.ok(shown.slice(1).every(row => siblings.indexOf(row) > siblings.indexOf(line)), `${count}: the newest replies follow the line`);
      }
      assert.ok(!fold || fold.hidden, `${count}: no fold link above the first comment`);
      if (earlier) {
        line.emit("click"); await settle();
        assert.equal([...card.querySelectorAll(".orbit-discussion-comment")].filter(row => !row.hidden).length, count);
        assert.equal(card.querySelector(".orbit-discussion-earlier"), null);
      }
      thread();
    } finally { f.owner.unload(); }
  }
});

test("a comment this device cannot read is a placeholder in its place: no content, no action of its own, counted, and the thread keeps its reply action", async () => {
  const { renderDiscussion } = load();
  const f = documentThread(2);
  f.api.held = (kind, id) => (kind === "comment" && id === "held-1" ? { key: "comment/held-1", kind: "comment", id: "held-1", hold: "newer", reason: "newer", paths: [] } : null);
  f.api.comments.heldIn = () => [{ id: "held-1", parentId: "topic-0", at: at(5), actor: "bob", hold: "newer", reason: "newer" }];
  f.records.push({ id: "reply-after", values: { owner: "alice", taskId: "", decisionId: "", documentId: "topic-0", parentId: "held-1", text: "Answer to the unreadable one", deleted: false }, heads: ["h-after"], conflicts: {}, history: [{ at: at(6) }] });
  try {
    const { card, thread } = mount(renderDiscussion, f, "topic-0", { initiallyOpen: true, collapsed: false });
    await settle();
    const held = card.querySelector(".is-held");
    assert.ok(held, "a placeholder row");
    assert.ok(held.textContent.includes("This comment cannot be read on this device.") && held.textContent.includes("Written by a newer build."), held.textContent);
    assert.equal(held.querySelector(".orbit-discussion-actions"), null);
    assert.ok(!held.textContent.includes("from a newer build"));
    assert.equal([...card.querySelectorAll(".orbit-discussion-comment")].length, 4);
    assert.equal(thread.count, 4);
    assert.ok(card.querySelector(".orbit-discussion-start"), "the thread keeps its reply action");
    thread();
  } finally { f.owner.unload(); }
});
