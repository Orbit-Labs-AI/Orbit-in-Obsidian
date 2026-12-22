import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { click, createViewEnv, shownRows } from "./helpers/view-env.mjs";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";
import { answer, item, projectModules, projectSession, repo, turn } from "./helpers/project-session.mjs";

for (const action of ["window focus", "Refresh projects"]) test(action + " checks the new default branch head after a clock correction", async t => {
  const clock = createClock();
  t.mock.method(Date, "now", clock.now);
  const previous = "a".repeat(40), next = "b".repeat(40);
  const build = conclusion => [{ id: 1, status: "completed", conclusion, name: "build" }];
  const fake = createFakeGitHub({ repos: { [repo]: { runs: { [previous]: build("success"), [next]: build("failure") } } } });
  fake.state.refs.set(repo + ":main", previous);
  const h = await createViewEnv({ fake });
  t.after(() => h.close());
  h.plugin.openViews = () => [h.view];
  const checks = () => h.plugin.repoState(h.view.current()).head.checks.state;
  assert.equal(checks(), "success");
  fake.reset();
  fake.state.refs.set(repo + ":main", next);
  clock.shiftWallClock(-3600_000);
  clock.advanceSync(180_000);
  if (action === "window focus") h.plugin.onWindowFocus();
  else await h.plugin.refreshAll();
  await h.settle();
  assert.equal(checks(), "failure");
  h.plugin.onWindowFocus();
  await h.settle();
  assert.equal(fake.count(q => q.path.endsWith("/branches/main")), 1);
});

for (const action of ["focus", "back", "state change"]) test("a clock correction does not keep an old list fresh on " + action, async t => {
  const clock = createClock();
  t.mock.method(Date, "now", clock.now);
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  if (action === "back") h.view.openItem(1);
  if (action === "state change") h.view.pick({ state: "closed" });
  await h.settle();
  h.fake.reset();
  clock.shiftWallClock(-3600_000);
  if (action === "focus") {
    h.view.draw();
    assert.equal(h.view.headerEl.querySelector('[data-action="refresh"]').dataset.state, "stale");
    h.view.onWindowFocus();
  } else if (action === "back") h.view.closeDetail();
  else h.view.pick({ state: "open" });
  await h.settle();
  assert.equal(h.fake.count(q => q.path === "/repos/o/r/issues"), 1);
});

test("focus and reconnection defer list and branch checks until the Project tab is visible", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  h.plugin.openViews = () => [h.view];
  const later = Date.now() + 120_000;
  t.mock.method(Date, "now", () => later);
  h.fake.reset();
  h.env.setHidden(true);
  const panel = h.view.panels.get("issues"), status = panel.status.bind(panel);
  panel.status = () => ({ ...status(), fetchedAt: 0 });
  h.plugin.onWindowFocus();
  await h.settle();
  h.plugin.onOnline(true);
  h.plugin.onOnline(true);
  await h.settle();
  const requests = path => h.fake.log.filter(r => r.path === path).length;
  assert.equal(requests("/repos/o/r/issues"), 0);
  assert.equal(requests("/repos/o/r"), 0);
  h.env.setHidden(false);
  await h.settle();
  assert.equal(requests("/repos/o/r/issues"), 1);
  assert.equal(requests("/repos/o/r"), 1);
});

test("an explicit unlock restores replies while a partial refresh keeps the conversation locked", async t => {
  const row = { ...issue(repo, 1), locked: true, active_lock_reason: "resolved" };
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [row] } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const current = () => h.view.item.detail().entity;
  assert.equal(current().lockReason, "resolved");
  delete row.locked;
  delete row.active_lock_reason;
  await h.view.refresh(true);
  await h.settle();
  assert.equal(current().locked, true);
  assert.ok(!h.view.item.composer);
  row.locked = false;
  await h.view.refresh(true);
  await h.settle();
  assert.equal(current().locked, false);
  assert.ok(!current().lockReason);
  assert.ok(h.view.item.composer);
});

