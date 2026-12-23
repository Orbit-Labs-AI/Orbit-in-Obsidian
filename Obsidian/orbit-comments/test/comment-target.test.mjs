import { test } from "node:test";
import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const PLAN = "Notes/plan.md", PART = "Notes/part.md", OTHER = "Notes/other.md";
const TEXTS = { [PLAN]: "We ship on Friday.", [PART]: "The build may slip.", [OTHER]: "Something else." };

async function readingScene(t) {
  const host = createObsidian({ files: TEXTS }), { app, workspace, vault, clock } = host, box = host.sandbox(), core = name => box.source("orbit-core/comments/" + name);
  t.after(() => host.dispose());
  await host.start();
  const { CommentsCorePlugin } = core("plugin-core.js"), { trackReadingSelection } = core("reading-selection.js"), { readingRail } = core("margin.js"), { CommentsSidebarView } = core("sidebar.js");
  const { Component } = host.obsidian, owner = new Component(), took = [];
  const comments = { healthy: () => true, document: path => ({ path, documentHash: path }), pathThreads: async () => [], location: () => ({}) }, provider = { comments, getActor: () => "alice" };
  owner.load();
  const plugin = Object.assign(new CommentsCorePlugin(app, { id: "orbit-comments" }), {
    active: true, adapter: box.source("orbit-comments/src/team-adapter.js").TEAM_ADAPTER, settings: {}, drafts: new Map(), toolbars: new Map(), toolbarLifetimes: new Map(),
    rails: new Set(), bubbles: new Map(), readingSections: new Map(), discussions: new Set(),
    sourceSnapshots: new Map(Object.entries(TEXTS).map(([path, text]) => [path, { hash: path, text, file: vault.getFileByPath(path) }])),
    provider: () => provider,
    captureReading: async (path, snap, from, to) => { took.push(snap.text.slice(from, to)); },
    captureDocument: async view => { took.push(view.file.path); },
  });
  const open = async path => {
    const leaf = workspace.getLeaf("tab"), file = vault.getFileByPath(path);
    await leaf.openFile(file, { state: { mode: "preview" } });
    const page = leaf.view.previewMode.containerEl;
    page.textContent = "";
    return { leaf, view: leaf.view, page, passage: render(page, path) };
  };
  const render = (parent, path) => {
    const section = parent.createDiv(), text = section.createEl("p", { text: TEXTS[path] }).firstChild;
    trackReadingSelection({ el: section, path, file: vault.getFileByPath(path), info: { text: TEXTS[path], lineStart: 0, lineEnd: 0 } }, plugin, owner);
    return text;
  };
  const select = (node, from, to) => {
    const { ownerDocument: doc } = node, selection = doc.getSelection(), range = doc.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    selection.removeAllRanges();
    if (to > from) selection.addRange(range);
    doc.dispatchEvent(new doc.defaultView.Event("pointerup"));
  };
  const margin = pane => { const rail = readingRail(plugin, pane.view, pane.page); t.after(() => rail.destroy()); return rail.add; };
  const sidebar = async () => { const view = new CommentsSidebarView(workspace.getLeaf("tab"), plugin); view.load(); await view.onOpen(); t.after(() => view.onClose()); return view.addButton; };
  const press = async button => { took.length = 0; button.click(); await clock.settle(); return [...took]; };
  return { workspace, plugin, open, render, select, margin, sidebar, press };
}

test("in Reading view the buttons of the margin and of the sidebar comment on the selected passage, and on the whole page when nothing is selected", async t => {
  const scene = await readingScene(t), plan = await scene.open(PLAN), buttons = { margin: scene.margin(plan), sidebar: await scene.sidebar() };
  scene.workspace.setActiveLeaf(plan.leaf);
  for (const [name, button] of Object.entries(buttons)) {
    scene.select(plan.passage, 3, 7);
    assert.deepEqual(await scene.press(button), ["ship"], name);
    scene.select(plan.passage, 0, 0);
    assert.deepEqual(await scene.press(button), [PLAN], name);
  }
});

test("a passage selected in an embedded page counts for the page around it, and one selected in another pane does not", async t => {
  const scene = await readingScene(t), other = await scene.open(OTHER), plan = await scene.open(PLAN), buttons = { margin: scene.margin(plan), sidebar: await scene.sidebar() };
  const embedded = scene.render(plan.page.createDiv("markdown-embed"), PART);
  scene.workspace.setActiveLeaf(plan.leaf);
  for (const [name, button] of Object.entries(buttons)) {
    scene.select(embedded, 4, 9);
    assert.deepEqual(await scene.press(button), ["build"], name);
    scene.select(other.passage, 0, 9);
    assert.deepEqual(await scene.press(button), [PLAN], name);
  }
});
