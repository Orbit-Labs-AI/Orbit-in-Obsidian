"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const loader = require("../../orbit-collab-core/test/load.cjs");

const HOST = { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, Modal: class {}, TFile: class {}, Setting: class {} };
const sandbox = loader.createSandbox(HOST);
const pages = sandbox.require(path.resolve(__dirname, "../src/agent-board.js"));
const { AgentBoard } = pages;
const notices = sandbox.require(path.resolve(__dirname, "../../orbit-core/collab/notices.js"));
const ids = sandbox.require(path.resolve(__dirname, "../../orbit-core/collab/identities.js"));
const refuse = message => Object.assign(new Error(message), { code: "INVALID_ARGUMENT" });
const item = (id, time, size = 10) => ({ id, time, out: { id, pad: "x".repeat(size) } });

test("the board is read in pages with a cursor: every item comes exactly once, also when newer items arrive between two pages", () => {
  const items = Array.from({ length: 45 }, (_, index) => item(`n${String(index).padStart(2, "0")}`, 1000 + index * 10));
  const seen = [];
  let cursor = null, arrived = [...items];
  for (let round = 0; round < 10; round++) {
    const page = pages.pageOf(arrived, { order: "newest", limit: 20, cursor });
    seen.push(...page.items.map(entry => entry.id));
    if (!page.next) break;
    cursor = pages.decodeCursor(page.next);
    arrived = [...arrived, item(`late${round}`, 5000 + round)];
  }
  assert.deepEqual(seen, items.map(entry => entry.id).reverse(), "a page reads on below the last item it gave, so later arrivals neither shift nor skip it");
  const oldest = pages.pageOf(items, { order: "oldest", limit: 5 });
  assert.deepEqual(oldest.items.map(entry => entry.id), ["n00", "n01", "n02", "n03", "n04"]);
  assert.equal(oldest.remaining, 40);
});

test("a page is cut to the size cap before its limit and says that more items wait, and an item larger than the cap still comes alone", () => {
  const items = Array.from({ length: 10 }, (_, index) => item(`i${index}`, 100 - index, 8000));
  const page = pages.pageOf(items, { order: "newest", limit: 10, maxBytes: 32768 });
  assert.equal(page.items.length, 4);
  assert.equal(page.trimmed, true);
  assert.ok(page.next);
  const huge = pages.pageOf([item("big", 1, 50000), item("small", 0)], { order: "newest", limit: 10, maxBytes: 32768 });
  assert.deepEqual(huge.items.map(entry => entry.id), ["big"]);
  assert.equal(pages.decodeCursor(huge.next).id, "big");
});

test("a page counts the UTF-8 bytes of its JSON, including separators, without skipping the first item of the next page", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ id: "n" + i, time: 100 - i, out: { pad: "你".repeat(1000) } }));
  const page = pages.pageOf(items);
  assert.equal(page.bytes, Buffer.byteLength(JSON.stringify(page.items.map(i => i.out))));
  assert.ok(page.bytes <= 32768 && page.trimmed);
  assert.equal(pages.pageOf(items, { cursor: pages.decodeCursor(page.next) }).items[0].id, items[page.items.length].id);
});

test("notify.get keeps the selected comment whole and marks any shortened context with its length without splitting an emoji", async () => {
  const { host } = boardHost({ list: [] });
  const body = "测".repeat(9999) + "!", context = "x".repeat(1999) + "😀".repeat(3500);
  const row = { id: "item", kind: "comment", commentId: "target", topicId: "root", topicKind: "document" };
  host.activityMap = () => new Map([[row.id, row]]);
  host.commentsPluginApi = () => ({ thread: async () => ({ comments: [
    { id: "root", author: "alice", body: context }, { id: "gone", deleted: true, body: "old" }, { id: "target", author: "alice", body },
  ] }) });
  const { thread } = await host.getRequest({ id: row.id });
  assert.deepEqual(thread.comments.map(c => c.id), ["root", "target"]);
  const [prior, selected] = thread.comments;
  assert.equal(selected.body.length, body.length);
  assert.ok(selected.body.endsWith("!") && !selected.truncated);
  assert.equal(prior.truncated, true);
  assert.equal(prior.length, context.length);
  assert.ok(context.startsWith(prior.body) && Buffer.from(prior.body).toString() === prior.body);
  assert.ok(Buffer.byteLength(prior.body + selected.body) <= 32768);
});

