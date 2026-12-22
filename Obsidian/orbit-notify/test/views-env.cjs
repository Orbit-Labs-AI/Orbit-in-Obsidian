"use strict";
const { compose, createClock, createRandom } = require("../../orbit-testkit/index.mjs");
const { FIXTURE_NOW_MS, READER, MEMBERS, identityApi, captureDelivery } = require("./helpers/notify.cjs");

const hex = n => String(n).padStart(64, "0").slice(-64).replace(/[^0-9a-f]/g, "a");

async function viewsEnv(t, options = {}) {
  const clock = createClock({ now: FIXTURE_NOW_MS });
  const host = await compose({ clock, ...options });
  const { dom } = host;
  host.app.plugins.enabledPlugins.add("orbit-identity");
  const cleanup = [() => host.app.plugins.enabledPlugins.delete("orbit-identity")];
  t.after(async () => {
    for (const close of cleanup.reverse()) await close();
    await clock.frame(2);
    await clock.advance(150);
    await host.dispose();
    clock.dispose();
  });
  const sandbox = host.sandbox(), { source } = sandbox;
  const Notify = source("orbit-notify/src/plugin.js");
  const { ReminderView } = source("orbit-notify/src/view.js");
  const { BulletinView, bulletinState } = source("orbit-notify/src/bulletin.js");
  const i18n = source("orbit-core/runtime/i18n.js");
  const fire = (target, type, init = {}) => {
    const win = target.ownerDocument.defaultView;
    const Event = type.startsWith("key") ? win.KeyboardEvent : type.endsWith("click") ? win.MouseEvent : win.Event;
    return target.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, ...init }));
  };
  return { t, host, dom, clock, cleanup, source, sandbox, Notify, ReminderView, BulletinView, bulletinState, i18n, fire, device: createRandom().uuid() };
}

function accountStore(env, values = {}, login = READER) {
  const { AccountState } = env.source("orbit-collab-core/account-state.js");
  const store = new AccountState(env.host.app, { login, namespace: "notify", device: env.device, forever: ["visit:", "feed:"] });
  env.cleanup.push(() => store.dispose());
  store.setMany(values);
  return store;
}

function activityRow(n, { kind = "edit", read = false, sender = "alice", path: page = `Notes/Page ${n}.md`, at = FIXTURE_NOW_MS - n * 60000 } = {}) {
  return { id: hex(n), group: `page:${page}:${n}`, kind, reason: kind === "mention" ? "mention" : "edited-your-page", sender, senders: [sender], path: page, line: 1, summary: "", at, count: 1, read };
}

function inboxPlugin(env, { api = identityApi(), inbox = [], reminders = [], store = accountStore(env, { "ui:tab": "activity" }), snapshot } = {}) {
  const { host, Notify, clock, source } = env;
  host.app.plugins.plugins["orbit-identity"] = { api };
  const { initialState } = source("orbit-collab-core/notifications.js");
  const plugin = new Notify(host.app, source("orbit-notify/manifest.json"));
  plugin.onload = () => {};
  plugin.load();
  env.cleanup.push(() => plugin.unload());
  plugin.active = true; plugin.epoch = 1; plugin.markRevision = 1; plugin.readySince = clock.now();
  plugin.device = { openIn: "reuse", seen: {}, titles: {}, panes: { activity: { open: {}, shares: {} }, todo: { open: {}, shares: {} } } };
  plugin.saveDevice = patch => { Object.assign(plugin.device, patch); };
  plugin.store = () => store;
  const state = initialState();
  state.actors[api.getActor()] = { receipts: {}, folds: {}, cursor: { head: "a".repeat(40), at: clock.now() }, inbox, rebaseline: false, feed: 2, recent: [] };
  plugin.delivery = captureDelivery(env.t, env, { state }).delivery;
  Object.assign(plugin.feed.status, { state: "ok", actor: api.getActor(), at: clock.now() });
  plugin.snapshot = snapshot || (async () => ({ actor: api.getActor(), api, rows: reminders, signature: "fixture" }));
  plugin.excerptOf = async () => null;
  return plugin;
}

function openView(env, View, plugin) {
  const leaf = env.host.workspace.getLeaf("tab");
  const view = new View(leaf, plugin);
  view.load();
  env.cleanup.push(() => { view.unload(); view.containerEl.remove(); });
  return view;
}

const notReady = message => Object.assign(new Error(message), { notReady: true });

module.exports = { FIXTURE_NOW_MS, READER, MEMBERS, hex, viewsEnv, identityApi, accountStore, activityRow, inboxPlugin, openView, notReady };
