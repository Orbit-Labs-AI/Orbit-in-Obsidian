import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { notices, projectsApp, settle, startProjects } from "./helpers/projects-app.mjs";

const require = requireWithObsidian(import.meta.url);
const { ProjectsView } = require("../plugins/orbit-projects/src/view.js");
const catalog = require("../plugins/orbit-projects/src/catalog.js");
const { t } = require("../../orbit-core/runtime/i18n.js");

const REPO = "acme/site", OTHER = "acme/app";
const row = (number, more = {}) => ({ kind: "pr", repo: REPO, number, title: `Item ${number}`, state: "open", url: `https://github.com/${REPO}/pull/${number}`, body: `Body ${number}`, labels: [], ...more });
const emptyDetail = (more = {}) => ({ headSha: "c0ffee", comments: [], files: [], checks: [], commits: [], ...more });
const held = () => { const gate = {}; gate.done = new Promise((resolve, reject) => Object.assign(gate, { resolve, reject })); return gate; };

let env, before, plugin;
beforeEach(() => {
  env = renderEnv();
  before = globalThis.document;
  globalThis.document = env.doc;
  notices.length = 0;
});
afterEach(() => {
  plugin?.onunload();
  plugin = null;
  globalThis.document = before;
});

async function opened({ pulls = [row(1), row(2)], issues = [], language = "en", personal, more } = {}) {
  const app = projectsApp({ language, personal });
  app.put("Site/a.md", "a");
  app.put("App/b.md", "b");
  app.put("Orbit/projects.json", JSON.stringify({ schema: 1, projects: [{ repo: REPO, folder: "Site" }, { repo: OTHER, folder: "App" }] }));
  plugin = await startProjects(app);
  plugin.reads = [];
  plugin.github.fetchRepoItems = async repo => {
    plugin.reads.push(repo);
    return { notModified: false, pulls: repo === REPO ? pulls : [], issues: repo === REPO ? issues : [], more };
  };
  plugin.loadDetail = async () => emptyDetail();
  const view = new ProjectsView({ app }, plugin);
  view.contentEl = env.doc.createElement("div");
  env.doc.body.appendChild(view.contentEl);
  app.leaves.push({ view });
  await view.onOpen();
  await plugin.refreshRepo(REPO);
  await settle();
  const field = () => view.contentEl.querySelector(".orbit-proj-detail__actions input");
  const find = label => [...view.contentEl.querySelectorAll("button")].find(button => button.textContent === label);
  return {
    app, view, find, field,
    click: label => { find(label).dispatchEvent(env.event("click")); },
    type(text) { const input = field(); input.value = text; input.dispatchEvent(env.event("input")); },
    text: () => view.contentEl.textContent,
  };
}

describe("a comment that is being written", () => {
  it("stays, with its field, while the item loads, another part is shown, the list is filtered or read again", async () => {
    const { view, field, click, type } = await opened();
    const gate = held();
    plugin.loadDetail = () => gate.done;
    const opening = view.openItem(plugin.itemsOf(REPO).pulls[0]);
    const input = field();
    type("Half a sent");
    gate.resolve(emptyDetail({ comments: [{ id: 1, handle: "dev", body: "First" }] }));
    await opening;
    click("Files changed");
    view.filterEl.value = "Item";
    view.filterEl.dispatchEvent(env.event("input"));
    await plugin.refreshRepo(REPO);
    assert.equal(field().value, "Half a sent");
    assert.ok(field() === input, "the field is the same element, so focus and caret stay");
  });

  it("is there again after another item was open and after the view was closed", async () => {
    const { app, view, field, type } = await opened();
    const [first, second] = plugin.itemsOf(REPO).pulls;
    await view.openItem(first);
    type("Not sent yet");
    await view.openItem(second);
    assert.equal(field().value, "");
    await view.onClose();
    const again = new ProjectsView({ app }, plugin);
    again.contentEl = env.doc.createElement("div");
    await again.onOpen();
    await again.onClose();
    await again.onOpen();
    await again.openItem(first);
    assert.equal(again.contentEl.querySelector(".orbit-proj-detail__actions input").value, "Not sent yet");
  });

  it("stays when GitHub refuses it, and the refusal is said even when another item is open by then", async () => {
    const { view, field, click, type } = await opened();
    const gate = held(), [first, second] = plugin.itemsOf(REPO).pulls;
    plugin.act = () => gate.done;
    await view.openItem(first);
    type("Please look");
    click("Comment");
    await view.openItem(second);
    gate.reject(Object.assign(new Error("Forbidden"), { fromGitHub: true, status: 403 }));
    await settle();
    assert.equal(notices.length, 1);
    await view.openItem(first);
    assert.equal(field().value, "Please look");
  });

  it("is posted once by a double click, and what is typed meanwhile stays", async () => {
    const { view, find, field, click, type } = await opened();
    const gate = held(), acts = [];
    plugin.act = (kind, item, data) => { acts.push([kind, item.number, data.body]); return gate.done; };
    await view.openItem(plugin.itemsOf(REPO).pulls[0]);
    type("Done");
    click("Comment");
    click("Comment");
    click("Approve");
    assert.equal(find("Approve").disabled, true);
    type("Done, and one more thing");
    gate.resolve();
    await settle();
    assert.deepEqual(acts, [["comment", 1, "Done"]]);
    assert.equal(field().value, "Done, and one more thing");
    assert.equal(find("Comment").disabled, false);
    type("Done");
    click("Comment");
    await settle();
    assert.equal(field().value, "");
  });
});

