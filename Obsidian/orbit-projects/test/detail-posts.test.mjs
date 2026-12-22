import test from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { answer, item, projectSession, repo } from "./helpers/project-session.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";
import { obsidianState } from "./helpers/mock-env.mjs";
import { issue, pullRequest } from "./helpers/fake-github.mjs";

function panel(h) {
  const { ItemPanel } = h.load("detail-view");
  return Object.assign(Object.create(ItemPanel.prototype), {
    view: { plugin: h.plugin, data: () => h.data }, session: h.plugin.sessionKey(),
    repo, project: { repo }, number: 1, posting: new Set(), confirmPost: () => true,
  });
}

async function session(t) {
  const h = await projectSession(t, () => answer({}, 403));
  h.plugin.afterOwnAction = () => {};
  h.data.account();
  h.failed = () => h.data.detail(item).failed;
  h.bodies = () => h.failed().map(e => e.body);
  h.gate = createGate();
  h.hold = () => {
    const hold = h.gate.faults.hold("post");
    t.after(hold.release);
    return hold;
  };
  h.accept = q => h.gate.perform({ op: "post" }, { whole: () => answer({ id: 10, body: q.body.body }, 201) });
  h.posts = () => h.calls.filter(q => q.method === "POST").length;
  return h;
}

test("a saved refusal names the missing token permissions even after reconnecting", async t => {
  const h = await session(t);
  h.request = () => answer({}, 403, { "x-accepted-github-permissions": "issues=write" });
  const reason = new (h.load("github").GitHubError)("permissions").message;
  await assert.rejects(h.data.comment({ ...item, body: "Keep this" }), { message: reason });
  await h.switchTo("bob");
  await h.switchTo("alice");
  const [entry] = h.failed();
  assert.equal(entry.body, "Keep this");
  assert.ok(entry.message.includes(reason), entry.message);
  assert.ok(entry.message.includes(h.load("orbit-core/runtime/i18n").t("The post was not sent; your text is saved on this device.")));
});

test("the failed review explains that the pull closed before confirmation", async t => {
  const h = await session(t);
  const pull = pullRequest(repo, 1);
  h.request = q => answer(q.path.endsWith("/pulls") ? [pull] : { ...pull, state: "closed" });
  await h.data.loadList({ repo });
  const reason = h.load("orbit-core/runtime/i18n").t("Only an open pull request by someone else can be reviewed here.");
  await assert.rejects(h.data.review({ ...item, revision: h.data.item(item), event: "APPROVE" }), { message: reason });
  assert.ok(h.failed()[0].message.includes(reason), h.failed()[0].message);
  assert.equal(h.posts(), 0);
});

test("posting or retrying after an account switch explains the refusal and keeps the original reply", async t => {
  const h = await session(t), p = panel(h);
  await p.post("comment", "original");
  const [entry] = h.failed();
  const notices = obsidianState.notices.length;
  p.confirmPost = async () => { await h.switchTo("bob"); return true; };
  await p.retryPost(entry);
  await p.post("comment", "stale");
  assert.equal(h.posts(), 1);
  const changed = h.load("orbit-core/runtime/i18n").t("The GitHub connection changed. Check the account and try again.");
  assert.deepEqual(obsidianState.notices.slice(notices), [changed, changed]);
  await h.switchTo("alice");
  assert.deepEqual(h.bodies(), ["original"]);
});

test("overlapping retries keep each refused comment until its own acknowledgement", async t => {
  const h = await session(t), p = panel(h);
  await p.post("comment", "first");
  await p.post("comment", "second");
  const [first, second] = h.failed();
  const held = h.hold();
  h.request = h.accept;
  const retry = p.retryPost(first);
  await held.reached;
  await p.retryPost(second);
  held.release();
  await retry;
  assert.deepEqual(h.bodies(), ["second"]);
  await p.retryPost(first);
  assert.equal(h.posts(), 3, "a stale retry cannot resubmit an acknowledged entry");
  await p.retryPost(second);
  assert.deepEqual(h.bodies(), []);
});

test("a locked or closed editor cannot take a failed reply, even after confirmation", async t => {
  const h = await session(t), p = panel(h);
  await p.post("comment", "only copy");
  const [entry] = h.failed();
  p.composer = null;
  p.editFailed(entry);
  assert.deepEqual(h.bodies(), ["only copy"]);
  p.confirmPost = () => { p.disposed = true; return true; };
  await p.retryPost(entry);
  assert.deepEqual(h.bodies(), ["only copy"]);
  assert.equal(h.posts(), 1);
});

test("only one copy of the same reply is sent from two open panels", async t => {
  const h = await session(t);
  h.request = h.accept;
  await Promise.all([panel(h).post("comment", "once"), panel(h).post("comment", "once")]);
  assert.equal(h.posts(), 1);
  assert.equal(h.data.detail(item).timeline?.length, 1);
});

