import * as obsidian from "obsidian";
import { Component, MarkdownRenderer, Modal, Notice, debounce, setIcon, type App, type EventRef, type TAbstractFile, type TFolder } from "obsidian";
const normalizeVaultPath = (p: string): string => {
  const fn = (obsidian as { normalizePath?: (s: string) => string }).normalizePath;
  return typeof fn === "function" ? fn(p) : String(p || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
};
const loadObsidianMermaid = async (): Promise<unknown> => {
  const fn = (obsidian as { loadMermaid?: () => Promise<unknown> }).loadMermaid;
  return typeof fn === "function" ? fn() : null;
};
import type { DiagramCheckReport, DiagramFolderSections, DiagramHost, DiagramNoteRead, DiagramSettings } from "../contracts/diagram.ts";
import type { Clipboard } from "../contracts/services.ts";
import type { Language } from "../kernel/index.ts";
import { createDiagramChecker } from "../shared/diagram/check.ts";
import { findFolderByPath, folderMapMermaid, parseFolderMap, renderFolderMapSvg, type FolderMapLabels, type FolderNode, type FolderVaultLike, type SplitViewLike } from "../shared/diagram/folder-map.ts";
import { buildHeatmapPalette, detectHeatmapSource, parseColor, parseHeatmap, renderHeatmapSvg, type HeatmapPalette } from "../shared/diagram/heatmap.ts";
import { isPeleEngine, peleCacheKey, probePele, watchPeleGlobal, wrapPeleGlobal, type PeleEngine, type PeleHandle, type PeleProbe, type PeleRenderResult } from "../shared/diagram/pele.ts";
import { ByteLruCache, hashDiagramKey, isolateSvgIds, parseViewBox } from "../shared/diagram/svg.ts";
import { copySvgElementAsPng } from "./services/image-copy.ts";

const BODY_CLASSES = ["orbit-diagrams", "orbit-diagrams-theme", "orbit-diagrams-fit", "orbit-diagrams-pele", "orbit-diagrams-full"] as const;
const ZOOM_STYLES = ["width", "height", "max-width", "margin", "display", "cursor", "user-select", "touch-action", "outline", "opacity"] as const;
const WORDS = {
  zh: { fullView: "全尺寸查看", copyImage: "复制图片", copied: "已复制图片到剪贴板", copyFailed: "无法复制图片到剪贴板", fit: "适应窗口", actual: "原尺寸", zoomIn: "放大", zoomOut: "缩小", mapUpper: "置顶区", mapMiddle: "文件夹", mapAgent: "智能体", mapError: "无法绘制文件夹示意图，笔记内容未改变。" },
  en: { fullView: "Full size", copyImage: "Copy image", copied: "Image copied to clipboard", copyFailed: "Unable to copy image to clipboard", fit: "Fit", actual: "Actual", zoomIn: "Zoom in", zoomOut: "Zoom out", mapUpper: "Upper", mapMiddle: "Middle", mapAgent: "Lower (Agent)", mapError: "The folder map could not be drawn; the note is unchanged." },
} as const;

export interface DiagramDiagnostic { readonly level: "warn" | "perf"; readonly event: string; readonly ms?: number; readonly data?: Readonly<Record<string, unknown>> }
export interface ObsidianDiagramAdapterOptions { readonly app: App; readonly getLanguage: () => Language; readonly getSplit?: () => SplitViewLike | null; readonly clipboard?: Clipboard | undefined; readonly onDiagnostic?: (entry: DiagramDiagnostic) => void; readonly globalObject?: Record<string, unknown>; readonly cssText?: string }
export interface ObsidianDiagramRuntime { readonly host: DiagramHost; readonly probe: PeleProbe; readonly settings: DiagramSettings; start(): void; dispose(): void }

const winOf = (el: Node): Window & typeof globalThis => (el.ownerDocument?.defaultView ?? globalThis) as Window & typeof globalThis;
const distFromView = (r: DOMRectReadOnly | undefined, h: number) => (!r ? 0 : r.bottom < 0 ? -r.bottom : r.top > h ? r.top - h : 0);
const clampScale = (s: number) => (Number.isFinite(s) && s > 0 ? Math.min(8, Math.max(0.1, s)) : 1);
const roomWidth = (el: HTMLElement): number => { const cs = winOf(el).getComputedStyle?.(el); return Math.max(0, el.clientWidth - (Number.parseFloat(cs?.paddingLeft || "0") || 0) - (Number.parseFloat(cs?.paddingRight || "0") || 0)); };
const showDiagramError = (el: HTMLElement, err: unknown) => { const b = el.ownerDocument.createElement("div"); b.className = "pele pele-error"; b.textContent = err instanceof Error ? err.message : String(err); el.replaceChildren(b); };
const parseSvgNode = (doc: Document, html: string): SVGSVGElement | null => {
  if (typeof DOMParser === "undefined" || !doc.importNode) return null;
  const n = new DOMParser().parseFromString(html, "text/html").body?.firstElementChild;
  return n ? (doc.importNode(n, true) as unknown as SVGSVGElement) : null;
};

function readDocumentPalette(doc: Document): HeatmapPalette {
  const p = doc.createElement("div"); p.className = "markdown-rendered orbit-diagrams-probe"; doc.body.appendChild(p);
  try {
    const cs = doc.defaultView?.getComputedStyle(p), dark = doc.body.classList.contains("theme-dark");
    p.style.fontFamily = "var(--font-text)";
    const rd = (v: string, fb: string) => { p.style.color = fb; p.style.color = `var(${v},${fb})`; return parseColor(cs?.color || fb); };
    return buildHeatmapPalette({ dark, font: cs?.fontFamily || "sans-serif", bg: rd("--background-primary", dark ? "#1e1e1e" : "#ffffff"), text: rd("--text-normal", dark ? "#dadada" : "#222222"), muted: rd("--text-muted", dark ? "#b3b3b3" : "#5c5c5c"), faint: rd("--text-faint", dark ? "#666666" : "#ababab"), accent: rd("--interactive-accent", "#7852ee") });
  } finally { p.remove(); }
}

function makeCanvasMeasurer(doc: Document) {
  let ctx: CanvasRenderingContext2D | null = null;
  const cache = new Map<string, number>();
  return {
    measure(text: string, font: string) {
      if (!text) return 0;
      const key = `${font}\0${text}`, hit = cache.get(key);
      if (hit !== undefined) return hit;
      ctx ??= doc.createElement("canvas")?.getContext?.("2d") ?? null;
      const w = ctx ? (ctx.font = font, ctx.measureText(text).width) : text.length * 7.2;
      if (ctx && doc.fonts?.status !== "loading") { cache.set(key, w); if (cache.size > 2048) cache.delete(cache.keys().next().value!); }
      return w;
    },
    clear: () => cache.clear(),
  };
}

class FullViewModal extends Modal {
  readonly #svg: SVGSVGElement; readonly #words: () => typeof WORDS.en | typeof WORDS.zh;
  readonly #onCopy: (s: SVGSVGElement) => Promise<boolean>; readonly #signal: AbortSignal;
  #view: SVGSVGElement | null = null; #stage: HTMLElement | null = null; #size = { w: 1, h: 1 };
  #scale = 1; #x = 0; #y = 0; #rafId: number | null = null; #onAbort: (() => void) | null = null;

  constructor(app: App, svg: SVGSVGElement, words: () => typeof WORDS.en | typeof WORDS.zh, onCopy: (s: SVGSVGElement) => Promise<boolean>, signal: AbortSignal) {
    super(app); this.#svg = svg; this.#words = words; this.#onCopy = onCopy; this.#signal = signal;
  }
  override onOpen(): void {
    if (this.#signal.aborted) { this.close(); return; }
    this.#signal.addEventListener("abort", this.#onAbort = () => this.close(), { once: true });
    const t = this.#words(), stage = this.#stage = this.contentEl.createDiv({ cls: "orbit-diagrams-stage" });
    this.modalEl.addClass("orbit-diagrams-modal");
    const cloned = parseSvgNode(this.contentEl.ownerDocument, isolateSvgIds(this.#svg.outerHTML, `orbit-full-${Date.now().toString(36)}`)) ?? (this.#svg.cloneNode(true) as SVGSVGElement);
    const vb = parseViewBox(this.#svg.getAttribute("viewBox")), keep = vb !== null && (vb.x !== 0 || vb.y !== 0);
    const dim = (attr: "width" | "height", fb: number) => Math.max(1, keep ? (attr === "width" ? vb.w : vb.h) : (Number.parseFloat(this.#svg.getAttribute(attr) ?? "") || (attr === "width" ? vb?.w || this.#svg.clientWidth : vb?.h || this.#svg.clientHeight) || fb));
    this.#size = { w: dim("width", 400), h: dim("height", 300) };
    cloned.setAttribute("viewBox", keep ? `${vb.x} ${vb.y} ${vb.w} ${vb.h}` : `0 0 ${this.#size.w} ${this.#size.h}`);
    for (const prop of ZOOM_STYLES) cloned.style?.removeProperty?.(prop);
    cloned.removeAttribute("tabindex"); cloned.setAttribute("width", String(this.#size.w)); cloned.setAttribute("height", String(this.#size.h));
    stage.appendChild(this.#view = cloned);

    const bar = this.contentEl.createDiv({ cls: "orbit-diagrams-zoombar" });
    for (const [icon, label, fn] of [
      ["zoom-out", t.zoomOut, () => this.zoom(0.8)], ["maximize", t.fit, () => this.fitView()], ["scan", t.actual, () => this.place(1)],
      ["zoom-in", t.zoomIn, () => this.zoom(1.25)], ["copy", t.copyImage, () => { void this.#onCopy(this.#svg.isConnected ? this.#svg : cloned); }],
    ] as const) { const btn = bar.createEl("button", { cls: "orbit-diagrams-icon-btn", attr: { type: "button", "aria-label": label } }); setIcon(btn, icon); btn.addEventListener("click", fn); }

    const pts = new Map<number, { x: number; y: number }>();
    let drag: { x: number; y: number } | null = null, pinch: { d: number; s: number } | null = null;
    const sync = () => { const v = [...pts.values()]; drag = v.length === 1 ? { x: v[0]!.x - this.#x, y: v[0]!.y - this.#y } : null; pinch = v.length === 2 ? { d: Math.hypot(v[0]!.x - v[1]!.x, v[0]!.y - v[1]!.y) || 1, s: this.#scale } : null; };
    const end = (e: PointerEvent) => { pts.delete(e.pointerId); sync(); if (!pts.size) stage.removeClass("is-dragging"); };
    stage.addEventListener("wheel", e => { e.preventDefault(); const b = stage.getBoundingClientRect(); this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - b.left, e.clientY - b.top); }, { passive: false });
    stage.addEventListener("pointerdown", e => { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { stage.setPointerCapture?.(e.pointerId); } catch {} stage.addClass("is-dragging"); sync(); });
    stage.addEventListener("pointermove", e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) { const [a, b] = [...pts.values()], box = stage.getBoundingClientRect(); this.zoom((pinch.s * (Math.hypot(a!.x - b!.x, a!.y - b!.y) / pinch.d)) / this.#scale, (a!.x + b!.x) / 2 - box.left, (a!.y + b!.y) / 2 - box.top); }
      else if (drag) { this.#x = e.clientX - drag.x; this.#y = e.clientY - drag.y; this.#apply(); }
    });
    stage.addEventListener("pointerup", end); stage.addEventListener("pointercancel", end);
    stage.addEventListener("dblclick", () => (Math.abs(this.#scale - 1) < 0.01 ? this.fitView() : this.place(1)));
    for (const [mods, key, f] of [[[], "=", 1.25], [["Shift"], "=", 1.25], [[], "+", 1.25], [[], "-", 0.8], [[], "0", 0]] as const) this.scope.register([...mods] as never, key, () => { if (f === 0) this.fitView(); else this.zoom(f); return false; });
    this.#rafId = winOf(stage).requestAnimationFrame?.(() => { this.#rafId = null; this.fitView(); }) ?? null;
  }
  #box() { return this.#stage?.getBoundingClientRect() ?? { width: 0, height: 0 }; }
  fitView(): void { const r = this.#box(); this.place(r.width > 32 && r.height > 32 ? Math.min((r.width - 32) / this.#size.w, (r.height - 32) / this.#size.h, 2) : 1); }
  place(scale: number): void { const r = this.#box(); this.#scale = clampScale(scale); this.#x = (r.width - this.#size.w * this.#scale) / 2; this.#y = (r.height - this.#size.h * this.#scale) / 2; this.#apply(); }
  zoom(factor: number, cx?: number, cy?: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const r = this.#box(), before = clampScale(this.#scale), next = clampScale(before * factor), ox = cx ?? r.width / 2, oy = cy ?? r.height / 2;
    this.#x = ox - (ox - this.#x) * (next / before); this.#y = oy - (oy - this.#y) * (next / before); this.#scale = next; this.#apply();
  }
  #apply(): void { if (this.#view) this.#view.style.transform = `translate(${this.#x}px, ${this.#y}px) scale(${this.#scale})`; }
  override onClose(): void { if (this.#onAbort) this.#signal.removeEventListener("abort", this.#onAbort); if (this.#rafId !== null && this.#stage) winOf(this.#stage).cancelAnimationFrame?.(this.#rafId); this.#rafId = null; this.contentEl.empty(); }
}

export function createObsidianDiagramAdapter(options: ObsidianDiagramAdapterOptions): ObsidianDiagramRuntime {
  const { app, clipboard, onDiagnostic } = options, globalObj = options.globalObject ?? (globalThis as unknown as Record<string, unknown>), lifetime = new AbortController();
  const readLanguage = (): Language => (options.getLanguage() === "zh" ? "zh" : "en");
  let settings: DiagramSettings = { orbitTheme: true, fitWidth: true, fullSizeButton: true }, unloaded = false, shownLang: Language = readLanguage();
  let folderSections: DiagramFolderSections | null = null;
  let peleOriginal: PeleEngine | null = null, restorePele: (() => void) | null = null, stopWatchPele: (() => void) | null = null;
  let styleVersion = 0, themeEpoch = 0, fontEpoch = 0, hmSeq = 0;
  let checkQueue: Promise<DiagramCheckReport> = Promise.resolve({ path: null, engine: "pele", blocks: 0, failed: 0, results: [] });

  const svgLru = new ByteLruCache<PeleRenderResult>(), palettes = new WeakMap<Document, { readonly epoch: number; readonly palette: HeatmapPalette; readonly key: string }>();
  const measurers = new WeakMap<Document, ReturnType<typeof makeCanvasMeasurer>>(), fontsWatched = new WeakSet<Document>(), handles = new WeakMap<HTMLElement, ManagedHandle>();
  const mountedHandles = new Set<ManagedHandle>(), deferred = new Map<HTMLElement, ManagedHandle>(), lazyObservers = new Map<Window, IntersectionObserver>(), domObservers = new Map<Document, MutationObserver>();
  const heatmaps = new Set<LiveHeatmap>(), folderMaps = new Set<LiveFolderMap>(), eventRefs: EventRef[] = [], vaultRefs: EventRef[] = [];

  const words = () => WORDS[shownLang];
  const diag = (level: "warn" | "perf", event: string, ms?: number, data?: Record<string, unknown>) => {
    const entry: DiagramDiagnostic = { level, event: `diagrams.${event}`, ...(ms !== undefined ? { ms } : {}), ...(data ? { data } : {}) };
    onDiagnostic?.(entry);
    const sink = (app as unknown as { orbitDiagnostics?: { version?: number; push?: (e: unknown) => void } }).orbitDiagnostics;
    if (sink && Number(sink.version) >= 1 && typeof sink.push === "function") { try { sink.push({ plugin: "orbit", ...entry }); } catch {} }
  };
  const perf = (ev: string, t0: number, data?: Record<string, unknown>) => { const ms = performance.now() - t0; if (ms >= 100) diag("perf", ev, ms, data); };
  const documents = (): Document[] => {
    const docs = new Set<Document>(typeof document !== "undefined" ? [document] : []);
    app.workspace?.iterateAllLeaves?.(leaf => { const d = (leaf.view as { containerEl?: HTMLElement } | undefined)?.containerEl?.ownerDocument; if (d) docs.add(d); });
    return [...docs];
  };
  const markBody = (doc: Document) => [true, settings.orbitTheme, settings.fitWidth, true, settings.fullSizeButton].forEach((on, i) => doc.body?.classList?.toggle(BODY_CLASSES[i]!, on));
  const paletteFor = (doc: Document) => {
    const cached = palettes.get(doc);
    if (cached && cached.epoch === themeEpoch) return cached;
    const palette = readDocumentPalette(doc), entry = { epoch: themeEpoch, palette, key: JSON.stringify(palette) };
    palettes.set(doc, entry); return entry;
  };
  const watchFonts = (doc: Document) => {
    if (!doc.fonts || doc.fonts.status !== "loading" || fontsWatched.has(doc)) return;
    fontsWatched.add(doc);
    Promise.resolve(doc.fonts.ready).then(() => {
      fontsWatched.delete(doc); if (unloaded) return; fontEpoch += 1; measurers.get(doc)?.clear();
      for (const hm of [...heatmaps]) if (hm.el.ownerDocument === doc) hm.refresh(true);
    }).catch(() => fontsWatched.delete(doc));
  };
  const copyDiagram = (svg: SVGSVGElement): Promise<boolean> => unloaded ? Promise.resolve(false) : copySvgElementAsPng(svg, { doc: svg.ownerDocument ?? document, win: winOf(svg), clipboard, onCopied: () => { new Notice(words().copied); }, onFailed: () => { new Notice(words().copyFailed); } });
  const syncTools = (div: HTMLElement, hasSvg: boolean) => {
    if (!hasSvg) { div.querySelector(":scope > .orbit-diagrams-tools")?.remove(); return; }
    let tools = div.querySelector(":scope > .orbit-diagrams-tools") as HTMLElement | null;
    if (!tools) {
      tools = div.ownerDocument.createElement("div"); tools.className = "orbit-diagrams-tools"; div.appendChild(tools);
      for (const ev of ["pointerdown", "dblclick"]) tools.addEventListener(ev, e => e.stopPropagation());
    }
    const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); }, t = words();
    for (const [action, icon, label, show, onClick] of [
      ["copy", "copy", t.copyImage, true, (svg: SVGSVGElement) => { void copyDiagram(svg); }],
      ["full", "maximize-2", t.fullView, settings.fullSizeButton, (svg: SVGSVGElement) => { new FullViewModal(app, svg, words, copyDiagram, lifetime.signal).open(); }],
    ] as const) {
      let btn = tools.querySelector(`[data-action="${action}"]`) as HTMLButtonElement | null;
      if (!show) { btn?.remove(); continue; }
      if (!btn) {
        btn = div.ownerDocument.createElement("button"); btn.type = "button"; btn.className = "orbit-diagrams-icon-btn mod-small";
        btn.setAttribute("data-action", action); setIcon(btn, icon); btn.addEventListener("mousedown", stop);
        btn.addEventListener("click", e => { stop(e); const svg = div.querySelector(":scope > svg") as SVGSVGElement | null; if (svg) onClick(svg); });
        tools.appendChild(btn);
      }
      btn.setAttribute("aria-label", label);
    }
  };
  const refreshAllTools = () => { for (const doc of documents()) for (const el of doc.body?.querySelectorAll?.(".mermaid, .orbit-diagrams-frame") ?? []) syncTools(el as HTMLElement, Boolean(el.querySelector(":scope > svg"))); };
  const decorate = (div: HTMLElement) => {
    if (unloaded) return;
    const zoom = div.querySelector?.(":scope > .pele-zoom");
    if (zoom) { zoom.removeAttribute("style"); for (const b of zoom.querySelectorAll(":scope > button")) b.removeAttribute("style"); }
    syncTools(div, Boolean(div.querySelector(":scope > svg")));
  };
  const mountOptions = (opts: Record<string, unknown> = {}): Record<string, unknown> => {
    if (!settings.orbitTheme) return opts;
    const cfg = (opts["config"] as Record<string, unknown> | undefined) ?? {}, seq = (cfg["sequence"] as Record<string, unknown> | undefined) ?? {};
    return { ...opts, fontSize: opts["fontSize"] ?? 14, config: { ...cfg, sequence: { mirrorActors: false, ...seq } } };
  };
  const hasTrackedInDoc = (doc: Document): boolean => {
    for (const h of mountedHandles) if (h.el.ownerDocument === doc) return true;
    for (const hm of heatmaps) if (hm.el.ownerDocument === doc) return true;
    for (const fm of folderMaps) if (fm.el.ownerDocument === doc) return true;
    for (const el of deferred.keys()) if (el.ownerDocument === doc) return true;
    return false;
  };
  const cleanupObservers = (doc?: Document, win?: Window) => {
    if (win) {
      let keep = false;
      for (const el of deferred.keys()) if (winOf(el) === win) { keep = true; break; }
      if (!keep) { lazyObservers.get(win)?.disconnect(); lazyObservers.delete(win); }
    } else {
      for (const [w, obs] of [...lazyObservers]) {
        let keep = false;
        for (const el of deferred.keys()) if (winOf(el) === w) { keep = true; break; }
        if (!keep) { obs.disconnect(); lazyObservers.delete(w); }
      }
    }
    if (doc) {
      if (!hasTrackedInDoc(doc)) { domObservers.get(doc)?.disconnect(); domObservers.delete(doc); }
    } else {
      for (const [d, obs] of [...domObservers]) if (!hasTrackedInDoc(d)) { obs.disconnect(); domObservers.delete(d); }
    }
  };
  const pruneDisconnected = (onlyDoc?: Document) => {
    for (const h of [...mountedHandles]) if ((!onlyDoc || h.el.ownerDocument === onlyDoc) && !h.el.isConnected) h.destroy();
    for (const h of [...deferred.values()]) if ((!onlyDoc || h.el.ownerDocument === onlyDoc) && !h.el.isConnected) h.destroy();
    for (const hm of [...heatmaps]) if ((!onlyDoc || hm.el.ownerDocument === onlyDoc) && !hm.el.isConnected) hm.destroy();
    for (const fm of [...folderMaps]) if ((!onlyDoc || fm.el.ownerDocument === onlyDoc) && !fm.el.isConnected) fm.destroy();
    cleanupObservers(onlyDoc, onlyDoc?.defaultView ?? undefined);
  };
  const watchDocument = (doc: Document | null | undefined) => {
    if (!doc || unloaded || domObservers.has(doc) || !doc.body) return;
    const win = (doc.defaultView ?? globalThis) as Window & typeof globalThis;
    if (typeof win.MutationObserver !== "function") return;
    const obs = new win.MutationObserver(records => {
      for (let i = 0; i < records.length; i += 1) {
        if (records[i]!.removedNodes.length > 0) { pruneDisconnected(doc); return; }
      }
    });
    obs.observe(doc.body, { childList: true, subtree: true });
    domObservers.set(doc, obs);
  };

  const deferrable = (el: HTMLElement) => Boolean(el.isConnected && winOf(el).IntersectionObserver && el.closest?.(".workspace-leaf-content .markdown-preview-view,.workspace-leaf-content .cm-editor") && !el.closest?.(".hover-popover,.canvas-node,.print,.orbit-folder-map-body.is-pending,.orbit-diagrams-temp"));
  const undefer = (h: ManagedHandle) => {
    if (deferred.get(h.el) === h) {
      deferred.delete(h.el);
      const win = winOf(h.el);
      lazyObservers.get(win)?.unobserve(h.el);
      cleanupObservers(undefined, win);
    }
  };
  const defer = (h: ManagedHandle) => {
    if (!h.el.isConnected) return;
    mountedHandles.add(h);
    watchDocument(h.el.ownerDocument);
    const win = winOf(h.el);
    let obs = lazyObservers.get(win);
    if (!obs && win.IntersectionObserver) {
      obs = new win.IntersectionObserver(entries => {
        const height = win.innerHeight || 0, near: [ManagedHandle, number][] = [];
        for (const e of entries) { const item = deferred.get(e.target as HTMLElement); if (!item) obs?.unobserve(e.target); else if (!item.el.isConnected) item.destroy(); else if (e.isIntersecting) near.push([item, distFromView(e.boundingClientRect, height)]); }
        for (const [item] of near.sort((a, b) => a[1] - b[1])) if (deferred.get(item.el) === item) item.start();
      }, { rootMargin: "300px 0px" });
      lazyObservers.set(win, obs);
    }
    deferred.set(h.el, h); obs?.observe(h.el);
  };

  class LiveHeatmap {
    readonly el: HTMLElement; readonly #reqHead: boolean; readonly #onRender?: (r: PeleRenderResult) => void;
    readonly #signal?: AbortSignal; #onAbort: (() => void) | null = null;
    source: string; result: PeleRenderResult | undefined; error: unknown;
    #id = `orbit-heatmap-${++hmSeq}`; #drawn: { readonly width: number; readonly key: string } | null = null; #obs: ResizeObserver | null = null; #dead = false;

    constructor(el: HTMLElement, source: string, reqHead: boolean, onRender?: (r: PeleRenderResult) => void, signal?: AbortSignal) {
      this.el = el; this.source = source; this.#reqHead = reqHead; if (onRender) this.#onRender = onRender;
      if (signal) {
        this.#signal = signal;
        if (signal.aborted) { this.#dead = true; return; }
        this.#onAbort = () => this.destroy();
        signal.addEventListener("abort", this.#onAbort, { once: true });
      }
      this.draw(); this.observe();
    }
    observe(): void {
      if (this.#dead || unloaded || !this.el.isConnected) return;
      heatmaps.add(this); watchFonts(this.el.ownerDocument); watchDocument(this.el.ownerDocument);
      const win = winOf(this.el);
      if (!this.#obs && win.ResizeObserver) { this.#obs = new win.ResizeObserver(es => this.refresh(false, es[es.length - 1]?.contentRect?.width)); this.#obs.observe(this.el); }
    }
    draw(): void {
      if (this.#dead) return;
      const width = roomWidth(this.el) || 640, doc = this.el.ownerDocument, t0 = performance.now(), { palette, key } = paletteFor(doc);
      const cacheKey = hashDiagramKey(`hm\0${fontEpoch}\0${key}\0${Math.max(200, Math.round(width))}\0${this.source}\0${Number(this.#reqHead)}`);
      const finish = (svg: SVGSVGElement, w: number, h: number) => {
        svg.style.maxWidth = "100%"; svg.style.height = "auto"; this.el.replaceChildren(svg); decorate(this.el);
        this.error = undefined; this.#drawn = { width, key };
        this.#onRender?.(this.result = { width: w, height: h, type: "heatmap", mermaidType: "heatmap", links: [], svg: svg.outerHTML });
      };
      const hit = doc.fonts?.status !== "loading" ? svgLru.get(cacheKey) : undefined, cached = hit?.svg ? parseSvgNode(doc, isolateSvgIds(hit.svg, this.#id)) : null;
      if (cached) return finish(cached, hit?.width ?? width, hit?.height ?? 120);
      try {
        let m = measurers.get(doc); if (!m) measurers.set(doc, m = makeCanvasMeasurer(doc));
        const model = parseHeatmap(this.source, { requireHeader: this.#reqHead }), rendered = renderHeatmapSvg(model, { palette, width: Math.max(200, width), idPrefix: this.#id, measureText: m.measure });
        const node = parseSvgNode(doc, rendered.svg);
        if (!node) throw new Error("Failed to parse heatmap SVG.");
        finish(node, rendered.width, rendered.height);
        if (doc.fonts?.status !== "loading") svgLru.put(cacheKey, { svg: rendered.svg, width: rendered.width, height: rendered.height, type: "heatmap" }, rendered.svg.length);
        perf("heatmap", t0, { rows: model.rows.length, columns: model.columns.length });
      } catch (err) { diag("warn", "heatmap-error", undefined, { engine: "pele" }); this.error = err; this.#drawn = null; showDiagramError(this.el, err); }
    }
    refresh(force = false, measured?: number): void {
      if (this.#dead || unloaded) return;
      if (!this.el.isConnected) { this.destroy(); return; }
      const width = Number.isFinite(measured) && measured! > 0 ? measured! : roomWidth(this.el);
      if (!width) return;
      const moved = this.#drawn !== null && (Math.abs(width - this.#drawn.width) / this.#drawn.width > 0.06 || paletteFor(this.el.ownerDocument).key !== this.#drawn.key);
      if (force || (!this.#drawn && this.error === undefined) || moved) this.draw();
    }
    update(next: string): void {
      if (this.#dead) return;
      if (!this.el.isConnected) { this.destroy(); return; }
      if (next !== this.source || !this.#drawn) { this.source = next; this.draw(); }
    }
    destroy(): void {
      if (this.#dead) return;
      this.#dead = true;
      if (this.#signal && this.#onAbort) this.#signal.removeEventListener("abort", this.#onAbort);
      this.#onAbort = null;
      this.#obs?.disconnect(); this.#obs = null;
      heatmaps.delete(this);
      cleanupObservers(this.el.ownerDocument, winOf(this.el));
    }
  }

  class ManagedHandle implements PeleHandle {
    readonly el: HTMLElement; #given: Record<string, unknown>; #opts: Record<string, unknown>;
    #inner: PeleHandle | LiveHeatmap | null = null; #pending: string | undefined; #failure: unknown; #hm = false; #dead = false;

    constructor(el: HTMLElement, text: string, opts: Record<string, unknown> = {}) {
      this.el = el; this.#given = opts; this.#opts = this.#wrap(opts);
      handles.get(el)?.destroy();
      pruneDisconnected(el.ownerDocument);
      if (deferrable(el)) { this.#pending = text; defer(this); } else { this.#begin(text); if (el.isConnected) { mountedHandles.add(this); watchDocument(el.ownerDocument); } }
      handles.set(el, this);
    }
    #wrap(opts: Record<string, unknown>): Record<string, unknown> {
      const orig = typeof opts["onRender"] === "function" ? (opts["onRender"] as (r: PeleRenderResult) => void) : undefined;
      return { ...opts, onRender: (res: PeleRenderResult) => { try { decorate(this.el); } catch (e) { diag("warn", "tools-error", undefined, { name: e instanceof Error ? e.name : "Error" }); } orig?.(res); } };
    }
    #begin(text: string): void {
      if (!peleOriginal) return;
      if (unloaded) { this.#hm = false; this.#inner = peleOriginal.mount(this.el, text, this.#given); this.#pending = undefined; return; }
      const t0 = performance.now(), hm = Boolean(detectHeatmapSource(text));
      if (hm) this.#inner = new LiveHeatmap(this.el, text, true, this.#opts["onRender"] as ((r: PeleRenderResult) => void) | undefined);
      else {
        const opts = mountOptions(this.#opts), { onRender, ...drawing } = opts, key = opts["zoom"] === false ? peleCacheKey(settings.orbitTheme, text, drawing) : null;
        const hit = key ? svgLru.get(key) : undefined, node = hit?.svg ? parseSvgNode(this.el.ownerDocument, isolateSvgIds(hit.svg)) : null;
        if (node) {
          this.el.replaceChildren(node);
          const result: PeleRenderResult = { ...hit, svg: node.outerHTML || hit?.svg || "" };
          (onRender as ((r: PeleRenderResult) => void) | undefined)?.(result);
          this.#inner = { source: text, result, update: (n, o) => { this.#inner = peleOriginal!.mount(this.el, n, o ?? opts); }, refresh() {}, destroy() {} };
        } else {
          this.#inner = peleOriginal.mount(this.el, text, opts);
          const svg = this.#inner?.result?.svg;
          if (key && typeof svg === "string" && svg) svgLru.put(key, { ...this.#inner.result }, svg.length);
        }
      }
      this.#hm = hm; this.#pending = undefined; this.#failure = undefined;
      perf("mount", t0, { engine: "pele", heatmap: hm, lines: text.split("\n").length });
    }
    start(): void {
      if (this.#dead || unloaded || handles.get(this.el) !== this || this.#pending === undefined) return;
      if (!this.el.isConnected) { this.destroy(); return; }
      const src = this.#pending; undefer(this);
      try { this.#begin(src); } catch (err) { this.#inner = null; this.#pending = undefined; this.#failure = err; diag("warn", "mount-error", undefined, { engine: "pele", name: err instanceof Error ? err.name : "Error" }); showDiagramError(this.el, err); }
    }
    get source(): string { return this.#inner ? this.#inner.source : (this.#pending ?? ""); }
    get result(): PeleRenderResult | undefined { return this.#inner?.result; }
    get error(): unknown { return this.#inner ? this.#inner.error : this.#failure; }
    get zoom(): unknown { return this.#inner && "zoom" in this.#inner ? this.#inner.zoom : undefined; }
    update(text: string, opts?: Record<string, unknown>): void {
      if (this.#dead && !unloaded) return;
      if (!unloaded && !this.el.isConnected) { this.destroy(); return; }
      if (opts) { this.#given = opts; this.#opts = this.#wrap(opts); }
      if (!this.#inner) {
        if (unloaded) { this.#begin(text); return; }
        this.#pending = text;
        if (this.#failure !== undefined) { this.#failure = undefined; if (deferrable(this.el)) defer(this); else this.start(); }
        return;
      }
      if ((this.#hm && unloaded) || (!unloaded && Boolean(detectHeatmapSource(text)) !== this.#hm)) { this.#inner.destroy(); this.#begin(text); return; }
      if (this.#inner instanceof LiveHeatmap) this.#inner.update(text); else this.#inner.update(text, unloaded ? this.#given : mountOptions(this.#opts));
    }
    restyle(): void {
      if (this.#dead || unloaded) return;
      if (!this.el.isConnected) { this.destroy(); return; }
      if (this.#inner) this.update(this.source);
    }
    refresh(): void {
      if (this.#dead && !this.#inner) return;
      if (!unloaded && !this.el.isConnected) { this.destroy(); return; }
      if (!this.#dead && !unloaded && this.el.isConnected) { mountedHandles.add(this); watchDocument(this.el.ownerDocument); }
      if (!this.#inner) { if (this.#failure === undefined) { if (unloaded && this.#pending !== undefined) this.#begin(this.#pending); else defer(this); } return; }
      if (this.#inner instanceof LiveHeatmap) this.#inner.refresh(false); else this.#inner.refresh();
    }
    destroy(): void {
      if (this.#dead) return;
      this.#dead = true;
      undefer(this);
      mountedHandles.delete(this);
      if (handles.get(this.el) === this) handles.delete(this.el);
      const inner = this.#inner; this.#inner = null;
      inner?.destroy();
      cleanupObservers(this.el.ownerDocument, winOf(this.el));
    }
  }

  const vaultLookup = (): FolderVaultLike => { const root = (app.vault?.getRoot?.() as unknown as FolderNode | null) ?? null; return { name: app.vault?.getName?.() ?? "Vault", root, get: p => { const n = normalizeVaultPath(p); return (app.vault?.getAbstractFileByPath?.(n) as unknown as FolderNode | null) ?? findFolderByPath(root, n); } }; };
  const splitApi = (): SplitViewLike | null => folderSections ?? options.getSplit?.() ?? null;
  const mapLabels = (): FolderMapLabels => { const t = words(); return { upper: t.mapUpper, middle: t.mapMiddle, agent: t.mapAgent }; };

  class LiveFolderMap {
    readonly el: HTMLElement; readonly source: string; readonly #signal: AbortSignal; #onAbort: (() => void) | null = null;
    #text: string | null = null; #drawn: Component | null = null; #ver = 0; #dead = false;
    constructor(el: HTMLElement, source: string, signal: AbortSignal) {
      this.el = el; this.source = source; this.#signal = signal;
      if (signal.aborted || unloaded) { this.#dead = true; return; }
      el.classList.add("orbit-folder-map"); folderMaps.add(this); watchDocument(el.ownerDocument);
      this.#onAbort = () => this.destroy();
      signal.addEventListener("abort", this.#onAbort, { once: true }); void this.draw();
    }
    changed(): void { if (this.#dead || unloaded) return; if (!this.el.isConnected) { this.destroy(); return; } void this.draw(); }
    async draw(): Promise<void> {
      if (this.#dead || unloaded) return;
      const t0 = performance.now(), vault = vaultLookup(), split = splitApi(), opts = parseFolderMap(this.source), text = folderMapMermaid(vault, opts, split, mapLabels());
      if (text === this.#text) return;
      const ver = ++this.#ver, existing = this.el.querySelector(".mermaid") as HTMLElement | null, handle = existing ? handles.get(existing) : undefined;
      if (this.#drawn && handle) { try { handle.update(text); if (!handle.error) { this.#text = text; perf("folder-map", t0); return; } } catch {} }
      if (typeof MarkdownRenderer?.render === "function") {
        const body = this.el.ownerDocument.createElement("div"), comp = new Component();
        body.className = "orbit-folder-map-body"; comp.load();
        try {
          await MarkdownRenderer.render(app, `\`\`\`mermaid\n${text}\n\`\`\``, body, "", comp);
          if (this.#dead || unloaded || ver !== this.#ver) { comp.unload(); return; }
          this.#drawn?.unload(); this.#drawn = comp; this.#text = text; this.el.replaceChildren(body); perf("folder-map", t0); return;
        } catch { comp.unload(); }
      }
      const svg = parseSvgNode(this.el.ownerDocument, renderFolderMapSvg(vault, opts, { theme: this.el.ownerDocument.body?.classList?.contains("theme-dark") ? "dark" : "light", split }).svg);
      if (svg) { const frame = this.el.ownerDocument.createElement("div"); frame.className = "orbit-diagrams-frame"; frame.appendChild(svg); this.#text = text; this.el.replaceChildren(frame); syncTools(frame, true); }
      else if (!this.#drawn) showDiagramError(this.el, words().mapError);
    }
    destroy(): void {
      if (this.#dead) return;
      this.#dead = true;
      if (this.#onAbort) this.#signal.removeEventListener("abort", this.#onAbort);
      this.#onAbort = null;
      folderMaps.delete(this); this.#drawn?.unload(); this.#drawn = null;
      cleanupObservers(this.el.ownerDocument, winOf(this.el));
    }
  }

  const attachPele = (candidate: unknown) => {
    if (unloaded || peleOriginal || !isPeleEngine(candidate)) return;
    peleOriginal = candidate;
    const wrapped = wrapPeleGlobal(globalObj, candidate, {
      mount: (el, text, opts) => (unloaded ? candidate.mount(el, text, opts) : new ManagedHandle(el as HTMLElement, text, opts)),
      render(text, opts) {
        const key = unloaded ? null : peleCacheKey(settings.orbitTheme, text, opts);
        if (!key) return candidate.render(text, opts);
        const hit = svgLru.get(key);
        if (hit?.svg) return { ...hit, svg: isolateSvgIds(hit.svg) };
        const res = candidate.render(text, opts);
        if (typeof res?.svg === "string" && res.svg) svgLru.put(key, { ...res }, res.svg.length);
        return res;
      },
    });
    if (wrapped) restorePele = wrapped.restore; else diag("warn", "pele-capabilities", undefined, { canWrapGlobal: false });
  };
  const loadPele = async (): Promise<PeleEngine | null> => {
    if (peleOriginal) return peleOriginal;
    if (isPeleEngine(globalObj["pele"])) { attachPele(globalObj["pele"]); return peleOriginal; }
    try { await loadObsidianMermaid(); if (isPeleEngine(globalObj["pele"])) attachPele(globalObj["pele"]); }
    catch (err) { diag("warn", "renderer-error", undefined, { name: err instanceof Error ? err.name : "Error" }); }
    return peleOriginal;
  };
  const filterFolderNode = (node: FolderNode, allow: (path: string) => boolean): FolderNode => ({
    name: node.name,
    path: node.path,
    ...(node.children ? { children: node.children.filter(c => !Array.isArray(c.children) || allow(c.path)).map(c => Array.isArray(c.children) ? filterFolderNode(c, allow) : c) } : {}),
  });
  const filteredVault = (canSee: { readonly list: (path: string) => boolean; readonly get: (path: string) => boolean }): FolderVaultLike => {
    const base = vaultLookup();
    return {
      name: base.name,
      root: base.root ? filterFolderNode(base.root, canSee.list) : null,
      get(path) {
        const found = base.get(path);
        if (!found || !Array.isArray(found.children)) return null;
        return canSee.get(found.path) ? filterFolderNode(found, canSee.list) : null;
      },
    };
  };
  const checker = createDiagramChecker({
    getVault: vaultLookup, getSplit: splitApi, getLabels: mapLabels, loadPele,
    mountOptions: () => mountOptions({}), styleVersion: () => styleVersion, themeOn: () => settings.orbitTheme, isUnloaded: () => unloaded,
  });
  const redrawFolderMaps = debounce(() => { for (const map of [...folderMaps]) map.changed(); }, 400, true);
  const probe = probePele(globalObj, options.cssText);

  const host: DiagramHost = {
    applySettings(next) {
      const themeChanged = next.orbitTheme !== settings.orbitTheme, fullChanged = next.fullSizeButton !== settings.fullSizeButton;
      settings = { ...next };
      for (const doc of documents()) markBody(doc);
      if (fullChanged) refreshAllTools();
      if (themeChanged) { styleVersion += 1; this.redrawAll(false); }
    },
    followLanguage(language?: Language) {
      const next: Language = language ?? readLanguage();
      if (next === shownLang) return false;
      shownLang = next;
      refreshAllTools();
      for (const map of [...folderMaps]) map.changed();
      return true;
    },
    setFolderSections(sections) {
      folderSections = sections;
      redrawFolderMaps();
    },
    refreshFolderMaps() {
      redrawFolderMaps();
    },
    redrawAll(all = false) {
      if (unloaded) return;
      styleVersion += 1; pruneDisconnected(); refreshAllTools();
      for (const h of [...mountedHandles]) h.restyle();
      for (const hm of [...heatmaps]) hm.refresh(true);
      for (const map of [...folderMaps]) map.changed();
      if (all) app.workspace?.trigger?.("post-processor-change");
    },
    check(target: string, readNote: (path: string) => Promise<DiagramNoteRead>, canSeeFolder?: { readonly list: (path: string) => boolean; readonly get: (path: string) => boolean }): Promise<DiagramCheckReport> {
      const run = () => checker.check(target, { readNote, ...(canSeeFolder ? { getVault: () => filteredVault(canSeeFolder) } : {}) });
      return (checkQueue = checkQueue.then(run, run));
    },
    mountHeatmap(el, source, signal) { if (signal.aborted || unloaded) return; pruneDisconnected(el.ownerDocument); el.classList.add("orbit-diagrams-frame"); new LiveHeatmap(el, source, false, undefined, signal); },
    mountFolderMap(el, source, signal) { if (signal.aborted || unloaded) return; pruneDisconnected(el.ownerDocument); new LiveFolderMap(el, source, signal); },
  };

  function start(): void {
    if (probe.stylesDegraded) diag("warn", "pele-styles-degraded", undefined, { missingClasses: probe.missingClasses.length, missingVars: probe.missingVars.length });
    for (const doc of documents()) markBody(doc);
    if (globalObj["pele"] !== undefined) attachPele(globalObj["pele"]); else stopWatchPele = watchPeleGlobal(globalObj, v => attachPele(v));
    const ws = app.workspace;
    if (ws?.on) {
      eventRefs.push(
        ws.on("css-change", () => { themeEpoch += 1; pruneDisconnected(); for (const hm of [...heatmaps]) hm.refresh(false); }),
        ws.on("layout-change", () => pruneDisconnected()),
        ws.on("active-leaf-change", () => pruneDisconnected()),
        ws.on("window-open" as never, ((win: { doc?: Document }, opened?: Window) => { const d = win?.doc ?? opened?.document; if (d) markBody(d); }) as never),
        ws.on("window-close" as never, ((win: { win?: Window }, closed?: Window) => {
          const w = win?.win ?? closed;
          if (!w) return;
          for (const h of [...mountedHandles]) if (winOf(h.el) === w) h.destroy();
          for (const hm of [...heatmaps]) if (winOf(hm.el) === w) hm.destroy();
          for (const fm of [...folderMaps]) if (winOf(fm.el) === w) fm.destroy();
          lazyObservers.get(w)?.disconnect(); lazyObservers.delete(w);
          const d = w.document;
          if (d) { domObservers.get(d)?.disconnect(); domObservers.delete(d); }
        }) as never),
      );
    }
    ws?.onLayoutReady?.(() => {
      if (unloaded) return;
      for (const ev of ["create", "delete", "rename"] as const) { const ref = app.vault?.on?.(ev as never, ((file: TAbstractFile) => { if (Array.isArray((file as TFolder)?.children)) redrawFolderMaps(); }) as never); if (ref) vaultRefs.push(ref); }
      if (folderMaps.size) redrawFolderMaps();
    });
  }

  function dispose(): void {
    if (unloaded) return;
    unloaded = true; lifetime.abort(); redrawFolderMaps.cancel?.();
    for (const ref of eventRefs.splice(0)) app.workspace?.offref?.(ref);
    for (const ref of vaultRefs.splice(0)) app.vault?.offref?.(ref);
    stopWatchPele?.(); stopWatchPele = null; restorePele?.(); restorePele = null;
    for (const obs of lazyObservers.values()) obs.disconnect();
    for (const obs of domObservers.values()) obs.disconnect();
    lazyObservers.clear(); domObservers.clear(); deferred.clear();
    for (const item of [...heatmaps, ...folderMaps, ...mountedHandles]) item.destroy();
    mountedHandles.clear(); svgLru.clear(); checker.clearCache();
    for (const doc of documents()) for (const cls of BODY_CLASSES) doc.body?.classList?.remove(cls);
  }

  return { host, probe, get settings() { return settings; }, start, dispose };
}