test("a list that GitHub continues says that it holds only the newest items and links to the rest, also over a filter that finds nothing", async t => {
  const pulls = Array.from({ length: 510 }, (_, i) => pullRequest(repo, 510 - i, { state: "closed", body: "", title: i === 505 ? "Budget page" : "Pull" }));
  const h = await createViewEnv({ scope: "everyone", repos: { [repo]: { pulls, issues: [issue(repo, 600)] } } });
  t.after(() => h.close());
  const opened = [], hint = () => h.view.bannersEl.querySelector('[data-banner="newest"]'), count = tab => h.view.headerEl.querySelector(`[data-id="${tab}"] .orbit-ui-count`)?.textContent ?? "";
  h.view.openExternal = url => opened.push(url);
  assert.equal(hint(), null);
  h.view.pick({ state: "closed" });
  await h.settle(2000);
  assert.match(hint().textContent, /Only the newest 500 are loaded here; older ones are on GitHub\./);
  assert.equal(count("pulls"), "500+");
  h.view.setFilter("budget", { input: true });
  await h.settle();
  assert.match(h.view.bodyEl.textContent, /Nothing matches the filter\./);
  assert.ok(hint());
  click(h.env, hint().querySelector('[data-action="github"]'));
  assert.deepEqual(opened, ["https://github.com/o/r/pulls?q=is%3Apr%20is%3Aclosed"]);
  h.view.pick({ tab: "issues", state: "open" });
  await h.settle();
  assert.equal(hint(), null);
  assert.equal(count("issues"), "1");
});

test("a short list makes no claim about older items when one of its items turns out to be closed", async t => {
  const row = issue(repo, 1), h = await createViewEnv({ tab: "issues", scope: "everyone", repos: { [repo]: { issues: [row, issue(repo, 2)] } } });
  t.after(() => h.close());
  row.state = "closed";
  h.view.openItem(1);
  await h.settle();
  h.view.closeDetail();
  await h.settle();
  assert.equal(shownRows(h.view).length, 1);
  assert.equal(h.plugin.data.list({ repo, kind: "issues" }).complete, false);
  assert.equal(h.view.bannersEl.querySelector('[data-banner="newest"]'), null);
  assert.equal(h.view.headerEl.querySelector('[data-id="issues"] .orbit-ui-count').textContent, "1");
});

test("Related to me counts comment-only reviewers after list and verdict refreshes without inventing approvals", async t => {
  const reviews = { 1: [{ id: 3, state: "COMMENTED", user: { login: "Alice" } }] };
  const h = await createViewEnv({ repos: { [repo]: { pulls: [pullRequest(repo, 1), pullRequest(repo, 2)], reviews } } });
  t.after(() => h.close());
  const count = () => h.view.countFor("pulls", h.view.current());
  assert.equal(count(), 0);
  h.view.openItem(1);
  await h.settle();
  const current = () => h.plugin.data.item({ repo, number: 1 });
  assert.equal(current().review.decision, null);
  h.view.closeDetail();
  await h.settle();
  assert.equal(count(), 1);
  assert.equal(shownRows(h.view).length, 1);
  assert.equal(h.plugin.reviewedByMe(repo, 1), true);
  await h.view.refresh(true);
  await h.settle();
  assert.equal(count(), 1);
  assert.equal(shownRows(h.view).length, 1);
  assert.equal(current().review.decision, null);
  h.plugin.reviewedThisSession.add(repo + "#2");
  h.view.invalidate();
  await h.settle();
  assert.equal(count(), 2);
  assert.equal(shownRows(h.view).length, 2);
});

