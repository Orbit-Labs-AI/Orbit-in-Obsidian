import test from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { answer, item, projectSession, repo } from "./helpers/project-session.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";
import { obsidianState } from "./helpers/mock-env.mjs";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";

function panel(h) {
  const { ItemPanel } = h.load("detail-view");
  return Object.assign(Object.create(ItemPanel.prototype), {
    view: { plugin: h.plugin, data: () => h.data }, session: h.plugin.sessionKey(),
    repo, project: { repo }, number: 1, posting: new Set(), confirmPost: () => true,
  });
}

async function session(t) {
  const h = await projectSession(t, q => q.method === "GET" ? answer([]) : answer({}, 403));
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
  h.accept = q => q.method === "GET" ? answer([]) : h.gate.perform({ op: "post" }, { whole: () => answer({ id: 10, body: q.body.body }, 201) });
  h.posts = () => h.calls.filter(q => q.method === "POST").length;
  return h;
}

test("a reply keeps the system error out of the notice and records why sending failed", async t => {
  const h = await session(t), p = panel(h), records = [];
  const message = "EIO: cannot write /test/vault/drafts";
  h.app.orbitDiagnostics = { push: record => records.push(record) };
  h.plugin.postToGitHub = async () => { throw Object.assign(new Error(message), { code: "EIO", syscall: "write" }); };
  assert.equal(await p.post("comment", "still here"), false);
  assert.equal(obsidianState.notices.at(-1), h.load("orbit-core/runtime/i18n").t("This did not work ({code}). Orbit's diagnostics hold the details.", { code: "EIO" }));
  assert.deepEqual(records.map(row => row.data.error.message), [message]);
  assert.equal(p.posting.size, 0);
});

