import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createMockApp, installObsidianMock, obsidianState, recordAdapterWrites, PLUGIN_ROOT } from "./helpers/mock-env.mjs";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const OrbitProjectsPlugin = require("../src/plugin.js");
const auth = require("../src/auth.js");
const settings = require("../src/settings.js");
const catalog = require("../src/catalog.js");
const { createCollab, REVIEW_PROVIDER_ID, NEWS_PROVIDER_ID, REVIEW_POLL_INTERVAL_MS } = require("../src/collab.js");
const { createRepoStates } = require("../../orbit-core/projects/engine.js");
const { createLinks } = require("../../orbit-core/projects/smart-bind.js");
const { startupScheduler } = require("../../orbit-core/runtime/startup.js");
const { t } = require("../../orbit-core/runtime/i18n.js");

const BASE = "https://api.github.com";
const MANIFEST = { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.1.0" };
const BINDINGS = JSON.stringify({ schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" } } });
const turn = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(check, turns = 200) {
  for (let i = 0; i < turns; i++) {
    const value = check();
    if (value) return value;
    await turn();
  }
  return check();
}

function identityApi(actor = "alice", extra = {}) {
  return { version: 1, getActor: () => actor, isAdmin: () => true, access: { can: () => ({ ok: true, enforced: true, owners: [actor] }) }, ...extra };
}

function jsonLocalStorage(app) {
  const stored = new Map();
  app.saveLocalStorage = (key, value) => { if (value === null || value === undefined) stored.delete(key); else stored.set(key, JSON.stringify(value)); };
  app.loadLocalStorage = key => (stored.has(key) ? JSON.parse(stored.get(key)) : null);
  return app;
}

function makePlugin({ files = {}, plugins = {}, enabledPlugins = [], data = null, localStorage = {}, actor = "alice", identity = true, token = true } = {}) {
  const app = createMockApp({
    files: { "Tools/obsidian/projects.json": BINDINGS, "Projects/Demo/README.md": "# Demo\n", ...files },
    plugins: identity ? { "orbit-identity": { api: identityApi(actor, typeof identity === "object" ? identity : {}) }, ...plugins } : plugins,
    enabledPlugins: identity ? ["orbit-identity", ...enabledPlugins] : enabledPlugins,
    data: data ?? (token ? { source: "token" } : null),
    localStorage,
  });
  if (token) app.secretStorage.setSecret(auth.secretKeyFor(actor), JSON.stringify({ base: BASE, token: `ghp_token_of_${actor}` }));
  const plugin = new OrbitProjectsPlugin(app, { ...MANIFEST });
  return { app, plugin };
}

async function loadedPlugin(options = {}) {
  const made = makePlugin(options);
  await made.plugin.onload();
  if (options.fake) made.plugin.http = options.fake.request;
  return made;
}

function notifyStub() {
  const provided = new Map(), withdrawn = [];
  const api = { provide: (id, provider) => { provided.set(id, provider); return () => provided.delete(id); }, withdraw: id => { withdrawn.push(id); provided.delete(id); } };
  return { api, provided, withdrawn };
}

function changedEvents(app) {
  const events = [];
  app.workspace.on("orbit-projects:changed", detail => events.push(detail));
  return events;
}

test("the ribbon button is registered before onload awaits anything, as orbit-projects:Orbit Projects with the folder-git-2 icon and a localized tooltip", async () => {
  const { app, plugin } = makePlugin();
  let release;
  plugin.loadData = () => new Promise(resolve => { release = resolve; });
  const loading = plugin.onload();
  assert.equal(app._ribbon?.length, 1, "the ribbon item exists while onload still waits for data.json");
  const [item] = app._ribbon;
  assert.equal(item.id, "orbit-projects:Orbit Projects");
  assert.equal(item.icon, "folder-git-2");
  assert.equal(item.el.getAttribute("aria-label"), t("Open Orbit Projects"));
  release({ source: "token" });
  await loading;
  plugin.onunload();
});

test("the ribbon reveals the open projects view and keeps the item it shows; only an explicit number changes it", async () => {
  const { app, plugin } = makePlugin();
  await plugin.onload();
  try {
    const shown = [];
    let revealed = 0;
    const view = { getViewType: () => "orbit-projects", show: options => shown.push(options) };
    app.workspace.getLeavesOfType = type => (type === "orbit-projects" ? [{ view }] : []);
    app.workspace.revealLeaf = async () => { revealed++; };
    app._ribbon[0].callback();
    await waitFor(() => revealed === 1);
    assert.equal(revealed, 1);
    assert.deepEqual(shown, [], "revealing the view does not close the open item");
    await plugin.open({ project: "demo" });
    await plugin.open({ project: "demo", number: 12 });
    await plugin.open({ number: null });
    assert.deepEqual(shown, [{ project: "demo" }, { project: "demo", number: 12 }, { number: null }]);
  } finally {
    plugin.onunload();
  }
});

test("onload reads data.json, projects.json and the vault markers in one batch, creates no data layer and reads no device cache", async () => {
  const { app, plugin } = makePlugin({ identity: false, token: false, files: { ".obsidian/plugins/orbit-projects/cache.json": "{\"schema\":1,\"entries\":{}}" } });
  const reads = [], exists = [];
  const adapter = app.vault.adapter;
  const read = adapter.read, has = adapter.exists;
  adapter.read = async p => { reads.push(p); return read(p); };
  adapter.exists = async p => { exists.push(p); return has(p); };
  let pending = 0, maxPending = 0, loadDataCalls = 0;
  const track = work => async (...args) => { pending++; maxPending = Math.max(maxPending, pending); try { return await work(...args); } finally { pending--; } };
  adapter.exists = track(adapter.exists);
  const loadData = plugin.loadData.bind(plugin);
  plugin.loadData = track(async () => { loadDataCalls++; return loadData(); });
  await plugin.onload();
  try {
    assert.equal(loadDataCalls, 1);
    assert.deepEqual(reads, ["Tools/obsidian/projects.json"]);
    assert.ok(maxPending > 1, "the marker probes and data.json are read together, not one after another");
    assert.equal(plugin.dataLayer, undefined, "the data layer is created at its first use");
    assert.ok(!reads.some(p => p.endsWith("cache.json")), "the installed build's cache.json is not read at start");
    assert.equal(plugin.projects().length, 1);
  } finally {
    plugin.onunload();
  }
});

test("B-projects-11: a vault with only the collaboration store and no Identity counts as a team vault and stays closed", async () => {
  const { plugin } = makePlugin({ identity: false, files: { "Collaboration/store.json": "{}" } });
  await plugin.onload();
  try {
    assert.equal(plugin.managedVault, true);
    assert.equal(plugin.isMaintainer(), false);
    assert.equal(plugin.connected(), false);
    assert.ok(plugin.identityPending());
  } finally {
    plugin.onunload();
  }
});

test("B-projects-19: when Identity could not resolve the actor, Projects names the problem instead of waiting silently", async () => {
  const { app, plugin } = makePlugin({ actor: "" });
  await plugin.onload();
  try {
    assert.equal(plugin.identityProblem(), "", "nothing is claimed before Identity's actor stage has finished");
    startupScheduler(app).signal("identity:actor");
    assert.match(plugin.identityProblem(), /user\.email|noreply/);
    let executed = "";
    app.commands = { executeCommandById: id => { executed = id; return true; } };
    assert.equal(plugin.openIdentityStatus(), true);
    assert.equal(executed, "orbit-identity:open-identity");
  } finally {
    plugin.onunload();
  }
});

test("C-projects-11: when Identity names why it has no actor, Projects shows Identity's own first problem", async () => {
  const problem = "Git's user.email is not a GitHub noreply address.";
  const { app, plugin } = makePlugin({ actor: "", identity: { problems: () => [problem, "Another problem."] } });
  await plugin.onload();
  try {
    startupScheduler(app).signal("identity:actor");
    assert.equal(plugin.identityProblem(), problem);
  } finally {
    plugin.onunload();
  }
});

test("C-cards-01: orbit-projects:changed carries a reason and keys; loading the bindings at start sends no event, a later change of the file sends one", async () => {
  const fake = createFakeGitHub({ repos: { "o/r": { pulls: [pullRequest("o/r", 3)] } } });
  const { app, plugin } = makePlugin();
  const events = changedEvents(app);
  await plugin.onload();
  plugin.http = fake.request;
  try {
    assert.deepEqual(events, [], "start announces nothing");
    await plugin.data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
    await turn();
    assert.ok(events.length > 0);
    for (const event of events) {
      assert.equal(typeof event.reason, "string");
      assert.ok(Array.isArray(event.keys));
    }
    assert.ok(events.some(event => event.reason === "lists" && event.keys.includes("o/r|pulls|open")));
    assert.ok(events.some(event => event.reason === "cards" && event.keys.includes("o/r#3")));
    events.length = 0;
    app._files.set("Tools/obsidian/projects.json", JSON.stringify({ schema: 1, projects: { other: { name: "Other", folder: "Projects/Demo", repo: "o/other" } } }));
    await plugin.loadBindings();
    assert.deepEqual(events.map(event => event.reason), ["bindings"]);
  } finally {
    plugin.onunload();
  }
});

test("P-projects-21: t() reads the language once per language event, not once per string", async () => {
  const app = createMockApp();
  let reads = 0;
  const getConfig = app.vault.getConfig;
  app.vault.getConfig = key => { if (key === "language") reads++; return getConfig(key); };
  const prev = obsidianState.language;
  const prevGet = require("obsidian").getLanguage;
  require("obsidian").getLanguage = undefined;
  try {
    obsidianState.language = "zh";
    catalog.initI18n(app);
    const after = reads;
    for (let i = 0; i < 100; i++) t("Open Orbit Projects");
    assert.equal(reads, after);
    assert.equal(t("Open Orbit Projects"), "打开 Orbit 项目");
  } finally {
    require("obsidian").getLanguage = prevGet;
    obsidianState.language = prev;
    catalog.initI18n(createMockApp());
  }
});

test("review requests reach Orbit Notify as device-local to-dos, also while no projects view is open; the provider follows Notify's reloads and leaves at unload", async () => {
  const fake = createFakeGitHub({ viewer: "alice", repos: { "o/r": { pulls: [pullRequest("o/r", 7, { title: "Fix the sync", author: "bob", requested: ["alice"] })] } } });
  const notify = notifyStub();
  const { app, plugin } = makePlugin({ plugins: { "orbit-notify": { api: notify.api } } });
  const writes = recordAdapterWrites(app);
  await plugin.onload();
  plugin.http = fake.request;
  try {
    plugin.start();
    assert.ok(notify.provided.has(REVIEW_PROVIDER_ID));
    assert.ok(notify.provided.has(NEWS_PROVIDER_ID));
    const provider = notify.provided.get(REVIEW_PROVIDER_ID);
    let told = 0;
    provider.onChange(() => { told++; });
    await waitFor(() => provider.list().length);
    const [row] = provider.list();
    assert.deepEqual({ id: row.id, section: row.section, category: row.category, sender: row.sender }, { id: "o/r#7", section: "todo", category: "review-request", sender: "bob" });
    assert.match(row.title, /^o\/r#7 Fix the sync$/);
    assert.ok(told >= 1);
    assert.equal(fake.count(entry => entry.path === "/search/issues"), 1);
    assert.ok(writes.every(entry => entry.path.startsWith(".obsidian/plugins/orbit-projects/")), "the rows stay in this device's plugin folder");
    assert.ok(!app._files.size || [...app._files.values()].every(text => !String(text).includes("Fix the sync")), "no vault note holds the title");
    const reloaded = notifyStub();
    app.plugins.plugins["orbit-notify"] = { api: reloaded.api };
    app.workspace.trigger("orbit-notify:changed");
    assert.ok(reloaded.provided.has(REVIEW_PROVIDER_ID), "a reloaded Notify gets the provider again");
  } finally {
    plugin.onunload();
  }
  assert.ok(app.plugins.plugins["orbit-notify"].api !== notify.api);
});

test("the rows Projects provides pass Orbit Notify's own row check: Notify keeps each review request with its sender, and drops them when Projects unloads", async () => {
  const { ProvidedRows } = require("../../orbit-notify/src/providers.js");
  const rows = new ProvidedRows({ rowIdOf: (actor, provider, key) => `${actor}|${provider}|${key}` });
  const notify = { api: { provide: (id, provider) => rows.provide(id, provider), withdraw: id => rows.withdraw(id) } };
  const fake = createFakeGitHub({ viewer: "alice", repos: { "o/r": { pulls: [pullRequest("o/r", 7, { title: "Fix the sync", author: "Bob-Smith", requested: ["alice"] })] } } });
  const { plugin } = makePlugin({ plugins: { "orbit-notify": notify } });
  await plugin.onload();
  plugin.http = fake.request;
  try {
    plugin.start();
    await waitFor(() => rows.rows("alice").todo.length);
    const { todo, activity } = rows.rows("alice");
    assert.deepEqual(todo.map(row => ({ provider: row.provider, targetId: row.targetId, category: row.category, sender: row.sender, reason: row.reason })),
      [{ provider: REVIEW_PROVIDER_ID, targetId: "o/r#7", category: "review-request", sender: "bob-smith", reason: t("@{author} asks for your review.", { author: "Bob-Smith" }) }]);
    assert.equal(todo[0].title, "o/r#7 Fix the sync");
    assert.ok(Number.isSafeInteger(todo[0].at) && todo[0].at > 0);
    assert.deepEqual(activity, []);
  } finally {
    plugin.onunload();
  }
  assert.deepEqual(rows.rows("alice"), { todo: [], activity: [] });
});

test("preload at idle reads the project this device's view showed last before the lastProject that the installed build kept", async () => {
  const bindings = JSON.stringify({ schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" }, docs: { name: "Docs", folder: "Projects/Docs", repo: "o/docs" } } });
  const { app, plugin } = makePlugin({
    files: { "Tools/obsidian/projects.json": bindings, "Projects/Docs/README.md": "# Docs\n" },
    data: { source: "token", lastProject: "demo" },
    localStorage: { "orbit-projects-view:alice": JSON.stringify({ v: 1, project: "docs" }) },
  });
  await plugin.onload();
  const preloaded = [];
  plugin.dataLayer = { preload: async repos => { preloaded.push(repos); }, dispose: async () => {} };
  try {
    await plugin.preload();
    app.saveLocalStorage("orbit-projects-view:alice", null);
    await plugin.preload();
    assert.deepEqual(preloaded, [["o/docs"], ["o/r"]]);
  } finally {
    plugin.onunload();
  }
});

test("the language follows the suite's resolver: Orbit Identity's choice first, else Obsidian's language, and a changed choice applies at the next string", () => {
  const previous = obsidianState.language;
  try {
    obsidianState.language = "en";
    const app = createMockApp({ plugins: { "orbit-identity": { settings: { language: "zh-CN" }, api: identityApi() } } });
    assert.equal(catalog.resolveLanguage(app), "zh-CN");
    catalog.initI18n(app);
    assert.equal(t("Open Orbit Projects"), "打开 Orbit 项目");
    app.plugins.plugins["orbit-identity"].settings.language = "en";
    assert.equal(t("Open Orbit Projects"), "Open Orbit Projects");
    obsidianState.language = "zh";
    assert.equal(catalog.resolveLanguage(createMockApp()), "zh-CN");
  } finally {
    obsidianState.language = previous;
    catalog.initI18n(createMockApp());
  }
});

test("the review inbox asks GitHub at most once every five minutes, only while Obsidian has focus, and at once when forced", async () => {
  let now = 1_000_000, focused = true, asked = 0;
  const data = { reviewRequests: async () => { asked++; return []; }, inbox: () => null, account: () => "", viewer: () => "" };
  const plugin = { active: true, app: createMockApp(), data, logger: null, connected: () => true, projects: () => [{ repo: "o/r" }] };
  const collab = createCollab({ plugin, now: () => now, focused: () => focused });
  await collab.poll();
  assert.equal(asked, 1);
  now += REVIEW_POLL_INTERVAL_MS - 1;
  await collab.poll();
  assert.equal(asked, 1);
  now += 1;
  focused = false;
  await collab.poll();
  assert.equal(asked, 1, "nothing is asked while Obsidian is in the background");
  focused = true;
  await collab.poll();
  assert.equal(asked, 2);
  await collab.poll({ force: true });
  assert.equal(asked, 3);
  plugin.connected = () => false;
  now += REVIEW_POLL_INTERVAL_MS;
  await collab.poll();
  assert.equal(asked, 3, "nothing is asked while not connected");
});

test("state-change news: a pull request of the member's that is approved, fails its checks or is merged after it was first seen becomes an activity row kept on the device", () => {
  const app = jsonLocalStorage(createMockApp());
  let entity = { kind: "pull", repo: "o/r", number: 5, title: "Add export", author: "alice", state: "open", head: { sha: "a".repeat(40) } };
  let now = 5_000;
  const data = { account: () => "alice@api.github.com", viewer: () => "alice", item: () => entity, inbox: () => null };
  const plugin = { active: true, app, data, logger: null, projects: () => [{ repo: "o/r" }], openItem: () => null };
  const collab = createCollab({ plugin, now: () => now });
  const news = () => collab.newsRows().map(row => row.reason);
  collab.observe({ reason: "cards", keys: ["o/r#5"] });
  entity = { ...entity, review: { decision: "approved", latest: { bob: "APPROVED" } }, checks: { state: "failure", sha: "a".repeat(40) } };
  now += 1;
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  assert.deepEqual(news(), [], "a state first seen is not news");
  entity = { ...entity, review: { decision: "changes_requested", latest: { bob: "CHANGES_REQUESTED" } } };
  now += 1;
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  entity = { ...entity, checks: { state: "failure", sha: "b".repeat(40) }, head: { sha: "b".repeat(40) } };
  now += 1;
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  entity = { ...entity, state: "merged" };
  now += 1;
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  assert.deepEqual(news(), [t("Changes were requested on your pull request."), t("Checks failed on your pull request."), t("Your pull request was merged.")]);
  const row = collab.newsRows()[0];
  assert.equal(row.section, "activity");
  assert.equal(row.category, "pull-request");
  collab.observe({ reason: "items", keys: ["o/r#5"] });
  assert.equal(collab.newsRows().length, 3, "an unchanged state adds nothing");
  collab.dispose();
  const again = createCollab({ plugin, now: () => now });
  assert.equal(again.newsRows().length, 3, "the rows survive a restart on this device");
  entity = { ...entity, author: "bob", number: 6, state: "merged" };
  again.observe({ reason: "items", keys: ["o/r#6"] });
  assert.equal(again.newsRows().length, 3, "other people's pull requests are not the member's news");
  now += 14 * 24 * 60 * 60 * 1000;
  assert.equal(again.newsRows().length, 1, "the merge is exactly fourteen days old");
  now += 1;
  assert.equal(again.newsRows().length, 0, "a quiet project still ages out");
  again.dispose();
  const later = createCollab({ plugin, now: () => now });
  assert.equal(later.newsRows().length, 0, "restarting cannot bring expired news back");
  later.dispose();
});

test("B-x-projects-product-05: Create a task writes a neutral title and a live card link, never the GitHub title, and does not file the same item twice", async () => {
  const operations = [];
  let tasks = [];
  const request = async input => {
    operations.push(structuredClone(input));
    if (input.operation === "workspace.query") return tasks;
    if (input.operation === "task.create") { const task = { id: "t1", values: { title: input.values.title, status: "todo" }, source: { path: "Members/alice/tasks.md" } }; tasks = [task]; return task; }
    throw new Error("unexpected");
  };
  const { plugin } = makePlugin({ identity: { request } });
  await plugin.onload();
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
    assert.match(obsidianState.notices.at(-1), new RegExp(t("A task for this item already exists.").replace(/[.]/g, "\\.")));
    const issueTitle = t("Follow up {ref}", { ref: "o/r#13" });
    tasks = [];
    await plugin.createTask(project, { number: 13, kind: "issue", url: "https://github.com/o/r/issues/13" });
    assert.equal(operations.at(-1).values.title, issueTitle);
  } finally {
    plugin.onunload();
  }
});

test("linked notes distinguish GitHub, Enterprise origins and unrelated services even in one folder", async () => {
  const app = createMockApp({ files: {
    "Docs/Public.md": "https://github.com/o/r/issues/1",
    "Docs/Alias.md": "http://www.github.com/O/R/pull/1/files",
    "Docs/Enterprise.md": "https://git.example.org:8443/o/r/pull/1",
    "Docs/Other.md": "https://git.example.org/o/r/issues/1",
    "Docs/Unrelated.md": "https://other.example.org/o/r/issues/1",
  } });
  const plugin = { app, settings: { apiBase: "https://api.github.com" } };
  const links = createLinks({ plugin });
  const project = { folder: "Docs", repo: "o/r" };
  const paths = async item => (await links.notesFor(project, item)).map(row => row.path);
  assert.deepEqual(await paths({ url: "https://github.com/o/r/issues/1" }), ["Docs/Alias.md", "Docs/Public.md"]);
  plugin.settings.apiBase = "https://git.example.org:8443/api/v3";
  assert.deepEqual(await paths({ number: 1 }), ["Docs/Enterprise.md"]);
  assert.deepEqual(await paths({ url: "https://git.example.org:8443/o/r/pull/1" }), ["Docs/Enterprise.md"]);
});

test("linked tasks match the item's reference exactly, and linked notes come from the project folder, read again only when a note changed", async () => {
  const records = [
    { id: "a", values: { title: "Review o/r#12", status: "todo" }, source: { path: "M/a.md" } },
    { id: "b", values: { title: "Review o/r#123", status: "todo" }, source: { path: "M/b.md" } },
  ];
  const app = createMockApp({ files: {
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
  const cachedRead = app.vault.cachedRead;
  app.vault.cachedRead = async file => { reads++; return cachedRead(file); };
  const plugin = { app, identityPending: () => false, identity: () => ({ request: async () => records }), canCreateTask: () => true };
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

test("one-step actions ask before anything is sent: Cancel sends nothing, Confirm sends one lookup and one mutation, then the item and its list load again", async () => {
  const { plugin } = makePlugin();
  await plugin.onload();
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
    obsidianState.openModals.length = 0;
    const cancelled = plugin.runAction(project, 4, "ready");
    await waitFor(() => obsidianState.openModals.length);
    obsidianState.openModals.at(-1).contentEl.querySelector('[data-action="cancel"]').click();
    assert.equal(await cancelled, false);
    assert.equal(queries.length, 0);
    const confirmed = plugin.runAction(project, 4, "ready");
    await waitFor(() => obsidianState.openModals.length === 2);
    obsidianState.openModals.at(-1).contentEl.querySelector('[data-action="confirm"]').click();
    assert.equal(await confirmed, true);
    assert.equal(queries.length, 2);
    assert.deepEqual(queries[1].variables, { id: "PR1" });
    assert.match(queries[1].query, /markPullRequestReadyForReview/);
    assert.deepEqual(loads.map(({ what, options = {} }) => [what, options.fresh === true, options.background === true]), [
      ["list", true, true], ["detail", false, false],
    ]);
    await assert.rejects(() => plugin.runAction(project, 4, "request-review", { logins: ["bad login\n"] }), /review/i);
  } finally {
    plugin.onunload();
  }
});

test("R9: after the member's own comment, the item and its open list are fetched again, the list without its stored validators", async () => {
  const fake = createFakeGitHub({ viewer: "alice", repos: { "o/r": { pulls: [pullRequest("o/r", 9, { author: "bob" })] } } });
  const { plugin } = await loadedPlugin({ fake });
  try {
    await plugin.data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
    fake.reset();
    await plugin.postToGitHub(plugin.project("demo"), 9, { action: "comment", body: "Looks good" });
    await waitFor(() => fake.log.some(entry => entry.path === "/repos/o/r/pulls" || /\/repositories\/\d+\/pulls/.test(entry.path)));
    const listCalls = fake.log.filter(entry => entry.method === "GET" && /\/pulls$/.test(entry.path) && !/\/\d+\//.test(entry.path));
    assert.ok(listCalls.length >= 1);
    assert.ok(listCalls.every(entry => !entry.conditional), "the refetch after one's own action does not trust the stored ETag");
    await waitFor(() => fake.log.some(entry => /\/issues\/9\/comments$/.test(entry.path) && entry.method === "GET"));
    assert.ok(fake.log.some(entry => /\/(?:pulls|issues)\/9$/.test(entry.path)), "the item loads again");
  } finally {
    plugin.onunload();
  }
});

test("the repository's default branch state loads with conditional requests, answers synchronously afterwards and survives a restart on this device", async () => {
  const app = jsonLocalStorage(createMockApp());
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
  let now = 10_000;
  const states = createRepoStates({ plugin, now: () => now });
  assert.equal(states.get("o/r"), null);
  const state = await states.load("o/r");
  assert.equal(state.defaultBranch, "main");
  assert.equal(state.head.sha, sha);
  assert.equal(state.head.checks.state, "failure");
  assert.deepEqual(events, [{ reason: "repos", keys: ["o/r"] }]);
  assert.equal(calls.length, 4);
  now += 60_000;
  await states.load("o/r");
  assert.equal(calls.length, 8);
  assert.ok(calls.slice(4).every(call => call.etag), "the second load is conditional throughout");
  assert.equal(events.length, 1, "an unchanged answer announces nothing");
  states.dispose();
  const restarted = createRepoStates({ plugin, now: () => now });
  assert.equal(restarted.get("o/r")?.head?.checks?.state, "failure");
  data.client = async () => { throw Object.assign(new Error("Offline"), { code: "offline" }); };
  await assert.rejects(restarted.load("o/r", { background: true }), { code: "offline" });
  assert.equal(restarted.get("o/r")?.head?.checks?.state, "failure", "a load that GitHub does not answer leaves the stored state");
});

test("B-projects-14: a stored expected login with characters outside GitHub's login syntax is dropped", () => {
  assert.equal(settings.parseDevicePrefs(JSON.stringify({ expectedLogin: "x\nhost=evil.example" })).expectedLogin, undefined);
  assert.equal(settings.parseDevicePrefs(JSON.stringify({ expectedLogin: "Alice-Work" })).expectedLogin, "alice-work");
});

test("B-projects-16: saving a binding keeps a binding that arrived while the dialog was open, and removing one asks first", async () => {
  const { app, plugin } = makePlugin();
  await plugin.onload();
  try {
    obsidianState.openModals.length = 0;
    const modal = settings.openBindDialog(plugin, { folder: "Projects/Demo2" });
    const repo = modal.contentEl.querySelector('input[data-field="repo"]');
    repo.value = "o/second";
    repo.dispatchEvent("input");
    app._files.set("Tools/obsidian/projects.json", JSON.stringify({ schema: 1, projects: { demo: { name: "Demo", folder: "Projects/Demo", repo: "o/r" }, late: { name: "Late", folder: "Projects/Late", repo: "o/late" } } }));
    await plugin.loadBindings();
    modal.contentEl.querySelector('[data-action="save"]').click();
    await waitFor(() => plugin.projects().length === 3);
    assert.deepEqual(plugin.projects().map(project => project.id).sort(), ["demo", "demo2", "late"]);
    obsidianState.openModals.length = 0;
    const edit = settings.openBindDialog(plugin, { existing: plugin.project("late") });
    edit.contentEl.querySelector('[data-action="delete"]').click();
    await waitFor(() => obsidianState.openModals.length === 2);
    obsidianState.openModals.at(-1).contentEl.querySelector('[data-action="cancel"]').click();
    await turn();
    assert.ok(plugin.project("late"), "cancelling keeps the binding");
    edit.contentEl.querySelector('[data-action="delete"]').click();
    await waitFor(() => obsidianState.openModals.length === 3);
    obsidianState.openModals.at(-1).contentEl.querySelector('[data-action="confirm"]').click();
    await waitFor(() => !plugin.project("late"));
    assert.equal(plugin.project("late"), null);
    assert.ok(plugin.project("demo2"));
  } finally {
    plugin.onunload();
  }
});

test("api.remoteHead answers Orbit Sync through the plugin's API and stays null while not connected", async () => {
  const { plugin } = makePlugin({ token: false, data: {} });
  await plugin.onload();
  try {
    assert.equal(typeof plugin.api.remoteHead, "function");
    assert.equal(await plugin.api.remoteHead({ repo: "o/r", branch: "main" }), null);
  } finally {
    plugin.onunload();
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

test("the settings tab shows the connected account as a chip and asks before a project's binding is removed", async () => {
  const fake = createFakeGitHub({ viewer: "alice" });
  const { plugin } = await loadedPlugin({ fake });
  try {
    await plugin.client();
    const tab = plugin._settingTab;
    tab.display();
    const account = tab.containerEl.querySelector('[data-role="account"]');
    assert.equal(account?.textContent, "@alice");
    obsidianState.openModals.length = 0;
    tab.containerEl.querySelector('[data-action="remove"]').click();
    await waitFor(() => obsidianState.openModals.length === 1);
    obsidianState.openModals.at(-1).contentEl.querySelector('[data-action="cancel"]').click();
    await turn();
    assert.ok(plugin.project("demo"), "cancelling keeps the binding");
  } finally {
    plugin.onunload();
  }
});
