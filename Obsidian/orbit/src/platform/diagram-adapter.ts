import { normalizeVaultPath as fallbackVaultPath } from "../shared/path.ts";
import * as obsidian from "obsidian";
import { Component, MarkdownRenderer, Notice, debounce, setIcon, type App, type EventRef, type TAbstractFile, type TFolder } from "obsidian";
const normalizeVaultPath = (p: string): string => {
  const fn = (obsidian as { normalizePath?: (s: string) => string }).normalizePath;
  return typeof fn === "function" ? fn(p) : fallbackVaultPath(p);
};
const loadObsidianMermaid = async (): Promise<unknown> => {
  const fn = (obsidian as { loadMermaid?: () => Promise<unknown> }).loadMermaid;
  return typeof fn === "function" ? fn() : null;
};
import { diagramFitWidth, diagramFullSizeButton, diagramModule, diagramOrbitTheme, type DiagramCheckReport, type DiagramFolderSections, type DiagramHost, type DiagramNoteRead, type DiagramSettings } from "../contracts/diagram.ts";
import type { Clipboard } from "../contracts/services.ts";
import { Refusal, type Language, type Orbit } from "../kernel/index.ts";
import { createDiagramChecker } from "../shared/diagram/check.ts";
import { findFolderByPath, folderMapMermaid, parseFolderMap, renderFolderMapSvg, type FolderMapLabels, type FolderNode, type FolderVaultLike, type SplitViewLike } from "../shared/diagram/folder-map.ts";
import { buildHeatmapPalette, detectHeatmapSource, PRINT_THEME, parseColor, parseHeatmap, renderHeatmapSvg, type HeatmapPalette } from "../shared/diagram/heatmap.ts";
import { isPeleEngine, peleCacheKey, peleErrorDetails, probePele, watchPeleGlobal, wrapPeleGlobal, type PeleEngine, type PeleHandle, type PeleProbe, type PeleRenderResult } from "../shared/diagram/pele.ts";
import { ByteLruCache, hashDiagramKey, isolateSvgIds } from "../shared/diagram/svg.ts";
import { copySvgElementAsPng, svgElementToPngBytes } from "./services/image-copy.ts";

/** A hand that has moved this far was selecting or dragging, not pressing. */
const MOVED_PX = 4;
const BODY_CLASSES = ["orbit-diagrams", "orbit-diagrams-theme", "orbit-diagrams-fit", "orbit-diagrams-pele", "orbit-diagrams-full"] as const;
const WORDS = {
  zh: { fullView: "全尺寸查看", copyImage: "复制图片", copied: "已复制图片到剪贴板", copyFailed: "无法复制图片到剪贴板", mapUpper: "置顶区", mapMiddle: "文件夹", mapAgent: "Agent", mapError: "无法绘制文件夹示意图，笔记内容未改变。", wrong: "无法绘制示意图。", wrongLine: "第 {line} 行有误，无法绘制示意图。" },
  en: { fullView: "Full size", copyImage: "Copy image", copied: "Image copied to clipboard", copyFailed: "Unable to copy image to clipboard", mapUpper: "Upper", mapMiddle: "Middle", mapAgent: "Lower (Agent)", mapError: "The folder map could not be drawn; the note is unchanged.", wrong: "The diagram could not be drawn.", wrongLine: "Line {line} has an error, so the diagram could not be drawn." },
} as const;

export interface DiagramDiagnostic { readonly level: "warn" | "perf"; readonly event: string; readonly ms?: number; readonly data?: Readonly<Record<string, unknown>> }
export interface DiagramDiagnosticHost extends DiagramHost { watchDiagnostics(listener: (entry: DiagramDiagnostic) => void): () => void }
export interface ObsidianDiagramAdapterOptions { readonly app: App; readonly language: () => Language; readonly getSplit?: () => SplitViewLike | null; readonly clipboard?: Clipboard | undefined; readonly onDiagnostic?: (entry: DiagramDiagnostic) => void; readonly now?: () => number; readonly globalObject?: Record<string, unknown>; readonly cssText?: string }
export type DiagramOrbit = Pick<Orbit, "me" | "part" | "report">;
export interface ObsidianDiagramRuntime { readonly host: DiagramDiagnosticHost; readonly probe: PeleProbe; readonly settings: DiagramSettings; start(): void; connect(orbit: DiagramOrbit): () => void; dispose(): void }

