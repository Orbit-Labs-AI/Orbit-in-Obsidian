import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { recordAdapterWrites } from "./helpers/device-storage.mjs";
import { BASE, PLUGIN_DIR, projectHost, storeToken } from "./helpers/project-host.mjs";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";

const jsonRes = (status, body, headers = {}) => ({ status, headers, text: body === null ? "" : JSON.stringify(body) });
const PULLS = { repo: "o/r", kind: "pulls", state: "open" };

async function setup(t, { repos = {}, viewer = "alice", clock, host, fake, request } = {}) {
  host ??= await projectHost({ clock });
  const { app } = host;
  fake ??= createFakeGitHub({ viewer, repos, now: host.clock.now });
  const http = request || fake.request;
  const layers = [];
  t.after(async () => {
    try {
      for (const layer of layers) await layer.dispose();
    } finally {
      await host.dispose();
    }
  });
  function reopen() {
    const { source } = host.sandbox();
    const auth = source("orbit-projects/src/auth.js");
    const githubHelpers = source("orbit-projects/src/github.js");
    const engine = source("orbit-core/projects/engine.js");
    storeToken(app, auth, viewer);
    const connection = auth.createConnection(app, { http });
    let current = { source: "token", apiBase: BASE, actor: viewer, expectedActor: "", requireActor: true };
    const data = engine.createProjectsData({ app, connection, session: () => current, http, pluginDir: PLUGIN_DIR, githubHelpers });
    layers.push(data);
    const events = [];
    data.subscribe(event => events.push(event));
    return { host, app, auth, engine, fake, clock: host.clock, connection, data, events, reopen, setSession: next => { current = next; } };
  }
  return reopen();
}

const pullsOf = (count, options = {}) => Array.from({ length: count }, (_, index) => pullRequest("o/r", 2000 - index, options));
const apiCalls = fake => fake.log.filter(entry => entry.path !== "/user");

test("a list arrives page by page as chunks and every later revalidation is conditional on each page's ETag", async t => {
  const { data, fake } = await setup(t, { repos: { "o/r": { pulls: pullsOf(140) } } });
  assert.equal(data.list(PULLS).items, null, "nothing is stored before the first load");
  const chunks = [];
  const first = await data.loadList(PULLS, { onChunk: (items, progress) => chunks.push([items.length, progress.page, progress.total]) });
  assert.equal(first.items.length, 140);
  assert.equal(first.complete, true);
  assert.deepEqual(chunks, [[100, 1, 2], [40, 2, 2]]);
  fake.reset();
  const again = await data.loadList(PULLS);
  assert.equal(again.items.length, 140);
  assert.deepEqual(apiCalls(fake).map(entry => `${entry.page}:${entry.conditional}:${entry.status}`), ["1:true:304", "2:true:304"]);
  assert.ok(data.list(PULLS).items === again.items, "an unchanged revalidation keeps the same row array");
});

test("further pages load in parallel waves of three after the first, and a list stops at 500 rows", async t => {
  const { data, fake, engine: { MAX_LIST_ITEMS, PAGE_CONCURRENCY } } = await setup(t, { repos: { "o/r": { pulls: pullsOf(620) } } });
  const order = [];
  const shown = await data.loadList(PULLS, { onChunk: (items, progress) => order.push(progress.page) });
  assert.equal(shown.items.length, MAX_LIST_ITEMS);
  assert.equal(shown.complete, false);
  assert.deepEqual(order, [1, 2, 3, 4, 5]);
  assert.deepEqual(apiCalls(fake).map(entry => entry.page), [1, 2, 3, 4, 5, 1, 2, 3, 4]);
  assert.ok(apiCalls(fake).slice(5).every(entry => entry.conditional && entry.status === 304));
  assert.equal(fake.state.maxInFlight, PAGE_CONCURRENCY);
});

test("loads of one list that overlap share one run", async t => {
  const { data, fake } = await setup(t, { repos: { "o/r": { pulls: pullsOf(140) } } });
  const results = await Promise.all([data.loadList(PULLS), data.loadList(PULLS), data.loadList(PULLS)]);
  assert.deepEqual(results.map(result => result.items.length), [140, 140, 140]);
  assert.deepEqual(apiCalls(fake).map(entry => [entry.page, entry.conditional]), [[1, false], [2, false], [1, true]]);
  assert.equal(fake.count(entry => entry.path === "/user"), 1);
});

test("issue lists skip pull requests across pages and keep only issues", async t => {
  const issues = Array.from({ length: 30 }, (_, index) => issue("o/r", 100 + index));
  const { data } = await setup(t, { repos: { "o/r": { pulls: pullsOf(150), issues } } });
  const shown = await data.loadList({ repo: "o/r", kind: "issues", state: "open" });
  assert.equal(shown.items.length, 30);
  assert.ok(shown.items.every(item => item.kind === "issue"));
  assert.equal(shown.items[0].comments, 2);
});

test("rows are slim: the device keeps the fields rows, cards and the index read, far less than GitHub sends", async t => {
  const pulls = pullsOf(140, { requested: ["alice"], labels: ["bug"] });
  const { host, data } = await setup(t, { repos: { "o/r": { pulls } } });
  const shown = await data.loadList(PULLS);
  const row = shown.items[0];
  assert.deepEqual(Object.keys(row).sort(), ["assignees", "author", "authorType", "base", "closedAt", "createdAt", "draft", "head", "kind", "labels", "mergedAt", "number", "repo", "requested", "requestedTeams", "state", "stateReason", "title", "updatedAt", "url"]);
  assert.deepEqual(row.labels, [{ name: "bug", color: "0e8a16" }]);
  assert.deepEqual(row.requested, ["alice"]);
  await data.flush();
  const stored = Object.entries(host.disk.tree()).find(([path]) => path.includes("/snapshots/repo-o.r."));
  assert.ok(stored, "the repository's file is written");
  const sent = JSON.stringify(pulls).length;
  assert.ok(stored[1].length * 8 < sent, `${stored[1].length} bytes kept for ${sent} bytes sent`);
});

test("nothing read from GitHub is written into the vault: the store lives in this device's files in the plugin folder", async t => {
  const host = await projectHost();
  const { app } = host;
  const writes = recordAdapterWrites(app);
  const { data, engine: { deviceIdOf } } = await setup(t, { host, repos: { "o/r": { pulls: pullsOf(3), comments: { 2000: [] } } } });
  await data.loadList(PULLS);
  await data.loadDetail({ repo: "o/r", number: 2000, kind: "pull" });
  await data.comment({ repo: "o/r", number: 2000, body: "Looks good" });
  await data.fetchCard("https://github.com/o/r/pull/1999");
  await data.reviewRequests({ repos: ["o/r"] });
  await data.flush();
  const device = deviceIdOf(app);
  assert.ok(writes.length > 0);
  for (const write of writes) {
    assert.ok(!write.method.startsWith("vault."), `${write.method} ${write.path}`);
    if (write.method === "mkdir") continue;
    assert.ok(write.path.startsWith(`${PLUGIN_DIR}/snapshots/`) && write.path.endsWith(`.${device}.json`), write.path);
  }
  assert.ok(!host.vault.getFiles().some(file => file.path.startsWith(".obsidian/")), "no store file appears among the notes");
  assert.ok(![...Object.values(host.disk.tree()), ...Object.values(host.dom.localStorage)].some(text => String(text).includes("ghp_token_of_alice")), "the token is in no file and no local storage value");
});

