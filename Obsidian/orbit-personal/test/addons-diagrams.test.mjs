import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isAscii } from "../../orbit-core/build/ascii.mjs";
import { KIT_STYLES_PATH, bundleCommonJs, kitRulesInStylesheet, readKitStyleRules } from "../../orbit-core/build/bundler.mjs";
import { commentViolations } from "../../orbit-core/build/comments.mjs";
import { PERSONAL_BANNED_WORDING } from "../../orbit-core/test/helpers/personal-wording.mjs";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { BANNED as BUILD_BANNED } from "../build.mjs";
import { requireWithObsidian, obsidianStub } from "./helpers/obsidian.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const personalRoot = path.resolve(testDir, "..");
const obsidianRoot = path.dirname(personalRoot);
const pluginRoot = path.join(personalRoot, "plugins", "orbit-diagrams");

const require = requireWithObsidian(import.meta.url);
const heatmap = require("../plugins/orbit-diagrams/src/heatmap.js");
const folderMap = require("../plugins/orbit-diagrams/src/folder-map.js");
const OrbitDiagramsPlugin = require("../plugins/orbit-diagrams/src/plugin.js");
const { place } = require("../core/store-layout.js");

function makeApp({ files = {}, folders = [], paneFolders = null, language = "zh-CN" } = {}) {
  const listeners = new Map();
  const root = { path: "", name: "", children: folders };
  const byPath = new Map();
  const indexFolder = f => {
    byPath.set(f.path, f);
    for (const c of f.children || []) if (Array.isArray(c.children)) indexFolder(c);
  };
  for (const f of folders) indexFolder(f);
  for (const [p, content] of Object.entries(files)) byPath.set(p, { path: p, name: p.split("/").pop(), extension: "md", _content: content });
  return {
    listeners,
    emit(evt, ...args) { for (const fn of listeners.get(evt) || []) fn(...args); },
    vault: {
      getRoot: () => root,
      getAbstractFileByPath: p => byPath.get(p) || null,
      cachedRead: async f => f._content || "",
      on: () => ({}),
    },
    workspace: {
      on: (evt, cb) => { if (!listeners.has(evt)) listeners.set(evt, []); listeners.get(evt).push(cb); return { evt, cb }; },
      trigger: (evt, ...args) => { for (const fn of listeners.get(evt) || []) fn(...args); },
      onLayoutReady: cb => cb(),
    },
    plugins: {
      plugins: {
        "orbit-personal": { settings: { language } },
        ...(paneFolders ? { "orbit-split-explorer": { api: { paneFolders: () => paneFolders } } } : {}),
      },
    },
  };
}

function attachPluginMocks(plugin) {
  plugin.processors = new Map();
  plugin.commands = [];
  plugin.loadData = async () => ({});
  plugin.saveData = async () => {};
  plugin.registerMarkdownCodeBlockProcessor = (lang, fn) => plugin.processors.set(lang, fn);
  plugin.addCommand = cmd => plugin.commands.push(cmd);
  plugin.addSettingTab = tab => { plugin._tab = tab; };
  return plugin;
}

