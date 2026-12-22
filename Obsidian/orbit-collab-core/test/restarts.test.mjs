import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("./load.cjs");

class Modal { constructor(app) { this.app = app; } open() {} close() {} }
class FakeStore { load() { return Promise.resolve(this); } }
const host = { Modal, setIcon() {} };
const reminders = loadLocal(path.join(testDir, "../reminders.js"), host, { overrides: { "./account-state": { AccountState: FakeStore } } });
const { reviewState } = loadLocal(path.join(testDir, "../../orbit-core/collab/review-state.js"), host);
const { computeReminders, ReminderService } = reminders;

const NOW = "2026-12-03T12:00:00.000Z";
const ev = (id, at, patch, parents = []) => ({ id, at, actor: "bob", parents, patch });
const task = (id, values, history, extra = {}) => ({ id, kind: "task", nativeKind: "task", values: { title: `Task ${id}`, status: "todo", owner: "bob", ...values }, conflicts: {}, ...(history ? { history } : {}), ...extra });
const decision = (id, values, history) => ({ id, kind: "decision", heads: [history.at(-1).id], conflicts: {},
  values: { title: `Decision ${id}`, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: ["alice"], quorum: 1, closesAt: "", status: "open", owner: "bob", ...values }, history });
const TASKS = [
  task("t-plain", { assignee: "alice" }, [ev("a1", "2026-11-20T10:00:00.000Z", { title: "Task t-plain", status: "todo", assignee: "alice", owner: "bob" })]),
  task("t-reopened", { assignee: "alice", due: "2026-12-20" }, [ev("b1", "2026-11-20T10:00:00.000Z", { status: "todo", assignee: "alice", due: "2026-12-20" }), ev("b2", "2026-11-25T10:00:00.000Z", { status: "done" }, ["b1"]), ev("b3", "2026-12-02T09:30:00.000Z", { status: "todo" }, ["b2"])]),
  task("t-moved", { assignee: "alice", due: "2026-12-04" }, [ev("c1", "2026-11-20T10:00:00.000Z", { status: "todo", assignee: "alice", due: "2026-11-28" }), ev("c2", "2026-12-01T08:00:00.000Z", { due: "2026-12-04" }, ["c1"])]),
  task("t-returned", { assignee: "bob", owner: "alice", status: "in-review" }, [ev("d1", "2026-11-20T10:00:00.000Z", { status: "todo", assignee: "bob", owner: "alice" }), ev("d2", "2026-11-22T10:00:00.000Z", { status: "in-review" }, ["d1"]), ev("d3", "2026-11-23T10:00:00.000Z", { status: "todo" }, ["d2"]), ev("d4", "2026-12-02T10:00:00.000Z", { status: "in-review" }, ["d3"])]),
  task("t-again", { assignee: "alice", due: "2026-12-30" }, [ev("e1", "2026-11-20T10:00:00.000Z", { status: "todo", assignee: "alice", due: "2026-12-30" }), ev("e2", "2026-11-21T10:00:00.000Z", { assignee: "carol" }, ["e1"]), ev("e3", "2026-12-02T11:00:00.000Z", { assignee: "alice" }, ["e2"])]),
  task("t-source", { assignee: "alice", due: "2026-12-30" }, null, { assignees: ["alice"], source: { path: "Tasks/Plan.md", line: 3 } }),
];
const DECISIONS = [
  decision("d-plain", {}, [ev("f1", "2026-11-20T10:00:00.000Z", { status: "open" })]),
  decision("d-reopened", {}, [ev("g1", "2026-11-20T10:00:00.000Z", { status: "open" }), ev("g2", "2026-11-25T10:00:00.000Z", { status: "closed", outcome: "a" }, ["g1"]), ev("g3", "2026-12-02T10:00:00.000Z", { status: "open", outcome: "" }, ["g2"])]),
  decision("d-resumed", { closesAt: "2026-12-10T12:00:00.000Z" }, [ev("h1", "2026-11-20T10:00:00.000Z", { status: "open", closesAt: "2026-11-30T12:00:00.000Z" }), ev("h2", "2026-12-01T09:00:00.000Z", { closesAt: "2026-12-10T12:00:00.000Z" }, ["h1"])]),
];
const PAGES = [
  { path: "Notes/Round one.md", info: { state: "pending", reviewers: ["alice"], decisionId: "", round: 1, authors: [] } },
  { path: "Notes/Round two.md", info: { state: "pending", reviewers: ["alice"], decisionId: "", round: 2, since: "2026-12-03T06:44:25.779Z", authors: [] } },
];
const MEMBERS = [{ id: "alice" }, { id: "bob" }, { id: "carol" }];
const SOURCE_HISTORY = [
  { schema: 1, id: "r-1", observedBy: "alice", at: "2026-11-20T10:00:00.000Z", action: "initial-index", actor: null, before: [], after: [{ id: "t-source", assignees: ["alice"], values: { status: "done", due: "2026-12-30" } }] },
  { schema: 1, id: "r-2", observedBy: "alice", at: "2026-12-02T15:00:00.000Z", action: "source-observation", actor: null, changes: "fields", before: [{ id: "t-source", values: { status: "done" } }], after: [{ id: "t-source", values: { status: "todo" } }] },
  { schema: 1, id: "r-3", observedBy: "alice", at: "2026-12-02T16:00:00.000Z", action: "source-observation", actor: null, changes: "fields", before: [{ id: "t-source", values: { status: "done" } }], after: [{ id: "t-source", values: { status: "todo" } }] },
];
const RC3_KEYS = [
  ["9222574d1fac7d7fc53b65b37fcc7a2f0e3d2e1eda4601b6de97b350f8cd7c3f", "assignment", "t-plain"],
  ["45aa1575b8836532a1f36293a72b50cd6350ace93a56b46e63db9428e293f1de", "assignment", "t-reopened"],
  ["586ad6abedd806fb775a8c445965e1088add9df22cd41c851b8610a392fdabde", "deadline", "t-moved"],
  ["2aafdd7dd4fea5dad2c0a831dba7a82ab40012402372570607fdad249fedae5b", "assignment", "t-returned"],
  ["ea3776a3cff920eb5652d6f40521ae8364b2e5ae0c564b07fcd50353fc16b30e", "assignment", "t-again"],
  ["7fe8dbc9999ec9220c775e1d555827ff05bf0825e68f787b42dd6a71af00a8ab", "assignment", "t-source"],
  ["19696272f5ff0bf631851eb1f67e3373ad6687e30368352c740b0c555960f266", "vote", "d-plain"],
  ["c6d352b82f0f936b40477ac1d4e88d013550a634875eb3aa95aa7625290e3a4e", "vote", "d-reopened"],
  ["6ced898883f7952a2ed8b7b03cf7033a8f6e2363ff87f8477e253cfc3bd942ce", "vote", "d-resumed"],
  ["26637098556f37ca3ce033fbcbeba65acee14d71275436a34ec29e01d93ac8d8", "page-review", "Notes/Round one.md"],
  ["abcb0bf2faccfb69addfbf4640dd8f3553e806deb5d9bd8cc7686f6bc6a2118e", "page-review", "Notes/Round two.md"],
];
const listing = (history = () => null) => computeReminders({ actor: "alice", tasks: TASKS, decisions: DECISIONS, pages: PAGES, members: MEMBERS, history, now: new Date(NOW) }).rows;

