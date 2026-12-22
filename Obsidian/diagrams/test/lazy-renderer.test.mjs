import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

function fakePele(log = []) {
  return {
    mount(el, text, options) {
      log.push({ el, text, options });
      return { source: text, result: {}, error: undefined, update() {}, refresh() {}, destroy() {} };
    },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
}

function keepPeleGlobal() {
  const before = Object.getOwnPropertyDescriptor(globalThis, "pele");
  return () => {
    const now = Object.getOwnPropertyDescriptor(globalThis, "pele");
    if (now?.configurable === false) return;
    if (before) Object.defineProperty(globalThis, "pele", before);
    else delete globalThis.pele;
  };
}

function countTriggers(app) {
  const triggers = [];
  const trigger = app.workspace.trigger.bind(app.workspace);
  app.workspace.trigger = (name, ...args) => { triggers.push(name); return trigger(name, ...args); };
  return triggers;
}

function previewIn(dom) {
  const leaf = dom.doc.createElement("div");
  leaf.className = "workspace-leaf-content";
  const view = dom.doc.createElement("div");
  view.className = "markdown-preview-view";
  leaf.appendChild(view);
  dom.doc.body.appendChild(leaf);
  return view;
}

function mermaidDiv(dom, parent) {
  const div = dom.doc.createElement("div");
  div.className = "mermaid";
  parent.appendChild(div);
  return div;
}

test("onload never loads Mermaid or Pele: on Obsidian 1.15 the plugin wraps Pele when Obsidian's script assigns it", async () => {
  const restorePele = keepPeleGlobal();
  delete globalThis.pele;
  const dom = createDomHarness();
  const mounted = [];
  const pele = fakePele(mounted);
  const { DiagramsPlugin, counters, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, apiVersion: "1.15.1" });
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    assert.equal(counters.mermaidLoads, 0);
    assert.equal(plugin.peleMode, true);
    assert.equal(dom.doc.body.classList.contains("orbit-diagrams-pele"), true);
    assert.equal(typeof Object.getOwnPropertyDescriptor(globalThis, "pele")?.set, "function");

    globalThis.__orbitDiagramsTestPele = pele;
    vm.runInThisContext("\"use strict\";var pele=(()=>globalThis.__orbitDiagramsTestPele)();");
    delete globalThis.__orbitDiagramsTestPele;

    assert.notEqual(globalThis.pele, pele);
    assert.equal(Object.getPrototypeOf(globalThis.pele), pele);
    assert.equal(vm.runInThisContext("pele"), globalThis.pele);
    assert.equal(Object.getOwnPropertyDescriptor(globalThis, "pele").set, undefined);

    const div = mermaidDiv(dom, dom.doc.body);
    const handle = globalThis.pele.mount(div, "flowchart LR\n  A --> B", {});
    assert.equal(plugin.handles.get(div), handle);
    assert.equal(mounted.length, 1);
    assert.equal(counters.mermaidLoads, 0);

    plugin.onunload();
    assert.equal(globalThis.pele, pele);
  } finally {
    restoreGlobals();
    restorePele();
  }
});

test("a plugin that unloads before Pele loads leaves no watch on the global behind", async () => {
  const restorePele = keepPeleGlobal();
  delete globalThis.pele;
  const dom = createDomHarness();
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, apiVersion: "1.15.0" });
  try {
    const app = createFakeApp();
    const triggers = countTriggers(app);
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    assert.ok(Object.getOwnPropertyDescriptor(globalThis, "pele"));
    plugin.onunload();
    assert.equal(Object.getOwnPropertyDescriptor(globalThis, "pele"), undefined);
    assert.deepEqual(triggers, []);
  } finally {
    restoreGlobals();
    restorePele();
  }
});

test("drawings made before the plugin ran are purged and drawn again through it, and Obsidian renders again only when something was removed", async () => {
  const restorePele = keepPeleGlobal();
  const dom = createDomHarness();
  const pele = fakePele();
  globalThis.pele = pele;
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  try {
    const app = createFakeApp();
    const triggers = countTriggers(app);
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const view = previewIn(dom);
    const known = mermaidDiv(dom, view);
    plugin.deferrable = () => false;
    globalThis.pele.mount(known, "flowchart LR\n  A --> B", {});
    app.workspace.flushLayoutReady();
    assert.deepEqual(triggers, [], "every drawing went through the plugin: no second render");
    assert.equal(known.isConnected, true);

    const app2 = createFakeApp();
    const triggers2 = countTriggers(app2);
    plugin.onunload();
    globalThis.pele = pele;
    const later = new DiagramsPlugin(app2, { id: "orbit-diagrams", version: "x" });
    const before = mermaidDiv(dom, view);
    await later.onload();
    app2.workspace.flushLayoutReady();
    assert.equal(before.isConnected, false, "a drawing from before the plugin ran is purged");
    assert.deepEqual(triggers2, ["post-processor-change"]);
    later.onunload();
  } finally {
    restoreGlobals();
    restorePele();
  }
});

