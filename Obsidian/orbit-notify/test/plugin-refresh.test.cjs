"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { mock } = require("node:test");
const { notifyHost } = require("./helpers/notify.cjs");
const path = require("node:path"), fs = require("node:fs"), os = require("node:os");
const { loadLocal, createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const { leadingEdge, cycleRunner, REFRESH_GATHER_MS, COUNT_SOON_MS, SNOOZE_SLACK_MS } = require("../src/common");
const { ProvidedRows, PROVIDED_KIND } = require("../src/providers");
const { rowId } = require("../../orbit-collab-core/notifications");

class TFile { constructor(filePath) { this.path = filePath; this.extension = filePath.split(".").at(-1); } }
const HOST = { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, Modal: class {}, TFile, Setting: class {} };
const sandboxes = new WeakMap();
const loadNotify = (overrides = {}, host = HOST) => {
  const sandbox = createSandbox(host, { overrides }), Notify = sandbox.require(path.resolve(__dirname, "../src/plugin.js"));
  sandboxes.set(Notify, sandbox);
  return Notify;
};
const storeLayoutOf = Notify => sandboxes.get(Notify).require(path.resolve(__dirname, "../../orbit-collab-core/store-layout.js"));
const notReady = (message, extra = {}) => Object.assign(new Error(message), { notReady: true, ...extra });
const turn = () => new Promise(resolve => setImmediate(resolve));

test("a refresh asked for during a cycle resolves when the first cycle that started after it ends, however many triggers keep coming", async () => {
  const gates = [];
  let cycles = 0;
  const runner = cycleRunner(() => { cycles++; return new Promise(resolve => gates.push(resolve)); });
  const first = runner.request();
  await turn();
  assert.equal(cycles, 1);
  let mineDone = false;
  const mine = runner.request().then(() => { mineDone = true; });
  gates.shift()();
  await first;
  await turn();
  assert.equal(cycles, 2, "the second request gets a cycle of its own");
  assert.equal(mineDone, false);
  void runner.request();
  gates.shift()();
  await mine;
  assert.equal(cycles, 3, "a trigger during the second cycle starts a third cycle");
  assert.equal(mineDone, true, "the member's refresh did not wait for the third cycle");
  gates.shift()();
  await turn();
  runner.dispose();
});

test("a failed cycle rejects only the refreshes it served; a refresh asked for during it gets the next cycle", async () => {
  let call = 0;
  const gates = [];
  const runner = cycleRunner(() => { call++; return new Promise((resolve, reject) => gates.push(call === 1 ? () => reject(new Error("first failed")) : resolve)); });
  const first = runner.request();
  await turn();
  const second = runner.request();
  gates.shift()();
  await assert.rejects(first, /first failed/);
  await turn();
  gates.shift()();
  await second;
  assert.equal(call, 2);
  runner.dispose();
});

test("the first event arms one gather timer that later events never re-arm, so a cycle starts at most REFRESH_GATHER_MS after the first event", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let fired = 0;
    const edge = leadingEdge(() => { fired++; });
    edge.arm();
    mock.timers.tick(REFRESH_GATHER_MS - 50);
    edge.arm(); edge.arm();
    mock.timers.tick(49);
    assert.equal(fired, 0);
    mock.timers.tick(1);
    assert.equal(fired, 1);
    edge.arm();
    mock.timers.tick(REFRESH_GATHER_MS);
    assert.equal(fired, 2);
    edge.dispose(); edge.arm();
    mock.timers.tick(REFRESH_GATHER_MS);
    assert.equal(fired, 2);
  } finally { mock.timers.reset(); }
});

test("events within one gather window make one cycle that runs the feed and the releases when any of them asked for it", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const Notify = loadNotify(), plugin = new Notify(), cycles = [];
    plugin.active = true;
    plugin.cycles = cycleRunner(async () => { cycles.push({ feed: Boolean(plugin.feedPending), releases: Boolean(plugin.releasesPending) }); plugin.feedPending = false; plugin.releasesPending = false; });
    plugin.edge = leadingEdge(() => { void plugin.cycles.request(); });
    plugin.schedule();
    plugin.schedule({ feed: true });
    plugin.schedule({ releases: true });
    mock.timers.tick(REFRESH_GATHER_MS);
    await turn(); await turn();
    assert.deepEqual(cycles, [{ feed: true, releases: true }]);
    plugin.schedule();
    mock.timers.tick(REFRESH_GATHER_MS);
    await turn(); await turn();
    assert.deepEqual(cycles.at(-1), { feed: false, releases: false }, "an event that changes no Git history runs no feed");
  } finally { mock.timers.reset(); }
});