test("every to-do keeps the key RC3 computes for the same records, whether its subject started again or not", () => {
  assert.deepEqual(listing(id => (id === "t-source" ? SOURCE_HISTORY : null)).map(row => [row.id, row.category, row.targetId]), RC3_KEYS);
});

test("a to-do that started again carries the time of its start from the record's own history; one that never did carries none", () => {
  const since = Object.fromEntries(listing(id => (id === "t-source" ? SOURCE_HISTORY : null)).map(row => [row.targetId, row.since || ""]));
  assert.deepEqual(since, {
    "t-plain": "", "t-reopened": "2026-12-02T09:30:00.000Z", "t-moved": "2026-12-01T08:00:00.000Z", "t-returned": "2026-11-23T10:00:00.000Z",
    "t-again": "2026-12-02T11:00:00.000Z", "t-source": "2026-12-02T15:00:00.000Z",
    "d-plain": "", "d-reopened": "2026-12-02T10:00:00.000Z", "d-resumed": "2026-12-01T09:00:00.000Z",
    "Notes/Round one.md": "", "Notes/Round two.md": "2026-12-03T06:44:25.779Z",
  });
});

test("a slow device reopens a vote and reassigns a task strictly after their effective ancestors", () => {
  const later = "2026-12-02T10:10:00.000Z", slow = "2026-12-02T10:07:00.000Z";
  const vote = decision("vote", {}, [
    ev("c", slow, { status: "open" }, ["b"]),
    ev("b", later, { status: "closed" }, ["a"]),
    ev("a", "2026-12-02T10:00:00.000Z", { status: "open" }),
  ]);
  const item = task("task", { assignee: "alice" }, [
    ev("a", later, { status: "done", assignee: "bob" }),
    ev("b", slow, { status: "todo" }, ["a"]),
    ev("c", slow, { assignee: "alice" }, ["b"]),
  ]);
  const rows = computeReminders({ actor: "alice", tasks: [item], decisions: [vote], members: MEMBERS, now: new Date(NOW) }).rows;
  assert.equal(rows.find(row => row.category === "vote")?.since, "2026-12-02T10:10:00.001Z");
  assert.equal(rows.find(row => row.targetId === "task")?.since, "2026-12-02T10:10:00.002Z");
  assert.equal(vote.history[0].at, slow);
});