test("a Pele global that cannot be wrapped leaves Obsidian's drawings alone: no purge, no restyle and no second render", async () => {
  const restorePele = keepPeleGlobal();
  const dom = createDomHarness();
  const pele = fakePele();
  Object.defineProperty(globalThis, "pele", { value: pele, configurable: true, writable: false });
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  try {
    const app = createFakeApp();
    const triggers = countTriggers(app);
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const view = previewIn(dom);
    const drawn = mermaidDiv(dom, view);
    app.workspace.flushLayoutReady();
    plugin.redrawAll(true);
    assert.equal(drawn.isConnected, true);
    assert.deepEqual(triggers, []);
    plugin.onunload();
    assert.equal(drawn.isConnected, true);
    assert.deepEqual(triggers, []);
    assert.equal(globalThis.pele, pele);
  } finally {
    restoreGlobals();
    restorePele();
  }
});

test("the Redraw command registers before the settings read and takes the saved language when it completes", async (t) => {
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"]);
  const plugin = new DiagramsPlugin(createFakeApp());
  const pending = Promise.withResolvers();
  t.after(() => { pending.resolve(null); plugin.onunload(); restoreGlobals(); });
  let command;
  plugin.addCommand = value => (command = value);
  plugin.loadData = () => pending.promise;
  const loading = plugin.onload();
  assert.equal(command?.id, "redraw");
  command.callback();
  pending.resolve({ language: "en" });
  await loading;
  assert.equal(command.name, "Redraw diagrams");
});

test("settings that Orbit Sync writes while the renderer is still loading are applied at once", async () => {
  const restorePele = keepPeleGlobal();
  delete globalThis.pele;
  const dom = createDomHarness();
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], {
    dom,
    host: { loadMermaid: () => pending },
  });
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    const loading = plugin.onload();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    plugin._saved = { theme: false, fullView: false };
    await plugin.onExternalSettingsChange();
    assert.equal(plugin.settings.theme, false);
    assert.equal(plugin.settings.fullView, false);
    release({ detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams() {}, async render() { return {}; } });
    await loading;
    plugin.onunload();
  } finally {
    restoreGlobals();
    restorePele();
  }
});

test("on Obsidian 1.14 onload starts loading Mermaid without waiting for it, and wraps render and adds heatmaps once it arrives", async () => {
  const restorePele = keepPeleGlobal();
  delete globalThis.pele;
  const dom = createDomHarness();
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const registered = [];
  const render = async (id) => ({ svg: `<svg id="${id}"></svg>`, diagramType: "flowchart-v2" });
  const mermaid = { detectType: () => "flowchart-v2", initialize() {}, registerExternalDiagrams(list) { registered.push(...list.map((d) => d.id)); }, render };
  const { DiagramsPlugin, postProcessors, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], {
    dom,
    apiVersion: "1.14.5",
    host: { loadMermaid: () => pending },
  });
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    assert.equal(plugin.peleMode, false);
    assert.equal(mermaid.render, render);
    assert.deepEqual(registered, []);
    assert.equal(postProcessors.length, 0);
    release(mermaid);
    assert.equal(await plugin.loadRenderer(), true);
    assert.notEqual(mermaid.render, render);
    assert.deepEqual(registered, ["heatmap"]);
    assert.equal(postProcessors.length, 1);
    plugin.onunload();
    assert.equal(mermaid.render, render);
  } finally {
    restoreGlobals();
    restorePele();
  }
});

test("a check on Obsidian 1.15 loads Pele when it needs it and renders through the original renderer", async () => {
  const restorePele = keepPeleGlobal();
  delete globalThis.pele;
  const dom = createDomHarness();
  const pele = fakePele();
  const { DiagramsPlugin, counters, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], {
    dom,
    apiVersion: "1.15.1",
    host: {
      loadMermaid: async () => {
        counters.mermaidLoads++;
        globalThis.pele = pele;
        return { render: async () => ({}) };
      },
    },
  });
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    assert.equal(counters.mermaidLoads, 0);
    const report = await plugin.check("flowchart LR\n  A --> B");
    assert.equal(counters.mermaidLoads, 1);
    assert.equal(report.engine, "pele");
    assert.equal(report.failed, 0);
    assert.equal(Object.getPrototypeOf(globalThis.pele), pele);
    plugin.onunload();
    assert.equal(globalThis.pele, pele);
  } finally {
    restoreGlobals();
    restorePele();
  }
});
