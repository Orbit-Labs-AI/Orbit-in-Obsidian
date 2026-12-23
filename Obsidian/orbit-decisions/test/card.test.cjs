"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createSandbox } = require("../../orbit-testkit/loader.cjs");

const { createMockObsidian, createMockDocument, loadDecisionModule } = require("./helpers/mock-env.cjs");

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const STARTUP_KEY = Symbol.for("orbit.startup.v1");
const CHANGES_KEY = Symbol.for("orbit.changes.v1");

function fakeTimers() {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const pending = new Map();
  let next = 1;
  globalThis.setTimeout = (fn, ms) => { const id = next++; pending.set(id, { fn, ms: Number(ms) || 0 }); return id; };
  globalThis.clearTimeout = id => { pending.delete(id); };
  return {
    pending: () => [...pending.values()].map(entry => entry.ms),
    runBelow(limitMs) {
      for (const [id, entry] of [...pending]) if (entry.ms < limitMs) { pending.delete(id); entry.fn(); }
    },
    runAll() {
      for (const [id, entry] of [...pending]) { pending.delete(id); entry.fn(); }
    },
    restore() { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; },
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function decisionRecord({ id = ID, title = "Pick runtime", links = [], archived = null, heads = ["h1"] } = {}) {
  return {
    id, kind: "decision", heads, conflicts: {}, tiebreak: null, archived,
    history: [{ id: heads[0], parents: [], at: "2026-11-20T00:00:00.000Z", actor: "alice", patch: { status: "open" } }],
    values: { title, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1,
      closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", links, priority: "none", permission: "team", owner: "alice" },
  };
}

function ballotRecord(actor, choice = "a") {
  return { id: `${ID}--${actor}`, kind: "ballot", heads: [`b-${actor}-${choice}`], conflicts: {},
    history: [{ id: `b-${actor}-${choice}`, parents: [], at: "2026-11-20T01:00:00.000Z", actor, patch: { decisionId: ID, choices: [choice], otherText: "", withdrawn: false } }],
    values: { decisionId: ID, choices: [choice], otherText: "", withdrawn: false, owner: actor } };
}

function createHarness({ warming = true, thaw = true } = {}) {
  const doc = createMockDocument();
  const obsidian = createMockObsidian({ doc });
  const records = new Map(), cold = new Set();
  const members = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }];
  const calls = { warming: [], thaw: [] };
  let warmWait = null, thawWait = null;
  const api = {
    version: 1,
    workspace: { version: 1 },
    getActor: () => "alice",
    refresh: async () => {},
    errors: () => [],
    team: () => ({ decisionFormat: 2, tieBreaker: "" }),
    getMembers: () => members,
    list: kind => [...records.values()].filter(record => record.kind === kind),
    get: (kind, id) => records.get(`${kind}/${id}`) || null,
    mutate: async () => null,
    isCold: (kind, id) => cold.has(`${kind}/${id}`),
  };
  if (warming) api.warming = keys => { calls.warming.push(keys); return (warmWait ||= deferred()).promise; };
  if (thaw) api.thaw = spec => { calls.thaw.push(spec); return (thawWait ||= deferred()).promise; };
  const triggered = [];
  const handlers = new Map();
  const workspace = {
    on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); return { name, fn }; },
    trigger(name, ...args) { triggered.push(name); for (const fn of handlers.get(name) || []) fn(...args); },
    getLeavesOfType: () => [],
    getActiveViewOfType: () => null,
  };
  const busListeners = [];
  const app = {
    workspace,
    vault: { getMarkdownFiles: () => [], getAbstractFileByPath: () => null, on: () => ({}), getConfig: name => (name === "language" ? "en" : null) },
    metadataCache: { getFileCache: () => null, on: () => ({}) },
    plugins: { plugins: { "orbit-identity": { api } } },
    loadLocalStorage: () => null,
    saveLocalStorage() {},
  };
  app[STARTUP_KEY] = { schedule: () => Promise.resolve(), when: () => Promise.resolve(true), signal() {}, reached: () => false, slice: async () => ({ done: true, completed: 0 }), gitSlot: async () => () => {}, mark() {} };
  app[CHANGES_KEY] = { publish() {}, subscribe(kinds, listener) { const entry = { kinds, listener }; busListeners.push(entry); return () => busListeners.splice(busListeners.indexOf(entry), 1); } };
  const PluginClass = loadDecisionModule("plugin.js", obsidian);
  const plugin = new PluginClass(app);
  let processor = null;
  plugin.registerMarkdownCodeBlockProcessor = (language, fn) => { processor = fn; };
  plugin.onload();
  const mount = (id = ID) => {
    const container = doc.createElement("div");
    let card = null;
    processor(JSON.stringify({ id }), container, { sourcePath: "Notes/n.md", addChild(child) { card = child; child.onload(); } });
    return card;
  };
  const publish = (kind, detail) => { for (const entry of [...busListeners]) if (entry.kinds.includes(kind)) entry.listener(detail, kind); };
  return {
    api, app, plugin, records, cold, members, calls, triggered, workspace, mount, publish,
    resolveWarm: value => (warmWait ||= deferred()).resolve(value),
    resolveThaw: value => (thawWait ||= deferred()).resolve(value),
  };
}