test("a snooze that ended after the last cycle is due; one timer is armed for the earliest snooze still running", async () => {
  const now = 1_700_000_000_000;
  mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  try {
    const Notify = loadNotify(), plugin = new Notify(), scheduled = [];
    plugin.active = true;
    plugin.schedule = options => scheduled.push(options ?? {});
    const entries = new Map([["z:a", { value: now - 60000, at: 1, device: "" }], ["z:b", { value: now + 3600000, at: 1, device: "" }], ["z:c", { value: now + 7200000, at: 1, device: "" }]]);
    plugin.store = () => ({ entries: prefix => new Map([...entries].filter(([key]) => key.startsWith(prefix))) });
    assert.equal(plugin.hasSnoozeDue(now), true, "a snooze of the account state ({ value, at, device } entries) that ended a minute ago");
    plugin.lastCycleAt = now - 30000;
    assert.equal(plugin.hasSnoozeDue(now), false, "a cycle that started after it ended handled it");
    plugin.armSnooze(now);
    mock.timers.tick(3600000 + SNOOZE_SLACK_MS - 1);
    assert.equal(scheduled.length, 0);
    mock.timers.tick(1);
    assert.equal(scheduled.length, 1, "the earliest running snooze ends: one cycle");
    clearTimeout(plugin.snoozeTimer);
  } finally { mock.timers.reset(); }
});

test("the status bar count keeps the earliest deadline: the member's own mark shows after COUNT_SOON_MS, not after the slower listener's delay", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  try {
    const Notify = loadNotify(), plugin = new Notify();
    let renders = 0;
    Object.assign(plugin, { active: true, countEl: {}, renderCount: async () => { renders++; } });
    plugin.queueCount(COUNT_SOON_MS);
    plugin.queueCount();
    mock.timers.tick(COUNT_SOON_MS);
    assert.equal(renders, 1);
  } finally { mock.timers.reset(); }
});

test("Orbit Sync's routine cycle states read no Git files; a change of its alerts starts a cycle without the Git feed", () => {
  const reads = [];
  const Notify = loadNotify({ "../../orbit-collab-core/git-history": { ...require("../../orbit-collab-core/git-history"), headSignature: async root => { reads.push(root); return "sig"; } } });
  const plugin = new Notify(), calls = [];
  Object.assign(plugin, { active: true, epoch: 0, schedule: options => calls.push(options ?? {}), app: { vault: { adapter: { getBasePath: () => "/vault" } } } });
  const quiet = state => ({ state, conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: Date.now() });
  for (const state of ["synced", "syncing", "synced", "idle", "waiting", ""]) plugin.onSyncChanged(quiet(state));
  assert.deepEqual(reads, []);
  assert.deepEqual(calls, []);
  assert.equal(plugin.epoch, 0);
  plugin.onSyncChanged(quiet("error"));
  assert.equal(plugin.epoch, 1);
  assert.deepEqual(calls, [{}]);
  plugin.onSyncChanged({ ...quiet("synced"), conflicts: 1 });
  plugin.onSyncChanged(quiet("synced"));
  assert.equal(plugin.epoch, 3);
  plugin.onSyncChanged(quiet("syncing"));
  assert.equal(plugin.epoch, 3);
  plugin.onSyncChanged(null);
  assert.equal(plugin.epoch, 4);
  assert.deepEqual(reads, []);
});