test("a lost response makes Retry check GitHub, not publish a second copy", async t => {
  const h = await session(t), p = panel(h);
  const received = [];
  h.request = q => {
    if (q.method === "GET") return answer(received);
    received.push({ id: 42, user: { login: "alice" }, body: q.body.body, created_at: new Date().toISOString() });
    throw new Error("connection broke after the write");
  };
  await p.post("comment", "once");
  await p.retryPost(h.failed()[0]);
  assert.equal(received.length, 1);
  assert.ok(h.calls.some(q => q.method === "GET" && q.path.endsWith("/comments")));
  assert.equal(h.failed()[0]?.code, "post-matched");
  await p.post("comment", "once");
  assert.equal(received.length, 1, "the editor must not bypass the unknown-delivery guard");
});

test("unknown delivery survives reopening and a missing match never authorizes a repost", async t => {
  const h = await session(t);
  h.request = q => q.method === "GET" ? answer([]) : answer({}, 503);
  await panel(h).post("comment", "lost answer");
  await h.switchTo("bob");
  assert.deepEqual(h.bodies(), []);
  await h.switchTo("alice");
  assert.equal(h.failed()[0]?.unknown, true);
  await panel(h).retryPost(h.failed()[0]);
  assert.equal(h.posts(), 1);
  assert.deepEqual(h.bodies(), ["lost answer"]);
});

test("an interrupted send is recoverable on this device until the server acknowledges it", async t => {
  const h = await session(t);
  const held = h.hold();
  h.request = h.accept;
  const posting = panel(h).post("comment", "in transit");
  await held.reached;
  const restored = h.load("orbit-core/projects/engine").createProjectsData({
    app: h.app, connection: h.plugin.connection, session: () => h.plugin.session(),
    http: h.plugin.http, githubHelpers: h.load("github"),
  });
  t.after(() => restored.dispose());
  assert.equal(restored.detail(item).failed[0]?.body, "in transit");
  assert.equal(restored.detail(item).failed[0]?.unknown, true);
  held.release();
  await posting;
  await h.switchTo("bob");
  await h.switchTo("alice");
  assert.deepEqual(h.bodies(), []);
});

test("a denied reply survives a newer draft and Edit transfers both to a saved draft", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const p = h.view.item;
  h.plugin.confirmGitHub = async () => true;
  h.fake.state.failPosts = true;
  p.composer.set("original");
  assert.equal(await p.composer.submit("comment"), false);
  assert.equal(p.composer.value, "original");
  p.composer.set("new draft");
  await h.settle();
  const storage = Object.fromEntries(h.app._localStorage);
  const again = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } }, localStorage: storage });
  t.after(() => again.close());
  again.view.openItem(1);
  await again.settle();
  const next = again.view.item;
  assert.equal(next.composer.value, "new draft");
  assert.equal(next.detail().failed[0]?.body, "original");
  next.editFailed(next.detail().failed[0]);
  assert.equal(next.composer.value, "original\n\nnew draft");
  assert.equal(next.detail().failed.length, 0);
  const draft = [...again.app._localStorage].find(([k]) => k.startsWith("orbit-ui-draft:"));
  assert.equal(draft?.[1]?.text, "original\n\nnew draft", "the transfer is durable before the failed entry is removed");
});

test("Edit keeps the exact reply available when the draft store refuses the transfer", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const p = h.view.item;
  h.fake.state.failPosts = true;
  const original = "    preformatted\n";
  await p.post("comment", original);
  const [entry] = p.detail().failed;
  const save = h.app.saveLocalStorage;
  h.app.saveLocalStorage = (key, value) => {
    if (!key.startsWith("orbit-ui-draft:")) save(key, value);
  };
  p.editFailed(entry);
  assert.equal(p.detail().failed[0]?.body, original);
  h.app.saveLocalStorage = save;
  p.editFailed(entry);
  assert.equal(p.composer.value, original);
  assert.equal(p.detail().failed.length, 0);
});

test("a retry clears only the matching draft after GitHub accepts it", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const p = h.view.item;
  h.plugin.confirmGitHub = async () => true;
  for (const next of ["", "newer text"]) {
    h.fake.state.failPosts = true;
    p.composer.set("saved");
    assert.equal(await p.composer.submit(), false);
    if (next) p.composer.set(next);
    h.fake.state.failPosts = false;
    await p.retryPost(p.detail().failed[0]);
    await h.settle();
    assert.equal(p.composer.value, next);
    assert.equal(p.detail().failed.length, 0);
  }
});

test("a device that cannot save the outgoing copy refuses to send", async t => {
  const h = await session(t);
  h.request = h.accept;
  h.app.saveLocalStorage = () => { throw new Error("full"); };
  assert.equal(await panel(h).post("comment", "do not lose"), false);
  assert.equal(h.posts(), 0);
});
