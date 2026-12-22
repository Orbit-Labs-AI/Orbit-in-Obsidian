import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { answer, item, repo } from "./helpers/session-fixture.mjs";
import { projectSession } from "./helpers/project-host.mjs";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv } from "./helpers/project-view.mjs";

function page(url, rows, etag, next = 0) {
  const link = new URL(url);
  link.searchParams.set("page", String(next));
  return answer(rows, 200, { etag, ...(next ? { link: `<${link}>; rel="next", <${link}>; rel="last"` } : {}) });
}

const pulls = (...numbers) => numbers.map(number => pullRequest(repo, number));
const pageNumber = url => Number(url.searchParams.get("page") || 1);

for (const [name, change] of [
  ["opened", rows => rows.unshift(pullRequest(repo, 999))],
  ["closed", rows => rows.splice(0, 1)],
]) test("a pull request " + name + " while a list is read leaves the list complete, without a gap or a repeated row", async t => {
  const rows = Array.from({ length: 240 }, (_, i) => pullRequest(repo, 300 - i));
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, repos: { [repo]: { pulls: rows } } });
  const send = fake.request;
  let left = 1;
  fake.request = req => {
    if (pageNumber(new URL(req.url)) === 2 && left-- > 0) change(rows);
    return send(req);
  };
  const h = await createViewEnv({ clock, fake, open: false });
  t.after(() => h.close());
  const data = h.plugin.data, during = [];
  data.subscribe(e => { if (e.reason === "lists" && data.list({ repo }).items) during.push(data.list({ repo }).items.map(r => r.number)); });
  const shown = await data.loadList({ repo });
  assert.deepEqual(shown.items.map(r => r.number), rows.map(r => r.number));
  assert.deepEqual([shown.complete, shown.error], [true, null]);
  for (const numbers of during) assert.deepEqual(numbers, [...new Set(numbers)].sort((a, b) => b - a), "what is shown meanwhile has every row once and in order");
});

test("a list and a conversation that have become a page shorter are read, although their first page is unchanged", async t => {
  const rows = Array.from({ length: 201 }, (_, i) => pullRequest(repo, 300 - i));
  const comments = Array.from({ length: 201 }, (_, i) => ({ id: i + 1, body_html: "Comment " + i }));
  const h = await createViewEnv({ repos: { [repo]: { pulls: rows, issues: [issue(repo, 1)], comments: { 1: comments } } }, open: false });
  t.after(() => h.close());
  const data = h.plugin.data;
  await data.loadList({ repo });
  await data.loadDetail(item);
  rows.splice(150, 1);
  comments.splice(150, 1);
  assert.deepEqual((await data.loadList({ repo })).items.map(r => r.number), rows.map(r => r.number));
  const shown = await data.loadDetail(item);
  assert.equal(shown.sections.comments, "ready");
  assert.equal(shown.timeline.length, 200);
});

test("a list that moves at every reading keeps the rows of its last complete one", async t => {
  let moving = false;
  const h = await projectSession(t, ({ url }) => pageNumber(url) === 1
    ? page(url, pulls(4, 3), "first", 2)
    : page(url, moving ? pulls(3, 2, 1) : pulls(2, 1), "last"));
  await h.data.loadList({ repo });
  moving = true;
  h.calls.length = 0;
  await assert.rejects(h.data.loadList({ repo }), { code: "incomplete" });
  assert.deepEqual(h.data.list({ repo }).items.map(r => r.number), [4, 3, 2, 1]);
  assert.deepEqual(h.calls.map(c => pageNumber(c.url)), [1, 2, 1, 2], "it is read once more, not endlessly");
});

test("an issue list follows a next link that names a cursor and no page number", async t => {
  const h = await projectSession(t, ({ url }) => {
    if (url.searchParams.has("after")) return answer([issue(repo, 1)]);
    const next = new URL(url);
    next.searchParams.delete("page");
    next.searchParams.set("after", "Y3Vyc29y");
    return answer([issue(repo, 2)], 200, { link: `<${next}>; rel="next"` });
  });
  const shown = await h.data.loadList({ repo, kind: "issues" });
  assert.deepEqual(shown.items.map(r => r.number), [2, 1]);
  assert.equal(shown.complete, true);
});

