"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, accountStore, inboxPlugin, openView } = require("./views-env.cjs");

const HEAD = "d".repeat(40);

async function board(t, run, { view: mode = "feed" } = {}) {
  const env = await viewsEnv(t), plugins = env.host.app.plugins.plugins;
  const people = Object.fromEntries(["bob", "carol"].map(login => [login, { api: identityApi({ actor: login }), store: accountStore(env, {}, login) }]));
  const plugin = inboxPlugin(env, { api: people.bob.api });
  delete plugin.store;
  const bind = login => { plugin.account = { login, store: people[login].store }; return people[login].store; };
  plugin.ensureAccount = async login => bind(login);
  plugin.device.bulletin = env.bulletinState({ view: mode });
  plugin.statsData = async ({ days }) => env.source("orbit-notify/src/stats-build.js").buildStats({
    records: {}, roster: people.bob.api.getMembers(), range: { days, to: "2026-11-20" },
  });
  plugin.statsBackfill = async () => ({ computed: 0 });
  let reads = 0;
  const edit = login => ({ type: "created", login, at: env.clock.now() - 60000, path: "Notes/By " + login + ".md", key: login });
  plugin.bulletinData = async () => {
    reads++;
    return { head: HEAD, since: env.clock.now() - 86400000, until: env.clock.now(), more: false, actor: plugin.actorNow(), roster: people.bob.api.getMembers(), events: [edit("bob"), edit("carol")], partial: false };
  };
  const signIn = login => { plugins["orbit-identity"] = { api: people[login].api }; bind(login); };
  const tell = () => env.host.app.workspace.trigger("orbit-identity:changed");
  signIn("bob");
  const view = openView(env, env.BulletinView, plugin);
  env.host.app.workspace.activeLeaf = view.leaf;
  const shown = () => (view.feedHost.hidden ? [] : [...view.feedHost.querySelectorAll(".orbit-notify-feed-item")].map(item => item.textContent));
  const visit = login => people[login].store.get("visit:head") ?? null;
  await view.onOpen();
  await env.clock.advance(6000);
  await run({ plugin, view, people, signIn, tell, shown, visit, reads: () => reads }, env);
}

test("closing the former member's Team activity right after the account changed is a visit of nobody", t => board(t, async ({ view, signIn, shown, visit }) => {
  assert.deepEqual(shown(), ["By carol"]);
  signIn("carol");
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, null]);
}));

test("Mark all as seen on the former member's list marks nothing for the next member and says so", t => board(t, async ({ view, signIn, visit }, env) => {
  signIn("carol");
  view.seen.click();
  await env.clock.settle();
  assert.equal(visit("carol"), null);
  assert.deepEqual(env.host.notices.map(note => note.messageEl.textContent), ["身份已改变。请刷新后再处理通知。"]);
  await view.onClose();
}));

test("after the account changed Team activity shows the next member's own list, and only looking at that is her visit", t => board(t, async ({ view, signIn, tell, shown, visit }, env) => {
  signIn("carol");
  tell();
  assert.deepEqual(shown(), [], "the former member's list is gone at once");
  await env.clock.advance(500);
  assert.deepEqual(shown(), ["By bob"]);
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, null], "a glance is no visit");
}));

test("a list that was still being read for the former member never replaces the next member's own", t => board(t, async ({ plugin, view, signIn, tell, shown, visit }, env) => {
  const live = plugin.bulletinData, gate = Promise.withResolvers();
  plugin.bulletinData = async range => { const data = await live(range); if (data.actor === "bob") await gate.promise; return data; };
  void view.read();
  await env.clock.settle();
  signIn("carol");
  tell();
  await env.clock.advance(500);
  gate.resolve();
  await env.clock.advance(6000);
  assert.deepEqual(shown(), ["By bob"]);
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, HEAD]);
}));

test("a visit of the next member counts from her own list", t => board(t, async ({ view, signIn, tell, visit }, env) => {
  signIn("carol");
  tell();
  await env.clock.advance(6000);
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, HEAD]);
}));

test("a change of Identity that keeps the member reads Team activity no second time", t => board(t, async ({ view, tell, reads, visit }, env) => {
  tell();
  await env.clock.advance(500);
  assert.equal(reads(), 1);
  await view.onClose();
  assert.equal(visit("bob"), HEAD);
}));

test("an account that changes behind the statistics gives its own list when the member returns to it", t => board(t, async ({ view, signIn, tell, shown, reads }, env) => {
  view.setMode("feed");
  await env.clock.advance(500);
  view.setMode("stats");
  const before = reads();
  signIn("carol");
  tell();
  await env.clock.advance(500);
  assert.equal(reads(), before);
  view.setMode("feed");
  await env.clock.advance(500);
  assert.deepEqual(shown(), ["By bob"]);
  await view.onClose();
}, { view: "stats" }));
