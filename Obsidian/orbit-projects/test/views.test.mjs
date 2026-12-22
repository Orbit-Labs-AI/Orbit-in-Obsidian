import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createViewEnv, mountView, shownRows, click, menus } from "./helpers/view-env.mjs";
import { pullRequest, issue } from "./helpers/fake-github.mjs";
import { obsidianState } from "./helpers/mock-env.mjs";

const require = createRequire(import.meta.url);
const { LIST_POLL_INTERVAL_MS } = require("../src/workspace-view.js");
const { LIST_PAGE_ROWS } = require("../src/list-view.js");
const { startupScheduler } = require("../../orbit-core/runtime/startup.js");
const { teamFileUnavailable } = require("../../orbit-collab-core/team-file.js");

const turn = () => new Promise(resolve => setImmediate(resolve));
async function frames(h, count = 8) {
  for (let index = 0; index < count; index++) {
    await turn();
    h.env.tasks();
    h.env.frame();
  }
}
async function until(h, check, rounds = 80) {
  for (let index = 0; index < rounds; index++) {
    const value = check();
    if (value) return value;
    await frames(h, 1);
  }
  return check();
}
const listRequests = fake => fake.log.filter(entry => entry.method === "GET" && /^\/repos\/o\/r\/(pulls|issues)$/.test(entry.path));
const listSurface = (h, tab = h.view.view.tab) => h.view.bodyEl.querySelector(`.orbit-projects-list[data-list="${tab}"]`);
const numbers = h => shownRows(h.view).map(row => row.dataset.number);
const itemOf = h => h.view.bodyEl.querySelector(".orbit-projects-item");
const commentOf = (id, login, text) => ({ id, body: text, body_html: `<p>${text}</p>`, user: { login, type: "User" }, created_at: "2026-11-02T10:00:00Z", updated_at: "2026-11-02T10:00:00Z", html_url: `https://github.com/o/r/issues/3#issuecomment-${id}` });
const typeInto = (h, input, text) => { input.value = text; input.dispatchEvent(h.env.event("input")); };

test("B-projects-03: after connecting from the connect card the list loads by itself, without a refresh call", async () => {
  const pulls = [pullRequest("o/r", 3, { requested: ["alice"] }), pullRequest("o/r", 2)];
  const h = await createViewEnv({ repos: { "o/r": { pulls } }, connected: false });
  try {
    assert.ok(h.view.bodyEl.querySelector('[data-action="connect-auto"]'), "the connect card shows while nothing is connected");
    assert.equal(listRequests(h.fake).length, 0);
    await h.plugin.connect({ source: "token", token: "ghp_token_of_alice" });
    await h.settle();
    assert.ok(listRequests(h.fake).length >= 1, "connecting starts the list load");
    assert.deepEqual(numbers(h), ["3"]);
    assert.equal(listSurface(h).dataset.loadPhase, "ready");
    assert.deepEqual(h.env.errors, []);
  } finally {
    await h.close();
  }
});

test("B-projects-03: when Identity names the member after the view opened, the list loads by itself", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 5, { author: "alice" })] } }, actor: "" });
  try {
    assert.match(h.view.bodyEl.textContent, /Waiting for Orbit Identity/);
    assert.equal(h.view.headerEl.querySelector('[data-action="refresh"]').dataset.state, "waiting");
    assert.equal(listRequests(h.fake).length, 0);
    h.identity.actor = "alice";
    h.app.workspace.trigger("orbit-identity:changed");
    await h.settle();
    assert.ok(listRequests(h.fake).length >= 1, "the list loads once Identity names the member");
    assert.deepEqual(numbers(h), ["5"]);
  } finally {
    await h.close();
  }
});

test("B-projects-19: when Identity cannot name the member, the view says why and offers Identity's status", async () => {
  const h = await createViewEnv({ actor: "" });
  try {
    startupScheduler(h.app).signal("identity:actor");
    h.app.workspace.trigger("orbit-projects:changed", { reason: "identity", keys: [] });
    await h.settle();
    assert.match(h.view.bodyEl.textContent, /user\.email/);
    assert.ok(h.view.bodyEl.querySelector('[data-action="identity-status"]'));
  } finally {
    await h.close();
  }
});

test("B-x-projects-product-02: a connection that fails shows the problem with Retry and Connect, never a lasting Loading", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 1, { author: "alice" })] } }, open: false });
  try {
    h.app._secrets.clear();
    h.view.onOpen();
    await h.settle();
    const list = listSurface(h);
    assert.equal(list.dataset.loadPhase, "error");
    assert.equal(list.getAttribute("aria-busy"), null);
    assert.equal(list.querySelector(".orbit-ui-skeleton"), null);
    assert.ok(list.querySelector('[data-action="retry"]'));
    assert.ok(list.querySelector('[data-action="connect"]'));
    assert.doesNotMatch(list.textContent, /Loading/);
    assert.equal(listRequests(h.fake).length, 0);
  } finally {
    await h.close();
  }
});

