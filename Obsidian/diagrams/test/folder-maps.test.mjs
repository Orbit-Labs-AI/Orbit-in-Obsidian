import test from "node:test";
import assert from "node:assert/strict";
import { createDiagrams, startDiagrams } from "./load-plugin.mjs";

const LABELS = { upper: "Upper", middle: "Middle", agent: "Agent" };
const nodeNames = (text) => [...text.matchAll(/\["([^"]*)"\]/g)].map((match) => match[1]);

function lookup(vault) {
  return { root: vault.getRoot(), name: "Vault", get: path => vault.getAbstractFileByPath(path) };
}

test("a folder map never draws dot folders, Archive or 私有, whatever its root says and in any letter case", async t => {
  const files = { "私有/Diary/2026/": "", "Archive/Old/Deep/": "", "Product/Spec/": "" };
  const { source, vault } = await createDiagrams(t, { files });
  const { folderMapText, parseFolderMap, folderByName, validateFolderMapSource } = source("diagrams/src/folder-map.js");
  vault.onChange("folder-created", ".obsidian");
  vault.onChange("folder-created", ".obsidian/plugins");
  const tree = lookup(vault);
  tree.get = path => vault.getAbstractFileByPath(path) ?? folderByName(tree.root, path);
  const hidden = ["Diary", "2026", "Old", "Deep", "plugins", "私有", "Archive", ".obsidian"];
  for (const source of ["root: 私有\ndepth: all", "root: 私有/Diary", "root: Archive", "root: archive/old", "root: .obsidian", "root: ARCHIVE\nagent: all"]) {
    const names = nodeNames(folderMapText(tree, parseFolderMap(source), null, LABELS));
    for (const name of hidden) assert.equal(names.includes(name), false, `${JSON.stringify(source)} drew ${name}`);
    assert.equal(names.length, 1, `${JSON.stringify(source)} draws only its not-found node`);
    assert.match(names[0], / \?$/);
    assert.throws(() => validateFolderMapSource(source, tree), /never mapped/);
  }
  const whole = nodeNames(folderMapText(tree, parseFolderMap("depth: all"), null, LABELS));
  assert.deepEqual(whole, ["Vault", "Product", "Spec"]);
});

test("a map rooted in the Agent section draws below its root: every level with agent: all, one level with agent: top, and the check refuses agent: none", async t => {
  const files = { "Memory/Projects/Orbit/Notes/": "", "Memory/Team/People/": "", "Product/Spec/Drafts/": "" };
  const { source, vault } = await createDiagrams(t, { files });
  const { folderMapText, parseFolderMap, validateFolderMapSource } = source("diagrams/src/folder-map.js");
  const tree = lookup(vault);
  assert.deepEqual(nodeNames(folderMapText(tree, parseFolderMap("root: Memory\ndepth: all\nagent: all"), null, LABELS)), ["Memory", "Projects", "Orbit", "Notes", "Team", "People"]);
  assert.deepEqual(nodeNames(folderMapText(tree, parseFolderMap("root: Memory/Projects\ndepth: all\nagent: all"), null, LABELS)), ["Projects", "Orbit", "Notes"]);
  assert.deepEqual(nodeNames(folderMapText(tree, parseFolderMap("root: Memory\ndepth: 2\nagent: all"), null, LABELS)), ["Memory", "Projects", "Orbit", "Team", "People"]);
  assert.deepEqual(nodeNames(folderMapText(tree, parseFolderMap("root: Memory"), null, LABELS)), ["Memory", "Projects", "Team"]);
  assert.deepEqual(nodeNames(folderMapText(tree, parseFolderMap("root: Memory\nagent: none"), null, LABELS)), ["Memory"]);
  assert.deepEqual(nodeNames(folderMapText(tree, parseFolderMap("root: Product\ndepth: all"), null, LABELS)), ["Product", "Spec", "Drafts"]);
  const split = { sectionOf: (path) => (path.toLowerCase().startsWith("memory") ? "agent" : "human"), paneFolders: () => null };
  assert.deepEqual(nodeNames(folderMapText(tree, parseFolderMap("root: Memory\ndepth: all\nagent: all"), split, LABELS)), ["Memory", "Projects", "Orbit", "Notes", "Team", "People"]);
  assert.throws(() => validateFolderMapSource("root: Memory\nagent: none", tree), /agent: none/);
  assert.doesNotThrow(() => validateFolderMapSource("root: Memory\nagent: all", tree));
});

test("maps with the same block share one walk of the folder tree until a folder, the panes or the language change", async t => {
  let language = "zh";
  const { plugin, vault, workspace, layout } = await startDiagrams(t, {
    files: { "Product/Spec/": "", "Memory/Tasks/": "" },
    plugins: { "orbit-identity": { api: { preferences: () => ({ language }) } } },
  });
  await layout();
  const walks = t.mock.method(vault, "getRoot");
  const first = plugin.folderMapText("depth: all");
  assert.equal(plugin.folderMapText("depth: all"), first);
  assert.equal(walks.mock.callCount(), 1);
  await vault.createFolder("Product/New");
  plugin.folderMapText("depth: all");
  assert.equal(walks.mock.callCount(), 2, "a folder event draws again");
  workspace.trigger("orbit-split-view:changed");
  plugin.folderMapText("depth: all");
  assert.equal(walks.mock.callCount(), 3, "a change of Split View's panes draws again");
  language = "en";
  plugin.folderMapText("depth: all");
  assert.equal(walks.mock.callCount(), 4, "another language draws again");
  plugin.folderMapText("depth: all");
  assert.equal(walks.mock.callCount(), 4);
});

test("only folder events redraw maps, and they count from layout-ready on", async t => {
  const { load, vault, layout, clock } = await createDiagrams(t, { files: { "Product/": "" } });
  const on = t.mock.method(vault, "on");
  const plugin = await load();
  assert.equal(on.mock.callCount(), 0, "no vault listener before layout-ready");
  const changed = [];
  plugin.folderMaps.add({ changed: () => changed.push("map") });
  await layout();
  await clock.drain();
  assert.deepEqual(on.mock.calls.map(call => call.arguments[0]).sort(), ["create", "delete", "rename"]);
  assert.deepEqual(changed, ["map"], "one check of the maps drawn before layout-ready");
  await vault.create("Product/Note.md", "");
  await clock.drain();
  assert.deepEqual(changed, ["map"], "a file event draws nothing");
  await vault.rename(vault.getFolderByPath("Product"), "Sub");
  await clock.drain();
  assert.deepEqual(changed, ["map", "map"]);
});

test("a suite event redraws folder maps and relabels buttons only when the language changed; an open settings page follows every event", async t => {
  let language = "zh";
  const plugins = { "orbit-identity": { api: { preferences: () => ({ language }) } } };
  const { plugin, doc, workspace } = await startDiagrams(t, { plugins });
  const changed = [];
  plugin.folderMaps.add({ changed: () => changed.push(plugin.t().mapUpper) });
  const queries = t.mock.method(doc.body, "querySelectorAll");
  const shown = t.mock.method(plugin.settingTab, "display", () => {});
  doc.body.appendChild(plugin.settingTab.containerEl);
  for (const name of ["orbit-identity:changed", "orbit-identity:loaded", "orbit-sync:team-settings"]) workspace.trigger(name);
  assert.deepEqual(changed, []);
  assert.equal(queries.mock.callCount(), 0);
  assert.equal(shown.mock.callCount(), 3);
  language = "en";
  workspace.trigger("orbit-identity:preferences");
  assert.deepEqual(changed, ["Upper"]);
  assert.equal(queries.mock.callCount(), 1);
});

test("a folder map in a popout window swaps in its new drawing on that window's frames", async t => {
  const { plugin, dom, win, source, clock } = await startDiagrams(t, {
    files: { "Product/": "" }, markdownRenderer: { async render() {} },
  });
  const { FolderMap } = source("diagrams/src/folder-map.js");
  const popout = dom.openWindow();
  const mainFrames = t.mock.method(win, "requestAnimationFrame");
  const popoutFrames = t.mock.method(popout, "requestAnimationFrame");
  const host = popout.document.body.createDiv();
  const old = host.createDiv("orbit-folder-map-body");
  const map = new FolderMap(plugin, host, "depth: all", "Map.md");
  plugin.folderMaps.add(map);
  let finished = false;
  const drawing = map.draw().then(() => { finished = true; });
  await clock.settle();
  assert.equal(finished, false, "the new drawing waits for a frame before it takes the old one's place");
  assert.equal(popoutFrames.mock.callCount(), 1);
  await clock.frame();
  assert.equal(finished, false);
  assert.equal(popoutFrames.mock.callCount(), 2);
  await clock.frame();
  assert.equal(finished, true, "two frames of the popout window are enough, whatever the main window does");
  await drawing;
  assert.equal(mainFrames.mock.callCount(), 0);
  assert.equal(old.isConnected, false);
  assert.equal(host.children.length, 1);
  assert.equal(host.children[0].classList.contains("is-pending"), false);
});

test("with Pele a folder map whose folders changed takes its new text in the drawing on screen, without drawing the block again", async t => {
  const inners = [];
  const pele = {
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
      win.pele.mount(div, markdown.split("\n").slice(1, -1).join("\n"), {});
    },
  };
  const { plugin, source, doc, win, vault, workspace, layout, clock } = await startDiagrams(t, {
    files: { "Product/": "" }, pele, markdownRenderer, apiVersion: "1.15.1",
  });
  const { FolderMap } = source("diagrams/src/folder-map.js");
  await layout();
  assert.equal(plugin.peleMode, true);
  const host = doc.body.createDiv();
  const map = new FolderMap(plugin, host, "depth: all", "Map.md");
  plugin.folderMaps.add(map);
  await map.draw();
  assert.equal(renders.length, 1);
  assert.equal(inners.length, 1);

  await vault.createFolder("Design");
  await clock.drain();

  assert.equal(renders.length, 1, "the block is not drawn a second time");
  assert.equal(inners.length, 1);
  assert.equal(inners[0].updates.length, 1);
  assert.match(inners[0].updates[0], /\["Design"\]/);
  assert.equal(host.children.length, 1);
  const update = inners[0].update;
  inners[0].update = () => { throw new Error("Pele failed"); };
  await vault.createFolder("Release");
  workspace.trigger("orbit-split-view:changed");
  await clock.drain();
  assert.equal(map.stale, true);
  assert.doesNotMatch(inners[0].source, /Release/);
  inners[0].update = update;
  workspace.trigger("orbit-split-view:changed");
  await clock.drain();
  assert.match(inners[0].source, /Release/);
  assert.equal(inners[0].updates.length, 2);
  inners[0].update = () => { inners[0].error = new Error("Pele reports the failure without throwing"); };
  await vault.createFolder("Support");
  workspace.trigger("orbit-split-view:changed");
  await clock.drain();
  assert.equal(map.stale, true);
  Object.assign(inners[0], { update, error: undefined });
  workspace.trigger("orbit-split-view:changed");
  await clock.drain();
  assert.match(inners[0].source, /Support/);
  assert.equal(map.stale, false);
  assert.equal(renders.length, 1);
});