test("a saved refusal names the missing token permissions even after reconnecting", async t => {
  const h = await session(t);
  h.request = q => q.method === "GET" ? answer([]) : answer({}, 403, { "x-accepted-github-permissions": "issues=write" });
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
  h.request = q => answer(q.path.endsWith("/pulls") ? [pull] : q.path.endsWith("/reviews") ? [] : { ...pull, state: "closed" });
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
  const [entry] = h.failed();
  const checking = p.retryPost(entry);
  await p.post("comment", "once");
  await checking;
  assert.equal(received.length, 1, "the editor must not bypass the unknown-delivery guard");
  assert.ok(h.calls.some(q => q.method === "GET" && q.path.endsWith("/comments")));
  assert.deepEqual(h.failed(), [], "GitHub has the new reply, so no failed entry remains");
  await p.retryPost(entry);
  assert.equal(received.length, 1, "a stale Retry cannot post again");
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

test("an old identical reply cannot acknowledge a new one; Retry checks again after a fresh confirmation", async t => {
  const h = await session(t), p = panel(h), body = "收到";
  const old = { id: 31, user: { login: "alice" }, body, created_at: "2099-01-01T00:00:00Z" };
  let allowed = false, confirms = 0;
  p.confirmPost = () => { confirms++; return allowed; };
  h.request = q => q.method === "GET" ? answer([old]) : answer({}, 502);
  await p.post("comment", body);
  const first = h.failed()[0];
  await p.retryPost(first);
  assert.equal(h.failed()[0]?.code, "post-missing");
  assert.equal(h.posts(), 1);
  assert.equal(confirms, 0);
  await p.retryPost(first);
  assert.equal(h.posts(), 1, "a stale check cannot authorize a resend");
  await p.retryPost(h.failed()[0]);
  assert.equal(confirms, 1);
  assert.equal(h.posts(), 1, "cancelling keeps the reply on the device");
  allowed = true;
  h.request = q => q.method === "GET" ? answer([old]) : h.accept(q);
  await p.retryPost(h.failed()[0]);
  assert.equal(confirms, 2);
  assert.equal(h.posts(), 2);
  assert.deepEqual(h.bodies(), []);
});

test("an incomplete check never unlocks a resend and a delayed match cancels it even after confirmation", async t => {
  const h = await session(t), p = panel(h), body = "Checked";
  h.request = q => q.method === "GET" ? answer([]) : answer({}, 503);
  await p.post("comment", body);
  h.request = () => answer([], 200, { link: '<https://api.github.com/repos/o/r/issues/1/comments?per_page=100&page=2>; rel="next"' });
  await p.retryPost(h.failed()[0]);
  assert.equal(h.failed()[0].unknown, true);
  assert.notEqual(h.failed()[0].code, "post-missing");
  h.request = () => answer([]);
  const before = obsidianState.notices.length;
  await p.post("comment", body);
  assert.equal(h.failed()[0].code, "post-missing");
  assert.ok(obsidianState.notices.length > before, "a confirmed Comment that only checked delivery explains why");
  p.confirmPost = () => {
    h.request = () => answer([{ id: 42, body, user: { login: "alice" }, created_at: "2001-01-01T00:00:00Z" }]);
    return true;
  };
  await p.retryPost(h.failed()[0]);
  assert.deepEqual(h.failed(), []);
  assert.equal(h.posts(), 1);
});

test("Retry checks a lost review by server ID across pages and keeps a newer draft", async t => {
  const h = await session(t), pull = pullRequest(repo, 1);
  const p = panel(h), body = "Looks right";
  const old = { id: 3, state: "APPROVED", user: { login: "alice" }, body, commit_id: pull.head.sha };
  let sent = false;
  h.request = q => {
    if (q.path.endsWith("/pulls")) return answer([pull]);
    if (q.path.endsWith("/pulls/1")) return answer(pull);
    if (q.method === "POST") { sent = true; throw new Error("response lost"); }
    if (q.url.searchParams.has("page")) return answer([{ ...old, id: 5, submitted_at: "2001-01-01T00:00:00Z" }]);
    return answer([old], 200, sent ? { link: `<${q.url}&page=2>; rel="next"` } : {});
  };
  await h.data.loadList({ repo });
  p.reviewRevision = h.data.item(item);
  await p.post("approve", body);
  p.composer = { value: "Newer", acknowledge: () => assert.fail("another draft must survive") };
  await p.retryPost(h.failed()[0]);
  assert.equal(h.posts(), 1);
  assert.deepEqual(h.failed(), []);
  assert.ok(h.calls.some(q => q.url.searchParams.get("page") === "2"));
});

test("trying to submit from the keyboard while offline says the draft was not sent", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  h.plugin.onOnline(false);
  await h.settle();
  const p = h.view.item;
  p.composer.set("Send when online");
  const before = obsidianState.notices.length;
  assert.equal(await p.composer.submit(), false);
  assert.equal(p.composer.value, "Send when online");
  assert.ok(obsidianState.notices.length > before);
  assert.equal(h.fake.count(q => q.method === "POST" && q.path.endsWith("/comments")), 0);
});

test("a matched lost reply leaves the editor and the failed list without a second copy", async t => {
  const comments = { 1: [] };
  const fake = createFakeGitHub({ viewer: "alice", repos: { [repo]: { issues: [issue(repo, 1)], comments } } });
  const plain = fake.request;
  fake.request = async q => {
    const result = await plain(q);
    if (q.method === "POST" && q.url.endsWith("/comments")) throw new Error("connection reset");
    return result;
  };
  const h = await createViewEnv({ tab: "issues", fake });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const p = h.view.item;
  h.plugin.confirmGitHub = async () => true;
  p.composer.set("Please rebase");
  await p.composer.submit();
  await h.settle();
  await p.retryPost(p.detail().failed[0]);
  await h.settle();
  assert.equal(p.composer.value, "");
  assert.deepEqual(p.detail().failed, []);
  assert.deepEqual(comments[1].map(c => c.body), ["Please rebase"]);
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