describe("the buttons of an item", () => {
  it("create one task for an item, however often they are pressed", async () => {
    const tasks = [];
    const workspace = { list: () => tasks, createTask: async values => { await settle(1); tasks.push({ values: { archived: false, ...values } }); } };
    const { view, click } = await opened({ personal: { api: { ready: () => true, workspace } } });
    await view.openItem(plugin.itemsOf(REPO).pulls[0]);
    click("Create task");
    click("Create task");
    await settle();
    click("Create task");
    await settle();
    assert.equal(tasks.length, 1);
    assert.deepEqual(notices, ["Task created on Board.", "Your Board has a task for this already."]);
    tasks[0].values.status = "done";
    click("Create task");
    await settle();
    assert.equal(tasks.length, 2);
  });

  it("say what is missing when the plugin that keeps the tasks is off", async () => {
    const { view, click } = await opened();
    await view.openItem(plugin.itemsOf(REPO).pulls[0]);
    click("Create task");
    await settle();
    assert.deepEqual(notices, ["Turn on Orbit in Obsidian Personal to create tasks."]);
  });

  it("offer nothing that GitHub refuses on a merged pull request", async () => {
    const { view, find } = await opened({ pulls: [row(3, { state: "merged" })] });
    await view.openItem(plugin.itemsOf(REPO).pulls[0]);
    for (const label of ["Close", "Reopen", "Approve", "Request changes"]) assert.equal(find(label), undefined, label);
    assert.ok(find("Comment"));
  });

  it("show the text and the state of a published note's issue", async () => {
    const { view, find, click, text } = await opened();
    plugin.publications = [{ id: "p1", path: "Site/a.md", repo: REPO, number: 12, title: "Plan", kind: "issue", url: `https://github.com/${REPO}/issues/12` }];
    plugin.loadDetail = async () => emptyDetail({ item: { title: "Plan", body: "What was published", state: "closed", draft: false } });
    click("Published");
    await view.openItem(view.visibleItems()[0]);
    assert.match(text(), /What was published/);
    assert.ok(find("Reopen"));
  });
});

describe("the keyboard in the list", () => {
  it("leaves Obsidian's own shortcuts, an input method and the buttons alone", async () => {
    const { view } = await opened();
    plugin.reads.length = 0;
    const press = (key, more = {}) => view.handleKey({ key, target: view.contentEl, preventDefault() {}, ...more });
    press("r", { metaKey: true });
    press("r", { ctrlKey: true });
    await settle();
    assert.deepEqual(plugin.reads, []);
    press("j");
    press("Enter", { target: env.doc.createElement("button") });
    assert.equal(view.selected, null);
    await view.openItem(plugin.itemsOf(REPO).pulls[0]);
    press("Escape", { isComposing: true });
    assert.equal(view.selected.number, 1);
    press("r");
    await settle();
    assert.deepEqual(plugin.reads, [REPO]);
  });
});

describe("the words in the view", () => {
  it("name the state of an item as a state, not as a button", async () => {
    const { view } = await opened({ language: "zh-CN", pulls: [row(1), row(2, { state: "closed" }), row(3, { state: "closed", draft: true }), row(4, { draft: true })] });
    const badges = [...view.contentEl.querySelectorAll(".orbit-proj-badge")].map(badge => badge.textContent);
    assert.deepEqual(badges, ["进行中", "已关闭", "已关闭", "草稿"]);
  });

  it("are the ones of the plugin's own catalog", async () => {
    await opened({ language: "zh-CN" });
    assert.deepEqual(Object.keys(catalog).filter(key => t(key) !== catalog[key]).map(key => [key, t(key), catalog[key]]), []);
  });

  it("say that a list is loading, why it could not be read, and that older items exist", async () => {
    const { view, click, text } = await opened({ more: { pulls: true, issues: false } });
    assert.match(text(), /Only the items updated last are listed/);
    const gate = held();
    plugin.github.fetchRepoItems = () => gate.done;
    view.selectEl.value = OTHER;
    view.selectEl.dispatchEvent(env.event("change"));
    await settle();
    assert.match(text(), /Loading…/);
    assert.doesNotMatch(text(), /No items match/);
    gate.reject(Object.assign(new Error("offline"), { fromGitHub: true, code: "ENOTFOUND" }));
    await settle();
    assert.match(text(), /could not be reached/);
    plugin.github.fetchRepoItems = async () => ({ pulls: [], issues: [] });
    click("Issues");
    await settle();
    assert.match(text(), /No items match/);
  });

  it("say that an item is loading, and which part of it could not be read", async () => {
    const { view, click, text } = await opened();
    const gate = held();
    plugin.loadDetail = () => gate.done;
    const opening = view.openItem(plugin.itemsOf(REPO).pulls[0]);
    assert.match(text(), /Loading…/);
    gate.resolve(emptyDetail({ failed: { checks: Object.assign(new Error("Forbidden"), { fromGitHub: true, status: 403 }) } }));
    await opening;
    assert.doesNotMatch(text(), /Loading…/);
    click("Checks");
    assert.match(text(), /does not let your login/);
  });

  it("say so when Orbit/projects.json cannot be read", async () => {
    const { app, view, text } = await opened();
    app.put("Orbit/projects.json", "{");
    await plugin.loadStore();
    assert.match(text(), /projects\.json cannot be read/);
    assert.equal(view.activeRepo, REPO);
  });
});

describe("a list that was read before", () => {
  it("is read again when its tab is chosen after a minute", async () => {
    const { click } = await opened();
    plugin.reads.length = 0;
    click("Issues");
    await settle();
    assert.deepEqual(plugin.reads, []);
    plugin.listState(REPO).readAt -= 61000;
    click("Pull requests");
    await settle();
    assert.deepEqual(plugin.reads, [REPO]);
  });
});