const winOf = (el: Node): Window & typeof globalThis => (el.ownerDocument?.defaultView ?? globalThis) as Window & typeof globalThis;
const distFromView = (r: DOMRectReadOnly | undefined, h: number) => (!r ? 0 : r.bottom < 0 ? -r.bottom : r.top > h ? r.top - h : 0);
const roomWidth = (el: HTMLElement): number => { const cs = winOf(el).getComputedStyle?.(el); return Math.max(0, el.clientWidth - (Number.parseFloat(cs?.paddingLeft || "0") || 0) - (Number.parseFloat(cs?.paddingRight || "0") || 0)); };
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

/** What goes into a file stands on white, in whatever look the app is. */
const PAPER = { epoch: 0, palette: buildHeatmapPalette(PRINT_THEME), key: "paper" };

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

export function createObsidianDiagramAdapter(options: ObsidianDiagramAdapterOptions): ObsidianDiagramRuntime {
  const { app, clipboard, onDiagnostic } = options, globalObj = options.globalObject ?? (globalThis as unknown as Record<string, unknown>);
  const readLanguage = options.language, now = options.now ?? (() => performance.now());
  let settings: DiagramSettings = { orbitTheme: true, fitWidth: true, fullSizeButton: true }, active = false, unloaded = false, startedOnce = false, sawMermaid = false, cycle = 0, shownLang: Language = readLanguage();
  let folderSections: DiagramFolderSections | null = null;
  let fullViewHandler: ((svg: SVGSVGElement) => void) | null = null;
  let copyFeedback: ((ok: boolean) => void) | null = null;
  let wakeModule: (() => Promise<void> | null) | null = null, startingModule: Promise<void> | null = null;
  let peleOriginal: PeleEngine | null = null, restorePele: (() => void) | null = null, stopWatchPele: (() => void) | null = null;
  let styleVersion = 0, themeEpoch = 0, fontEpoch = 0, hmSeq = 0;
  let checkQueue: Promise<DiagramCheckReport> = Promise.resolve({ path: null, engine: "pele", blocks: 0, failed: 0, results: [] });

  const svgLru = new ByteLruCache<PeleRenderResult>(), palettes = new WeakMap<Document, { readonly epoch: number; readonly palette: HeatmapPalette; readonly key: string }>();
  const measurers = new WeakMap<Document, ReturnType<typeof makeCanvasMeasurer>>(), fontsWatched = new WeakSet<Document>(), handles = new WeakMap<HTMLElement, ManagedHandle>(), pressable = new WeakSet<HTMLElement>();
  const mountedHandles = new Set<ManagedHandle>(), releasedHandles = new Set<ManagedHandle>(), deferred = new Map<HTMLElement, ManagedHandle>(), lazyObservers = new Map<Window, IntersectionObserver>(), domObservers = new Map<Document, MutationObserver>();
  const heatmaps = new Set<LiveHeatmap>(), folderMaps = new Set<LiveFolderMap>(), eventRefs: EventRef[] = [], vaultRefs: EventRef[] = [];
  const listeners = new Set<(entry: DiagramDiagnostic) => void>(), pendingDiagnostics: DiagramDiagnostic[] = [];

  const words = () => WORDS[shownLang];
  const ensureModule = (): Promise<void> => {
    sawMermaid = true;
    if (unloaded || !active || !wakeModule) return Promise.resolve();
    if (startingModule) return startingModule;
    const started = wakeModule();
    if (!started) return Promise.resolve();
    const run = started.finally(() => {
      if (startingModule === run) startingModule = null;
      if (listeners.size === 0) pendingDiagnostics.length = 0;
    });
    return (startingModule = run);
  };
  const openFull = (svg: SVGSVGElement) => {
    if (unloaded || !active || !settings.fullSizeButton) return;
    if (fullViewHandler) { fullViewHandler(svg); return; }
    if (!wakeModule) return;
    void ensureModule().then(() => { if (!unloaded && active && settings.fullSizeButton && svg.isConnected) fullViewHandler?.(svg); });
  };
  const diag = (level: "warn" | "perf", event: string, ms?: number, data?: Record<string, unknown>) => {
    const entry: DiagramDiagnostic = { level, event: `diagrams.${event}`, ...(ms !== undefined ? { ms } : {}), ...(data ? { data } : {}) };
    onDiagnostic?.(entry);
    const sink = (app as unknown as { orbitDiagnostics?: { version?: number; push?: (e: unknown) => void } }).orbitDiagnostics;
    if (sink && Number(sink.version) >= 1 && typeof sink.push === "function") { try { sink.push({ plugin: "orbit", ...entry }); } catch {} }
    if (listeners.size === 0 && startingModule && pendingDiagnostics.length < 16) pendingDiagnostics.push(entry);
    for (const listener of [...listeners]) { try { listener(entry); } catch {} }
  };
  const perf = (ev: string, t0: number, data?: Record<string, unknown>) => { const ms = now() - t0; if (ms >= 100) diag("perf", ev, ms, data); };
  const documents = (): Document[] => {
    const docs = new Set<Document>(typeof document !== "undefined" ? [document] : []);
    app.workspace?.iterateAllLeaves?.(leaf => { const d = (leaf.view as { containerEl?: HTMLElement } | undefined)?.containerEl?.ownerDocument; if (d) docs.add(d); });
    return [...docs];
  };
  const markBody = (doc: Document) => [true, settings.orbitTheme, settings.fitWidth, true, settings.fullSizeButton].forEach((on, i) => doc.body?.classList?.toggle(BODY_CLASSES[i]!, on));
  const paletteFor = (el: HTMLElement) => {
    if (el.closest(".orbit-diagrams-paper")) return PAPER;
    const doc = el.ownerDocument;
    const cached = palettes.get(doc);
    if (cached && cached.epoch === themeEpoch) return cached;
    const palette = readDocumentPalette(doc), entry = { epoch: themeEpoch, palette, key: JSON.stringify(palette) };
    palettes.set(doc, entry); return entry;
  };
  const watchFonts = (doc: Document) => {
    if (!doc.fonts || doc.fonts.status !== "loading" || fontsWatched.has(doc)) return;
    fontsWatched.add(doc);
    Promise.resolve(doc.fonts.ready).then(() => {
      fontsWatched.delete(doc); if (unloaded || !active) return; fontEpoch += 1; measurers.get(doc)?.clear();
      for (const hm of [...heatmaps]) if (hm.el.ownerDocument === doc) hm.refresh(true);
    }).catch(() => fontsWatched.delete(doc));
  };
  const copyDiagram = (svg: SVGSVGElement, notify: boolean): Promise<boolean> => unloaded ? Promise.resolve(false) : copySvgElementAsPng(svg, {
    doc: svg.ownerDocument ?? document,
    win: winOf(svg),
    clipboard,
    ...(notify ? {
      onCopied: () => { if (copyFeedback) copyFeedback(true); else new Notice(words().copied); },
      onFailed: () => { if (copyFeedback) copyFeedback(false); else new Notice(words().copyFailed); },
    } : {}),
  });
  const exportDiagramPng = async (svg: SVGSVGElement): Promise<Uint8Array | null> => {
    if (unloaded) return null;
    try { return await svgElementToPngBytes(svg, { doc: svg.ownerDocument ?? document, win: winOf(svg) }); }
    catch { return null; }
  };
  const syncTools = (div: HTMLElement, hasSvg: boolean) => {
    if (!hasSvg) { div.querySelector(":scope > .orbit-diagrams-tools")?.remove(); return; }
    let tools = div.querySelector(":scope > .orbit-diagrams-tools") as HTMLElement | null;
    if (!tools) {
      tools = div.ownerDocument.createElement("div"); tools.className = "orbit-diagrams-tools"; div.appendChild(tools);
      for (const ev of ["pointerdown", "dblclick"]) tools.addEventListener(ev, e => e.stopPropagation());
    }
    const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); }, t = words();
    for (const [action, icon, label, show, onClick] of [
      ["copy", "copy", t.copyImage, true, (svg: SVGSVGElement) => { void copyDiagram(svg, true); }],
      ["full", "maximize-2", t.fullView, settings.fullSizeButton, (svg: SVGSVGElement) => { openFull(svg); }],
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
  /** A press on the picture shows it large; a link in it, words that were selected and a hand that has moved keep what they do. */
  const openByPress = (div: HTMLElement) => {
    if (pressable.has(div)) return;
    pressable.add(div);
    let from: { readonly x: number; readonly y: number } | null = null;
    div.addEventListener("pointerdown", ({ clientX: x, clientY: y }) => { from = { x, y }; });
    div.addEventListener("click", event => {
      const { target, clientX, clientY, button, defaultPrevented } = event, svg = div.querySelector(":scope > svg") as SVGSVGElement | null, picked = winOf(div).getSelection?.();
      if (unloaded || !active || !settings.fullSizeButton || (!fullViewHandler && !wakeModule) || defaultPrevented || button || !svg?.contains(target as Node) || (target as Element).closest("a")) return;
      if (picked && !picked.isCollapsed || from && Math.hypot(clientX - from.x, clientY - from.y) > MOVED_PX) return;
      event.stopPropagation();
      openFull(svg);
    });
  };
  const wrongs = new WeakMap<Element, readonly [error: unknown, source: string]>();
  /** In the place of the picture: which line is wrong, that line with the spot marked, and what the renderer says about it. */
  const tellWrong = (el: HTMLElement, error: unknown, source = "") => {
    const { line, column, message } = peleErrorDetails(error), t = words(), given = source.split("\n")[line - 1] ?? "", at = Math.max(0, column - 1);
    const put = <K extends keyof HTMLElementTagNameMap>(to: HTMLElement, tag: K, cls: string, text = "") => { const made = el.ownerDocument.createElement(tag); if (cls) made.className = cls; made.textContent = text; return to.appendChild(made); };
    const box = el.ownerDocument.createElement("div");
    box.className = "pele pele-error";
    const says = put(box, "p", "orbit-diagrams-wrong");
    setIcon(put(says, "span", "orbit-diagrams-sign"), "circle-alert");
    put(says, "span", "", line > 0 ? t.wrongLine.replace("{line}", String(line)) : t.wrong);
    if (given.trim()) {
      const code = put(box, "div", "orbit-diagrams-wrong-line"), spot = /^\S*/.exec(given.slice(at))![0];
      put(code, "span", "", given.slice(0, at));
      if (spot) put(code, "mark", "", spot);
      put(code, "span", "", given.slice(at + spot.length));
    }
    put(box, "p", "orbit-diagrams-reason", String((error as { readonly reason?: unknown } | null)?.reason ?? message.replace(/^Parse error on line \d+:\s*/, "")));
    wrongs.set(box, [error, source]);
    el.replaceChildren(box);
  };
  const refreshWrongs = () => { for (const doc of documents()) for (const box of doc.querySelectorAll?.(".pele-error") ?? []) { const known = wrongs.get(box); if (known && box.parentElement) tellWrong(box.parentElement, ...known); } };
  const refreshAllTools = () => { for (const doc of documents()) for (const el of doc.body?.querySelectorAll?.(".mermaid, .orbit-diagrams-frame") ?? []) syncTools(el as HTMLElement, Boolean(el.querySelector(":scope > svg"))); };
  const decorate = (div: HTMLElement) => {
    if (unloaded || !active) return;
    const drawn = Boolean(div.querySelector(":scope > svg"));
    syncTools(div, drawn);
    if (drawn) openByPress(div);
  };
  /** One zoom for a picture: Orbit's large view has it, and Obsidian's own signs come back where that view is switched off. */
  const mountOptions = (given: Record<string, unknown> = {}): Record<string, unknown> => {
    const opts = settings.fullSizeButton ? { ...given, zoom: false } : given;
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
    if (!doc || unloaded || !active || domObservers.has(doc) || !doc.body) return;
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

  /** A picture waits only where somebody scrolls: the window of a print has the same elements, but nobody ever looks at it. */
  const deferrable = (el: HTMLElement) => Boolean(el.isConnected && winOf(el).IntersectionObserver && documents().includes(el.ownerDocument) && el.closest?.(".workspace-leaf-content .markdown-preview-view,.workspace-leaf-content .cm-editor") && !el.closest?.(".hover-popover,.canvas-node,.print,.orbit-folder-map-body.is-pending,.orbit-diagrams-temp"));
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
    #id = `orbit-diagrams-heat-${++hmSeq}`; #drawn: { readonly width: number; readonly key: string } | null = null; #obs: ResizeObserver | null = null; #dead = false;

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
      if (this.#dead || unloaded || !active || !this.el.isConnected) return;
      heatmaps.add(this); watchFonts(this.el.ownerDocument); watchDocument(this.el.ownerDocument);
      const win = winOf(this.el);
      if (!this.#obs && win.ResizeObserver) { this.#obs = new win.ResizeObserver(es => this.refresh(false, es[es.length - 1]?.contentRect?.width)); this.#obs.observe(this.el); }
    }
    draw(): void {
      if (this.#dead) return;
      const width = roomWidth(this.el) || 640, doc = this.el.ownerDocument, t0 = now(), { palette, key } = paletteFor(this.el);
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
      } catch (err) { diag("warn", "heatmap-error", undefined, { engine: "pele" }); this.error = err; this.#drawn = null; tellWrong(this.el, err, this.source); }
    }
    refresh(force = false, measured?: number): void {
      if (this.#dead || unloaded || !active) return;
      if (!this.el.isConnected) { this.destroy(); return; }
      const width = Number.isFinite(measured) && measured! > 0 ? measured! : roomWidth(this.el);
      if (!width) return;
      const moved = this.#drawn !== null && (Math.abs(width - this.#drawn.width) / this.#drawn.width > 0.06 || paletteFor(this.el).key !== this.#drawn.key);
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
    #inner: PeleHandle | LiveHeatmap | null = null; #pending: string | undefined; #failure: unknown; #hm = false; #dead = false; #released = false;

    constructor(el: HTMLElement, text: string, opts: Record<string, unknown> = {}) {
      this.el = el; this.#given = opts; this.#opts = this.#wrap(opts);
      handles.get(el)?.destroy();
      pruneDisconnected(el.ownerDocument);
      if (deferrable(el)) { this.#pending = text; defer(this); } else { try { this.#begin(text); } catch (err) { diag("warn", "mount-error"); throw err; } if (el.isConnected) { mountedHandles.add(this); watchDocument(el.ownerDocument); } }
      handles.set(el, this);
    }
    #wrap(opts: Record<string, unknown>): Record<string, unknown> {
      const orig = typeof opts["onRender"] === "function" ? (opts["onRender"] as (r: PeleRenderResult) => void) : undefined;
      return { ...opts, onRender: (res: PeleRenderResult) => { try { decorate(this.el); } catch (e) { diag("warn", "tools-error", undefined, { name: e instanceof Error ? e.name : "Error" }); } orig?.(res); } };
    }
    #begin(text: string): void {
      if (!peleOriginal) return;
      if (unloaded || !active) { this.#hm = false; this.#inner = peleOriginal.mount(this.el, text, this.#given); this.#pending = undefined; return; }
      void ensureModule();
      const t0 = now(), hm = Boolean(detectHeatmapSource(text));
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
          this.#told(text);
        }
      }
      this.#hm = hm; this.#pending = undefined; this.#failure = undefined;
      perf("mount", t0, { engine: "pele", heatmap: hm, lines: text.split("\n").length });
    }
    start(): void {
      if (this.#dead || unloaded || !active || handles.get(this.el) !== this || this.#pending === undefined) return;
      if (!this.el.isConnected) { this.destroy(); return; }
      const src = this.#pending; undefer(this);
      try { this.#begin(src); } catch (err) { this.#inner = null; this.#pending = undefined; this.#failure = err; diag("warn", "mount-error", undefined, { engine: "pele", name: err instanceof Error ? err.name : "Error" }); tellWrong(this.el, err, src); }
    }
    get source(): string { return this.#inner ? this.#inner.source : (this.#pending ?? ""); }
    get result(): PeleRenderResult | undefined { return this.#inner?.result; }
    get error(): unknown { return this.#inner ? this.#inner.error : this.#failure; }
    get zoom(): unknown { return this.#inner && "zoom" in this.#inner ? this.#inner.zoom : undefined; }
    #nativeMount(text: string): void {
      const orig = peleOriginal ?? (isPeleEngine(globalObj["pele"]) ? globalObj["pele"] : null);
      if (!orig) { this.#pending = text; return; }
      this.#hm = false; this.#inner = orig.mount(this.el, text, this.#given); this.#pending = undefined;
    }
    update(text: string, opts?: Record<string, unknown>): void {
      const off = unloaded || !active;
      if (this.#dead && !off) return;
      if (!off && !this.el.isConnected) { this.destroy(); return; }
      if (opts) { this.#given = opts; this.#opts = this.#wrap(opts); }
      if (!this.#inner) {
        if (off) { this.#nativeMount(text); return; }
        this.#pending = text;
        if (this.#failure !== undefined) { this.#failure = undefined; if (deferrable(this.el)) defer(this); else this.start(); }
        return;
      }
      if ((this.#hm && off) || (!off && Boolean(detectHeatmapSource(text)) !== this.#hm)) { this.#inner.destroy(); if (off) this.#nativeMount(text); else this.#begin(text); return; }
      if (this.#inner instanceof LiveHeatmap) this.#inner.update(text); else { this.#inner.update(text, off ? this.#given : mountOptions(this.#opts)); this.#told(text); }
    }
    /** Pele writes its own message into the place; ours says it in the words of the person. */
    #told(text: string): void { if (!unloaded && active && this.#inner?.error) { diag("warn", "render-refused"); tellWrong(this.el, this.#inner.error, text); } }
    restyle(): void {
      if (this.#dead || unloaded || !active) return;
      if (!this.el.isConnected) { this.destroy(); return; }
      if (this.#inner) this.update(this.source);
    }
    refresh(): void {
      const off = unloaded || !active;
      if (this.#dead && !this.#inner) return;
      if (!off && !this.el.isConnected) { this.destroy(); return; }
      if (!this.#dead && !off && this.el.isConnected) { mountedHandles.add(this); watchDocument(this.el.ownerDocument); }
      if (!this.#inner) { if (this.#failure === undefined) { if (off && this.#pending !== undefined) this.#nativeMount(this.#pending); else if (!off) defer(this); } return; }
      if (this.#inner instanceof LiveHeatmap) this.#inner.refresh(false); else this.#inner.refresh();
    }
    release(orig: PeleEngine | null, keepForWake: boolean): void {
      undefer(this);
      mountedHandles.delete(this);
      if (handles.get(this.el) === this) handles.delete(this.el);
      const src = this.#inner ? this.#inner.source : this.#pending;
      const wasHeatmap = this.#hm, hadFailure = this.#failure !== undefined;
      const inner = this.#inner;
      this.#inner = null; this.#pending = undefined; this.#hm = false;
      inner?.destroy();
      this.el.querySelector(":scope > .orbit-diagrams-tools")?.remove();
      if (orig && !wasHeatmap && !hadFailure && this.el.isConnected && src !== undefined) {
        try { this.#inner = orig.mount(this.el, src, this.#given); } catch {}
      }
      if (keepForWake && !hadFailure && this.el.isConnected && src !== undefined) {
        this.#released = true;
        if (!this.#inner) this.#pending = src;
        releasedHandles.add(this);
      } else {
        this.#released = false;
        this.#dead = true;
      }
    }
    reattach(): void {
      releasedHandles.delete(this);
      if (this.#dead || !this.#released) return;
      this.#released = false;
      if (!this.el.isConnected) { this.destroy(); return; }
      const src = this.#inner ? this.#inner.source : this.#pending;
      const inner = this.#inner; this.#inner = null;
      inner?.destroy();
      if (src === undefined) return;
      if (deferrable(this.el)) { this.#pending = src; defer(this); }
      else {
        try { this.#begin(src); } catch (err) { this.#failure = err; diag("warn", "mount-error"); tellWrong(this.el, err, src); }
        if (this.el.isConnected) { mountedHandles.add(this); watchDocument(this.el.ownerDocument); }
      }
      handles.set(this.el, this);
    }
    forget(): void { this.#released = false; this.#dead = true; }
    destroy(): void {
      releasedHandles.delete(this);
      this.#released = false;
      if (!this.#dead) {
        this.#dead = true;
        undefer(this);
        mountedHandles.delete(this);
        if (handles.get(this.el) === this) handles.delete(this.el);
      }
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
      if (signal.aborted || unloaded || !active) { this.#dead = true; return; }
      el.classList.add("orbit-folder-map"); folderMaps.add(this); watchDocument(el.ownerDocument);
      this.#onAbort = () => this.destroy();
      signal.addEventListener("abort", this.#onAbort, { once: true }); void this.draw();
    }
    changed(): void { if (this.#dead || unloaded || !active) return; if (!this.el.isConnected) { this.destroy(); return; } void this.draw(); }
    async draw(): Promise<void> {
      if (this.#dead || unloaded || !active) return;
      const t0 = now(), vault = vaultLookup(), split = splitApi(), opts = parseFolderMap(this.source), text = folderMapMermaid(vault, opts, split, mapLabels());
      if (text === this.#text) return;
      const ver = ++this.#ver, existing = this.el.querySelector(".mermaid") as HTMLElement | null, handle = existing ? handles.get(existing) : undefined;
      if (this.#drawn && handle) { try { handle.update(text); if (!handle.error) { this.#text = text; perf("folder-map", t0); return; } } catch {} }
      if (typeof MarkdownRenderer?.render === "function") {
        const body = this.el.ownerDocument.createElement("div"), comp = new Component();
        body.className = "orbit-folder-map-body"; comp.load();
        try {
          await MarkdownRenderer.render(app, `\`\`\`mermaid\n${text}\n\`\`\``, body, "", comp);
          if (this.#dead || unloaded || !active || ver !== this.#ver) { comp.unload(); return; }
          this.#drawn?.unload(); this.#drawn = comp; this.#text = text; this.el.replaceChildren(body); perf("folder-map", t0); return;
        } catch { comp.unload(); }
      }
      const svg = parseSvgNode(this.el.ownerDocument, renderFolderMapSvg(vault, opts, { theme: this.el.ownerDocument.body?.classList?.contains("theme-dark") ? "dark" : "light", split }).svg);
      if (svg) { const frame = this.el.ownerDocument.createElement("div"); frame.className = "orbit-diagrams-frame"; frame.appendChild(svg); this.#text = text; this.el.replaceChildren(frame); syncTools(frame, true); perf("folder-map", t0); }
      else if (!this.#drawn) { diag("warn", "folder-map-error"); tellWrong(this.el, words().mapError); }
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

  const renderPele = (candidate: PeleEngine, text: string, opts?: Record<string, unknown>): PeleRenderResult => {
    if (unloaded || !active) return candidate.render(text, opts);
    void ensureModule();
    const t0 = now();
    try {
      const res = candidate.render(text, opts);
      perf("render", t0, { lines: text.split("\n").length });
      return res;
    } catch (err) { diag("warn", "render-error"); throw err; }
  };
  const attachPele = (candidate: unknown) => {
    if (unloaded || !active || peleOriginal || !isPeleEngine(candidate)) return;
    peleOriginal = candidate;
    const wrapped = wrapPeleGlobal(globalObj, candidate, {
      mount: (el, text, opts) => (unloaded || !active ? candidate.mount(el, text, opts) : new ManagedHandle(el as HTMLElement, text, opts)),
      render(text, opts) {
        if (unloaded || !active) return candidate.render(text, opts);
        void ensureModule();
        const key = peleCacheKey(settings.orbitTheme, text, opts);
        if (!key) return renderPele(candidate, text, opts);
        const hit = svgLru.get(key);
        if (hit?.svg) return { ...hit, svg: isolateSvgIds(hit.svg) };
        const res = renderPele(candidate, text, opts);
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

  const host: DiagramDiagnosticHost = {
    applySettings(next) {
      const themeChanged = next.orbitTheme !== settings.orbitTheme, fullChanged = next.fullSizeButton !== settings.fullSizeButton;
      settings = { ...next };
      if (!active || unloaded) return;
      for (const doc of documents()) markBody(doc);
      if (themeChanged || fullChanged) { styleVersion += 1; this.redrawAll(false); }
    },
    followLanguage(language?: Language) {
      const next: Language = language ?? readLanguage();
      if (next === shownLang) return false;
      shownLang = next;
      if (active && !unloaded) {
        refreshAllTools();
        refreshWrongs();
        for (const map of [...folderMaps]) map.changed();
      }
      return true;
    },
    setFolderSections(sections) {
      folderSections = sections;
      redrawFolderMaps();
    },
    setFullViewHandler(handler) {
      fullViewHandler = handler;
    },
    setCopyFeedback(handler) {
      copyFeedback = handler;
    },
    watchDiagnostics(listener) {
      if (unloaded) return () => {};
      listeners.add(listener);
      if (pendingDiagnostics.length) for (const entry of pendingDiagnostics.splice(0)) { try { listener(entry); } catch {} }
      return () => { listeners.delete(listener); };
    },
    copySvg(svg) {
      return copyDiagram(svg, false);
    },
    exportSvgPng(svg) {
      return exportDiagramPng(svg);
    },
    refreshFolderMaps() {
      redrawFolderMaps();
    },
    redrawAll(all = false) {
      if (unloaded || !active) return;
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
    mountHeatmap(el, source, signal) { if (signal.aborted || unloaded || !active) return; pruneDisconnected(el.ownerDocument); el.classList.add("orbit-diagrams-frame"); new LiveHeatmap(el, source, false, undefined, signal); },
    mountFolderMap(el, source, signal) { if (signal.aborted || unloaded || !active) return; pruneDisconnected(el.ownerDocument); new LiveFolderMap(el, source, signal); },
  };

  function start(): void {
    if (unloaded || active) return;
    active = true;
    const gen = ++cycle;
    if (!startedOnce) {
      startedOnce = true;
      if (probe.stylesDegraded) diag("warn", "pele-styles-degraded", undefined, { missingClasses: probe.missingClasses.length, missingVars: probe.missingVars.length });
    }
    for (const doc of documents()) markBody(doc);
    if (globalObj["pele"] !== undefined) attachPele(globalObj["pele"]); else stopWatchPele = watchPeleGlobal(globalObj, v => attachPele(v));
    const ws = app.workspace;
    if (ws?.on) {
      eventRefs.push(
        ws.on("css-change", () => { themeEpoch += 1; pruneDisconnected(); for (const hm of [...heatmaps]) hm.refresh(false); }),
        ws.on("layout-change", () => pruneDisconnected()),
        ws.on("active-leaf-change", () => pruneDisconnected()),
        ws.on("window-open" as never, ((win: { doc?: Document }, opened?: Window) => { const d = win?.doc ?? opened?.document; if (d && active && !unloaded) markBody(d); }) as never),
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
      if (unloaded || !active || gen !== cycle) return;
      for (const ev of ["create", "delete", "rename"] as const) { const ref = app.vault?.on?.(ev as never, ((file: TAbstractFile) => { if (Array.isArray((file as TFolder)?.children)) redrawFolderMaps(); }) as never); if (ref) vaultRefs.push(ref); }
      if (folderMaps.size) redrawFolderMaps();
    });
    if (releasedHandles.size) {
      for (const h of [...releasedHandles]) h.reattach();
      app.workspace?.trigger?.("post-processor-change");
    }
  }

  function teardown(permanent: boolean): void {
    const wasActive = active;
    if (!wasActive && !permanent) return;
    active = false; cycle += 1; sawMermaid = false; startingModule = null; pendingDiagnostics.length = 0;
    fullViewHandler = null; copyFeedback = null; redrawFolderMaps.cancel?.();
    for (const ref of eventRefs.splice(0)) app.workspace?.offref?.(ref);
    for (const ref of vaultRefs.splice(0)) app.vault?.offref?.(ref);
    const hadPele = Boolean(restorePele);
    stopWatchPele?.(); stopWatchPele = null; restorePele?.(); restorePele = null;
    const origPele = peleOriginal; peleOriginal = null;
    for (const obs of lazyObservers.values()) obs.disconnect();
    for (const obs of domObservers.values()) obs.disconnect();
    lazyObservers.clear(); domObservers.clear(); deferred.clear();
    for (const item of [...heatmaps, ...folderMaps]) item.destroy();
    const hadHandles = mountedHandles.size > 0;
    for (const h of [...mountedHandles]) h.release(origPele, !permanent);
    mountedHandles.clear();
    if (permanent) {
      for (const h of [...releasedHandles]) h.forget();
      releasedHandles.clear();
      listeners.clear();
    }
    svgLru.clear(); checker.clearCache();
    let stripped = false;
    for (const doc of documents()) {
      for (const cls of BODY_CLASSES) doc.body?.classList?.remove(cls);
      for (const tools of doc.body?.querySelectorAll?.(".orbit-diagrams-tools") ?? []) { tools.remove(); stripped = true; }
    }
    if (wasActive && (hadPele || hadHandles || stripped)) app.workspace?.trigger?.("post-processor-change");
  }

  function connect(orbit: DiagramOrbit): () => void {
    if (unloaded) return () => {};
    let disconnected = false;
    wakeModule = () => {
      if (disconnected || unloaded || !active) return null;
      const part = orbit.part(diagramModule.id);
      if (!part.on || part.living) return null;
      return part.start().then(() => undefined, err => {
        if (!(err instanceof Refusal && err.code === "off")) orbit.report(diagramModule.id, err);
      });
    };
    const syncSettings = () => {
      if (disconnected || unloaded) return;
      host.applySettings({
        orbitTheme: orbit.me.setting(diagramOrbitTheme),
        fitWidth: orbit.me.setting(diagramFitWidth),
        fullSizeButton: orbit.me.setting(diagramFullSizeButton),
      });
    };
    let lastOn: boolean | null = null;
    const syncModule = (on: boolean) => {
      if (disconnected || unloaded || lastOn === on) return;
      const hadOff = lastOn === false;
      lastOn = on;
      if (on) {
        if (!active) start();
        syncSettings();
        if (sawMermaid) void ensureModule();
        else if (hadOff) app.workspace?.trigger?.("post-processor-change");
      } else {
        teardown(false);
      }
    };
    syncModule(orbit.me.isOn(diagramModule));
    const stopSettings = orbit.me.settings([diagramOrbitTheme, diagramFitWidth, diagramFullSizeButton], syncSettings);
    const stopModules = orbit.me.modules(parts => {
      const row = parts.find(p => p.of.id === diagramModule.id);
      syncModule(row ? row.state !== "off" : orbit.me.isOn(diagramModule));
    });
    return () => {
      if (disconnected) return;
      disconnected = true;
      stopSettings();
      stopModules();
      wakeModule = null;
    };
  }

  function dispose(): void {
    if (unloaded) return;
    unloaded = true;
    wakeModule = null;
    teardown(true);
  }

  return { host, probe, get settings() { return settings; }, start, connect, dispose };
}