test("Request review sends every distinct login or makes no change, including on partial GraphQL answers", async t => {
  const h = await projectSession(t, ({ body: { query, variables } }) => {
    if (query.includes("requestReviews")) return answer({ data: { requestReviews: { clientMutationId: null } } });
    const data = { viewer: { login: "alice" }, repository: { issueOrPullRequest: { id: "pr1", __typename: "PullRequest" } } };
    const errors = [];
    for (const [key, login] of Object.entries(variables)) if (/^u\d+$/.test(key)) {
      if (login === "missing") errors.push({ type: "NOT_FOUND", path: [key] });
      else data[key] = { id: login.toLowerCase() };
    }
    return answer({ data, errors });
  });
  h.plugin.afterOwnAction = () => {};
  const request = logins => h.plugin.runAction({ repo }, 1, "request-review", { logins, confirmed: true });
  await assert.rejects(request(["bob", "missing"]), /missing/);
  assert.equal(h.calls.length, 1);
  for (const bad of ["bad!", "bad--login", "bad-"]) await assert.rejects(request(["bob", bad]), /review|审阅/);
  const logins = Array.from({ length: 16 }, (_, n) => "user" + n);
  await assert.rejects(request(logins), /15/);
  assert.equal(h.calls.length, 1);
  assert.equal(await request(["@Bob", "bob", "carol"]), true);
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.calls.at(-1).body.variables.users, ["bob", "carol"]);
});

function boardLinks(now) {
  const h = { actor: "alice", rows: [], writes: [], reads: 0 };
  const request = async q => {
    if (q.operation === "workspace.query") {
      h.reads++;
      await h.wait;
      return h.rows;
    }
    assert.equal(q.operation, "task.create");
    const id = "task" + h.writes.push(q);
    return { id, nativeKind: "task", values: q.values };
  };
  const plugin = { actor: () => h.actor, identity: () => ({ request, workspace: h.workspace }), canCreateTask: () => true };
  h.links = projectModules()("orbit-core/projects/smart-bind").createLinks({ plugin, now });
  h.create = (number = 1) => h.links.createTask({ repo, name: "Demo" }, { number, kind: "issue" });
  return h;
}

test("mentions and requests naming an issue are not linked tasks and cannot block Create a task", async () => {
  const h = boardLinks();
  h.rows = ["mention", "request"].map(nativeKind => ({ nativeKind, id: nativeKind, values: { title: "@bob o/r#1" } }));
  assert.equal((await h.links.tasksFor(repo, 1)).length, 0);
  assert.equal((await h.create()).created, true);
  assert.equal(h.writes.length, 1);
  h.rows.push({ nativeKind: "todo", id: "todo", values: { title: "Check o/r#2" } });
  assert.equal((await h.create(2)).task.id, "todo");
});

test("two panes share one task creation and reuse it while the workspace index catches up", async () => {
  const h = boardLinks();
  const gate = Promise.withResolvers();
  h.wait = gate.promise;
  const first = h.create();
  const second = h.create();
  gate.resolve();
  const both = await Promise.all([first, second]);
  assert.equal(h.writes.length, 1);
  assert.equal(h.reads, 1);
  assert.equal(both.filter(r => r.created).length, 1);
  assert.equal((await h.create()).task.id, "task1");
  assert.equal((await h.links.tasksFor(repo, 1, { fresh: true }))[0].id, "task1");
  assert.equal(h.writes.length, 1);
  h.rows = [both[0].task];
  assert.equal((await h.create()).created, false);
  h.rows = [];
  assert.equal((await h.create()).task.id, "task2");
});

test("a redraw tracks a new task until the index sees it and permits recreation after deletion", async () => {
  const h = boardLinks();
  const first = await h.create();
  assert.equal((await h.links.tasksFor(repo, 1))[0].id, first.task.id);
  h.rows = [first.task];
  assert.equal((await h.links.tasksFor(repo, 1))[0].id, first.task.id);
  h.rows = [];
  assert.equal((await h.create()).task.id, "task2");
});

test("a task indexed when created from a list can be deleted and recreated without opening the item", async () => {
  const h = boardLinks();
  h.workspace = { has: id => id === "task1" };
  assert.equal((await h.create()).task.id, "task1");
  h.workspace.has = () => false;
  assert.equal((await h.create()).task.id, "task2");
});

