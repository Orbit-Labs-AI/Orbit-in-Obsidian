import test from "node:test";
import assert from "node:assert/strict";
import { createGate } from "../../orbit-testkit/gate.mjs";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv, shownRows } from "./helpers/view-env.mjs";

const hidden = node => { for (let e = node; e; e = e.parentElement) if (e.hidden) return true; return false; };

for (const [name, lose] of [
  ["meets a dropped connection", h => { h.fake.state.offline = true; }],
  ["waits for the request reserve", async h => { h.fake.state.rate.core.remaining = 250; await h.plugin.data.loadList({ repo: "o/r", kind: "issues", state: "open" }); }],
]) test("a quiet check of an open pull request that " + name + " keeps its checks and adds no warning", async t => {
  const pull = pullRequest("o/r", 9, { author: "alice" }), sha = pull.head.sha;
  const h = await createViewEnv({ repos: { "o/r": {
    pulls: [pull], comments: { 9: [{ id: 1, body_html: "<p>Hello</p>", user: { login: "bob" } }] },
    runs: { [sha]: [{ id: 1, name: "build", status: "completed", conclusion: "success" }, { id: 2, name: "tests", status: "in_progress" }] },
  } } });
  t.after(() => h.close());
  h.view.openItem(9);
  await h.settle();
  await lose(h);
  await h.view.revalidate({ quiet: true }).catch(() => null);
  await h.settle();
  const shown = h.plugin.data.detail({ repo: "o/r", number: 9 });
  assert.equal(shown.checks?.runs.length, 2);
  assert.equal(shown.timeline.length, 1);
  assert.deepEqual([...h.view.bodyEl.querySelectorAll(".orbit-ui-banner")].map(b => b.textContent), []);
});

test("a reply that is being typed keeps its editor, text and focus while the connection drops and returns", async t => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 9, { author: "bob" })] } }, scope: "everyone" });
  t.after(() => h.close());
  h.view.openItem(9);
  await h.settle();
  const reply = () => h.view.item.replyEl, button = () => reply().querySelector('[data-action="comment"]');
  const editor = reply().querySelector("textarea");
  editor.focus();
  editor.value = "Half a sen";
  editor.dispatchEvent(h.env.event("input", { bubbles: true }));
  assert.match(reply().textContent, /Posting to GitHub as @alice/);
  for (const offline of [true, false]) {
    h.fake.state.offline = offline;
    if (offline) await h.view.revalidate({ quiet: true }); else await h.view.refresh(true);
    await h.settle();
    assert.equal(h.plugin.data.status().offline, offline);
    assert.ok(reply().querySelector("textarea") === editor && h.env.doc.activeElement === editor);
    assert.equal(editor.value, "Half a sen");
    assert.equal(Boolean(button().disabled), offline);
    assert.match(reply().textContent, offline ? /Offline/ : /Posting to GitHub as @alice/);
  }
});

test("rows that a first load has shown stay when a later page fails", async t => {
  const pulls = Array.from({ length: 140 }, (_, i) => pullRequest("o/r", 200 - i, { author: "alice" }));
  const fake = createFakeGitHub({ repos: { "o/r": { pulls } } }), send = fake.request;
  fake.request = async q => /page=2/.test(q.url) ? { status: 503, headers: {}, text: "{}" } : send(q);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  await h.settle();
  const [row] = shownRows(h.view);
  assert.ok(row && !hidden(row));
  assert.ok(h.view.bodyEl.querySelector('[data-action="retry"]'));
});

test("the rows of an unfinished first load say that they are only part, outlast a failed retry and grow into the whole list", async t => {
  const pulls = Array.from({ length: 240 }, (_, i) => pullRequest("o/r", 300 - i, { author: "alice" }));
  const fake = createFakeGitHub({ repos: { "o/r": { pulls } } }), send = fake.request;
  let broken = /page=3/;
  fake.request = async q => broken.test(q.url) ? { status: 503, headers: {}, text: "{}" } : send(q);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  const count = () => h.view.headerEl.querySelector('[data-tab="pulls"] .orbit-ui-count').textContent;
  const banner = () => h.view.bodyEl.querySelector(".orbit-ui-banner")?.textContent || "";
  assert.equal(count(), "100");
  assert.match(banner(), /Only part of this list was loaded\. GitHub answered with an error\./);
  broken = /pulls\?/;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.equal(count(), "100");
  assert.ok(shownRows(h.view).length);
  broken = /nothing/;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.equal(count(), "240");
  assert.equal(banner(), "");
});

