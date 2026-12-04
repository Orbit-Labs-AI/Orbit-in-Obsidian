"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { viewsEnv, identityApi, memoryStore, inboxPlugin, openView, activityRow, READER } = require("./views-env.cjs");

const SRC = path.resolve(__dirname, "../src");

function providedPlugin(env, { tab, opened, store }) {
  const api = identityApi();
  api.request = async () => [];
  const plugin = inboxPlugin(env, { api, store, inbox: [activityRow(1)] });
  delete plugin.snapshot;
  const { ProvidedRows, PROVIDED_KIND } = env.sandbox.require(path.join(SRC, "providers.js"));
  const { rowId } = env.sandbox.require(path.resolve(SRC, "../../orbit-collab-core/notifications.js"));
  plugin.provided = new ProvidedRows({ rowIdOf: (actor, provider, key) => rowId(actor, PROVIDED_KIND, provider, key) });
  Object.assign(plugin, { ensureAccount: async () => store, syncRows: async () => [], releaseRows: async () => [] });
  plugin.provided.provide("orbit-projects:reviews", { list: () => [
    { id: "Orbit-Labs-AI/Orbit#12", section: "todo", category: "review-request", title: "Orbit-Labs-AI/Orbit#12 Fix the probe", reason: "@alice asks for your review.", sender: "alice", at: Date.now() - 60000, open: () => { opened.push("review"); } },
    { id: "Orbit-Labs-AI/Orbit#9:merged:1", section: "activity", category: "pull-request", title: "Orbit-Labs-AI/Orbit#9 Speed up start", reason: "Your pull request was merged.", at: Date.now() - 120000, open: () => { opened.push("news"); } },
  ] });
  store.set("ui:tab", tab);
  return plugin;
}

test("a provider's to-do shows its own chip and an Open action that goes through the provider, and offers no snooze", async () => {
  const env = await viewsEnv();
  try {
    const opened = [], store = memoryStore();
    const plugin = providedPlugin(env, { tab: "todo", opened, store });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const row = view.contentEl.querySelector('.orbit-notify-row[data-kind="provided"]');
    assert.ok(row, "the provider's to-do is drawn");
    assert.equal(row.dataset.section, "reviews");
    assert.equal(row.querySelector(".orbit-notify-kind").textContent, env.i18n.t("Review requested"));
    assert.equal(row.querySelector(".orbit-notify-card-title").textContent, "Orbit-Labs-AI/Orbit#12 Fix the probe");
    const actions = view.menus.get(row.dataset.id).map(entry => entry.action);
    assert.ok(actions.includes("open"));
    assert.equal(actions.some(action => action.startsWith("remind")), false, "a provided row has no banner to hold back");
    env.fire(row.querySelector('[data-action="open"]'), "click", { button: 0 });
    await env.settle();
    assert.deepEqual(opened, ["review"]);
    assert.equal(store.get(`t:${row.dataset.id}`), 1, "opening it clears its dot");
    await view.onClose();
  } finally { env.done(); }
});

test("a provider's activity row joins Activity, opens through the provider and is then read; no provided row enters the stored inbox", async () => {
  const env = await viewsEnv();
  try {
    const opened = [], store = memoryStore();
    const plugin = providedPlugin(env, { tab: "activity", opened, store });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const row = view.contentEl.querySelector('.orbit-notify-row[data-kind="provided"]');
    assert.ok(row, "the provider's activity row is drawn");
    assert.equal(row.dataset.section, "progress");
    assert.equal(row.querySelector(".orbit-notify-kind").textContent, env.i18n.t("Pull request"));
    assert.equal(row.querySelector(".orbit-notify-phrase").textContent, "Your pull request was merged.");
    const id = row.dataset.id;
    env.fire(row, "click", { button: 0 });
    await env.settle();
    assert.deepEqual(opened, ["news"]);
    assert.equal(store.get(`r:${id}`), 1);
    await env.advance(5000);
    const stored = await view.snapshotFor(READER).read();
    assert.ok(stored?.model?.panes?.length, "the inbox stored its panes");
    const storedRows = stored.model.panes.flatMap(pane => pane.rows);
    assert.ok(storedRows.length >= 1, "the feed's own row is stored");
    assert.equal(storedRows.some(item => item.kind === "provided" || item.id === id), false);
    await view.onClose();
  } finally { env.done(); }
});
