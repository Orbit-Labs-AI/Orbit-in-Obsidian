import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const EAGER_LAYERS = ["tokens", "base", "loading", "overlay", "controls"];
const KIT_CONTAINERS = ["orbit-ui-popover", "orbit-ui-toolbar", "orbit-ui-group", "orbit-ui-rows", "orbit-ui-chart", "orbit-ui-widget"];

const kitStyles = doc => doc.head.children.filter(node => node.tagName === "STYLE" && node.getAttribute("data-orbit-kit"));
const kitLayers = doc => kitStyles(doc).map(node => node.getAttribute("data-orbit-kit"));

function cssRules(text) {
  const rules = [];
  for (const match of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const properties = [...match[2].matchAll(/(--[\w-]+)\s*:/g)].map(found => found[1]);
    rules.push({ selector: match[1].trim(), properties });
  }
  return rules;
}

function fakeClock(win) {
  const timers = new Map();
  let now = 0, serial = 0;
  win.setTimeout = (callback, ms = 0) => { const id = ++serial; timers.set(id, { callback, at: now + ms }); return id; };
  win.clearTimeout = id => { timers.delete(id); };
  return {
    pending: () => timers.size,
    tick(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].callback();
      }
      now = until;
    },
  };
}

function makeDom({ width = 420, height = 220, dark = false } = {}) {
  const listeners = new Map();
  let doc;
  const makeClassList = el => ({
    toggle(name, force) {
      const set = new Set((el.className || "").split(/\s+/).filter(Boolean));
      const next = force === undefined ? !set.has(name) : Boolean(force);
      if (next) set.add(name); else set.delete(name);
      el.className = [...set].join(" ");
      return next;
    },
    add(...names) { for (const n of names) this.toggle(n, true); },
    remove(...names) { for (const n of names) this.toggle(n, false); },
    contains(name) { return (el.className || "").split(/\s+/).includes(name); },
  });
  const makeNode = (tag, ns = "") => {
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      namespaceURI: ns,
      id: "",
      style: {
        cssText: "",
        props: new Map(),
        setProperty(k, v) { this.props.set(k, String(v)); },
        getPropertyValue(k) { return this.props.get(k) || ""; },
        removeProperty(k) { this.props.delete(k); },
      },
      dataset: {},
      attributes: new class extends Map {
        *[Symbol.iterator]() {
          for (const [name, value] of super.entries()) yield { name, value };
        }
      }(),
      children: [],
      childNodes: [],
      parentNode: null,
      parentElement: null,
      ownerDocument: null,
      hidden: false,
      disabled: false,
      inert: false,
      tabIndex: -1,
      value: "",
      _text: "",
      clientWidth: width,
      clientHeight: height,
      scrollWidth: Math.min(width, 80),
      offsetWidth: 160,
      offsetHeight: 80,
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === doc.body || cur === doc.head || cur === doc.documentElement) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      get firstElementChild() { return this.children[0] || null; },
      get firstChild() { return this.children[0] || null; },
      get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
      },
      get childElementCount() { return this.children.length; },
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v ?? ""); },
      set className(v) { this._cn = String(v ?? ""); },
      get className() { return this._cn || ""; },
      appendChild(child) {
        if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(c => c !== child);
        child.parentNode = this;
        child.parentElement = this;
        this.children.push(child);
        this.childNodes = this.children;
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(c => c !== child);
        child.parentNode = this;
        child.parentElement = this;
        const idx = this.children.indexOf(ref);
        if (idx < 0) this.children.push(child); else this.children.splice(idx, 0, child);
        this.childNodes = this.children;
        return child;
      },
      remove() {
        if (!this.parentNode) return;
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode.childNodes = this.parentNode.children;
        this.parentNode = null;
        this.parentElement = null;
      },
      replaceChildren(...nodes) {
        for (const c of this.children) { c.parentNode = null; c.parentElement = null; }
        this.children = [];
        for (const n of nodes) this.appendChild(n);
        this.childNodes = this.children;
      },
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
        if (k === "id") this.id = String(v);
        if (k === "class") this.className = String(v);
      },
      hasAttribute(k) { return this.attributes.has(k); },
      getAttribute(k) { return this.attributes.get(k) ?? null; },
      removeAttribute(k) { this.attributes.delete(k); },
      contains(other) {
        for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
        return false;
      },
      closest(sel) {
        if (sel.startsWith(".")) {
          const cls = sel.slice(1);
          for (let cur = this; cur; cur = cur.parentNode) if (cur.classList?.contains(cls)) return cur;
        }
        return null;
      },
      matches(sel) {
        return sel.split(",").some(part => {
          const t = part.trim();
          if (t.startsWith(".")) return this.classList.contains(t.slice(1));
          return false;
        });
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          for (const c of node.children) {
            if (sel === "*" || (sel === "[data-date]" && Object.hasOwn(c.dataset, "date"))) out.push(c);
            else if (sel.includes(".orbit-ui-")) {
              for (const cls of sel.match(/\.orbit-[\w-]+/g) || []) {
                if (c.classList.contains(cls.slice(1))) { out.push(c); break; }
              }
            }
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      getBoundingClientRect() { return { left: 10, top: 10, right: 10 + this.clientWidth, bottom: 38, width: this.clientWidth, height: 28 }; },
      getClientRects() { return this.isConnected ? [this.getBoundingClientRect()] : []; },
      addEventListener(type, fn) {
        if (!this._ev.has(type)) this._ev.set(type, new Set());
        this._ev.get(type).add(fn);
      },
      removeEventListener(type, fn) { this._ev.get(type)?.delete(fn); },
      getRootNode() { return doc; },
      dispatchEvent(ev) {
        for (const fn of this._ev.get(ev.type) || []) fn(ev);
        return true;
      },
      focus() { doc.activeElement = this; },
      cloneNode() { return makeNode(this.tagName.toLowerCase(), this.namespaceURI); },
      getContext() {
        return {
          font: "",
          measureText(s) { return { width: String(s || "").length * 55 }; },
          clearRect() {},
          fillRect() {},
          getImageData() { return { data: new Uint8ClampedArray([100, 120, 140, 255]) }; },
        };
      },
      _ev: new Map(),
    };
    el.classList = makeClassList(el);
    el.ownerDocument = doc;
    return el;
  };
  const win = {
    innerWidth: 1024,
    innerHeight: 768,
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); },
    setTimeout,
    clearTimeout,
    setInterval() { return 1; },
    clearInterval() {},
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle(node) {
      return {
        fontFamily: "sans-serif",
        backgroundColor: node === doc.body ? (dark ? "rgb(30, 30, 30)" : "rgb(255, 255, 255)") : "rgba(0, 0, 0, 0)",
        getPropertyValue: k => node.style.getPropertyValue(k),
      };
    },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.disconnected = false; win._observers.push(this); }
      observe() {}
      disconnect() { this.disconnected = true; }
    },
    _observers: [],
  };
  doc = {
    nodeType: 9,
    defaultView: win,
    activeElement: null,
    createElement: tag => makeNode(tag),
    createElementNS: (ns, tag) => makeNode(tag, ns),
    getElementById(id) {
      const search = node => {
        if (node.id === id) return node;
        for (const c of node.children) { const f = search(c); if (f) return f; }
        return null;
      };
      return search(doc.documentElement);
    },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    getRootNode() { return doc; },
  };
  win.document = doc;
  doc.documentElement = makeNode("html");
  doc.head = makeNode("head");
  doc.body = makeNode("body");
  if (dark) doc.body.classList.add("theme-dark");
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  return { doc, win };
}