test("a pull runs the Git feed only when it changed a note or a journal event, never for store state alone; an own commit never runs it", async () => {
  let signature = "s1";
  const Notify = loadNotify({ "../../orbit-collab-core/git-history": { ...require("../../orbit-collab-core/git-history"), headSignature: async () => signature } });
  const plugin = new Notify(), calls = [];
  let invalidated = 0;
  Object.assign(plugin, { active: true, epoch: 0, schedule: options => calls.push(options), invalidateReleases: () => { invalidated++; }, app: { vault: { adapter: { getBasePath: () => "/vault" } } } });
  const { place } = storeLayoutOf(Notify);
  await plugin.onSyncPulled({ changed: [`${place("accounts")}/bob/notify--d.json`, `${place("diagnostics")}/2026-11/x.jsonl`], at: 1 });
  assert.deepEqual(calls.at(-1), { feed: false, releases: false });
  assert.equal(plugin.epoch, 1);
  signature = "s2";
  await plugin.onSyncPulled({ added: ["Notes/Plan.md"], modified: [], deleted: [], after: "b".repeat(40), at: 2 });
  assert.deepEqual(calls.at(-1), { feed: true, releases: false });
  signature = "s3";
  await plugin.onSyncPulled({ added: [`${place("events")}/2026-11/e.json`], modified: [], deleted: [], at: 3 });
  assert.deepEqual(calls.at(-1), { feed: true, releases: false });
  signature = "s4";
  await plugin.onSyncPulled({ changed: [`${place("releases")}/orbit-collab-v0.1.0.json`], at: 4 });
  assert.deepEqual(calls.at(-1), { feed: true, releases: true });
  assert.equal(invalidated, 1);
  const count = calls.length;
  await plugin.onSyncPulled({ changed: ["Notes/Plan.md"], at: 5 });
  assert.equal(calls.length, count, "the same pull told twice (workspace event and change bus) counts once");
  signature = "s5";
  await plugin.noteHeadMove({ paths: ["Notes/Plan.md"], own: true });
  assert.equal(calls.length, count, "an own commit of a note needs neither the feed nor a cycle");
  signature = "s6";
  await plugin.noteHeadMove({ paths: null });
  assert.deepEqual(calls.at(-1), { feed: true, releases: true }, "a move the head watcher saw, paths unknown, reads everything");
  await plugin.noteHeadMove({ paths: null });
  assert.equal(calls.length, count + 1, "the watcher's second look at the same HEAD changes nothing");
});

test("at a start, a failure that passes once Identity is ready waits for the identity:reminders milestone quietly, once; any other failure is logged at once", async () => {
  const Notify = loadNotify(), plugin = new Notify(), warnings = [], waits = [], calls = [];
  const reached = new Set();
  Object.assign(plugin, { active: true, lifetime: new AbortController(), app: { workspace: { trigger() {} } }, schedule: options => calls.push(options),
    logger: { warn: (event, data) => warnings.push([event, data?.error]), span: () => ({ end() {} }) },
    startup: { reached: name => reached.has(name), schedule: (task, options) => { const wait = new Promise(() => {}); waits.push({ task, options, wait }); return wait; } } });
  await plugin.run(() => { throw new TypeError("A fault."); }, false);
  assert.deepEqual(warnings, [["notify.failed", "A fault."]]);
  assert.equal(waits.length, 0);
  await plugin.run(() => { throw notReady("Local reminders are not ready."); }, false);
  await plugin.run(() => { throw notReady("Enable Orbit Identity, refresh identity and resolve diagnostics first."); }, false);
  assert.equal(warnings.length, 1, "nothing is logged while Identity starts");
  assert.equal(waits.length, 1, "one wait, not a retry loop");
  assert.deepEqual(waits[0].options.after, ["identity:reminders"]);
  assert.equal(plugin.identityStarting(), true);
  waits[0].task({ missed: ["identity:reminders"] });
  assert.deepEqual(calls, [{ feed: true }], "the milestone (or its fallback) starts one cycle");
  assert.equal(plugin.identityStarting(), false);
  await plugin.run(() => { throw notReady("Local reminders are not ready."); }, false);
  assert.deepEqual(warnings.at(-1), ["notify.failed", "Local reminders are not ready."], "past the fallback, it is logged");
  reached.add("identity:reminders");
  await plugin.run(() => { throw notReady("Enable Orbit Identity, refresh identity and resolve diagnostics first.", { transient: true }); }, false);
  assert.equal(warnings.length, 2, "a moment of diagnostics for the same actor stays quiet");
});