test("after a restart the stored list answers synchronously once its partition is read, and the first revalidation is conditional", async t => {
  const first = await setup(t, { repos: { "o/r": { pulls: pullsOf(140) } } });
  const { fake } = first;
  await first.data.loadList(PULLS);
  await first.data.dispose();
  const second = first.reopen();
  await second.data.preload(["o/r"]);
  const shown = second.data.list(PULLS);
  assert.equal(shown.items.length, 140);
  assert.ok(shown.fetchedAt > 0);
  fake.reset();
  await second.data.loadList(PULLS);
  assert.deepEqual(apiCalls(fake).map(entry => `${entry.page}:${entry.conditional}`), ["1:true", "2:true"]);
});

test("another GitHub account on the same device sees none of the first account's rows or cards", async t => {
  const alice = await setup(t, { repos: { "o/r": { pulls: pullsOf(5) } } });
  const { app, auth, fake } = alice;
  await alice.data.loadList(PULLS);
  await alice.data.fetchCard("https://github.com/o/r/pull/2000");
  assert.equal(alice.data.lookup("https://github.com/o/r/pull/2000")?.title, "Pull 2000");
  alice.connection.resetSession();
  fake.state.viewer = "bob";
  app.secretStorage.setSecret(auth.secretKeyFor("bob"), JSON.stringify({ base: BASE, token: "ghp_token_of_bob" }));
  alice.setSession({ source: "token", apiBase: BASE, actor: "bob", expectedActor: "", requireActor: true });
  assert.equal(alice.data.list(PULLS).items, null);
  assert.equal(alice.data.lookup("https://github.com/o/r/pull/2000"), null);
  await alice.data.preload(["o/r"]);
  assert.equal(alice.data.list(PULLS).items, null, "bob's partition holds nothing of alice's");
  assert.equal(alice.data.lookup("https://github.com/o/r/pull/2000"), null);
  assert.match(alice.data.account(), /^bob@/);
});

test("change events carry a reason and keys, batched per turn; cards hear only of rows that changed", async t => {
  const { data, events, fake, clock } = await setup(t, { repos: { "o/r": { pulls: pullsOf(3) } } });
  await data.loadList(PULLS);
  await clock.advance(0);
  assert.ok(events.some(event => event.reason === "lists" && event.keys.includes("o/r|pulls|open")));
  const cardsEvents = events.filter(event => event.reason === "cards" && event.keys.length);
  assert.deepEqual(cardsEvents.flatMap(event => event.keys).sort(), ["o/r#1998", "o/r#1999", "o/r#2000"]);
  events.length = 0;
  await data.loadList(PULLS);
  await clock.advance(0);
  assert.ok(!events.some(event => event.reason === "cards" && event.keys.length), "an unchanged list says nothing to the cards");
  fake.state.repos.get("o/r").pulls[0].title = "Renamed";
  await data.loadList(PULLS);
  await clock.advance(0);
  assert.deepEqual(events.filter(event => event.reason === "cards").flatMap(event => event.keys), ["o/r#2000"]);
});

function statefulRepo(count = 30) {
  const pulls = pullsOf(count, { requested: ["alice"] });
  const runs = {}, reviews = {};
  pulls.forEach((pull, index) => {
    runs[pull.head.sha] = index === 0
      ? [{ id: 1, name: "build", status: "completed", conclusion: "failure" }, { id: 2, name: "lint", status: "completed", conclusion: "success" }]
      : index === 1 ? [{ id: 3, name: "build", status: "in_progress", conclusion: null }] : [{ id: 4, name: "build", status: "completed", conclusion: "success" }];
  });
  if (pulls[2]) reviews[pulls[2].number] = [{ id: 11, state: "APPROVED", user: { login: "carol" }, submitted_at: "2026-11-20T00:00:00Z", body: "" }];
  return { pulls, runs, reviews };
}

test("the review and check state of a drawn page comes from one GraphQL query instead of two requests per row", async t => {
  const repo = statefulRepo(30);
  const { data, fake } = await setup(t, { repos: { "o/r": repo } });
  const shown = await data.loadList(PULLS);
  fake.reset();
  await data.pullStates({ repo: "o/r", numbers: shown.items.map(item => item.number) });
  assert.deepEqual(fake.log.map(entry => `${entry.method} ${entry.path}`), ["POST /graphql"]);
  const [failed, running, approved] = repo.pulls.slice(0, 3).map(pull => data.item({ repo: "o/r", number: pull.number }));
  assert.equal(failed.checks.state, "failure");
  assert.deepEqual([failed.checks.failed, failed.checks.passed], [1, 1]);
  assert.equal(running.checks.state, "pending");
  assert.equal(approved.review.decision, "approved");
  assert.equal(approved.review.latest.carol, "APPROVED");
  assert.deepEqual(failed.requested, ["alice"]);
  assert.equal(data.status().graphql, "available");
});

test("when GitHub answers 404 for GraphQL, the page state comes from REST once per row and GraphQL is not asked again this session", async t => {
  const repo = statefulRepo(6);
  const { data, fake } = await setup(t, { repos: { "o/r": repo } });
  fake.state.graphql = "404";
  const shown = await data.loadList(PULLS);
  fake.reset();
  await data.pullStates({ repo: "o/r", numbers: shown.items.map(item => item.number) });
  assert.equal(fake.count(entry => entry.path === "/graphql"), 1);
  assert.equal(fake.count(entry => entry.path.endsWith("/reviews")), 6);
  assert.equal(fake.count(entry => entry.path.endsWith("/check-runs")), 6);
  assert.equal(fake.count(entry => entry.path.endsWith("/status")), 6);
  assert.equal(data.item({ repo: "o/r", number: repo.pulls[0].number }).checks.state, "failure");
  assert.equal(data.item({ repo: "o/r", number: repo.pulls[2].number }).review.decision, "approved");
  assert.equal(data.status().graphql, "unavailable");
  fake.reset();
  await data.pullStates({ repo: "o/r", numbers: shown.items.map(item => item.number) });
  assert.equal(fake.count(entry => entry.path === "/graphql"), 0);
  assert.ok(apiCalls(fake).every(entry => entry.conditional && entry.status === 304), "the REST answers revalidate with their ETags");
});

test("a GraphQL schema without the check count fields falls back to the rollup query and keeps it", async t => {
  const repo = statefulRepo(3);
  const { data, fake } = await setup(t, { repos: { "o/r": repo } });
  fake.state.graphql = "no-counts";
  const shown = await data.loadList(PULLS);
  fake.reset();
  await data.pullStates({ repo: "o/r", numbers: shown.items.map(item => item.number) });
  assert.equal(fake.count(entry => entry.path === "/graphql"), 2);
  assert.equal(data.item({ repo: "o/r", number: repo.pulls[0].number }).checks.state, "failure");
  assert.equal(data.status().graphql, "rollup");
  fake.reset();
  await data.pullStates({ repo: "o/r", numbers: [repo.pulls[1].number] });
  assert.equal(fake.count(entry => entry.path === "/graphql"), 1);
});