test("assignments and completions name their task, a page assignment does not, and to-dos sort by arrival without recording a visit", async () => {
  const { host } = boardHost({ list: [] }), time = Date.parse("2026-12-01T12:00:00Z");
  const task = { topicKind: "task", topicId: "t1" }, todo = { id: "todo", kind: "task", targetId: "t1", category: "assignment" };
  const rows = [{ id: "assigned", kind: "assignment", reason: "assigned-task", at: time - 1000, ...task },
    { id: "done", kind: "task", reason: "completed-your-task", at: time + 1000, ...task },
    { id: "page", kind: "assignment", reason: "assigned-page", at: time - 2000 }];
  host.activityMap = () => new Map(rows.map(r => [r.id, r]));
  host.todos = () => [todo];
  host.arrivals = (actor, input, options) => {
    assert.equal(actor, "bob");
    assert.equal(options.record, false);
    return new Map(input.map(r => [r.id, time]));
  };
  host.provider().get = (kind, id) => kind === "task" && id === "t1" ? { values: { title: "Plan", status: "done" } } : null;
  const page = await host.boardRequest({});
  assert.deepEqual(page.items.map(i => [i.id, i.task]), [["done", "t1"], ["todo", "t1"], ["assigned", "t1"], ["page", undefined]]);
  assert.equal(page.items[1].at, new Date(time).toISOString());
  for (const id of ["assigned", "done", "todo"]) assert.equal((await host.getRequest({ id })).taskInfo.title, "Plan");
});

test("without banners a board read in steps skips no to-do and invents no arrival time", async t => {
  const { createTeam, page, MINUTE } = await import("./helpers/member-devices.mjs");
  const team = createTeam(t, { files: { "Notes/plan.md": page(["# Plan"], { Owner: "carol" }) } });
  const todo = i => ({ id: i.toString(16).padStart(64, "0"), kind: "task", targetId: "t-" + i, category: "assignment", title: "Task " + i, reason: "Assigned to you" });
  const rows = Array.from({ length: 6 }, (_, i) => todo(i));
  const bob = await team.ready("bob", "bob", { reminders: () => rows.map(row => ({ ...row })) });
  await team.clock.until(bob.plugin.delivery.settings({ enabled: false }));
  const extra = Array.from({ length: 4 }, (_, i) => todo(10 + i));
  rows.push(...extra);
  await team.clock.advance(MINUTE);
  await bob.cycle();
  await team.clock.until(bob.plugin.snapshot({ fresh: true }));
  for (const order of ["newest", "oldest"]) {
    const seen = new Map();
    let cursor;
    for (let i = 0; i < 6; i++) {
      const result = await team.clock.until(bob.plugin.request({ operation: "notify.board", order, limit: 3, cursor }));
      for (const item of result.items) {
        assert.ok(!seen.has(item.id));
        seen.set(item.id, item.at);
      }
      if (!(cursor = result.next)) break;
      await team.clock.advance(3000);
    }
    assert.deepEqual([...seen.keys()].sort(), rows.map(r => r.id).sort());
    for (const { id } of extra) assert.ok(!seen.get(id) && !bob.plugin.device.seen[id]);
  }
});

