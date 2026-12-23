"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, inboxPlugin, openView, activityRow } = require("./views-env.cjs");

const REASON = "This page is no longer available.";

async function scene(t, run) {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { inbox: [activityRow(1), activityRow(2)] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const show = async rows => {
    const all = plugin.delivery.state;
    plugin.delivery.state = { ...all, actors: { ...all.actors, bob: { ...all.actors.bob, inbox: rows } } };
    plugin.changed();
    await env.clock.advance(1000);
  };
  const mark = plugin.markActivity;
  plugin.markActivity = () => new Promise((resolve, reject) => env.clock.setTimeout(() => reject(new Error(REASON)), 1500));
  const first = () => view.contentEl.querySelector('.orbit-notify-row[data-id="' + activityRow(1).id + '"]');
  await run({ view, plugin, show, first, restore: () => { plugin.markActivity = mark; }, archive: () => first().querySelector('[data-action="archive"]').click(), reason: () => first().querySelector(".orbit-notify-row-error").textContent }, env);
  await view.onClose();
}

test("why a row's action failed shows under the row although the row was drawn again meanwhile, and stays until the next action", t => scene(t, async ({ first, archive, reason, show }, env) => {
  archive();
  await show([activityRow(1), activityRow(2)].map((row, index) => (index ? row : { ...row, added: 4 })));
  assert.match(first().textContent, /\+4/, "the row was drawn again while its action ran");
  await env.clock.advance(1500);
  assert.notEqual(reason(), "");
  await show([{ ...activityRow(1), added: 5 }, activityRow(2)]);
  assert.match(first().textContent, /\+5/);
  assert.notEqual(reason(), "", "the next drawing keeps the reason");
  archive();
  assert.equal(reason(), "", "the next action clears it");
  await env.clock.advance(1500);
}));

test("why a row's action failed shows at the top of the inbox when the row has left meanwhile", t => scene(t, async ({ view, archive, first, show }, env) => {
  archive();
  await show([activityRow(2)]);
  await env.clock.advance(2500);
  assert.ok(first() === null, "the row has left");
  assert.ok(view.contentEl.querySelector('[data-banner="view-error"]'), "the reason is in the inbox's own error banner");
}));

test("a row that comes back shows no reason of an action from before it left", t => scene(t, async ({ archive, first, reason, show, restore }, env) => {
  archive();
  await env.clock.advance(2000);
  assert.notEqual(reason(), "");
  restore();
  await show([activityRow(2)]);
  await env.clock.advance(1000);
  await show([activityRow(1), activityRow(2)]);
  assert.ok(first(), "the row is back");
  assert.equal(reason(), "");
}));