test("Identity's plain refusal of reminders.list passes by itself; a fault in it does not, and no message text is matched", async () => {
  const Notify = loadNotify(), plugin = new Notify();
  let failure = new Error("本机提醒尚未就绪。");
  const api = { version: 1, getActor: () => "bob", errors: () => [], workspace: { diagnostics: [] }, request: async () => { throw failure; } };
  Object.assign(plugin, { active: true, app: { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} } }, ensureAccount: async () => null });
  await assert.rejects(plugin.snapshot({ fresh: true }), error => error === failure && error.notReady === true);
  failure = new TypeError("Local reminders are not ready.");
  await assert.rejects(plugin.snapshot({ fresh: true }), error => error === failure && error.notReady === undefined);
});

test("sending a page's mentions again while the access rules load says so, names no owners and writes nothing", async () => {
  const Notify = loadNotify(), plugin = new Notify();
  let wrote = 0;
  const file = new TFile("Notes/Plan.md");
  const api = { version: 1, getActor: () => "bob", access: { can: () => ({ ok: false, reason: "loading", owners: ["admin"], enforced: true }) } };
  Object.assign(plugin, { active: true, provider: () => api, current: () => true, allowed: () => true,
    app: { vault: { getAbstractFileByPath: () => file, read: async () => "@bob" }, fileManager: { processFrontMatter: async () => { wrote++; } } } });
  await assert.rejects(plugin.resendMentions("Notes/Plan.md", { notice: false }), /Access rules are still loading/);
  assert.equal(wrote, 0);
});

test("a banner is sent through the Notification the window has when it is shown, not the one it had when Notify loaded", async () => {
  const before = globalThis.Notification;
  try {
    const shown = { first: 0, second: 0 };
    globalThis.Notification = class { static permission = "granted"; constructor() { shown.first++; } close() {} };
    const Notify = loadNotify(), plugin = new Notify();
    Object.assign(plugin, { active: true, device: { check: "untested" }, saveDevice() {} });
    await plugin.sendTest();
    globalThis.Notification = class { static permission = "granted"; constructor() { shown.second++; } close() {} };
    await plugin.sendTest();
    assert.deepEqual(shown, { first: 1, second: 1 });
  } finally { globalThis.Notification = before; }
});

test("a banner click opens while Identity reports diagnostics for a moment for the same actor and API", async () => {
  const Notify = loadNotify(), plugin = new Notify();
  const api = { version: 1, getActor: () => "bob", errors: () => ["pulling"], workspace: { diagnostics: [] } };
  let opened = 0;
  Object.assign(plugin, { active: true, app: { plugins: { plugins: { "orbit-identity": { api } } } }, openInbox: async () => { opened++; } });
  assert.equal(plugin.current("bob", api), false);
  await plugin.openTarget("bob", null, api);
  assert.equal(opened, 1);
  await assert.rejects(plugin.openTarget("alice", null, api), /Identity changed/);
});

test("a review page's save starts a cycle only when its review fields changed, not on every keystroke in its body", () => {
  const Notify = loadNotify(), plugin = new Notify();
  const front = reviewers => ({ origin: "agent", status: "review", orbit_reviewers: reviewers, orbit_review_round: 1 });
  assert.equal(plugin.reviewFieldsMoved("Agent/a.md", front(["bob"])), true);
  assert.equal(plugin.reviewFieldsMoved("Agent/a.md", front(["bob"])), false);
  assert.equal(plugin.reviewFieldsMoved("Agent/a.md", front(["bob", "alice"])), true);
  assert.equal(plugin.reviewFieldsMoved("Agent/a.md", { origin: "agent" }), true, "a page that leaves review");
  assert.equal(plugin.reviewFieldsMoved("Agent/a.md", { origin: "agent" }), false);
});

test("a workspace event that names no changed record or document starts no cycle", () => {
  const Notify = loadNotify(), plugin = new Notify();
  assert.equal(plugin.workspaceMoved(undefined), true, "an event of an earlier Identity, without a payload");
  assert.equal(plugin.workspaceMoved({ records: { changed: [], removed: [] }, documents: { changed: [], removed: [] }, recordsRevision: 3, documentsRevision: 4 }), false);
  assert.equal(plugin.workspaceMoved({ records: null, documents: null, recordsRevision: 3, documentsRevision: 4 }), true);
  assert.equal(plugin.workspaceMoved({ records: null, documents: null, recordsRevision: 3, documentsRevision: 4 }), false);
  assert.equal(plugin.workspaceMoved({ records: { changed: ["t1"], removed: [] }, documents: null, recordsRevision: 4, documentsRevision: 4 }), true);
});