test("loading Diagrams sorts nothing: the first folder map creates the one collator that later maps reuse", async t => {
  let made = 0;
  const globals = {
    Intl: { Collator: class extends Intl.Collator { constructor(...args) { super(...args); made++; } } },
  };
  const { source, vault } = await createDiagrams(t, { globals, files: { "B/": "", "A/": "", "图/": "" } });
  const { folderMapText, parseFolderMap } = source("diagrams/src/folder-map.js");
  assert.equal(made, 0);
  const order = new Intl.Collator("zh-CN", { numeric: true });
  assert.deepEqual(nodeNames(folderMapText(lookup(vault), parseFolderMap(""), null, LABELS)), ["Vault", ...["B", "A", "图"].sort(order.compare)]);
  folderMapText(lookup(vault), parseFolderMap("depth: 1"), null, LABELS);
  assert.equal(made, 1);
});

async function mapWithRenderer(t) {
  const versions = [];
  const state = { fail: false, blank: false };
  const markdownRenderer = {
    async render(_app, _markdown, container, _path, component) {
      const version = { component, stops: 0 };
      component.register(() => { version.stops++; });
      versions.push(version);
      if (state.fail) throw new Error("render");
      if (!state.blank) container.createDiv("mermaid").createSvg("svg");
    },
  };
  const { plugin, source, doc, clock, notices } = await startDiagrams(t, {
    files: { "Docs/One/Two/": "" }, markdownRenderer, apiVersion: "1.14.0",
  });
  const { FolderMap } = source("diagrams/src/folder-map.js");
  const host = doc.body.createDiv();
  const map = new FolderMap(plugin, host, "depth: 1", "Map.md");
  plugin.folderMaps.add(map);
  return { map, host, versions, state, doc, clock, notices };
}