test("an item paints from its row at once and streams item, comments, reviews and checks in parallel; files load only when asked", async t => {
  const repo = statefulRepo(2);
  const number = repo.pulls[0].number;
  repo.comments = { [number]: [{ id: 1, body: "first", body_html: "<p>first</p>", user: { login: "bob" }, created_at: "2026-11-02T00:00:00Z", updated_at: "2026-11-02T00:00:00Z", html_url: "https://github.com/o/r/pull/1#c1" }] };
  repo.reviews[number] = [{ id: 2, state: "CHANGES_REQUESTED", body: "fix", body_html: "<p>fix</p>", user: { login: "carol" }, submitted_at: "2026-11-03T00:00:00Z" }];
  repo.files = { [number]: [{ filename: "src/a.js", status: "modified", additions: 3, deletions: 1, patch: "@@ -1 +1 @@\n-a\n+b" }] };
  const { data, fake } = await setup(t, { repos: { "o/r": repo } });
  await data.loadList(PULLS);
  const before = data.detail({ repo: "o/r", number });
  assert.equal(before.entity.title, `Pull ${number}`, "the header is known before any item request");
  assert.equal(before.timeline, null);
  fake.reset();
  const sections = [];
  const shown = await data.loadDetail({ repo: "o/r", number, kind: "pull" }, { onSection: name => sections.push(name) });
  assert.deepEqual(sections.sort(), ["checks", "comments", "item", "reviews"]);
  assert.deepEqual(fake.log.map(entry => entry.path).sort(), [`/repos/o/r/commits/${repo.pulls[0].head.sha}/check-runs`, `/repos/o/r/commits/${repo.pulls[0].head.sha}/status`,
    `/repos/o/r/issues/${number}/comments`, `/repos/o/r/pulls/${number}`, `/repos/o/r/pulls/${number}/reviews`]);
  assert.ok(fake.state.maxInFlight >= 4, "the sections are requested together");
  assert.equal(shown.body.html, `<p>Pull ${number}</p>`);
  assert.deepEqual(shown.timeline.map(entry => `${entry.kind}:${entry.author}`), ["comment:bob", "review:carol"]);
  assert.equal(shown.checks.summary.state, "failure");
  assert.equal(shown.files, null);
  assert.deepEqual(shown.sections, { item: "ready", comments: "ready", reviews: "ready", checks: "ready", files: "idle" });
  const files = await data.loadFiles({ repo: "o/r", number });
  assert.deepEqual(files.map(file => file.path), ["src/a.js"]);
  assert.equal(fake.count(entry => entry.path.endsWith("/files")), 1);
});

test("a comment shows at once, is replaced by GitHub's answer, and rolls back with a failed entry when GitHub refuses it", async t => {
  const repo = { issues: [issue("o/r", 7, { comments: 0 })], comments: { 7: [] } };
  const { data, fake } = await setup(t, { repos: { "o/r": repo } });
  await data.loadList({ repo: "o/r", kind: "issues", state: "open" });
  await data.loadDetail({ repo: "o/r", number: 7, kind: "issue" });
  const posting = data.comment({ repo: "o/r", number: 7, body: "On it" });
  const pending = data.detail({ repo: "o/r", number: 7 });
  assert.deepEqual(pending.timeline.map(entry => [entry.body, Boolean(entry.pending)]), [["On it", true]]);
  assert.equal(data.item({ repo: "o/r", number: 7 }).comments, 1);
  const posted = await posting;
  assert.equal(posted.id, "c900");
  const after = data.detail({ repo: "o/r", number: 7 });
  assert.deepEqual(after.timeline.map(entry => [entry.id, Boolean(entry.pending)]), [["c900", false]]);
  assert.equal(data.item({ repo: "o/r", number: 7 }).comments, 1);
  fake.state.failPosts = true;
  const refused = data.comment({ repo: "o/r", number: 7, body: "Second" });
  assert.equal(data.detail({ repo: "o/r", number: 7 }).timeline.length, 2);
  await assert.rejects(refused, error => error.code === "invalid");
  const rolledBack = data.detail({ repo: "o/r", number: 7 });
  assert.deepEqual(rolledBack.timeline.map(entry => entry.id), ["c900"]);
  assert.deepEqual(rolledBack.failed.map(entry => [entry.kind, entry.body, entry.failed]), [["comment", "Second", true]]);
  assert.equal(data.item({ repo: "o/r", number: 7 }).comments, 1);
  data.discardFailed({ repo: "o/r", number: 7, id: rolledBack.failed[0].id });
  assert.deepEqual(data.detail({ repo: "o/r", number: 7 }).failed, []);
});

test("an approval changes the row at once, stays after GitHub accepts it, and is undone when GitHub refuses", async t => {
  const repo = statefulRepo(2);
  const [first, second] = repo.pulls;
  const { data, fake } = await setup(t, { repos: { "o/r": repo } });
  await data.loadList(PULLS);
  const approving = data.review({ repo: "o/r", number: first.number, revision: first, event: "APPROVE" });
  const shown = data.item({ repo: "o/r", number: first.number });
  assert.equal(shown.review.latest.alice, "APPROVED");
  assert.deepEqual(shown.requested, []);
  await approving;
  assert.equal(data.item({ repo: "o/r", number: first.number }).review.latest.alice, "APPROVED");
  assert.equal(data.item({ repo: "o/r", number: first.number }).review.decision, "approved");
  fake.state.failPosts = true;
  await assert.rejects(data.review({ repo: "o/r", number: second.number, revision: second, event: "REQUEST_CHANGES", body: "Please split" }));
  const undone = data.item({ repo: "o/r", number: second.number });
  assert.equal(undone.review, undefined);
  assert.deepEqual(undone.requested, ["alice"]);
  await assert.rejects(data.review({ repo: "o/r", number: second.number, event: "REQUEST_CHANGES", body: "" }), /change/);
});

test("background revalidation stops below the rate-limit reserve, a member's own request goes on until zero, and nothing is sent before the reset", async t => {
  const clock = createClock({ now: "2026-11-22T08:00:00Z" });
  const { data, fake } = await setup(t, { repos: { "o/r": { pulls: pullsOf(3) } }, clock });
  await data.loadList(PULLS);
  fake.state.rate.core.remaining = 40;
  fake.state.rate.core.reset = Math.floor(clock.now() / 1000) + 600;
  await data.loadList(PULLS, { fresh: true });
  fake.reset();
  await assert.rejects(data.loadList(PULLS, { background: true }), error => error.code === "rate");
  assert.equal(apiCalls(fake).length, 0, "the background poll sends nothing below the reserve");
  await data.loadList(PULLS);
  assert.equal(apiCalls(fake).length, 1, "the member's refresh still goes out");
  fake.state.rate.core.remaining = 0;
  await data.loadList(PULLS, { fresh: true });
  fake.reset();
  await assert.rejects(data.loadList(PULLS), error => error.code === "rate" && error.reset >= clock.now());
  assert.equal(apiCalls(fake).length, 0, "at zero nothing is sent until the reset");
  assert.ok(data.status().blockedUntil > clock.now());
  assert.equal(data.status().rate.core.remaining, 0);
  await clock.advance(601_000);
  fake.state.rate.core.remaining = 4999;
  await data.loadList(PULLS);
  assert.equal(apiCalls(fake).length, 1);
});

for (const phase of ["login", "list"]) test("setting the clock back during a failed " + phase + " does not extend the background wait", async t => {
  const clock = createClock();
  const { data, fake } = await setup(t, { repos: { "o/r": { pulls: pullsOf(1) } }, clock });
  if (phase === "list") await data.loadList(PULLS);
  fake.state.offline = true;
  for (let i = 0; i < 2; i++) await assert.rejects(data.loadList(PULLS), { code: "offline" });
  fake.state.offline = false;
  fake.reset();
  const check = () => data.loadList(PULLS, { background: true });
  await assert.rejects(check(), { code: "offline" });
  assert.equal(fake.log.length, 0);
  clock.shiftWallClock(-60 * 60_000);
  await clock.advance(60_000);
  assert.equal((await check()).items.length, 1);
  assert.equal(apiCalls(fake).length, 1);
  assert.equal(data.status().offline, false);
});