test("the first load shows the kit's skeleton with aria-busy only while nothing is stored, then the rows", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 7, { author: "alice" })] } }, open: false });
  const release = h.fake.hold(entry => entry.path === "/repos/o/r/pulls");
  try {
    h.view.onOpen();
    await frames(h);
    const list = listSurface(h);
    assert.equal(list.dataset.loadPhase, "loading");
    assert.equal(list.getAttribute("aria-busy"), "true");
    assert.ok(list.querySelector(".orbit-ui-skeleton"));
    assert.equal(shownRows(h.view).length, 0);
    release();
    await h.settle();
    assert.equal(list.dataset.loadPhase, "ready");
    assert.equal(list.getAttribute("aria-busy"), null);
    assert.equal(list.querySelector(".orbit-ui-skeleton"), null);
    assert.deepEqual(numbers(h), ["7"]);
  } finally {
    release();
    await h.close();
  }
});

test("a view that opens on a list this session already loaded paints its rows in the opening call, before any request answers", async () => {
  const pulls = Array.from({ length: 5 }, (_, index) => pullRequest("o/r", 10 + index, { author: "alice" }));
  const h = await createViewEnv({ repos: { "o/r": { pulls } } });
  let release = () => null;
  try {
    assert.equal(shownRows(h.view).length, 5);
    await h.view.onClose();
    release = h.fake.hold(() => true);
    const second = await mountView({ app: h.app, plugin: h.plugin, fake: h.fake, env: h.env, open: false });
    second.view.onOpen();
    assert.equal(shownRows(second.view).length, 5, "the stored rows are drawn synchronously");
    assert.equal(second.view.bodyEl.querySelector(".orbit-ui-skeleton"), null, "no skeleton over stored rows");
    release();
    await second.settle();
    await second.view.onClose();
  } finally {
    release();
    await h.close();
  }
});

test("P-projects-05: rows of the first page show while later pages still load, with the skeleton below them", async () => {
  const pulls = Array.from({ length: 140 }, (_, index) => pullRequest("o/r", 1000 - index, { author: "alice" }));
  const h = await createViewEnv({ repos: { "o/r": { pulls } }, open: false });
  const release = h.fake.hold(entry => entry.path.endsWith("/pulls") && entry.page === 2);
  try {
    h.view.onOpen();
    await until(h, () => shownRows(h.view).length >= LIST_PAGE_ROWS);
    assert.equal(shownRows(h.view).length, LIST_PAGE_ROWS, "the first window of page 1 is drawn");
    assert.equal(listSurface(h).dataset.loadPhase, "loading");
    assert.ok(listSurface(h).querySelector(".orbit-ui-skeleton"), "the rest of the list keeps its skeleton");
    release();
    await h.settle();
    assert.equal(listSurface(h).dataset.loadPhase, "ready");
    assert.equal(h.view.headerEl.querySelector('[data-tab="pulls"] .orbit-ui-count').textContent, "140");
  } finally {
    release();
    await h.close();
  }
});

test("B-projects-10: a load that lands while the member types keeps the same filter field, its focus and its text", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 1, { author: "alice", title: "Calendar sync" })] } }, open: false });
  const release = h.fake.hold(entry => entry.path === "/repos/o/r/pulls");
  try {
    h.view.onOpen();
    await frames(h);
    const input = h.view.headerEl.querySelector('input[data-field="filter"]');
    input.focus();
    input.dispatchEvent(h.env.event("compositionstart"));
    typeInto(h, input, "日历");
    release();
    await h.settle();
    assert.ok(h.view.headerEl.querySelector('input[data-field="filter"]') === input);
    assert.ok(h.env.doc.activeElement === input);
    assert.equal(input.value, "日历");
  } finally {
    release();
    await h.close();
  }
});

test("R-projects-34: a refresh that changes nothing sends conditional requests and keeps every row element and the tab control", async () => {
  const pulls = Array.from({ length: 4 }, (_, index) => pullRequest("o/r", 20 + index, { author: "alice" }));
  const h = await createViewEnv({ repos: { "o/r": { pulls } } });
  try {
    const rows = shownRows(h.view), tabs = h.view.headerEl.querySelector('[data-group="tab"]');
    h.fake.reset();
    await h.view.refresh(true);
    await h.settle();
    const pages = h.fake.log.filter(entry => entry.path === "/repos/o/r/pulls");
    assert.ok(pages.length >= 1 && pages.every(entry => entry.conditional && entry.status === 304), JSON.stringify(pages));
    assert.equal(h.fake.log.filter(entry => entry.path === "/user").length, 0, "refresh does not check the account again");
    const after = shownRows(h.view);
    assert.equal(after.length, rows.length);
    after.forEach((row, index) => assert.ok(row === rows[index]));
    assert.ok(h.view.headerEl.querySelector('[data-group="tab"]') === tabs);
  } finally {
    await h.close();
  }
});