test("a task's start: only a move of its deadline starts its deadline to-do again, an intent counts once it completed, and a first record starts nothing", () => {
  const due = task("t-due", { assignee: "alice", due: "2026-12-30" }, [ev("k1", "2026-11-20T10:00:00.000Z", { status: "todo", assignee: "alice", due: "2026-12-02" }), ev("k2", "2026-12-01T08:00:00.000Z", { due: "2026-12-30" }, ["k1"])]);
  const own = task("t-own", { assignee: "alice", due: "2026-12-30" }, null, { assignees: ["alice"], source: { path: "Tasks/Own.md", line: 1 } });
  const records = [
    { schema: 1, id: "s-1", observedBy: "alice", at: "2026-11-20T10:00:00.000Z", action: "initial-index", actor: null, before: [], after: [{ id: "t-own", assignees: ["alice"], values: { status: "done" } }] },
    { schema: 1, id: "s-2", observedBy: "alice", at: "2026-12-01T09:00:00.000Z", action: "source-edit-intent", actor: "alice", taskId: "t-own", patch: { status: "todo" } },
    { schema: 1, id: "s-3", observedBy: "alice", at: "2026-12-01T09:00:01.000Z", action: "source-edit-completed", actor: "alice", taskId: "t-own", intent: "s-2" },
    { schema: 1, id: "s-4", observedBy: "alice", at: "2026-12-02T09:00:00.000Z", action: "source-edit-intent", actor: "alice", taskId: "t-own", patch: { status: "done" } },
  ];
  const rows = computeReminders({ actor: "alice", tasks: [due, own], members: MEMBERS, history: id => (id === "t-own" ? records : null), now: new Date(NOW) }).rows;
  assert.deepEqual(rows.map(row => [row.targetId, row.category, row.since || ""]), [["t-due", "assignment", ""], ["t-own", "assignment", "2026-12-01T09:00:00.000Z"]]);
  const plain = computeReminders({ actor: "alice", tasks: [own], members: MEMBERS, history: () => records.slice(0, 1), now: new Date(NOW) }).rows;
  assert.equal(plain[0].since, undefined, "a device's first record of the task is not a start");
});

