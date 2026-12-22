import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createDiagrams, startDiagrams, settingsPath } from "./load-plugin.mjs";

function fakePele(log = []) {
  return {
    mount(el, text, options) {
      log.push({ el, text, options });
      return { source: text, result: {}, error: undefined, update() {}, refresh() {}, destroy() {} };
    },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
}

function watchRenders(t, workspace) {
  const triggers = [];
  const ref = workspace.on("post-processor-change", () => triggers.push("post-processor-change"));
  t.after(() => workspace.offref(ref));
  return triggers;
}

test("onload never loads Mermaid or Pele: on Obsidian 1.15 the plugin wraps Pele when Obsidian's script assigns it", async t => {
  const mounted = [];
  const pele = fakePele(mounted);
  const loadMermaid = t.mock.fn();
  const { plugin, doc, win, unload } = await startDiagrams(t, { apiVersion: "1.15.1", loadMermaid });
  assert.equal(loadMermaid.mock.callCount(), 0);
  assert.equal(plugin.peleMode, true);
  assert.ok(doc.body.classList.contains("orbit-diagrams-pele"));
  assert.equal(typeof Object.getOwnPropertyDescriptor(win, "pele")?.set, "function");

  win.renderer = pele;
  const context = vm.createContext(win);
  vm.runInContext('"use strict";var pele=(()=>window.renderer)();', context);
  assert.ok(win.pele !== pele);
  assert.ok(Object.getPrototypeOf(win.pele) === pele);
  assert.ok(vm.runInContext("pele", context) === win.pele);
  assert.equal(Object.getOwnPropertyDescriptor(win, "pele").set, undefined);

  const div = doc.body.createDiv("mermaid");
  const handle = win.pele.mount(div, "flowchart LR\n  A --> B", {});
  assert.ok(plugin.handles.get(div) === handle);
  assert.equal(mounted.length, 1);
  assert.equal(loadMermaid.mock.callCount(), 0);
  await unload();
  assert.ok(win.pele === pele);
});

test("a plugin that unloads before Pele loads leaves no watch on the global behind", async t => {
  const { win, workspace, load, unload } = await createDiagrams(t, { apiVersion: "1.15.0" });
  const triggers = watchRenders(t, workspace);
  await load();
  assert.ok(Object.getOwnPropertyDescriptor(win, "pele"));
  await unload();
  assert.equal(Object.getOwnPropertyDescriptor(win, "pele"), undefined);
  assert.deepEqual(triggers, []);
});

test("drawings made before the plugin ran are purged and drawn again through it, and Obsidian renders again only when something was removed", async t => {
  const { doc, win, workspace, load, layout, unload } = await createDiagrams(t, { pele: fakePele() });
  const triggers = watchRenders(t, workspace);
  const plugin = await load();
  const view = doc.body.createDiv("workspace-leaf-content").createDiv("markdown-preview-view");
  const known = view.createDiv("mermaid");
  plugin.deferrable = () => false;
  win.pele.mount(known, "flowchart LR\n  A --> B", {});
  await layout();
  assert.deepEqual(triggers, [], "every drawing went through the plugin: no second render");
  assert.equal(known.isConnected, true);

  await unload();
  triggers.length = 0;
  const before = view.createDiv("mermaid");
  await load();
  assert.equal(before.isConnected, false, "a drawing from before the plugin ran is purged");
  assert.deepEqual(triggers, ["post-processor-change"]);
});

test("a Pele global that cannot be wrapped leaves Obsidian's drawings alone: no purge, no restyle and no second render", async t => {
  const { doc, win, workspace, load, layout, unload } = await createDiagrams(t);
  const pele = fakePele();
  Object.defineProperty(win, "pele", { value: pele, configurable: true, writable: false });
  const triggers = watchRenders(t, workspace);
  const plugin = await load();
  const view = doc.body.createDiv("workspace-leaf-content").createDiv("markdown-preview-view");
  const drawn = view.createDiv("mermaid");
  await layout();
  plugin.redrawAll(true);
  assert.equal(drawn.isConnected, true);
  assert.deepEqual(triggers, []);
  await unload();
  assert.equal(drawn.isConnected, true);
  assert.deepEqual(triggers, []);
  assert.ok(win.pele === pele);
});

test("the Redraw command registers before the settings read and takes the saved language when it completes", async t => {
  const { app, disk, load } = await createDiagrams(t, { files: { [settingsPath]: '{"language":"en"}' } });
  const pending = disk.faults.hold("readFile", { path: settingsPath });
  const loading = load();
  await pending.reached;
  const command = app.commands.findCommand("orbit-diagrams:redraw");
  assert.equal(command?.id, "orbit-diagrams:redraw");
  command.callback();
  pending.release();
  await loading;
  assert.equal(command.name, "Diagrams: Redraw diagrams");
});

test("settings that Orbit Sync writes while the renderer is still loading are applied at once", async t => {
  const pending = Promise.withResolvers();
  const loadMermaid = t.mock.fn(() => pending.promise);
  const { plugin, disk } = await startDiagrams(t, { loadMermaid });
  assert.equal(loadMermaid.mock.callCount(), 1);
  disk.outside.write(settingsPath, JSON.stringify({ theme: false, fullView: false }));
  await plugin.onExternalSettingsChange();
  assert.equal(plugin.settings.theme, false);
  assert.equal(plugin.settings.fullView, false);
  pending.resolve({ detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams() {}, async render() { return {}; } });
  assert.ok(await plugin.loadRenderer());
});

test("on Obsidian 1.14 onload starts loading Mermaid without waiting for it, and wraps render and adds heatmaps once it arrives", async t => {
  const pending = Promise.withResolvers();
  const registered = [];
  const render = async (id) => ({ svg: `<svg id="${id}"></svg>`, diagramType: "flowchart-v2" });
  const mermaid = { detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams(list) { registered.push(...list.map((d) => d.id)); }, render };
  const { plugin, postProcessors, unload } = await startDiagrams(t, { apiVersion: "1.14.5", loadMermaid: () => pending.promise });
  assert.equal(plugin.peleMode, false);
  assert.equal(mermaid.render, render);
  assert.deepEqual(registered, []);
  assert.equal(postProcessors.size, 0);
  pending.resolve(mermaid);
  assert.equal(await plugin.loadRenderer(), true);
  assert.notEqual(mermaid.render, render);
  assert.deepEqual(registered, ["heatmap"]);
  assert.equal(postProcessors.size, 1);
  await unload();
  assert.equal(mermaid.render, render);
});

test("a check on Obsidian 1.15 loads Pele when it needs it and renders through the original renderer", async t => {
  const pele = fakePele();
  const loadMermaid = t.mock.fn(async () => {
    win.pele = pele;
    return { render: async () => ({}) };
  });
  const { plugin, win, unload } = await startDiagrams(t, { apiVersion: "1.15.1", loadMermaid });
  assert.equal(loadMermaid.mock.callCount(), 0);
  const report = await plugin.check("flowchart LR\n  A --> B");
  assert.equal(loadMermaid.mock.callCount(), 1);
  assert.equal(report.engine, "pele");
  assert.equal(report.failed, 0);
  assert.ok(Object.getPrototypeOf(win.pele) === pele);
  await unload();
  assert.ok(win.pele === pele);
});

test("deferred diagrams use a viewport margin, repeated checks retain line offsets and cached heatmaps return fresh models", async t => {
  let renderCalls = 0;
  const mermaid = {
    detectType: () => "flowchart-v2",
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, src) {
      renderCalls++;
      if (src.includes("SYNTAX_ERR")) throw new Error("Parse error on line 2: unexpected token");
      return { svg: `<svg id="${id}" width="300" height="150"></svg>`, diagramType: "flowchart-v2" };
    },
  };
  const note = [
    "```mermaid",
    "flowchart LR",
    "  A --> B",
    "```",
    "",
    "```mermaid",
    "flowchart LR",
    "  A --> B",
    "```",
    "",
    "```mermaid",
    "flowchart LR",
    "  SYNTAX_ERR",
    "```",
    "",
    "```mermaid",
    "flowchart LR",
    "  SYNTAX_ERR",
    "```",
  ].join("\n");
  const { plugin, doc, win, source } = await startDiagrams(t, { files: { "Note.md": note }, mermaid });
  const { parseHeatmap } = source("diagrams/src/heatmap.js");
  const div = doc.body.createDiv();
  let began = 0;
  plugin.defer({ element: div, start() { began++; } });
  assert.equal(plugin.lazyObservers.get(win)?.rootMargin, "300px 0px");
  assert.equal(began, 0);

  const checkRes = await plugin.check("Note.md");
  assert.equal(checkRes.blocks, 4);
  assert.equal(checkRes.failed, 2);
  assert.equal(renderCalls, 2, "identical diagram sources should only invoke Mermaid validation once");
  assert.notEqual(checkRes.results[2].line, checkRes.results[3].line, "cached error results must preserve each block's own line number");

  const hmSrc = "heatmap\n  columns [A, B]\n  row R1 [1, 2]\n";
  const m1 = parseHeatmap(hmSrc);
  m1.columns.push("MUTATED");
  const m2 = parseHeatmap(hmSrc);
  assert.deepEqual(m2.columns, ["A", "B"]);
});
