import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMockApp, installObsidianMock, recordAdapterWrites } from "./helpers/mock-env.mjs";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const auth = require("../src/auth.js");
const github = require("../src/github.js");
const { createProjectsData, deviceIdOf, CARD_REUSE_MS, CARD_GONE_MS, MAX_LIST_ITEMS, MAX_SESSION_CARDS, PAGE_CONCURRENCY } = require("../../orbit-core/projects/engine.js");

const BASE = "https://api.github.com";
const PLUGIN_DIR = ".obsidian/plugins/orbit-projects";
const PULLS = { repo: "o/r", kind: "pulls", state: "open" };
const turn = () => new Promise(resolve => setImmediate(resolve));

function setup({ repos = {}, viewer = "alice", app = createMockApp(), now = undefined, fake = null } = {}) {
  const server = fake || createFakeGitHub({ viewer, repos });
  app.secretStorage.setSecret(auth.secretKeyFor(viewer), JSON.stringify({ base: BASE, token: `ghp_token_of_${viewer}` }));
  const connection = auth.createConnection(app, { http: server.request, ...(now ? { now } : {}) });
  let current = { source: "token", apiBase: BASE, actor: viewer, expectedActor: "", requireActor: true };
  const data = createProjectsData({ app, connection, session: () => current, http: server.request, pluginDir: PLUGIN_DIR, githubHelpers: github, ...(now ? { now } : {}) });
  const events = [];
  data.subscribe(event => events.push(event));
  return { app, fake: server, connection, data, events, setSession: next => { current = next; } };
}

const pullsOf = (count, options = {}) => Array.from({ length: count }, (_, index) => pullRequest("o/r", 2000 - index, options));
const apiCalls = fake => fake.log.filter(entry => entry.path !== "/user");

test("a list arrives page by page as chunks and every later revalidation is conditional on each page's ETag", async () => {
  const { data, fake } = setup({ repos: { "o/r": { pulls: pullsOf(140) } } });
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
  assert.equal(data.list(PULLS).items, again.items, "an unchanged revalidation keeps the same row array");
  await data.dispose();
});

test("further pages load in parallel waves of three after the first, and a list stops at 500 rows", async () => {
  const { data, fake } = setup({ repos: { "o/r": { pulls: pullsOf(620) } } });
  const order = [];
  const shown = await data.loadList(PULLS, { onChunk: (items, progress) => order.push(progress.page) });
  assert.equal(shown.items.length, MAX_LIST_ITEMS);
  assert.equal(shown.complete, false);
  assert.deepEqual(order, [1, 2, 3, 4, 5]);
  assert.deepEqual(apiCalls(fake).map(entry => entry.page), [1, 2, 3, 4, 5, 1, 2, 3, 4]);
  assert.ok(apiCalls(fake).slice(5).every(entry => entry.conditional && entry.status === 304));
  assert.equal(fake.state.maxInFlight, PAGE_CONCURRENCY);
  await data.dispose();
});

test("loads of one list that overlap share one run", async () => {
  const { data, fake } = setup({ repos: { "o/r": { pulls: pullsOf(140) } } });
  const results = await Promise.all([data.loadList(PULLS), data.loadList(PULLS), data.loadList(PULLS)]);
  assert.deepEqual(results.map(result => result.items.length), [140, 140, 140]);
  assert.deepEqual(apiCalls(fake).map(entry => [entry.page, entry.conditional]), [[1, false], [2, false], [1, true]]);
  assert.equal(fake.count(entry => entry.path === "/user"), 1);
  await data.dispose();
});

test("issue lists skip pull requests across pages and keep only issues", async () => {
  const issues = Array.from({ length: 30 }, (_, index) => issue("o/r", 100 + index));
  const { data } = setup({ repos: { "o/r": { pulls: pullsOf(150), issues } } });
  const shown = await data.loadList({ repo: "o/r", kind: "issues", state: "open" });
  assert.equal(shown.items.length, 30);
  assert.ok(shown.items.every(item => item.kind === "issue"));
  assert.equal(shown.items[0].comments, 2);
  await data.dispose();
});

