"use strict";
const obsidian = require("obsidian");
const { MarkdownRenderChild, Plugin, Modal, Notice, PluginSettingTab, Setting, debounce, setIcon } = obsidian;
const { configureI18n, t } = require("../../../../orbit-core/runtime/i18n");
const { SETTINGS_NOT_SAVED, readPluginData, savePluginData } = require("../../../../orbit-core/runtime/plugin-data");
const { fencedBlocks } = require("../../../../orbit-core/markdown/fences");
const { SVG_NS, readTheme, buildPalette, mermaidConfig, obsidianConfig, parseHeatmap, drawHeatmap } = require("./heatmap");
const { collectFolderMap, renderFolderMap } = require("./folder-map");
const MAX_CACHE_BYTES = 4 * 1024 * 1024, LIVE = Symbol.for("orbit-personal-diagrams.live"), DEFAULTS = Object.freeze({ theme: true, fit: true, fullView: true });
const SIZING = ["width", "height", "max-width", "max-height", "margin", "display", "transform", "cursor", "user-select", "touch-action", "outline", "opacity"];
const CHECKED = ["mermaid", "heatmap", "orbit-folders"];
const settingsOf = saved => Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, typeof saved?.[key] === "boolean" ? saved[key] : value]));
const COPY = Object.freeze({
  en: { fullView: "Open full size", copyImage: "Copy image", copiedImage: "Image copied to clipboard", copyFailed: "Unable to copy image to clipboard", fit: "Fit", actual: "Actual size", zoomIn: "Zoom in", zoomOut: "Zoom out", redraw: "Redraw diagrams",
    theme: "Orbit theme", fitName: "Fit to space", fullBtn: "Full-size button" },
  zh: { fullView: "全尺寸查看", copyImage: "复制图片", copiedImage: "已复制图片到剪贴板", copyFailed: "无法复制图片到剪贴板", fit: "适应窗口", actual: "实际大小", zoomIn: "放大", zoomOut: "缩小", redraw: "重新绘制图表", theme: "Orbit 主题", fitName: "适应空间", fullBtn: "全尺寸按钮" },
});
function hashContent(text) {
  const s = String(text ?? ""); let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
class SvgLruCache {
  constructor(maxBytes = MAX_CACHE_BYTES) {
    this.maxBytes = maxBytes;
    this.bytes = 0;
    this.map = new Map();
  }
  sizeOf(v) {
    const s = typeof v === "object" && v !== null ? String(v.svg || "") : String(v);
    return typeof Buffer !== "undefined" ? Buffer.byteLength(s, "utf8") : s.length * 2;
  }
  get(key) {
    const e = this.map.get(key);
    if (!e) return null;
    this.map.delete(key);
    this.map.set(key, e);
    return e.val;
  }
  set(key, val) {
    const sz = this.sizeOf(val);
    if (sz > this.maxBytes) return false;
    const prev = this.map.get(key);
    if (prev) {
      this.bytes -= prev.bytes;
      this.map.delete(key);
    }
    this.map.set(key, { val, bytes: sz });
    this.bytes += sz;
    while (this.bytes > this.maxBytes && this.map.size) {
      const k = this.map.keys().next().value;
      this.bytes -= this.map.get(k).bytes;
      this.map.delete(k);
    }
    return true;
  }
  clear() {
    this.map.clear();
    this.bytes = 0;
  }
}
function parseViewBox(svg) {
  const raw = svg?.getAttribute?.("viewBox") || "";
  if (raw) { const p = raw.trim().split(/[\s,]+/).map(Number);
  if (p.length === 4 && p.every(Number.isFinite) && p[2] > 0 && p[3] > 0) return {
    x: p[0], y: p[1], w: p[2], h: p[3] };
    }
  const bv = svg?.viewBox?.baseVal;
  if (bv && bv.width > 0 && bv.height > 0) return {
    x: Number.isFinite(bv.x) ? bv.x : 0, y: Number.isFinite(bv.y) ? bv.y : 0, w: bv.width, h: bv.height };
  return { x: 0, y: 0, w: parseFloat(svg?.getAttribute?.("width")) || svg?.clientWidth || 400, h: parseFloat(svg?.getAttribute?.("height")) || svg?.clientHeight || 300 };
}
const detectEngine = (obs = obsidian) => (typeof obs?.loadPele === "function" ? "pele" : typeof obs?.loadMermaid === "function" ? "mermaid" : "none");
function heatmapDefinition() {
  const db = { model: null, title: "" };
  const diagram = {
    db: {
      clear: () => {
        db.model = null;
        db.title = "";
      },
      setDiagramTitle: title => {
        db.title = String(title || "");
      },
      getDiagramTitle: () => db.title,
    },
    parser: {
      parse: async text => {
        const model = parseHeatmap(text);
        db.model = { ...model, title: model.title || db.title };
      },
    },
    renderer: {
      draw: (_t, id) => {
        const live = globalThis[LIVE];
        const docs = live?.allDocuments?.() || (globalThis.document ? [globalThis.document] : []);
        let svg = null;
        for (const d of docs) {
          svg = d?.getElementById?.(id) || null;
          if (svg) break;
        }
        if (svg && db.model) {
          const doc = svg.ownerDocument || globalThis.document;
          drawHeatmap(db.model, svg, live?.palette || buildPalette(readTheme(doc)));
        }
      },
    },
    styles: () => "",
  };
  return {
    id: "heatmap",
    detector: text => /^\s*heatmap\b/i.test(text),
    loader: async () => ({ id: "heatmap", diagram }),
  };
}
let svgUid = 0;
function isolateSvgIds(svgText, opts = {}) {
  const cfg = typeof opts === "string" ? { prefix: opts } : (opts || {});
  const prefix = cfg.prefix || `od${++svgUid}-`;
  const oldId = typeof cfg.oldId === "string" ? cfg.oldId : "";
  const newId = typeof cfg.newId === "string" ? cfg.newId : "";
  const ids = new Map();
  const raw = String(svgText || "");
  for (const m of raw.matchAll(/\bid=(["'])([^"']+)\1/g)) {
    const found = m[2];
    if (ids.has(found)) continue;
    ids.set(found, oldId && newId && found === oldId ? newId : `${prefix}${found}`);
  }
  if (oldId && newId && !ids.has(oldId)) ids.set(oldId, newId);
  if (!ids.size) return raw;
  const out = raw
    .replace(/\bid=(["'])([^"']+)\1/g, (m, q, id) => (ids.has(id) ? `id=${q}${ids.get(id)}${q}` : m))
    .replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/g, (m, q, id) => (ids.has(id) ? `url(${q}#${ids.get(id)}${q})` : m))
    .replace(/\b((?:xlink:)?href)=(["'])#([^"']+)\2/g, (m, a, q, id) => (ids.has(id) ? `${a}=${q}#${ids.get(id)}${q}` : m))
    .replace(/\b(aria-(?:labelledby|describedby))=(["'])([^"']+)\2/g, (m, a, q, val) => `${a}=${q}${val.split(/\s+/).map(x => ids.get(x) || x).join(" ")}${q}`);
  return out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, open, css, close) => {
    const nextCss = css.replace(/#([^\s,{}>+~.:;()[\]"']+)/g, (tok, id) => (ids.has(id) ? `#${ids.get(id)}` : tok));
    return `${open}${nextCss}${close}`;
  });
}
function isolateDomSvgIds(svgEl, prefix = `od${++svgUid}-`) {
  if (!svgEl?.querySelectorAll) return;
  const ids = new Map();
  const nodes = [svgEl, ...svgEl.querySelectorAll("*")];
  for (const n of nodes) {
    const id = n.getAttribute?.("id");
    if (id && !ids.has(id)) ids.set(id, `${prefix}${id}`);
  }
  if (!ids.size) return;
  for (const n of nodes) {
    const id = n.getAttribute?.("id");
    if (id && ids.has(id)) n.setAttribute("id", ids.get(id));
    for (const attr of ["fill", "stroke", "clip-path", "mask", "filter", "marker-start", "marker-mid", "marker-end", "style"]) {
      const v = n.getAttribute?.(attr);
      if (v && v.includes("url(#")) {
        n.setAttribute(attr, v.replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/g, (m, q, k) => (ids.has(k) ? `url(${q}#${ids.get(k)}${q})` : m)));
      }
    }
    for (const attr of ["href", "xlink:href"]) {
      const v = n.getAttribute?.(attr);
      if (v && v.startsWith("#") && ids.has(v.slice(1))) n.setAttribute(attr, `#${ids.get(v.slice(1))}`);
    }
    for (const attr of ["aria-labelledby", "aria-describedby"]) {
      const v = n.getAttribute?.(attr);
      if (v) n.setAttribute(attr, v.split(/\s+/).map(x => ids.get(x) || x).join(" "));
    }
    if (n.tagName?.toLowerCase?.() === "style" && typeof n.textContent === "string") {
      n.textContent = n.textContent.replace(/#([^\s,{}>+~.:;()[\]"']+)/g, (tok, k) => (ids.has(k) ? `#${ids.get(k)}` : tok));
    }
  }
}
class FullViewModal extends Modal {
  constructor(plugin, svg) {
    super(plugin.app);
    this.plugin = plugin;
    this.svg = svg;
    this.scale = 1;
    this.x = 0;
    this.y = 0;
    this.stopDrag = null;
    this.rafId = null;
    this.rafWin = null;
    this.ro = null;
  }
  onOpen() {
    this.plugin.fullViews?.add(this);
    const copy = this.plugin.copy();
    const doc = this.contentEl?.ownerDocument || globalThis.document;
    const win = doc?.defaultView || globalThis;
    this.modalEl?.classList?.add?.("orbit-diagrams-modal");
    const stage = doc.createElement("div");
    stage.className = "orbit-diagrams-stage";
    this.contentEl.appendChild(stage);
    const vb = parseViewBox(this.svg);
    this.viewBox = vb;
    this.size = { w: Math.max(1, vb.w), h: Math.max(1, vb.h) };
    const clone = this.svg.cloneNode(true);
    isolateDomSvgIds(clone);
    clone.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    clone.setAttribute("width", String(vb.w));
    clone.setAttribute("height", String(vb.h));
    for (const name of SIZING) clone.style?.removeProperty?.(name);
    stage.appendChild(clone);
    this.stage = stage;
    this.view = clone;
    const bar = doc.createElement("div");
    bar.className = "orbit-diagrams-zoombar";
    this.contentEl.appendChild(bar);
    const buttons = [
      ["zoom-out", copy.zoomOut, () => this.zoom(0.8)],
      ["maximize", copy.fit, () => this.fitView()],
      ["scan", copy.actual, () => this.place(1)],
      ["zoom-in", copy.zoomIn, () => this.zoom(1.25)],
      ["copy", copy.copyImage, () => { void this.plugin.copyDiagram(this.svg?.isConnected ? this.svg : this.view); }],
    ];
    for (const [icon, lbl, fn] of buttons) {
      const b = doc.createElement("button");
      b.className = "clickable-icon";
      b.setAttribute("aria-label", lbl);
      setIcon?.(b, icon);
      b.addEventListener("click", fn);
      bar.appendChild(b);
    }
    let drag = null;
    const onMove = e => {
      if (!drag) return;
      this.x = e.clientX - drag.x;
      this.y = e.clientY - drag.y;
      this.apply();
    };
    const stop = () => {
      if (!drag) return;
      const pid = drag.pid;
      drag = null;
      stage.classList?.remove?.("is-dragging");
      doc.removeEventListener("pointermove", onMove);
      doc.removeEventListener("pointerup", stop);
      doc.removeEventListener("pointercancel", stop);
      win?.removeEventListener?.("blur", stop);
      if (pid != null) {
        try {
          stage.releasePointerCapture?.(pid);
        } catch {}
      }
    };
    this.stopDrag = stop;
    stage.addEventListener("wheel", e => {
      e.preventDefault();
      const r = stage.getBoundingClientRect?.() || { left: 0, top: 0 };
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    stage.addEventListener("pointerdown", e => {
      stop();
      drag = { x: e.clientX - this.x, y: e.clientY - this.y, pid: e.pointerId };
      stage.classList?.add?.("is-dragging");
      if (e.pointerId != null) {
        try {
          stage.setPointerCapture?.(e.pointerId);
        } catch {}
      }
      doc.addEventListener("pointermove", onMove);
      doc.addEventListener("pointerup", stop);
      doc.addEventListener("pointercancel", stop);
      win?.addEventListener?.("blur", stop);
    });
    stage.addEventListener("dblclick", () => (Math.abs(this.scale - 1) < 0.01 ? this.fitView() : this.place(1)));
    for (const [k, fn] of [["=", () => this.zoom(1.25)], ["-", () => this.zoom(0.8)], ["0", () => this.fitView()]]) {
      this.scope?.register?.([], k, () => {
        fn();
        return false;
      });
    }
    this.fitView();
    const raf = win?.requestAnimationFrame || globalThis.requestAnimationFrame;
    if (typeof raf === "function") {
      this.rafWin = win;
      this.rafId = raf(() => {
        this.rafId = null;
        if (this.stage) this.fitView();
      });
    }
    const RO = win?.ResizeObserver || globalThis.ResizeObserver;
    if (typeof RO === "function") {
      this.ro = new RO(() => {
        if (this.stage) this.fitView();
      });
      this.ro.observe(stage);
    }
  }
  rect() {
    const r = this.stage?.getBoundingClientRect?.() || {};
    return { w: r.width || 800, h: r.height || 600 };
  }
  fitView() {
    const { w, h } = this.rect();
    const sw = Math.max(1, this.size.w || 1);
    const sh = Math.max(1, this.size.h || 1);
    const raw = Math.min((w - 32) / sw, (h - 32) / sh, 2);
    const clamped = Math.min(8, Math.max(0.1, Number.isFinite(raw) ? raw : 1));
    this.place(clamped);
  }
  place(scale) {
    const { w, h } = this.rect();
    const safe = Math.min(8, Math.max(0.1, Number.isFinite(scale) ? scale : 1));
    this.scale = safe;
    this.x = (w - this.size.w * safe) / 2;
    this.y = (h - this.size.h * safe) / 2;
    this.apply();
  }
  zoom(factor, cx, cy) {
    const { w, h } = this.rect();
    const px = cx ?? w / 2;
    const py = cy ?? h / 2;
    const base = this.scale > 0 ? this.scale : 1;
    const next = Math.min(8, Math.max(0.1, base * factor));
    this.x = px - (px - this.x) * (next / base);
    this.y = py - (py - this.y) * (next / base);
    this.scale = next;
    this.apply();
  }
  apply() {
    if (this.view?.style) this.view.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }
  onClose() {
    this.plugin.fullViews?.delete(this);
    this.stopDrag?.();
    this.stopDrag = null;
    if (this.rafId != null) {
      const cancel = this.rafWin?.cancelAnimationFrame || globalThis.cancelAnimationFrame;
      cancel?.(this.rafId);
      this.rafId = null;
      this.rafWin = null;
    }
    if (this.ro) {
      try {
        this.ro.disconnect();
      } catch {}
      this.ro = null;
    }
    this.stage = null;
    this.view = null;
    if (this.contentEl) this.contentEl.textContent = "";
  }
}
class DiagramsSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const c = this.plugin.copy(); this.containerEl.textContent = "";
    for (const [k, n] of [["theme", c.theme], ["fit", c.fitName], ["fullView",
      c.fullBtn]]) new Setting(this.containerEl).setName(n).addToggle(control => control.setValue(this.plugin.settings[k]).onChange(value => this.plugin.changeSettings({ [k]: value })));
  }
}
class OrbitDiagramsPlugin extends Plugin {
  constructor(...args) {
    super(...args);
    this.fullViews = new Set();
    this.watching = new Set();
    this.folderMaps = new Set();
  }
  async onload() {
    this.unloaded = false;
    this.pele = null;
    this.mermaid = null;
    this.mermaidPromise = null;
    this.fontsReady = false;
    this.windowDocs = new Set();
    configureI18n(() => this.lang());
    const { data } = await readPluginData(this);
    if (this.unloaded) return;
    this.settings = settingsOf(data);
    this.cache = new SvgLruCache(MAX_CACHE_BYTES);
    this.engineKind = detectEngine(obsidian);
    this.api = Object.freeze({ version: 1, check: input => this.check(input), engine: () => this.engineKind });
    globalThis[LIVE] = this;
    this.applyTheme();
    this.registerMarkdownCodeBlockProcessor("heatmap", (s, el) => this.renderHeatmapBlock(s, el));
    this.registerMarkdownCodeBlockProcessor("orbit-folders", (s, el, ctx) => this.mountFolderMap(s, el, ctx));
    const redrawFolders = debounce(() => {
      for (const draw of this.folderMaps) draw();
    }, 400, true);
    this.register(() => redrawFolders.cancel());
    this.registerEvent(this.app.workspace.on("orbit-split-view:changed", redrawFolders));
    this.app.workspace.onLayoutReady?.(() => {
      if (this.unloaded) return;
      for (const event of ["create", "delete", "rename"]) this.registerEvent(this.app.vault.on(event, redrawFolders));
    });
    this.registerMarkdownPostProcessor?.((el, ctx) => this.attachToolsIn(el, ctx));
    this.registerEvent(this.app.workspace.on("css-change", () => {
      if (!this.unloaded) this.refreshTheme();
    }));
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => this.handleFileMenu(menu, file)));
    this.registerEvent(this.app.workspace.on("window-open", (_wsWin, win) => {
      if (this.unloaded) return;
      const d = win?.document;
      if (d) {
        this.windowDocs.add(d);
        this.syncBodyClasses(d);
      }
    }));
    this.registerEvent(this.app.workspace.on("window-close", (_wsWin, win) => {
      const d = win?.document;
      if (d) {
        this.clearBodyClasses(d);
        this.windowDocs.delete(d);
      }
    }));
    for (const e of ["orbit-language:changed", "orbit-personal:loaded"]) {
      this.registerEvent(this.app.workspace.on(e, () => {
        if (!this.unloaded) this.followLanguage();
      }));
    }
    this.shownCopy = this.copy();
    this.redrawCommand = this.addCommand({ id: "redraw", name: this.shownCopy.redraw, callback: () => this.refreshTheme(true) });
    this.addSettingTab(this.settingTab = new DiagramsSettingTab(this.app, this));
    globalThis.document?.fonts?.ready?.then(() => {
      if (!this.unloaded) {
        this.fontsReady = true;
        this.refreshTheme(false);
      }
    });
    if (this.engineKind === "pele") {
      void this.ensurePele().then(pele => {
        if (!this.unloaded && !pele && typeof obsidian.loadMermaid === "function") {
          this.engineKind = "mermaid";
          this.app.workspace.onLayoutReady?.(() => {
            if (!this.unloaded) void this.ensureMermaid();
          });
        }
      });
    } else if (this.engineKind === "mermaid") {
      this.app.workspace.onLayoutReady?.(() => {
        if (!this.unloaded) void this.ensureMermaid();
      });
    }
  }
  allDocuments() {
    const docs = new Set();
    if (globalThis.document) docs.add(globalThis.document);
    for (const d of this.windowDocs || []) if (d) docs.add(d);
    this.app?.workspace?.iterateAllLeaves?.(leaf => {
      const d = leaf?.view?.containerEl?.ownerDocument || leaf?.containerEl?.ownerDocument;
      if (d) docs.add(d);
    });
    return [...docs];
  }
  syncBodyClasses(doc) {
    const cls = doc?.body?.classList;
    if (!cls) return;
    cls.toggle("orbit-diagrams", true);
    cls.toggle("orbit-diagrams-theme", Boolean(this.settings?.theme));
    cls.toggle("orbit-diagrams-fit", Boolean(this.settings?.fit));
  }
  clearBodyClasses(doc) {
    const cls = doc?.body?.classList;
    if (!cls) return;
    for (const n of ["orbit-diagrams", "orbit-diagrams-theme", "orbit-diagrams-fit"]) {
      cls.remove(n);
    }
  }
  onunload() {
    this.unloaded = true;
    for (const view of [...this.fullViews]) view.close();
    for (const observer of this.watching) observer.disconnect();
    this.watching.clear();
    if (globalThis[LIVE] === this) delete globalThis[LIVE];
    if (this.mermaid && this.mermaid.render === this.wrappedMermaid) this.mermaid.render = this.origMermaid;
    if (this.pele && this.pele.render === this.wrappedPele) this.pele.render = this.origPele;
    try {
      this.mermaid?.initialize?.(obsidianConfig());
    } catch {}
    this.cache?.clear();
    for (const d of this.allDocuments()) this.clearBodyClasses(d);
    this.windowDocs?.clear?.();
  }
  lang() {
    return /^en/i.test(String(this.app?.plugins?.plugins?.["orbit-personal"]?.settings?.language || "")) ? "en" : "zh";
  }
  copy() {
    return COPY[this.lang()] || COPY.zh;
  }
  followLanguage() {
    const copy = this.copy(), old = this.shownCopy;
    if (copy === old) return;
    this.shownCopy = copy;
    const command = this.redrawCommand;
    if (command?.name?.endsWith(old.redraw)) command.name = command.name.slice(0, -old.redraw.length) + copy.redraw;
    this.app.workspace?.trigger?.("post-processor-change");
    for (const doc of this.allDocuments()) for (const button of doc.querySelectorAll?.(".orbit-diagrams-tools button") || []) button.setAttribute("aria-label", button.getAttribute("data-action") === "copy" ? copy.copyImage : copy.fullView);
    this.redrawSettings();
  }
  redrawSettings() {
    if (this.settingTab?.containerEl?.isConnected) this.settingTab.display();
  }
  async changeSettings(change) {
    const next = this.settings = { ...this.settings, ...change };
    this.refreshTheme();
    try {
      if (await savePluginData(this, next) === "changed" && this.settings === next) await this.onExternalSettingsChange();
    } catch (error) {
      if (this.unloaded) return;
      this.notify(error?.code === SETTINGS_NOT_SAVED ? t(error.message) : t("The settings were not saved: the settings file could not be written."));
      if (this.settings === next) await this.onExternalSettingsChange();
    }
  }
  async onExternalSettingsChange() {
    if (this.unloaded || !this.settings) return;
    const { state, data } = await readPluginData(this);
    if (this.unloaded || state === "unreadable") return;
    this.settings = settingsOf(data);
    this.refreshTheme();
    this.redrawSettings();
  }
  applyTheme() {
    const doc = globalThis.document;
    this.palette = buildPalette(readTheme(doc));
    this.signature = hashContent(JSON.stringify({
      p: this.palette,
      s: this.settings,
      f: Boolean(this.fontsReady),
    }));
    for (const d of this.allDocuments()) this.syncBodyClasses(d);
    const cfg = this.settings.theme ? mermaidConfig(this.palette) : obsidianConfig();
    if (this.pele?.setTheme && this.settings.theme) this.pele.setTheme(this.palette);
    else this.pele?.initialize?.(cfg);
    this.mermaid?.initialize?.(cfg);
  }
  refreshTheme(force = false) {
    const prev = this.signature;
    this.applyTheme();
    if (force || this.signature !== prev) {
      this.cache?.clear?.();
      this.app.workspace?.trigger?.("post-processor-change");
    }
  }
  wrapRenderer(engine, kind) {
    if (typeof engine?.render !== "function") return;
    const orig = engine.render;
    const plugin = this;
    const wrapped = async function (id, text, container) {
      if (plugin.unloaded || /^\s*click\s/m.test(text)) return orig.call(this, id, text, container);
      const key = hashContent(`${kind}\0${plugin.signature}\0${text}`);
      const hit = plugin.cache.get(key);
      if (hit) {
        return { svg: isolateSvgIds(hit.svg, { oldId: hit.renderId, newId: id }), diagramType: hit.diagramType, bindFunctions: () => {} };
      }
      const res = await orig.call(this, id, text, container);
      if (res?.svg) plugin.cache.set(key, { svg: res.svg, renderId: id, diagramType: res.diagramType });
      return res;
    };
    if (kind === "pele") {
      this.origPele = orig;
      this.wrappedPele = wrapped;
    } else {
      this.origMermaid = orig;
      this.wrappedMermaid = wrapped;
    }
    engine.render = wrapped;
  }
  async ensurePele() {
    if (this.pele || typeof obsidian.loadPele !== "function") return this.pele;
    try {
      const pele = await obsidian.loadPele();
      if (this.unloaded || !pele) return null;
      this.pele = pele;
      this.wrapRenderer(pele, "pele");
      this.applyTheme();
      return pele;
    } catch {
      return null;
    }
  }
  async ensureMermaid() {
    if (this.mermaid || typeof obsidian.loadMermaid !== "function") return this.mermaid;
    if (!this.mermaidPromise) {
      this.mermaidPromise = Promise.resolve()
        .then(() => obsidian.loadMermaid())
        .then(m => {
          if (this.unloaded || !m) return null;
          this.mermaid = m;
          this.wrapRenderer(m, "mermaid");
          m.registerExternalDiagrams?.([heatmapDefinition()]);
          this.applyTheme();
          return m;
        })
        .catch(() => null)
        .finally(() => {
          this.mermaidPromise = null;
        });
    }
    return this.mermaidPromise;
  }
  notify(msg) {
    if (typeof Notice === "function") new Notice(msg);
  }
  handleFileMenu(menu, file) {
    if (this.unloaded || !file?.extension) return;
    const ext = String(file.extension).toLowerCase();
    if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "md") return;
    const clip = require("../../../../orbit-core/ui/image-clipboard");
    const doc = menu?.dom?.ownerDocument || globalThis.document;
    clip.patchImageCopyMenu(menu, file, {
      doc,
      win: doc?.defaultView || globalThis,
      onCopied: () => this.notify(this.copy().copiedImage),
      onFailed: () => this.notify(this.copy().copyFailed),
    });
  }
  copyDiagram(svg) {
    if (this.unloaded || !svg) return Promise.resolve(false);
    const clip = require("../../../../orbit-core/ui/image-clipboard");
    const doc = svg.ownerDocument || globalThis.document;
    return clip.copySvgElement(svg, {
      doc,
      win: doc?.defaultView || globalThis,
      onCopied: () => this.notify(this.copy().copiedImage),
      onFailed: () => this.notify(this.copy().copyFailed),
    });
  }
  attachFullButton(host, svg) {
    if (!host || !svg || host.querySelector?.(".orbit-diagrams-tools")) return;
    const doc = host.ownerDocument || globalThis.document;
    const tools = doc.createElement("div");
    tools.className = "orbit-diagrams-tools";
    const copyBtn = doc.createElement("button");
    copyBtn.className = "clickable-icon";
    copyBtn.setAttribute("data-action", "copy");
    copyBtn.setAttribute("aria-label", this.copy().copyImage);
    setIcon?.(copyBtn, "copy");
    copyBtn.addEventListener("click", e => {
      e.preventDefault();
      e.stopPropagation();
      void this.copyDiagram(svg);
    });
    tools.appendChild(copyBtn);
    if (this.settings.fullView) {
      const btn = doc.createElement("button");
      btn.className = "clickable-icon";
      btn.setAttribute("data-action", "full");
      btn.setAttribute("aria-label", this.copy().fullView);
      setIcon?.(btn, "maximize-2");
      btn.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        new FullViewModal(this, svg).open();
      });
      tools.appendChild(btn);
    }
    host.appendChild(tools);
  }
  attachToolsIn(el, ctx) {
    if (!el?.querySelectorAll) return;
    const attach = () => {
      let drawn = !el.querySelector("code.language-mermaid");
      for (const box of el.querySelectorAll(".mermaid, .pele")) {
        const svg = box.querySelector?.("svg");
        if (svg) this.attachFullButton(box, svg);
        else drawn = false;
      }
      return drawn;
    };
    const Observer = el.ownerDocument?.defaultView?.MutationObserver;
    if (attach() || !Observer || typeof ctx?.addChild !== "function") return;
    const observer = new Observer(() => {
      if (this.unloaded || attach()) stop();
    });
    const stop = () => {
      observer.disconnect();
      this.watching.delete(observer);
    };
    this.watching.add(observer);
    observer.observe(el, { childList: true, subtree: true });
    const child = new MarkdownRenderChild(el);
    child.onunload = stop;
    ctx.addChild(child);
  }
  mountFolderMap(source, el, ctx) {
    const draw = () => renderFolderMap(el, this.app, source, this.lang());
    draw();
    if (typeof ctx?.addChild !== "function") return;
    this.folderMaps.add(draw);
    const child = new MarkdownRenderChild(el);
    child.onunload = () => this.folderMaps.delete(draw);
    ctx.addChild(child);
  }
  renderHeatmapBlock(source, el) {
    const doc = el.ownerDocument || globalThis.document;
    el.textContent = "";
    const frame = doc.createElement("div");
    frame.className = "orbit-diagrams-frame";
    try {
      const src = /^\s*heatmap\b/i.test(source) ? source : `heatmap\n${source}`;
      const model = parseHeatmap(src);
      const svg = doc.createElementNS ? doc.createElementNS(SVG_NS, "svg") : doc.createElement("svg");
      drawHeatmap(model, svg, this.palette || buildPalette(readTheme(doc)), el.clientWidth || 600);
      frame.appendChild(svg);
      this.attachFullButton(frame, svg);
    } catch (err) {
      const box = doc.createElement("div");
      box.className = "orbit-diagrams-error";
      box.textContent = String(err?.message || err);
      frame.appendChild(box);
    }
    el.appendChild(frame);
  }
  async check(pathOrText) {
    const raw = String(pathOrText ?? ""), file = this.app?.vault?.getAbstractFileByPath?.(raw) || null, text = file ? await this.app.vault.cachedRead(file) : raw, blocks = [];
    if (file) {
      for (const { line, info, body } of fencedBlocks(text)) {
        const lang = (/^[\w-]*/.exec(info)?.[0] || "").toLowerCase();
        if (CHECKED.includes(lang)) blocks.push({ line: line + 1, lang, body });
      }
    } else blocks.push({ line: 1, lang: /^\s*heatmap\b/i.test(text) ? "heatmap" : "mermaid", body: text });
    const results = [];
    for (const block of blocks) {
      if (this.unloaded) throw new Error("Orbit Diagrams was turned off.");
      const src = block.body;
      try {
        if (block.lang === "heatmap" || /^\s*heatmap\b/i.test(src)) {
          if (block.lang === "mermaid" && !(await this.ensureMermaid())?.registerExternalDiagrams) throw new Error("This version of Obsidian draws heatmaps only in a heatmap code block.");
          parseHeatmap(/^\s*heatmap\b/i.test(src) ? src : `heatmap\n${src}`);
          results.push({ line: block.line, ok: true, type: "heatmap" });
          }
        else if (block.lang === "orbit-folders") {
          collectFolderMap(this.app, src);
          results.push({ line: block.line, ok: true, type: "orbit-folders" });
          }
        else { const eng = (await this.ensurePele()) || (await this.ensureMermaid());
        if (!eng) throw new Error("No diagram renderer available.");
        await eng.render(`mcheck_${hashContent(src)}`, src);
        results.push({ line: block.line, ok: true, type: eng.detectType ? eng.detectType(src) : "diagram" });
        }
      } catch (err) { results.push({ line: block.line, ok: false, error: String(err?.message || err) }); }
    }
    if (this.unloaded) throw new Error("Orbit Diagrams was turned off.");
    const report = { path: file ? file.path : null, blocks: results.length, failed: results.filter(r => !r.ok).length, results };
    if (globalThis.window) globalThis.window.orbitDiagramsCheck = report;
    return report;
  }
}
Object.assign(OrbitDiagramsPlugin, {
  SvgLruCache,
  FullViewModal,
  parseViewBox,
  detectEngine,
  hashContent,
  heatmapDefinition,
  isolateSvgIds,
});
module.exports = OrbitDiagramsPlugin;