test("the team's maintainers are the ones Orbit Sync has verified, without Orbit Sync the admins Identity names, and sync.json itself is never read", async () => {
  const Notify = loadNotify(), plugin = new Notify(), plugins = { "orbit-identity": { api: { version: 1, admins: () => ["amy"] } } };
  const verified = ["yhyfhgs", "not a login!"];
  Object.assign(plugin, { active: true, app: { plugins: { plugins }, vault: { adapter: { read: async target => { throw new Error(`read ${target}`); } } } } });
  assert.equal(plugin.verifiedMaintainers(), null);
  assert.deepEqual(await plugin.maintainerLogins(), ["amy"]);
  plugins["orbit-sync"] = { api: { version: 1, teamSettings: () => ({ managed: true, maintainers: verified }) } };
  assert.deepEqual(plugin.verifiedMaintainers(), ["yhyfhgs"]);
  assert.deepEqual(await plugin.maintainerLogins(), ["yhyfhgs"]);
  verified.length = 0;
  assert.deepEqual(await plugin.maintainerLogins(), [], "a verified list that names nobody is an answer");
});

test("team activity and statistics do not infer an end from an incomplete vote, but still show a recorded close", () => {
  const Notify = loadNotify(), plugin = new Notify(), now = Date.parse("2026-12-20T10:00:00Z");
  const { StatsEngine } = sandboxes.get(Notify).source("orbit-notify/src/stats-engine.js");
  const started = new Date(now - 3 * 86400000).toISOString(), closesAt = new Date(now - 3600000).toISOString();
  const vote = { id: "d1", kind: "decision", heads: ["e1"], conflicts: {},
    values: { title: "Launch", status: "open", owner: "bob", mode: "single", options: [{ id: "a", label: "Yes" }, { id: "b", label: "No" }], eligible: ["amy"], quorum: 1, closesAt },
    history: [{ id: "e1", at: started, actor: "bob", parents: [], patch: {} }] };
  const closed = { ...vote, id: "d2", values: { ...vote.values, status: "closed", outcome: "a" },
    history: [...vote.history, { id: "e2", actor: "bob", at: closesAt, parents: ["e1"], patch: { status: "closed" } }] };
  const api = { list: kind => kind === "decision" ? [vote, closed] : [], held: () => ({ records: [vote, closed].map(d => ({ kind: "ballot", id: d.id + "--amy" })) }) };
  const engine = Object.create(StatsEngine.prototype);
  engine.host = plugin;
  const events = plugin.bulletinRecords(api, { since: 0, until: now });
  const states = engine.decisionStates(api, now);
  const facts = engine.facts(api, [], now, () => 0, states);
  for (const list of [events, facts]) assert.deepEqual(list.filter(e => e.type === "closed").map(e => e.id), ["d2"]);
  assert.equal(states.of(vote).result.incomplete, true);
});

test("a ballot index serves every decision row of a moment with one listing", () => {
  const Notify = loadNotify(), plugin = new Notify();
  let listings = 0;
  const ballots = [{ id: "d1--bob", values: { decisionId: "d1", choices: ["yes"] } }, { id: "d1--amy", values: { choices: ["no"] } }, { id: "d2--bob", values: { decisionId: "d2", choices: ["no"] } }];
  const api = { list: () => { listings++; return ballots; }, getMembers: () => [] };
  for (const id of ["d1", "d2", "d1"]) plugin.voteOf(api, { id, values: { eligible: ["bob", "amy"] } });
  assert.equal(listings, 1);
  assert.equal(plugin.ballotCache.byDecision.get("d1").length, 2);
  assert.equal(plugin.ballotCache.byDecision.get("d2").length, 1);
});