test("a board query is refused when a field has a wrong value, and a cursor of the other order is refused", () => {
  assert.deepEqual({ ...pages.boardQuery({}, refuse), kinds: null }, { scope: "all", order: "newest", limit: 20, cursor: null, unread: false, kinds: null, path: "", thread: "" });
  for (const input of [{ scope: "mine-all" }, { order: "up" }, { limit: 0 }, { limit: 101 }, { cursor: "x" }, { unread: "yes" }, { kind: [] }, { kind: ["Bad Kind"] }, { path: "" }, { order: "oldest", cursor: "n:1:abc" }]) {
    assert.throws(() => pages.boardQuery(input, refuse), error => error.code === "INVALID_ARGUMENT", JSON.stringify(input));
  }
  assert.equal(pages.boardQuery({ kind: "message", unread: true }, refuse).kinds.has("message"), true);
});

function boardHost({ list, actor = "bob" }) {
  const values = new Map(), marked = [];
  const store = { get: key => values.get(key), stamp: () => 1, has: key => values.has(key), set: (key, value) => { values.set(key, value); },
    setMany: object => { for (const [key, value] of Object.entries(object)) { if (value === null) values.delete(key); else values.set(key, value); } },
    entries: prefix => new Map([...values].filter(([key]) => key.startsWith(prefix))) };
  const memberRead = new Set();
  const host = Object.create(AgentBoard.prototype);
  Object.assign(host, {
    delivery: {}, noticesMemo: { list }, threadCache: null, app: { vault: { getAbstractFileByPath: () => null } },
    provider: () => api, current: () => true, snapshot: async () => ({ api, actor, rows: [] }), notices: async () => list, store: () => store,
    activityMap: () => new Map(), todos: () => [], todoRead: () => false, review: () => null,
    noticeRowOf: (who, _path, notice, recipients) => (notices.notifiesMember(notice, recipients, who) ? { id: `row-${notice.id}`, at: Date.parse(notice.at) } : null),
    activityRead: row => memberRead.has(row.id),
    markReadIds: async (rows, read) => { marked.push([rows, read]); for (const id of rows) if (read) memberRead.add(id); else memberRead.delete(id); return { updated: rows.length }; },
  });
  const api = { getActor: () => actor, getMembers: () => [{ id: "alice" }, { id: "bob" }, { id: "dave" }] };
  return { host, values, marked, memberRead };
}

function addressed(id, at, to, extra = {}) {
  const recipients = ids.parseIdentities(to);
  const notice = notices.createNotice({ id, at, by: extra.by || "dave", agent: extra.agent === undefined ? { harness: "Codex", model: "GPT-6" } : extra.agent, to: notices.loginsOf(recipients), body: `Body of ${id}` });
  const from = [notices.noticeSender(notice), ...(extra.with ? ids.parseIdentities(extra.with) : [])];
  const addresses = notices.needsAddresses(recipients, from) ? notices.createAddresses({ id, at, by: notice.by, from, to: recipients }).valid : null;
  return { path: `Collaboration/records/notices/2026-12/${id}.json`, record: notice, ...(addresses ? { addresses } : {}) };
}