test("while GitHub cannot be reached, background revalidation sends nothing at first; the window's online event ends the wait at once", async t => {
  const { data, fake } = await setup(t, { repos: { "o/r": { pulls: pullsOf(3) } } });
  await data.loadList(PULLS);
  fake.state.offline = true;
  await assert.rejects(data.loadList(PULLS), error => error.code === "offline");
  assert.equal(data.status().offline, true);
  fake.reset();
  const failedBefore = data.list(PULLS).error;
  await assert.rejects(data.loadList(PULLS, { background: true }), error => error.code === "offline");
  assert.equal(fake.log.length, 0);
  assert.equal(data.list(PULLS).error, failedBefore, "a skipped background poll leaves the list's state alone");
  assert.equal(data.list(PULLS).items.length, 3, "the stored rows stay");
  fake.state.offline = false;
  data.setOnline(true);
  await data.loadList(PULLS, { background: true });
  assert.equal(apiCalls(fake).length, 1);
  assert.equal(data.status().offline, false);
});

test("cards: lookup never sends a request; fetchCard sends one per address and hour, cools down 404 and 410, and refuses a GitHub Enterprise base", async t => {
  const { app, auth, clock, data, fake, setSession } = await setup(t, { repos: { "o/r": { pulls: pullsOf(2) } } });
  const url = "https://github.com/o/r/pull/2000", gone = "https://github.com/o/r/issues/9";
  fake.reset();
  assert.equal(data.lookup(url), null);
  await clock.advance(0);
  assert.equal(data.lookup(url), null);
  assert.equal(fake.log.length, 0, "a lookup sends nothing");
  const cards = await Promise.all([data.fetchCard(url), data.fetchCard(url)]);
  assert.deepEqual(cards.map(card => card?.title), ["Pull 2000", "Pull 2000"]);
  assert.equal(apiCalls(fake).length, 1);
  assert.equal((await data.fetchCard(url))?.title, "Pull 2000");
  assert.equal(apiCalls(fake).length, 1, "the same address within the hour answers without a request");
  assert.equal(data.lookup(url).title, "Pull 2000");
  assert.equal(await data.fetchCard(gone), null);
  assert.deepEqual(await data.fetchCard(gone, { status: true }), { state: "gone", status: 404 });
  assert.equal(fake.count(entry => entry.path === "/repos/o/r/issues/9"), 1, "a gone address is not asked again within the hour");
  const forced = await data.fetchCard(url, { force: true });
  assert.equal(forced.title, "Pull 2000");
  assert.ok(fake.log.at(-1).conditional, "a forced card revalidates with its ETag");
  setSession(null);
  fake.reset();
  assert.equal(await data.fetchCard(url, { force: true }), null);
  assert.equal(fake.log.length, 0, "no request while not connected");
  setSession({ source: "token", apiBase: "https://ghe.example.com/api/v3", actor: "alice", requireActor: true });
  assert.equal(await data.fetchCard(url, { status: true }), null, "not connected to the Enterprise server yet");
  app.secretStorage.setSecret(auth.secretKeyFor("alice"), JSON.stringify({ base: "https://ghe.example.com/api/v3", token: "ghp_enterprise_token" }));
  assert.deepEqual(await data.fetchCard(url, { status: true }), { state: "mismatch" });
  assert.equal(fake.log.length, 0);
});

test("remoteHead answers Orbit Sync from one conditional request and nothing while not connected or on another server", async t => {
  const { data, fake, setSession } = await setup(t, { repos: { "o/r": {} } });
  fake.state.refs.set("o/r:collab", "a".repeat(40));
  await data.client();
  fake.reset();
  assert.deepEqual(await data.remoteHead({ repo: "o/r", branch: "collab" }), { sha: "a".repeat(40), changed: true, notModified: false });
  assert.deepEqual(await data.remoteHead({ repo: "o/r", branch: "collab" }), { sha: "a".repeat(40), changed: false, notModified: true });
  fake.state.refs.set("o/r:collab", "b".repeat(40));
  assert.deepEqual(await data.remoteHead({ repo: "o/r", branch: "collab" }), { sha: "b".repeat(40), changed: true, notModified: false });
  assert.deepEqual(fake.log.map(entry => `${entry.path}:${entry.conditional}`), ["/repos/o/r/git/ref/heads/collab:false", "/repos/o/r/git/ref/heads/collab:true", "/repos/o/r/git/ref/heads/collab:true"]);
  assert.equal(await data.remoteHead({ repo: "o/r", branch: "../main" }), null);
  assert.equal(await data.remoteHead({ repo: "o/r", branch: "missing" }), null);
  fake.reset();
  setSession(null);
  assert.equal(await data.remoteHead({ repo: "o/r", branch: "collab" }), null);
  setSession({ source: "token", apiBase: "https://ghe.example.com/api/v3", actor: "alice", requireActor: true });
  assert.equal(await data.remoteHead({ repo: "o/r", branch: "collab" }), null);
  assert.equal(fake.log.length, 0);
});

test("remoteHead says changed: false only when GitHub answers 304, so Orbit Sync can tell a server that ignores the conditional request", async t => {
  const clock = createClock();
  const server = createFakeGitHub({ now: clock.now, repos: { "o/r": {} } });
  const withoutValidator = headers => Object.fromEntries(Object.entries(headers || {}).filter(([name]) => name.toLowerCase() !== "if-none-match"));
  const ignoring = { ...server, request: input => server.request({ ...input, headers: withoutValidator(input.headers) }) };
  const { data } = await setup(t, { clock, fake: ignoring });
  server.state.refs.set("o/r:collab", "a".repeat(40));
  await data.client();
  const answers = [];
  for (let index = 0; index < 3; index++) answers.push(await data.remoteHead({ repo: "o/r", branch: "collab" }));
  assert.deepEqual(answers, Array.from({ length: 3 }, () => ({ sha: "a".repeat(40), changed: true, notModified: false })));
});

test("an unavailable GitHub card hides its earlier list row and rechecks without the obsolete ETag after cooldown", async t => {
  const clock = createClock(), pulls = [pullRequest("o/r", 1)];
  const { data, fake, events, engine: { CARD_GONE_MS } } = await setup(t, { clock, repos: { "o/r": { pulls } } });
  const url = "https://github.com/o/r/pull/1";
  await data.loadList(PULLS);
  assert.equal((await data.fetchCard(url)).title, "Pull 1");
  await data.flush();
  clock.advanceSync(2000);
  pulls.pop();
  events.length = 0;
  const gone = { state: "gone", status: 404 };
  assert.deepEqual(await data.fetchCard(url, { status: true, force: true }), gone);
  assert.equal(data.lookup(url), null);
  assert.ok(events.some(e => e.reason === "cards" && e.keys.includes("o/r#1")));
  fake.reset();
  assert.deepEqual(await data.fetchCard(url, { status: true }), gone);
  assert.equal(fake.log.length, 0);
  clock.shiftWallClock(-1000);
  assert.equal(data.lookup(url), null, "a clock correction does not make an older row a new answer");
  clock.shiftWallClock(1000);
  clock.advanceSync(CARD_GONE_MS);
  assert.equal(data.lookup(url), null);
  pulls.push(pullRequest("o/r", 1, { title: "Restored" }));
  assert.equal((await data.fetchCard(url))?.title, "Restored");
  assert.equal(data.lookup(url)?.title, "Restored");
  assert.deepEqual(apiCalls(fake).map(call => call.conditional), [false]);
});

