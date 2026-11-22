"use strict";
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { loadLocal, createSandbox } = require("../../orbit-collab-core/test/load.cjs");

const HELPERS = path.resolve(__dirname, "../../orbit-collab-core/test/helpers");
const SRC = path.resolve(__dirname, "../src");
const FIXTURE_NOW_MS = Date.UTC(2026, 10, 20, 9, 0, 0);
const READER = "bob";
const MEMBERS = Object.freeze([{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }, { id: "carol", label: "Carol" }]);

const hex = n => String(n).padStart(64, "0").slice(-64).replace(/[^0-9a-f]/g, "a");

async function viewsEnv() {
  const hostModule = await import(pathToFileURL(path.join(HELPERS, "bundle-host.mjs")).href);
  const { StubEvent } = await import(pathToFileURL(path.join(HELPERS, "stub-dom.mjs")).href);
  const host = hostModule.createBundleHost({ folder: "orbit-notify" });
  const saved = new Map(Reflect.ownKeys(globalThis).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  hostModule.installHostGlobals(host);
  const restoreGlobals = () => {
    for (const name of Reflect.ownKeys(globalThis)) {
      if (!saved.has(name)) { try { delete globalThis[name]; } catch { continue; } }
    }
    for (const [name, descriptor] of saved) { try { Object.defineProperty(globalThis, name, descriptor); } catch { continue; } }
  };
  if (typeof globalThis.invokeListeners !== "function") globalThis.invokeListeners = () => {};
  const restoreDate = hostModule.freezeDate(FIXTURE_NOW_MS, () => host.clock.nowMs);
  host.app.plugins.enabledPlugins.add("orbit-identity");
  const sandbox = createSandbox(host.obsidian);
  const Notify = sandbox.require(path.join(SRC, "plugin.js"));
  const { ReminderView } = sandbox.require(path.join(SRC, "view.js"));
  const { BulletinView, bulletinState } = sandbox.require(path.join(SRC, "bulletin.js"));
  const i18n = sandbox.require(path.resolve(SRC, "../../orbit-core/runtime/i18n.js"));
  const drain = () => hostModule.drainMicrotasks();
  async function settle(rounds = 40) {
    for (let round = 0; round < rounds; round++) {
      await drain();
      if (host.io.pending.length) { host.io.flush(); continue; }
      if (!host.clock.advanceToNextTimer()) { await drain(); return; }
    }
  }
  async function advance(ms) {
    const until = host.clock.nowMs + ms;
    for (;;) {
      await drain();
      let next = null;
      for (const timer of host.clock.timers.values()) if (!next || timer.dueAtMs < next.dueAtMs) next = timer;
      if (!next || next.dueAtMs > until) break;
      host.clock.advanceToNextTimer();
    }
    while (host.clock.nowMs < until) {
      const step = until - host.clock.nowMs;
      host.clock.setTimeout(() => {}, step);
      host.clock.advanceToNextTimer();
    }
    await drain();
  }
  const done = () => { restoreDate(); restoreGlobals(); };
  const fire = (target, type, init = {}) => target.dispatchEvent(new StubEvent(type, { bubbles: true, cancelable: true, ...init }));
  return { host, Notify, ReminderView, BulletinView, bulletinState, i18n, sandbox, drain, settle, advance, done, fire };
}

function identityApi({ actor = READER, records = {}, members = MEMBERS, errors = () => [] } = {}) {
  const store = new Map(Object.entries(records).map(([kind, list]) => [kind, new Map(list.map(item => [item.id, item]))]));
  return {
    version: 1,
    getActor: () => actor,
    errors,
    getMembers: () => members,
    get: (kind, id) => store.get(kind)?.get(id) || null,
    list: kind => [...(store.get(kind)?.values() || [])],
    isAdmin: () => false,
    workspace: { diagnostics: [], allowedSource: () => true },
  };
}

function memoryStore(values = {}) {
  const map = new Map(Object.entries(values)), stamps = new Map();
  return {
    memory: false, values: map,
    get: key => map.get(key), has: key => map.has(key), stamp: key => stamps.get(key) || FIXTURE_NOW_MS,
    entries: prefix => new Map([...map].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: stamps.get(key) || FIXTURE_NOW_MS }])),
    set: (key, value) => { if (value === null) map.delete(key); else map.set(key, value); stamps.set(key, Date.now()); return true; },
    setMany: object => { for (const [key, value] of Object.entries(object)) { if (value === null) map.delete(key); else map.set(key, value); stamps.set(key, Date.now()); } return true; },
    delete: key => map.delete(key), touch: () => false,
  };
}

function activityRow(n, { kind = "edit", read = false, sender = "alice", path: page = `Notes/Page ${n}.md`, at = FIXTURE_NOW_MS - n * 60000 } = {}) {
  return { id: hex(n), group: `page:${page}:${n}`, kind, reason: kind === "mention" ? "mention" : "edited-your-page", sender, senders: [sender], path: page, line: 1, summary: "", at, count: 1, read };
}

function inboxPlugin(env, { api = identityApi(), inbox = [], reminders = [], store = memoryStore({ "ui:tab": "activity" }), snapshot } = {}) {
  const { host, Notify } = env;
  host.app.plugins.plugins["orbit-identity"] = { api };
  const { NotificationDelivery, initialState } = loadLocal(path.resolve(SRC, "../../orbit-collab-core/notifications.js"), host.obsidian);
  const plugin = new Notify(host.app, host.manifest);
  plugin.active = true; plugin.epoch = 1; plugin.markRevision = 1; plugin.readySince = Date.now();
  plugin.device = { openIn: "reuse", seen: {}, titles: {}, panes: { activity: { open: {}, shares: {} }, todo: { open: {}, shares: {} } } };
  plugin.saveDevice = patch => { Object.assign(plugin.device, patch); };
  plugin.store = () => store;
  const state = initialState();
  state.actors[api.getActor()] = { receipts: {}, folds: {}, cursor: { head: "a".repeat(40), at: Date.now() }, inbox, rebaseline: false, feed: 2, recent: [] };
  plugin.delivery = new NotificationDelivery({ state, save: async () => {}, notify: () => ({ ok: true }), current: () => true });
  plugin.feed = { status: { state: "ok", at: Date.now() }, healthy: () => true, held: () => false };
  plugin.snapshot = snapshot || (async () => ({ actor: api.getActor(), api, rows: reminders, signature: "fixture" }));
  plugin.excerptOf = async () => null;
  return plugin;
}

function openView(env, View, plugin) {
  const leaf = { app: env.host.app, getRoot: () => env.host.app.workspace.rootSplit };
  const view = new View(leaf, plugin);
  env.host.document.body.appendChild(view.containerEl);
  return view;
}

const notReady = message => Object.assign(new Error(message), { notReady: true });

module.exports = { FIXTURE_NOW_MS, READER, MEMBERS, hex, viewsEnv, identityApi, memoryStore, activityRow, inboxPlugin, openView, notReady };
