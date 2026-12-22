import test from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { projectSession, repo, item, cardUrl, answer, turn } from "./helpers/project-session.mjs";

test("a stale login cannot restore a disconnected credential or grant the next actor an override", async t => {
  const h = await projectSession(t);
  const gate = Promise.withResolvers();
  h.verify = () => gate.promise;
  const connecting = h.plugin.connect({ source: "token", token: "other-fixture", allowAccountMismatch: true, expectedActor: "work" });
  await turn();
  await h.plugin.disconnect();
  h.actor = "bob";
  h.plugin.syncActorSettings();
  gate.resolve(answer({ login: "work" }));
  await assert.rejects(connecting);
  assert.equal(h.app._secrets.size, 0);
  assert.equal(h.plugin.connection.state().connected, false);
  assert.ok(!h.plugin.loadDevicePrefs("bob")?.expectedLogin);
});

test("Auto retains its selected secret and a retired client's 401 cannot invalidate a replacement", async t => {
  const h = await projectSession(t);
  const gate = Promise.withResolvers();
  const old = h.plugin.connection.client({ request: () => gate.promise }).repo(repo).catch(() => null);
  await turn();
  await h.plugin.connect({ source: "auto" });
  gate.resolve(answer({}, 401));
  await old;
  assert.equal(h.plugin.connection.state().connected, true);
  h.plugin.connection.resetSession();
  assert.ok(await h.plugin.client());
});

test("a list and an unsent post stay in their original session even if an old response arrives last", async t => {
  const gate = Promise.withResolvers();
  const h = await projectSession(t, q => q.actor === "bob" ? answer([{ number: 1, title: "Bob" }]) : gate.promise);
  const first = h.data.loadList({ repo }).catch(() => null);
  const post = h.data.comment({ ...item, body: "Alice" }).catch(() => null);
  await turn();
  await h.switchTo("bob");
  const second = h.data.loadList({ repo });
  const pending = h.data.detail(item).timeline;
  gate.resolve(answer([{ number: 1, title: "Alice" }], 403));
  await Promise.allSettled([first, post, second]);
  assert.equal(pending, null);
  assert.equal(h.data.detail(item).failed.length, 0);
  assert.equal(h.data.list({ repo }).items?.[0]?.title, "Bob");
});

test("an Identity gap, disconnect and account switch cannot reuse another member's client or card", async t => {
  const h = await projectSession(t, q => answer({ number: 1, title: q.actor }));
  await h.switchTo("bob");
  await h.switchTo("alice");
  await h.data.fetchCard(cardUrl);
  await h.data.flush();
  await h.switchTo("");
  h.actor = "bob";
  h.plugin.syncActorSettings();
  assert.equal(h.data.lookup(cardUrl), null);
  assert.equal((await h.data.fetchCard(cardUrl))?.title, "bob");
  await h.plugin.disconnect();
  await h.data.preload([repo]);
  assert.equal(h.data.lookup(cardUrl), null);
});

test("clearing the cache drains earlier writes and changed card answers notify mounted readers", async t => {
  const h = await projectSession(t, () => answer({ number: 1, title: "title" }));
  const events = [];
  h.data.subscribe(e => events.push(e));
  await h.data.fetchCard(cardUrl);
  await turn();
  assert.ok(events.some(e => e.reason === "cards" && e.keys.includes("o/r#1")));
  const a = h.app.vault.adapter, write = a.write, gate = Promise.withResolvers();
  a.write = async (...args) => { await gate.promise; return write(...args); };
  const saving = h.data.flush();
  await turn();
  const clearing = h.data.clear();
  await turn();
  gate.resolve();
  await Promise.all([clearing, saving]);
  assert.equal(h.app._configFiles.size, 0);
});

test("an account change cancels the action that another actor confirmed", async t => {
  const h = await projectSession(t, () => answer({ data: { repository: { issueOrPullRequest: { id: "P", __typename: "PullRequest" } }, closePullRequest: {} } }));
  const gate = Promise.withResolvers();
  h.plugin.confirmGitHub = () => gate.promise;
  const action = h.plugin.runAction({ repo }, 1, "close");
  await h.switchTo("bob");
  gate.resolve(true);
  await assert.rejects(action, { code: "session-changed" });
  assert.equal(h.calls.length, 0);
});

test("the viewer returned by the action lookup must be the confirmed account", async t => {
  for (const login of ["bob", undefined]) {
    const h = await projectSession(t, () => answer({ data: {
      viewer: { login }, repository: { issueOrPullRequest: { id: "P", __typename: "PullRequest" } }, closePullRequest: {},
    } }));
    h.plugin.confirmGitHub = async () => true;
    await assert.rejects(h.plugin.runAction({ repo }, 1, "close"), { code: "session-changed" });
    assert.equal(h.calls.length, 1);
    assert.match(h.calls[0].body.query, /^query/);
  }
});

test("merging rejects a changed viewer even when the vault actor and connection generation stay the same", async t => {
  const h = await projectSession(t);
  const gate = createGate(), confirm = gate.faults.hold("confirm");
  t.after(confirm.release);
  let writes = 0;
  h.plugin.dataLayer = { mergePull: async () => { writes++; }, dispose: async () => {} };
  h.plugin.afterOwnAction = () => {};
  h.plugin.confirmGitHub = () => gate.perform({ op: "confirm" }, { whole: () => true });
  const merge = h.load("actions").mergePull(h.plugin, { project: { repo }, number: 1 });
  await confirm.reached;
  const state = h.plugin.connection.state;
  h.plugin.connection.state = () => ({ ...state(), login: "bob" });
  confirm.release();
  await assert.rejects(merge, { code: "session-changed" });
  assert.equal(writes, 0);
});

test("the Connect dialog never forwards input to a host other than the displayed host", async t => {
  const h = await projectSession(t);
  h.plugin.probeLocalSources = async () => ({});
  const modal = h.plugin.openConnect();
  const row = modal.contentEl.querySelector('[data-source="token"]');
  const field = row.querySelector("input");
  field.value = "fixture-only";
  field.dispatchEvent("input");
  let requests = 0;
  h.verify = () => { requests++; return answer({ login: "alice" }); };
  await h.plugin.updateSettings({ apiBase: "https://enterprise.example.org/api/v3" });
  row.querySelector("button").click();
  await turn();
  modal.close();
  assert.equal(requests, 0);
});

test("disconnect invalidates both provider lists before another account can read them", async t => {
  const h = await projectSession(t);
  let changed = 0;
  const registered = [];
  h.app.plugins.plugins["orbit-notify"] = { api: {
    provide(id, provider) { registered.push(provider); provider.onChange(() => changed++); },
    withdraw() {},
  } };
  h.plugin.collab = h.load("collab").createCollab({ plugin: h.plugin });
  h.plugin.collab.provide();
  await h.plugin.disconnect();
  assert.equal(changed, 2);
  for (const provider of registered) assert.deepEqual(provider.list(), []);
});

test("a lookup during Clear cannot hydrate the replacement session from the retiring snapshot", async t => {
  const h = await projectSession(t, () => answer({ number: 1, title: "retired" }));
  await h.data.fetchCard(cardUrl);
  await h.data.flush();
  const a = h.app.vault.adapter, remove = a.remove;
  const gate = Promise.withResolvers(), ready = Promise.withResolvers();
  a.remove = async path => { ready.resolve(); await gate.promise; return remove(path); };
  const cleared = h.data.clear();
  await ready.promise;
  h.data.lookup(cardUrl);
  await turn();
  gate.resolve();
  await cleared;
  await h.data.preload([]);
  assert.ok(h.data.lookup(cardUrl) === null);
});