test("a clock correction rechecks indexed tasks without duplicating a task not yet indexed", async () => {
  const clock = createClock(), h = boardLinks(clock.now);
  const first = await h.create();
  h.rows = [first.task];
  assert.equal((await h.links.tasksFor(repo, 1))[0].id, "task1");
  h.rows = [];
  clock.shiftWallClock(-3600_000);
  assert.equal((await h.links.tasksFor(repo, 1)).length, 0);
  const next = await h.create();
  clock.shiftWallClock(-3600_000);
  assert.equal((await h.create()).task.id, next.task.id);
  clock.advanceSync(60_000);
  assert.equal((await h.create()).created, true);
});

test("a task lookup cannot create for a replacement actor or leave a failed item locked", async () => {
  const h = boardLinks();
  const first = h.create();
  h.actor = "bob";
  await assert.rejects(first);
  assert.equal(h.writes.length, 0);
  assert.equal((await h.create()).created, true);
  h.actor = "alice";
  h.wait = Promise.reject(new Error("offline"));
  await assert.rejects(h.create(), /offline/);
  h.wait = null;
  assert.equal((await h.create()).created, true);
});

test("failed review searches consume the five-minute focus interval for that account and repository set", async t => {
  const { createCollab, REVIEW_POLL_INTERVAL_MS } = projectModules()("collab");
  let now = 1000000, calls = 0, warned = 0, account = "alice";
  const projects = [{ repo }, { repo: "o/s" }];
  const plugin = {
    active: true, connected: () => true, projects: () => projects,
    data: { account: () => account, reviewRequests: async () => { calls++; throw Object.assign(new Error(), { code: "server" }); } },
    logger: { warn() { warned++; } },
  };
  const c = createCollab({ plugin, now: () => now });
  t.after(() => c.dispose());
  await c.poll();
  projects.reverse();
  now += REVIEW_POLL_INTERVAL_MS - 1;
  await c.poll();
  assert.equal(calls, 1);
  now++;
  await c.poll();
  assert.equal(calls, 2);
  assert.equal(warned, 1);
  await c.poll({ force: true });
  assert.equal(calls, 3);
  projects.pop();
  await c.poll();
  assert.equal(calls, 4);
  account = "bob";
  await c.poll();
  assert.equal(calls, 5);
});

const publishedNote = (target = repo, path = "guide.md") => "---\norbit_published: " + target + ":docs/" + path + "@0123456789ab#4\n---\nGuide\n";

test("Published settles after success and failure and updates pull badges without fetching or scanning again", async t => {
  const pulls = [pullRequest(repo, 4)];
  const h = await createViewEnv({ tab: "published", open: false, repos: { [repo]: { pulls } }, files: { "Projects/Demo/Guide.md": publishedNote() } });
  t.after(() => h.close());
  let scans = 0;
  const scan = h.view.loadPublished.bind(h.view);
  h.view.loadPublished = (...args) => { scans++; return scan(...args); };
  const requests = () => h.fake.log.filter(entry => entry.path.endsWith("/pulls")).length;
  h.view.onOpen();
  await h.settle(35);
  assert.equal(requests(), 1);
  assert.equal(scans, 1);
  assert.equal(h.view.published.rows[0].open, true);
  pulls.pop();
  await h.plugin.data.loadList({ repo, kind: "pulls", state: "open" });
  await h.settle(35);
  assert.equal(requests(), 2);
  assert.equal(scans, 1);
  assert.equal(h.view.published.rows[0].open, false);
  h.plugin.changed("published");
  await h.settle(35);
  assert.equal(scans, 2);
  assert.equal(requests(), 2);
  h.fake.state.offline = true;
  await h.view.refresh(true);
  await h.settle(35);
  assert.equal(scans, 3);
  assert.ok(await h.settle(15) < 15);
});

const nested = {
  schema: 1,
  projects: {
    demo: { name: "Demo", folder: "Projects/Demo", repo },
    child: { name: "Child", folder: "Projects/Demo/Sub", repo: "o/s" },
  },
};