function loadOrbit(relPath, hostOverrides = {}, { build } = {}) {
  const cache = new Map();
  const obsidianStub = {
    Platform: { isMobile: false },
    Modal: class { constructor(app) { this.app = app; } open() {} close() {} },
    Scope: class { register() {} },
    MarkdownRenderer: { render: async () => {} },
    Component: class { load() {} unload() {} addChild() {} removeChild() {} register() {} },
    MarkdownView: class {},
    setIcon() {},
    ...hostOverrides,
  };
  const load = file => {
    const abs = path.resolve(file);
    if (abs.endsWith(".css")) return fs.readFileSync(abs, "utf8");
    if (cache.has(abs)) return cache.get(abs).exports;
    const mod = { exports: {} };
    cache.set(abs, mod);
    const localReq = spec => {
      if (spec === "obsidian") return obsidianStub;
      if (!spec.startsWith(".")) throw new Error(`Unexpected module in test: ${spec}`);
      let target = path.resolve(path.dirname(abs), spec);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    const code = fs.readFileSync(abs, "utf8");
    new Function("require", "module", "exports", "__filename", "__dirname", "__ORBIT_SUITE_BUILD__", code)(
      localReq, mod, mod.exports, abs, path.dirname(abs), build
    );
    return mod.exports;
  };
  return load(path.join(root, relPath));
}

describe("orbit-core UI isolation, state, widgets, charts, live-editor", () => {
  it("shares uiState per Document across modules and one overlay stack, so a popover of one bundle closes another bundle's", () => {
    const { doc: docA } = makeDom();
    const { doc: docB } = makeDom();
    const aKit = loadOrbit("ui/ui-kit.js");
    const bKit = loadOrbit("ui/ui-kit.js");
    const aPicker = loadOrbit("ui/date-picker.js");

    const g1 = aKit.group(docA.body, { title: "One" });
    const g2 = bKit.group(docA.body, { title: "Two" });
    const g3 = aKit.group(docB.body, { title: "Three" });
    assert.notEqual(g1.body.parentNode.id, g2.body.parentNode.id);
    assert.equal(g3.body.parentNode.id, "orbit-ui-group-1");

    const btn1 = aKit.button(docA.body, { label: "A" });
    const btn2 = bKit.button(docA.body, { label: "B" });
    const p1 = aKit.popover(btn1, () => {});
    assert.equal(p1.el.isConnected, true);
    const p2 = bKit.popover(btn2, () => {});
    assert.equal(p1.el.isConnected, false);
    assert.equal(p2.el.isConnected, true);
    p2.close();
    assert.equal(p2.el.isConnected, false);

    const f1 = aPicker.dateField(docA.body, { label: "Due" });
    const f2 = aPicker.dateField(docA.body, { label: "Start" });
    assert.notEqual(f1.getAttribute("aria-labelledby"), f2.getAttribute("aria-labelledby"));
  });

  it("a live editor without a file restores the workspace's active editor when it is released or destroyed", () => {
    const { doc } = makeDom();
    const hostPrev = { id: "note-editor", _loaded: true };
    const app = { workspace: { activeEditor: hostPrev }, keymap: { pushScope() {}, popScope() {} } };
    const live = loadOrbit("ui/live-editor.js");
    const comp = { addChild() {}, removeChild() {}, register() {} };

    const ed = live.createLiveEditor(app, doc.body, { component: comp, native: false });
    assert.deepEqual(kitLayers(doc), EAGER_LAYERS);
    assert.equal(doc.getElementById("orbit-live-editor-style"), null);
    assert.equal(app.workspace.activeEditor, hostPrev);
    ed.disabled = true;
    assert.equal(ed.disabled, true);
    ed.destroy();
    assert.equal(app.workspace.activeEditor, hostPrev);

    assert.throws(() => live.createLiveEditor(app, doc.body, {}), /Missing component context/);
  });

  it("linkableNotes asks the store capability which notes are Orbit data, and the pickers draw with the kit's pickers layer", () => {
    const { doc } = makeDom();
    const { registerCapabilities } = loadOrbit("runtime/capabilities.js");
    const pickers = loadOrbit("ui/pickers.js");
    const app = {
      vault: {
        getMarkdownFiles: () => [
          { path: "Notes/Plan.md" },
          { path: "PrivateStore/item.md" },
          { path: "Archive/old.md" },
        ],
      },
    };
    registerCapabilities(app, {
      mode: "personal",
      providerId: "orbit-personal",
      capabilities: { store: { inStore: p => p.startsWith("PrivateStore/") } },
    });
    const found = pickers.linkableNotes(app).map(f => f.path);
    assert.deepEqual(found, ["Notes/Plan.md"]);

    assert.equal(pickers.ensureStyles, undefined);
    pickers.chipList(doc.body, { items: [] });
    pickers.chipList(doc.body, { items: [] });
    assert.deepEqual(kitLayers(doc), [...EAGER_LAYERS, "pickers"]);
    assert.equal(doc.getElementById("orbit-pickers-style"), null);
    assert.equal(kitStyles(doc).at(-1).textContent, fs.readFileSync(path.join(root, "styles/pickers.css"), "utf8"));
  });

  it("two bundles of different builds draw with one set of kit styles that carries the newer build's text, never downgraded", () => {
    const { doc } = makeDom();
    const older = loadOrbit("ui/ui-kit.js", {}, { build: "0.1.0-dev.11+2026.11.20" });
    const newer = loadOrbit("ui/ui-kit.js", {}, { build: "0.1.0-dev.12+2026.11.22" });
    older.button(doc.body, { label: "Old" });
    newer.button(doc.body, { label: "New" });
    older.button(doc.body, { label: "Old again" });
    const { doc: other } = makeDom();
    newer.button(other.body, { label: "New" });
    older.button(other.body, { label: "Old" });
    for (const target of [doc, other]) {
      assert.deepEqual(kitLayers(target), EAGER_LAYERS);
      assert.deepEqual([...new Set(kitStyles(target).map(node => node.getAttribute("data-build")))], ["0.1.0-dev.12+2026.11.22"]);
    }
  });

  it("a tile that is not busy holds no spinner; setBusy(true) shows one after the busy delay and setBusy(false) removes it", () => {
    const { doc, win } = makeDom();
    const clock = fakeClock(win);
    const widgets = loadOrbit("ui/ui-widgets.js");
    const { BUSY_DELAY_MS } = loadOrbit("ui/loading.js");
    const grid = widgets.widgetGrid(doc.body);
    const tiles = Array.from({ length: 20 }, (_, index) => widgets.widget(grid, { id: `tile-${index}`, title: `Tile ${index}` }));
    const spinners = () => doc.body.querySelectorAll(".orbit-ui-spinner");
    assert.equal(spinners().length, 0);
    assert.ok(kitLayers(doc).includes("charts"));

    const tile = tiles[3];
    tile.setBusy(true);
    tile.setBusy(true);
    assert.equal(clock.pending(), 1);
    clock.tick(BUSY_DELAY_MS - 1);
    assert.equal(spinners().length, 0);
    assert.equal(tile.el.hasAttribute("aria-busy"), false);
    clock.tick(1);
    assert.equal(spinners().length, 1);
    const [spinner] = tile.head.querySelectorAll(".orbit-ui-spinner");
    assert.ok(spinner.classList.contains("orbit-ui-widget-busy"));
    assert.equal(spinner.nextSibling, tile.head.querySelector(".orbit-ui-widget-actions"));
    assert.equal(tile.el.getAttribute("aria-busy"), "true");
    assert.ok(tile.el.classList.contains("is-busy"));
    tile.setBusy(true);
    assert.equal(clock.pending(), 0);
    assert.equal(spinners().length, 1);

    tile.setBusy(false);
    assert.equal(spinners().length, 0);
    assert.equal(tile.el.hasAttribute("aria-busy"), false);
    assert.equal(tile.el.classList.contains("is-busy"), false);

    tiles[5].setBusy(true);
    clock.tick(BUSY_DELAY_MS / 2);
    tiles[5].setBusy(false);
    assert.equal(clock.pending(), 0);
    clock.tick(BUSY_DELAY_MS);
    assert.equal(spinners().length, 0);
    assert.equal(tiles[5].el.hasAttribute("aria-busy"), false);
  });

  it("batches segmentBar layout, separates drag cancel vs drop, and renders charts immediately on fallback height", async () => {
    const { doc, win } = makeDom({ width: 320, height: 0 });
    const widgets = loadOrbit("ui/ui-widgets.js");
    const charts = loadOrbit("ui/ui-charts.js");

    const bar = widgets.segmentBar(doc.body, {
      tall: true,
      parts: [{ id: "a", label: "Alpha", value: 60 }, { id: "b", label: "Beta", value: 40 }],
    });
    assert.equal(bar.el.children.length, 2);
    bar.destroy();

    const line = charts.lineChart(doc.body, {
      x: ["Mon", "Tue", "Wed"],
      series: [{ id: "s1", label: "Delta", values: [-5, 2, -1] }],
      area: true,
    });
    for (const obs of win._observers) obs.cb([]);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(line.el.querySelector(".orbit-ui-chart-svg"));
    assert.ok(Number.parseFloat(line.el.style.height) > 0);
    line.destroy();

    const cloud = charts.wordCloud(doc.body, {
      words: [{ text: "alpha", value: 10 }, { text: "beta", value: 5 }],
      size: { width: 320, height: 220 },
    });
    cloud.update({});
    const wordNodes = cloud.el.querySelectorAll(".orbit-ui-cloud-word");
    assert.equal(wordNodes.length, 2);
    assert.equal(wordNodes[0].tabIndex, 0);
    assert.equal(wordNodes[1].tabIndex, -1);
    cloud.destroy();
  });

  it("keeps Personal text-width defaults free of Collab strings while collab/text-width provides team tips", () => {
    const baseTW = loadOrbit("ui/text-width.js");
    const collabTW = loadOrbit("collab/text-width.js");
    let badgeAria = "";
    const makeBadge = () => ({
      dataset: {},
      setText() {},
      setAttribute(k, v) { if (k === "aria-label") badgeAria = v; },
    });
    const fakePlugin = {
      settings: { textWidthDefault: 0, textWidthSlider: true, textWidthSliderLength: 96 },
      localValue: () => null,
      app: {
        workspace: { getActiveFile: () => null, on: () => ({}), iterateAllLeaves() {} },
        loadLocalStorage: () => null,
        saveLocalStorage() {},
      },
      addStatusBarItem: () => ({
        addClass() {},
        createSpan: () => makeBadge(),
        createEl: () => ({ type: "range", value: "", style: { setProperty() {} }, setAttribute() {} }),
        style: { setProperty() {} },
        remove() {},
      }),
      register() {},
      registerEvent() {},
      registerDomEvent() {},
    };
    const p = new baseTW.TextWidth(fakePlugin);
    p.load();
    assert.equal(p.storageKey, "orbit-text-width");
    assert.equal(baseTW.STORAGE_KEY, "orbit-text-width");
    assert.equal(badgeAria.includes("default width"), true);
    assert.equal(badgeAria.includes("team"), false);

    const c = new collabTW.TextWidth(fakePlugin);
    c.load();
    assert.equal(c.storageKey, "orbit-identity-text-width");
    assert.equal(collabTW.STORAGE_KEY, "orbit-identity-text-width");
    assert.equal(badgeAria.includes("team default"), true);
  });

  it("el() puts the kit's style elements first in the head of each document, once per document, and no fallback sheet, and renders safe markdown", async () => {
    const { doc: docMain } = makeDom();
    const { doc: docPopout } = makeDom();
    const pluginStyle = docMain.createElement("style");
    pluginStyle.id = "orbit-plugin-style";
    docMain.head.appendChild(pluginStyle);

    const kit = loadOrbit("ui/ui-kit.js");
    assert.equal(kit.ensureStyles, undefined);
    kit.button(docMain.body, { label: "Save" });
    kit.button(docPopout.body, { label: "Popout" });

    for (const doc of [docMain, docPopout]) {
      assert.deepEqual(kitLayers(doc), EAGER_LAYERS);
      assert.deepEqual(doc.head.children.slice(0, EAGER_LAYERS.length), kitStyles(doc));
      assert.equal(doc.getElementById("orbit-ui-core-style"), null);
    }
    assert.equal(docMain.head.children.at(-1), pluginStyle);
    assert.equal(kitStyles(docMain)[1].textContent, ["panel.css", "modals.css", "cards.css", "markdown.css"].map(name => fs.readFileSync(path.join(root, "styles", name), "utf8")).join("\n"));

    let styleElements = 0;
    const createElement = docMain.createElement;
    docMain.createElement = tag => { if (tag === "style") styleElements++; return createElement(tag); };
    const headBefore = [...docMain.head.children];
    for (let index = 0; index < 200; index++) kit.el(docMain.body, "span", "orbit-ui-count", String(index));
    kit.toolbar(docMain.body);
    kit.group(docMain.body, { title: "More" });
    assert.equal(styleElements, 0);
    assert.deepEqual(docMain.head.children, headBefore);

    const widgets = loadOrbit("ui/ui-widgets.js");
    widgets.widget(docMain.body, { title: "Tile" });
    const themeTokens = new Set(cssRules(kitStyles(docMain)[0].textContent).flatMap(rule => rule.properties));
    assert.ok(themeTokens.has("--orbit-ui-pop-bg"));
    const containerTokens = [];
    for (const style of kitStyles(docMain)) {
      for (const rule of cssRules(style.textContent)) {
        if (!KIT_CONTAINERS.some(name => new RegExp(`\\.${name}(?![\\w-])`).test(rule.selector))) continue;
        for (const property of rule.properties) if (themeTokens.has(property)) containerTokens.push(`${rule.selector} { ${property} }`);
      }
    }
    assert.deepEqual(containerTokens, []);

    const pickers = loadOrbit("ui/pickers.js");
    const appNoStore = {
      vault: {
        getMarkdownFiles: () => [
          { path: "Notes/a.md" },
          { path: ".orbit/internal.md" },
          { path: "Orbit/internal.md" },
          { path: "Collaboration/visible-unless-store-claims.md" },
        ],
      },
    };
    assert.deepEqual(
      pickers.linkableNotes(appNoStore).map(f => f.path),
      ["Notes/a.md", "Collaboration/visible-unless-store-claims.md"],
    );

    let capturedMd = "";
    const safeMd = loadOrbit("markdown/safe-markdown.js", {
      MarkdownRenderer: {
        render: async (_app, md, container) => {
          capturedMd = md;
          const badImg = docMain.createElement("img");
          badImg.setAttribute("src", "https://evil.test/beacon.png");
          const badLink = docMain.createElement("a");
          badLink.setAttribute("href", "obsidian://open?vault=x");
          const goodLink = docMain.createElement("a");
          goodLink.setAttribute("href", "https://example.com");
          container.appendChild(badImg);
          container.appendChild(badLink);
          container.appendChild(goodLink);
        },
      },
    });
    const host = docMain.createElement("div");
    await safeMd.renderSafeMarkdown({}, "Hi <script>x</script> and `<b>`", host);
    assert.equal(capturedMd.replaceAll("\u2060", ""), "Hi &lt;script>x&lt;/script> and `<b>`");
    const [img, linkBad, linkGood] = host.children;
    assert.equal(img.attributes.has("src"), false);
    assert.equal(linkBad.attributes.has("href"), false);
    assert.equal(linkGood.attributes.has("href"), true);
  });
});