test("a Projects tab moved out of a closing window keeps its filter and polls on the destination clock", async t => {
  const old = await createViewEnv({ open: false, repos: { "o/r": { pulls: [pullRequest("o/r", 1, { author: "alice" })] } } });
  const next = await mountView({ app: old.app, plugin: old.plugin, fake: old.fake, open: false });
  t.after(async () => { if (!old.view.closed) await old.view.onClose(); await next.close(); });
  let move, rebuilt;
  const leaf = old.view.leaf;
  old.view.containerEl.onWindowMigrated = fn => { move = fn; return () => { move = null; }; };
  leaf.view = old.view;
  leaf.rebuildView = () => (rebuilt = (async () => {
    const state = old.view.getState(), transient = old.view.getEphemeralState?.();
    await old.view.onClose();
    leaf.view = next.view;
    next.view.leaf = leaf;
    next.view.onOpen();
    await next.view.setState(state, {});
    next.view.setEphemeralState?.(transient);
    await next.settle();
  })());
  old.view.onOpen();
  await old.settle();
  typeInto(old, old.view.search.input, "alice");
  old.view.containerEl.ownerDocument = next.env.doc;
  move?.(next.env.win);
  await rebuilt;
  assert.ok(leaf.view === next.view, "the tab was rebuilt in the new window");
  assert.equal(next.view.view.filter, "alice");
  assert.equal(next.view.search.input.value, "alice");
  assert.ok(!move, "the old window is no longer watched");
  next.fake.reset();
  for (let i = 0; i < 10; i++) { next.env.advance(LIST_POLL_INTERVAL_MS); await next.settle(); }
  assert.equal(listRequests(next.fake).length, 10);
});

test("an unreadable binding hides the item and restores its draft only if the same repository returns", async t => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 3, { author: "alice" })] } } });
  t.after(() => h.close());
  const item = await openItem(h, 3);
  typeInto(h, item.querySelector('textarea[data-field="body"]'), "Unfinished review");
  const bindings = await h.plugin.readBindingsText();
  const reload = async text => {
    h.plugin.readBindingsText = async () => {
      if (!text) throw Object.assign(new Error("Waiting for verification"), { code: "NOT_READY" });
      return text;
    };
    await h.plugin.loadBindings();
    await h.settle();
  };
  const before = obsidianState.notices.length;
  await reload();
  assert.equal(h.view.mode(), "none");
  assert.ok(!h.view.item);
  assert.match(h.view.bannersEl.textContent, /Waiting for Orbit Sync to verify the project bindings/);
  await reload(bindings);
  assert.equal(h.view.item?.number, 3);
  assert.equal(h.view.item.composer.value, "Unfinished review");
  assert.equal(obsidianState.notices.length, before);
  await reload();
  await reload(bindings.replace("o/r", "o/s"));
  assert.ok(!h.view.item && !h.view.detail);
  assert.equal(h.view.mode(), "list");
  assert.match(obsidianState.notices.at(-1), /project changed/);
  assert.ok(!h.fake.log.some(call => call.path.endsWith("/o/s/issues/3")));
});

test("a moved Projects detail reopens the draft only in its original repository", async t => {
  const old = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 3, { author: "alice" })] } } });
  const next = await mountView({ app: old.app, plugin: old.plugin, fake: old.fake, open: false });
  t.after(async () => { if (!old.view.closed) await old.view.onClose(); await next.close(); });
  const item = await openItem(old, 3);
  typeInto(old, item.querySelector('textarea[data-field="body"]'), "Unfinished review");
  const state = old.view.getState(), transient = old.view.getEphemeralState();
  await old.view.onClose();
  next.view.onOpen();
  await next.view.setState(state, {});
  const changed = { ...transient.orbitProjects.detail, repo: "another/repository" };
  next.view.setEphemeralState({ orbitProjects: { ...transient.orbitProjects, detail: changed } });
  assert.ok(!next.view.detail);
  next.view.setEphemeralState(transient);
  await next.settle();
  assert.equal(next.view.item?.number, 3);
  assert.equal(next.view.item?.composer?.value, "Unfinished review");
});

test("lists of the shown view revalidate quietly every minute while visible, and not while hidden", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 1, { author: "alice" })] } } });
  try {
    h.fake.reset();
    h.env.advance(LIST_POLL_INTERVAL_MS);
    await h.settle();
    assert.ok(listRequests(h.fake).length >= 1);
    assert.ok(listRequests(h.fake).every(entry => entry.conditional));
    h.fake.reset();
    h.env.setHidden(true);
    h.env.advance(LIST_POLL_INTERVAL_MS * 2);
    await h.settle();
    assert.equal(listRequests(h.fake).length, 0);
  } finally {
    await h.close();
  }
});

test("R-projects-34: a view in a hidden window sends no list request until it is shown", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 9, { author: "alice" })] } }, hidden: true });
  try {
    assert.equal(listRequests(h.fake).length, 0);
    h.env.setHidden(false);
    await h.settle();
    assert.ok(listRequests(h.fake).length >= 1);
    assert.deepEqual(numbers(h), ["9"]);
  } finally {
    await h.close();
  }
});