test("Published scans only notes owned by the selected binding and follows nested binding changes", async t => {
  const files = {
    "Projects/Demo/Guide.md": publishedNote(),
    "Projects/Demo/Sub/Child.md": publishedNote("o/s"),
  };
  const h = await createViewEnv({ tab: "published", bindings: nested, open: false, repos: { [repo]: {}, "o/s": {} }, files });
  t.after(() => h.close());
  const read = h.app.vault.cachedRead;
  let childReads = 0;
  h.app.vault.cachedRead = f => { if (f.path.endsWith("/Child.md")) childReads++; return read(f); };
  h.view.view.project = "demo";
  h.view.onOpen();
  await h.settle();
  const paths = () => h.view.published.rows.map(r => r.file.path).join(",");
  assert.equal(paths(), "Projects/Demo/Guide.md");
  assert.equal(childReads, 0);
  h.plugin.applyBindings(JSON.stringify({ schema: 1, projects: { demo: nested.projects.demo } }));
  await h.settle();
  assert.equal(h.view.published.rows.length, 2);
  h.plugin.applyBindings(JSON.stringify(nested));
  await h.settle();
  assert.equal(paths(), "Projects/Demo/Guide.md");
  h.view.pick({ project: "child" });
  await h.settle();
  assert.equal(paths(), "Projects/Demo/Sub/Child.md");
});

async function publishedPair(t) {
  const parent = "Projects/Demo/Guide.md", child = "Projects/Demo/Sub/Child.md";
  const h = await createViewEnv({
    tab: "published", bindings: nested, open: false, repos: { [repo]: {}, "o/s": {} },
    files: { [parent]: publishedNote(), [child]: publishedNote("o/s") },
  });
  t.after(() => h.close());
  h.view.view.project = "demo";
  h.view.onOpen();
  await h.settle();
  assert.deepEqual(shownRows(h.view).map(row => row.dataset.path), [parent]);
  return { h, parent, child };
}

test("Published shows the selected project's rows and count on a quick switch back", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { h, parent, child } = await publishedPair(t);
  h.view.pick({ project: "child" });
  await h.settle();
  assert.deepEqual(shownRows(h.view).map(row => row.dataset.path), [child]);
  now += 5000;
  h.view.pick({ project: "demo" });
  await h.settle();
  assert.deepEqual(shownRows(h.view).map(row => row.dataset.path), [parent]);
  assert.equal(h.view.countFor("published", h.view.current()), 1);
  assert.equal(h.view.panels.get("published").surface.content.hidden, false);
});

test("a late Published scan cannot displace the project reopened while it was reading", async t => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { h, parent, child } = await publishedPair(t);
  const gate = Promise.withResolvers(), read = h.app.vault.cachedRead;
  let reading = false;
  h.app.vault.cachedRead = async file => {
    if (file.path === child) { reading = true; await gate.promise; }
    return read(file);
  };
  h.view.show({ project: "child" });
  await h.settle();
  assert.equal(reading, true);
  h.view.show({ project: "demo" });
  await h.settle();
  gate.resolve();
  await h.settle();
  assert.equal(h.view.countFor("published", h.view.current()), 1);
  assert.deepEqual(shownRows(h.view).map(row => row.dataset.path), [parent]);
});

test("identical issue rows keep copy, open and task actions in the displayed repository", async t => {
  const other = issue("o/s", 1);
  const h = await createViewEnv({
    tab: "issues", scope: "everyone", bindings: nested,
    repos: { [repo]: { issues: [issue(repo, 1)] }, "o/s": { issues: [other] } },
  });
  t.after(() => h.close());
  const act = name => click(h.env, shownRows(h.view)[0].querySelector('[data-action="' + name + '"]'));
  const links = [];
  h.view.copyLink = h.view.openExternal = url => links.push(url);
  h.plugin.canCreateTask = () => true;
  h.plugin.createTask = (project, entity) => links.push(project.repo + ":" + entity.repo);
  h.view.pick({ project: "demo" });
  await h.settle();
  const first = shownRows(h.view)[0];
  h.view.pick({ project: "child" });
  await h.settle();
  act("copy");
  act("github");
  act("task");
  assert.deepEqual(links, [other.html_url, other.html_url, "o/s:o/s"]);
  assert.ok(first !== shownRows(h.view)[0]);
  other.html_url += "?updated=1";
  await h.view.refresh(true);
  await h.settle();
  act("copy");
  assert.equal(links.at(-1), other.html_url);
  h.view.pick({ project: "demo" });
  act("task");
  assert.equal(links.length, 4);
});

