import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createIdentityFake } from "../../orbit-testkit/fakes/index.mjs";
import { BASE, PLUGIN_DIR, projectDevice as device, storeToken } from "./helpers/project-host.mjs";
import { recordAdapterWrites } from "./helpers/device-storage.mjs";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url));
const BINDINGS = JSON.stringify({ schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" } } });

async function makePlugin(context, { files = {}, plugins = {}, data, localStorage = {}, actor = "alice", identity = true, token = true, clock } = {}) {
  const stored = data ?? (token ? { source: "token" } : null);
  const made = await device(context, { clock, files: {
    "Tools/obsidian/projects.json": BINDINGS, "Projects/Demo/README.md": "# Demo\n",
    ...(stored ? { [PLUGIN_DIR + "/data.json"]: JSON.stringify(stored) } : {}), ...files,
  } });
  const { app, source } = made;
  if (identity) app.plugins.plugins["orbit-identity"] = { api: {
    ...createIdentityFake({ actor, admins: [actor] }),
    access: { can: () => ({ ok: true, enforced: true, owners: [actor] }) },
    ...(identity === true ? {} : identity),
  } };
  Object.assign(app.plugins.plugins, plugins);
  for (const [key, value] of Object.entries(localStorage)) app.saveLocalStorage(key, value);
  if (token) storeToken(app, source("orbit-projects/src/auth.js"), actor);
  return made;
}

function notifyStub() {
  const provided = new Map(), withdrawn = [];
  const api = { provide: (id, provider) => { provided.set(id, provider); return () => provided.delete(id); }, withdraw: id => { withdrawn.push(id); provided.delete(id); } };
  return { api, provided, withdrawn };
}

function changedEvents(plugin) {
  const events = [];
  plugin.registerEvent(plugin.app.workspace.on("orbit-projects:changed", detail => events.push(detail)));
  return events;
}

test("the ribbon button is registered before onload awaits anything, as orbit-projects:Orbit Projects with the folder-git-2 icon and a localized tooltip", async context => {
  const { app, plugin, t } = await makePlugin(context);
  let release;
  plugin.loadData = () => new Promise(resolve => { release = resolve; });
  const loading = plugin.load();
  assert.equal(app.workspace.leftRibbon.items.length, 1, "the ribbon item exists while onload still waits for data.json");
  const [item] = app.workspace.leftRibbon.items;
  assert.equal(item.id, "orbit-projects:Orbit Projects");
  assert.equal(item.icon, "folder-git-2");
  assert.equal(item.buttonEl.getAttribute("aria-label"), t("Open Orbit Projects"));
  release({ source: "token" });
  await loading;
  plugin.unload();
});

test("the ribbon reveals the open projects view and keeps the item it shows; only an explicit number changes it", async context => {
  const { app, plugin, host } = await makePlugin(context);
  await plugin.load();
  try {
    const shown = [];
    let revealed = 0;
    const leaf = app.workspace.getLeaf("tab");
    plugin.http = createFakeGitHub({ now: host.clock.now, repos: { "o/r": {} } }).request;
    await leaf.setViewState({ type: "orbit-projects" });
    leaf.view.show = options => shown.push(options);
    app.workspace.revealLeaf = async () => { revealed++; };
    app.workspace.leftRibbon.items[0].buttonEl.click();
    await host.clock.advance(0);
    assert.equal(revealed, 1);
    assert.deepEqual(shown, [], "revealing the view does not close the open item");
    await plugin.open({ project: "demo" });
    await plugin.open({ project: "demo", number: 12 });
    await plugin.open({ number: null });
    assert.deepEqual(shown, [{ project: "demo" }, { project: "demo", number: 12 }, { number: null }]);
  } finally {
    plugin.unload();
  }
});

test("onload reads data.json, projects.json and the vault markers in one batch, creates no data layer and reads no device cache", async context => {
  const { app, plugin } = await makePlugin(context, { identity: false, token: false, files: { ".obsidian/plugins/orbit-projects/cache.json": "{\"schema\":1,\"entries\":{}}" } });
  const reads = [], exists = [];
  const adapter = app.vault.adapter;
  const read = adapter.read.bind(adapter), has = adapter.exists.bind(adapter);
  adapter.read = async p => { reads.push(p); return read(p); };
  adapter.exists = async p => { exists.push(p); return has(p); };
  let pending = 0, maxPending = 0, loadDataCalls = 0;
  const track = work => async (...args) => { pending++; maxPending = Math.max(maxPending, pending); try { return await work(...args); } finally { pending--; } };
  adapter.exists = track(adapter.exists);
  const loadData = plugin.loadData.bind(plugin);
  plugin.loadData = track(async () => { loadDataCalls++; return loadData(); });
  await plugin.load();
  try {
    assert.equal(loadDataCalls, 1);
    assert.deepEqual(reads.sort(), [PLUGIN_DIR + "/data.json", "Tools/obsidian/projects.json"]);
    assert.ok(maxPending > 1, "the marker probes and data.json are read together, not one after another");
    assert.equal(plugin.dataLayer, undefined, "the data layer is created at its first use");
    assert.ok(!reads.some(p => p.endsWith("cache.json")), "the installed build's cache.json is not read at start");
    assert.equal(plugin.projects().length, 1);
  } finally {
    plugin.unload();
  }
});

test("a vault with only the collaboration store and no Identity counts as a team vault and stays closed", async context => {
  const { plugin } = await makePlugin(context, { identity: false, files: { "Collaboration/store.json": "{}" } });
  await plugin.load();
  try {
    assert.equal(plugin.managedVault, true);
    assert.equal(plugin.isMaintainer(), false);
    assert.equal(plugin.connected(), false);
    assert.ok(plugin.identityPending());
  } finally {
    plugin.unload();
  }
});

test("when Identity could not resolve the actor, Projects names the problem instead of waiting silently", async context => {
  const { app, plugin, scheduler } = await makePlugin(context, { actor: "" });
  await plugin.load();
  try {
    assert.equal(plugin.identityProblem(), "", "nothing is claimed before Identity's actor stage has finished");
    scheduler.signal("identity:actor");
    assert.match(plugin.identityProblem(), /user\.email|noreply/);
    let executed = "";
    app.commands.executeCommandById = id => { executed = id; return true; };
    assert.equal(plugin.openIdentityStatus(), true);
    assert.equal(executed, "orbit-identity:open-identity");
  } finally {
    plugin.unload();
  }
});

test("when Identity names why it has no actor, Projects shows Identity's own first problem", async context => {
  const problem = "Git's user.email is not a GitHub noreply address.";
  const { plugin, scheduler } = await makePlugin(context, { actor: "", identity: { problems: () => [problem, "Another problem."] } });
  await plugin.load();
  try {
    scheduler.signal("identity:actor");
    assert.equal(plugin.identityProblem(), problem);
  } finally {
    plugin.unload();
  }
});

test("orbit-projects:changed carries a reason and keys; loading the bindings at start sends no event, a later change of the file sends one", async context => {
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, repos: { "o/r": { pulls: [pullRequest("o/r", 3)] } } });
  const { app, plugin, host } = await makePlugin(context, { clock });
  const events = changedEvents(plugin);
  await plugin.load();
  plugin.http = fake.request;
  try {
    assert.deepEqual(events, [], "start announces nothing");
    await plugin.data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
    await host.clock.advance(0);
    assert.ok(events.length > 0);
    for (const event of events) {
      assert.equal(typeof event.reason, "string");
      assert.ok(Array.isArray(event.keys));
    }
    assert.ok(events.some(event => event.reason === "lists" && event.keys.includes("o/r|pulls|open")));
    assert.ok(events.some(event => event.reason === "cards" && event.keys.includes("o/r#3")));
    events.length = 0;
    host.disk.outside.write("Tools/obsidian/projects.json", JSON.stringify({ schema: 1, projects: { other: { name: "Other", folder: "Projects/Demo", repo: "o/other" } } }));
    await plugin.loadBindings();
    assert.deepEqual(events.map(event => event.reason), ["bindings"]);
  } finally {
    plugin.unload();
  }
});

