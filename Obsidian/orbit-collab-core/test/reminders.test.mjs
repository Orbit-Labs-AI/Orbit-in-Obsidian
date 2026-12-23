import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createListenerRegistry, createStubDocument } from "./helpers/stub-dom.mjs";

const require = createRequire(import.meta.url);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("./load.cjs");

const DEVICE = "11111111-2222-4333-8444-555555555555";
const DAY_MS = 86400000;
const OLD_RECEIPT_AGE_MS = 61 * DAY_MS;

class FakeStore {
  static reset(plan = {}) { FakeStore.plan = plan; FakeStore.instances = []; }
  constructor(app, options) {
    const plan = FakeStore.plan || {};
    this.options = options;
    this.entries = new Map(Object.entries(plan.seed || {}).map(([key, entry]) => [key, typeof entry === "object" ? { ...entry } : { value: entry, at: Date.now() }]));
    this.writable = true;
    this.failLoads = plan.failLoads || 0;
    this.loadDelayMs = plan.loadDelayMs || 0;
    this.loads = 0; this.touches = 0; this.flushes = 0; this.disposed = false;
    FakeStore.instances.push(this);
  }
  retryLoad() { return this.load(); }
  load() {
    this.loads++;
    if (FakeStore.plan.neverLoads) return new Promise(() => {});
    const failing = this.failLoads-- > 0;
    return new Promise((resolve, reject) => setTimeout(() => (failing ? reject(new Error("Unreadable state folder")) : resolve(this)), this.loadDelayMs));
  }
  has(key) { return this.entries.has(key); }
  get(key) { return this.entries.get(key)?.value; }
  stamp(key) { return this.entries.get(key)?.at ?? 0; }
  touch(key) {
    this.touches++;
    if (FakeStore.plan.touchThrows) throw new Error("State file is read-only because the persisted file exceeds 1 MiB.");
    this.entries.get(key).at = Date.now();
  }
  setMany(values) {
    if (FakeStore.plan.setThrows) throw new Error("State file is read-only because the persisted file exceeds 1 MiB.");
    for (const [key, value] of Object.entries(values)) this.entries.set(key, { value, at: Date.now() });
  }
  async flush() { this.flushes++; }
  async dispose() { this.disposed = true; }
  remote(keys) { this.options.onChange(new Set(keys)); }
}
FakeStore.reset();

class Modal {
  constructor(app) { this.app = app; this.contentEl = app.document.createElement("div"); app.document.body.appendChild(this.contentEl); }
  open() { this.onOpen?.(); }
  close() { this.onClose?.(); }
}

const host = { Modal, setIcon() {} };
const reminders = loadLocal(path.join(testDir, "../reminders.js"), host, { overrides: { "./account-state": { AccountState: FakeStore } } });
const { ReminderService, computeReminders, STORE_FIRST_LOAD_WAIT_MS, BOUNDARY_RECHECK_MAX_MS } = reminders;

const settle = () => new Promise(resolve => setImmediate(resolve));
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const daysFrom = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);

function task(id, values = {}, extra = {}) {
  return { id, kind: "task", nativeKind: "task", assignees: ["alice"], values: { title: `Task ${id}`, status: "todo", owner: "bob", ...values }, conflicts: {}, ...extra };
}

function decision(id, values = {}, history = []) {
  return {
    id, kind: "decision", heads: ["e1"], conflicts: {},
    values: { title: `Decision ${id}`, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: ["alice"], quorum: 1, closesAt: "", status: "open", owner: "bob", ...values },
    history: history.length ? history : [{ id: "e1", at: new Date(Date.now() - DAY_MS).toISOString(), actor: "bob", parents: [], patch: {} }],
  };
}