test("a later review round carries the time it was requested (the round-2 shape of QA's page #p7io0i); round one carries none", () => {
  const id = "50c02042-dfb3-47e1-bc94-597b7f3ab8f5";
  const decisionOf = history => ({ id, kind: "decision", conflicts: {}, values: { status: history.at(-1).patch.status, outcome: history.at(-1).patch.outcome || "", owner: "yhyfhgs" }, history });
  const opened = { id: "v1", at: "2026-12-01T18:54:36.344Z", actor: "yhyfhgs", parents: [], patch: { status: "open" } };
  const closed = { id: "v2", at: "2026-12-01T19:42:07.847Z", actor: "yhyfhgs", parents: ["v1"], patch: { status: "closed", outcome: "approve" } };
  const reopened = { id: "v3", at: "2026-12-03T06:44:25.779Z", actor: "yhyfhgs", parents: ["v2"], patch: { status: "open", outcome: "" } };
  const ballots = [{ id: `${id}--yhyfhgs`, conflicts: {}, values: { decisionId: id, choices: ["approve"] }, history: [{ id: "b1", at: "2026-12-01T19:42:07.840Z", parents: [], patch: { choices: ["approve"] } }] }];
  const first = reviewState({ Reviewer: ["yhyfhgs"] }, { decision: decisionOf([opened]), ballots: [] });
  const second = reviewState({ Reviewer: ["yhyfhgs"] }, { decision: decisionOf([opened, closed, reopened]), ballots });
  assert.deepEqual([first.round, first.since], [1, undefined]);
  assert.deepEqual([second.state, second.round, second.since], ["pending", 2, "2026-12-03T06:44:25.779Z"]);
});

test("Identity's acknowledge and shown receipts count only when made at or after the reminder's start, and a new one is stamped at that start at the earliest", async () => {
  const values = new Map(), service = new ReminderService({ app: { vault: { configDir: ".obsidian" } } });
  Object.assign(service, { storeReady: true, store: { get: key => values.get(key), setMany: object => { for (const [key, value] of Object.entries(object)) values.set(key, value); }, flush: async () => {} } });
  service.accountStore = () => service.store;
  const start = Date.now() + 60000, row = { id: "a".repeat(64), since: new Date(start).toISOString() };
  values.set(`reminder.ack:${row.id}`, start - 86400000);
  assert.equal(service.receiptHolds("acknowledged", row), false, "an acknowledgment from before the start does not hold");
  assert.equal(service.receiptHolds("acknowledged", { id: row.id }), true, "without a start it holds as before");
  await service.record("acknowledged", [row.id], { since: new Map([[row.id, start]]) });
  assert.equal(values.get(`reminder.ack:${row.id}`), start, "a device whose clock runs behind still writes a receipt that holds");
  assert.equal(service.receiptHolds("acknowledged", row), true);
});

test("the reminder service reads a source task's history once, keeps teammate reopen records alongside own records, and lists the start after it loaded", async () => {
  const subscribers = new Set(), historyStore = { revision: 0, subscribe: fn => { subscribers.add(fn); return () => subscribers.delete(fn); } };
  const calls = [];
  const workspaceService = { historyStore, history: async (id, limit) => { calls.push([id, limit]); return [...SOURCE_HISTORY, { ...SOURCE_HISTORY[1], id: "r-9", observedBy: "bob", at: "2026-12-03T09:00:00.000Z" }]; } };
  const service = new ReminderService({ app: { vault: { configDir: ".obsidian" }, workspace: { trigger() {} } }, api: { getActor: () => "alice" }, workspaceService });
  service.started = true;
  service.schedule = () => {};
  assert.equal(service.historyOf("t-source"), null);
  service.watchHistory();
  await service.historyLoading;
  assert.deepEqual(calls, [["t-source", 200]]);
  assert.deepEqual(service.historyOf("t-source").map(record => record.id), ["r-1", "r-2", "r-3", "r-9"]);
  service.watchHistory();
  assert.equal(service.historyLoading, null, "nothing is read again while the history store has not changed");
  historyStore.revision = 1;
  service.watchHistory();
  await service.historyLoading;
  assert.equal(calls.length, 2, "a change of the history store reads it again");
  assert.equal(subscribers.size, 1);
  service.dispose();
  assert.equal(subscribers.size, 0);
});

test("computeReminders asks for the history store only for a task without a history of its own: a journal task never reaches it", () => {
  const asked = [];
  computeReminders({ actor: "alice", tasks: TASKS, members: MEMBERS, history: id => { asked.push(id); return id === "t-source" ? SOURCE_HISTORY : null; }, now: new Date(NOW) });
  assert.deepEqual(asked, ["t-source"]);
});