test("the view keeps the hooks that tests and the guide read: tabs, scopes in order, the filter field, header rows, rows with numbers and review chips", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 15, { requested: ["alice"] })], issues: [issue("o/r", 16, { author: "alice" })] } } });
  try {
    const content = h.view.contentEl;
    assert.deepEqual(content.querySelectorAll("[data-tab]").map(node => node.dataset.tab), ["pulls", "issues", "published"]);
    assert.deepEqual(content.querySelectorAll("[data-scope]").map(node => node.dataset.scope), ["mine", "everyone"]);
    assert.ok(content.querySelector('input[data-field="filter"]'));
    assert.ok(content.querySelector(".orbit-projects-header .orbit-projects-controls"));
    assert.ok(content.querySelector('[data-field="project"]'));
    const row = content.querySelector('.orbit-projects-row[data-number="15"]');
    assert.equal(row.querySelector(".orbit-projects-review .orbit-ui-chip").dataset.tone, "orange");
    assert.equal(h.view.view.scope, "mine");
  } finally {
    await h.close();
  }
});

test("Approve shows on the row at once: the review chip turns from requested to approved and the row stays under Related to me", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 3, { requested: ["alice"] })] } } });
  try {
    const chip = () => h.view.bodyEl.querySelector('.orbit-projects-row[data-number="3"] .orbit-projects-review .orbit-ui-chip');
    assert.equal(chip().dataset.tone, "orange");
    const posting = h.plugin.postToGitHub(h.plugin.project("demo"), 3, { action: "approve", body: "", revision: h.plugin.data.item({ repo: "o/r", number: 3 }) });
    await frames(h);
    assert.equal(chip()?.dataset.tone, "green", "the optimistic review shows before GitHub answers");
    await posting;
    await h.settle();
    assert.equal(chip()?.dataset.tone, "green");
    assert.deepEqual(numbers(h), ["3"]);
  } finally {
    await h.close();
  }
});

test("R-projects-32: a click on a row's own button does not open the item behind it", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 4, { author: "alice" })] } } });
  try {
    click(h.env, shownRows(h.view)[0].querySelector('[data-action="copy"]'));
    await frames(h);
    assert.equal(h.view.detail, null);
    assert.equal(itemOf(h), null);
    click(h.env, shownRows(h.view)[0]);
    await frames(h);
    assert.ok(itemOf(h));
  } finally {
    await h.close();
  }
});

test("R-projects-35: GitHub links open in the system browser, never inside Obsidian, and only https", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [] } } });
  try {
    const opened = [];
    h.env.win.open = (url, target) => { opened.push([url, target]); return null; };
    const safe = h.env.doc.createElement("a");
    safe.className = "external-link";
    safe.setAttribute("href", "https://github.com/o/r/pull/3");
    const local = h.env.doc.createElement("a");
    local.className = "external-link";
    local.setAttribute("href", "obsidian://open?vault=x&file=Secret");
    h.view.bodyEl.append(safe, local);
    assert.equal(click(h.env, safe).defaultPrevented, true);
    assert.equal(click(h.env, local).defaultPrevented, true);
    assert.deepEqual(opened, [["https://github.com/o/r/pull/3", "_blank"]]);
  } finally {
    await h.close();
  }
});

test("L-x-interaction-latency-04: an item opened from its row shows its title and state at once and streams its sections; files load only when opened", async () => {
  const files = { 3: [{ filename: "src/a.js", status: "modified", additions: 1, deletions: 1, changes: 2, patch: "@@ -1 +1 @@\n-a\n+b" }] };
  const pulls = [pullRequest("o/r", 3, { title: "Add calendar sync", author: "bob", requested: ["alice"] })];
  const h = await createViewEnv({ repos: { "o/r": { pulls, comments: { 3: [commentOf(501, "bob", "First note")] }, files } } });
  let release = () => null;
  try {
    release = h.fake.hold(entry => /^\/repos\/o\/r\/(pulls|issues)\/3/.test(entry.path));
    h.fake.reset();
    click(h.env, shownRows(h.view)[0]);
    await frames(h);
    const item = itemOf(h);
    assert.equal(item.querySelector(".orbit-projects-item-title").textContent, "Add calendar sync#3");
    assert.ok(item.querySelector(".orbit-projects-detail-header .orbit-ui-skeleton"), "the description shows a skeleton until it arrives");
    assert.ok(h.fake.log.some(entry => entry.path === "/repos/o/r/pulls/3"));
    release();
    await h.settle();
    assert.match(item.querySelector(".orbit-projects-detail-header .orbit-projects-html").textContent, /Add calendar sync/);
    assert.equal(item.querySelectorAll("li.orbit-ui-entry").length, 1);
    assert.equal(item.querySelectorAll("details.orbit-ui-section.orbit-projects-section").length, 2);
    assert.equal(h.fake.log.filter(entry => entry.path.endsWith("/files")).length, 0, "files are not requested while folded");
    const section = item.querySelector(".orbit-projects-files-section");
    click(h.env, section.querySelector("summary"));
    await h.settle();
    assert.equal(h.fake.log.filter(entry => entry.path === "/repos/o/r/pulls/3/files").length, 1);
    assert.ok(section.querySelector(".orbit-ui-diff"));
    assert.equal(item.querySelector('[data-action="merge"]'), null, "there is no merge button");
  } finally {
    release();
    await h.close();
  }
});

async function openItem(h, number) {
  click(h.env, h.view.bodyEl.querySelector(`.orbit-projects-row[data-number="${number}"]`));
  await h.settle();
  return itemOf(h);
}

