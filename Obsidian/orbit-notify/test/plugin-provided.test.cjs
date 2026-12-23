"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");

const HOST = { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, Modal: class {}, TFile: class {}, Setting: class {} };
const src = name => path.resolve(__dirname, "../src", name);
const core = name => path.resolve(__dirname, "../../orbit-collab-core", name);
const READER = "bob";

function marksStore() {
  const values = new Map();
  return { values, memory: false, get: key => values.get(key), stamp: () => 1, touch: () => false, own: new Map(),
    entries: prefix => new Map([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: 1, device: "" }])),
    set: (key, value) => { if (value === null) values.delete(key); else values.set(key, value); return true; },
    setMany: object => { for (const [key, value] of Object.entries(object)) { if (value === null) values.delete(key); else values.set(key, value); } return true; } };
}

function providedSetup({ items }) {
  const sandbox = createSandbox(HOST), Notify = sandbox.require(src("plugin.js"));
  const { NotificationDelivery, initialState, rowId } = sandbox.require(core("notifications.js"));
  const { ProvidedRows, PROVIDED_KIND } = sandbox.require(src("providers.js"));
  const reminder = { id: "a".repeat(64), kind: "task", targetId: "task-1", title: "Plan the release", reason: "Assigned to you", category: "assignment" };
  const api = { version: 1, getActor: () => READER, errors: () => [], workspace: { diagnostics: [] }, request: async () => [reminder], get: () => null, list: () => [], getMembers: () => [] };
  const state = initialState();
  state.actors[READER] = { receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: false, feed: 2, recent: [] };
  const plugin = new Notify(), store = marksStore(), opened = [];
  plugin.provided = new ProvidedRows({ rowIdOf: (actor, provider, key) => rowId(actor, PROVIDED_KIND, provider, key), onChange: () => { plugin.epoch++; } });
  plugin.provided.provide("orbit-projects:reviews", { list: () => items.map(item => ({ ...item, open: () => { opened.push(item.id); } })) });
  Object.assign(plugin, { active: true, epoch: 0, markRevision: 0, device: { seen: {}, titles: {} }, saveDevice() {}, changed() { plugin.markRevision++; }, armSnooze() {},
    app: { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} } }, ensureAccount: async () => store, store: () => store, syncRows: async () => [], releaseRows: async () => [],
    delivery: new NotificationDelivery({ state, save: async () => {}, notify: () => ({ ok: true }), current: () => true }) });
  return { plugin, api, store, opened, reminder, PROVIDED_KIND };
}

const REVIEW = { id: "Orbit-Labs-AI/Orbit#12", section: "todo", category: "review-request", title: "Orbit-Labs-AI/Orbit#12 Fix the probe", reason: "@alice asks for your review.", sender: "alice", at: 5 };
const MERGED = { id: "Orbit-Labs-AI/Orbit#9:merged:7", section: "activity", category: "pull-request", title: "Orbit-Labs-AI/Orbit#9 Speed up start", reason: "Your pull request was merged.", at: Date.now() - 7 * 60000 };

test("while a provider lists a to-do, snoozing a reminder and retrying failed banners hand the delivery only Notify's own reminders", async () => {
  const { plugin, reminder } = providedSetup({ items: [REVIEW] });
  let refreshed = 0;
  plugin.refresh = async () => { refreshed++; };
  await plugin.snooze(reminder.id, 3600000);
  assert.equal(plugin.delivery.receipt(READER, reminder.id).status, "snoozed");
  await plugin.retry();
  assert.equal(refreshed, 1);
});

test("a provider's activity rows join Activity under opaque IDs, are read and archived through the account's marks, and open through the provider", async () => {
  const { plugin, api, store, opened, PROVIDED_KIND } = providedSetup({ items: [REVIEW, MERGED] });
  const { rows } = await plugin.snapshot({ fresh: true });
  const entries = plugin.activityEntries(READER, api, rows), entry = entries.find(item => item.kind === PROVIDED_KIND);
  assert.ok(entry);
  assert.match(entry.id, /^[a-f0-9]{64}$/);
  assert.equal(entry.read, false);
  assert.equal(entry.title, MERGED.title);
  assert.equal(entries.filter(item => item.kind === PROVIDED_KIND).length, 1, "the provider's to-do stays in To-do");
  assert.deepEqual(await plugin.markReadIds([entry.id], true), { updated: 1 });
  assert.equal(store.get(`r:${entry.id}`), 1);
  await plugin.markReadIds([entry.id], false);
  await plugin.markAllRead();
  assert.equal(store.get(`r:${entry.id}`), 1, "Mark all activity read covers a provider's rows");
  await plugin.openProvided(READER, entry, api);
  assert.deepEqual(opened, [MERGED.id]);
  const listed = await plugin.agentRequests.listRequest();
  const shown = listed.activity.find(item => item.id === entry.id);
  assert.equal(shown.section, "progress");
  assert.equal(Object.hasOwn(shown, "title"), false, "notify.list carries no titles");
});

test("a provider's row that no longer lists cannot be opened from an earlier drawing", async () => {
  const { plugin, api, opened, PROVIDED_KIND } = providedSetup({ items: [MERGED] });
  const { rows } = await plugin.snapshot({ fresh: true });
  const entry = plugin.activityEntries(READER, api, rows).find(item => item.kind === PROVIDED_KIND);
  plugin.provided.withdraw("orbit-projects:reviews");
  await plugin.snapshot({ fresh: true });
  await assert.rejects(plugin.openProvided(READER, entry, api), /no longer available/);
  assert.deepEqual(opened, []);
});