test("a failed or empty folder-map replacement keeps the working drawing alive until a retry succeeds", async (t) => {
  const { map, host, versions, state, clock, notices } = await mapWithRenderer(t);
  await map.draw();
  const original = host.querySelector("svg");
  assert.ok(original);
  map.source = "depth: 2";
  for (const mode of ["fail", "blank"]) {
    state[mode] = true;
    await clock.until(map.draw());
    state[mode] = false;
    assert.ok(host.querySelector("svg") === original);
    assert.ok(map.drawn === versions[0].component);
    assert.equal(map.stale, true);
    assert.equal(versions[0].stops, 0);
    assert.equal(versions.at(-1).stops, 1);
    assert.equal(host.children.length, 1);
  }
  await clock.until(map.draw());
  assert.ok(host.querySelector("svg") && host.querySelector("svg") !== original);
  assert.equal(versions[0].stops, 1);
  assert.deepEqual(notices.map(notice => notice.messageEl.textContent), ["文件夹地图绘制失败，笔记未改动。"]);
  assert.equal(map.stale, false);
});

test("an initial folder-map failure explains the missing drawing and retries on the same source", async (t) => {
  const { map, host, state, clock } = await mapWithRenderer(t);
  state.fail = true;
  await map.draw();
  assert.ok(host.querySelector(".pele-error")?.textContent);
  state.fail = false;
  await clock.until(map.draw());
  assert.ok(host.querySelector("svg"));
  assert.ok(!host.querySelector(".pele-error"));
});