test("reopening Projects cannot restore a deleted card from either snapshot, but a later list can restore it", async t => {
  const clock = createClock(), pulls = [pullRequest("o/r", 1)];
  const first = await setup(t, { clock, repos: { "o/r": { pulls } } });
  const url = "https://github.com/o/r/pull/1";
  await first.data.loadList(PULLS);
  await first.data.fetchCard(url);
  await first.data.flush();
  pulls.pop();
  assert.equal((await first.data.fetchCard(url, { status: true, force: true })).state, "gone");
  await first.data.dispose();
  const { data } = first.reopen();
  await data.preload(["o/r"]);
  assert.equal(data.lookup(url), null);
  clock.advanceSync(first.engine.CARD_GONE_MS);
  pulls.push(pullRequest("o/r", 1, { title: "Available again" }));
  await data.loadList(PULLS);
  assert.equal(data.lookup(url)?.title, "Available again");
});

test("a start with stored cards sends no card request: fetchCard answers from this device's card while it is younger than an hour, then revalidates it", async t => {
  const clock = createClock({ now: "2026-11-22T08:00:00Z" });
  const fake = createFakeGitHub({ now: clock.now, repos: { "o/r": { pulls: pullsOf(2) } } });
  const url = "https://github.com/o/r/pull/2000";
  const first = await setup(t, { fake, clock });
  assert.equal((await first.data.fetchCard(url))?.title, "Pull 2000");
  await first.data.dispose();
  await clock.advance(10 * 60 * 1000);
  const second = first.reopen();
  fake.reset();
  assert.equal((await second.data.fetchCard(url))?.title, "Pull 2000");
  assert.equal(fake.log.length, 0, "a card stored ten minutes ago answers without any request, not even the account check");
  await clock.advance(first.engine.CARD_REUSE_MS);
  assert.equal((await second.data.fetchCard(url))?.title, "Pull 2000");
  assert.deepEqual(apiCalls(fake).map(entry => `${entry.path}:${entry.conditional}`), ["/repos/o/r/issues/2000:true"], "an older card revalidates with its ETag");
});

test("pull requests that ask the member for a review come from one search per group of repositories and stay on the device", async t => {
  const { data, events, clock, host, fake } = await setup(t, { repos: { "o/r": { pulls: [pullRequest("o/r", 5, { requested: ["alice"] }), pullRequest("o/r", 6)] }, "o/docs": { pulls: [pullRequest("o/docs", 8, { requested: ["alice"], updated: "2026-11-21T00:00:00Z" })] } } });
  assert.equal(data.inbox(), null);
  const rows = await data.reviewRequests({ repos: ["o/r", "o/docs"] });
  assert.deepEqual(rows.map(row => row.id), ["o/docs#8", "o/r#5"]);
  assert.equal(fake.count(entry => entry.path === "/search/issues"), 1);
  assert.match(fake.log.find(entry => entry.path === "/search/issues").query, /review-requested:@me/);
  assert.deepEqual(data.inbox().rows.map(row => row.number), [8, 5]);
  await clock.advance(0);
  events.length = 0;
  fake.reset();
  await data.reviewRequests({ repos: ["o/r", "o/docs"] });
  await clock.advance(0);
  assert.ok(fake.log.every(entry => entry.conditional), "the next query revalidates with its ETag");
  assert.ok(!events.some(event => event.reason === "inbox"), "no change, no event");
  await data.flush();
  assert.ok(Object.keys(host.disk.tree()).some(path => /\/snapshots\/inbox\.[^/]+\.json$/.test(path)));
});

test("the session's card marks are bounded; past the limit the oldest is forgotten", async t => {
  const { data, fake, engine: { MAX_SESSION_CARDS } } = await setup(t, { repos: { "o/r": {} } });
  for (let number = 1; number <= MAX_SESSION_CARDS + 1; number++) await data.fetchCard(`https://github.com/o/r/issues/${number}`);
  fake.reset();
  await data.fetchCard(`https://github.com/o/r/issues/${MAX_SESSION_CARDS + 1}`);
  assert.equal(fake.log.length, 0, "a recent gone mark is kept");
  await data.fetchCard("https://github.com/o/r/issues/1");
  assert.equal(fake.log.length, 1, "the oldest gone mark was dropped");
});

test("creating the data layer reads no file, sends no request and starts no timer; the first list call only queues its partition read", async t => {
  const timers = [], clock = createClock();
  const host = await projectHost({ clock, globals: { setTimeout(fn, ms, ...rest) { timers.push(ms); return clock.setTimeout(fn, ms, ...rest); } } });
  const { app } = host;
  const reads = [];
  for (const name of ["read", "exists"]) {
    const original = app.vault.adapter[name].bind(app.vault.adapter);
    t.mock.method(app.vault.adapter, name, path => { reads.push(path); return original(path); });
  }
  const { data, fake } = await setup(t, { host, repos: { "o/r": { pulls: pullsOf(2) } } });
  assert.deepEqual(reads, []);
  assert.deepEqual(timers, []);
  assert.equal(fake.log.length, 0);
  assert.equal(data.list(PULLS).items, null);
  assert.equal(fake.log.length, 0, "a snapshot never sends a request");
  await clock.advance(0);
  assert.ok(reads.every(path => path.startsWith(`${PLUGIN_DIR}/snapshots/`)), reads.join(", "));
});

test("a clock correction invalidates both saved and missing cards and prefers a current answer over a future row", async t => {
  const clock = createClock(), pulls = [pullRequest("o/r", 1)];
  const { data, fake } = await setup(t, { clock, repos: { "o/r": { pulls } } });
  const url = "https://github.com/o/r/pull/1", missing = "https://github.com/o/r/pull/2";
  await data.loadList(PULLS);
  assert.equal((await data.fetchCard(url)).title, "Pull 1");
  assert.equal((await data.fetchCard(missing, { status: true })).state, "gone");
  pulls[0].title = "New title";
  pulls.push(pullRequest("o/r", 2));
  fake.reset();
  clock.shiftWallClock(-3600_000);
  assert.equal(data.lookup(url).stale, true);
  assert.equal((await data.fetchCard(url)).title, "New title");
  assert.equal(data.lookup(url).stale, false);
  assert.equal((await data.fetchCard(missing))?.title, "Pull 2");
  await data.fetchCard(url);
  assert.equal(apiCalls(fake).length, 2);
});

test("GitHub cards expose the age of rows and refresh after an hour even when GitHub keeps the edit timestamp", async t => {
  const clock = createClock();
  const pull = pullRequest("o/r", 1);
  const { data, fake, engine: { CARD_REUSE_MS } } = await setup(t, { clock, repos: { "o/r": { pulls: [pull] } } });
  const url = "https://github.com/o/r/pull/1";
  await data.preload(["o/r"]);
  await data.loadList(PULLS);
  const first = data.lookup(url);
  assert.equal(first.fetchedAt, clock.now());
  assert.equal(first.stale, false);
  await clock.advance(CARD_REUSE_MS);
  assert.equal(data.lookup(url).stale, true);
  pull.title = "Renamed";
  const refreshed = await data.fetchCard(url);
  assert.equal(refreshed.title, "Renamed");
  assert.equal(refreshed.fetchedAt, clock.now());
  assert.equal(data.lookup(url).title, "Renamed");
  assert.equal(data.lookup(url).stale, false);
  fake.reset();
  await clock.advance(CARD_REUSE_MS);
  assert.equal(data.lookup(url).stale, true);
  await data.fetchCard(url);
  assert.equal(fake.log[0].status, 304);
  assert.equal(data.lookup(url).fetchedAt, clock.now());
  assert.equal(data.lookup(url).stale, false);
});