test("going back to a tab reads its list again when it is older than 30 seconds, and not before", async t => {
  const now = Date.now;
  t.after(() => { Date.now = now; });
  const pulls = [pullRequest("o/r", 9, { author: "alice" })];
  const h = await createViewEnv({ repos: { "o/r": { pulls } } });
  t.after(() => h.close());
  const back = async () => {
    h.view.pick({ tab: "issues" });
    await h.settle();
    pulls.unshift(pullRequest("o/r", 10 + pulls.length, { author: "alice" }));
    h.view.pick({ tab: "pulls" });
    await h.settle();
    return shownRows(h.view, "pulls").length;
  };
  assert.equal(await back(), 1);
  Date.now = () => now() + 31_000;
  assert.equal(await back(), 3);
});

test("closing a pull request updates the item and the open rows even when the remaining requests are reserved for the member", async t => {
  const pull = pullRequest("o/r", 9, { author: "alice" });
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pull, pullRequest("o/r", 8, { author: "alice" })] } } });
  t.after(() => h.close());
  h.fake.state.rate.core.remaining = 250;
  await h.view.refresh(true);
  await h.settle();
  assert.equal(shownRows(h.view).length, 2);
  h.fake.reset();
  pull.state = "closed";
  h.plugin.afterOwnAction(h.plugin.projects()[0], 9, "pull");
  await h.settle();
  assert.equal(h.plugin.data.item({ repo: "o/r", number: 9 }).state, "closed");
  assert.deepEqual([...shownRows(h.view)].map(row => row.dataset.number), ["8"]);
  assert.equal(h.fake.count(q => q.path.endsWith("/pulls")), 0, "the background list still respects the reserve");
});

test("a list that had loaded only in part is read again after the member's own action on one of its items", async t => {
  const pulls = Array.from({ length: 140 }, (_, i) => pullRequest("o/r", 200 - i, { author: "alice" }));
  const fake = createFakeGitHub({ repos: { "o/r": { pulls } } }), send = fake.request;
  let broken = true;
  fake.request = async q => broken && /page=2/.test(q.url) ? { status: 503, headers: {}, text: "{}" } : send(q);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  assert.equal(h.plugin.data.list({ repo: "o/r" }).items.length, 100);
  broken = false;
  h.plugin.afterOwnAction(h.plugin.projects()[0], 200, "pull");
  await h.settle();
  assert.equal(h.plugin.data.list({ repo: "o/r" }).items.length, 140);
});

for (const [name, refusal] of [
  ["GraphQL", { status: 200, text: JSON.stringify({ data: { repository: null }, errors: [{ type: "FORBIDDEN" }] }) }],
  ["HTTP", { status: 403, text: '{"message":"Resource not accessible"}' }],
  ["a server that does not know them", { status: 200, text: JSON.stringify({ errors: [{ extensions: { code: "undefinedField" } }] }) }],
]) test("quiet checks do not repeat a request for reactions refused by " + name + ", but Refresh tries again", async t => {
  const pull = pullRequest("o/r", 9, { author: "alice" });
  const fake = createFakeGitHub({ repos: { "o/r": { pulls: [pull] } } }), send = fake.request;
  let asked = 0;
  fake.request = async q => {
    if (!q.body?.includes("issueOrPullRequest")) return send(q);
    asked++;
    return refusal;
  };
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  h.view.openItem(9);
  await h.settle();
  for (let i = 0; i < 3; i++) {
    await h.view.revalidate({ quiet: true });
    await h.settle();
  }
  assert.equal(asked, 1);
  await h.view.refresh(true);
  await h.settle();
  assert.equal(asked, 2);
});

for (const [name, failure] of [
  ["was lost", null],
  ["met a server error", { status: 502, text: "" }],
  ["timed out inside GitHub", { status: 200, text: JSON.stringify({ data: null, errors: [{ message: "Something went wrong while executing your query." }] }) }],
]) test("reactions and review threads whose request " + name + " arrive with the next quiet check and are not asked for again", async t => {
  const pull = pullRequest("o/r", 9, { author: "alice" });
  const fake = createFakeGitHub({ repos: { "o/r": { pulls: [pull] } } }), send = fake.request;
  const thread = { id: "T1", isResolved: false, path: "a.js", line: 3, comments: { totalCount: 1, nodes: [{ id: "C1", body: "Please change", author: { login: "bob" } }] } };
  const found = { id: "PR_9", headRefOid: pull.head.sha, reactionGroups: [{ content: "HEART", viewerHasReacted: false, reactors: { totalCount: 3 } }], reviewThreads: { nodes: [thread] } };
  let asked = 0;
  fake.request = async q => {
    if (!q.body?.includes("issueOrPullRequest")) return send(q);
    asked++;
    if (asked === 1 && failure) return { headers: {}, ...failure };
    if (asked === 1) throw new Error("socket hang up");
    return { status: 200, headers: {}, text: JSON.stringify({ data: { repository: { issueOrPullRequest: found } } }) };
  };
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  h.view.openItem(9);
  await h.settle();
  assert.equal(h.view.item.detail().reactions, null);
  for (let i = 0; i < 3; i++) { await h.view.revalidate({ quiet: true }); await h.settle(); }
  assert.equal(h.view.item.detail().reactions?.[0].count, 3);
  assert.equal(h.view.item.detail().threads?.length, 1);
  assert.equal(asked, 2);
});