test("a folder map disconnected between swap frames keeps its current drawing and cancels pending work on unload", async (t) => {
  const { map, host, versions, doc, clock } = await mapWithRenderer(t);
  await map.draw();
  map.source = "depth: 2";
  const pending = map.draw();
  await clock.settle();
  await clock.frame();
  host.remove();
  await clock.frame();
  await pending;
  assert.ok(map.drawn === versions[0].component);
  assert.equal(map.stale, true);
  doc.body.appendChild(host);
  const retry = map.draw();
  await clock.settle();
  await clock.frame();
  assert.ok(clock.size > 0);
  map.onunload();
  assert.equal(clock.size, 0);
  await retry;
  assert.deepEqual(versions.map(c => c.stops), [1, 1, 1]);
});

test("a newer folder-map render supersedes a pending swap without discarding the displayed drawing", async (t) => {
  const { map, host, versions, clock } = await mapWithRenderer(t);
  await map.draw();
  map.source = "depth: 2";
  const earlier = map.draw();
  await clock.settle();
  await clock.frame();
  map.source = "depth: 3";
  const latest = map.draw();
  await earlier;
  assert.ok(map.drawn === versions[0].component);
  assert.equal(versions[1].stops, 1);
  await clock.until(latest);
  assert.ok(map.drawn === versions[2].component);
  assert.equal(host.children.length, 1);
  assert.deepEqual(versions.map(c => c.stops), [1, 1, 0]);
});

test("FullView bounds zoom on a zero-size diagram and closing a folder map releases a render still in progress", async t => {
  const pending = Promise.withResolvers();
  let componentUnloaded = 0;
  const markdownRenderer = {
    render(_app, _text, _container, _path, component) {
      component.register(() => { componentUnloaded++; });
      return pending.promise;
    },
  };
  const { plugin, source, doc, dom } = await startDiagrams(t, { markdownRenderer });
  const { FullView } = source("diagrams/src/full-view.js");
  const { FolderMap } = source("diagrams/src/folder-map.js");
  const zeroSvg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  zeroSvg.setAttribute("viewBox", "0 0 0 0");
  zeroSvg.viewBox = { baseVal: { x: 0, y: 0, width: 0, height: 0 } };
  dom.place(zeroSvg, { width: 0, height: 0 });
  const modal = new FullView(plugin, zeroSvg);
  modal.open();
  dom.place(modal.stage, { left: 0, top: 0, width: 0, height: 0 });
  modal.fitView();
  assert.equal(Number.isFinite(modal.scale), true);
  assert.equal(modal.scale, 1);
  modal.zoom(1000, 0, 0);
  assert.equal(modal.scale <= 8, true);
  modal.zoom(0.0001, 0, 0);
  assert.equal(modal.scale >= 0.1, true);
  modal.close();

  const fmap = new FolderMap(plugin, doc.body.createDiv(), "depth: 2", "Folders.md");
  const drawing = fmap.draw();
  fmap.onunload();
  pending.resolve();
  await drawing;
  assert.ok(fmap.drawn === null);
  assert.equal(componentUnloaded, 1);
});