test("a failed later page leaves the saved list, its row data and its validators unchanged, even across a flush", async t => {
  let failed = false;
  const h = await projectSession(t, ({ url }) => {
    if (pageNumber(url) === 1) return page(url, pulls(failed ? 3 : 2), failed ? "changed" : "original", 2);
    return failed ? answer({}, 503) : page(url, pulls(1), "last");
  });
  const before = await h.data.loadList({ repo });
  await h.data.flush();
  failed = true;
  const during = [];
  await assert.rejects(h.data.loadList({ repo }, {
    background: true, onChunk: () => during.push(h.data.list({ repo }).items.length),
  }), { status: 503 });
  const saved = h.data.list({ repo });
  assert.deepEqual(during, [2]);
  assert.deepEqual(saved.items.map(r => r.number), [2, 1]);
  assert.equal(saved.fetchedAt, before.fetchedAt);
  assert.equal(saved.complete, true);
  assert.equal(saved.error?.code, "failed");
  assert.equal(h.data.item({ repo, number: 3 }), null);
  await h.data.flush();
  const file = Object.entries(h.host.disk.tree()).find(([p]) => p.includes("/snapshots/repo-"));
  assert.deepEqual(JSON.parse(file[1]).queries["pulls:open"].pages.map(p => p.etag), ["original", "last"]);
});

test("a failed background page offers Retry over the previous rows", async t => {
  const rows = Array.from({ length: 101 }, (_, i) => pullRequest(repo, 101 - i, { author: "alice" }));
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, repos: { [repo]: { pulls: rows } } });
  const send = fake.request;
  let fail = false;
  fake.request = req => fail && pageNumber(new URL(req.url)) === 2 ? answer({}, 503) : send(req);
  const h = await createViewEnv({ clock, fake });
  t.after(() => h.close());
  rows[0].title = "Changed";
  fail = true;
  await h.view.revalidate({ quiet: true });
  await h.settle();
  assert.ok(h.view.bodyEl.querySelector('[data-action="retry"]'));
  assert.equal(h.view.headerEl.querySelector('[data-tab="pulls"] .orbit-ui-count').textContent, "101");
  assert.equal(h.plugin.data.item({ repo, number: 101 }).title, "Pull 101");
});

test("a conditional list reload asks for the actual rows when a cached entity has been evicted", async t => {
  const h = await projectSession(t, ({ etag }) => etag ? answer(null, 304) : answer(pulls(1), 200, { etag: "list" }));
  await h.data.loadList({ repo });
  await h.data.flush();
  const [key, raw] = Object.entries(h.host.disk.tree()).find(([p]) => p.includes("/snapshots/repo-"));
  const snapshot = JSON.parse(raw);
  delete snapshot.entities[1];
  h.host.disk.outside.write(key, JSON.stringify(snapshot));
  h.plugin.connection.resetSession();
  const shown = await h.data.loadList({ repo });
  assert.equal(shown.items[0]?.number, 1);
  assert.ok(!h.calls.at(-1).etag);
});

test("a shifting open pull list cannot mislead the publication dialog", async t => {
  const h = await projectSession(t, ({ url }) => page(url, pulls(1), "same", pageNumber(url) === 1 ? 2 : 0));
  const gh = await h.data.client();
  await assert.rejects(gh.openPulls(repo), { code: "incomplete" });
});