test("rows are slim: the device keeps the fields rows, cards and the index read, far less than GitHub sends", async () => {
  const pulls = pullsOf(140, { requested: ["alice"], labels: ["bug"] });
  const { app, data } = setup({ repos: { "o/r": { pulls } } });
  const shown = await data.loadList(PULLS);
  const row = shown.items[0];
  assert.deepEqual(Object.keys(row).sort(), ["assignees", "author", "authorType", "base", "closedAt", "createdAt", "draft", "head", "kind", "labels", "mergedAt", "number", "repo", "requested", "requestedTeams", "state", "stateReason", "title", "updatedAt", "url"]);
  assert.deepEqual(row.labels, [{ name: "bug", color: "0e8a16" }]);
  assert.deepEqual(row.requested, ["alice"]);
  await data.flush();
  const stored = [...app._configFiles].find(([path]) => path.includes("/snapshots/repo-o.r."));
  assert.ok(stored, "the repository's file is written");
  const sent = JSON.stringify(pulls).length;
  assert.ok(stored[1].length * 8 < sent, `${stored[1].length} bytes kept for ${sent} bytes sent`);
  await data.dispose();
});

test("nothing read from GitHub is written into the vault: the store lives in this device's files in the plugin folder", async () => {
  const app = createMockApp();
  const writes = recordAdapterWrites(app);
  const { data } = setup({ app, repos: { "o/r": { pulls: pullsOf(3), comments: { 2000: [] } } } });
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
  assert.ok(![...app._files.keys()].some(path => path.startsWith(".obsidian/")), "no store file appears among the notes");
  assert.ok(![...app._configFiles.values(), ...app._localStorage.values(), ...app._files.values()].some(text => String(text).includes("ghp_token_of_alice")), "the token is in no file and no local storage value");
  await data.dispose();
});

test("after a restart the stored list answers synchronously once its partition is read, and the first revalidation is conditional", async () => {
  const app = createMockApp();
  const fake = createFakeGitHub({ viewer: "alice", repos: { "o/r": { pulls: pullsOf(140) } } });
  const first = setup({ app, fake });
  await first.data.loadList(PULLS);
  await first.data.dispose();
  const second = setup({ app, fake });
  await second.data.preload(["o/r"]);
  const shown = second.data.list(PULLS);
  assert.equal(shown.items.length, 140);
  assert.ok(shown.fetchedAt > 0);
  fake.reset();
  await second.data.loadList(PULLS);
  assert.deepEqual(apiCalls(fake).map(entry => `${entry.page}:${entry.conditional}`), ["1:true", "2:true"]);
  await second.data.dispose();
});

test("B-projects-13: another GitHub account on the same device sees none of the first account's rows or cards", async () => {
  const app = createMockApp();
  const fake = createFakeGitHub({ viewer: "alice", repos: { "o/r": { pulls: pullsOf(5) } } });
  const alice = setup({ app, fake });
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
  await alice.data.dispose();
});