async function confirmShown(h) {
  return until(h, () => h.env.doc.querySelector('.orbit-ui-confirm [data-action="confirm"]'));
}

test("while Orbit Sync starts the Projects tab and settings wait rather than report invalid or missing bindings", async t => {
  const h = await createViewEnv({ open: false });
  t.after(() => h.close());
  h.app.plugins.enabledPlugins.add("orbit-sync");
  await h.plugin.loadBindings();
  h.view.onOpen();
  await h.settle();
  h.plugin._settingTab.display();
  for (const el of [h.view.contentEl, h.plugin._settingTab.containerEl]) {
    assert.doesNotMatch(el.textContent, /projects file is invalid|No project folder is bound/);
    assert.match(el.textContent, /Waiting for Orbit Sync/);
  }
  assert.equal(listRequests(h.fake).length, 0);
  h.app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => h.app._files.get("Tools/obsidian/projects.json") } };
  h.app.workspace.trigger("orbit-sync:team-settings");
  await h.settle();
  assert.equal(h.plugin.project("demo")?.repo, "o/r");
  assert.doesNotMatch(h.view.contentEl.textContent, /Waiting for Orbit Sync/);
});

test("a delayed check keeps an already verified pull request open without approving an upload", async t => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 3, { author: "alice" })] } } });
  t.after(() => h.close());
  const api = { readTeamFile: async () => h.app._files.get("Tools/obsidian/projects.json") };
  h.app.plugins.plugins["orbit-sync"] = { api };
  await h.plugin.loadBindings();
  const opened = await openItem(h, 3), verify = api.readTeamFile;
  assert.ok(opened);
  api.readTeamFile = async () => { throw teamFileUnavailable(); };
  h.app.workspace.trigger("orbit-sync:team-settings");
  await h.settle();
  assert.equal(h.plugin.project("demo")?.repo, "o/r");
  assert.ok(itemOf(h) === opened, "the review stays open");
  assert.doesNotMatch(h.view.contentEl.textContent, /projects file is invalid/);
  await assert.rejects(h.plugin.checkBinding("Projects/Demo/README.md", { ...h.plugin.project("demo"), project: "demo" }), { code: "NOT_READY" });
  api.readTeamFile = verify;
  h.app.workspace.trigger("orbit-sync:changed", { state: "synced" });
  await h.settle();
  assert.ok(!h.plugin.bindingsProblem);
  assert.ok(itemOf(h) === opened);
});

test("a comment being written is still there after Orbit Sync could not verify the bindings for a moment", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 3, { author: "alice" })] } } });
  try {
    typeInto(h, (await openItem(h, 3)).querySelector('textarea[data-field="body"]'), "a long review");
    await h.settle();
    const verified = h.app._files.get("Tools/obsidian/projects.json");
    const api = { readTeamFile: async () => { throw teamFileUnavailable(); } };
    h.app.plugins.plugins["orbit-sync"] = { api };
    h.app.workspace.trigger("orbit-sync:team-settings");
    await h.settle();
    api.readTeamFile = async () => verified;
    h.plugin.onWindowFocus();
    await h.settle();
    assert.equal(itemOf(h).querySelector('textarea[data-field="body"]').value, "a long review");
  } finally {
    await h.close();
  }
});

test("an equal-length review edit replaces the visible text even without an updated time", async t => {
  const pulls = [pullRequest("o/r", 3, { author: "alice" })];
  const review = { id: 22, user: { login: "bob" }, submitted_at: "2026-11-02T10:00:00Z", state: "COMMENTED", body: "Before" };
  const h = await createViewEnv({ repos: { "o/r": { pulls, reviews: { 3: [review] } } } });
  t.after(() => h.close());
  const item = await openItem(h, 3);
  const shown = () => item.querySelector("li.orbit-ui-entry")?.textContent || "";
  assert.match(shown(), /Before/);
  review.body = "Newest";
  await h.view.refresh(true);
  await h.settle();
  assert.equal(h.view.item.detail().timeline[0].body, "Newest");
  assert.match(shown(), /Newest/);
  assert.doesNotMatch(shown(), /Before/);
});