test("an unchanged first page cannot hide later comments, reviews or files", async t => {
  let version = "first";
  const h = await projectSession(t, ({ path, url, etag }) => {
    if (path.endsWith("/pulls/1")) return answer(pulls(1)[0]);
    if (path.endsWith("/check-runs")) return answer({ check_runs: [] });
    if (path.endsWith("/status")) return answer({ statuses: [] });
    const n = pageNumber(url);
    const value = n === 1 ? "same" : version;
    if (etag === value) return answer(null, 304);
    const row = path.endsWith("/files") ? { filename: "file" + n, patch: value } : { id: n, body_html: value };
    return page(url, [row], value, n === 1 ? 2 : 0);
  });
  const pull = { ...item, kind: "pull" };
  await h.data.loadDetail(pull);
  await h.data.loadFiles(pull);
  version = "second";
  h.calls.length = 0;
  const shown = await h.data.loadDetail(pull);
  const files = await h.data.loadFiles(pull);
  assert.deepEqual(shown.timeline.filter(row => row.id.endsWith("2")).map(row => row.bodyHtml), ["second", "second"]);
  assert.equal(files[1]?.patch, "second");
  for (const suffix of ["comments", "reviews", "files"]) {
    const requests = h.calls.filter(call => call.path.endsWith(suffix));
    assert.equal(requests[0].etag, "same");
    assert.ok(requests.some(call => pageNumber(call.url) === 2 && call.etag === "first"));
  }
});

test("a failed pull lookup never validates an inferred item that was not saved", async t => {
  let failing = true;
  const h = await projectSession(t, ({ path, etag }) => {
    if (path.endsWith("/issues/1")) return etag ? answer(null, 304) : answer({ number: 1, pull_request: {} }, 200, { etag: "issue" });
    if (path.endsWith("/pulls/1")) return failing ? answer({}, 503) : answer(pulls(1)[0]);
    if (path.endsWith("/check-runs")) return answer({ check_runs: [] });
    if (path.endsWith("/status")) return answer({ statuses: [] });
    return answer([]);
  });
  await assert.rejects(h.data.loadDetail(item), { status: 503 });
  failing = false;
  const shown = await h.data.loadDetail(item);
  assert.equal(shown.entity?.kind, "pull");
  assert.equal(shown.sections.item, "ready");
  assert.equal(h.calls.filter(call => call.path.endsWith("/pulls/1")).length, 2);
});

test("a 304 without cached content gets one unconditional retry, never an empty successful item", async t => {
  let attempts = 0;
  const h = await projectSession(t, ({ path }) => {
    if (path.endsWith("/comments")) return answer([]);
    return ++attempts === 2 ? answer({ number: 1, body_html: "Recovered" }) : answer(null, 304);
  });
  assert.equal((await h.data.loadDetail(item)).body?.html, "Recovered");
  await assert.rejects(h.data.loadDetail(item), { code: "incomplete" });
  assert.equal(attempts, 4);
  assert.equal(h.data.detail(item).body?.html, "Recovered");
  assert.equal(h.data.detail(item).sections.item, "error");
});

test("a later conversation page failure keeps the saved comments visible with Retry", async t => {
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, repos: { [repo]: { pulls: pulls(1) } } });
  const send = fake.request;
  let fail = false;
  fake.request = req => {
    const url = new URL(req.url);
    if (!url.pathname.endsWith("/comments")) return send(req);
    if (pageNumber(url) === 1) return page(url, [{ id: 1, body: "First" }], "first", 2);
    return fail ? answer({}, 503) : page(url, [{ id: 2, body: "Second" }], "second");
  };
  const h = await createViewEnv({ clock, fake, scope: "everyone" });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  assert.equal(h.view.item.detail().timeline.length, 2);
  fail = true;
  await h.view.item.load({ quiet: true });
  await h.settle();
  assert.equal(h.view.item.detail().sections.comments, "error");
  assert.equal(h.view.item.el.querySelectorAll("li.orbit-ui-entry").length, 2);
  assert.ok(h.view.item.threadNote.querySelector('[data-action="retry"]'));
});