test("Notify can reread an empty inbox without a refresh loop and sees a saved inbox load once", async t => {
  const first = await setup(t, { repos: { "o/r": { pulls: [pullRequest("o/r", 5, { requested: ["alice"] })] } } });
  const { clock } = first;
  for (let i = 0; i < 4; i++) {
    assert.equal(first.data.inbox(), null);
    await clock.advance(0);
  }
  assert.equal(first.events.filter(e => e.reason === "inbox").length, 0);
  await first.data.reviewRequests({ repos: ["o/r"] });
  await first.data.flush();
  const second = first.reopen();
  for (let i = 0; i < 4; i++) second.data.inbox();
  await clock.advance(0);
  assert.equal(second.data.inbox().rows[0].number, 5);
  assert.equal(second.events.filter(e => e.reason === "inbox").length, 1);
});

test("GraphQL exhaustion, including partial answers, waits for its own reset without blocking REST", async t => {
  for (const partial of [false, true]) {
    const clock = createClock();
    const reset = clock.now() + 90_000;
    let queries = 0;
    const fake = { request: async ({ url }) => {
      if (url.endsWith("/user")) return { status: 200, text: JSON.stringify({ login: "alice" }) };
      if (!url.endsWith("/graphql")) return { status: 200, text: "[]" };
      queries++;
      const data = partial ? { repository: {}, rateLimit: { remaining: 0, resetAt: new Date(reset).toISOString() } } : null;
      const headers = partial ? {} : { "x-ratelimit-reset": String(reset / 1000), "x-ratelimit-remaining": "0" };
      return { status: 200, text: JSON.stringify({ data, errors: [{ type: "RATE_LIMITED" }] }), headers };
    } };
    const { data } = await setup(t, { fake, clock });
    const ask = () => data.pullStates({ repo: "o/r", numbers: [1] });
    await assert.rejects(ask(), e => e.code === "rate" && e.status === 429 && e.resource === "graphql");
    assert.equal(data.status().rate.graphql.remaining, 0);
    assert.equal(data.status().rate.graphql.resetAt, reset);
    assert.equal(data.status().rate.core.remaining, 5000);
    await data.loadList(PULLS);
    await clock.advance(89_000);
    await assert.rejects(ask(), { code: "rate" });
    assert.equal(queries, 1);
    await clock.advance(1000);
    await assert.rejects(ask(), { code: "rate" });
    assert.equal(queries, 2);
  }
});

test("background cards, item sections and extra queries wait offline and at the REST reserve, even before login", async t => {
  const clock = createClock();
  const { data, fake } = await setup(t, { repos: { "o/r": { pulls: pullsOf(1) } }, clock });
  const item = { repo: "o/r", number: 2000, kind: "pull" };
  const url = "https://github.com/o/r/pull/2000";
  data.setOnline(false);
  await data.fetchCard(url);
  await data.loadExtras(item, { background: true });
  await data.loadDetail(item, { background: true }).catch(() => null);
  assert.equal(fake.log.length, 0);
  data.setOnline(true);
  fake.state.rate.core.remaining = 40;
  fake.state.rate.core.reset = clock.now() / 1000 + 90;
  await data.loadList(PULLS);
  fake.reset();
  await data.fetchCard(url);
  await assert.rejects(data.loadDetail(item, { background: true }), { code: "rate" });
  assert.equal(fake.log.length, 0);
  assert.equal(data.status().rate.core.remaining, 40);
  fake.state.rate.core.remaining = 0;
  assert.ok(await data.fetchCard(url, { force: true }));
  fake.reset();
  await assert.rejects(data.loadDetail(item), { code: "rate" });
  assert.equal(fake.log.length, 0);
  await clock.advance(90_000);
  fake.state.rate.core.remaining = 4900;
  await data.loadDetail(item, { background: true });
  assert.ok(fake.log.some(call => call.path.endsWith("/check-runs")));
});

test("aborting a GitHub request does not put other readers offline", async t => {
  const fake = { request: async ({ url }) => {
    if (url.endsWith("/user")) return { status: 200, text: JSON.stringify({ login: "alice" }) };
    throw Object.assign(new Error("Stopped"), { name: "AbortError" });
  } };
  const { data } = await setup(t, { fake });
  await assert.rejects(data.loadList(PULLS), { name: "AbortError" });
  assert.equal(data.status().offline, false);
});

test("evicting an item removes the validators for its body and conversation", async t => {
  const clock = createClock();
  const issues = Array.from({ length: 21 }, (_, i) => issue("o/r", i + 1));
  const comments = { 1: [{ id: 1, body_html: "First comment" }] };
  const { data, fake } = await setup(t, { clock, repos: { "o/r": { issues, comments } } });
  for (const { number } of issues) {
    clock.advanceSync(1);
    await data.loadDetail({ repo: "o/r", number });
  }
  await data.flush();
  const item = { repo: "o/r", number: 1 };
  assert.equal(data.detail(item).body, null);
  fake.reset();
  const reopened = await data.loadDetail(item);
  assert.equal(reopened.body?.html, "<p>Issue 1</p>");
  assert.equal(reopened.timeline?.[0].bodyHtml, "First comment");
  assert.ok(fake.log.every(entry => !entry.conditional));
});

test("a malformed last page number cannot complete a GitHub list or leave pagination without a next step", async t => {
  const fake = { request: async ({ url }) => {
    if (url.endsWith("/user")) return { status: 200, text: JSON.stringify({ login: "alice" }) };
    const last = new URL(url);
    last.searchParams.set("page", "bad");
    return { status: 200, headers: { link: `<${last}>; rel="last"` }, text: "[]" };
  } };
  const { data } = await setup(t, { fake });
  await assert.rejects(data.loadList(PULLS), { code: "incomplete" });
  assert.equal(data.list(PULLS).items, null);
});

test("reactions use the node ID for GraphQL and the REST token without a node ID", async t => {
  const host = await projectHost();
  t.after(() => host.dispose());
  const { source } = host.sandbox();
  const actions = source("orbit-projects/src/actions.js");
  const calls = [];
  const gh = {
    async graphql(query, variables) {
      calls.push({ kind: "gql", query, variables });
      return { data: { addReaction: { reaction: { content: variables.c } }, removeReaction: { reaction: { content: variables.c } } } };
    },
    async addReaction(repo, number, rest) {
      calls.push({ kind: "rest", repo, number, rest });
      return { id: 1 };
    },
  };
  const plugin = {
    data: { client: async () => gh, loadExtras: async () => null },
  };
  const project = { id: "p1", repo: "o/r" };
  await actions.toggleReaction(plugin, { project, number: 5, content: "THUMBS_UP", rest: "+1", reacted: false, nodeId: "PR_node_1" });
  assert.equal(calls[0].kind, "gql");
  assert.match(calls[0].query, /addReaction/);
  assert.deepEqual(calls[0].variables, { id: "PR_node_1", c: "THUMBS_UP" });

  await actions.toggleReaction(plugin, { project, number: 5, content: "THUMBS_UP", rest: "+1", reacted: true, nodeId: "PR_node_1" });
  assert.equal(calls[1].kind, "gql");
  assert.match(calls[1].query, /removeReaction/);

  await actions.toggleReaction(plugin, { project, number: 5, content: "THUMBS_UP", rest: "+1", reacted: false, nodeId: "" });
  assert.equal(calls[2].kind, "rest");
  assert.equal(calls[2].rest, "+1");
});