test("a provider's to-dos are listed with Notify's rows under opaque IDs, open through the provider, never reach the delivery and leave when withdrawn", async () => {
  const Notify = loadNotify(), plugin = new Notify();
  const api = { version: 1, getActor: () => "bob", errors: () => [], workspace: { diagnostics: [] }, request: async () => [], get: () => null, list: () => [] };
  let opened = 0, notify;
  plugin.provided = new ProvidedRows({ rowIdOf: (actor, provider, key) => rowId(actor, PROVIDED_KIND, provider, key), onChange: () => { plugin.epoch++; } });
  Object.assign(plugin, { active: true, epoch: 0, app: { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} } }, ensureAccount: async () => null,
    syncRows: async () => [], releaseRows: async () => [] });
  const off = plugin.provided.provide("orbit-projects:reviews", { list: () => [
    { id: "Orbit-Labs-AI/Orbit#12", section: "todo", category: "review-request", title: "Review the sync probe", sender: "yhyfhgs", at: 5, open: () => { opened++; } },
    { id: "bad", section: "todo", category: "Not A Category", title: "x" },
    { id: "Orbit-Labs-AI/Orbit#13", section: "activity", category: "review-approved", title: "Approved" },
  ], onChange: listener => { notify = listener; return () => { notify = null; }; } });
  const snapshot = await plugin.snapshot({ fresh: true });
  const row = snapshot.rows.find(item => item.kind === PROVIDED_KIND);
  assert.match(row.id, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(row.id).includes("Orbit#12"), false, "the row's ID does not carry the item's key");
  assert.equal(row.title, "Review the sync probe");
  assert.equal(snapshot.rows.filter(item => item.kind === PROVIDED_KIND).length, 1);
  assert.equal(snapshot.providedActivity.length, 1);
  const { snapshotOf } = loadLocal(path.resolve(__dirname, "../src/common.js"), HOST);
  assert.equal(snapshotOf(row.id, { ...row, at: 5 }), null, "an account snapshot of a provided to-do is refused");
  await plugin.openReminder("bob", row.id, api);
  assert.equal(opened, 1);
  let reminders;
  Object.assign(plugin, { delivery: { state: {}, refresh: async (actor, input) => { reminders = input.reminders; } }, current: () => true, ingestReleases: async () => {}, journalBehind: () => false,
    feed: { status: { actor: "bob", state: "ok" }, healthy: () => true, held: () => false, hasHeld: () => false, run: async () => ({}) }, lifetime: new AbortController() });
  plugin.snapshot = async () => snapshot;
  plugin.cycles = cycleRunner(() => plugin.cycle());
  await plugin.refresh({ feed: false });
  assert.equal(reminders.some(item => item.kind === PROVIDED_KIND), false);
  const epoch = plugin.epoch;
  notify();
  assert.equal(plugin.epoch, epoch + 1, "a provider's change starts a new epoch");
  off();
  assert.equal(notify, null, "withdrawing unsubscribes");
  assert.equal(plugin.provided.rows("bob").todo.length, 0);
});

test("onload registers the ribbon before it reads anything, under a title that does not depend on the language, with a translated tooltip", async () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-notify-onload-"));
  const order = [];
  try {
    class Plugin {
      constructor(app, manifest) { this.app = app; this.manifest = manifest; this.cleanups = []; }
      registerView() {} registerHoverLinkSource() {} addSettingTab() {} addCommand() {} registerEvent() {} registerDomEvent() {}
      register(cleanup) { this.cleanups.push(cleanup); }
      addRibbonIcon(icon, title) { order.push(["ribbon", icon, title]); const attributes = {}; return { setAttribute: (name, value) => { attributes[name] = value; }, attributes }; }
      addStatusBarItem() { return { classList: { add() {}, toggle() {} }, setAttribute() {}, hidden: false }; }
      async loadData() { order.push(["loadData"]); return null; }
      async saveData() {}
    }
    const host = { ...HOST, Plugin };
    const Notify = loadNotify({ "../../orbit-collab-core/diagnostics": { createLogger: () => ({ warn() {}, info() {}, span: () => ({ end() {} }), dispose: async () => {} }) } }, host);
    const app = { workspace: { on: () => ({}), trigger() {}, onLayoutReady() {}, getLeavesOfType: () => [] }, vault: { adapter: { getBasePath: () => vault }, configDir: ".obsidian", on: () => ({}) },
      metadataCache: { on: () => ({}) }, plugins: { plugins: {} }, loadLocalStorage: () => null, saveLocalStorage() {} };
    const plugin = new Notify(app, { id: "orbit-notify", version: "0.0.8", dir: ".obsidian/plugins/orbit-notify" });
    await plugin.onload();
    assert.deepEqual(order[0], ["ribbon", "bell", "Orbit Notify"]);
    assert.equal(order.findIndex(([name]) => name === "loadData") > 0, true);
    assert.equal(plugin.ribbon.attributes["aria-label"], "Orbit 通知");
    assert.ok(plugin.api.ribbonElement() === plugin.ribbon);
    const identity = { storeReadiness: () => ({ waiting: ["bob"] }) };
    app.plugins.plugins["orbit-identity"] = identity;
    assert.deepEqual(plugin.settingsTab.waitingForStore(), ["bob"]);
    identity.api = { storeReadiness: () => ({ waiting: [] }) };
    assert.deepEqual(plugin.settingsTab.waitingForStore(), []);
    assert.equal(typeof plugin.api.provide, "function");
    assert.equal(typeof plugin.api.withdraw, "function");
    assert.ok(plugin.delivery, "the delivery starts from the one batch of reads");
    plugin.active = false; plugin.lifetime.abort(); plugin.edge.dispose(); plugin.cycles.dispose();
    for (const cleanup of plugin.cleanups) cleanup();
  } finally { fs.rmSync(vault, { recursive: true, force: true }); }
});

