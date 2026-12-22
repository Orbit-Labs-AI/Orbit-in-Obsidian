"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, inboxPlugin, openView, activityRow } = require("./views-env.cjs");

const LOCKED = "Orbit could not read the saved state on this device; the file is unchanged and Orbit will try again.";

test("the inbox names the locked account file and does not send the member to Orbit Identity, which is fine", async () => {
  const env = await viewsEnv();
  try {
    env.i18n.configureI18n(() => "en");
    const plugin = inboxPlugin(env, { snapshot: async () => { throw Object.assign(new Error(LOCKED), { code: "EBUSY" }); } });
    plugin.lastError = LOCKED;
    plugin.account = { login: "bob", store: { lastError: new Error(LOCKED) } };
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.advance(3000);
    const shown = view.contentEl.textContent;
    assert.doesNotMatch(shown, /Orbit Identity|could not be saved/);
    assert.match(shown, /could not read the saved state/);
    assert.match(shown, /try again/);
    await view.onClose();
  } finally { env.done(); }
});

test("a read failure keeps the same person's rows on screen, with the reason, until the file recovers", async () => {
  const env = await viewsEnv();
  try {
    env.i18n.configureI18n(() => "en");
    const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const before = view.contentEl.querySelector(".orbit-notify-row");
    assert.ok(before);
    const snapshot = plugin.snapshot;
    plugin.snapshot = async () => { throw new Error(LOCKED); };
    plugin.changed();
    await env.advance(35000);
    assert.ok(view.contentEl.querySelector(".orbit-notify-row") === before);
    assert.match(view.contentEl.textContent, /could not read the saved state/);
    assert.doesNotMatch(view.contentEl.textContent, /Orbit Identity/);
    plugin.snapshot = snapshot;
    plugin.changed();
    await env.advance(1000);
    assert.doesNotMatch(view.contentEl.textContent, /could not read the saved state/);
    await view.onClose();
  } finally { env.done(); }
});