test("t() reads the language once per language event, not once per string", async context => {
  const { app, source, host, t } = await device(context, { language: "zh" });
  const catalog = source("orbit-projects/src/catalog.js");
  host.obsidian.getLanguage = undefined;
  let reads = 0;
  const getConfig = app.vault.getConfig.bind(app.vault);
  app.vault.getConfig = key => {
    if (key === "language") { reads++; return "zh"; }
    return getConfig(key);
  };
  catalog.initI18n(app);
  const after = reads;
  for (let i = 0; i < 100; i++) t("Open Orbit Projects");
  assert.equal(reads, after);
  assert.equal(t("Open Orbit Projects"), "打开 Orbit 项目");
});

test("review requests reach Orbit Notify as device-local to-dos, also while no projects view is open; the provider follows Notify's reloads and leaves at unload", async context => {
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, viewer: "alice", repos: { "o/r": { pulls: [pullRequest("o/r", 7, { title: "Fix the sync", author: "bob", requested: ["alice"] })] } } });
  const notify = notifyStub();
  const { app, plugin, host, source } = await makePlugin(context, { clock, plugins: { "orbit-notify": { api: notify.api } } });
  const { REVIEW_PROVIDER_ID, NEWS_PROVIDER_ID } = source("orbit-projects/src/collab.js");
  const writes = recordAdapterWrites(app);
  await plugin.load();
  plugin.http = fake.request;
  try {
    plugin.start();
    assert.ok(notify.provided.has(REVIEW_PROVIDER_ID));
    assert.ok(notify.provided.has(NEWS_PROVIDER_ID));
    const provider = notify.provided.get(REVIEW_PROVIDER_ID);
    let told = 0;
    provider.onChange(() => { told++; });
    await host.clock.advance(0);
    const [row] = provider.list();
    assert.deepEqual({ id: row.id, section: row.section, category: row.category, sender: row.sender }, { id: "o/r#7", section: "todo", category: "review-request", sender: "bob" });
    assert.match(row.title, /^o\/r#7 Fix the sync$/);
    assert.ok(told >= 1);
    assert.equal(fake.count(entry => entry.path === "/search/issues"), 1);
    assert.ok(writes.every(entry => entry.path.startsWith(".obsidian/plugins/orbit-projects/")), "the rows stay in this device's plugin folder");
    assert.ok(app.vault.getFiles().every(file => !host.disk.text(file.path).includes("Fix the sync")), "no vault note holds the title");
    const reloaded = notifyStub();
    app.plugins.plugins["orbit-notify"] = { api: reloaded.api };
    app.workspace.trigger("orbit-notify:changed");
    assert.ok(reloaded.provided.has(REVIEW_PROVIDER_ID), "a reloaded Notify gets the provider again");
  } finally {
    plugin.unload();
  }
  assert.ok(app.plugins.plugins["orbit-notify"].api !== notify.api);
});