function fixture({ tasks = [], decisions = [], actor = "alice", device = DEVICE, notify = false } = {}) {
  const registry = createListenerRegistry(), document = createStubDocument(registry);
  const workspaceListeners = new Map(), triggered = [], warnings = [];
  const counts = { taskLists: 0, changed: 0, intervals: 0 };
  let journalRevision = 1;
  const app = {
    document,
    workspace: {
      on(name, handler) { workspaceListeners.set(name, [...(workspaceListeners.get(name) || []), handler]); return { name, handler }; },
      trigger(name, ...args) { triggered.push({ name, args }); for (const handler of workspaceListeners.get(name) || []) handler(...args); },
    },
    vault: {
      configDir: ".obsidian",
      adapter: { exists: async () => false, read: async () => "", write: async () => {} },
      on: (name, handler) => ({ name, handler }),
      getAbstractFileByPath: () => null,
      getConfig: () => [],
    },
    metadataCache: { on: (name, handler) => ({ name, handler }), getFileCache: () => null },
    plugins: { plugins: notify ? { "orbit-notify": { api: { version: 1 } } } : {}, enabledPlugins: new Set(notify ? ["orbit-notify"] : []) },
  };
  const workspace = { scopeError: "", diagnostics: [], recordsRevision: 1, scope: { version: 1, watchedFolders: [""] }, documents: new Map(), allowedSource: () => true };
  const lists = { task: tasks, decision: decisions, ballot: [], comment: [] };
  const api = {
    list(kind) { if (kind === "task") counts.taskLists++; return lists[kind] || []; },
    get: () => null,
    getActor: () => actor,
    getMembers: () => [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }],
    team: () => ({}),
    journalRevision: () => `${journalRevision}:`,
  };
  const status = document.createElement("div");
  const plugin = {
    app, api, workspaceService: workspace, journal: { errors: () => [], list: () => [] }, settings: { remindersEnabled: true, excludedFolders: [] }, settingsTrusted: true,
    getActor: () => actor, deviceId: () => device,
    registerEvent() {}, registerDomEvent() {}, registerInterval() { counts.intervals++; },
    addStatusBarItem: () => status, changed() { counts.changed++; }, setIssue() {}, notifyError() {},
    logger: { warn: event => warnings.push(event) },
  };
  return {
    app, plugin, api, workspace, lists, counts, triggered, warnings, status, document,
    names: () => triggered.map(entry => entry.name),
    bumpJournal: () => { journalRevision++; },
  };
}

async function started(service) {
  await service.start();
  await settle();
  return service;
}

