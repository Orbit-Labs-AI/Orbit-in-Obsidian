"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, accountStore, activityRow, inboxPlugin, openView, hex } = require("./views-env.cjs");

const todo = n => ({ id: hex(n), kind: "page", category: "page-review", targetId: `Notes/Page ${n}.md`, title: `Page ${n}`, reason: "Review requested" });
const TODOS = { bob: [todo(71)], carol: [todo(72)] };

async function inbox(t, tab, run) {
  const env = await viewsEnv(t);
  const people = Object.fromEntries(["bob", "carol"].map(login => [login, { api: identityApi({ actor: login }), store: accountStore(env, { "ui:tab": tab }, login) }]));
  const plugin = inboxPlugin(env, { api: people.bob.api, inbox: [activityRow(1)] });
  delete plugin.store;
  await plugin.delivery.ingest("carol", { rows: [activityRow(5), activityRow(6)] }, people.carol.api);
  plugin.snapshot = async () => { const actor = plugin.actorNow(); return { actor, api: people[actor].api, rows: TODOS[actor], signature: actor }; };
  const signIn = login => { env.host.app.plugins.plugins["orbit-identity"] = { api: people[login].api }; plugin.account = { login, store: people[login].store }; };
  signIn("bob");
  const view = openView(env, env.ReminderView, plugin), find = selector => view.contentEl.querySelector(selector);
  const shown = () => [...view.contentEl.querySelectorAll(".orbit-notify-row:not(.is-leaving)")].map(row => row.dataset.id);
  const marks = login => [...people[login].store.entries().keys()].filter(key => /^[rt]:/.test(key)).sort();
  const press = () => [...view.contentEl.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "全部标为已读").click();
  await view.onOpen();
  await env.clock.advance(1000);
  await run({ plugin, view, people, signIn, shown, marks, press, banner: () => find('[data-banner="view-error"]')?.textContent || "" }, env);
  await view.onClose();
}

const LISTS = { activity: { bob: [hex(1)], carol: [hex(5), hex(6)], kind: "r" }, todo: { bob: [hex(71)], carol: [hex(72)], kind: "t" } };
for (const [tab, { bob, carol, kind }] of Object.entries(LISTS)) {
  test(`Mark all as read in ${tab} marks what the member on the screen has not read`, t => inbox(t, tab, async (s, env) => {
    assert.deepEqual(s.shown(), bob);
    s.press();
    await env.clock.advance(1000);
    assert.deepEqual(s.marks("bob"), bob.map(id => `${kind}:${id}`));
    assert.equal(s.banner(), "");
  }));

  test(`Mark all as read in ${tab}, pressed on the former member's list, marks nothing for the next member, and the reason stays beside the new list`, t => inbox(t, tab, async (s, env) => {
    s.signIn("carol");
    s.press();
    await env.clock.advance(1000);
    assert.deepEqual([s.marks("bob"), s.marks("carol")], [[], []]);
    assert.deepEqual(s.shown(), carol);
    assert.match(s.banner(), /身份已改变/);
    s.press();
    await env.clock.advance(1000);
    assert.deepEqual(s.marks("carol"), carol.map(id => `${kind}:${id}`));
    assert.equal(s.banner(), "");
  }));

  test(`marking all of ${tab} as read is refused when the account changes while the list is read`, t => inbox(t, tab, async s => {
    const gate = Promise.withResolvers(), live = s.plugin.snapshot;
    s.plugin.snapshot = async () => { await gate.promise; return live(); };
    const asked = assert.rejects(tab === "todo" ? s.plugin.markAllTodosRead() : s.plugin.markAllRead(), /Identity changed/);
    s.signIn("carol");
    gate.resolve();
    await asked;
    assert.deepEqual([s.marks("bob"), s.marks("carol")], [[], []]);
  }));
}
