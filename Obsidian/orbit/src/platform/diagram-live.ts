import { normalizeVaultPath as fallbackVaultPath } from "../shared/path.ts";
import * as obsidian from "obsidian";
import { Component, MarkdownRenderer, debounce, type App } from "obsidian";
import type { DiagramFolderSections } from "../contracts/diagram.ts";
import { findFolderByPath, folderMapMermaid, parseFolderMap, renderFolderMapSvg, type FolderMapLabels, type FolderNode, type FolderVaultLike, type SplitViewLike } from "../shared/diagram/folder-map.ts";
import { buildHeatmapPalette, parseColor, parseHeatmap, PRINT_THEME, renderHeatmapSvg, type HeatmapPalette } from "../shared/diagram/heatmap.ts";
import type { PeleHandle, PeleRenderResult } from "../shared/diagram/pele.ts";
import { type ByteLruCache, hashDiagramKey, isolateSvgIds } from "../shared/diagram/svg.ts";

const normalizeVaultPath = (p: string): string => {
  const fn = (obsidian as { normalizePath?: (s: string) => string }).normalizePath;
  return typeof fn === "function" ? fn(p) : fallbackVaultPath(p);
};
const winOf = (el: Node): Window & typeof globalThis => (el.ownerDocument?.defaultView ?? globalThis) as Window & typeof globalThis;
const roomWidth = (el: HTMLElement): number => { const cs = winOf(el).getComputedStyle?.(el); return Math.max(0, el.clientWidth - (Number.parseFloat(cs?.paddingLeft || "0") || 0) - (Number.parseFloat(cs?.paddingRight || "0") || 0)); };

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

export interface DiagramLiveWords { readonly mapUpper: string; readonly mapMiddle: string; readonly mapAgent: string; readonly mapError: string }
export interface DiagramLiveReport {
  readonly now: () => number;
  readonly diag: (level: "warn" | "perf", event: string, ms?: number, data?: Record<string, unknown>) => void;
  readonly perf: (event: string, t0: number, data?: Record<string, unknown>) => void;
}
export interface DiagramLiveHost {
  readonly app: App;
  readonly cache: ByteLruCache<PeleRenderResult>;
  readonly words: () => DiagramLiveWords;
  readonly isLive: () => boolean;
  readonly report: DiagramLiveReport;
  readonly parseSvgNode: (doc: Document, html: string) => SVGSVGElement | null;
  readonly decorate: (div: HTMLElement) => void;
  readonly syncTools: (div: HTMLElement, hasSvg: boolean) => void;
  readonly tellWrong: (el: HTMLElement, error: unknown, source?: string) => void;
  readonly watchDocument: (doc: Document | null | undefined) => void;
  readonly releaseObservers: (doc?: Document, win?: Window) => void;
  readonly updateMermaid: (el: HTMLElement | null, text: string) => boolean;
  readonly getSplit?: () => SplitViewLike | null;
}

export interface DiagramLive {
  vault(): FolderVaultLike;
  split(): SplitViewLike | null;
  labels(): FolderMapLabels;
  heatmap(el: HTMLElement, source: string, reqHead: boolean, onRender?: (result: PeleRenderResult) => void): PeleHandle;
  mountHeatmap(el: HTMLElement, source: string, signal: AbortSignal): void;
  mountFolderMap(el: HTMLElement, source: string, signal: AbortSignal, getVault: () => FolderVaultLike): void;
  trackedIn(doc: Document): boolean;
  destroyDisconnected(onlyDoc?: Document): void;
  destroyWindow(win: Window): void;
  destroyAll(): void;
  themeChanged(): void;
  redrawAll(): void;
  redrawFolderMaps(): void;
  refreshFolderMaps(): void;
  hasFolderMaps(): boolean;
  setFolderSections(sections: DiagramFolderSections | null): void;
}