async function checksFixture(t) {
  const pull = pulls(1)[0];
  const h = await projectSession(t, ({ path, etag, url }) => {
    if (path === "/graphql") return answer({}, 404);
    if (path === "/repos/o/r") return answer({ default_branch: "main" });
    if (path.endsWith("/branches/main")) return answer({ commit: { sha: pull.head.sha } });
    if (path.endsWith("/pulls")) return answer([pull]);
    if (path.endsWith("/pulls/1")) return answer(pull);
    const n = pageNumber(url);
    if (path.endsWith("/reviews")) return page(url, [{ id: n, user: { login: "bob" }, state: n === 1 ? "APPROVED" : "CHANGES_REQUESTED" }], "review" + n, n === 1 ? 2 : 0);
    if (!path.endsWith("/status") && !path.endsWith("/check-runs")) return answer([]);
    const runs = path.endsWith("/check-runs");
    const version = n === 1 ? "first" : h.fail ? "failing" : "passing";
    if (!h.truncated && etag === version) return answer(null, 304);
    const result = n === 2 && h.fail ? "failure" : "success";
    const rows = Array.from({ length: n === 2 ? 1 : 100 }, (_, i) => runs
      ? { id: n * 100 + i, status: "completed", conclusion: result }
      : { context: "build-" + (n * 100 + i), state: result });
    return page(url, { total_count: 101, [runs ? "check_runs" : "statuses"]: rows }, version, n === 1 && !h.truncated ? 2 : 0);
  });
  h.fail = true;
  return h;
}

test("later check runs and status contexts can fail a pull request and the default branch", async t => {
  const h = await checksFixture(t);
  const pull = { ...item, kind: "pull" };
  const check = summary => {
    assert.equal(summary?.total, 202);
    assert.equal(summary.failed, h.fail ? 2 : 0);
    assert.equal(summary.state, h.fail ? "failure" : "success");
  };
  for (h.fail of [true, false]) {
    check((await h.data.loadDetail(pull)).checks?.summary);
    check((await h.plugin.repoStates.load(repo)).head.checks);
  }
  assert.ok(h.calls.some(c => c.etag === "failing" && pageNumber(c.url) === 2));
});

test("the REST fallback reads all reviews and checks even after an unchanged first page", async t => {
  const h = await checksFixture(t);
  await h.data.loadList({ repo });
  for (h.fail of [true, false]) {
    await h.data.pullStates({ repo, numbers: [1] });
    const row = h.data.item(item);
    assert.equal(row.review.decision, "changes_requested");
    assert.equal(row.checks.total, 202);
    assert.equal(row.checks.failed, h.fail ? 2 : 0);
  }
});

test("a missing advertised check page cannot turn a partial answer into success", async t => {
  const h = await checksFixture(t);
  h.truncated = true;
  const shown = await h.data.loadDetail({ ...item, kind: "pull" });
  assert.equal(shown.sections.checks, "error");
  assert.ok(!shown.checks);
  const state = await h.plugin.repoStates.load(repo);
  assert.ok(state.head.checks?.state !== "success");
  assert.ok(state.head.checks?.incomplete);
});

test("incomplete checks on a previously green pull no longer report success", async t => {
  const h = await checksFixture(t);
  const pull = { ...item, kind: "pull" };
  h.fail = false;
  assert.equal((await h.data.loadDetail(pull)).checks.summary.state, "success");
  h.truncated = true;
  const shown = await h.data.loadDetail(pull);
  assert.equal(shown.sections.checks, "error");
  assert.ok(shown.checks?.summary.state !== "success");
  assert.ok(shown.entity.checks?.state !== "success");
});

test("checking a lost comment response finds a new match on a later page and never resends", async t => {
  let sent = false;
  const h = await projectSession(t, ({ method, url }) => {
    if (method === "POST") { sent = true; throw Error("Lost response"); }
    const n = pageNumber(url);
    return page(url, [{ id: n, user: { login: "alice" }, body: n === 1 ? "earlier" : "sent" }], "page" + n, n === 1 && sent ? 2 : 0);
  });
  await assert.rejects(h.data.comment({ ...item, body: "sent" }));
  const retryId = h.data.detail(item).failed[0].id;
  await h.data.comment({ ...item, body: "sent", retryId });
  assert.deepEqual(h.data.detail(item).failed, []);
  assert.equal(h.calls.filter(c => c.method === "POST").length, 1);
  assert.ok(h.calls.some(c => pageNumber(c.url) === 2));
});