test("a changed first page with the same IDs keeps later pages and updates both validators", async t => {
  let rev = 1;
  const pulls = Array.from({ length: 140 }, (_, i) => pullRequest("o/r", 300 - i));
  const condHits = [];
  const { data } = await setup(t, {
    repos: { "o/r": { pulls } },
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      const pg = Number(u.searchParams.get("page") || "1");
      const etag = `W/"p${pg}-v${rev}"`;
      if (req.headers?.["If-None-Match"] === etag) {
        condHits.push(`${pg}:304`);
        return jsonRes(304, null, { etag });
      }
      const slice = pg === 1 ? pulls.slice(0, 100) : pulls.slice(100);
      const link = pg === 1
        ? `<${BASE}/repos/o/r/pulls?state=open&per_page=100&page=2>; rel="next", <${BASE}/repos/o/r/pulls?state=open&per_page=100&page=2>; rel="last"`
        : "";
      return jsonRes(200, slice, { etag, ...(link ? { link } : {}) });
    },
  });
  const first = await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  assert.equal(first.items.length, 140);

  rev = 2;
  const second = await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  assert.equal(second.items.length, 140);
  assert.equal(second.complete, true);

  const third = await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  assert.equal(third.items.length, 140);
  assert.deepEqual(condHits, ["1:304", "1:304", "1:304", "2:304"], "each changed result verifies page one; an unchanged result reuses both pages");
});

test("a failed later page marks the section as failed without saving the first page’s ETag", async t => {
  let page2Fails = true;
  const seenPage1IfNoneMatch = [];
  const { data } = await setup(t, {
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      if (u.pathname === "/repos/o/r/issues/7") return jsonRes(200, issue("o/r", 7), { etag: 'W/"i7"' });
      if (u.pathname === "/repos/o/r/issues/7/comments") {
        const pg = Number(u.searchParams.get("page") || "1");
        if (pg === 1) {
          seenPage1IfNoneMatch.push(req.headers?.["If-None-Match"] || "");
          return jsonRes(
            200,
            [{ id: 1, body: "c1", user: { login: "alice" }, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z" }],
            { etag: 'W/"c1-v2"', link: `<${BASE}/repos/o/r/issues/7/comments?per_page=100&page=2>; rel="next"` }
          );
        }
        if (page2Fails) return jsonRes(500, { message: "boom" });
        return jsonRes(
          200,
          [{ id: 2, body: "c2", user: { login: "bob" }, created_at: "2026-11-01T01:00:00Z", updated_at: "2026-11-01T01:00:00Z" }],
          { etag: 'W/"c2-v2"' }
        );
      }
      return jsonRes(404, {});
    },
  });
  await data.loadDetail({ repo: "o/r", number: 7, kind: "issue" });
  assert.equal(data.detail({ repo: "o/r", number: 7 }).sections.comments, "error");
  page2Fails = false;
  await data.loadDetail({ repo: "o/r", number: 7, kind: "issue" });
  assert.deepEqual(seenPage1IfNoneMatch, ["", "", 'W/"c1-v2"'], "only the completed run can recheck page one with its validator");
  assert.equal(data.detail({ repo: "o/r", number: 7 }).sections.comments, "ready");
  assert.equal(data.detail({ repo: "o/r", number: 7 }).timeline.length, 2);
});

test("a pull discovered through an issue loads reviews and checks, keeping unchanged statuses when runs change", async t => {
  let checkRunRev = 1;
  const sha = "a".repeat(40);
  const pr = pullRequest("o/r", 12);
  pr.head.sha = sha;
  const { data } = await setup(t, {
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      if (u.pathname === "/repos/o/r/issues/12") return jsonRes(200, { ...issue("o/r", 12), pull_request: { url: `${BASE}/repos/o/r/pulls/12` } });
      if (u.pathname === "/repos/o/r/pulls/12") return jsonRes(200, pr);
      if (u.pathname === "/repos/o/r/issues/12/comments") return jsonRes(200, []);
      if (u.pathname === "/repos/o/r/pulls/12/reviews") {
        return jsonRes(200, [{ id: 10, state: "APPROVED", body: "LGTM", user: { login: "bob" }, submitted_at: "2026-11-02T00:00:00Z" }]);
      }
      if (u.pathname === `/repos/o/r/commits/${sha}/check-runs`) {
        const etag = `W/"cr-${checkRunRev}"`;
        if (req.headers?.["If-None-Match"] === etag) return jsonRes(304, null, { etag });
        return jsonRes(200, { check_runs: [{ id: 99, name: "ci", status: "completed", conclusion: "success" }] }, { etag });
      }
      if (u.pathname === `/repos/o/r/commits/${sha}/status`) {
        const etag = 'W/"st-1"';
        if (req.headers?.["If-None-Match"] === etag) return jsonRes(304, null, { etag });
        return jsonRes(200, { statuses: [{ id: 1, context: "deploy", state: "success" }] }, { etag });
      }
      return jsonRes(404, {});
    },
  });
  const d1 = await data.loadDetail({ repo: "o/r", number: 12 });
  assert.equal(d1.entity.kind, "pull");
  assert.equal(d1.sections.reviews, "ready");
  assert.equal(d1.sections.checks, "ready");
  assert.equal(d1.checks.runs.length, 2);

  checkRunRev = 2;
  const d2 = await data.loadDetail({ repo: "o/r", number: 12 });
  assert.equal(d2.checks.runs.length, 2);
  assert.ok(d2.checks.runs.some(r => String(r.id).startsWith("status:")));
});

test("binding suggestions skip forbidden folders, accept Windows paths and reuse indexed links until a subtree changes", async t => {
  const host = await projectHost({
    files: {
      "Archive/orbit/note.md": "https://github.com/o/orbit/issues/1",
      "私有/orbit/note.md": "https://github.com/o/orbit/issues/1",
      "Tools/orbit/note.md": "https://github.com/o/orbit/issues/1",
      "Products/Orbit-Alias/spec.md": "See https://github.com/o/orbit/pull/42",
      "Products/Orbit-Alias/sub/deep.md": "Also https://github.com/o/orbit/pull/42",
      "Products/---/empty.md": "x",
      "Products/OldRepo/a.md": "x",
      "Tools/workspace.json": JSON.stringify({
        organization: "o",
        default_repositories: ["orbit", "OldRepo"],
        excluded_repositories: "not-an-array",
        inactive_repositories: ["OldRepo"],
        local_directory_aliases: { orbit: ["Orbit-Alias"] },
      }),
    },
  });
  t.after(() => host.dispose());
  const { app, clock } = host;
  const { source } = host.sandbox();
  const { createLinkIndex, suggestBindings } = source("orbit-core/projects/smart-bind.js");
  const bindings = source("orbit-projects/src/bindings.js");
  const suggestions = await suggestBindings({
    app,
    workspaceFile: "Tools/workspace.json",
    remoteRepos: ["o/---"],
    forbidden: ["Archive", "Collaboration", "Tools", "私有"],
  });
  assert.deepEqual(suggestions.map(s => [s.folder, s.repo]), [["Products/Orbit-Alias", "o/orbit"]]);

  const map = { p1: { id: "p1", name: "Orbit", folder: "Products/Orbit-Alias", repo: "o/orbit" } };
  assert.equal(bindings.projectOf(map, "Products\\Orbit-Alias\\spec.md")?.id, "p1");
  assert.equal(bindings.projectOf(map, "/Products/Orbit-Alias/spec.md")?.id, "p1");
  const renamed = bindings.renameFolder(map, "products\\orbit-alias", "Products/OrbitNew");
  assert.equal(renamed?.p1?.folder, "Products/OrbitNew");

  let walkCount = 0;
  const origGetFile = app.vault.getAbstractFileByPath.bind(app.vault);
  app.vault.getAbstractFileByPath = p => {
    walkCount++;
    return origGetFile(p);
  };
  const idx = createLinkIndex({ app, now: clock.now, scanTtlMs: 5000 });
  const r1 = await idx.notesFor("Products/Orbit-Alias", "o/orbit", 42);
  assert.equal(r1.length, 2);
  assert.equal(walkCount, 1);

  await clock.advance(500);
  const r2 = await idx.notesFor("Products/Orbit-Alias", "o/orbit", 42);
  assert.equal(r2.length, 2);
  assert.equal(walkCount, 1);

  idx.forget("Products/Orbit-Alias/sub");
  const r3 = await idx.notesFor("Products/Orbit-Alias", "o/orbit", 42);
  assert.equal(r3.length, 2);
  assert.equal(walkCount, 2);
});

