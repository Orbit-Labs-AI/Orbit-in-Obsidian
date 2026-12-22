"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, accountStore, inboxPlugin, openView, activityRow, hex } = require("./views-env.cjs");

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

async function handover(t, run) {
  const env = await viewsEnv(t), { plugins } = env.host.app.plugins;
  const comment = n => ({ ...activityRow(n, { kind: "comment", path: "Notes/Plan.md" }), commentId: "c1", topicId: "c1" });
  const people = Object.fromEntries(["bob", "carol"].map(login => [login, { api: identityApi({ actor: login }), store: accountStore(env, { "ui:tab": "activity" }, login) }]));
  const plugin = inboxPlugin(env, { api: people.bob.api, inbox: [comment(1)] });
  delete plugin.store;
  await plugin.delivery.ingest("carol", { rows: [comment(2)] }, people.carol.api);
  plugin.snapshot = async () => { const actor = plugin.actorNow(); return { actor, api: people[actor].api, rows: [], signature: actor }; };
  const signIn = login => { plugins["orbit-identity"] = { api: people[login].api }; plugin.account = { login, store: people[login].store }; };
  signIn("bob");
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(1000);
  const card = () => view.contentEl.querySelector(".orbit-notify-row:not(.is-leaving)"), archive = () => card().querySelector('[data-action="archive"]');
  const above = () => view.contentEl.querySelector('[data-banner="view-error"]')?.textContent || "", line = () => card().querySelector(".orbit-notify-row-error").textContent;
  const next = async () => { signIn("carol"); plugin.changed(); await env.clock.advance(1000); assert.equal(card().dataset.id, hex(2)); };
  const read = login => people[login].store.entries("r:").size;
  await run({ plugin, archive, above, line, signIn, next, read }, env);
  await view.onClose();
}

test("a refusal on the former member's card stands above the next member's list, not on her card of the same comment", t => handover(t, async ({ archive, above, line, signIn }, env) => {
  const button = archive();
  signIn("carol");
  button.click();
  await env.clock.advance(1000);
  assert.match(above(), /身份已改变/);
  assert.equal(line(), "");
}));

test("what the former member started neither shows on the next member's card of the same comment nor keeps her from acting on it", t => handover(t, async ({ plugin, archive, above, line, next, read }, env) => {
  const mark = plugin.markActivity, gate = Promise.withResolvers();
  plugin.markActivity = () => gate.promise;
  archive().click();
  await env.clock.settle();
  await next();
  await env.clock.advance(15000);
  assert.deepEqual([archive().getAttribute("aria-disabled"), above(), line()], [null, "", ""]);
  plugin.markActivity = mark;
  archive().click();
  await env.clock.settle();
  assert.deepEqual([read("bob"), read("carol")], [0, 1]);
  gate.reject(new Error(REASON));
  await env.clock.advance(1000);
  assert.notEqual(above(), "");
}));