test("the account store's first load and a receipt from another device tell Orbit Notify through orbit-reminders:changed, never through a suite-wide identity refresh", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: new Date(2026, 10, 22, 9, 0).getTime() });
  try {
    FakeStore.reset({ loadDelayMs: 1000 });
    const f = fixture({ tasks: [task("t1")] });
    const service = new ReminderService(f.plugin);
    const starting = service.start();
    await settle(); mock.timers.tick(STORE_FIRST_LOAD_WAIT_MS); await starting;
    service.list();
    mock.timers.tick(1000); await settle();
    assert.equal(service.storeReady, true);
    const store = FakeStore.instances[0];
    store.remote(["reminder.ack:abc"]);
    store.remote(["onboarding.v1"]);
    assert.equal(f.counts.changed, 0);
    assert.equal(f.names().includes("orbit-identity:changed"), false);
    assert.equal(f.names().filter(name => name === "orbit-reminders:changed").length, 2);
    service.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("reminders arm one timer for the next time a row can change instead of polling every minute", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: new Date(2026, 10, 22, 23, 0).getTime() });
  try {
    const due = dateKey(daysFrom(new Date(), 4));
    const f = fixture({ tasks: [task("t1", { due })], device: null, notify: true });
    const service = await started(new ReminderService(f.plugin));
    assert.deepEqual(service.list().map(row => row.reason), ["Assigned to you"]);
    assert.equal(f.counts.intervals, 0);
    assert.equal(f.counts.taskLists, 1);
    mock.timers.tick(30 * 60000);
    assert.equal(f.counts.taskLists, 1);
    mock.timers.tick(30 * 60000 + 1);
    assert.equal(f.counts.taskLists, 2);
    assert.equal(f.names().filter(name => name === "orbit-reminders:changed").length, 1);
    assert.deepEqual(service.list().map(row => row.reason), ["Due soon"]);
    service.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("a computer that slept past the next change catches up within the recheck limit of waking, and an idle timer computes nothing", async () => {
  const start = new Date(2026, 10, 22, 1, 0).getTime();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start });
  try {
    const f = fixture({ tasks: [task("t1", { due: dateKey(daysFrom(new Date(start), 4)) })], device: null, notify: true });
    const service = await started(new ReminderService(f.plugin));
    service.list();
    mock.timers.tick(BOUNDARY_RECHECK_MAX_MS);
    mock.timers.tick(BOUNDARY_RECHECK_MAX_MS);
    assert.equal(f.counts.taskLists, 1);
    mock.timers.setTime(start + 2 * DAY_MS);
    mock.timers.tick(BOUNDARY_RECHECK_MAX_MS);
    assert.equal(f.counts.taskLists, 2);
    assert.equal(f.names().filter(name => name === "orbit-reminders:changed").length, 1);
    service.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("listing again without a change of its inputs computes nothing, and a change of records, journal or comments computes again", async () => {
  const f = fixture({ tasks: [task("t1")], device: null, notify: true });
  const service = await started(new ReminderService(f.plugin));
  service.list(); service.list(); service.list();
  assert.equal(f.counts.taskLists, 1);
  f.app.workspace.trigger("orbit-workspace:changed", { revision: 2, recordsRevision: 1, documentsRevision: 2, records: { changed: [], removed: [], headsOnly: [] }, documents: { changed: ["Notes/a.md"], removed: [] } });
  service.list();
  assert.equal(f.counts.taskLists, 1);
  f.workspace.recordsRevision++;
  service.list();
  assert.equal(f.counts.taskLists, 2);
  f.bumpJournal();
  service.list();
  assert.equal(f.counts.taskLists, 3);
  f.app.workspace.trigger("orbit-comments:changed");
  service.list();
  assert.equal(f.counts.taskLists, 4);
  f.app.workspace.trigger("orbit-workspace:changed", { records: null, documents: null });
  service.list();
  assert.equal(f.counts.taskLists, 5);
  const first = service.list()[0];
  first.title = "changed by a caller";
  assert.equal(service.list()[0].title, "Task t1");
  service.dispose();
});

test("a vote whose page is deleted is a to-do again as soon as Orbit has read that it was kept", async () => {
  const f = fixture({ decisions: [decision("d1")], device: null, notify: true }), { plugins } = f.app.plugins;
  let fact = null;
  plugins["orbit-identity"] = { api: { version: 1, documentLifecycle: { version: 1, status: path => ({ state: "deleted", path }) }, references: { version: 1, ready: () => true, recordState: () => fact } } };
  plugins["orbit-decisions"] = { api: { version: 1, documentBound: () => ({ path: "Notes/a.md", at: 1, by: "bob", commit: "" }) } };
  const service = await started(new ReminderService(f.plugin)), listed = () => service.list().map(row => row.targetId);
  assert.deepEqual(listed(), []);
  fact = { state: "kept" };
  f.app.workspace.trigger("orbit-references:changed", {});
  assert.deepEqual(listed(), ["d1"]);
  service.dispose();
});

test("a task that is archived or deleted with its page is a reminder no more, and is one again when the page is back and while Orbit has not read what became of it", async t => {
  const f = fixture({ tasks: [task("t1"), task("t2", { status: "in-review", createdBy: "alice" }, { assignees: ["bob"] })], device: null, notify: true });
  f.lists.comment = ["t1", "t2"].map(taskId => ({ id: `about-${taskId}`, kind: "comment", conflicts: {}, values: { text: "@Alice please look", owner: "bob", taskId } }));
  let fate = null, read = true;
  f.app.plugins.plugins["orbit-identity"] = { api: { version: 1, references: { version: 1, ready: () => read, recordState: () => fate } } };
  const service = await started(new ReminderService(f.plugin)), all = ["t1 assignment", "t1 comment-mention", "t2 assignment", "t2 comment-mention"];
  t.after(() => service.dispose());
  const listed = (state, isRead = true) => {
    fate = state && { state };
    read = isRead;
    f.app.workspace.trigger("orbit-references:changed", {});
    return service.list().map(row => `${row.targetId} ${row.category}`).sort();
  };
  assert.deepEqual(listed(null), all);
  assert.deepEqual(listed("archived"), ["t1 comment-mention", "t2 comment-mention"]);
  assert.deepEqual(listed("deleted"), []);
  assert.deepEqual(listed("archived", false), all);
  for (const state of ["kept", null]) assert.deepEqual(listed(state), all);
});

test("a review to-do follows the reviewers, authors and round start without a journal change", async t => {
  const f = fixture({ device: null, notify: true });
  const page = { path: "Docs/Plan.md", state: "pending", round: 1, reviewers: ["bob"], authors: ["bob"] };
  f.plugin.reviewService = { list: () => [page], describe() {} };
  const service = await started(new ReminderService(f.plugin));
  t.after(() => service.dispose());
  assert.deepEqual(service.list(), []);
  page.reviewers = ["alice"];
  f.app.workspace.trigger("orbit-workspace:changed", { documents: { changed: [page.path], removed: [] } });
  assert.deepEqual(service.list().map(r => r.category), ["page-review"]);
  page.updated = 123;
  service.list();
  assert.equal(f.counts.taskLists, 2);
  page.reviewers = ["bob"];
  assert.deepEqual(service.list(), []);
  Object.assign(page, { state: "changes-requested", round: 2, since: "2026-01-01T00:00:00Z" });
  assert.deepEqual(service.list(), []);
  page.authors = ["alice"];
  assert.deepEqual(service.list().map(r => r.category), ["page-revise"]);
  page.since = "2026-01-02T00:00:00Z";
  assert.equal(service.list()[0].since, page.since);
});

test("reminders read the workspace's shared snapshot instead of a copied task list", async () => {
  const f = fixture({ device: null, notify: true });
  const shared = Object.freeze([Object.freeze(task("t1"))]);
  f.workspace.snapshot = () => ({ revision: 1, size: 1, records: shared, has: id => id === "t1", get: id => (id === "t1" ? shared[0] : null) });
  f.plugin.journal.list = kind => (kind === "task" ? [task("t1"), task("j1")] : []);
  const service = await started(new ReminderService(f.plugin));
  assert.deepEqual(service.list().map(row => row.targetId), ["t1", "j1"]);
  assert.equal(f.counts.taskLists, 0);
  service.dispose();
});

test("receipt upkeep never makes the listing fail: a read-only store is left alone and a failed write is reported once", async () => {
  const f = fixture({ tasks: [task("t1")] });
  const id = computeReminders({ actor: "alice", tasks: [task("t1")] }).rows[0].id;
  FakeStore.reset({ seed: { [`reminder.shown:${id}`]: { value: 1, at: Date.now() - OLD_RECEIPT_AGE_MS } }, touchThrows: true });
  const service = await started(new ReminderService(f.plugin));
  const store = FakeStore.instances[0];
  const rows = service.list();
  assert.doesNotThrow(() => service.keepAlive(rows));
  assert.doesNotThrow(() => service.keepAlive(rows));
  assert.deepEqual(f.warnings, ["reminders.keep-alive-failed"]);
  store.writable = false;
  const touches = store.touches;
  service.keepAlive(rows);
  assert.equal(store.touches, touches);
  FakeStore.plan.setThrows = true;
  store.entries.clear();
  await service.refresh();
  assert.match(f.status.textContent, /1/);
  assert.deepEqual(f.warnings, ["reminders.keep-alive-failed", "reminders.shown-failed"]);
  service.dispose();
});

test("a reminder acknowledged in the account is not pending in the first listing after a start", async () => {
  const f = fixture({ tasks: [task("t1")] });
  const id = computeReminders({ actor: "alice", tasks: [task("t1")] }).rows[0].id;
  FakeStore.reset({ seed: { [`reminder.ack:${id}`]: Date.now() }, loadDelayMs: 20 });
  const service = new ReminderService(f.plugin);
  await service.start();
  assert.equal(service.list()[0].acknowledged, true);
  service.dispose();
});

test("an account store that failed to load signals recovery, and an acknowledgement retries it at once", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: new Date(2026, 10, 22, 9, 0).getTime() });
  try {
    FakeStore.reset({ failLoads: 1 });
    const f = fixture({ tasks: [task("t1")] });
    const service = new ReminderService(f.plugin);
    const starting = service.start();
    await settle(); mock.timers.tick(0); await settle();
    mock.timers.tick(STORE_FIRST_LOAD_WAIT_MS); await starting;
    const store = FakeStore.instances[0];
    assert.equal(store.loads, 1);
    assert.equal(service.storeReady, false);
    assert.deepEqual(f.warnings, ["reminders.store-load-failed"]);
    mock.timers.tick(60000); await settle();
    assert.equal(store.loads, 1);
    store.options.onReadRecovery();
    await settle(); mock.timers.tick(0); await settle();
    assert.equal(store.loads, 2);
    assert.equal(service.storeReady, true);
    service.dispose();

    FakeStore.reset({ failLoads: 1 });
    const g = fixture({ tasks: [task("t1")] });
    const other = new ReminderService(g.plugin);
    const startingOther = other.start();
    await settle(); mock.timers.tick(0); await settle();
    mock.timers.tick(STORE_FIRST_LOAD_WAIT_MS); await startingOther;
    const id = other.list()[0].id;
    const acknowledging = other.acknowledge(id);
    await settle(); mock.timers.tick(0); await settle();
    assert.deepEqual(await acknowledging, { id, acknowledged: true, deviceLocal: false });
    assert.equal(other.list()[0].acknowledged, true);
    other.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("a held ballot cannot trigger a tie-break, another vote, an extension reminder or a request to close voting", () => {
  const now = new Date("2026-12-20T10:00:00Z"), closesAt = new Date(now.getTime() - 3600000).toISOString();
  const vote = decision("11111111-1111-4111-8111-111111111111", { closesAt, eligible: ["alice", "bob", "carol"], owner: "alice" },
    [{ id: "e1", at: new Date(now.getTime() - 2 * DAY_MS).toISOString(), actor: "alice", parents: [], patch: {} }]);
  const ballot = (owner, choice) => {
    const values = { decisionId: vote.id, choices: [choice], otherText: "", withdrawn: false, owner };
    return { id: vote.id + "--" + owner, heads: [owner], values, conflicts: {},
      history: [{ id: owner, at: new Date(now.getTime() - DAY_MS).toISOString(), actor: owner, parents: [], patch: values }] };
  };
  const ballots = [ballot("alice", "a"), ballot("carol", "b")];
  const categories = (actor, patch, heldBallots, readable = ballots) => computeReminders({
    actor, decisions: [{ ...vote, values: { ...vote.values, ...patch } }], ballots: readable, heldBallots, now,
    team: { tieBreaker: "alice", decisionFormat: 2 },
  }).rows.map(row => row.category);
  const held = id => Number(id === vote.id);
  assert.deepEqual(categories("alice", {}, null), ["decision-tie"]);
  assert.deepEqual(categories("alice", {}, held), []);
  assert.deepEqual(categories("bob", { closesAt: "" }, held), []);
  assert.deepEqual(categories("alice", { quorum: 3 }, held), []);
  assert.deepEqual(categories("alice", { closesAt: "", eligible: ["alice", "carol"] }, held), []);
});

test("the reminder listing reads Identity's holds once, only for the affected decision, and restores the request when the journal recovers", () => {
  const f = fixture({ decisions: [decision("d1"), decision("d2")] });
  const service = new ReminderService(f.plugin);
  let records = [{ kind: "ballot", id: "d1--alice" }], reads = 0;
  f.api.held = () => { reads++; return { records }; };
  const targets = () => service.currentListing().rows.map(r => r.targetId);
  try {
    assert.deepEqual(targets(), ["d2"]);
    assert.deepEqual(targets(), ["d2"]);
    assert.equal(reads, 1);
    records = [];
    f.bumpJournal();
    assert.deepEqual(targets().sort(), ["d1", "d2"]);
  } finally { service.dispose(); }
});

test("a held ballot only suppresses its own voter's invitation while voting is open", () => {
  const f = fixture({ decisions: [decision("d1", { eligible: ["alice", "bob"] })] });
  const service = new ReminderService(f.plugin);
  let records = [{ kind: "ballot", id: "d1--bob" }];
  f.api.held = () => ({ records });
  const requests = () => service.currentListing().rows.map(row => row.category);
  try {
    assert.deepEqual(requests(), ["vote"]);
    records.push({ kind: "ballot", id: "d1--alice" });
    f.bumpJournal();
    assert.deepEqual(requests(), []);
    records = [{ kind: "decision", id: "d1" }];
    f.bumpJournal();
    assert.deepEqual(requests(), []);
  } finally { service.dispose(); }
});

test("each decision names the next time its reminders change: its deadline, then the end of the counting grace", () => {
  const now = new Date(2026, 10, 22, 10, 0);
  const closesAt = new Date(now.getTime() + 2 * 3600000).toISOString();
  const vote = decision("d1", { closesAt }, [{ id: "e1", at: new Date(now.getTime() - 3600000).toISOString(), actor: "bob", parents: [], patch: {} }]);
  const before = computeReminders({ actor: "alice", decisions: [vote], now });
  assert.deepEqual(before.rows.map(row => row.category), ["vote"]);
  assert.equal(before.nextChangeAt, Date.parse(closesAt));
  const counting = computeReminders({ actor: "alice", decisions: [vote], team: { decisionFormat: 2 }, now: new Date(Date.parse(closesAt) + 1000) });
  assert.equal(counting.nextChangeAt, Date.parse(closesAt) + 2 * 60000);
  const ended = computeReminders({ actor: "alice", decisions: [vote], now: new Date(Date.parse(closesAt) + 1000) });
  assert.deepEqual(ended.rows.map(row => row.category), ["decision-ended"]);
  assert.equal(ended.nextChangeAt, new Date(2026, 10, 23).getTime());
  assert.equal(computeReminders({ actor: "", decisions: [vote], now }).nextChangeAt, Infinity);
});

test("a page's review decision reminds nobody as a vote, by the suite's one review-decision rule", () => {
  const review = decision("d2", { title: "审阅：Spec", options: [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }] });
  const other = decision("d3", { title: "审阅：Spec", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
  assert.deepEqual(computeReminders({ actor: "alice", decisions: [review, other] }).rows.map(row => row.targetId), ["d3"]);
});

test("the navigation matrix loads without the reminder service, the account state or the relevance rules", () => {
  const required = [];
  const watched = {};
  for (const name of ["./reminders", "./account-state", "./relevance"]) Object.defineProperty(watched, name, { enumerable: true, get() { required.push(name); return {}; } });
  const targets = loadLocal(path.join(testDir, "../reminder-targets.js"), host, { overrides: watched });
  assert.equal(typeof targets.openReminderTarget, "function");
  assert.deepEqual(required, []);
  assert.equal(typeof reminders.openReminderTarget, "function");
});

test("a decision to-do opens where Board opens the decision: at its block in its note, else in its details; a decision comment opens the details at the comment", async () => {
  const opened = [], located = new Map([["d1", { path: "Notes/plan.md", line: 7 }]]);
  const files = new Set(["Notes/plan.md"]);
  const app = {
    vault: { getAbstractFileByPath: path => (files.has(path) ? { path } : null) },
    plugins: { plugins: { "orbit-decisions": { api: { version: 1, locate: async id => located.get(id) || null, openDecision: (id, options) => { opened.push([id, options]); return "details"; } } } } },
  };
  const revealed = [];
  const targets = loadLocal(path.join(testDir, "../reminder-targets.js"), host, { overrides: { "./reveal": { revealInNote: async (_app, place) => { revealed.push(place); return "note"; }, lineKey: () => "", blockKey: () => "" } } });
  assert.equal(await targets.openReminderTarget(app, { kind: "decision", targetId: "d1", category: "vote" }), "note");
  assert.deepEqual(revealed, [{ path: "Notes/plan.md", line: 7 }]);
  assert.equal(await targets.openReminderTarget(app, { kind: "decision", targetId: "d2", category: "vote" }), "details");
  assert.equal(await targets.openReminderTarget(app, { kind: "decision", targetId: "d1", commentId: "c1" }), "details");
  assert.deepEqual(opened, [["d2", undefined], ["d1", { commentId: "c1" }]]);
});

test("a task to-do opens where Board's row opens the task: a line in a note at that line, a task kept in a member's task document in its details", async () => {
  const shown = [], revealed = [];
  const app = { vault: { getAbstractFileByPath: () => null }, plugins: { plugins: { "orbit-board": { api: { version: 1, openTask: (id, options) => { shown.push([id, options]); return "details"; } } } } } };
  const records = { t1: { id: "t1", source: { path: "Notes/a.md", line: 3, text: "- [ ] Write it" }, values: {} }, t2: { id: "t2", source: { path: "团队/成员与分工/Bob (@bob)/任务与待办.md", line: 9, managed: true }, values: {} } };
  const targets = loadLocal(path.join(testDir, "../reminder-targets.js"), host, { overrides: { "./reveal": { revealInNote: async (_app, place) => { revealed.push(place.path); return "note"; }, lineKey: () => "k", blockKey: () => "b" } } });
  const get = (kind, id) => (kind === "task" ? records[id] || null : null);
  assert.equal(await targets.openReminderTarget(app, { kind: "task", targetId: "t1", category: "assignment" }, { get }), "note");
  assert.equal(await targets.openReminderTarget(app, { kind: "task", targetId: "t2", category: "assignment" }, { get }), "details");
  assert.equal(await targets.openReminderTarget(app, { kind: "task", targetId: "t1", commentId: "c9" }, { get }), "details");
  assert.deepEqual(revealed, ["Notes/a.md"]);
  assert.deepEqual(shown, [["t2", undefined], ["t1", { commentId: "c9" }]]);
});

test("opening a decision reminder asks Orbit Decisions for its details, and a missing plugin says what to enable", async () => {
  const opened = [];
  const app = { plugins: { plugins: { "orbit-decisions": { api: { version: 1, openDecision: (id, options) => { opened.push([id, options]); return "shown"; } } } } } };
  assert.equal(await reminders.openReminderTarget(app, { kind: "decision", targetId: "d1", commentId: "c1" }), "shown");
  assert.deepEqual(opened, [["d1", { commentId: "c1" }]]);
  await assert.rejects(() => reminders.openReminderTarget({ plugins: { plugins: {} } }, { kind: "task", targetId: "t1", category: "assignment" }), /Orbit Board/);
});

test("the fallback dialog keeps its rows while nothing they show changes, and marks a pressed action busy until it settles", async () => {
  FakeStore.reset();
  const f = fixture({ tasks: [task("t1")], device: null });
  const service = await started(new ReminderService(f.plugin));
  await service.show();
  const [modal] = service.modals;
  const heading = modal.contentEl.querySelector("h2");
  assert.ok(heading);
  f.app.workspace.trigger("orbit-identity:changed");
  assert.equal(modal.contentEl.querySelector("h2"), heading);
  let release = null;
  service.acknowledge = () => new Promise(resolve => { release = resolve; });
  const button = modal.contentEl.querySelector('[data-action="acknowledge"]');
  button.click();
  assert.equal(button.getAttribute("aria-disabled"), "true");
  button.click();
  release({});
  await settle();
  assert.notEqual(button.getAttribute("aria-disabled"), "true");
  modal.close();
  service.dispose();
});

test("a review that was acknowledged for one page does not count for the next page that takes its name", async t => {
  const f = fixture({ device: null, notify: true }), path = "Docs/Weekly.md", page = { path, state: "pending", round: 1, reviewers: ["alice"], authors: ["bob"] };
  let names = null;
  f.plugin.moves = { names: () => names };
  f.plugin.reviewService = { list: () => [page], describe() {} };
  const service = await started(new ReminderService(f.plugin)), listed = () => service.list().map(({ since, acknowledged }) => [since || "", acknowledged]);
  t.after(() => service.dispose());
  const takes = at => { names = [{ path, took: at && { sha: "a".repeat(40), at } }]; f.app.workspace.trigger("orbit-moves:changed"); };
  await service.acknowledge(service.list()[0].id);
  assert.deepEqual(listed(), [["", true]], "what is not known yet changes nothing");
  takes(0);
  assert.deepEqual(listed(), [["", true]]);
  const later = Date.now() + 1000;
  takes(later);
  assert.deepEqual(listed(), [[new Date(later).toISOString(), false]]);
  await service.acknowledge(service.list()[0].id);
  assert.equal(service.list()[0].acknowledged, true);
  Object.assign(page, { round: 2, since: new Date(later + 1000).toISOString() });
  f.app.workspace.trigger("orbit-reviews:changed");
  assert.equal(service.list()[0].since, page.since, "a later round began after that");
});

test("review to-dos read the review service's written front matter, so a step shows in the reminders before Obsidian indexes the page", async () => {
  const f = fixture({ device: null, notify: true });
  const file = { path: "Agent/p.md", extension: "md" };
  const before = { origin: "agent", status: "review", orbit_reviewers: ["alice"], orbit_review: "pending", Author: [] };
  let written = null, indexReads = 0;
  f.app.vault.getAbstractFileByPath = filePath => (filePath === file.path ? file : null);
  f.app.metadataCache.getFileCache = () => { indexReads++; return { frontmatter: before }; };
  f.workspace.documents = new Map([[file.path, { file, source: { path: file.path } }]]);
  f.plugin.reviewService = { pageFiles: () => [file], frontmatterOf: () => written || before };
  const service = await started(new ReminderService(f.plugin));
  assert.deepEqual(service.list().map(row => row.category), ["page-review"]);
  written = { ...before, orbit_review: "approved", status: undefined };
  delete written.status;
  assert.deepEqual(service.list(), []);
  assert.equal(indexReads, 0);
  service.dispose();
});

test("an acknowledgement that waits for an account store that never loads ends with not ready instead of waiting forever", async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: new Date(2026, 10, 22, 9, 0).getTime() });
  try {
    FakeStore.reset({ neverLoads: true });
    const f = fixture({ tasks: [task("t1")] });
    const service = new ReminderService(f.plugin);
    const starting = service.start();
    await settle(); mock.timers.tick(STORE_FIRST_LOAD_WAIT_MS); await starting;
    const id = service.list()[0].id;
    let outcome = null;
    service.acknowledge(id).then(() => { outcome = "acknowledged"; }, error => { outcome = error.notReady ? "not ready" : error.message; });
    await settle();
    mock.timers.tick(reminders.RECEIPT_WRITE_WAIT_MS - 1); await settle();
    assert.equal(outcome, null);
    mock.timers.tick(1); await settle();
    assert.equal(outcome, "not ready");
    service.dispose();
  } finally {
    mock.timers.reset();
  }
});