test("change events carry a reason and keys, batched per turn; cards hear only of rows that changed", async () => {
  const { data, events, fake } = setup({ repos: { "o/r": { pulls: pullsOf(3) } } });
  await data.loadList(PULLS);
  await turn();
  assert.ok(events.some(event => event.reason === "lists" && event.keys.includes("o/r|pulls|open")));
  const cardsEvents = events.filter(event => event.reason === "cards" && event.keys.length);
  assert.deepEqual(cardsEvents.flatMap(event => event.keys).sort(), ["o/r#1998", "o/r#1999", "o/r#2000"]);
  events.length = 0;
  await data.loadList(PULLS);
  await turn();
  assert.ok(!events.some(event => event.reason === "cards" && event.keys.length), "an unchanged list says nothing to the cards");
  fake.state.repos.get("o/r").pulls[0].title = "Renamed";
  await data.loadList(PULLS);
  await turn();
  assert.deepEqual(events.filter(event => event.reason === "cards").flatMap(event => event.keys), ["o/r#2000"]);
  await data.dispose();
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

test("P-projects-03: the review and check state of a drawn page comes from one GraphQL query instead of two requests per row", async () => {
  const repo = statefulRepo(30);
  const { data, fake } = setup({ repos: { "o/r": repo } });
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
  await data.dispose();
});

test("when GitHub answers 404 for GraphQL, the page state comes from REST once per row and GraphQL is not asked again this session", async () => {
  const repo = statefulRepo(6);
  const { data, fake } = setup({ repos: { "o/r": repo } });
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
  await data.dispose();
});

test("a GraphQL schema without the check count fields falls back to the rollup query and keeps it", async () => {
  const repo = statefulRepo(3);
  const { data, fake } = setup({ repos: { "o/r": repo } });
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
  await data.dispose();
});

test("an item paints from its row at once and streams item, comments, reviews and checks in parallel; files load only when asked", async () => {
  const repo = statefulRepo(2);
  const number = repo.pulls[0].number;
  repo.comments = { [number]: [{ id: 1, body: "first", body_html: "<p>first</p>", user: { login: "bob" }, created_at: "2026-11-02T00:00:00Z", updated_at: "2026-11-02T00:00:00Z", html_url: "https://github.com/o/r/pull/1#c1" }] };
  repo.reviews[number] = [{ id: 2, state: "CHANGES_REQUESTED", body: "fix", body_html: "<p>fix</p>", user: { login: "carol" }, submitted_at: "2026-11-03T00:00:00Z" }];
  repo.files = { [number]: [{ filename: "src/a.js", status: "modified", additions: 3, deletions: 1, patch: "@@ -1 +1 @@\n-a\n+b" }] };
  const { data, fake } = setup({ repos: { "o/r": repo } });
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
  await data.dispose();
});

test("a comment shows at once, is replaced by GitHub's answer, and rolls back with a failed entry when GitHub refuses it", async () => {
  const repo = { issues: [issue("o/r", 7, { comments: 0 })], comments: { 7: [] } };
  const { data, fake } = setup({ repos: { "o/r": repo } });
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
  await data.dispose();
});

test("an approval changes the row at once, stays after GitHub accepts it, and is undone when GitHub refuses", async () => {
  const repo = statefulRepo(2);
  const [first, second] = repo.pulls;
  const { data, fake } = setup({ repos: { "o/r": repo } });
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
  await data.dispose();
});

test("background revalidation stops below the rate-limit reserve, a member's own request goes on until zero, and nothing is sent before the reset", async () => {
  let clock = Date.UTC(2026, 10, 22, 8, 0, 0);
  const now = () => clock;
  const { data, fake } = setup({ repos: { "o/r": { pulls: pullsOf(3) } }, now });
  await data.loadList(PULLS);
  fake.state.rate.core.remaining = 40;
  fake.state.rate.core.reset = Math.floor(clock / 1000) + 600;
  await data.loadList(PULLS, { fresh: true });
  fake.reset();
  await assert.rejects(data.loadList(PULLS, { background: true }), error => error.code === "rate");
  assert.equal(apiCalls(fake).length, 0, "the background poll sends nothing below the reserve");
  await data.loadList(PULLS);
  assert.equal(apiCalls(fake).length, 1, "the member's refresh still goes out");
  fake.state.rate.core.remaining = 0;
  await data.loadList(PULLS, { fresh: true });
  fake.reset();
  await assert.rejects(data.loadList(PULLS), error => error.code === "rate" && error.reset >= clock);
  assert.equal(apiCalls(fake).length, 0, "at zero nothing is sent until the reset");
  assert.ok(data.status().blockedUntil > clock);
  assert.equal(data.status().rate.core.remaining, 0);
  clock += 601 * 1000;
  fake.state.rate.core.remaining = 4999;
  await data.loadList(PULLS);
  assert.equal(apiCalls(fake).length, 1);
  await data.dispose();
});

for (const phase of ["login", "list"]) test("setting the clock back during a failed " + phase + " does not extend the background wait", async t => {
  const clock = createClock();
  const { data, fake } = setup({ repos: { "o/r": { pulls: pullsOf(1) } }, now: clock.now });
  t.after(() => data.dispose());
  if (phase === "list") await data.loadList(PULLS);
  fake.state.offline = true;
  for (let i = 0; i < 2; i++) await assert.rejects(data.loadList(PULLS), { code: "offline" });
  fake.state.offline = false;
  fake.reset();
  const check = () => data.loadList(PULLS, { background: true });
  await assert.rejects(check(), { code: "offline" });
  assert.equal(fake.log.length, 0);
  clock.shiftWallClock(-60 * 60_000);
  clock.advanceSync(60_000);
  assert.equal((await check()).items.length, 1);
  assert.equal(apiCalls(fake).length, 1);
  assert.equal(data.status().offline, false);
});

test("while GitHub cannot be reached, background revalidation sends nothing at first; the window's online event ends the wait at once", async () => {
  const { data, fake } = setup({ repos: { "o/r": { pulls: pullsOf(3) } } });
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
  await data.dispose();
});

test("cards: lookup never sends a request; fetchCard sends one per address and hour, cools down 404 and 410, and refuses a GitHub Enterprise base", async () => {
  const { app, data, fake, setSession } = setup({ repos: { "o/r": { pulls: pullsOf(2) } } });
  const url = "https://github.com/o/r/pull/2000", gone = "https://github.com/o/r/issues/9";
  fake.reset();
  assert.equal(data.lookup(url), null);
  await turn();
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
  await data.dispose();
});

test("remoteHead answers Orbit Sync from one conditional request and nothing while not connected or on another server", async () => {
  const { data, fake, setSession } = setup({ repos: { "o/r": {} } });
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
  await data.dispose();
});

test("remoteHead says changed: false only when GitHub answers 304, so Orbit Sync can tell a server that ignores the conditional request", async () => {
  const server = createFakeGitHub({ viewer: "alice", repos: { "o/r": {} } });
  const withoutValidator = headers => Object.fromEntries(Object.entries(headers || {}).filter(([name]) => name.toLowerCase() !== "if-none-match"));
  const ignoring = { ...server, request: input => server.request({ ...input, headers: withoutValidator(input.headers) }) };
  const { data } = setup({ fake: ignoring });
  server.state.refs.set("o/r:collab", "a".repeat(40));
  await data.client();
  const answers = [];
  for (let index = 0; index < 3; index++) answers.push(await data.remoteHead({ repo: "o/r", branch: "collab" }));
  assert.deepEqual(answers, Array.from({ length: 3 }, () => ({ sha: "a".repeat(40), changed: true, notModified: false })));
  await data.dispose();
});

test("an unavailable GitHub card hides its earlier list row and rechecks without the obsolete ETag after cooldown", async t => {
  const clock = createClock(), pulls = [pullRequest("o/r", 1)];
  const { data, fake, events } = setup({ now: clock.now, repos: { "o/r": { pulls } } });
  t.after(() => data.dispose());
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
  const first = setup({ now: clock.now, repos: { "o/r": { pulls } } });
  t.after(() => first.data.dispose());
  const url = "https://github.com/o/r/pull/1";
  await first.data.loadList(PULLS);
  await first.data.fetchCard(url);
  await first.data.flush();
  pulls.pop();
  assert.equal((await first.data.fetchCard(url, { status: true, force: true })).state, "gone");
  await first.data.dispose();
  const { data } = setup({ app: first.app, fake: first.fake, now: clock.now });
  t.after(() => data.dispose());
  await data.preload(["o/r"]);
  assert.equal(data.lookup(url), null);
  clock.advanceSync(CARD_GONE_MS);
  pulls.push(pullRequest("o/r", 1, { title: "Available again" }));
  await data.loadList(PULLS);
  assert.equal(data.lookup(url)?.title, "Available again");
});

test("a start with stored cards sends no card request: fetchCard answers from this device's card while it is younger than an hour, then revalidates it", async () => {
  const app = createMockApp();
  let clock = Date.parse("2026-11-22T08:00:00Z");
  const now = () => clock;
  const fake = createFakeGitHub({ viewer: "alice", repos: { "o/r": { pulls: pullsOf(2) } } });
  const url = "https://github.com/o/r/pull/2000";
  const first = setup({ app, fake, now });
  assert.equal((await first.data.fetchCard(url))?.title, "Pull 2000");
  await first.data.dispose();
  clock += 10 * 60 * 1000;
  const second = setup({ app, fake, now });
  fake.reset();
  assert.equal((await second.data.fetchCard(url))?.title, "Pull 2000");
  assert.equal(fake.log.length, 0, "a card stored ten minutes ago answers without any request, not even the account check");
  clock += CARD_REUSE_MS;
  assert.equal((await second.data.fetchCard(url))?.title, "Pull 2000");
  assert.deepEqual(apiCalls(fake).map(entry => `${entry.path}:${entry.conditional}`), ["/repos/o/r/issues/2000:true"], "an older card revalidates with its ETag");
  await second.data.dispose();
});

test("pull requests that ask the member for a review come from one search per group of repositories and stay on the device", async () => {
  const app = createMockApp();
  const fake = createFakeGitHub({ viewer: "alice", repos: { "o/r": { pulls: [pullRequest("o/r", 5, { requested: ["alice"] }), pullRequest("o/r", 6)] }, "o/docs": { pulls: [pullRequest("o/docs", 8, { requested: ["alice"], updated: "2026-11-21T00:00:00Z" })] } } });
  const { data, events } = setup({ app, fake });
  assert.equal(data.inbox(), null);
  const rows = await data.reviewRequests({ repos: ["o/r", "o/docs"] });
  assert.deepEqual(rows.map(row => row.id), ["o/docs#8", "o/r#5"]);
  assert.equal(fake.count(entry => entry.path === "/search/issues"), 1);
  assert.match(fake.log.find(entry => entry.path === "/search/issues").query, /review-requested:@me/);
  assert.deepEqual(data.inbox().rows.map(row => row.number), [8, 5]);
  await turn();
  events.length = 0;
  fake.reset();
  await data.reviewRequests({ repos: ["o/r", "o/docs"] });
  await turn();
  assert.ok(fake.log.every(entry => entry.conditional), "the next query revalidates with its ETag");
  assert.ok(!events.some(event => event.reason === "inbox"), "no change, no event");
  await data.flush();
  assert.ok([...app._configFiles.keys()].some(path => /\/snapshots\/inbox\.[^/]+\.json$/.test(path)));
  await data.dispose();
});

test("P-projects-14: the session's card marks are bounded; past the limit the oldest is forgotten", async () => {
  const { data, fake } = setup({ repos: { "o/r": {} } });
  for (let number = 1; number <= MAX_SESSION_CARDS + 1; number++) await data.fetchCard(`https://github.com/o/r/issues/${number}`);
  fake.reset();
  await data.fetchCard(`https://github.com/o/r/issues/${MAX_SESSION_CARDS + 1}`);
  assert.equal(fake.log.length, 0, "a recent gone mark is kept");
  await data.fetchCard("https://github.com/o/r/issues/1");
  assert.equal(fake.log.length, 1, "the oldest gone mark was dropped");
  await data.dispose();
});

test("creating the data layer reads no file, sends no request and starts no timer; the first list call only queues its partition read", async () => {
  const app = createMockApp();
  const reads = [];
  const read = app.vault.adapter.read, exists = app.vault.adapter.exists;
  app.vault.adapter.read = async path => { reads.push(path); return read(path); };
  app.vault.adapter.exists = async path => { reads.push(path); return exists(path); };
  const timers = [];
  const setTimeoutBefore = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => { timers.push(ms); return setTimeoutBefore(fn, ms, ...rest); };
  let data, fake;
  try {
    ({ data, fake } = setup({ app, repos: { "o/r": { pulls: pullsOf(2) } } }));
  } finally {
    globalThis.setTimeout = setTimeoutBefore;
  }
  assert.deepEqual(reads, []);
  assert.deepEqual(timers, []);
  assert.equal(fake.log.length, 0);
  assert.equal(data.list(PULLS).items, null);
  assert.equal(fake.log.length, 0, "a snapshot never sends a request");
  await turn();
  assert.ok(reads.every(path => path.startsWith(`${PLUGIN_DIR}/snapshots/`)), reads.join(", "));
  await data.dispose();
});

test("a clock correction invalidates both saved and missing cards and prefers a current answer over a future row", async t => {
  const clock = createClock(), pulls = [pullRequest("o/r", 1)];
  const { data, fake } = setup({ now: clock.now, repos: { "o/r": { pulls } } });
  t.after(() => data.dispose());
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
  const { data, fake } = setup({ now: clock.now, repos: { "o/r": { pulls: [pull] } } });
  t.after(() => data.dispose());
  const url = "https://github.com/o/r/pull/1";
  await data.preload(["o/r"]);
  await data.loadList(PULLS);
  const first = data.lookup(url);
  assert.equal(first.fetchedAt, clock.now());
  assert.equal(first.stale, false);
  clock.advanceSync(CARD_REUSE_MS);
  assert.equal(data.lookup(url).stale, true);
  pull.title = "Renamed";
  const refreshed = await data.fetchCard(url);
  assert.equal(refreshed.title, "Renamed");
  assert.equal(refreshed.fetchedAt, clock.now());
  assert.equal(data.lookup(url).title, "Renamed");
  assert.equal(data.lookup(url).stale, false);
  fake.reset();
  clock.advanceSync(CARD_REUSE_MS);
  assert.equal(data.lookup(url).stale, true);
  await data.fetchCard(url);
  assert.equal(fake.log[0].status, 304);
  assert.equal(data.lookup(url).fetchedAt, clock.now());
  assert.equal(data.lookup(url).stale, false);
});

test("Notify can reread an empty inbox without a refresh loop and sees a saved inbox load once", async t => {
  const app = createMockApp();
  const first = setup({ app, repos: { "o/r": { pulls: [pullRequest("o/r", 5, { requested: ["alice"] })] } } });
  t.after(() => first.data.dispose());
  for (let i = 0; i < 4; i++) {
    assert.equal(first.data.inbox(), null);
    await turn();
  }
  assert.equal(first.events.filter(e => e.reason === "inbox").length, 0);
  await first.data.reviewRequests({ repos: ["o/r"] });
  await first.data.flush();
  const second = setup({ app });
  t.after(() => second.data.dispose());
  for (let i = 0; i < 4; i++) second.data.inbox();
  await turn();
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
    const { data } = setup({ fake, now: clock.now });
    t.after(() => data.dispose());
    const ask = () => data.pullStates({ repo: "o/r", numbers: [1] });
    await assert.rejects(ask(), e => e.code === "rate" && e.status === 429 && e.resource === "graphql");
    assert.equal(data.status().rate.graphql.remaining, 0);
    assert.equal(data.status().rate.graphql.resetAt, reset);
    assert.equal(data.status().rate.core.remaining, 5000);
    await data.loadList(PULLS);
    clock.advanceSync(89_000);
    await assert.rejects(ask(), { code: "rate" });
    assert.equal(queries, 1);
    clock.advanceSync(1000);
    await assert.rejects(ask(), { code: "rate" });
    assert.equal(queries, 2);
  }
});

test("background cards, item sections and extra queries wait offline and at the REST reserve, even before login", async t => {
  const clock = createClock();
  const { data, fake } = setup({ repos: { "o/r": { pulls: pullsOf(1) } }, now: clock.now });
  t.after(() => data.dispose());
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
  clock.advanceSync(90_000);
  fake.state.rate.core.remaining = 4900;
  await data.loadDetail(item, { background: true });
  assert.ok(fake.log.some(call => call.path.endsWith("/check-runs")));
});

test("aborting a GitHub request does not put other readers offline", async t => {
  const fake = { request: async ({ url }) => {
    if (url.endsWith("/user")) return { status: 200, text: JSON.stringify({ login: "alice" }) };
    throw Object.assign(new Error("Stopped"), { name: "AbortError" });
  } };
  const { data } = setup({ fake });
  t.after(() => data.dispose());
  await assert.rejects(data.loadList(PULLS), { name: "AbortError" });
  assert.equal(data.status().offline, false);
});

test("evicting an item removes the validators for its body and conversation", async t => {
  const clock = createClock();
  const issues = Array.from({ length: 21 }, (_, i) => issue("o/r", i + 1));
  const comments = { 1: [{ id: 1, body_html: "First comment" }] };
  const { data, fake } = setup({ now: clock.now, repos: { "o/r": { issues, comments } } });
  t.after(() => data.dispose());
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
  const { data } = setup({ fake });
  t.after(() => data.dispose());
  await assert.rejects(data.loadList(PULLS), { code: "incomplete" });
  assert.equal(data.list(PULLS).items, null);
});