test("actions strip @ in request-review, distinguish missing label vs user, validate GraphQL resolveThread, and a merge conflict explains the changed head locally", async t => {
  const host = await projectHost();
  t.after(() => host.dispose());
  const { source } = host.sandbox();
  const actions = source("orbit-projects/src/actions.js");
  const github = source("orbit-projects/src/github.js");
  const err409 = github.createClient({
    apiBase: BASE,
    token: "ghp_1234567890",
    request: async () => jsonRes(409, { message: "Head branch was modified. Review and try the merge again." }),
  });
  await assert.rejects(() => err409.mergePull("o/r", 1, { method: "squash", sha: "a".repeat(40) }), e => {
    assert.equal(e.status, 409);
    assert.equal(e.message, source("orbit-core/runtime/i18n.js").t("Head branch was modified. Review and try the merge again."));
    return true;
  });

  const gqlCalls = [];
  const makePlugin = gh => ({
    githubLogin: () => "alice",
    sessionKey: () => "session",
    confirmGitHub: async () => true,
    afterOwnAction: () => {},
    data: {
      item: () => ({ kind: "pull" }),
      client: async () => gh,
      invalidateItem: () => {},
      loadDetail: async () => null,
      loadExtras: async () => null,
    },
  });

  const ghOk = {
    async graphql(query, variables) {
      gqlCalls.push({ query, variables });
      if (query.includes("issueOrPullRequest")) {
        return {
          data: {
            viewer: { id: "U_alice", login: "Alice" },
            u0: variables.u0 === "bob" ? { id: "U_bob" } : null,
            u1: variables.u1 === "carol" ? { id: "U_carol" } : null,
            repository: {
              issueOrPullRequest: { __typename: "PullRequest", id: "PR_9", isDraft: false },
              label: null,
            },
          },
        };
      }
      if (query.includes("requestReviews")) return { data: { requestReviews: { clientMutationId: "1" } } };
      return { data: { resolveReviewThread: null }, errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] };
    },
  };
  await actions.runAction(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, action: "request-review", logins: ["@bob", "carol"], confirmed: true });
  assert.equal(gqlCalls[0].variables.u0, "bob");
  assert.equal(gqlCalls[0].variables.u1, "carol");

  await assert.rejects(
    () => actions.runAction(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, action: "request-review", logins: ["@ghost"], confirmed: true }),
    /GitHub user not found|未找到该 GitHub 用户/
  );
  await assert.rejects(
    () => actions.runAction(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, action: "add-label", label: "missing", confirmed: true }),
    /Label not found|未找到该标签/
  );
  await assert.rejects(
    () => actions.resolveThread(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, threadId: "PRRT_1", resolved: false }),
    e => e.code === "rate" && e.status === 429
  );
});

test("issueOrPullRequest extras, >50 pullStates chunking, reopen clears closedAt, GraphQL RATE_LIMITED, and stale commit validator GC", async t => {
  const host = await projectHost();
  const { source } = host.sandbox();
  const entities = source("orbit-core/projects/entities.js");
  const { createRepoStates } = source("orbit-core/projects/engine.js");
  const q = entities.pullThreadsQuery("o/r", 5);
  assert.match(q.query, /issueOrPullRequest/);
  const parsed = entities.parsePullExtras({
    repository: {
      issueOrPullRequest: {
        id: "I_5",
        reactionGroups: [{ content: "THUMBS_UP", viewerHasReacted: true, reactors: { totalCount: 3 } }],
      },
    },
  });
  assert.equal(parsed.nodeId, "I_5");
  assert.equal(parsed.reactions[0].count, 3);

  const pulls = Array.from({ length: 65 }, (_, i) => pullRequest("o/r", i + 1));
  let gqlBatches = 0;
  let rateFail = false;
  const { data } = await setup(t, {
    host,
    repos: { "o/r": { pulls } },
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      if (u.pathname === "/repos/o/r/pulls") return jsonRes(200, pulls);
      if (u.pathname === "/graphql") {
        gqlBatches++;
        if (rateFail) return jsonRes(200, { data: { repository: null }, errors: [{ type: "RATE_LIMITED", message: "slow down" }] });
        const body = JSON.parse(req.body);
        const repoObj = {};
        for (const m of body.query.matchAll(/p(\d+):\s*pullRequest\(number:\s*(\d+)\)/g)) {
          repoObj[`p${m[1]}`] = {
            number: Number(m[2]),
            state: "OPEN",
            isDraft: false,
            updatedAt: "2026-11-05T00:00:00Z",
            mergedAt: null,
            closedAt: null,
            mergeable: "MERGEABLE",
            additions: 5,
            deletions: 1,
            changedFiles: 1,
            comments: { totalCount: 0 },
            reviewRequests: { nodes: [] },
            latestOpinionatedReviews: { nodes: [] },
            commits: { nodes: [] },
          };
        }
        return jsonRes(200, { data: { repository: repoObj } });
      }
      return jsonRes(404, {});
    },
  });
  await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  const res = await data.pullStates({ repo: "o/r", numbers: pulls.map(p => p.number) });
  assert.equal(gqlBatches, 2);
  assert.equal(res.size, 65);
  assert.equal(data.item({ repo: "o/r", number: 1 }).closedAt, null);

  rateFail = true;
  await assert.rejects(() => data.pullStates({ repo: "o/r", numbers: [1] }), e => e.code === "rate" && e.status === 429);
  await data.dispose();

  const sha1 = "1".repeat(40);
  const sha2 = "2".repeat(40);
  let curSha = sha1;
  const saved = [];
  const ghRepo = {
    repoPath: r => `/repos/${r}`,
    url: (p, qs) => `${BASE}${p}${qs ? `?${new URLSearchParams(qs)}` : ""}`,
    async conditional(u) {
      if (u.endsWith("/repos/o/r")) return { status: 200, etag: 'W/"repo"', body: { default_branch: "main", private: true, pushed_at: "2026-11-01T00:00:00Z" } };
      if (u.includes("/branches/main")) return { status: 200, etag: `W/"br-${curSha}"`, body: { commit: { sha: curSha, commit: { committer: { date: "2026-11-01T00:00:00Z" } } } } };
      if (u.includes("/check-runs")) return { status: 200, etag: `W/"cr-${curSha}"`, body: { check_runs: [] } };
      return { status: 200, etag: `W/"st-${curSha}"`, body: { statuses: [] } };
    },
  };
  const appRepo = host.app;
  appRepo.saveLocalStorage = (k, v) => { saved.push([k, v]); };
  const store = createRepoStates({
    plugin: {
      app: appRepo,
      data: { account: () => "alice@api.github.com", status: () => ({ offline: false, rate: { core: { remaining: 5000 } } }), client: async () => ghRepo },
      changed: () => {},
    },
  });
  await store.load("o/r");
  curSha = sha2;
  await store.load("o/r");
  store.dispose();
  const rawSaved = saved.at(-1)[1];
  const last = (typeof rawSaved === "string" ? JSON.parse(rawSaved) : rawSaved).model.validators;
  assert.ok(!Object.keys(last).some(k => k.includes(sha1)));
  assert.ok(Object.keys(last).some(k => k.includes(sha2)));
});