test("a cycle reuses the reminder snapshot the inbox took in the same epoch: one reminders.list per change, not two", async () => {
  const Notify = loadNotify(), plugin = new Notify();
  let lists = 0;
  const api = { version: 1, getActor: () => "bob", errors: () => [], workspace: { diagnostics: [] }, request: async ({ operation }) => { if (operation === "reminders.list") lists++; return []; }, get: () => null, list: () => [] };
  Object.assign(plugin, { active: true, epoch: 4, app: { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} } }, ensureAccount: async () => null,
    syncRows: async () => [], releaseRows: async () => [], ingestReleases: async () => {}, journalBehind: () => false, lifetime: new AbortController(),
    delivery: { state: {}, refresh: async () => {} }, feed: { status: { actor: "bob", state: "ok" }, healthy: () => true, held: () => false, hasHeld: () => false, run: async () => ({}) } });
  await plugin.snapshot();
  assert.equal(lists, 1);
  plugin.cycles = cycleRunner(() => plugin.cycle());
  await plugin.refresh({ feed: false });
  assert.equal(lists, 1, "the cycle drew on the inbox's snapshot");
  await plugin.refresh({ force: true });
  assert.equal(lists, 2, "the member's forced refresh reads the reminders again");
  plugin.cycles.dispose();
});