test("R-projects-30: every post asks first; the comment then shows at once as pending, one POST goes out and the entry settles", async () => {
  const pulls = [pullRequest("o/r", 3, { author: "bob", requested: ["alice"] })];
  const h = await createViewEnv({ repos: { "o/r": { pulls, comments: { 3: [commentOf(501, "bob", "First note")] } } } });
  let releasePost = () => null;
  try {
    const item = await openItem(h, 3);
    const input = item.querySelector('textarea[data-field="body"]');
    typeInto(h, input, "Looks good");
    releasePost = h.fake.hold(entry => entry.method === "POST" && entry.path.endsWith("/comments"));
    click(h.env, item.querySelector('.orbit-ui-composer [data-action="comment"]'));
    const accept = await confirmShown(h);
    assert.ok(accept, "the post asks for confirmation");
    assert.equal(h.fake.log.filter(entry => entry.method === "POST" && entry.path.endsWith("/comments")).length, 0, "nothing is sent before the member confirms");
    click(h.env, accept);
    await until(h, () => item.querySelector('li.orbit-ui-entry[data-state="pending"]'));
    assert.ok(item.querySelector('li.orbit-ui-entry[data-state="pending"]'), "the comment shows at once as pending");
    assert.equal(input.value, "Looks good", "the editor keeps the draft until GitHub acknowledges it");
    releasePost();
    await h.settle();
    assert.equal(h.fake.log.filter(entry => entry.method === "POST" && entry.path.endsWith("/comments")).length, 1);
    assert.equal(item.querySelector('li.orbit-ui-entry[data-state="pending"]'), null);
    assert.equal(item.querySelectorAll("li.orbit-ui-entry").length, 2);
    assert.equal(input.value, "", "the editor clears after acknowledgement");

    typeInto(h, input, "Second thought");
    click(h.env, item.querySelector('.orbit-ui-composer [data-action="comment"]'));
    const again = await confirmShown(h);
    click(h.env, h.env.doc.querySelector('.orbit-ui-confirm [data-action="cancel"]'));
    await h.settle();
    assert.ok(again, "the second post asks again");
    assert.equal(h.fake.log.filter(entry => entry.method === "POST" && entry.path.endsWith("/comments")).length, 1, "a refused post sends nothing");
    assert.equal(input.value, "Second thought", "a refused post keeps the text");
  } finally {
    releasePost();
    await h.close();
  }
});

test("unloading Projects closes the confirmation it opened, and the post it asked about is not sent", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 3, { author: "bob", requested: ["alice"] })] } } });
  try {
    const item = await openItem(h, 3);
    typeInto(h, item.querySelector('textarea[data-field="body"]'), "Looks good");
    click(h.env, item.querySelector('.orbit-ui-composer [data-action="comment"]'));
    assert.ok(await confirmShown(h), "the post asks first");
    h.plugin.onunload();
    await h.settle();
    assert.equal(h.env.doc.querySelector(".orbit-ui-confirm"), null, "no confirmation of the unloaded plugin stays on screen");
    assert.equal(h.fake.log.filter(entry => entry.method === "POST" && /\/(comments|reviews)$/.test(entry.path)).length, 0, "a confirmation closed by the unload sends nothing");
  } finally {
    await h.close();
  }
});

test("a post that GitHub refuses becomes a failed entry with Retry and Edit, and Edit gives the text back to the editor", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 3, { author: "bob", requested: ["alice"] })] } } });
  try {
    const item = await openItem(h, 3);
    const input = item.querySelector('textarea[data-field="body"]');
    h.fake.state.failPosts = true;
    typeInto(h, input, "Please rename");
    click(h.env, item.querySelector('.orbit-ui-composer [data-action="comment"]'));
    click(h.env, await confirmShown(h));
    await h.settle();
    const failed = item.querySelector('li.orbit-ui-entry[data-state="failed"]');
    assert.ok(failed, "the refused post stays as a failed entry");
    assert.ok(failed.querySelector('[data-action="retry"]'));
    click(h.env, failed.querySelector('[data-action="edit"]'));
    await h.settle();
    assert.equal(input.value, "Please rename");
    assert.equal(item.querySelector('li.orbit-ui-entry[data-state="failed"]'), null);
  } finally {
    await h.close();
  }
});

test("the item offers GitHub's one-step actions in its menu, and Back returns to the list with focus on the row", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 6, { requested: ["alice"], draft: true })] } } });
  try {
    const item = await openItem(h, 6);
    menus.length = 0;
    click(h.env, item.querySelector('[data-action="item-actions"]'));
    const titles = menus.at(-1).items.map(entry => entry.title);
    assert.ok(titles.includes("Assign to me"));
    assert.ok(titles.includes("Mark ready for review"));
    assert.ok(titles.includes("Close pull request"));
    click(h.env, item.querySelector('[data-action="back"]'));
    await h.settle();
    assert.equal(itemOf(h), null);
    assert.ok(h.env.doc.activeElement === h.view.bodyEl.querySelector('.orbit-projects-row[data-number="6"]'));
  } finally {
    await h.close();
  }
});

test("closing the view leaves no observer, timer or window listener of the view behind", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 1, { author: "alice" })] } } });
  try {
    await openItem(h, 1);
    await h.view.onClose();
    await h.settle();
    assert.equal(h.env.observers(), 0);
    assert.deepEqual(h.env.pending(), { frames: 0, timers: 0, idles: 0, tasks: 0, ports: 0 });
    assert.equal(h.env.win.listenerCount(), 0);
    assert.equal(h.view.contentEl.childNodes.length, 0);
  } finally {
    await h.close();
  }
});

test("B-x-projects-product-09: opening the view without an item keeps the item that is open; an explicit null goes back to the list", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 8, { author: "alice" })] } } });
  try {
    await openItem(h, 8);
    h.view.show({ project: "demo" });
    await h.settle();
    assert.ok(itemOf(h), "the same project without a number keeps the item");
    h.view.show({ project: "demo", number: null });
    await h.settle();
    assert.equal(itemOf(h), null);
  } finally {
    await h.close();
  }
});

