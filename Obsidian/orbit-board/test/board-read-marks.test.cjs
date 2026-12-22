"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");
const { settle } = require("./helpers/tasks-fixture.cjs");

const COMMENT = "11111111-1111-4111-8111-111111111111";

function notifyWith(f, section, rows, extra = {}) {
  const read = [];
  const counts = { actor: "alice", todo: {}, activity: { [section]: Object.keys(rows).length }, keys: { [section]: Object.keys(rows) }, rows: { [section]: rows } };
  f.app.plugins.plugins["orbit-notify"] = {
    api: { version: 1, sections: () => counts, markRead: async (ids, value) => { read.push([...ids, value]); return { updated: ids.length }; }, ...extra },
  };
  return read;
}

async function mentionFixture(t) {
  const f = await realServiceFixture({ notes: { "Notes/Plan.md": "@alice please check the budget\n" } });
  t.after(() => f.cleanup());
  const lists = [], open = f.host.Modal.prototype.open;
  f.host.Modal.prototype.open = function opened() { if (this.options?.onApply) lists.push(this); return open.call(this); };
  const task = await f.createTask({ title: "Prepare the budget", assignees: ["alice"] });
  const mention = f.plugin.snapshot().tasks.find(record => record.nativeKind === "mention");
  const read = notifyWith(f, "mentions", { [`task:${mention.id}`]: ["row-1"] });
  f.view.selectTab("mentions", "@me");
  await f.settle();
  const row = () => f.view.board.querySelectorAll(".orbit-board-mention").find(node => node.dataset.focusKey === `${mention.id}-row`);
  const press = async action => { row().querySelectorAll("button").find(node => node.dataset.action === action).click(); await f.settle(); };
  const dialog = () => [...f.plugin.modals].find(modal => modal.candidate) || null;
  const error = () => row()?.querySelector(".is-error")?.textContent || "";
  return { ...f, task, mention, read, press, dialog, lists, error };
}

test("Convert to task marks the mention read once the task exists, not when the dialog is cancelled", async t => {
  const f = await mentionFixture(t);
  await f.press("convert-to-task");
  assert.ok(f.dialog(), "the dialog is open");
  assert.deepEqual(f.read, [], "opening the dialog marks nothing");
  f.dialog().close();
  await f.settle();
  assert.deepEqual(f.read, [], "cancelling keeps the mention waiting");
  await f.press("convert-to-task");
  f.dialog().form.emit("submit");
  await f.settle();
  assert.ok(!f.dialog(), "the conversion dialog closed");
  assert.equal(f.service.list().filter(record => record.values.sourceId === f.mention.id).length, 1);
  assert.deepEqual(f.read, [["row-1", true]]);
});

test("Link to task marks the mention read once it is linked, not when the list opens or closes without a choice", async t => {
  const f = await mentionFixture(t);
  await f.press("link-to-task");
  assert.equal(f.lists.length, 1, "the list is open");
  assert.deepEqual(f.read, [], "opening the list marks nothing");
  f.lists[0].close();
  await f.settle();
  assert.deepEqual(f.read, [], "closing it keeps the mention waiting");
  await f.press("link-to-task");
  await f.lists[1].run(f.task.id);
  await f.settle();
  assert.deepEqual([...f.stored(f.task.id).values.mentions], [f.mention.id]);
  assert.deepEqual(f.read, [["row-1", true]]);
});

test("Propose decision marks the mention read only when a decision was created", async t => {
  const f = await mentionFixture(t);
  const decisions = f.app.plugins.plugins["orbit-decisions"].api;
  const propose = result => {
    decisions.proposeFromTask = async () => result;
    return f.view.attemptMention(f.mention.id, "Propose decision", () => f.plugin.propose(f.mention.id));
  };
  await propose(null);
  await propose(undefined);
  assert.deepEqual(f.read, [], "a cancelled proposal, or a build of Orbit Decisions that reports none, marks nothing");
  await propose({ id: "d1" });
  await f.settle();
  assert.deepEqual(f.read, [["row-1", true]]);
});

test("After a failed link the mention stays unread until its source opens successfully", async t => {
  const f = await mentionFixture(t);
  let attempts = 0;
  f.service.linkMention = async () => { attempts++; throw new Error("Link refused."); };
  await f.press("link-to-task");
  await f.lists[0].run(f.task.id);
  await f.settle();
  assert.equal(attempts, 1);
  assert.deepEqual(f.read, [], "a refused link marks nothing");
  f.lists[0].close();
  f.identityApi.workspace.openSource = async () => { throw new Error("The note could not be opened."); };
  await f.view.openMention(f.mention);
  await f.settle();
  assert.deepEqual(f.read, []);
  assert.match(f.error(), /The note could not be opened\./);
  f.identityApi.workspace.openSource = async () => {};
  await f.view.openMention(f.mention);
  await f.settle();
  assert.deepEqual(f.read, [["row-1", true]]);
  assert.equal(f.error(), "");
});

test("A discussion is marked read once it opened; when it cannot be opened it stays unread", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const root = f.makeRecord("comment", COMMENT, {
    text: "@alice please look", owner: "bob", taskId: "", decisionId: "", documentId: COMMENT, parentId: "", resolved: false, deleted: false,
    anchor: { kind: "text", quote: "a passage", path: "Notes/a.md" },
  });
  const topic = {
    kind: "document", topicKind: "document", id: COMMENT, title: "a passage", path: "Notes/a.md", record: root, comments: [root],
    roots: [{ id: COMMENT, owner: "bob", resolved: false, heads: root.heads, at: root.history[0].at }],
    source: { status: "attached", from: 0 }, commentCount: 1, latest: root, lastActivity: root.history[0].at,
  };
  const discussion = Object.assign(() => {}, { refresh() {} });
  let reachable = false;
  const comments = { version: 1, topics: () => [topic], renderDiscussion: () => discussion, displayQuote() {}, reveal: async () => { if (!reachable) throw new Error("The note could not be opened."); } };
  f.app.plugins.plugins["orbit-comments"] = { api: comments };
  f.identityApi.comments = comments;
  const read = notifyWith(f, "discussions", { [`topic:document:${COMMENT}`]: ["row-1"] });
  f.view.selectTab("posts", "@me");
  f.bumpRevision();
  const open = async () => { f.view.board.querySelector(".orbit-board-post").click(); await settle(f); };
  await open();
  assert.match(f.view.statusText.textContent, /The note could not be opened\./);
  assert.deepEqual(read, []);
  reachable = true;
  await open();
  assert.deepEqual(read, [["row-1", true]]);
});

test("Opening what a notice links to marks the notice read once it opened, not when that failed", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const record = { schema: 1, id: "n1", at: new Date().toISOString(), by: "bob", authors: ["bob"], to: ["alice"], title: "Hello", body: "Please read.", paths: ["Notes/plan.md"] };
  const item = { id: "n1", kind: "notice", row: "row-1", mine: false, everyone: false, agent: false, read: false, record };
  const read = notifyWith(f, "notices", {}, { notices: () => ({ actor: "alice", items: [item] }), postNotice: async () => ({}) });
  f.view.selectTab("notices", "@me");
  let reachable = false;
  f.plugin.openNote = async () => { if (!reachable) throw new Error("The note could not be opened."); };
  const open = async () => { f.view.board.querySelectorAll("button").find(node => node.dataset.focusKey === "notice:n1-open").click(); await settle(f); };
  await open();
  assert.match(f.view.statusText.textContent, /The note could not be opened\./);
  assert.deepEqual(read, []);
  reachable = true;
  await open();
  assert.deepEqual(read, [["row-1", true]]);
});
