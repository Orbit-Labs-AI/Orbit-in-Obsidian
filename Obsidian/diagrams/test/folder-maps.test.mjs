import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

const LABELS = { upper: "Upper", middle: "Middle", agent: "Agent" };
const nodeNames = (text) => [...text.matchAll(/\["([^"]*)"\]/g)].map((match) => match[1]);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) await tick();
}

function lookup(app) {
  return { root: app.vault.getRoot(), name: "Vault", get: (path) => app.vault.getAbstractFileByPath(path) };
}

test("a folder map never draws dot folders, Archive or 私有, whatever its root says and in any letter case", () => {
  const dom = createDomHarness();
  const { folderMapText, parseFolderMap, folderByName, validateFolderMapSource, restoreGlobals } = loadDiagrams(
    ["folderMapText", "parseFolderMap", "folderByName", "validateFolderMapSource"],
    { dom },
  );
  try {
    const app = createFakeApp({ treeSpec: { "私有": { Diary: { 2026: {} } }, Archive: { Old: { Deep: {} } }, ".obsidian": { plugins: {} }, Product: { Spec: {} } } });
    const root = app.vault.getRoot();
    const vault = { root, name: "Vault", get: (path) => app.vault.getAbstractFileByPath(path) ?? folderByName(root, path) };
    const hidden = ["Diary", "2026", "Old", "Deep", "plugins", "私有", "Archive", ".obsidian"];
    for (const source of ["root: 私有\ndepth: all", "root: 私有/Diary", "root: Archive", "root: archive/old", "root: .obsidian", "root: ARCHIVE\nagent: all"]) {
      const names = nodeNames(folderMapText(vault, parseFolderMap(source), null, LABELS));
      for (const name of hidden) assert.equal(names.includes(name), false, `${JSON.stringify(source)} drew ${name}`);
      assert.equal(names.length, 1, `${JSON.stringify(source)} draws only its not-found node`);
      assert.match(names[0], / \?$/);
      assert.throws(() => validateFolderMapSource(source, vault), /never mapped/);
    }
    const whole = nodeNames(folderMapText(vault, parseFolderMap("depth: all"), null, LABELS));
    assert.deepEqual(whole, ["Vault", "Product", "Spec"]);
  } finally {
    restoreGlobals();
  }
});

test("a map rooted in the Agent section draws below its root: every level with agent: all, one level with agent: top, and the check refuses agent: none", () => {
  const dom = createDomHarness();
  const { folderMapText, parseFolderMap, validateFolderMapSource, restoreGlobals } = loadDiagrams(
    ["folderMapText", "parseFolderMap", "validateFolderMapSource"],
    { dom },
  );
  try {
    const app = createFakeApp({ treeSpec: { Memory: { Projects: { Orbit: { Notes: {} } }, Team: { People: {} } }, Product: { Spec: { Drafts: {} } } } });
    const vault = lookup(app);
    assert.deepEqual(nodeNames(folderMapText(vault, parseFolderMap("root: Memory\ndepth: all\nagent: all"), null, LABELS)), ["Memory", "Projects", "Orbit", "Notes", "Team", "People"]);
    assert.deepEqual(nodeNames(folderMapText(vault, parseFolderMap("root: Memory/Projects\ndepth: all\nagent: all"), null, LABELS)), ["Projects", "Orbit", "Notes"]);
    assert.deepEqual(nodeNames(folderMapText(vault, parseFolderMap("root: Memory\ndepth: 2\nagent: all"), null, LABELS)), ["Memory", "Projects", "Orbit", "Team", "People"]);
    assert.deepEqual(nodeNames(folderMapText(vault, parseFolderMap("root: Memory"), null, LABELS)), ["Memory", "Projects", "Team"]);
    assert.deepEqual(nodeNames(folderMapText(vault, parseFolderMap("root: Memory\nagent: none"), null, LABELS)), ["Memory"]);
    assert.deepEqual(nodeNames(folderMapText(vault, parseFolderMap("root: Product\ndepth: all"), null, LABELS)), ["Product", "Spec", "Drafts"]);
    const split = { sectionOf: (path) => (path.toLowerCase().startsWith("memory") ? "agent" : "human"), paneFolders: () => null };
    assert.deepEqual(nodeNames(folderMapText(vault, parseFolderMap("root: Memory\ndepth: all\nagent: all"), split, LABELS)), ["Memory", "Projects", "Orbit", "Notes", "Team", "People"]);
    assert.throws(() => validateFolderMapSource("root: Memory\nagent: none", vault), /agent: none/);
    assert.doesNotThrow(() => validateFolderMapSource("root: Memory\nagent: all", vault));
  } finally {
    restoreGlobals();
  }
});