test("sending a page's mentions again reads the access verdict as every writer does: no answer while rules apply waits, an enforced refusal names the owners, rules that only remind let it through", async () => {
  const Notify = loadNotify(), file = new TFile("Notes/Plan.md");
  const { sharedVault, device, disposeDevices } = require("../../orbit-collab-core/test/comment-service-fixture.cjs");
  const attempt = async (access, duringRead = null) => {
    const plugin = new Notify(), raw = "---\nOwner: bob\n---\n@carol", vault = sharedVault({ [file.path]: raw });
    const node = device(vault, { actor: "bob", members: [{ id: "bob", label: "Bob" }, { id: "carol", label: "Carol" }] });
    await node.workspace.scan();
    const api = { ...node.plugin.api, access, errors: () => [] };
    let front = 0;
    Object.assign(plugin, { active: true, provider: () => api, allowed: () => true, maintainerLogins: async () => {
      await duringRead?.(node, vault, raw);
      return [];
    }, app: { vault: { getAbstractFileByPath: () => file, read: async () => vault.files.get(file.path) }, fileManager: { processFrontMatter: async () => { front++; } } } });
    try {
      const result = await plugin.handleRequest({ operation: "notify.resend", path: file.path }), rows = node.journal.list("comment");
      return { wrote: rows.length, text: rows[0]?.values.text, id: rows[0]?.id, front, result };
    } catch (error) { return { wrote: node.journal.list("comment").length, error: error.message }; }
    finally { disposeDevices(); }
  };
  const silent = await attempt({ can: () => { throw new Error("rules unreadable"); }, enforce: () => true, rules: () => ({}) });
  assert.equal(silent.wrote, 0);
  assert.match(silent.error, /Access rules are still loading/);
  const unknown = await attempt({ can: () => ({ ok: false, reason: "unknown", owners: ["carol"], enforced: true }), enforce: () => true, rules: () => ({}) });
  assert.equal(unknown.wrote, 0);
  assert.match(unknown.error, /Enable Orbit Identity/);
  const refused = await attempt({ can: () => ({ ok: false, reason: "folder", owners: ["carol", "not a login"], enforced: true }), enforce: () => true, rules: () => ({}) });
  assert.equal(refused.wrote, 0);
  assert.match(refused.error, /@Carol/);
  const reminded = await attempt({ can: () => ({ ok: false, reason: "folder", owners: ["carol"], enforced: false }), enforce: () => false, rules: () => ({}) });
  assert.equal(reminded.error, undefined);
  assert.equal(reminded.wrote, 1);
  assert.equal(reminded.front, 0, "re-sending writes no page property");
  assert.match(reminded.text, /^@carol /);
  assert.ok(reminded.id);
  assert.deepEqual(reminded.result, { path: "Notes/Plan.md", commentId: reminded.id });
  const allowed = { can: () => ({ ok: true }) };
  const switched = await attempt(allowed, node => node.as("carol"));
  assert.equal(switched.wrote, 0);
  assert.match(switched.error, /Identity changed/);
  const changed = await attempt(allowed, async (node, vault, raw) => {
    vault.put(file.path, raw.replace("@carol", "No longer mentioned."));
    await node.workspace.scan();
  });
  assert.equal(changed.wrote, 0);
  assert.match(changed.error, /Save and reindex|Source revision changed/);
});

test("the delivery lets a banner click through while Identity reports diagnostics for the same actor and API, as navigation does, and stops it for another actor", () => {
  const Notify = loadNotify(), plugin = new Notify();
  const api = { version: 1, getActor: () => "bob", errors: () => ["pulling"], workspace: { diagnostics: [] } };
  Object.assign(plugin, { active: true, app: { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} } }, deliveryStore: { save: async () => {} }, changed() {} });
  const { initialState } = sandboxes.get(Notify).require(path.resolve(__dirname, "../../orbit-collab-core/notifications.js"));
  plugin.startDelivery({ status: "fulfilled", value: initialState() });
  assert.equal(plugin.delivery.current("bob", api), false);
  assert.equal(plugin.delivery.clickable("bob", api), true);
  assert.equal(plugin.delivery.clickable("alice", api), false);
});

test("Identity startup and reload defer a localized not-ready error without a failure warning", async t => {
  const { app, source } = notifyHost(t);
  const Notify = source("orbit-notify/src/plugin.js");
  const plugin = new Notify(app, source("orbit-notify/manifest.json")), warnings = [], waits = [];
  let reached = false;
  Object.assign(plugin, {
    active: true,
    lifetime: new AbortController(),
    logger: { warn: (event, data) => warnings.push([event, data?.error]), span: () => ({ end() {} }) },
    schedule() {},
    startup: { reached: () => reached, schedule: (task, options) => { const wait = new Promise(() => {}); waits.push({ task, options, wait }); return wait; } },
  });
  const notReady = message => Object.assign(new Error(message), { notReady: true });

  await plugin.run(() => { throw notReady("本机提醒尚未就绪。"); }, false);
  assert.equal(warnings.length, 0);
  assert.equal(waits.length, 1);

  reached = true; waits[0].task({ missed: [] });
  reached = false;
  await plugin.run(() => { throw notReady("本机提醒尚未就绪。"); }, false);
  assert.equal(warnings.length, 0);
  assert.equal(waits.length, 2);

  waits[1].task({ missed: ["identity:reminders"] });
  await plugin.run(() => { throw notReady("本机提醒尚未就绪。"); }, false);
  assert.deepEqual(warnings, [["notify.failed", "本机提醒尚未就绪。"]]);

  await plugin.run(() => { throw new TypeError("Unexpected fault."); }, false);
  assert.equal(warnings.length, 2);
  assert.deepEqual(warnings[1], ["notify.failed", "Unexpected fault."]);
});
