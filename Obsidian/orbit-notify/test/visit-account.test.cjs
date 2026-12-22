"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, memoryStore, inboxPlugin, openView } = require("./views-env.cjs");

const HEAD = "d".repeat(40);

async function board(run, { view: mode = "feed" } = {}) {
  const env = await viewsEnv(), plugins = env.host.app.plugins.plugins;
  const people = Object.fromEntries(["bob", "carol"].map(login => [login, { api: identityApi({ actor: login }), store: memoryStore() }]));
  const plugin = inboxPlugin(env, { api: people.bob.api });
  delete plugin.store;
  const bind = login => { plugin.account = { login, store: people[login].store }; return people[login].store; };
  plugin.ensureAccount = async login => bind(login);
  plugin.device.bulletin = env.bulletinState({ view: mode });
  let reads = 0;
  const edit = login => ({ type: "created", login, at: Date.now() - 60000, path: "Notes/By " + login + ".md", key: login });
  plugin.bulletinData = async () => {
    reads++;
    return { head: HEAD, since: Date.now() - 86400000, until: Date.now(), more: false, actor: plugin.actorNow(), roster: people.bob.api.getMembers(), events: [edit("bob"), edit("carol")], partial: false };
  };
  const signIn = login => { plugins["orbit-identity"] = { api: people[login].api }; bind(login); };
  const tell = () => env.host.app.workspace.trigger("orbit-identity:changed");
  signIn("bob");
  const view = openView(env, env.BulletinView, plugin);
  env.host.app.workspace.activeLeaf = view.leaf;
  const shown = () => (view.feedHost.hidden ? [] : [...view.feedHost.querySelectorAll(".orbit-notify-feed-item")].map(item => item.textContent));
  const visit = login => people[login].store.get("visit:head") ?? null;
  try {
    await view.onOpen();
    await env.advance(6000);
    await run({ plugin, view, people, signIn, tell, shown, visit, reads: () => reads }, env);
  } finally { env.done(); }
}

test("closing the former member's Team activity right after the account changed is a visit of nobody", () => board(async ({ view, signIn, shown, visit }) => {
  assert.deepEqual(shown(), ["By carol"]);
  signIn("carol");
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, null]);
}));

test("Mark all as seen on the former member's list marks nothing for the next member and says so", () => board(async ({ view, signIn, visit }, env) => {
  signIn("carol");
  view.seen.click();
  await env.drain();
  assert.equal(visit("carol"), null);
  assert.deepEqual(env.host.notices, ["身份已改变。请刷新后再处理通知。"]);
  await view.onClose();
}));

test("after the account changed Team activity shows the next member's own list, and only looking at that is her visit", () => board(async ({ view, signIn, tell, shown, visit }, env) => {
  signIn("carol");
  tell();
  assert.deepEqual(shown(), [], "the former member's list is gone at once");
  await env.advance(500);
  assert.deepEqual(shown(), ["By bob"]);
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, null], "a glance is no visit");
}));

test("a list that was still being read for the former member never replaces the next member's own", () => board(async ({ plugin, view, signIn, tell, shown, visit }, env) => {
  const live = plugin.bulletinData, gate = Promise.withResolvers();
  plugin.bulletinData = async range => { const data = await live(range); if (data.actor === "bob") await gate.promise; return data; };
  void view.read();
  await env.drain();
  signIn("carol");
  tell();
  await env.advance(500);
  gate.resolve();
  await env.advance(6000);
  assert.deepEqual(shown(), ["By bob"]);
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, HEAD]);
}));

test("a visit of the next member counts from her own list", () => board(async ({ view, signIn, tell, visit }, env) => {
  signIn("carol");
  tell();
  await env.advance(6000);
  await view.onClose();
  assert.deepEqual([visit("bob"), visit("carol")], [null, HEAD]);
}));

test("a change of Identity that keeps the member reads Team activity no second time", () => board(async ({ view, tell, reads, visit }, env) => {
  tell();
  await env.advance(500);
  assert.equal(reads(), 1);
  await view.onClose();
  assert.equal(visit("bob"), HEAD);
}));

test("an account that changes behind the statistics gives its own list when the member returns to it", () => board(async ({ view, signIn, tell, shown, reads }, env) => {
  view.setMode("feed");
  await env.advance(500);
  view.setMode("stats");
  const before = reads();
  signIn("carol");
  tell();
  await env.advance(500);
  assert.equal(reads(), before);
  view.setMode("feed");
  await env.advance(500);
  assert.deepEqual(shown(), ["By bob"]);
  await view.onClose();
}, { view: "stats" }));
