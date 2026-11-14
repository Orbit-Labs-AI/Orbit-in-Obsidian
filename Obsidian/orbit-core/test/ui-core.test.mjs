import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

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
      className: "",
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

function loadOrbit(relPath, hostOverrides = {}) {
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
    new Function("require", "module", "exports", "__filename", "__dirname", code)(
      localReq, mod, mod.exports, abs, path.dirname(abs)
    );
    return mod.exports;
  };
  return load(path.join(root, relPath));
}

describe("orbit-core UI isolation, state, widgets, charts, live-editor", () => {
  it("shares uiState per Document across modules (`V3-35`) and coordinates popovers/IDs", () => {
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
    let firstClosed = 0;
    const p1 = aKit.popover(btn1, () => {});
    const origClose = p1.close;
    p1.close = (...args) => { firstClosed++; return origClose(...args); };
    const p2 = bKit.popover(btn2, () => {});
    assert.equal(firstClosed, 1);
    p2.close();

    const f1 = aPicker.dateField(docA.body, { label: "Due" });
    const f2 = aPicker.dateField(docA.body, { label: "Start" });
    assert.notEqual(f1.getAttribute("aria-labelledby"), f2.getAttribute("aria-labelledby"));
  });

  it("sets editorHost.file = null and restores activeEditor on release (`S4-01`, `V2-COMP-04`)", () => {
    const { doc } = makeDom();
    const hostPrev = { id: "note-editor", _loaded: true };
    const app = { workspace: { activeEditor: hostPrev }, keymap: { pushScope() {}, popScope() {} } };
    const live = loadOrbit("ui/live-editor.js");
    const comp = { addChild() {}, removeChild() {}, register() {} };

    const ed = live.createLiveEditor(app, doc.body, { component: comp, native: false });
    assert.ok(doc.getElementById("orbit-live-editor-style")?.dataset.orbitHash);
    assert.equal(app.workspace.activeEditor, hostPrev);
    ed.disabled = true;
    assert.equal(ed.disabled, true);
    ed.destroy();
    assert.equal(app.workspace.activeEditor, hostPrev);

    assert.throws(() => live.createLiveEditor(app, doc.body, {}), /Missing component context/);
  });

  it("checks store capability in linkableNotes and keeps pickers hash-synced (`PERF-03`, `V2-COMP-04`)", () => {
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

    pickers.ensureStyles(doc);
    assert.ok(doc.getElementById("orbit-pickers-style")?.dataset.orbitHash);
  });

  it("batches segmentBar layout, separates drag cancel vs drop, and renders charts immediately on fallback height (`PERF-15`)", async () => {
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

  it("injects fallback core styles per Document including popouts without overriding plugin styles (V2-COMP-01) and renders safe markdown (V3-22)", async () => {
    const { doc: docMain } = makeDom();
    const { doc: docPopout } = makeDom();
    const pluginStyle = docMain.createElement("style");
    pluginStyle.id = "orbit-plugin-style";
    docMain.head.appendChild(pluginStyle);

    const kit = loadOrbit("ui/ui-kit.js");
    kit.button(docMain.body, { label: "Save" });
    kit.button(docPopout.body, { label: "Popout" });

    const mainFallback = docMain.getElementById("orbit-ui-core-style");
    const popoutFallback = docPopout.getElementById("orbit-ui-core-style");
    assert.ok(mainFallback);
    assert.ok(popoutFallback);
    assert.equal(docMain.head.firstChild, mainFallback);
    assert.ok(mainFallback.textContent.includes(".orbit-ui-popover"));
    assert.ok(mainFallback.textContent.includes(".orbit-ui-chart"));
    assert.ok(mainFallback.textContent.includes("[hidden]"));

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
    assert.equal(capturedMd, "Hi &lt;script>x&lt;/script> and `<b>`");
    const [img, linkBad, linkGood] = host.children;
    assert.equal(img.attributes.has("src"), false);
    assert.equal(linkBad.attributes.has("href"), false);
    assert.equal(linkGood.attributes.has("href"), true);
  });
});
