import * as obsidian from "obsidian";
import { Notice, setIcon, type App, type EventRef, type TAbstractFile, type TFolder } from "obsidian";
const loadObsidianMermaid = async (): Promise<unknown> => {
  const fn = (obsidian as { loadMermaid?: () => Promise<unknown> }).loadMermaid;
  return typeof fn === "function" ? fn() : null;
};
import { diagramFitWidth, diagramFullSizeButton, diagramModule, diagramOrbitTheme, type DiagramCheckReport, type DiagramHost, type DiagramNoteRead, type DiagramSettings } from "../contracts/diagram.ts";
import type { Clipboard } from "../contracts/services.ts";
import { Refusal, type Language, type Orbit } from "../kernel/index.ts";
import { createDiagramChecker } from "../shared/diagram/check.ts";
import type { FolderNode, FolderVaultLike, SplitViewLike } from "../shared/diagram/folder-map.ts";
import { detectHeatmapSource } from "../shared/diagram/heatmap.ts";
import { isPeleEngine, peleCacheKey, peleErrorDetails, probePele, watchPeleGlobal, wrapPeleGlobal, type PeleEngine, type PeleHandle, type PeleProbe, type PeleRenderResult } from "../shared/diagram/pele.ts";
import { ByteLruCache, isolateSvgIds } from "../shared/diagram/svg.ts";
import { createLiveDiagrams, type DiagramLive } from "./diagram-live.ts";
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
type MountedDiagramHandle = PeleHandle & { refresh(force?: boolean, measured?: number): void };

const winOf = (el: Node): Window & typeof globalThis => (el.ownerDocument?.defaultView ?? globalThis) as Window & typeof globalThis;
const distFromView = (r: DOMRectReadOnly | undefined, h: number) => (!r ? 0 : r.bottom < 0 ? -r.bottom : r.top > h ? r.top - h : 0);
const parseSvgNode = (doc: Document, html: string): SVGSVGElement | null => {
  if (typeof DOMParser === "undefined" || !doc.importNode) return null;
  const n = new DOMParser().parseFromString(html, "text/html").body?.firstElementChild;
  return n ? (doc.importNode(n, true) as unknown as SVGSVGElement) : null;
};