test("the rows Projects provides pass Orbit Notify's own row check: Notify keeps each review request with its sender, and drops them when Projects unloads", async context => {
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, viewer: "alice", repos: { "o/r": { pulls: [pullRequest("o/r", 7, { title: "Fix the sync", author: "Bob-Smith", requested: ["alice"] })] } } });
  const { app, plugin, host, source, t } = await makePlugin(context, { clock });
  const { ProvidedRows } = source("orbit-notify/src/providers.js");
  const { REVIEW_PROVIDER_ID } = source("orbit-projects/src/collab.js");
  const rows = new ProvidedRows({ rowIdOf: (actor, provider, key) => `${actor}|${provider}|${key}` });
  app.plugins.plugins["orbit-notify"] = { api: { provide: (id, provider) => rows.provide(id, provider), withdraw: id => rows.withdraw(id) } };
  await plugin.load();
  plugin.http = fake.request;
  try {
    plugin.start();
    await host.clock.advance(0);
    const { todo, activity } = rows.rows("alice");
    assert.deepEqual(todo.map(row => ({ provider: row.provider, targetId: row.targetId, category: row.category, sender: row.sender, reason: row.reason })),
      [{ provider: REVIEW_PROVIDER_ID, targetId: "o/r#7", category: "review-request", sender: "bob-smith", reason: t("@{author} asks for your review.", { author: "Bob-Smith" }) }]);
    assert.equal(todo[0].title, "o/r#7 Fix the sync");
    assert.ok(Number.isSafeInteger(todo[0].at) && todo[0].at > 0);
    assert.deepEqual(activity, []);
  } finally {
    plugin.unload();
  }
  assert.deepEqual(rows.rows("alice"), { todo: [], activity: [] });
});