test("maps with the same block share one walk of the folder tree until a folder, the panes or the language change", async () => {
  const dom = createDomHarness();
  let language = "zh";
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  try {
    const app = createFakeApp({
      treeSpec: { Product: { Spec: {} }, Memory: { Tasks: {} } },
      plugins: { "orbit-identity": { api: { preferences: () => ({ language }) } } },
    });
    let walks = 0;
    const getRoot = app.vault.getRoot;
    app.vault.getRoot = () => { walks++; return getRoot(); };
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    app.workspace.flushLayoutReady();
    const first = plugin.folderMapText("depth: all");
    assert.equal(plugin.folderMapText("depth: all"), first);
    assert.equal(walks, 1);
    app.workspace.trigger("vault:create", { path: "Product/New", children: [] });
    plugin.folderMapText("depth: all");
    assert.equal(walks, 2, "a folder event draws again");
    app.workspace.trigger("orbit-split-view:changed");
    plugin.folderMapText("depth: all");
    assert.equal(walks, 3, "a change of Split View's panes draws again");
    language = "en";
    plugin.folderMapText("depth: all");
    assert.equal(walks, 4, "another language draws again");
    plugin.folderMapText("depth: all");
    assert.equal(walks, 4);
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("only folder events redraw maps, and they count from layout-ready on", async () => {
  const dom = createDomHarness();
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  try {
    const app = createFakeApp({ treeSpec: { Product: {} } });
    const listeners = new Map();
    const on = app.vault.on;
    app.vault.on = (name, callback) => { listeners.set(name, callback); return on(name, callback); };
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    assert.equal(listeners.size, 0, "no vault listener before layout-ready");
    const changed = [];
    plugin.folderMaps.add({ changed: () => changed.push("map") });
    app.workspace.flushLayoutReady();
    assert.deepEqual([...listeners.keys()].sort(), ["create", "delete", "rename"]);
    assert.deepEqual(changed, ["map"], "one check of the maps drawn before layout-ready");
    listeners.get("create")({ path: "Product/Note.md", extension: "md" });
    assert.deepEqual(changed, ["map"], "a file event draws nothing");
    listeners.get("rename")({ path: "Product/Sub", children: [] });
    assert.deepEqual(changed, ["map", "map"]);
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("a suite event redraws folder maps and relabels buttons only when the language changed; an open settings page follows every event", async () => {
  const dom = createDomHarness();
  let language = "zh";
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  try {
    const app = createFakeApp({ plugins: { "orbit-identity": { api: { preferences: () => ({ language }) } } } });
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const changed = [];
    plugin.folderMaps.add({ changed: () => changed.push(plugin.t().mapUpper) });
    let bodyQueries = 0;
    const query = dom.doc.body.querySelectorAll;
    dom.doc.body.querySelectorAll = (selector) => { bodyQueries++; return query(selector); };
    let shown = 0;
    plugin.settingTab.display = () => { shown++; };
    dom.doc.body.appendChild(plugin.settingTab.containerEl);
    for (const name of ["orbit-identity:changed", "orbit-identity:loaded", "orbit-sync:team-settings"]) app.workspace.trigger(name);
    assert.deepEqual(changed, []);
    assert.equal(bodyQueries, 0);
    assert.equal(shown, 3);
    language = "en";
    app.workspace.trigger("orbit-identity:preferences");
    assert.deepEqual(changed, ["Upper"]);
    assert.equal(bodyQueries, 1);
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("a folder map in a popout window swaps in its new drawing on that window's frames", async () => {
  const dom = createDomHarness();
  const popout = createDomHarness();
  const mainFrames = [];
  const popoutFrames = [];
  dom.win.requestAnimationFrame = (run) => mainFrames.push(run);
  popout.win.requestAnimationFrame = (run) => popoutFrames.push(run);
  popout.win.cancelAnimationFrame = () => {};
  popout.win.setTimeout = () => 0;
  popout.win.clearTimeout = () => {};
  const { DiagramsPlugin, FolderMap, restoreGlobals } = loadDiagrams(["DiagramsPlugin", "FolderMap"], { dom });
  try {
    const app = createFakeApp({ treeSpec: { Product: {} } });
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const host = popout.doc.createElement("div");
    popout.doc.body.appendChild(host);
    const old = popout.doc.createElement("div");
    old.className = "orbit-folder-map-body";
    host.appendChild(old);
    const map = new FolderMap(plugin, host, "depth: all", "Map.md");
    plugin.folderMaps.add(map);
    let finished = false;
    map.draw().then(() => { finished = true; });
    await settle();
    assert.equal(finished, false, "the new drawing waits for a frame before it takes the old one's place");
    assert.equal(popoutFrames.length, 1);
    popoutFrames.shift()();
    assert.equal(popoutFrames.length, 1);
    popoutFrames.shift()();
    await settle();
    assert.equal(finished, true, "two frames of the popout window are enough, whatever the main window does");
    assert.equal(mainFrames.length, 0);
    assert.equal(old.isConnected, false);
    assert.equal(host.children.length, 1);
    assert.equal(host.children[0].classList.contains("is-pending"), false);
    map.onunload();
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("with Pele a folder map whose folders changed takes its new text in the drawing on screen, without drawing the block again", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "pele");
  const dom = createDomHarness();
  const inners = [];
  globalThis.pele = {
    mount(el, source) {
      const inner = { source, result: {}, error: undefined, updates: [], update(next) { inner.updates.push(next); inner.source = next; }, refresh() {}, destroy() {} };
      inners.push(inner);
      return inner;
    },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
  const renders = [];
  const markdownRenderer = {
    async render(app, markdown, container) {
      renders.push(markdown);
      const div = container.ownerDocument.createElement("div");
      div.className = "mermaid";
      container.appendChild(div);
      globalThis.pele.mount(div, markdown.split("\n").slice(1, -1).join("\n"), {});
    },
  };
  const { DiagramsPlugin, FolderMap, restoreGlobals } = loadDiagrams(["DiagramsPlugin", "FolderMap"], { dom, markdownRenderer, apiVersion: "1.15.1" });
  try {
    const app = createFakeApp({ treeSpec: { Product: {} } });
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    app.workspace.flushLayoutReady();
    assert.equal(plugin.peleMode, true);
    const host = dom.doc.createElement("div");
    dom.doc.body.appendChild(host);
    const map = new FolderMap(plugin, host, "depth: all", "Map.md");
    plugin.folderMaps.add(map);
    await map.draw();
    assert.equal(renders.length, 1);
    assert.equal(inners.length, 1);

    const root = app.vault.getRoot();
    root.children.push({ name: "Design", path: "Design", parent: root, isRoot: () => false, children: [] });
    plugin.foldersChanged();
    await settle();

    assert.equal(renders.length, 1, "the block is not drawn a second time");
    assert.equal(inners.length, 1);
    assert.equal(inners[0].updates.length, 1);
    assert.match(inners[0].updates[0], /\["Design"\]/);
    assert.equal(host.children.length, 1);
    map.onunload();
    plugin.onunload();
  } finally {
    restoreGlobals();
    if (before) Object.defineProperty(globalThis, "pele", before);
    else delete globalThis.pele;
  }
});

test("loading Diagrams sorts nothing: the first folder map creates the one collator that later maps reuse", () => {
  const dom = createDomHarness();
  const Collator = Intl.Collator;
  let made = 0;
  Intl.Collator = function CountingCollator(...args) { made++; return new Collator(...args); };
  try {
    const { folderMapText, parseFolderMap, restoreGlobals } = loadDiagrams(["folderMapText", "parseFolderMap"], { dom });
    try {
      assert.equal(made, 0);
      const app = createFakeApp({ treeSpec: { B: {}, A: {}, "图": {} } });
      const order = new Collator("zh-CN", { numeric: true });
      assert.deepEqual(nodeNames(folderMapText(lookup(app), parseFolderMap(""), null, LABELS)), ["Vault", ...["B", "A", "图"].sort(order.compare)]);
      folderMapText(lookup(app), parseFolderMap("depth: 1"), null, LABELS);
      assert.equal(made, 1);
    } finally {
      restoreGlobals();
    }
  } finally {
    Intl.Collator = Collator;
  }
});