for (const section of ["comments", "reviews"]) test("a first failure to load " + section + " is not a failed refresh of the other replies", async t => {
  const pull = pullRequest("o/r", 9, { author: "alice" });
  const comments = { 9: [{ id: 1, body_html: "<p>Question</p>", user: { login: "bob" } }] };
  const reviews = { 9: [{ id: 2, body_html: "<p>Please change</p>", user: { login: "dan" }, state: "CHANGES_REQUESTED" }] };
  const fake = createFakeGitHub({ repos: { "o/r": { pulls: [pull], comments, reviews } } }), send = fake.request;
  const gate = createGate(), held = gate.faults.hold(section);
  t.after(held.release);
  let broken = true;
  fake.request = q => broken && new URL(q.url).pathname.endsWith("/" + section)
    ? gate.perform({ op: section }, { whole: () => ({ status: 502, headers: {}, text: "" }) }) : send(q);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  h.view.openItem(9);
  await h.settle();
  const { conversation, threadNote } = h.view.item;
  assert.match(conversation.textContent, section === "reviews" ? /Question/ : /Please change/);
  held.release();
  await h.settle();
  assert.doesNotMatch(threadNote.textContent, /last successful load/);
  assert.match(threadNote.textContent, new RegExp(section + " could not be loaded", "i"));
  assert.ok(threadNote.querySelector('[data-action="retry"]'));
  broken = false;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.equal(threadNote.textContent, "");
  broken = true;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.match(threadNote.textContent, new RegExp(section + " could not be refreshed", "i"));
  assert.match(conversation.textContent, /Question/);
  assert.match(conversation.textContent, /Please change/);
});

test("a server error during a quiet check leaves the known checks readable and offers Retry", async t => {
  const pull = pullRequest("o/r", 9, { author: "alice" });
  const runs = { [pull.head.sha]: [{ id: 1, name: "build", status: "completed", conclusion: "success" }, { id: 2, name: "tests", status: "in_progress" }] };
  const fake = createFakeGitHub({ repos: { "o/r": { pulls: [pull], runs } } }), send = fake.request;
  let broken = false;
  fake.request = async q => broken && q.url.includes("/check-runs") ? { status: 502, headers: {}, text: "" } : send(q);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  h.view.openItem(9);
  await h.settle();
  const section = () => h.view.bodyEl.querySelector(".orbit-projects-section");
  const names = () => [...section().querySelectorAll("[data-check]")].map(row => row.dataset.check);
  assert.deepEqual(names(), ["success", "pending"]);
  broken = true;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.deepEqual(names(), ["success", "pending"]);
  assert.match(section().textContent, /what you see is from the last successful load/);
  assert.ok(section().querySelector('[data-action="retry"]'));
  broken = false;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.deepEqual(names(), ["success", "pending"]);
  assert.equal(section().querySelector('[data-action="retry"]'), null);
});

test("without GraphQL a row keeps its known check result while GitHub cannot be reached", async t => {
  const pull = pullRequest("o/r", 9, { author: "alice" });
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pull], runs: { [pull.head.sha]: [{ id: 1, status: "completed", conclusion: "failure" }] } } }, open: false });
  t.after(() => h.close());
  const data = h.plugin.data, item = { repo: "o/r", number: 9 };
  h.fake.state.graphql = "404";
  await data.loadList({ repo: "o/r" });
  await data.pullStates({ repo: "o/r", numbers: [9] });
  assert.equal(data.item(item).checks?.state, "failure");
  h.fake.state.offline = true;
  await data.pullStates({ repo: "o/r", numbers: [9] }).catch(() => null);
  assert.equal(data.item(item).checks?.state, "failure");
});
