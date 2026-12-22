"use strict";
const { createClock } = require("../../orbit-testkit/index.mjs");
const { FIXTURE_NOW_MS, READER, MEMBERS, openApp, closePlugins, identityApi, accountStore, notifyPlugin } = require("./helpers/notify.cjs");

const LAST_ANIMATION_MS = 150;

const hex = n => String(n).padStart(64, "0").slice(-64).replace(/[^0-9a-f]/g, "a");

async function viewsEnv(t, options = {}) {
  const clock = createClock({ now: FIXTURE_NOW_MS });
  const env = await openApp(t, { clock, ...options });
  t.after(async () => {
    await closePlugins(env);
    await clock.frame(2);
    await clock.advance(LAST_ANIMATION_MS);
    await env.host.dispose();
    clock.dispose();
  });
  const { source } = env;
  const { ReminderView } = source("orbit-notify/src/view.js");
  const { BulletinView, bulletinState } = source("orbit-notify/src/bulletin.js");
  const fire = (target, type, init = {}) => {
    const win = target.ownerDocument.defaultView;
    const Event = type.startsWith("key") ? win.KeyboardEvent : type.endsWith("click") ? win.MouseEvent : win.Event;
    return target.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, ...init }));
  };
  return Object.assign(env, { ReminderView, BulletinView, bulletinState, i18n: source("orbit-core/runtime/i18n.js"), fire });
}

function activityRow(n, { kind = "edit", read = false, sender = "alice", path: page = `Notes/Page ${n}.md`, at = FIXTURE_NOW_MS - n * 60000 } = {}) {
  return { id: hex(n), group: `page:${page}:${n}`, kind, reason: kind === "mention" ? "mention" : "edited-your-page", sender, senders: [sender], path: page, line: 1, summary: "", at, count: 1, read };
}

function inboxPlugin(env, { api = identityApi(), inbox = [], reminders = [], store = accountStore(env, { "ui:tab": "activity" }), snapshot } = {}) {
  const { plugin } = notifyPlugin(env, { api, inbox, store });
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
