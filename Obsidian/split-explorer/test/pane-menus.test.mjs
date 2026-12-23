import test from "node:test";
import assert from "node:assert/strict";

import { createDevice, identityWith, PLUGIN_ID, team } from "./vault-device.mjs";

const iconOf = item => [...item.iconEl.querySelector("svg")?.classList ?? []].find(name => name.startsWith("lucide-"))?.slice(7) ?? "";
const titlesOf = menu => menu.items.map(item => item.title);
const itemOf = (menu, title) => menu.items.find(item => item.title === title);

function menus(d) {
  return {
    open(target) {
      for (const menu of [...d.host.menus]) menu.hide();
      d.dom.rightClick(target);
      const shown = [...d.host.menus];
      assert.ok(shown.length <= 1, "one menu at a time");
      return shown[0] ?? null;
    },
    async choose(menu, title) {
      d.dom.click(itemOf(menu, title).dom);
      await d.settle();
    },
  };
}

const disabledIn = menu => menu.items.filter(item => item.disabled).map(iconOf).sort();

test("Obsidian's own rename, delete, copy and move items are disabled for a member on a top-level folder; the others stay", async t => {
  const { d } = await team(t);
  const { open } = menus(d);
  const menu = open(await d.reveal("Guides"));
  assert.deepEqual(disabledIn(menu), ["edit-3", "files", "folder-tree", "trash-2"]);
  const others = menu.items.filter(item => !item.disabled).map(iconOf);
  for (const icon of ["edit", "folder-open", "link", "arrow-up-right"]) assert.ok(others.includes(icon), icon);
  const { tree, fileItems } = d.view("upper");
  await d.reveal("Work");
  for (const path of ["Work", "Other"]) tree.selectItem(fileItems[path]);
  assert.deepEqual(disabledIn(open(d.row("Work"))), ["folder-plus", "trash-2"], "and a new folder for the selected ones");
});

test("a maintainer keeps every item of Obsidian's menu on a top-level folder", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "maint" }) });
  const menu = menus(d).open(await d.reveal("Guides"));
  assert.deepEqual(disabledIn(menu), []);
  assert.ok(menu.items.length > 8);
});

test("a member keeps rename and copy but cannot open the unguarded native move picker", async t => {
  const { d } = await team(t, { files: { "Work/Notes/n.md": "n" } });
  const { open } = menus(d);
  for (const path of ["Work/Notes", "Work/a.md"]) assert.deepEqual(disabledIn(open(await d.reveal(path))), ["folder-tree"], path);
});

test("a menu stays open while Split View guards it, with only the refused item disabled", async t => {
  const { d, identity } = await team(t);
  const { can } = identity.plugin.api.access;
  identity.plugin.api.access.can = (action, ...rest) => (action === "delete" ? { ok: false, enforced: true, reason: "protected" } : can(action, ...rest));
  const menu = menus(d).open(await d.reveal("Work/a.md"));
  assert.ok(menu.dom.isConnected);
  assert.deepEqual(disabledIn(menu), ["folder-tree", "trash-2"]);
});

test("the menu of a folder that a project is bound to opens that project, the folders inside it do not", async t => {
  const opened = [];
  for (const [project, asked] of [[{ id: "demo", name: "示例项目", folder: "Work/示例项目" }, "demo"], [{ project: "demo", folder: "Work/示例项目/" }, null]]) {
    const api = { version: 1, projectOf: path => (path.startsWith("Work/示例项目") ? project : null), open: options => opened.push(options) };
    const { d } = await team(t, { plugins: { "orbit-projects": { api } }, enabledPlugins: ["orbit-identity"], files: { "Work/示例项目/设计/接口.md": "text" } });
    const { open, choose } = menus(d);
    const title = d.source("orbit-core/split-explorer/strings-core.js").getT().projectMenu;
    await choose(open(await d.reveal("Work/示例项目")), title);
    assert.deepEqual(opened.splice(0), [{ project: asked ?? project }]);
    assert.equal(itemOf(open(await d.reveal("Work/示例项目/设计")), title), undefined);
  }
});

async function panes(t, options) {
  const d = await createDevice({ files: { "Alpha/note.md": "a", "Beta/b.md": "b" }, settings: { language: "en", switcher: "Alpha\nBeta" }, ...options });
  t.after(() => d.dispose());
  const view = d.view("upper");
  return { d, view, row: view.containerEl.querySelector(".split-explorer-row"), ...menus(d) };
}