test("preload at idle reads the project this device's view showed last before the lastProject that the installed build kept", async context => {
  const bindings = JSON.stringify({ schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" }, docs: { name: "Docs", folder: "Projects/Docs", repo: "o/docs" } } });
  const { app, plugin } = await makePlugin(context, {
    files: { "Tools/obsidian/projects.json": bindings, "Projects/Docs/README.md": "# Docs\n" },
    data: { source: "token", lastProject: "demo" },
    localStorage: { "orbit-projects-view:alice": JSON.stringify({ v: 1, project: "docs" }) },
  });
  await plugin.load();
  const preloaded = [];
  plugin.dataLayer = { preload: async repos => { preloaded.push(repos); }, dispose: async () => {} };
  try {
    await plugin.preload();
    app.saveLocalStorage("orbit-projects-view:alice", null);
    await plugin.preload();
    assert.deepEqual(preloaded, [["o/docs"], ["o/r"]]);
  } finally {
    plugin.unload();
  }
});

test("the language follows the suite's resolver: Orbit Identity's choice first, else Obsidian's language, and a changed choice applies at the next string", async context => {
  const { app, host, source, t } = await makePlugin(context);
  const catalog = source("orbit-projects/src/catalog.js");
  app.plugins.plugins["orbit-identity"].settings = { language: "zh-CN" };
  assert.equal(catalog.resolveLanguage(app), "zh-CN");
  catalog.initI18n(app);
  assert.equal(t("Open Orbit Projects"), "打开 Orbit 项目");
  app.plugins.plugins["orbit-identity"].settings.language = "en";
  assert.equal(t("Open Orbit Projects"), "Open Orbit Projects");
  delete app.plugins.plugins["orbit-identity"];
  host.obsidian.getLanguage = () => "zh";
  assert.equal(catalog.resolveLanguage(app), "zh-CN");
});

test("the review inbox asks GitHub at most once every five minutes, only while Obsidian has focus, and at once when forced", async context => {
  const clock = createClock({ now: 1_000_000 });
  const { app, source } = await device(context, { clock });
  const { createCollab, REVIEW_POLL_INTERVAL_MS } = source("orbit-projects/src/collab.js");
  let focused = true, asked = 0;
  const data = { reviewRequests: async () => { asked++; return []; }, inbox: () => null, account: () => "", viewer: () => "" };
  const plugin = { active: true, app, data, logger: null, connected: () => true, projects: () => [{ repo: "o/r" }] };
  const collab = createCollab({ plugin, focused: () => focused });
  context.after(() => collab.dispose());
  await collab.poll();
  assert.equal(asked, 1);
  await clock.advance(REVIEW_POLL_INTERVAL_MS - 1);
  await collab.poll();
  assert.equal(asked, 1);
  await clock.advance(1);
  focused = false;
  await collab.poll();
  assert.equal(asked, 1, "nothing is asked while Obsidian is in the background");
  focused = true;
  await collab.poll();
  assert.equal(asked, 2);
  await collab.poll({ force: true });
  assert.equal(asked, 3);
  plugin.connected = () => false;
  await clock.advance(REVIEW_POLL_INTERVAL_MS);
  await collab.poll();
  assert.equal(asked, 3, "nothing is asked while not connected");
});

test("state-change news: a pull request of the member's that is approved, fails its checks or is merged after it was first seen becomes an activity row kept on the device", async context => {
  const clock = createClock({ now: 5_000 });
  const { app, source, t } = await device(context, { clock });
  const { createCollab } = source("orbit-projects/src/collab.js");
  let entity = { kind: "pull", repo: "o/r", number: 5, title: "Add export", author: "alice", state: "open", head: { sha: "a".repeat(40) } };
  const data = { account: () => "alice@api.github.com", viewer: () => "alice", item: () => entity, inbox: () => null };
  const plugin = { active: true, app, data, logger: null, projects: () => [{ repo: "o/r" }], openItem: () => null };
  const collab = createCollab({ plugin });
  const news = () => collab.newsRows().map(row => row.reason);
  collab.observe({ reason: "cards", keys: ["o/r#5"] });
  entity = { ...entity, review: { decision: "approved", latest: { bob: "APPROVED" } }, checks: { state: "failure", sha: "a".repeat(40) } };
  await clock.advance(1);
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  assert.deepEqual(news(), [], "a state first seen is not news");
  entity = { ...entity, review: { decision: "changes_requested", latest: { bob: "CHANGES_REQUESTED" } } };
  await clock.advance(1);
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  entity = { ...entity, checks: { state: "failure", sha: "b".repeat(40) }, head: { sha: "b".repeat(40) } };
  await clock.advance(1);
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  entity = { ...entity, state: "merged" };
  await clock.advance(1);
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  assert.deepEqual(news(), [t("Changes were requested on your pull request."), t("Checks failed on your pull request."), t("Your pull request was merged.")]);
  const row = collab.newsRows()[0];
  assert.equal(row.section, "activity");
  assert.equal(row.category, "pull-request");
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  assert.equal(collab.newsRows().length, 3, "an unchanged state adds nothing");
  collab.dispose();
  const again = createCollab({ plugin });
  assert.equal(again.newsRows().length, 3, "the rows survive a restart on this device");
  entity = { ...entity, author: "bob", number: 6, state: "merged" };
  again.observe({ reason: "items", keys: ["o/r#6"] });
  assert.equal(again.newsRows().length, 3, "other people's pull requests are not the member's news");
  await clock.advance(14 * 24 * 60 * 60 * 1000);
  assert.equal(again.newsRows().length, 1, "the merge is exactly fourteen days old");
  await clock.advance(1);
  assert.equal(again.newsRows().length, 0, "a quiet project still ages out");
  again.dispose();
  const later = createCollab({ plugin });
  assert.equal(later.newsRows().length, 0, "restarting cannot bring expired news back");
  later.dispose();
});

test("Create a task writes a neutral title and a live card link, never the GitHub title, and does not file the same item twice", async context => {
  const operations = [];
  let tasks = [];
  const request = async input => {
    operations.push(structuredClone(input));
    if (input.operation === "workspace.query") return tasks;
    if (input.operation === "task.create") { const task = { id: "t1", values: { title: input.values.title, status: "todo" }, source: { path: "Members/alice/tasks.md" } }; tasks = [task]; return task; }
    throw new Error("unexpected");
  };
  const { plugin, host, t } = await makePlugin(context, { identity: { request } });
  await plugin.load();
  try {
    const project = plugin.project("demo");
    const item = { repo: "o/r", number: 12, kind: "pull", title: "Secret roadmap for Q3", url: "https://github.com/o/r/pull/12" };
    await plugin.createTask(project, item);
    const created = operations.find(entry => entry.operation === "task.create");
    assert.equal(created.values.title, t("Review {ref}", { ref: "o/r#12" }));
    assert.equal(created.values.description, '[o/r#12](https://github.com/o/r/pull/12 "card")');
    assert.ok(!JSON.stringify(created).includes("Secret roadmap"), "the GitHub title never reaches the vault");
    const before = operations.filter(entry => entry.operation === "task.create").length;
    await plugin.createTask(project, item);
    assert.equal(operations.filter(entry => entry.operation === "task.create").length, before, "a second click finds the task instead of filing another");
    assert.match(host.notices.at(-1).messageEl.textContent, new RegExp(t("A task for this item already exists.").replace(/[.]/g, "\\.")));
    const issueTitle = t("Follow up {ref}", { ref: "o/r#13" });
    tasks = [];
    await plugin.createTask(project, { number: 13, kind: "issue", url: "https://github.com/o/r/issues/13" });
    assert.equal(operations.at(-1).values.title, issueTitle);
  } finally {
    plugin.unload();
  }
});

test("linked notes distinguish GitHub, Enterprise origins and unrelated services even in one folder", async context => {
  const { app, source } = await device(context, { files: {
    "Docs/Public.md": "https://github.com/o/r/issues/1",
    "Docs/Alias.md": "http://www.github.com/O/R/pull/1/files",
    "Docs/Enterprise.md": "https://git.example.org:8443/o/r/pull/1",
    "Docs/Other.md": "https://git.example.org/o/r/issues/1",
    "Docs/Unrelated.md": "https://other.example.org/o/r/issues/1",
  } });
  const plugin = { app, settings: { apiBase: "https://api.github.com" } };
  const { createLinks } = source("orbit-core/projects/smart-bind.js");
  const links = createLinks({ plugin });
  const project = { folder: "Docs", repo: "o/r" };
  const paths = async item => (await links.notesFor(project, item)).map(row => row.path);
  assert.deepEqual(await paths({ url: "https://github.com/o/r/issues/1" }), ["Docs/Alias.md", "Docs/Public.md"]);
  plugin.settings.apiBase = "https://git.example.org:8443/api/v3";
  assert.deepEqual(await paths({ number: 1 }), ["Docs/Enterprise.md"]);
  assert.deepEqual(await paths({ url: "https://git.example.org:8443/o/r/pull/1" }), ["Docs/Enterprise.md"]);
});

test("linked tasks match the item's reference exactly, and linked notes come from the project folder, read again only when a note changed", async context => {
  const records = [
    { id: "a", values: { title: "Review o/r#12", status: "todo" }, source: { path: "M/a.md" } },
    { id: "b", values: { title: "Review o/r#123", status: "todo" }, source: { path: "M/b.md" } },
  ];
  const { app, source } = await device(context, { files: {
    "Projects/Demo/notes.md": "See https://github.com/o/r/pull/12 for the change.",
    "Projects/Demo/other.md": "Unrelated https://github.com/o/r/pull/123",
    "Projects/Demo/issue-link.md": "Also https://github.com/O/R/issues/12/files",
    "Elsewhere/n.md": "https://github.com/o/r/pull/12",
  }, fileStats: new Map([
    ["Projects/Demo/notes.md", { mtime: 1, size: 10 }],
    ["Projects/Demo/other.md", { mtime: 1, size: 10 }],
    ["Projects/Demo/issue-link.md", { mtime: 1, size: 10 }],
  ]) });
  let reads = 0;
  const cachedRead = app.vault.cachedRead.bind(app.vault);
  app.vault.cachedRead = async file => { reads++; return cachedRead(file); };
  const plugin = { app, identityPending: () => false, identity: () => ({ request: async () => records }), canCreateTask: () => true };
  const { createLinks } = source("orbit-core/projects/smart-bind.js");
  const links = createLinks({ plugin });
  const tasks = await links.tasksFor("o/r", 12);
  assert.deepEqual(tasks.map(task => task.id), ["a"]);
  const project = { folder: "Projects/Demo", repo: "o/r" };
  const notes = await links.notesFor(project, { url: "https://github.com/o/r/pull/12" });
  assert.deepEqual(notes.map(note => note.path).sort(), ["Projects/Demo/issue-link.md", "Projects/Demo/notes.md"]);
  const first = reads;
  await links.notesFor(project, { url: "https://github.com/o/r/pull/12" });
  assert.equal(reads, first, "unchanged notes are not read again");
});

test("one-step actions ask before anything is sent: Cancel sends nothing, Confirm sends one lookup and one mutation, then the item and its list load again", async context => {
  const { plugin, host } = await makePlugin(context);
  await plugin.load();
  const queries = [], loads = [];
  const gh = {
    graphql: async (query, variables) => {
      queries.push({ query, variables });
      if (query.startsWith("query")) return { data: { viewer: { id: "V1", login: "alice" }, repository: { issueOrPullRequest: { __typename: "PullRequest", id: "PR1", state: "OPEN", isDraft: true } } }, errors: [] };
      return { data: { markPullRequestReadyForReview: { clientMutationId: null } }, errors: [] };
    },
  };
  plugin.dataLayer = {
    item: () => ({ kind: "pull", repo: "o/r", number: 4 }),
    client: async () => gh,
    list: () => ({ items: [] }),
    loadList: async (query, options) => { loads.push({ what: "list", query, options }); },
    loadDetail: async (query, options) => { loads.push({ what: "detail", query, options }); },
    dispose: async () => {},
  };
  try {
    const project = plugin.project("demo");
    const cancelled = plugin.runAction(project, 4, "ready");
    await host.clock.advance(0);
    [...host.modals].at(-1).contentEl.querySelector('[data-action="cancel"]').click();
    assert.equal(await cancelled, false);
    assert.equal(queries.length, 0);
    const confirmed = plugin.runAction(project, 4, "ready");
    await host.clock.advance(0);
    [...host.modals].at(-1).contentEl.querySelector('[data-action="confirm"]').click();
    assert.equal(await confirmed, true);
    assert.equal(queries.length, 2);
    assert.deepEqual(queries[1].variables, { id: "PR1" });
    assert.match(queries[1].query, /markPullRequestReadyForReview/);
    assert.deepEqual(loads.map(({ what, options = {} }) => [what, options.fresh === true, options.background === true]), [
      ["list", true, true], ["detail", false, false],
    ]);
    await assert.rejects(() => plugin.runAction(project, 4, "request-review", { logins: ["bad login\n"] }), /review/i);
  } finally {
    plugin.unload();
  }
});

test("after the member's own comment, the item and its open list are fetched again, the list without its stored validators", async context => {
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, viewer: "alice", repos: { "o/r": { pulls: [pullRequest("o/r", 9, { author: "bob" })] } } });
  const { plugin, host } = await makePlugin(context, { clock });
  await plugin.load();
  plugin.http = fake.request;
  try {
    await plugin.data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
    fake.reset();
    await plugin.postToGitHub(plugin.project("demo"), 9, { action: "comment", body: "Looks good" });
    await host.clock.advance(0);
    const listCalls = fake.log.filter(entry => entry.method === "GET" && /\/pulls$/.test(entry.path) && !/\/\d+\//.test(entry.path));
    assert.ok(listCalls.length >= 1);
    assert.ok(listCalls.every(entry => !entry.conditional), "the refetch after one's own action does not trust the stored ETag");
    await host.clock.advance(0);
    assert.ok(fake.log.some(entry => /\/(?:pulls|issues)\/9$/.test(entry.path)), "the item loads again");
  } finally {
    plugin.unload();
  }
});

test("the repository's default branch state loads with conditional requests, answers synchronously afterwards and survives a restart on this device", async context => {
  const clock = createClock({ now: 10_000 });
  const { app, source } = await device(context, { clock });
  const { createRepoStates } = source("orbit-core/projects/engine.js");
  const sha = "c".repeat(40);
  const calls = [];
  const answers = {
    "/repos/o/r": { default_branch: "main", private: true, pushed_at: "2026-11-20T00:00:00Z" },
    "/repos/o/r/branches/main": { commit: { sha, commit: { committer: { date: "2026-11-20T00:00:00Z" } } } },
    [`/repos/o/r/commits/${sha}/check-runs`]: { check_runs: [{ id: 1, name: "ci", status: "completed", conclusion: "failure" }, { id: 2, name: "lint", status: "completed", conclusion: "success" }] },
    [`/repos/o/r/commits/${sha}/status`]: { statuses: [] },
  };
  const gh = {
    url: (p, query = {}) => `${BASE}${p}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`,
    repoPath: repo => `/repos/${repo}`,
    conditional: async (url, { etag }) => {
      const pathname = new URL(url).pathname;
      calls.push({ pathname, etag });
      if (etag) return { status: 304, body: null, etag };
      return { status: 200, body: answers[pathname], etag: `"${pathname}"` };
    },
  };
  const events = [];
  const data = { account: () => "alice@api.github.com", client: async () => gh, status: () => ({ offline: false, rate: { core: { remaining: 4000 } } }) };
  const plugin = { app, data, changed: (reason, keys) => events.push({ reason, keys }) };
  const states = createRepoStates({ plugin });
  assert.equal(states.get("o/r"), null);
  const state = await states.load("o/r");
  assert.equal(state.defaultBranch, "main");
  assert.equal(state.head.sha, sha);
  assert.equal(state.head.checks.state, "failure");
  assert.deepEqual(events, [{ reason: "repos", keys: ["o/r"] }]);
  assert.equal(calls.length, 4);
  await clock.advance(60_000);
  await states.load("o/r");
  assert.equal(calls.length, 8);
  assert.ok(calls.slice(4).every(call => call.etag), "the second load is conditional throughout");
  assert.equal(events.length, 1, "an unchanged answer announces nothing");
  states.dispose();
  const restarted = createRepoStates({ plugin });
  assert.equal(restarted.get("o/r")?.head?.checks?.state, "failure");
  data.client = async () => { throw Object.assign(new Error("Offline"), { code: "offline" }); };
  await assert.rejects(restarted.load("o/r", { background: true }), { code: "offline" });
  assert.equal(restarted.get("o/r")?.head?.checks?.state, "failure", "a load that GitHub does not answer leaves the stored state");
});

test("a stored expected login with characters outside GitHub's login syntax is dropped", async context => {
  const { source } = await device(context);
  const settings = source("orbit-projects/src/settings.js");
  assert.equal(settings.parseDevicePrefs(JSON.stringify({ expectedLogin: "x\nhost=evil.example" })).expectedLogin, undefined);
  assert.equal(settings.parseDevicePrefs(JSON.stringify({ expectedLogin: "Alice-Work" })).expectedLogin, "alice-work");
});

test("saving a binding keeps a binding that arrived while the dialog was open, and removing one asks first", async context => {
  const { app, plugin, host, source } = await makePlugin(context);
  const settings = source("orbit-projects/src/settings.js");
  await plugin.load();
  try {
    const modal = settings.openBindDialog(plugin, { folder: "Projects/Demo2" });
    const repo = modal.contentEl.querySelector('input[data-field="repo"]');
    repo.value = "o/second";
    repo.dispatchEvent(new host.dom.window.Event("input", { bubbles: true }));
    host.disk.outside.write("Tools/obsidian/projects.json", JSON.stringify({ schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" }, late: { name: "Late", folder: "Projects/Late", repo: "o/late" } } }));
    await plugin.loadBindings();
    modal.contentEl.querySelector('[data-action="save"]').click();
    await host.clock.advance(0);
    assert.deepEqual(plugin.projects().map(project => project.id).sort(), ["demo", "demo2", "late"]);
    const edit = settings.openBindDialog(plugin, { existing: plugin.project("late") });
    edit.contentEl.querySelector('[data-action="delete"]').click();
    await host.clock.advance(0);
    host.dom.document.querySelector('.orbit-ui-confirm [data-action="cancel"]').click();
    await host.clock.advance(0);
    assert.ok(plugin.project("late"), "cancelling keeps the binding");
    edit.contentEl.querySelector('[data-action="delete"]').click();
    await host.clock.advance(0);
    host.dom.document.querySelector('.orbit-ui-confirm [data-action="confirm"]').click();
    await host.clock.advance(0);
    assert.equal(plugin.project("late"), null);
    assert.ok(plugin.project("demo2"));
  } finally {
    plugin.unload();
  }
});

test("api.remoteHead answers Orbit Sync through the plugin's API and stays null while not connected", async context => {
  const { plugin } = await makePlugin(context, { token: false, data: {} });
  await plugin.load();
  try {
    assert.equal(typeof plugin.api.remoteHead, "function");
    assert.equal(await plugin.api.remoteHead({ repo: "o/r", branch: "main" }), null);
  } finally {
    plugin.unload();
  }
});

test("the installer copies only the three built files and enables nothing", () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-projects-install-"));
  try {
    fs.mkdirSync(path.join(vault, ".obsidian", "plugins"), { recursive: true });
    fs.writeFileSync(path.join(vault, ".obsidian", "community-plugins.json"), "[]");
    fs.writeFileSync(path.join(vault, "Note.md"), "# Note\n");
    execFileSync("bash", [path.join(PLUGIN_ROOT, "install.sh"), vault], { stdio: "pipe" });
    assert.deepEqual(fs.readdirSync(path.join(vault, ".obsidian", "plugins", "orbit-projects")).sort(), ["main.js", "manifest.json", "styles.css"]);
    assert.equal(fs.readFileSync(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"), "[]");
    assert.equal(fs.readFileSync(path.join(vault, "Note.md"), "utf8"), "# Note\n");
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
  }
});

test("the settings tab shows the connected account as a chip and asks before a project's binding is removed", async context => {
  const clock = createClock();
  const fake = createFakeGitHub({ now: clock.now, viewer: "alice" });
  const { plugin, host } = await makePlugin(context, { clock });
  await plugin.load();
  plugin.http = fake.request;
  try {
    await plugin.client();
    const tab = plugin.settingTab;
    tab.display();
    const account = tab.containerEl.querySelector('[data-role="account"]');
    assert.equal(account?.textContent, "@alice");
    tab.containerEl.querySelector('[data-action="remove"]').click();
    await host.clock.advance(0);
    [...host.modals].at(-1).contentEl.querySelector('[data-action="cancel"]').click();
    await host.clock.advance(0);
    assert.ok(plugin.project("demo"), "cancelling keeps the binding");
  } finally {
    plugin.unload();
  }
});