describe("Orbit Diagrams (Personal offline core)", () => {
  it("builds low-saturation light & dark palettes with accent/ok/warn/crit/muted classes", () => {
    const light = heatmap.buildPalette({ dark: false, bg: "#ffffff", text: "#222222", muted: "#5c5c5c", faint: "#a8a8a8", accent: "#3b6ea5" });
    const dark = heatmap.buildPalette({ dark: true, bg: "#1e1e1e", text: "#dadada", muted: "#a8a8a8", faint: "#666666", accent: "#689cd2" });
    assert.notEqual(light.bg, dark.bg);
    const css = heatmap.themeCss(light);
    for (const cls of ["accent", "ok", "warn", "crit", "muted"]) {
      assert.ok(css.includes(`.node.${cls}`), `themeCss must style .node.${cls}`);
    }
    assert.equal(heatmap.mermaidConfig(dark).darkMode, true);
  });

  it("enforces 4MB content-hash SVG LRU cache with promotion and eviction", () => {
    const cache = new OrbitDiagramsPlugin.SvgLruCache(100);
    assert.equal(cache.set("a", "x".repeat(40)), true);
    assert.equal(cache.set("b", "y".repeat(40)), true);
    assert.equal(cache.get("a"), "x".repeat(40));
    assert.equal(cache.set("c", "z".repeat(40)), true);
    assert.equal(cache.get("b"), null);
    assert.equal(cache.get("a"), "x".repeat(40));
    assert.equal(cache.get("c"), "z".repeat(40));
    assert.equal(cache.set("huge", "w".repeat(120)), false);
    cache.clear();
    assert.equal(cache.bytes, 0);
  });

  it("parses and renders heatmap blocks with sequential, diverging, and risk palettes", () => {
    const env = renderEnv();
    const src = [
      "heatmap",
      '  title "Weekly Focus"',
      "  columns [Mon, Tue, Wed]",
      "  row Deep [3, -, 5]",
      '  row "Code Review" [1, 4, 2]',
      "  colors risk",
      "  unit h",
      "  %% ignored comment",
    ].join("\n");
    const model = heatmap.parseHeatmap(src);
    assert.equal(model.title, "Weekly Focus");
    assert.deepEqual(model.rows[0].values, [3, null, 5]);
    const svg = env.doc.createElement("svg");
    const palette = heatmap.buildPalette({ dark: false, bg: "#ffffff", text: "#222222", muted: "#555555", faint: "#999999", accent: "#3b6ea5" });
    heatmap.drawHeatmap(model, svg, palette, 500);
    assert.match(svg.getAttribute("viewBox"), /^0 0 \d+ \d+$/);
    assert.equal(svg.querySelectorAll(".orbit-heatmap-cell").length, 6);
    assert.throws(() => heatmap.parseHeatmap("heatmap\ncolumns [A, B]\nrow X [1]"), /length mismatch/);
  });

  it("renders orbit-folders block recognizing Orbit/ store and split-explorer paneFolders", () => {
    const env = renderEnv();
    const storeRoot = place("root");
    const folders = [
      { path: "Notes", name: "Notes", children: [{ path: "Notes/a.md" }, { path: "Notes/b.md" }] },
      { path: "Projects", name: "Projects", children: [{ path: "Projects/p.md" }] },
      { path: storeRoot, name: storeRoot, children: [{ path: `${storeRoot}/store.json` }] },
      { path: "Archive", name: "Archive", children: [] },
      { path: ".obsidian", name: ".obsidian", children: [] },
    ];
    const vaultApp = makeApp({ folders });
    const host1 = env.doc.createElement("div");
    const map1 = folderMap.renderFolderMap(host1, vaultApp, "title: Vault Map", "en");
    assert.equal(map1.source, "vault");
    assert.equal(map1.storeRoot, storeRoot);
    assert.deepEqual(map1.groups.map(g => g.kind), ["middle", "store"]);
    assert.ok(host1.textContent.includes("Orbit Store"));

    const splitApp = makeApp({ folders, paneFolders: { upper: ["Projects"], middle: ["Notes"], agent: [storeRoot] } });
    const host2 = env.doc.createElement("div");
    const map2 = folderMap.renderFolderMap(host2, splitApp, "", "zh");
    assert.equal(map2.source, "split-explorer");
    assert.deepEqual(map2.groups.map(g => g.kind), ["upper", "middle", "store"]);
    assert.ok(host2.textContent.includes("置顶区"));
  });

  it("preserves non-zero origin viewBox in FullViewModal zoom/pan view", () => {
    const env = renderEnv();
    const prevDoc = globalThis.document;
    globalThis.document = env.doc;
    try {
      const svg = env.doc.createElement("svg");
      svg.setAttribute("viewBox", "-60 -30 420 280");
      svg.setAttribute("width", "420");
      svg.setAttribute("height", "280");
      svg.cloneNode = () => {
        const c = env.doc.createElement("svg");
        c.setAttribute("viewBox", svg.getAttribute("viewBox"));
        return c;
      };
      const plugin = { app: makeApp(), copy: () => ({ zoomOut: "-", fit: "F", actual: "1:1", zoomIn: "+" }) };
      const modal = new OrbitDiagramsPlugin.FullViewModal(plugin, svg);
      modal.modalEl = env.doc.createElement("div");
      modal.contentEl = env.doc.createElement("div");
      modal.onOpen();
      assert.deepEqual(modal.viewBox, { x: -60, y: -30, w: 420, h: 280 });
      assert.equal(modal.view.getAttribute("viewBox"), "-60 -30 420 280");
      const before = modal.scale;
      modal.zoom(1.25);
      assert.ok(modal.scale > before);
      modal.onClose();
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it("supports Obsidian 1.15+ Pele AND lazy Obsidian 1.14 Mermaid fallback, single fonts.ready guard, and api.check", async () => {
    const env = renderEnv();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    let resolveFonts;
    env.doc.fonts = { ready: new Promise(r => { resolveFonts = r; }) };
    globalThis.document = env.doc;
    globalThis.window = {};
    try {
      let peleRenders = 0;
      const fakePele = {
        theme: null,
        setTheme(p) { this.theme = p; },
        detectType: () => "flowchart",
        render: async (_id, src) => { peleRenders++; return { svg: `<svg data-src="${src.length}"></svg>` }; },
      };
      obsidianStub.loadPele = async () => fakePele;
      delete obsidianStub.loadMermaid;

      const app1 = makeApp({
        files: { "demo.md": "```mermaid\ngraph TD\nA-->B\n```\n```heatmap\ncolumns [A]\nrow R [1]\n```\n```orbit-folders\n```" },
      });
      const p1 = attachPluginMocks(new OrbitDiagramsPlugin(app1, { id: "orbit-diagrams" }));
      await p1.onload();
      assert.equal(p1.api.engine(), "pele");
      await p1.ensurePele();
      const first = await fakePele.render("id1", "graph TD\nA-->B");
      const second = await fakePele.render("id2", "graph TD\nA-->B");
      assert.equal(first.svg, second.svg);
      assert.equal(peleRenders, 1);

      const report = await p1.api.check("demo.md");
      assert.equal(report.blocks, 3);
      assert.equal(report.failed, 0);
      assert.deepEqual(globalThis.window.orbitDiagramsCheck, report);

      p1.onunload();
      resolveFonts();
      await new Promise(r => setImmediate(r));
      assert.equal(p1.fontsReady, false);

      delete obsidianStub.loadPele;
      let mermaidRegistered = [];
      let mermaidInits = 0;
      const origRender = async (_id, src) => ({ svg: `<svg>${src}</svg>` });
      const fakeMermaid = {
        initialize() { mermaidInits++; },
        registerExternalDiagrams(list) { mermaidRegistered = list; },
        detectType: () => "flowchart-v2",
        render: origRender,
      };
      obsidianStub.loadMermaid = async () => fakeMermaid;

      const app2 = makeApp({ language: "en" });
      const p2 = attachPluginMocks(new OrbitDiagramsPlugin(app2, { id: "orbit-diagrams" }));
      await p2.onload();
      assert.equal(p2.api.engine(), "mermaid");
      assert.equal(p2.lang(), "en");
      await p2.ensureMermaid();
      assert.equal(mermaidRegistered.length, 1);
      assert.equal(mermaidRegistered[0].id, "heatmap");
      assert.ok(mermaidInits >= 1);
      const rep2 = await p2.api.check("graph LR\nA-->B");
      assert.equal(rep2.failed, 0);
      p2.onunload();
      assert.equal(fakeMermaid.render, origRender);
    } finally {
      delete obsidianStub.loadPele;
      delete obsidianStub.loadMermaid;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });

  it("enforces 0 Kit CSS bytes, 0 child_process, 0 network, 0 comments, 0 banned wording, and clean bundle", async () => {
    const suite = JSON.parse(await readFile(path.join(personalRoot, "suite.json"), "utf8"));
    const manifest = JSON.parse(await readFile(path.join(pluginRoot, "manifest.json"), "utf8"));
    assert.equal(manifest.id, "orbit-diagrams");
    assert.equal(manifest.version, suite.version);
    assert.equal(manifest.minAppVersion, "1.14.0");
    assert.equal(manifest.isDesktopOnly, false);

    const res = await bundleCommonJs({
      entryFile: path.join(pluginRoot, "src/plugin.js"),
      sourceRoot: obsidianRoot,
      allowedRoots: [personalRoot, path.join(obsidianRoot, "orbit-core")],
      forbidChildProcess: true,
      validateSyntax: true,
    });
    assert.ok(isAscii(res.bundle), "bundle must be pure ASCII");
    assert.equal(res.bundle.includes("orbit-core/styles/tokens.css"), false, "orbit-diagrams must carry 0 Kit CSS bytes");
    assert.equal(res.bundle.includes("orbit-core/ui/kit-styles"), false, "orbit-diagrams must never import kit-styles");
    assert.equal(res.bundle.includes("child_process"), false);
    assert.equal(/\brequire\(["'](?:node:)?(?:https?|net|tls|dns)["']\)|requestUrl|\bfetch\s*\(/.test(res.bundle), false);

    const kitRules = await readKitStyleRules(path.join(obsidianRoot, ...KIT_STYLES_PATH.split("/")));
    const css = await readFile(path.join(pluginRoot, "styles.css"), "utf8");
    assert.deepEqual(kitRulesInStylesheet(css, kitRules), []);
    assert.deepEqual(commentViolations("styles.css", css), []);
    assert.equal(BUILD_BANNED.test(css), false);
    assert.equal(PERSONAL_BANNED_WORDING.test(css), false);

    for (const file of await readdir(path.join(pluginRoot, "src"))) {
      const code = await readFile(path.join(pluginRoot, "src", file), "utf8");
      assert.deepEqual(commentViolations(file, code), [], `${file} must have zero comments`);
      for (const m of code.matchAll(/["']([^"'\n]{2,120})["']/g)) {
        if (m[1].includes("orbit-") || m[1].includes("/") || m[1].includes(" ") === false) continue;
        assert.equal(BUILD_BANNED.test(m[1]), false, `${file} banned wording: ${m[1]}`);
        assert.equal(PERSONAL_BANNED_WORDING.test(m[1]), false, `${file} banned wording: ${m[1]}`);
      }
    }
  });

  it("isolates SVG IDs on cache hits and FullViewModal clones, and attaches Full-size tools to mermaid diagrams", async () => {
    const env = renderEnv();
    const prevDoc = globalThis.document;
    globalThis.document = env.doc;
    try {
      const plugin = new OrbitDiagramsPlugin({ workspace: { on: () => ({}), trigger: () => {} }, plugins: { plugins: {} } }, { id: "orbit-diagrams" });
      plugin.settings = { theme: true, fit: true, fullView: true };
      plugin.cache = new OrbitDiagramsPlugin.SvgLruCache(1024 * 1024);
      plugin.signature = "sig1";
      let calls = 0;
      const engine = {
        render: async () => { calls++; return { svg: '<svg><defs><marker id="arr"/></defs><path marker-end="url(#arr)"/></svg>' }; },
      };
      plugin.wrapRenderer(engine, "pele");
      const first = await engine.render("a", "graph TD; A-->B", null);
      const second = await engine.render("b", "graph TD; A-->B", null);
      assert.equal(calls, 1);
      assert.notEqual(second.svg, first.svg, "cached SVG hit must rewrite IDs to prevent DOM collisions");
      assert.match(second.svg, /id="od\d+-arr"/);
      assert.match(second.svg, /url\(#od\d+-arr\)/);

      const container = env.doc.createElement("div");
      const mermaidBox = env.doc.createElement("div");
      mermaidBox.className = "mermaid";
      const svg = env.doc.createElement("svg");
      svg.setAttribute("viewBox", "0 0 100 50");
      const marker = env.doc.createElement("marker");
      marker.setAttribute("id", "m1");
      const pathEl = env.doc.createElement("path");
      pathEl.setAttribute("marker-end", "url(#m1)");
      svg.appendChild(marker);
      svg.appendChild(pathEl);
      mermaidBox.appendChild(svg);
      container.appendChild(mermaidBox);
      plugin.attachToolsIn(container);
      assert.ok(mermaidBox.querySelector(".orbit-diagrams-tools button"), "mermaid block must receive Full-size button");

      const cloneDom = node => {
        const copy = env.doc.createElement(node.tagName.toLowerCase());
        for (const [k, v] of node.attributeMap || []) copy.setAttribute(k, v);
        for (const ch of node.children || []) copy.appendChild(cloneDom(ch));
        return copy;
      };
      svg.cloneNode = () => cloneDom(svg);
      const modal = new OrbitDiagramsPlugin.FullViewModal(plugin, svg);
      modal.contentEl = env.doc.createElement("div");
      modal.onOpen();
      const clonedMarker = modal.view.querySelector("marker");
      const clonedPath = modal.view.querySelector("path");
      assert.notEqual(clonedMarker.getAttribute("id"), "m1", "FullViewModal clone must isolate SVG IDs");
      assert.equal(clonedPath.getAttribute("marker-end"), `url(#${clonedMarker.getAttribute("id")})`);
      modal.onClose();
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it("covers P1-5 renderId rewriting, P1-6 modal/popout/error/fallback/fonts, and P2-2 empty columns & reversed scale", async () => {
    assert.deepEqual(heatmap.splitList("", 1), []);
    assert.deepEqual(heatmap.splitList("   ", 1), []);
    assert.throws(() => heatmap.parseHeatmap("heatmap\ncolumns []\nrow A [1]"), /requires columns/i);
    assert.throws(() => heatmap.parseHeatmap("heatmap\ncolumns [A, ]\nrow R [1, 2]"), /empty column/i);
    assert.throws(() => heatmap.parseHeatmap("heatmap\ncolumns [A]\nrow R [1]\nscale 100 --> 0"), /min must be less than max/i);
    assert.throws(() => heatmap.parseHeatmap("heatmap\ncolumns [A]\nrow R [1]\nscale 5 --> 5"), /min must be less than max/i);

    const env = renderEnv();
    const popEnv = renderEnv();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = env.doc;
    globalThis.window = {};
    try {
      const p = new OrbitDiagramsPlugin({ workspace: { on: () => ({}), trigger: () => {} }, plugins: { plugins: {} } }, { id: "orbit-diagrams" });
      p.settings = { theme: true, fit: true, fullView: true };
      p.cache = new OrbitDiagramsPlugin.SvgLruCache(1024 * 1024);
      p.signature = "sig1";
      let renders = 0;
      const engine = {
        render: async id => {
          renders++;
          return {
            svg: `<svg id="${id}"><style>#${id} .node{fill:#fff}#${id}_arr{stroke:#000}</style><defs><marker id="${id}_arr"/></defs><path marker-end="url(#${id}_arr)"/><use href="#${id}"/></svg>`,
          };
        },
      };
      p.wrapRenderer(engine, "mermaid");
      const r1 = await engine.render("m1", "graph TD; A-->B");
      const r2 = await engine.render("m2", "graph TD; A-->B");
      assert.equal(renders, 1);
      assert.ok(r1.svg.includes('id="m1"'));
      assert.ok(r2.svg.includes('id="m2"'));
      assert.ok(r2.svg.includes("#m2 .node{fill:#fff}"));
      assert.ok(r2.svg.includes('href="#m2"'));
      assert.equal(r2.svg.includes('id="m1"'), false);
      assert.match(r2.svg, /id="od\d+-m1_arr"/);
      assert.match(r2.svg, /url\(#od\d+-m1_arr\)/);

      const errHost = env.doc.createElement("div");
      p.renderHeatmapBlock("heatmap\ncolumns []\nrow A [1]", errHost);
      assert.ok(errHost.querySelector(".orbit-diagrams-error"), "invalid heatmap must render readable error");

      let roDisconnected = 0;
      let capturedPid = null;
      const prevRO = env.doc.defaultView.ResizeObserver;
      env.doc.defaultView.ResizeObserver = class {
        constructor(cb) { this.cb = cb; }
        observe() {}
        disconnect() { roDisconnected++; }
      };
      try {
        const tinySvg = env.doc.createElement("svg");
        tinySvg.setAttribute("viewBox", "0 0 400 300");
        tinySvg.cloneNode = () => env.doc.createElement("svg");
        const modal = new OrbitDiagramsPlugin.FullViewModal({ app: makeApp(), copy: () => ({ zoomOut: "-", fit: "F", actual: "1:1", zoomIn: "+" }) }, tinySvg);
        modal.contentEl = env.doc.createElement("div");
        modal.onOpen();
        modal.stage.getBoundingClientRect = () => ({ width: 20, height: 20, left: 0, top: 0 });
        modal.stage.setPointerCapture = pid => { capturedPid = pid; };
        modal.fitView();
        assert.ok(modal.scale >= 0.1, "fitView must clamp scale >= 0.1 when stage is tiny");
        modal.zoom(1.5);
        assert.ok(Number.isFinite(modal.scale) && Number.isFinite(modal.x) && Number.isFinite(modal.y));

        const xBefore = modal.x;
        modal.stage.dispatchEvent(Object.assign(env.event("pointerdown"), { clientX: 10, clientY: 10, pointerId: 7 }));
        assert.equal(capturedPid, 7);
        env.doc.dispatchEvent(Object.assign(env.event("pointermove"), { clientX: 40, clientY: 25 }));
        assert.equal(modal.x, xBefore + 30);
        env.doc.dispatchEvent(env.event("pointerup"));
        env.doc.dispatchEvent(Object.assign(env.event("pointermove"), { clientX: 99, clientY: 99 }));
        assert.equal(modal.x, xBefore + 30, "pointerup on document must end drag");
        modal.onClose();
        assert.equal(roDisconnected, 1, "ResizeObserver must disconnect on onClose");
      } finally {
        env.doc.defaultView.ResizeObserver = prevRO;
      }

      let resolveFonts;
      env.doc.fonts = { ready: new Promise(r => { resolveFonts = r; }) };
      let postChanges = 0;
      const app = makeApp();
      const origTrigger = app.workspace.trigger;
      app.workspace.trigger = (evt, ...a) => {
        if (evt === "post-processor-change") postChanges++;
        return origTrigger(evt, ...a);
      };
      obsidianStub.loadPele = async () => { throw new Error("pele failed"); };
      let mermaidUsed = 0;
      obsidianStub.loadMermaid = async () => ({
        initialize() {},
        registerExternalDiagrams() {},
        detectType: () => "flowchart",
        render: async () => { mermaidUsed++; return { svg: "<svg></svg>" }; },
      });
      const pFall = attachPluginMocks(new OrbitDiagramsPlugin(app, { id: "orbit-diagrams" }));
      await pFall.onload();
      await new Promise(r => setImmediate(r));
      assert.equal(pFall.api.engine(), "mermaid", "failed loadPele must fall back to mermaid");
      const chk = await pFall.api.check("graph TD\nA-->B");
      assert.equal(chk.failed, 0);
      assert.ok(mermaidUsed >= 1);

      app.emit("window-open", {}, { document: popEnv.doc });
      assert.equal(popEnv.doc.body.classList.contains("orbit-diagrams"), true);
      const popSvg = popEnv.doc.createElement("svg");
      popSvg.setAttribute("id", "pop-hm-1");
      popEnv.doc.body.appendChild(popSvg);
      const def = OrbitDiagramsPlugin.heatmapDefinition();
      const loadedDef = await def.loader();
      await loadedDef.diagram.parser.parse("heatmap\ncolumns [A]\nrow R [3]");
      loadedDef.diagram.renderer.draw("", "pop-hm-1");
      assert.equal(popSvg.querySelectorAll(".orbit-heatmap-cell").length, 1, "heatmapDefinition must find SVGs in popout windows");

      const sigBeforeFonts = pFall.signature;
      resolveFonts();
      await new Promise(r => setImmediate(r));
      assert.equal(pFall.fontsReady, true);
      assert.notEqual(pFall.signature, sigBeforeFonts, "fontsReady must update signature");
      assert.ok(postChanges >= 1, "fonts.ready must trigger post-processor-change");

      pFall.onunload();
      assert.equal(popEnv.doc.body.classList.contains("orbit-diagrams"), false, "onunload must clean popout window classes");

      let resolveEarlyData;
      const earlyApp = makeApp();
      const pEarly = attachPluginMocks(new OrbitDiagramsPlugin(earlyApp, { id: "orbit-diagrams" }));
      pEarly.loadData = () => new Promise(r => { resolveEarlyData = r; });
      const earlyLoad = pEarly.onload();
      pEarly.onunload();
      resolveEarlyData({ theme: true });
      await earlyLoad;
      assert.equal(env.doc.body.classList.contains("orbit-diagrams"), false, "early unload during loadData must not mutate body classes");
    } finally {
      delete obsidianStub.loadPele;
      delete obsidianStub.loadMermaid;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });
});