export function createLiveDiagrams(host: DiagramLiveHost): DiagramLive {
  const { app, cache, words, isLive, report, parseSvgNode } = host;
  const { now, diag, perf } = report;
  let folderSections: DiagramFolderSections | null = null;
  let themeEpoch = 0, fontEpoch = 0, hmSeq = 0;
  const palettes = new WeakMap<Document, { readonly epoch: number; readonly palette: HeatmapPalette; readonly key: string }>();
  const measurers = new WeakMap<Document, ReturnType<typeof makeCanvasMeasurer>>(), fontsWatched = new WeakSet<Document>();
  const heatmaps = new Set<LiveHeatmap>(), folderMaps = new Set<LiveFolderMap>();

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
      fontsWatched.delete(doc); if (!isLive()) return; fontEpoch += 1; measurers.get(doc)?.clear();
      for (const hm of [...heatmaps]) if (hm.el.ownerDocument === doc) hm.refresh(true);
    }).catch(() => fontsWatched.delete(doc));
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
      if (this.#dead || !isLive() || !this.el.isConnected) return;
      heatmaps.add(this); watchFonts(this.el.ownerDocument); host.watchDocument(this.el.ownerDocument);
      const win = winOf(this.el);
      if (!this.#obs && win.ResizeObserver) { this.#obs = new win.ResizeObserver(es => this.refresh(false, es[es.length - 1]?.contentRect?.width)); this.#obs.observe(this.el); }
    }
    draw(): void {
      if (this.#dead) return;
      const width = roomWidth(this.el) || 640, doc = this.el.ownerDocument, t0 = now(), { palette, key } = paletteFor(this.el);
      const cacheKey = hashDiagramKey(`hm\0${fontEpoch}\0${key}\0${Math.max(200, Math.round(width))}\0${this.source}\0${Number(this.#reqHead)}`);
      const finish = (svg: SVGSVGElement, w: number, h: number) => {
        svg.style.maxWidth = "100%"; svg.style.height = "auto"; this.el.replaceChildren(svg); host.decorate(this.el);
        this.error = undefined; this.#drawn = { width, key };
        this.#onRender?.(this.result = { width: w, height: h, type: "heatmap", mermaidType: "heatmap", links: [], svg: svg.outerHTML });
      };
      const hit = doc.fonts?.status !== "loading" ? cache.get(cacheKey) : undefined, cached = hit?.svg ? parseSvgNode(doc, isolateSvgIds(hit.svg, this.#id)) : null;
      if (cached) return finish(cached, hit?.width ?? width, hit?.height ?? 120);
      try {
        let m = measurers.get(doc); if (!m) measurers.set(doc, m = makeCanvasMeasurer(doc));
        const model = parseHeatmap(this.source, { requireHeader: this.#reqHead }), rendered = renderHeatmapSvg(model, { palette, width: Math.max(200, width), idPrefix: this.#id, measureText: m.measure });
        const node = parseSvgNode(doc, rendered.svg);
        if (!node) throw new Error("Failed to parse heatmap SVG.");
        finish(node, rendered.width, rendered.height);
        if (doc.fonts?.status !== "loading") cache.put(cacheKey, { svg: rendered.svg, width: rendered.width, height: rendered.height, type: "heatmap" }, rendered.svg.length);
        perf("heatmap", t0, { rows: model.rows.length, columns: model.columns.length });
      } catch (err) { diag("warn", "heatmap-error", undefined, { engine: "pele" }); this.error = err; this.#drawn = null; host.tellWrong(this.el, err, this.source); }
    }
    refresh(force = false, measured?: number): void {
      if (this.#dead || !isLive()) return;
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
      host.releaseObservers(this.el.ownerDocument, winOf(this.el));
    }
  }

  const vaultLookup = (): FolderVaultLike => { const root = (app.vault?.getRoot?.() as unknown as FolderNode | null) ?? null; return { name: app.vault?.getName?.() ?? "Vault", root, get: p => { const n = normalizeVaultPath(p); return (app.vault?.getAbstractFileByPath?.(n) as unknown as FolderNode | null) ?? findFolderByPath(root, n); } }; };
  const splitApi = (): SplitViewLike | null => folderSections ?? host.getSplit?.() ?? null;
  const mapLabels = (): FolderMapLabels => { const t = words(); return { upper: t.mapUpper, middle: t.mapMiddle, agent: t.mapAgent }; };

  class LiveFolderMap {
    readonly el: HTMLElement; readonly source: string; readonly #signal: AbortSignal; #onAbort: (() => void) | null = null;
    #text: string | null = null; #drawn: Component | null = null; #ver = 0; #dead = false;
    readonly #getVault: () => FolderVaultLike;
    constructor(el: HTMLElement, source: string, signal: AbortSignal, getVault: () => FolderVaultLike) {
      this.el = el; this.source = source; this.#signal = signal; this.#getVault = getVault;
      if (signal.aborted || !isLive()) { this.#dead = true; return; }
      el.classList.add("orbit-folder-map"); folderMaps.add(this); host.watchDocument(el.ownerDocument);
      this.#onAbort = () => this.destroy();
      signal.addEventListener("abort", this.#onAbort, { once: true }); void this.draw();
    }
    changed(): void { if (this.#dead || !isLive()) return; if (!this.el.isConnected) { this.destroy(); return; } void this.draw(); }
    async draw(): Promise<void> {
      if (this.#dead || !isLive()) return;
      const t0 = now(), vault = this.#getVault(), split = splitApi(), opts = parseFolderMap(this.source), text = folderMapMermaid(vault, opts, split, mapLabels());
      if (text === this.#text) return;
      const ver = ++this.#ver, existing = this.el.querySelector(".mermaid") as HTMLElement | null;
      if (this.#drawn && host.updateMermaid(existing, text)) { this.#text = text; perf("folder-map", t0); return; }
      this.#drawn?.unload(); this.#drawn = null; this.#text = null; this.el.replaceChildren();
      if (typeof MarkdownRenderer?.render === "function") {
        const current = () => !this.#dead && isLive() && ver === this.#ver;
        const body = this.el.ownerDocument.createElement("div"), comp = new Component();
        body.className = "orbit-folder-map-body"; comp.load();
        try {
          await MarkdownRenderer.render(app, `\`\`\`mermaid\n${text}\n\`\`\``, body, "", comp);
          if (!current()) { comp.unload(); return; }
          this.#drawn = comp; this.#text = text; this.el.replaceChildren(body); perf("folder-map", t0); return;
        } catch { comp.unload(); if (!current()) return; }
      }
      const svg = parseSvgNode(this.el.ownerDocument, renderFolderMapSvg(vault, opts, { theme: this.el.ownerDocument.body?.classList?.contains("theme-dark") ? "dark" : "light", split }).svg);
      if (svg) { const frame = this.el.ownerDocument.createElement("div"); frame.className = "orbit-diagrams-frame"; frame.appendChild(svg); this.#text = text; this.el.replaceChildren(frame); host.syncTools(frame, true); perf("folder-map", t0); }
      else { diag("warn", "folder-map-error"); host.tellWrong(this.el, words().mapError); }
    }
    destroy(): void {
      if (this.#dead) return;
      this.#dead = true;
      if (this.#onAbort) this.#signal.removeEventListener("abort", this.#onAbort);
      this.#onAbort = null;
      folderMaps.delete(this); this.#drawn?.unload(); this.#drawn = null;
      host.releaseObservers(this.el.ownerDocument, winOf(this.el));
    }
  }

  const redrawFolderMapsNow = () => { for (const map of [...folderMaps]) map.changed(); };
  const requestFolderRedraw = debounce(() => redrawFolderMapsNow(), 400, true);

  return {
    vault: vaultLookup,
    split: splitApi,
    labels: mapLabels,
    heatmap: (el, source, reqHead, onRender) => new LiveHeatmap(el, source, reqHead, onRender),
    mountHeatmap(el, source, signal) { el.classList.add("orbit-diagrams-frame"); new LiveHeatmap(el, source, false, undefined, signal); },
    mountFolderMap(el, source, signal, getVault) { new LiveFolderMap(el, source, signal, getVault); },
    trackedIn(doc) {
      for (const hm of heatmaps) if (hm.el.ownerDocument === doc) return true;
      for (const fm of folderMaps) if (fm.el.ownerDocument === doc) return true;
      return false;
    },
    destroyDisconnected(onlyDoc) {
      for (const hm of [...heatmaps]) if ((!onlyDoc || hm.el.ownerDocument === onlyDoc) && !hm.el.isConnected) hm.destroy();
      for (const fm of [...folderMaps]) if ((!onlyDoc || fm.el.ownerDocument === onlyDoc) && !fm.el.isConnected) fm.destroy();
    },
    destroyWindow(win) {
      for (const hm of [...heatmaps]) if (winOf(hm.el) === win) hm.destroy();
      for (const fm of [...folderMaps]) if (winOf(fm.el) === win) fm.destroy();
    },
    destroyAll() {
      requestFolderRedraw.cancel?.();
      for (const item of [...heatmaps, ...folderMaps]) item.destroy();
    },
    themeChanged() { themeEpoch += 1; for (const hm of [...heatmaps]) hm.refresh(false); },
    redrawAll() { for (const hm of [...heatmaps]) hm.refresh(true); redrawFolderMapsNow(); },
    redrawFolderMaps: redrawFolderMapsNow,
    refreshFolderMaps() { requestFolderRedraw(); },
    hasFolderMaps: () => folderMaps.size > 0,
    setFolderSections(sections) { folderSections = sections; requestFolderRedraw(); },
  };
}