test("a right-click on a pane's row or its empty places offers new items, the folders, the order and the reveal of this pane", async t => {
  const { d, view, row, open, choose } = await panes(t);
  d.dom.css(".nav-files-container", { height: "400px" });
  const titles = titlesOf(open(row));
  for (const title of ["New note", "New folder", "Show all in this pane", "Alpha", "Beta", "Collapse all", "Expand all", "Auto-reveal current file"]) assert.ok(titles.includes(title), title);
  await choose(open(row), "File name (Z to A)");
  assert.equal(view.sortOrder, "alphabeticalReverse");
  await choose(open(row), "Auto-reveal current file");
  assert.equal(view.autoRevealFile, true);
  assert.ok(titlesOf(open(row.querySelector(".split-explorer-switcher-nav.is-next"))).includes("Show all in this pane"));
  const native = open(view.navFileContainerEl);
  assert.ok(titlesOf(native).includes("New folder"), "the empty part of the list opens Obsidian's own menu");
  assert.ok(titlesOf(itemOf(native, "Pane options").submenu).includes("Show all in this pane"));
  assert.deepEqual(titlesOf(open(row.querySelector('[data-action="new"]'))), ["New note", "New folder"]);
});

test("rows of the tree, rows of the review list, fields and handled clicks keep their own menu", async t => {
  const reviews = { get: () => ({ state: "pending", waiting: true, round: 1 }) };
  const { d } = await team(t, { identity: identityWith({ actor: "maint", reviews }), files: { "Work/a.md": "---\norigin: agent\norbit_reviewers:\n  - maint\n---\n" }, settings: { switcher: "Work" } });
  const { open } = menus(d);
  const own = menu => titlesOf(menu ?? { items: [] }).includes("Show all in this pane");
  const box = d.view("upper").containerEl;
  const row = box.querySelector(".split-explorer-row");
  assert.equal(own(open(await d.reveal("Work/a.md"))), false);
  assert.equal(own(open(row.createEl("input"))), false);
  row.addEventListener("contextmenu", event => event.preventDefault(), { capture: true, once: true });
  assert.equal(own(open(row)), false);
  d.dom.click(row.querySelector(".split-explorer-review-button"));
  await d.settle();
  assert.equal(own(open(box.querySelector(".split-explorer-review-row"))), false);
  assert.equal(own(open(box.querySelector(".split-explorer-review-list"))), true, "the empty part of the review list is an empty place");
});

test("the menu of a file gets a submenu for the pane it was opened in, also while another pane is active", async t => {
  const { d, view, open } = await panes(t);
  const row = await d.reveal("Alpha/note.md");
  d.plugin.setScope(view, "Alpha");
  d.app.workspace.setActiveLeaf(d.view("agent").leaf);
  const option = itemOf(open(d.row("Alpha/note.md") ?? row), "Pane options");
  assert.deepEqual([iconOf(option), option.section, option.splitExplorerOwn], ["sliders-horizontal", "pane-view", true]);
  const titles = titlesOf(option.submenu);
  assert.equal(titles.includes("New note"), false);
  for (const title of ["Show all in this pane", "Alpha", "Beta"]) assert.ok(titles.includes(title), title);
  itemOf(option.submenu, "Show all in this pane").callback();
  assert.equal(d.plugin.scopes.upper, "");
  assert.equal(d.plugin.scopeFolder(view), null);
});

test("without submenus the pane options stand in the menu itself, and menus elsewhere have none", async t => {
  const { d, open } = await panes(t);
  const { Menu, MenuItem } = d.host.obsidian;
  delete MenuItem.prototype.setSubmenu;
  const inline = open(await d.reveal("Alpha/note.md")).items.filter(item => item.section === "pane-view");
  assert.ok(inline.some(item => item.title === "Show all in this pane"));
  assert.ok(inline.every(item => item.splitExplorerOwn));
  const menu = new Menu();
  d.app.workspace.trigger("file-menu", menu, d.item("Alpha/note.md"), "tab-header");
  assert.ok(menu.items.length > 0);
  assert.deepEqual(menu.items.filter(item => item.section === "pane-view"), []);
});

test("a right-click on a folder of the switcher opens that folder's menu, which other plugins fill too, and forgets its pane at unload", async t => {
  const { d, view, row, open } = await panes(t);
  const asked = [];
  d.app.workspace.on("file-menu", (menu, item, source, leaf) => {
    asked.push([item.path, source, leaf === view.leaf]);
    menu.addItem(entry => entry.setTitle("Bind repository to folder…"));
  });
  const titles = titlesOf(open(row.querySelector('.split-explorer-switch[data-scope="Alpha"]')));
  assert.deepEqual(asked, [["Alpha", "file-explorer-context-menu", true]]);
  for (const title of ["Bind repository to folder…", "Pane options"]) assert.ok(titles.includes(title), title);
  assert.equal(titles.includes("Show all in this pane"), false);
  assert.ok(d.plugin.contextView === view);
  await d.on(d.host.unload(PLUGIN_ID));
  assert.equal(d.plugin.contextView, null);
});