test("P-projects-11: the Published tab lists the project's published notes from the vault without waiting for GitHub", async () => {
  const publish = require("../src/publish.js");
  const text = "---\ntitle: Guide\n---\n\nBody\n";
  const hash = publish.textHash(publish.prepare(text).text);
  const files = { "Projects/Demo/guide.md": `---\ntitle: Guide\norbit_published: o/r:docs/guide.md@${hash}#4\n---\n\nBody\n` };
  const h = await createViewEnv({ repos: { "o/r": { pulls: [] } }, files, tab: "published", open: false });
  const release = h.fake.hold(() => true);
  try {
    h.view.onOpen();
    await until(h, () => shownRows(h.view).length > 0);
    const row = shownRows(h.view)[0];
    assert.equal(row.dataset.path, "Projects/Demo/guide.md");
    assert.equal(row.dataset.pull, "4");
    assert.match(row.textContent, /In step/);
  } finally {
    release();
    await h.close();
  }
});

test("P-x-interaction-latency-21: choosing a tab, a scope or a state keeps the controls and only swaps the list", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 2, { author: "alice" })], issues: [issue("o/r", 30, { author: "alice" })] } } });
  try {
    const controls = ["tab", "scope", "state", "filter"].map(group => h.view.headerEl.querySelector(`[data-group="${group}"]`));
    click(h.env, h.view.headerEl.querySelector('[data-tab="issues"]'));
    await h.settle();
    assert.deepEqual(numbers(h), ["30"]);
    assert.equal(h.view.headerEl.querySelector('[data-action="new-issue"]').hidden, false);
    click(h.env, h.view.headerEl.querySelector('[data-scope="everyone"]'));
    click(h.env, h.view.headerEl.querySelector('[data-state="all"]'));
    await h.settle();
    ["tab", "scope", "state", "filter"].forEach((group, index) => assert.ok(h.view.headerEl.querySelector(`[data-group="${group}"]`) === controls[index], group));
    assert.deepEqual([h.view.view.tab, h.view.view.scope, h.view.view.state], ["issues", "everyone", "all"]);
  } finally {
    await h.close();
  }
});

test("offline, the view keeps the saved list, says so in a banner and in the freshness control, and sends nothing in the background", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 2, { author: "alice" })] } } });
  try {
    h.plugin.data.setOnline(false);
    await h.settle();
    assert.ok(h.view.contentEl.querySelector('[data-banner="offline"]'));
    assert.equal(h.view.headerEl.querySelector('[data-action="refresh"]').dataset.state, "offline");
    assert.deepEqual(numbers(h), ["2"]);
    h.fake.reset();
    h.env.advance(LIST_POLL_INTERVAL_MS);
    await h.settle();
    assert.equal(listRequests(h.fake).length, 0);
    h.plugin.data.setOnline(true);
    await h.settle();
    assert.equal(h.view.contentEl.querySelector('[data-banner="offline"]'), null);
  } finally {
    await h.close();
  }
});

test("going back from an item restores the list's scroll position", async () => {
  const pulls = Array.from({ length: 12 }, (_, index) => pullRequest("o/r", 40 + index, { author: "alice" }));
  const h = await createViewEnv({ repos: { "o/r": { pulls } } });
  try {
    for (const row of shownRows(h.view)) row.layoutHeight = 34;
    h.view.bodyEl.viewportHeight = 200;
    h.view.bodyEl.scrollTop = 120;
    const scrolled = h.view.bodyEl.scrollTop;
    assert.ok(scrolled > 0, `the list scrolled (${scrolled})`);
    await openItem(h, 45);
    assert.equal(h.view.bodyEl.scrollTop, 0);
    click(h.env, itemOf(h).querySelector('[data-action="back"]'));
    await h.settle();
    assert.equal(h.view.bodyEl.scrollTop, scrolled);
  } finally {
    await h.close();
  }
});

test("a list of 200 stored rows draws at most the kit's first-paint rows in the opening call and the rest of its window in later slices", async () => {
  const { KEYED_LIST_FIRST_PAINT_ROWS } = require("../../orbit-core/ui/keyed-list.js");
  const pulls = Array.from({ length: 200 }, (_, index) => pullRequest("o/r", 3000 - index, { author: "alice" }));
  const h = await createViewEnv({ repos: { "o/r": { pulls } } });
  let release = () => null;
  try {
    await h.view.onClose();
    release = h.fake.hold(() => true);
    const second = await mountView({ app: h.app, plugin: h.plugin, fake: h.fake, env: h.env, open: false });
    second.view.onOpen();
    assert.equal(shownRows(second.view).length, KEYED_LIST_FIRST_PAINT_ROWS);
    await until(second, () => shownRows(second.view).length >= LIST_PAGE_ROWS);
    assert.equal(shownRows(second.view).length, LIST_PAGE_ROWS);
    release();
    await second.settle();
    await second.view.onClose();
  } finally {
    release();
    await h.close();
  }
});