test("a changed published target replaces its path and action even with the same hash and pull number", async t => {
  const path = "Projects/Demo/Guide.md";
  const h = await createViewEnv({ tab: "published", files: { [path]: publishedNote() }, repos: { [repo]: {} } });
  t.after(() => h.close());
  let opened;
  h.view.openExternal = url => { opened = url; };
  h.app._files.set(path, publishedNote("o/s", "new.md"));
  h.plugin.changed("published");
  await h.settle();
  const row = shownRows(h.view)[0];
  assert.match(row.textContent, /o\/s:docs\/new\.md/);
  click(h.env, row.querySelector('[data-action="github"]'));
  assert.equal(opened, "https://github.com/o/s/pull/4");
});

test("an unbound deep link never reveals the current project's same-numbered issue", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  let reveals = 0;
  h.app.workspace.getLeavesOfType = () => [{ view: h.view }];
  h.app.workspace.revealLeaf = async () => { reveals++; };
  await h.plugin.openItem("gone/project", 1);
  await h.settle();
  assert.equal(reveals, 0);
  assert.ok(!h.view.item);
  await assert.rejects(h.plugin.open({ project: "gone", number: 1 }));
  await assert.rejects(h.plugin.open({ project: "demo", repo: "o/s", number: 1 }));
  await h.plugin.openItem("O/R", 1);
  await h.settle();
  assert.equal(h.view.item.repo, repo);
  h.plugin.applyBindings(JSON.stringify({ schema: 1, projects: { demo: { ...nested.projects.demo, repo: "o/s" } } }));
  await h.settle();
  assert.ok(!h.view.item && !h.view.detail);
  assert.ok(!h.fake.log.some(call => call.path.endsWith("/o/s/issues/1")));
});

test("a binding replaced during reveal cannot redirect an item request", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: {}, "o/s": {} } });
  t.after(() => h.close());
  h.app.workspace.getLeavesOfType = () => [{ view: h.view }];
  h.app.workspace.revealLeaf = async () => {
    h.plugin.applyBindings(JSON.stringify({ schema: 1, projects: { demo: { ...nested.projects.demo, repo: "o/s" } } }));
  };
  await h.plugin.openItem(repo, 1);
  await h.settle();
  assert.ok(!h.view.detail && !h.view.item);
  assert.ok(!h.fake.log.some(call => call.path.endsWith("/o/s/issues/1")));
});

const closedIssues = { repo, kind: "issues", state: "closed" };

test("reopening from Closed refreshes every cached state even without an Open list", async t => {
  let state = "closed";
  const h = await projectSession(t, ({ path, url }) => {
    const row = issue(repo, 1, { state });
    if (path.endsWith("/issues")) return answer(["all", state].includes(url.searchParams.get("state")) ? [row] : []);
    return answer(path.endsWith("/issues/1") ? row : []);
  });
  const all = { ...closedIssues, state: "all" };
  await h.data.loadList(closedIssues);
  await h.data.loadList(all);
  h.calls.length = 0;
  state = "open";
  h.plugin.afterOwnAction({ repo }, 1, "issue");
  await turn();
  assert.equal(h.data.list(closedIssues).items.length, 0);
  assert.equal(h.data.list(all).items[0].state, "open");
  assert.deepEqual(h.calls.filter(c => c.path.endsWith("/issues")).map(c => c.url.searchParams.get("state")).sort(), ["all", "closed"]);
});