test("an agent identity reads and acknowledges its notices for itself: its member's read marks and another agent's stay as they were", async () => {
  const now = Date.now(), at = offset => new Date(now - offset).toISOString();
  const list = [
    addressed("1b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at(3000), ["bob@Claude Code@Opus 5.5", "alice"]),
    addressed("2b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at(2000), ["bob"]),
    addressed("3b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at(1000), ["bob@*"]),
  ];
  const { host, values, marked, memberRead } = boardHost({ list });
  const opus = { harness: "Claude Code", model: "Opus 5.5" }, fable = { harness: "Claude Code", model: "Fable 5.2" };
  const mine = await host.boardRequest({ operation: "notify.board", agent: opus, scope: "mine" });
  assert.deepEqual(mine.items.map(entry => entry.id), [list[2].record.id, list[0].record.id], "to the agent itself and to every agent of its member");
  assert.equal(mine.items[1].from.key, "dave@Codex@GPT-6");
  assert.deepEqual(mine.items[1].to.map(entry => entry.key), ["bob@Claude Code@Opus 5.5", "alice"]);
  assert.equal(mine.unread, 2);
  const member = await host.boardRequest({ operation: "notify.board", agent: opus, scope: "member" });
  assert.deepEqual(member.items.map(entry => entry.id), [list[1].record.id], "to its member");
  const acked = await host.ackRequest({ operation: "notify.ack", agent: opus, ids: [list[0].record.id] });
  assert.equal(acked.updated, 1);
  assert.equal((await host.boardRequest({ operation: "notify.board", agent: opus, scope: "mine", unread: true })).items.length, 1);
  assert.equal((await host.boardRequest({ operation: "notify.board", agent: fable, scope: "mine", unread: true })).items.length, 1, "another model of the same member keeps its own marks");
  assert.equal(marked.length, 0, "the agent's acknowledgement never marks the member's rows");
  assert.equal(memberRead.size, 0);
  assert.ok([...values.keys()].every(key => /^i[ax]:[0-9a-f]{16}(?::|$)/.test(key)), "agent marks and the identity registry are keys of their own");
  const asMember = await host.boardRequest({ operation: "notify.board", scope: "mine" });
  assert.deepEqual(asMember.items.map(entry => [entry.id, entry.read]), [[list[1].record.id, false]], "the member's own view lists what is addressed to the member, unread");
  await host.ackRequest({ operation: "notify.ack", ids: [list[1].record.id] });
  assert.deepEqual(marked, [[[`row-${list[1].record.id}`], true]], "the member's acknowledgement is the member's read mark");
  assert.equal((await host.boardRequest({ operation: "notify.board", agent: opus, scope: "member", unread: true })).items.length, 1, "and the agent's mark of the same notice stays unread");
  const known = await host.identitiesRequest({ operation: "notify.identities", agent: opus });
  assert.deepEqual(known.agents.map(entry => entry.key), ["bob@Claude Code@Fable 5.2", "bob@Claude Code@Opus 5.5", "dave@Codex@GPT-6"]);
  const one = await host.getRequest({ operation: "notify.get", agent: opus, id: list[0].record.id });
  assert.equal(one.body, `Body of ${list[0].record.id}`);
  await assert.rejects(host.getRequest({ operation: "notify.get", agent: fable, id: list[1].record.id + "x" }), error => error.code === "NOT_FOUND" || error.code === "INVALID_ARGUMENT");
});

test("a notice with several senders counts as sent for every one of them, and its item lists them, the poster first", async () => {
  const now = Date.now(), at = offset => new Date(now - offset).toISOString();
  const list = [addressed("4b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at(1000), ["alice"], { by: "dave", with: ["bob", "bob@Claude Code@Opus 5.5"] })];
  const { host } = boardHost({ list });
  const asBob = await host.boardRequest({ operation: "notify.board", scope: "sent" });
  assert.deepEqual(asBob.items.map(entry => entry.id), [list[0].record.id], "bob, a co-sender, finds it under sent");
  assert.deepEqual(asBob.items[0].senders.map(entry => entry.key), ["dave@Codex@GPT-6", "bob", "bob@Claude Code@Opus 5.5"]);
  assert.equal(asBob.items[0].from.key, "dave@Codex@GPT-6");
  assert.equal(asBob.items[0].read, true, "a sender never has it unread");
  const asOpus = await host.boardRequest({ operation: "notify.board", agent: { harness: "Claude Code", model: "Opus 5.5" }, scope: "sent" });
  assert.equal(asOpus.items.length, 1, "bob's Claude Code/Opus 5.5 is a sender too");
  const asFable = await host.boardRequest({ operation: "notify.board", agent: { harness: "Claude Code", model: "Fable 5.2" }, scope: "sent" });
  assert.equal(asFable.items.length, 0, "another agent of bob is not");
});