test("P-projects-13: typing in the filter keeps every drawn row that still matches and builds none of them again", async () => {
  const pulls = Array.from({ length: 6 }, (_, index) => pullRequest("o/r", 60 + index, { author: "alice", title: index % 2 ? "Fix calendar" : "Add sync" }));
  const h = await createViewEnv({ repos: { "o/r": { pulls } } });
  try {
    const kept = new Map(shownRows(h.view).map(row => [row.dataset.number, row]));
    const input = h.view.headerEl.querySelector('input[data-field="filter"]');
    typeInto(h, input, "calendar");
    await h.settle();
    const rows = shownRows(h.view);
    assert.deepEqual(rows.map(row => row.dataset.number), ["61", "63", "65"]);
    for (const row of rows) assert.ok(row === kept.get(row.dataset.number));
    assert.equal(h.view.headerEl.querySelector('[data-tab="pulls"] .orbit-ui-count').textContent, "6", "the tab counts the scope, not the text filter");
  } finally {
    await h.close();
  }
});

test("B-projects-07: the checks mark of a row follows CI: running, then passed after the next quiet revalidation", async () => {
  const pull = pullRequest("o/r", 70, { author: "alice" });
  const runs = { [pull.head.sha]: [{ id: 1, name: "test", status: "in_progress", conclusion: null, app: { slug: "actions" }, html_url: "https://github.com/o/r/runs/1" }] };
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pull], runs } } });
  try {
    const mark = () => h.view.bodyEl.querySelector('.orbit-projects-row[data-number="70"] .orbit-projects-checks');
    assert.equal(mark().dataset.checks, "pending");
    runs[pull.head.sha][0].status = "completed";
    runs[pull.head.sha][0].conclusion = "success";
    h.env.advance(LIST_POLL_INTERVAL_MS);
    await h.settle();
    assert.equal(mark().dataset.checks, "success");
  } finally {
    await h.close();
  }
});

test("an offline first login shows the outage, not a token rejection, and returning online fills the empty list", async t => {
  const h = await createViewEnv({ repos: { "o/r": { issues: [issue("o/r", 42, { author: "alice" })] } }, tab: "issues", open: false });
  t.after(() => h.close());
  h.fake.state.offline = true;
  h.view.onOpen();
  await h.settle();
  const panel = h.view.panels.get("issues");
  assert.equal(panel.snapshot().error?.code, "offline");
  assert.ok(h.view.contentEl.querySelector('[data-banner="offline"]'));
  assert.ok(listSurface(h).querySelector('[data-action="retry"]'));
  h.fake.state.offline = false;
  h.plugin.data.setOnline(true);
  h.view.onOnline();
  await h.settle();
  assert.equal(listRequests(h.fake).length, 1);
  assert.equal(panel.snapshot().phase, "ready");
  assert.deepEqual(numbers(h), ["42"]);
});

test("a quiet revalidation that fails leaves the stored rows on screen without an error, and a failed first load keeps its error and the same Retry button while it waits for its next try", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 2, { author: "alice" })] } } });
  try {
    h.fake.state.offline = true;
    h.env.advance(LIST_POLL_INTERVAL_MS);
    await h.settle();
    assert.deepEqual(numbers(h), ["2"]);
    assert.equal(listSurface(h).querySelector('[data-action="retry"]'), null, "a background failure stays silent");
  } finally {
    await h.close();
  }
  const failing = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 2, { author: "alice" })] } }, open: false });
  try {
    failing.fake.state.offline = true;
    failing.view.onOpen();
    await failing.settle();
    assert.equal(listSurface(failing).dataset.loadPhase, "error");
    const retry = listSurface(failing).querySelector('[data-action="retry"]');
    failing.fake.reset();
    failing.env.advance(LIST_POLL_INTERVAL_MS);
    await failing.settle();
    assert.equal(listRequests(failing.fake).length, 0, "no time has passed since the failure");
    assert.ok(retry && listSurface(failing).querySelector('[data-action="retry"]') === retry);
  } finally {
    await failing.close();
  }
});

test("an item whose load fails before any section starts shows the failure with Retry in place of its skeletons, and reconnecting loads it", async () => {
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pullRequest("o/r", 11, { author: "alice" }), pullRequest("o/r", 12, { author: "bob" })] } } });
  try {
    h.plugin.connection.disconnect("alice");
    h.view.show({ project: "demo", number: 12 });
    await h.settle();
    const item = itemOf(h);
    assert.equal(item.dataset.loadPhase, "error");
    assert.equal(item.querySelector(".orbit-ui-skeleton"), null, "no skeleton stays after the load failed");
    assert.ok(item.querySelector('.orbit-projects-detail-header [data-action="retry"]'));
    h.fake.reset();
    await h.plugin.connect({ source: "token", token: "ghp_token_of_alice" });
    await h.settle();
    assert.ok(h.fake.log.some(entry => entry.path === "/repos/o/r/issues/12" || entry.path === "/repos/o/r/pulls/12"), "connecting loads the item");
    const reconnected = itemOf(h);
    assert.equal(item.isConnected, false, "the previous session's panel is retired");
    assert.equal(reconnected.dataset.loadPhase, "ready");
    assert.match(reconnected.querySelector(".orbit-projects-detail-header .orbit-projects-html").textContent, /Pull 12/);
  } finally {
    await h.close();
  }
});