test("pre-action list and detail responses cannot restore an old state over a later refresh", async t => {
  const gate = Promise.withResolvers();
  let phase = "initial", held = 0;
  const h = await projectSession(t, async ({ path }) => {
    if (path.endsWith("/comments")) return answer([]);
    const open = phase === "after";
    if (phase === "held") { held++; await gate.promise; }
    const row = issue(repo, 1, { state: open ? "open" : "closed" });
    return answer(path.endsWith("/issues") ? open ? [] : [row] : row);
  });
  await h.data.loadList(closedIssues);
  phase = "held";
  const before = Promise.all([h.data.loadList(closedIssues), h.data.loadDetail({ ...item, kind: "issue" })]);
  await turn();
  assert.equal(held, 2);
  phase = "after";
  h.plugin.afterOwnAction({ repo }, 1, "issue");
  await turn();
  gate.resolve();
  await before;
  assert.equal(h.data.item(item).state, "open");
  assert.equal(h.data.list(closedIssues).items.length, 0);
  assert.equal(h.data.list(closedIssues).loading, false);
});

test("a refreshed item cannot appear under the wrong state if reloading the list fails", async t => {
  let reopened = false;
  const h = await projectSession(t, ({ path }) => {
    if (path.endsWith("/issues")) return reopened ? answer({}, 503) : answer([issue(repo, 1, { state: "closed" })]);
    return answer(path.endsWith("/issues/1") ? issue(repo, 1) : []);
  });
  await h.data.loadList(closedIssues);
  reopened = true;
  h.plugin.afterOwnAction({ repo }, 1, "issue");
  await turn();
  assert.equal(h.data.item(item).state, "open");
  assert.equal(h.data.list(closedIssues).items.length, 0);
});

test("cached review authors survive an older snapshot and a review that arrives before its pull request", async t => {
  const slow = Promise.withResolvers();
  const h = await projectSession(t, async ({ path }) => {
    if (path.endsWith("/pulls/1")) { await slow.promise; return answer(pullRequest(repo, 1)); }
    if (path.endsWith("/reviews")) return answer([{ id: 4, state: "COMMENTED", user: { login: "ALICE" } }]);
    return answer([]);
  });
  const loading = h.data.loadDetail({ ...item, kind: "pull" });
  await turn();
  slow.resolve();
  await loading;
  assert.equal(h.plugin.reviewedByMe(repo, 1), true);
  const { createProjectsStore } = h.load("orbit-core/projects/engine");
  const first = createProjectsStore({ app: h.app, pluginDir: "fixture" });
  first.setAccount("alice");
  first.putEntities(repo, [{ ...item, kind: "pull", review: { latest: { bob: "APPROVED" }, decision: "approved" } }]);
  first.putDetail(repo, 1, { reviews: [{ state: "COMMENTED", author: "Alice" }] });
  await first.dispose();
  const next = createProjectsStore({ app: h.app, pluginDir: "fixture" });
  t.after(() => next.dispose());
  next.setAccount("alice");
  const restored = (await next.ready(repo)).entities.get(1);
  assert.equal(h.load("view-parts").involves(restored, "alice"), true);
  assert.equal(restored.review.decision, "approved");
});

test("a tab hidden during a reconnection refreshes a recent list when it is shown, even after the window got focus", async t => {
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [issue(repo, 1)] } } });
  t.after(() => h.close());
  h.plugin.openViews = () => [h.view];
  h.fake.reset();
  h.env.setHidden(true);
  h.plugin.onOnline(true);
  h.plugin.onWindowFocus();
  await h.settle();
  const lists = () => h.fake.log.filter(r => r.path === "/repos/o/r/issues").length;
  assert.equal(lists(), 0);
  h.env.setHidden(false);
  await h.settle();
  assert.equal(lists(), 1);
  h.env.setHidden(true);
  await h.settle();
  h.env.setHidden(false);
  await h.settle();
  assert.equal(lists(), 1, "showing the tab again asks nothing");
});
