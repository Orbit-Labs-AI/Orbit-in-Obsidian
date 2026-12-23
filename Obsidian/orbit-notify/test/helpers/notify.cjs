"use strict";
const assert = require("node:assert/strict");
const { compose, createClock, createIdentityFake, createMemoryDisk, createObsidian, createRandom } = require("../../../orbit-testkit/index.mjs");

const FIXTURE_NOW_MS = Date.UTC(2026, 10, 20, 9);
const LAST_WRITES_MS = 2000;
const READER = "bob";
const MEMBERS = Object.freeze([{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }, { id: "carol", label: "Carol" }]);

function notifyHost(t, { now = FIXTURE_NOW_MS, ...options } = {}) {
  const clock = createClock({ now });
  const host = createObsidian({ ...options, clock });
  const sandbox = host.sandbox();
  t.after(async () => {
    await host.dispose();
    await clock.settle();
    clock.assertIdle();
    host.disk.faults.assertUsed();
    clock.dispose();
  });
  return { host, app: host.app, clock, sandbox, source: sandbox.source };
}

async function openApp(t, { device = createRandom().uuid(), ...options }) {
  const host = await compose(options), sandbox = host.sandbox(), { enabledPlugins } = host.app.plugins;
  enabledPlugins.add("orbit-identity");
  return { t, host, app: host.app, dom: host.dom, clock: host.clock, sandbox, source: sandbox.source, device, cleanup: [() => enabledPlugins.delete("orbit-identity")] };
}

async function closePlugins({ cleanup }) {
  for (const close of cleanup.splice(0).reverse()) await close();
}

function identityApi({ actor = READER, records = {}, members = MEMBERS, errors = () => [] } = {}) {
  return {
    ...createIdentityFake({ actor }),
    errors,
    getMembers: () => members,
    get: (kind, id) => records[kind]?.find(item => item.id === id) ?? null,
    list: kind => [...(records[kind] ?? [])],
    workspace: { diagnostics: [], allowedSource: () => true },
  };
}

function captureDelivery(t, { source }, options = {}) {
  const { NotificationDelivery } = source("orbit-collab-core/notifications.js");
  const notices = [], reports = [], opens = [];
  let disk, saves = 0;
  const delivery = new NotificationDelivery({
    save: async state => { saves++; disk = state; },
    notify: message => { notices.push(message); return { ok: true }; },
    report: message => reports.push(message), open: (...args) => opens.push(args),
    ...options,
  });
  t.after(() => {
    delivery.dispose();
    for (const { title, body, tag, onClick } of notices) {
      assert.equal(typeof title, "string");
      assert.equal(typeof body, "string");
      assert.match(tag, /^orbit-/);
      assert.equal(typeof onClick, "function");
    }
  });
  return { delivery, notices, reports, opens, get disk() { return disk; }, get saves() { return saves; } };
}

function accountStore(env, values = {}, login = READER) {
  const { AccountState } = env.source("orbit-collab-core/account-state.js");
  const { ACCOUNT_RETENTION } = env.source("orbit-notify/src/plugin.js");
  const store = new AccountState(env.app, { login, namespace: "notify", device: env.device, retentionDays: ACCOUNT_RETENTION });
  env.cleanup.push(() => store.dispose());
  store.setMany(values);
  return store;
}

function notifyPlugin(env, { api = identityApi(), inbox = [], store = accountStore(env, {}, api.getActor()) } = {}) {
  const { app, clock, source } = env, login = api.getActor();
  const Notify = source("orbit-notify/src/plugin.js");
  const { initialState } = source("orbit-collab-core/notifications.js");
  app.plugins.plugins["orbit-identity"] = { api };
  const plugin = new Notify(app, source("orbit-notify/manifest.json"));
  plugin.onload = () => {};
  plugin.load();
  env.cleanup.push(() => plugin.unload());
  const state = initialState();
  state.actors[login] = { receipts: {}, folds: {}, cursor: { head: "a".repeat(40), at: clock.now() }, inbox, rebaseline: false, feed: 2, recent: [] };
  const captured = captureDelivery(env.t, env, { state, current: (...who) => plugin.current(...who) });
  Object.assign(plugin, { active: true, epoch: 1, markRevision: 1, readySince: clock.now(), device: { ...plugin.loadDevice(), check: "seen" }, account: { login, store }, delivery: captured.delivery });
  Object.assign(plugin.feed.status, { state: "ok", actor: login, at: clock.now() });
  return { plugin, store, api, login, captured };
}

function createMembers(t, { now = FIXTURE_NOW_MS, files = {}, layout = 1 } = {}) {
  const clock = createClock({ now }), disk = createMemoryDisk(files, { clock }), random = createRandom(), devices = [];
  t.after(async () => {
    for (const device of devices) await closePlugins(device);
    await clock.advance(LAST_WRITES_MS);
    for (const { host } of devices) host.vault.adapter.unwatch();
    for (const { host } of devices) await host.dispose();
    disk.faults.assertUsed();
    disk.dispose();
    clock.dispose();
  });
  return {
    clock, disk,
    async device(login, { api = identityApi({ actor: login }), ...more } = {}) {
      const env = await openApp(t, { clock, disk, device: random.uuid() });
      devices.push(env);
      env.source("orbit-collab-core/store-layout.js").setLayout(layout);
      const member = notifyPlugin(env, { api, ...more });
      Object.assign(member.plugin, { refresh: async () => {}, snapshot: async () => ({ actor: login, api, rows: [] }) });
      return Object.assign(env, member);
    },
  };
}

module.exports = { notifyHost, openApp, closePlugins, identityApi, captureDelivery, accountStore, notifyPlugin, createMembers, FIXTURE_NOW_MS, READER, MEMBERS };