const requestRow = (number, name = repo) => ({
  number, title: "Review " + number, repository_url: "https://api.github.com/repos/" + name,
});

test("review searches use groups of six and revalidate later requests through a 304 without Link", async t => {
  let latest = 51;
  const groups = [];
  const h = await projectSession(t, ({ url, etag }) => {
    const repos = [...url.searchParams.get("q").matchAll(/repo:([^ ]+)/g)].map(m => m[1]);
    groups.push(repos.length);
    if (repos[0] !== repo) return answer({ total_count: 1, items: [requestRow(90, repos[0])] });
    const n = pageNumber(url);
    if (n === 1 && etag === "first") return answer(null, 304);
    const items = n === 1 ? Array.from({ length: 50 }, (_, i) => requestRow(i + 1)) : [requestRow(latest)];
    return page(url, { total_count: 51, items }, n === 1 ? "first" : "version" + latest, n === 1 ? 2 : 0);
  });
  const repos = Array.from({ length: 10 }, (_, n) => n ? repo + n : repo);
  const first = await h.data.reviewRequests({ repos });
  assert.equal(first.length, 52);
  assert.ok(first.some(r => r.id === "o/r#51"));
  assert.ok(groups.includes(4) && groups.includes(6) && Math.max(...groups) === 6);
  latest = 52;
  const updated = await h.data.reviewRequests({ repos });
  assert.ok(h.calls.some(c => c.etag === "version51"));
  assert.ok(!updated.some(r => r.id === "o/r#51"));
  assert.ok(h.data.inbox().rows.some(r => r.id === "o/r#52"));
});

test("a failed, incomplete or redirected search cannot replace the saved review inbox", async t => {
  const h = await projectSession(t, () => answer({ items: [requestRow(7)] }));
  const poll = () => h.data.reviewRequests({ repos: [repo] });
  await poll();
  h.request = ({ url }) => pageNumber(url) === 1 ? page(url, { items: [requestRow(1)] }, "one", 2) : answer({}, 503);
  await assert.rejects(poll(), { status: 503 });
  h.request = () => answer({ incomplete_results: true, items: [] });
  await assert.rejects(poll(), { code: "incomplete" });
  h.request = () => answer({ items: [] }, 200, { link: '<https://other.example/search/issues?page=2>; rel="next"' });
  await assert.rejects(poll(), { code: "incomplete" });
  h.request = ({ url }) => {
    url.searchParams.set("q", "not the same search");
    return page(url, { items: [requestRow(1)] }, "one", 2);
  };
  h.calls.length = 0;
  await assert.rejects(poll(), { code: "incomplete" });
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.data.inbox().rows.map(r => r.number), [7]);
});

test("a review search that counts more requests than it lists still updates the inbox", async t => {
  const h = await projectSession(t, () => answer({ total_count: 3, items: [requestRow(7)] }));
  assert.deepEqual((await h.data.reviewRequests({ repos: [repo] })).map(r => r.number), [7]);
});

test("review search stops at Notify's 200 newest rows instead of publishing a partial first page", async t => {
  const h = await projectSession(t, ({ url }) => {
    const n = pageNumber(url);
    const items = Array.from({ length: 50 }, (_, i) => requestRow((n - 1) * 50 + i + 1));
    return page(url, { total_count: 230, items }, "page" + n, n + 1);
  });
  const rows = await h.data.reviewRequests({ repos: [repo] });
  assert.equal(rows.length, 200);
  assert.equal(rows.at(-1).number, 200);
  assert.equal(Math.max(...h.calls.map(c => pageNumber(c.url))), 4);
});
