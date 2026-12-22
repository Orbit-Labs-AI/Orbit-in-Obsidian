import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(dir, "..");

test("V2-ARCH-04: Obsidian 1.14 uses scoped container observers and never observes doc.body subtree", async () => {
  const dom = createDomHarness();
  const mermaid = {
    detectType: () => "flowchart-v2",
    initialize() {},
    registerExternalDiagrams() {},
    async render(id) { return { svg: `<svg id="${id}"></svg>`, diagramType: "flowchart-v2" }; },
  };
  const { DiagramsPlugin, postProcessors, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid });
  try {
    const preview = dom.doc.createElement("div");
    preview.className = "markdown-preview-view";
    const sidebar = dom.doc.createElement("div");
    sidebar.className = "nav-files-container";
    dom.doc.body.appendChild(preview);
    dom.doc.body.appendChild(sidebar);

    const app = createFakeApp();
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();
    await plugin.loadRenderer();
    app.workspace.flushLayoutReady();

    const bodySubtreeObs = dom.observerRecords.filter((r) => r.target === dom.doc.body && r.options.subtree === true);
    assert.equal(bodySubtreeObs.length, 0, "doc.body must not have a subtree MutationObserver");

    const queued = [];
    const origQueue = plugin.queue.bind(plugin);
    plugin.queue = (div) => { queued.push(div); origQueue(div); };

    const unrelated = dom.doc.createElement("div");
    sidebar.appendChild(unrelated);
    assert.equal(queued.length, 0);

    const diagramDiv = dom.doc.createElement("div");
    diagramDiv.className = "mermaid";
    preview.appendChild(diagramDiv);
    assert.equal(queued.length, 1);
    assert.equal(queued[0], diagramDiv);

    const popover = dom.doc.createElement("div");
    popover.className = "hover-popover";
    dom.doc.body.appendChild(popover);
    const popDiagram = dom.doc.createElement("div");
    popDiagram.className = "mermaid";
    popover.appendChild(popDiagram);
    assert.equal(queued.includes(popDiagram), true);

    assert.equal(postProcessors.length >= 1, true);
    const postEl = dom.doc.createElement("div");
    const postMermaid = dom.doc.createElement("div");
    postMermaid.className = "mermaid";
    postEl.appendChild(postMermaid);
    postProcessors[0](postEl);
    assert.equal(queued.includes(postMermaid), true);

    plugin.onunload();
    assert.equal(dom.activeObservers.size, 0);
  } finally {
    restoreGlobals();
  }
});

test("V2-ARCH-04: Pele capability fence handles frozen globalThis.pele cleanly, and the size settings show only where Mermaid draws", async () => {
  const dom = createDomHarness();
  const prevPeleDesc = Object.getOwnPropertyDescriptor(globalThis, "pele");
  const fakePele = {
    mount(el, source) { return { source, result: null, error: null, update() {}, refresh() {}, destroy() {} }; },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
  Object.defineProperty(globalThis, "pele", { value: fakePele, configurable: true, writable: false });

  const pushed = [];
  const shim = { render: async () => ({}), detectType: () => "flowchart-v2" };
  const { DiagramsPlugin, DiagramsSettingTab, restoreGlobals } = loadDiagrams(["DiagramsPlugin", "DiagramsSettingTab"], { dom, mermaid: shim });
  try {
    const app = createFakeApp();
    app.orbitDiagnostics = { version: 1, attach() {}, push(entry) { pushed.push(entry); } };
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();
    assert.equal(plugin.peleCapabilities.canWrapGlobal, false);
    assert.equal(pushed.some((e) => e.event === "diagrams.pele-capabilities"), true);

    const tab = new DiagramsSettingTab(app, plugin);
    tab.display();
    const names = [...tab.containerEl.querySelectorAll(".setting-item-name")].map((n) => n.textContent);
    assert.equal(names.includes("适应空间"), false);
    plugin.peleMode = false;
    tab.display();
    const namesWithCapOff = [...tab.containerEl.querySelectorAll(".setting-item-name")].map((n) => n.textContent);
    assert.equal(namesWithCapOff.includes("适应空间"), true);

    plugin.onunload();
  } finally {
    restoreGlobals();
    if (prevPeleDesc) Object.defineProperty(globalThis, "pele", prevPeleDesc);
    else delete globalThis.pele;
  }
});

test("rapid changes to diagram settings preserve both choices on disk and in the open tab", async (t) => {
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"]);
  const app = createFakeApp();
  const plugin = new DiagramsPlugin(app);
  t.after(() => { plugin.onunload(); restoreGlobals(); });
  plugin._saved = {};
  app.vault.adapter = { read: async () => JSON.stringify(plugin._saved) };
  await plugin.onload();
  const tab = plugin.settingTab;
  tab.display();
  const [theme, full] = tab.containerEl.querySelectorAll(".setting-item").map(row => row.toggle).filter(Boolean);
  const gate = Promise.withResolvers();
  const writes = [];
  plugin.saveData = async data => {
    writes.push(data);
    if (writes.length === 1) await gate.promise;
    plugin._saved = data;
  };
  const first = theme(false);
  const second = full(false);
  await new Promise(resolve => setImmediate(resolve));
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(plugin.settings.theme, false);
  assert.equal(plugin.settings.fullView, false);
  assert.equal(plugin._saved.theme, false);
  assert.equal(plugin._saved.fullView, false);
  assert.equal(writes[0].fullView, true);
});

test("unreadable diagram settings keep the last choices and do not block a later successful read and save", async (t) => {
  const notices = [];
  const host = { Notice: class { constructor(text) { notices.push(text); } } };
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { host });
  const app = createFakeApp();
  app.orbitDiagnostics = { push() {} };
  const plugin = new DiagramsPlugin(app);
  t.after(() => { plugin.onunload(); restoreGlobals(); });
  plugin._saved = { theme: false, language: "en" };
  app.vault.adapter = { read: async () => JSON.stringify(plugin._saved) };
  await plugin.onload();
  const theme = () => {
    plugin.settingTab.display();
    return plugin.settingTab.containerEl.querySelectorAll(".setting-item").find(row => row.toggle).toggle;
  };
  plugin._saved = undefined;
  await plugin.onExternalSettingsChange();
  assert.equal(plugin.settings.theme, false);
  await theme()(true);
  assert.equal(plugin._saved, undefined);
  assert.match(notices[0], /cannot be read/);
  plugin._saved = { theme: false, language: "en" };
  await plugin.onExternalSettingsChange();
  await theme()(true);
  assert.equal(plugin._saved.theme, true);
  plugin.saveData = async () => {};
  await theme()(false);
  assert.match(notices.at(-1), /not saved/);
  assert.equal(plugin._saved.theme, true);
});

test("V2-ARCH-04 & V2-COMP-01: modular layout exists and styles.css includes standalone token fallbacks", () => {
  const css = readFileSync(path.join(rootDir, "styles.css"), "utf8");
  assert.match(css, /var\(--orbit-ui-radius-s,\s*var\(--radius-s,\s*6px\)\)/);
  assert.match(css, /var\(--border-width,\s*1px\)\s+solid\s+var\(--orbit-ui-border,\s*var\(--background-modifier-border\)\)/);
  assert.match(css, /var\(--orbit-ui-control,\s*28px\)/);

  const manifest = readFileSync(path.join(rootDir, "src/plugin.js"), "utf8");
  assert.match(manifest, /module\.exports\s*=\s*DiagramsPlugin/);
});