export function createObsidianDiagramAdapter(options: ObsidianDiagramAdapterOptions): ObsidianDiagramRuntime {
  const { app, clipboard, onDiagnostic } = options, globalObj = options.globalObject ?? (globalThis as unknown as Record<string, unknown>);
  const readLanguage = options.language, now = options.now ?? (() => performance.now());
  let settings: DiagramSettings = { orbitTheme: true, fitWidth: true, fullSizeButton: true }, active = false, unloaded = false, startedOnce = false, sawMermaid = false, cycle = 0, shownLang: Language = readLanguage();
  let fullViewHandler: ((svg: SVGSVGElement) => void) | null = null;
  let copyFeedback: ((ok: boolean) => void) | null = null;
  let wakeModule: (() => Promise<void> | null) | null = null, startingModule: Promise<void> | null = null;
  let peleOriginal: PeleEngine | null = null, restorePele: (() => void) | null = null, stopWatchPele: (() => void) | null = null;
  let styleVersion = 0;
  let checkQueue: Promise<DiagramCheckReport> = Promise.resolve({ path: null, engine: "pele", blocks: 0, failed: 0, results: [] });

  const svgLru = new ByteLruCache<PeleRenderResult>();
  const handles = new WeakMap<HTMLElement, ManagedHandle>(), pressable = new WeakSet<HTMLElement>();
  const mountedHandles = new Set<ManagedHandle>(), deferred = new Map<HTMLElement, ManagedHandle>(), lazyObservers = new Map<Window, IntersectionObserver>(), domObservers = new Map<Document, MutationObserver>();
  const eventRefs: EventRef[] = [], vaultRefs: EventRef[] = [];
  const listeners = new Set<(entry: DiagramDiagnostic) => void>(), pendingDiagnostics: DiagramDiagnostic[] = [];
  let live: DiagramLive;

  const words = () => WORDS[shownLang];
  const ensureModule = (): Promise<void> => {
    sawMermaid = true;
    if (unloaded || !active || !wakeModule) return Promise.resolve();
    if (startingModule) return startingModule;
    const started = wakeModule();
    if (!started) return Promise.resolve();
    const run = started.finally(() => {
      if (startingModule !== run) return;
      startingModule = null;
      pendingDiagnostics.length = 0;
    });
    return (startingModule = run);
  };
  const openFull = (svg: SVGSVGElement) => {
    if (unloaded || !active || !settings.fullSizeButton) return;
    if (fullViewHandler) { fullViewHandler(svg); return; }
    if (!wakeModule) return;
    const at = cycle;
    void ensureModule().then(() => { if (at === cycle && settings.fullSizeButton && svg.isConnected) fullViewHandler?.(svg); });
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
    if (live.trackedIn(doc)) return true;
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
    live.destroyDisconnected(onlyDoc);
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

  class ManagedHandle implements PeleHandle {
    readonly el: HTMLElement; #given: Record<string, unknown>; #opts: Record<string, unknown>;
    #inner: MountedDiagramHandle | null = null; #pending: string | undefined; #failure: unknown; #hm = false; #dead = false; #released = false;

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
      if (hm) this.#inner = live.heatmap(this.el, text, true, this.#opts["onRender"] as ((r: PeleRenderResult) => void) | undefined);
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
      if (this.#dead) return;
      if (!off && !this.el.isConnected) { this.destroy(); return; }
      if (opts) { this.#given = opts; this.#opts = this.#wrap(opts); }
      if (!this.#inner) {
        if (off) { this.#nativeMount(text); return; }
        this.#pending = text;
        if (this.#failure !== undefined) { this.#failure = undefined; if (deferrable(this.el)) defer(this); else this.start(); }
        return;
      }
      if ((this.#hm && off) || (!off && Boolean(detectHeatmapSource(text)) !== this.#hm)) { this.#inner.destroy(); if (off) this.#nativeMount(text); else this.#begin(text); return; }
      if (this.#hm) this.#inner.update(text); else { this.#inner.update(text, off ? this.#given : mountOptions(this.#opts)); this.#told(text); }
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
      if (this.#dead) return;
      if (!off && !this.el.isConnected) { this.destroy(); return; }
      if (!off && this.el.isConnected) { mountedHandles.add(this); watchDocument(this.el.ownerDocument); }
      if (!this.#inner) { if (this.#failure === undefined) { if (off && this.#pending !== undefined) this.#nativeMount(this.#pending); else if (!off) defer(this); } return; }
      if (this.#hm) this.#inner.refresh(false); else this.#inner.refresh();
    }
    release(): void {
      const source = this.#inner?.source ?? this.#pending;
      undefer(this);
      mountedHandles.delete(this);
      this.#inner?.destroy();
      this.#inner = null;
      this.el.querySelector(":scope > .orbit-diagrams-tools")?.remove();
      if (!this.el.isConnected || source === undefined) return;
      this.#released = true;
      this.#pending = source;
      if (!this.#hm) {
        try { this.#nativeMount(source); }
        catch (error) { this.#failure = error; diag("warn", "mount-error"); }
      }
    }
    reattach(): void {
      if (!this.#released || this.#dead) return;
      this.#released = false;
      const src = this.source;
      this.#inner?.destroy();
      this.#inner = null;
      this.#pending = src;
      mountedHandles.add(this);
      watchDocument(this.el.ownerDocument);
      if (deferrable(this.el)) defer(this);
      else this.start();
    }
    destroy(): void {
      if (this.#dead) return;
      this.#dead = true;
      undefer(this);
      mountedHandles.delete(this);
      if (handles.get(this.el) === this) handles.delete(this.el);
      this.#inner?.destroy();
      this.#inner = null;
      cleanupObservers(this.el.ownerDocument, winOf(this.el));
    }
  }

  const renderPele = (candidate: PeleEngine, text: string, opts?: Record<string, unknown>): PeleRenderResult => {
    if (unloaded || !active) return candidate.render(text, opts);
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
  const updateMermaid = (el: HTMLElement | null, text: string): boolean => {
    const handle = el ? handles.get(el) : undefined;
    if (!handle) return false;
    try { handle.update(text); return !handle.error; } catch { return false; }
  };
  live = createLiveDiagrams({
    app, cache: svgLru, words: () => WORDS[shownLang], isLive: () => !unloaded && active, report: { now, diag, perf },
    parseSvgNode, decorate, syncTools, tellWrong, watchDocument, releaseObservers: cleanupObservers, updateMermaid,
    ...(options.getSplit ? { getSplit: options.getSplit } : {}),
  });
  const filterFolderNode = (node: FolderNode, allow: (path: string) => boolean): FolderNode => ({
    name: node.name,
    path: node.path,
    ...(node.children ? { children: node.children.filter(c => !Array.isArray(c.children) || allow(c.path)).map(c => Array.isArray(c.children) ? filterFolderNode(c, allow) : c) } : {}),
  });
  const filteredVault = (canSee: { readonly list: (path: string) => boolean; readonly get: (path: string) => boolean }): FolderVaultLike => {
    const base = live.vault();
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
    getVault: live.vault, getSplit: live.split, getLabels: live.labels, loadPele,
    mountOptions: () => mountOptions({}), styleVersion: () => styleVersion, themeOn: () => settings.orbitTheme, isUnloaded: () => unloaded,
  });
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
        live.redrawFolderMaps();
      }
      return true;
    },
    setFolderSections(sections) {
      live.setFolderSections(sections);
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
      for (const entry of pendingDiagnostics.splice(0)) listener(entry);
      return () => { listeners.delete(listener); };
    },
    copySvg(svg) {
      return copyDiagram(svg, false);
    },
    exportSvgPng(svg) {
      return exportDiagramPng(svg);
    },
    refreshFolderMaps() {
      live.refreshFolderMaps();
    },
    redrawAll(all = false) {
      if (unloaded || !active) return;
      styleVersion += 1; pruneDisconnected(); refreshAllTools();
      for (const h of [...mountedHandles]) h.restyle();
      live.redrawAll();
      if (all) app.workspace?.trigger?.("post-processor-change");
    },
    check(target: string, readNote: (path: string) => Promise<DiagramNoteRead>, canSeeFolder?: { readonly list: (path: string) => boolean; readonly get: (path: string) => boolean }): Promise<DiagramCheckReport> {
      const run = () => checker.check(target, { readNote, ...(canSeeFolder ? { getVault: () => filteredVault(canSeeFolder) } : {}) });
      return (checkQueue = checkQueue.then(run, run));
    },
    mountHeatmap(el, source, signal) { if (signal.aborted || unloaded || !active) return; pruneDisconnected(el.ownerDocument); live.mountHeatmap(el, source, signal); },
    mountFolderMap(el, source, signal) { if (signal.aborted || unloaded || !active) return; pruneDisconnected(el.ownerDocument); live.mountFolderMap(el, source, signal); },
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
        ws.on("css-change", () => { pruneDisconnected(); live.themeChanged(); }),
        ws.on("layout-change", () => pruneDisconnected()),
        ws.on("active-leaf-change", () => pruneDisconnected()),
        ws.on("window-open" as never, ((win: { doc?: Document }, opened?: Window) => { const d = win?.doc ?? opened?.document; if (d && active && !unloaded) markBody(d); }) as never),
        ws.on("window-close" as never, ((win: { win?: Window }, closed?: Window) => {
          const w = win?.win ?? closed;
          if (!w) return;
          for (const h of [...mountedHandles]) if (winOf(h.el) === w) h.destroy();
          live.destroyWindow(w);
          lazyObservers.get(w)?.disconnect(); lazyObservers.delete(w);
          const d = w.document;
          if (d) { domObservers.get(d)?.disconnect(); domObservers.delete(d); }
        }) as never),
      );
    }
    ws?.onLayoutReady?.(() => {
      if (unloaded || !active || gen !== cycle) return;
      for (const ev of ["create", "delete", "rename"] as const) { const ref = app.vault?.on?.(ev as never, ((file: TAbstractFile) => { if (Array.isArray((file as TFolder)?.children)) live.refreshFolderMaps(); }) as never); if (ref) vaultRefs.push(ref); }
      if (live.hasFolderMaps()) live.refreshFolderMaps();
    });
    if (gen > 1) {
      for (const doc of documents()) for (const el of doc.querySelectorAll<HTMLElement>(".mermaid")) handles.get(el)?.reattach();
      ws?.trigger?.("post-processor-change");
    }
  }

  function teardown(permanent: boolean): void {
    const wasActive = active;
    if (!wasActive && !permanent) return;
    active = false; cycle += 1; sawMermaid = false; startingModule = null; pendingDiagnostics.length = 0;
    fullViewHandler = null; copyFeedback = null;
    for (const ref of eventRefs.splice(0)) app.workspace?.offref?.(ref);
    for (const ref of vaultRefs.splice(0)) app.vault?.offref?.(ref);
    const hadPele = Boolean(restorePele);
    stopWatchPele?.(); stopWatchPele = null; restorePele?.(); restorePele = null;
    for (const obs of lazyObservers.values()) obs.disconnect();
    for (const obs of domObservers.values()) obs.disconnect();
    lazyObservers.clear(); domObservers.clear(); deferred.clear();
    live.destroyAll();
    const hadHandles = mountedHandles.size > 0;
    for (const h of [...mountedHandles]) h.release();
    peleOriginal = null;
    if (permanent) listeners.clear();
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
      lastOn = on;
      if (on) {
        if (!active) start();
        syncSettings();
        if (sawMermaid) void ensureModule();
      } else {
        teardown(false);
      }
    };
    syncModule(orbit.me.isOn(diagramModule));
    const stopSettings = orbit.me.settings([diagramOrbitTheme, diagramFitWidth, diagramFullSizeButton], syncSettings);
    const stopModules = orbit.me.modules(() => syncModule(orbit.me.isOn(diagramModule)));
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
