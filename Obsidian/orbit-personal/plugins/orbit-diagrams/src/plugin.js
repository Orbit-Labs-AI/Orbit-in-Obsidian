"use strict";
const obsidian = require("obsidian");
const { Plugin, Modal, PluginSettingTab, Setting, setIcon } = obsidian;
const { SVG_NS, readTheme, buildPalette, mermaidConfig, obsidianConfig, parseHeatmap, drawHeatmap } = require("./heatmap");
const { collectFolderMap, renderFolderMap } = require("./folder-map");
const MAX_CACHE_BYTES = 4 * 1024 * 1024, LIVE = Symbol.for("orbit-personal-diagrams.live"), DEFAULTS = Object.freeze({ theme: true, fit: true, fullView: true });
const COPY = Object.freeze({
  en: { fullView: "Open full size", fit: "Fit", actual: "Actual size", zoomIn: "Zoom in", zoomOut: "Zoom out", redraw: "Redraw diagrams",
    theme: "Orbit theme", fitName: "Fit to space", fullBtn: "Full-size button" },
  zh: { fullView: "全尺寸查看", fit: "适应窗口", actual: "实际大小", zoomIn: "放大", zoomOut: "缩小", redraw: "重新绘制图表", theme: "Orbit 主题", fitName: "适应空间", fullBtn: "全尺寸按钮" },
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
  constructor(maxBytes = MAX_CACHE_BYTES) { this.maxBytes = maxBytes; this.bytes = 0; this.map = new Map(); }
  sizeOf(v) { return typeof Buffer !== "undefined" ? Buffer.byteLength(String(v), "utf8") : String(v).length * 2; }
  get(key) { const e = this.map.get(key); if (!e) return null; this.map.delete(key); this.map.set(key, e); return e.svg; }
  set(key, svg) {
    const sz = this.sizeOf(svg); if (sz > this.maxBytes) return false;
    const prev = this.map.get(key); if (prev) { this.bytes -= prev.bytes; this.map.delete(key); }
    this.map.set(key, { svg, bytes: sz }); this.bytes += sz;
    while (this.bytes > this.maxBytes && this.map.size) {
      const k = this.map.keys().next().value;
      this.bytes -= this.map.get(k).bytes;
      this.map.delete(k);
      }
    return true;
  }
  clear() { this.map.clear(); this.bytes = 0; }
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
  const db = { model: null };
  const diagram = {
    db: {
      clear: () => {
        db.model = null;
        }, setDiagramTitle: () => {}, getDiagramTitle: () => "" }, parser: {
          parse: async text => {
            db.model = parseHeatmap(text);
          } }, renderer: {
            draw: (_t, id) => {
              const svg = globalThis.document?.getElementById?.(id);
              if (svg && db.model) drawHeatmap(db.model, svg, globalThis[LIVE]?.palette || buildPalette(readTheme(globalThis.document)));
            } }, styles: () => "" };
  return { id: "heatmap", detector: text => /^\s*heatmap\b/i.test(text), loader: async () => ({ id: "heatmap", diagram }) };
}
let svgUid = 0;
function isolateSvgIds(svgText, prefix = `od${++svgUid}-`) {
  const ids = new Map();
  const raw = String(svgText || "");
  for (const m of raw.matchAll(/\bid=(["'])([^"']+)\1/g)) {
    if (!ids.has(m[2])) ids.set(m[2], `${prefix}${m[2]}`);
  }
  if (!ids.size) return raw;
  return raw
    .replace(/\bid=(["'])([^"']+)\1/g, (m, q, id) => (ids.has(id) ? `id=${q}${ids.get(id)}${q}` : m))
    .replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/g, (m, q, id) => (ids.has(id) ? `url(${q}#${ids.get(id)}${q})` : m))
    .replace(/\b((?:xlink:)?href)=(["'])#([^"']+)\2/g, (m, a, q, id) => (ids.has(id) ? `${a}=${q}#${ids.get(id)}${q}` : m))
    .replace(/\b(aria-(?:labelledby|describedby))=(["'])([^"']+)\2/g, (m, a, q, val) => `${a}=${q}${val.split(/\s+/).map(x => ids.get(x) || x).join(" ")}${q}`);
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
      if (v && v.includes("url(#")) n.setAttribute(attr, v.replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/g, (m, q, k) => (ids.has(k) ? `url(${q}#${ids.get(k)}${q})` : m)));
    }
    for (const attr of ["href", "xlink:href"]) {
      const v = n.getAttribute?.(attr);
      if (v && v.startsWith("#") && ids.has(v.slice(1))) n.setAttribute(attr, `#${ids.get(v.slice(1))}`);
    }
  }
}
class FullViewModal extends Modal {
  constructor(plugin, svg) { super(plugin.app); this.plugin = plugin; this.svg = svg; this.scale = 1; this.x = 0; this.y = 0; }
  onOpen() {
    const copy = this.plugin.copy(), doc = this.contentEl?.ownerDocument || globalThis.document;
    this.modalEl?.classList?.add?.("orbit-diagrams-modal");
    const stage = doc.createElement("div"); stage.className = "orbit-diagrams-stage"; this.contentEl.appendChild(stage);
    const vb = parseViewBox(this.svg); this.viewBox = vb; this.size = { w: vb.w, h: vb.h };
    const clone = this.svg.cloneNode(true);
    isolateDomSvgIds(clone);
    clone.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    clone.setAttribute("width", String(vb.w));
    clone.setAttribute("height", String(vb.h));
    clone.removeAttribute?.("style");
    stage.appendChild(clone); this.stage = stage; this.view = clone;
    const bar = doc.createElement("div"); bar.className = "orbit-diagrams-zoombar"; this.contentEl.appendChild(bar);
    for (const [icon, lbl, fn] of [["zoom-out", copy.zoomOut, () => this.zoom(0.8)], ["maximize", copy.fit, () => this.fitView()], ["scan",
      copy.actual, () => this.place(1)], ["zoom-in", copy.zoomIn, () => this.zoom(1.25)]]) {
      const b = doc.createElement("button");
      b.className = "clickable-icon";
      b.setAttribute("aria-label", lbl);
      setIcon?.(b, icon);
      b.addEventListener("click", fn);
      bar.appendChild(b);
    }
    let drag = null; const stop = () => { drag = null; stage.classList?.remove?.("is-dragging"); };
    stage.addEventListener("wheel", e => { e.preventDefault(); const r = stage.getBoundingClientRect?.() || { left: 0,
      top: 0 }; this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    stage.addEventListener("pointerdown", e => { drag = { x: e.clientX - this.x, y: e.clientY - this.y }; stage.classList?.add?.("is-dragging"); });
    stage.addEventListener("pointermove", e => { if (drag) { this.x = e.clientX - drag.x; this.y = e.clientY - drag.y; this.apply(); } });
    stage.addEventListener("pointerup", stop); stage.addEventListener("pointercancel", stop);
    stage.addEventListener("dblclick", () => (Math.abs(this.scale - 1) < 0.01 ? this.fitView() : this.place(1)));
    for (const [k, fn] of [["=", () => this.zoom(1.25)], ["-", () => this.zoom(0.8)], ["0", () => this.fitView()]]) this.scope?.register?.([], k, () => { fn(); return false; });
    this.fitView();
  }
  rect() { const r = this.stage?.getBoundingClientRect?.() || {}; return { w: r.width || 800, h: r.height || 600 }; }
  fitView() { const { w, h } = this.rect(); this.place(Math.min((w - 32) / this.size.w, (h - 32) / this.size.h, 2)); }
  place(scale) {
    const {
      w, h } = this.rect();
      this.scale = scale;
      this.x = (w - this.size.w * scale) / 2;
      this.y = (h - this.size.h * scale) / 2;
      this.apply();
      }
  zoom(factor, cx, cy) {
    const {
      w, h } = this.rect(), px = cx ?? w / 2, py = cy ?? h / 2, next = Math.min(8, Math.max(0.1, this.scale * factor));
      this.x = px - (px - this.x) * (next / this.scale);
      this.y = py - (py - this.y) * (next / this.scale);
      this.scale = next;
      this.apply();
      }
  apply() { if (this.view?.style) this.view.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`; }
  onClose() { if (this.contentEl) this.contentEl.textContent = ""; }
}
class DiagramsSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const c = this.plugin.copy(); this.containerEl.textContent = "";
    for (const [k, n] of [["theme", c.theme], ["fit", c.fitName], ["fullView",
      c.fullBtn]]) new Setting(this.containerEl).setName(n).addToggle(t => t.setValue(this.plugin.settings[k]).onChange(async v => { this.plugin.settings[k] = v; await this.plugin.saveData(this.plugin.settings); this.plugin.applyTheme(); }));
  }
}
class OrbitDiagramsPlugin extends Plugin {
  async onload() {
    this.unloaded = false; this.pele = null; this.mermaid = null; this.mermaidPromise = null; this.fontsReady = false;
    this.settings = {
      ...DEFAULTS, ...(await this.loadData() || {}) };
      this.cache = new SvgLruCache(MAX_CACHE_BYTES);
      this.engineKind = detectEngine(obsidian);
    this.api = Object.freeze({ version: 1, check: input => this.check(input), engine: () => this.engineKind });
    globalThis[LIVE] = this; this.applyTheme();
    this.registerMarkdownCodeBlockProcessor("heatmap", (s, el) => this.renderHeatmapBlock(s, el));
    this.registerMarkdownCodeBlockProcessor("orbit-folders", (s, el) => renderFolderMap(el, this.app, s, this.lang()));
    this.registerMarkdownPostProcessor?.(el => this.attachToolsIn(el));
    this.registerEvent(this.app.workspace.on("css-change", () => { if (!this.unloaded) this.refreshTheme(); }));
    for (const e of ["orbit-language:changed", "orbit-personal:loaded"]) this.registerEvent(this.app.workspace.on(e,
      () => { if (!this.unloaded && this.settingTab?.containerEl?.isConnected) this.settingTab.display(); }));
    this.addCommand({ id: "redraw", name: this.copy().redraw, callback: () => this.refreshTheme(true) });
    this.addSettingTab(this.settingTab = new DiagramsSettingTab(this.app, this));
    globalThis.document?.fonts?.ready?.then(() => { if (!this.unloaded) { this.fontsReady = true; this.refreshTheme(false); } });
    if (this.engineKind === "pele") void this.ensurePele();
    else if (this.engineKind === "mermaid") this.app.workspace.onLayoutReady?.(() => { if (!this.unloaded) void this.ensureMermaid(); });
  }
  onunload() {
    this.unloaded = true; if (globalThis[LIVE] === this) delete globalThis[LIVE];
    if (this.mermaid && this.mermaid.render === this.wrappedMermaid) this.mermaid.render = this.origMermaid;
    if (this.pele && this.pele.render === this.wrappedPele) this.pele.render = this.origPele;
    try { this.mermaid?.initialize?.(obsidianConfig()); } catch {}
    this.cache?.clear();
    const cls = globalThis.document?.body?.classList;
    if (cls) for (const n of ["orbit-diagrams", "orbit-diagrams-theme", "orbit-diagrams-fit"]) cls.remove(n);
  }
  lang() { return /^en/i.test(String(this.app?.plugins?.plugins?.["orbit-personal"]?.settings?.language || "")) ? "en" : "zh"; }
  copy() { return COPY[this.lang()] || COPY.zh; }
  applyTheme() {
    const doc = globalThis.document;
    this.palette = buildPalette(readTheme(doc));
    this.signature = hashContent(JSON.stringify({ p: this.palette, s: this.settings }));
    const cls = doc?.body?.classList;
    if (cls) {
      cls.toggle("orbit-diagrams", true);
      cls.toggle("orbit-diagrams-theme", Boolean(this.settings.theme));
      cls.toggle("orbit-diagrams-fit", Boolean(this.settings.fit));
      }
    const cfg = this.settings.theme ? mermaidConfig(this.palette) : obsidianConfig();
    if (this.pele?.setTheme && this.settings.theme) this.pele.setTheme(this.palette); else this.pele?.initialize?.(cfg);
    this.mermaid?.initialize?.(cfg);
  }
  refreshTheme(force = false) {
    const prev = this.signature;
    this.applyTheme();
    if (force || this.signature !== prev) {
      this.cache.clear();
      this.app.workspace?.trigger?.("post-processor-change");
    } }
  wrapRenderer(engine, kind) {
    if (typeof engine?.render !== "function") return;
    const orig = engine.render, plugin = this;
    const wrapped = async function (id, text, container) {
      if (plugin.unloaded) return orig.call(this, id, text, container);
      const key = hashContent(`${kind}\0${plugin.signature}\0${text}`), hit = plugin.cache.get(key);
      if (hit) return { svg: isolateSvgIds(hit) };
      const res = await orig.call(this, id, text, container); if (res?.svg) plugin.cache.set(key, res.svg); return res;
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
    const pele = await obsidian.loadPele(); if (this.unloaded || !pele) return null;
    this.pele = pele; this.wrapRenderer(pele, "pele"); this.applyTheme(); return pele;
  }
  async ensureMermaid() {
    if (this.mermaid || typeof obsidian.loadMermaid !== "function") return this.mermaid;
    if (!this.mermaidPromise) this.mermaidPromise = obsidian.loadMermaid().then(m => { if (this.unloaded
      || !m) return null; this.mermaid = m; this.wrapRenderer(m,
      "mermaid"); m.registerExternalDiagrams?.([heatmapDefinition()]); this.applyTheme(); return m; }).finally(() => { this.mermaidPromise = null; });
    return this.mermaidPromise;
  }
  attachFullButton(host, svg) {
    if (!this.settings.fullView || !host || !svg || host.querySelector?.(".orbit-diagrams-tools")) return;
    const doc = host.ownerDocument || globalThis.document;
    const tools = doc.createElement("div"); tools.className = "orbit-diagrams-tools";
    const btn = doc.createElement("button"); btn.className = "clickable-icon"; btn.setAttribute("aria-label", this.copy().fullView);
    setIcon?.(btn, "maximize-2");
    btn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); new FullViewModal(this, svg).open(); });
    tools.appendChild(btn); host.appendChild(tools);
  }
  attachToolsIn(el) {
    if (!this.settings.fullView || !el?.querySelectorAll) return;
    for (const box of el.querySelectorAll(".mermaid, .pele")) {
      const svg = box.querySelector?.("svg");
      if (svg) this.attachFullButton(box, svg);
    }
  }
  renderHeatmapBlock(source, el) {
    const doc = el.ownerDocument || globalThis.document; el.textContent = "";
    const frame = doc.createElement("div"); frame.className = "orbit-diagrams-frame";
    const svg = doc.createElementNS ? doc.createElementNS(SVG_NS, "svg") : doc.createElement("svg");
    drawHeatmap(parseHeatmap(/^\s*heatmap\b/i.test(source) ? source : `heatmap\n${source}`), svg, this.palette || buildPalette(readTheme(doc)), el.clientWidth || 600);
    frame.appendChild(svg);
    this.attachFullButton(frame, svg);
    el.appendChild(frame);
  }
  async check(pathOrText) {
    const raw = String(pathOrText ?? ""), file = this.app?.vault?.getAbstractFileByPath?.(raw) || null, text = file ? await this.app.vault.cachedRead(file) : raw, blocks = [];
    if (file) {
      let open = null;
      text.split(/\r?\n/).forEach((line, i) => {
        const clean = line.replace(/^(?:\s*>)+ ?/, ""), m = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(clean);
        if (!open && m) open = { fence: m[1], lang: m[2].toLowerCase(), line: i + 1, body: [] };
        else if (open && clean.trim().startsWith(open.fence) && !clean.trim().replace(/[`~]/g, "")) { if (["mermaid", "heatmap", "orbit-folders"].includes(open.lang)) blocks.push(open); open = null; }
        else if (open) open.body.push(clean);
      });
    } else blocks.push({ line: 1, lang: /^\s*heatmap\b/i.test(text) ? "heatmap" : "mermaid", body: text.split(/\r?\n/) });
    const results = [];
    for (const block of blocks) {
      const src = block.body.join("\n");
      try {
        if (block.lang === "heatmap" || /^\s*heatmap\b/i.test(src)) {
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
    const report = { path: file ? file.path : null, blocks: results.length, failed: results.filter(r => !r.ok).length, results };
    if (globalThis.window) globalThis.window.orbitDiagramsCheck = report;
    return report;
  }
}
Object.assign(OrbitDiagramsPlugin, { SvgLruCache, FullViewModal, parseViewBox, detectEngine, hashContent });
module.exports = OrbitDiagramsPlugin;