const settle = async (timers, rounds = 4) => {
  for (let round = 0; round < rounds; round++) {
    for (let tick = 0; tick < 6; tick++) await Promise.resolve();
    timers.runBelow(1000);
  }
};

function findAll(root, test) {
  const found = [];
  const walk = node => { for (const child of node.children || []) { if (test(child)) found.push(child); walk(child); } };
  walk(root);
  return found;
}
const byClass = (root, name) => findAll(root, node => node.classList?.contains(name));
const byAction = (root, action) => findAll(root, node => node.dataset?.action === action)[0] || null;

describe("the decision card in a note (card.js)", () => {
  let timers;
  beforeEach(() => { timers = fakeTimers(); });
  afterEach(() => { timers.restore(); });

  it("a missing decision shows loading until Identity finishes, even when the first read produces no events", async () => {
    const h = createHarness(), wait = deferred();
    let ready = false;
    h.plugin.startup.reached = name => ready && name === "identity:journal";
    h.plugin.startup.when = name => { assert.equal(name, "identity:journal"); return wait.promise; };
    const card = h.mount(), loaded = h.mount(OTHER);
    assert.equal(card.missingEl.textContent, "Loading decision");
    h.records.set(`decision/${OTHER}`, decisionRecord({ id: OTHER }));
    ready = true;
    wait.resolve(true);
    await settle(timers);
    assert.equal(card.missingEl.textContent, "This decision was deleted.");
    assert.equal(loaded.root.hidden, false);
    h.plugin.onunload();
  });

  it("a missing milestone from an older Identity does not leave cards loading forever", async () => {
    const h = createHarness();
    h.plugin.startup.when = () => Promise.resolve(false);
    const card = h.mount();
    assert.equal(card.missingEl.textContent, "Loading decision");
    await settle(timers);
    assert.notEqual(card.missingEl.textContent, "Loading decision");
    h.plugin.onunload();
  });

  it("when Orbit Identity reloads, a missing decision shows loading again until the new journal is read", async () => {
    const h = createHarness(), identity = h.app.plugins.plugins["orbit-identity"], waits = [];
    let ready = false;
    h.plugin.startup.reached = () => ready;
    h.plugin.startup.when = () => { const wait = deferred(); waits.push(wait); return wait.promise; };
    const read = async () => { ready = true; waits.at(-1).resolve(true); await settle(timers); ready = false; };
    const card = h.mount();
    await read();
    assert.equal(card.missingEl.textContent, "This decision was deleted.");
    identity.api = { ...h.api };
    h.plugin.refreshViews();
    await settle(timers);
    assert.equal(card.missingEl.textContent, "Loading decision");
    await read();
    assert.equal(card.missingEl.textContent, "This decision was deleted.");
    assert.equal(waits.length, 2);
    h.plugin.onunload();
  });

  it("the first and last held ballot or decision change the warning without a readable head changing", async () => {
    const h = createHarness();
    h.plugin.startup.reached = () => true;
    h.records.set(`decision/${ID}`, decisionRecord());
    let records = [];
    h.api.held = (kind, id) => kind ? records.find(e => e.kind === kind && e.id === id) : { records };
    const active = h.mount(), absent = h.mount(OTHER);
    const ball = { kind: "ballot", id: `${ID}--bob`, hold: "newer" }, decision = { kind: "decision", id: OTHER, hold: "newer" };
    const update = async next => {
      records = next;
      h.publish("store.records", { keys: [`ballot/${ball.id}`, `decision/${OTHER}`] });
      await settle(timers);
    };
    await update([ball, decision]);
    assert.match(active.metaEl.textContent, /One vote cannot be read/);
    assert.match(absent.missingEl.textContent, /newer Orbit build/);
    await update([{ ...decision, hold: "broken" }]);
    assert.doesNotMatch(active.metaEl.textContent, /One vote cannot be read/);
    assert.match(absent.missingEl.textContent, /cannot be read on this device/);
    await update([]);
    assert.equal(absent.missingEl.textContent, "This decision was deleted.");
    h.plugin.onunload();
  });

  it("a packed decision shows a skeleton at once and is drawn when its warm settles, without a change event", async () => {
    const h = createHarness();
    h.cold.add(`decision/${ID}`);
    const card = h.mount();
    assert.equal(card.root.hidden, true);
    assert.equal(card.coldEl.hidden, false);
    assert.equal(byClass(card.coldEl, "orbit-ui-skeleton").length, 1, "the skeleton is drawn in the first frame");
    assert.deepEqual(h.calls.warming, [[`decision/${ID}`]]);
    assert.deepEqual(h.calls.thaw, [], "a key that get() queued is never thawed a second time");

    h.cold.delete(`decision/${ID}`);
    h.records.set(`decision/${ID}`, decisionRecord());
    h.resolveWarm(true);
    await settle(timers);
    assert.equal(card.root.hidden, false);
    assert.equal(card.coldEl.hidden, true);
    assert.equal(card.coldEl.children.length, 0);
    assert.equal(card.statusEl.dataset.state, "open");
    assert.deepEqual(h.triggered.filter(name => name === "orbit-collab:changed"), []);
  });

  it("a packed decision that stays cold after its warm ends in a terminal state with Retry, and Retry asks Identity to thaw it", async () => {
    const h = createHarness();
    h.cold.add(`decision/${ID}`);
    const card = h.mount();
    h.resolveWarm(false);
    await settle(timers);
    assert.equal(card.coldPhase(), "error");
    assert.equal(byClass(card.coldEl, "orbit-ui-skeleton").length, 0);
    assert.ok(card.coldEl.textContent.includes("This decision's older history could not be loaded."));
    assert.equal(h.plugin.warmErrors.get(ID), "The history files may not have synced yet.");
    const retry = byAction(card.coldEl, "retry");
    assert.ok(retry, "the error offers Retry");

    retry.click();
    await settle(timers, 1);
    assert.deepEqual(h.calls.thaw, [{ keys: [`decision/${ID}`] }]);
    h.cold.delete(`decision/${ID}`);
    h.records.set(`decision/${ID}`, decisionRecord());
    h.resolveThaw(1);
    await settle(timers);
    assert.equal(card.root.hidden, false);
    assert.equal(card.coldEl.hidden, true);
    assert.equal(h.plugin.warmErrors.has(ID), false);
  });

  it("a warm that never settles ends at the load deadline with an error the member can retry", async () => {
    const h = createHarness();
    h.cold.add(`decision/${ID}`);
    const card = h.mount();
    assert.ok(timers.pending().some(ms => ms >= 15000), "the load state arms its deadline");
    timers.runAll();
    await settle(timers);
    assert.equal(card.coldPhase(), "error");
    assert.ok(card.coldEl.textContent.includes("Loading took too long."));
    assert.ok(byAction(card.coldEl, "retry"));
  });

  it("beside an Identity build without warming, the card thaws the decision once and draws it when the thaw resolves", async () => {
    const h = createHarness({ warming: false });
    h.cold.add(`decision/${ID}`);
    const card = h.mount();
    assert.deepEqual(h.calls.thaw, [{ keys: [`decision/${ID}`] }]);
    h.cold.delete(`decision/${ID}`);
    h.records.set(`decision/${ID}`, decisionRecord());
    h.resolveThaw(1);
    await settle(timers);
    assert.equal(card.root.hidden, false);
    assert.equal(h.calls.thaw.length, 1);
  });

  it("a change to unrelated records, or an Identity event that changes nothing the card shows, never redraws it", async () => {
    const h = createHarness();
    h.records.set(`decision/${ID}`, decisionRecord());
    const card = h.mount();
    await settle(timers);
    let keys = 0, draws = 0;
    const cardKey = card.cardKey.bind(card), refresh = card.refresh.bind(card);
    card.cardKey = () => { keys++; return cardKey(); };
    card.refresh = (...args) => { draws++; return refresh(...args); };

    h.publish("store.records", { keys: ["task/33333333-3333-4333-8333-333333333333", "comment/44444444-4444-4444-8444-444444444444"], places: ["events"] });
    await settle(timers);
    assert.equal(keys, 0, "a change of other kinds costs no key computation");

    h.records.set(`decision/${OTHER}`, decisionRecord({ id: OTHER, title: "Unrelated" }));
    h.publish("store.records", { keys: [`decision/${OTHER}`], places: ["events"] });
    h.workspace.trigger("orbit-identity:changed");
    h.workspace.trigger("orbit-collab:changed", { keys: [`decision/${OTHER}`], places: ["events"] });
    await settle(timers);
    assert.equal(draws, 0, "a focus or another decision's change redraws nothing");

    h.records.set(`ballot/${ID}--bob`, ballotRecord("bob"));
    h.publish("store.records", { keys: [`ballot/${ID}--bob`], places: ["events"] });
    await settle(timers);
    assert.equal(draws, 1, "the card's own ballot redraws it once");
  });

  it("a change of another decision that is packed never warms it", async () => {
    const h = createHarness();
    h.records.set(`decision/${ID}`, decisionRecord());
    const card = h.mount();
    await settle(timers);
    h.cold.add(`decision/${OTHER}`);
    let gets = 0;
    const get = h.api.get;
    h.api.get = (kind, id) => { if (id === OTHER) gets++; return get(kind, id); };
    h.publish("store.records", { keys: [`decision/${OTHER}`], places: ["packs"] });
    await settle(timers);
    assert.equal(gets, 0);
    assert.deepEqual(h.calls.warming, []);
    assert.equal(card.root.hidden, false);
  });

  it("a decision that starts to supersede this one redraws the card with its title", async () => {
    const h = createHarness();
    h.records.set(`decision/${ID}`, decisionRecord());
    const card = h.mount();
    await settle(timers);
    h.records.set(`decision/${OTHER}`, decisionRecord({ id: OTHER, title: "Newer rule", links: [{ kind: "decision", target: ID, relation: "supersedes" }] }));
    h.publish("store.records", { keys: [`decision/${OTHER}`], places: ["events"] });
    await settle(timers);
    assert.ok(card.metaEl.textContent.includes("Superseded by Newer rule"));
  });

  it("a name the card shows follows Identity's roster without a forced redraw", async () => {
    const h = createHarness();
    h.records.set(`decision/${ID}`, decisionRecord({ archived: { actor: "bob", at: "2026-11-21T00:00:00.000Z" } }));
    const card = h.mount();
    await settle(timers);
    assert.ok(card.metaEl.textContent.includes("Bob"));
    h.members[1] = { id: "bob", label: "Robert" };
    h.workspace.trigger("orbit-identity:changed");
    await settle(timers);
    assert.ok(card.metaEl.textContent.includes("Robert"));
  });

  it("a vote whose page is deleted opens again on its card as soon as Orbit has read that it was kept", async () => {
    const h = createHarness();
    let fact = null;
    h.records.set(`decision/${ID}`, decisionRecord());
    Object.assign(h.api, { documentLifecycle: { version: 1, status: path => ({ state: "deleted", path }) }, references: { version: 1, ready: () => true, recordState: () => fact } });
    h.app.plugins.plugins["orbit-decisions"] = { api: { version: 1, documentBound: () => ({ path: "Notes/n.md", at: 1, by: "bob", commit: "" }) } };
    const card = h.mount();
    await settle(timers);
    assert.ok(card.metaEl.textContent.includes("Document deleted"));
    fact = { state: "kept" };
    h.workspace.trigger("orbit-references:changed", {});
    await settle(timers);
    assert.ok(!card.metaEl.textContent.includes("Document deleted"));
  });

  it("an Identity build that fires orbit-collab:changed without keys still redraws the card", async () => {
    const h = createHarness();
    h.records.set(`decision/${ID}`, decisionRecord());
    const card = h.mount();
    await settle(timers);
    h.records.set(`ballot/${ID}--bob`, ballotRecord("bob"));
    h.workspace.trigger("orbit-collab:changed");
    await settle(timers);
    assert.ok(card.metaEl.textContent.includes("1 voted"));
  });

  it("unloading the card while its warm runs leaves no timer and ignores the late answer", async () => {
    const h = createHarness();
    h.cold.add(`decision/${ID}`);
    const card = h.mount();
    card.unload();
    assert.deepEqual(timers.pending(), []);
    h.resolveWarm(true);
    await settle(timers);
    assert.equal(card.cold, null);
  });
});

describe("the card's place in the plugin bundle", () => {
  it("the decision chip keeps its shape for the dialog's linked decisions", () => {
    const { source } = createSandbox(createMockObsidian());
    source("orbit-core/runtime/i18n.js").configureI18n({ language: "en" });
    const card = source("orbit-decisions/src/card.js");
    assert.deepEqual(card.decisionChip({ archived: { actor: "a" } }, null), { text: "Archived", tone: "gray" });
  });
});
