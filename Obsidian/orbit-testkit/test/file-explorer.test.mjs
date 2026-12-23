import assert from "node:assert/strict";
import { test } from "node:test";
import { createObsidian } from "../obsidian.mjs";
import { FILE_EXPLORER, sidebarWith } from "../obsidian/file-explorer.mjs";

async function explorer(t, files, options) {
  const host = createObsidian({ ...options, fileExplorer: true, files: { ".obsidian/app.json": JSON.stringify({ alwaysUpdateLinks: true }), ".obsidian/workspace.json": JSON.stringify(sidebarWith(FILE_EXPLORER)), ...files } });
  t.after(async () => {
    await host.clock.until(host.dispose());
    host.clock.assertIdle();
  });
  await host.clock.until(host.start());
  await host.clock.advance(100);
  const [{ view }] = host.workspace.getLeavesOfType(FILE_EXPLORER);
  const shown = () => [...view.navFileContainerEl.querySelectorAll("[data-path]")].map(el => el.dataset.path);
  const row = path => view.fileItems[path].selfEl;
  return { ...host, view, shown, row, later: () => host.clock.advance(300) };
}

test("folders come first, files follow the chosen order, and only open folders are drawn", async t => {
  const { dom, view, vault, shown, row, later } = await explorer(t, { "b 10.md": "", "b 9.md": "", "Work/z.md": "", "Archive/y.md": "" });
  assert.deepEqual(shown(), ["Archive", "Work", "b 9.md", "b 10.md"]);
  dom.click(row("Work"));
  await later();
  assert.deepEqual(shown(), ["Archive", "Work", "Work/z.md", "b 9.md", "b 10.md"]);
  view.setSortOrder("alphabeticalReverse");
  assert.deepEqual(shown().slice(-2), ["b 10.md", "b 9.md"]);
  await vault.create("Work/a.md", "");
  await vault.rename(vault.getFileByPath("Work/z.md"), "Work/c.md");
  await vault.delete(vault.getFileByPath("b 9.md"));
  await later();
  assert.deepEqual(shown(), ["Archive", "Work", "Work/c.md", "Work/a.md", "b 10.md"]);
  view.tree.setSearchFilter(item => item.file.name === "a.md");
  await later();
  assert.deepEqual([...view.navFileContainerEl.querySelectorAll(".tree-item:not(.is-filtered-out) > [data-path]")].map(el => el.dataset.path), ["Work", "Work/a.md"]);
});

test("the toolbar stands with the list in one box in Obsidian 1.15.1 and beside the view's content in 1.16.2", async t => {
  const inside = await explorer(t, { "a.md": "" });
  const classes = el => [...el.children].map(child => child.className);
  assert.deepEqual(classes(inside.view.containerEl), ["nav-header", "nav-files-container"]);
  const beside = await explorer(t, { "a.md": "" }, { version: "1.16.2" });
  assert.deepEqual(classes(beside.view.containerEl), ["nav-header", "view-header", "view-content"]);
  assert.deepEqual(classes(beside.view.contentEl), ["nav-files-container"]);
  assert.deepEqual(beside.shown(), ["a.md"]);
});

test("a list behind another tab waits with its order until it is shown again", async t => {
  const { view, vault, shown, later } = await explorer(t, { "a.md": "" });
  view.containerEl.hide();
  await vault.create("b.md", "");
  await later();
  assert.deepEqual(shown(), ["a.md"]);
  view.containerEl.show();
  await later();
  assert.deepEqual(shown(), ["a.md", "b.md"]);
});

test("a drag says where the item would go, moves it with its links and forgets what was dragged", async t => {
  const { dom, app, disk, row, later } = await explorer(t, { "a.md": "", "Work/link.md": "[[a]]", "Work/a.md": "other" });
  const seen = [];
  dom.document.addEventListener("dragover", () => seen.push(app.dragManager.action), { once: false });
  dom.drag(row("a.md"), row("Work"));
  await later();
  assert.match(seen.at(-1), /Work/);
  assert.deepEqual(disk.paths("Work"), ["Work/a 1.md", "Work/a.md", "Work/link.md"]);
  assert.equal(disk.text("Work/link.md"), "[[a 1]]");
  assert.equal(app.dragManager.draggable, null);
  dom.drag(row("Work"), row("Work"));
  await later();
  assert.ok(disk.exists("Work/link.md"), "a folder does not move into itself");
});

test("files from the system go into the folder under the pointer, or to the top in the empty area", async t => {
  const { dom, disk, view, row, later } = await explorer(t, { "Work/a.png": "old" });
  const picture = [{ name: "a.png", arrayBuffer: async () => Buffer.from("new") }];
  dom.dropFiles(row("Work"), picture);
  dom.dropFiles(view.navFileContainerEl, picture);
  await later();
  assert.deepEqual([disk.text("Work/a 1.png"), disk.text("a.png"), disk.text("Work/a.png")], ["new", "new", "old"]);
});

test("cut and copy put the selection on the clipboard; paste goes to the focused folder", async t => {
  const { dom, disk, view, later } = await explorer(t, { "a.md": "a", "Work/b.md": "b", "Other/c.md": "c" });
  const event = () => ({ preventDefault() {}, clipboardData: new dom.DataTransfer() });
  const take = (method, ...paths) => {
    const taken = event();
    view.tree.clearSelectedDoms();
    for (const path of paths) view.tree.selectItem(view.fileItems[path]);
    view[method](taken);
    return taken;
  };
  const paste = async (taken, path) => {
    view.tree.setFocusedItem(view.fileItems[path]);
    await view.handlePaste(taken);
    await later();
  };
  await paste(take("handleCopy", "a.md", "Work", "Work/b.md"), "Other");
  assert.deepEqual(disk.paths("Other"), ["Other/Work/b.md", "Other/a.md", "Other/c.md"]);
  await paste(take("handleCut", "a.md"), "Other/c.md");
  assert.deepEqual([disk.exists("a.md"), disk.text("Other/a 1.md")], [false, "a"]);
});

test("the menu of a row renames in place, and a name that is taken stays open with the reason", async t => {
  const { dom, disk, menus, view, row, later } = await explorer(t, { "a.md": "a", "b.md": "b" });
  const rename = async name => {
    if (!view.fileBeingRenamed) {
      dom.rightClick(row("a.md"));
      dom.click([...menus].at(-1).items.find(item => item.iconEl.querySelector(".lucide-edit-3")).dom);
      await later();
    }
    view.fileItems[view.fileBeingRenamed.path].innerEl.setText(name);
    dom.press("Enter");
    await later();
  };
  await rename("b");
  assert.equal(disk.text("a.md"), "a");
  assert.match(row("a.md").getAttribute("aria-label"), /exists/);
  await rename("c");
  assert.deepEqual([disk.text("c.md"), view.fileBeingRenamed], ["a", null]);
});
