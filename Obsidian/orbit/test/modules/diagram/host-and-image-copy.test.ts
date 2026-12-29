import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, describe, test } from "node:test";
import type { App } from "obsidian";
import type { Clipboard } from "../../../src/contracts/services.ts";
import type { Language } from "../../../src/kernel/index.ts";
import type { PeleEngine } from "../../../src/shared/diagram/pele.ts";
import {
  copySvgElementAsPng,
  patchImageCopyMenu,
  svgElementToPngBytes,
  type ImageFileLike,
  type MenuLike,
} from "../../../src/platform/services/image-copy.ts";

class FakeEl {
  tagName: string;
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  ownerDocument: FakeDoc;
  attrs = new Map<string, string>();
  listeners = new Map<string, ((e: any) => void)[]>();
  style: Record<string, string> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  classList: {
    set: Set<string>;
    add(...c: string[]): void;
    remove(...c: string[]): void;
    toggle(c: string, on?: boolean): void;
    contains(c: string): boolean;
  };
  textContent = "";
  clientWidth = 640;
  clientHeight = 300;
  type = "";
  rect = { left: 0, top: 0, bottom: 100, right: 640, width: 640, height: 300 };

  constructor(tag: string, doc: FakeDoc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    const cls = new Set<string>();
    this.classList = {
      set: cls,
      add: (...cs) => cs.forEach(c => c.split(/\s+/).filter(Boolean).forEach(x => cls.add(x))),
      remove: (...cs) => cs.forEach(c => cls.delete(c)),
      toggle: (c, on) => { if (on === undefined) { if (cls.has(c)) cls.delete(c); else cls.add(c); } else if (on) cls.add(c); else cls.delete(c); },
      contains: c => cls.has(c),
    };
    const st: Record<string, string> = {};
    this.style = Object.assign(st, {
      setProperty(k: string, v: string) { st[k] = v; },
      removeProperty(k: string) { delete st[k]; },
    });
  }
  get className() { return [...this.classList.set].join(" "); }
  set className(v: string) { this.classList.set.clear(); this.classList.add(v); }
  get isConnected(): boolean { let p: FakeEl | null = this; while (p) { if (p === this.ownerDocument.body) return true; p = p.parentNode; } return false; }
  get firstElementChild(): FakeEl | null { return this.children[0] ?? null; }
  get outerHTML(): string {
    const a = [...this.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join("");
    const c = this.className ? ` class="${this.className}"` : "";
    const tag = this.tagName.toLowerCase();
    return `<${tag}${c}${a}>${this.children.map(ch => ch.outerHTML).join("") || this.textContent}</${tag}>`;
  }
  addClass(c: string) { this.classList.add(c); }
  removeClass(c: string) { this.classList.remove(c); }
  appendChild<T extends FakeEl>(child: T): T { child.parentNode = this; this.children.push(child); return child; }
  remove() { if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); this.parentNode = null; } }
  replaceChildren(...nodes: FakeEl[]) { for (const c of this.children) c.parentNode = null; this.children = []; for (const n of nodes) this.appendChild(n); }
  empty() { this.replaceChildren(); }
  setAttribute(k: string, v: string) { if (k === "class") this.className = v; else this.attrs.set(k, v); }
  getAttribute(k: string) { return k === "class" ? this.className : (this.attrs.get(k) ?? null); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  addEventListener(ev: string, fn: (e: any) => void) { const list = this.listeners.get(ev) ?? []; list.push(fn); this.listeners.set(ev, list); }
  dispatch(ev: string, payload: Record<string, unknown> = {}) {
    const e = { preventDefault() {}, stopPropagation() {}, ...payload };
    for (const fn of this.listeners.get(ev) ?? []) fn(e);
  }
  getBoundingClientRect() { return this.rect; }
  createDiv(o?: { cls?: string }) { const d = this.ownerDocument.createElement("div"); if (o?.cls) d.className = o.cls; return this.appendChild(d); }
  createEl(tag: string, o?: { cls?: string; attr?: Record<string, string> }) {
    const e = this.ownerDocument.createElement(tag);
    if (o?.cls) e.className = o.cls;
    for (const [k, v] of Object.entries(o?.attr ?? {})) e.setAttribute(k, v);
    return this.appendChild(e);
  }
  cloneNode(): FakeEl {
    const copy = new FakeEl(this.tagName, this.ownerDocument);
    copy.className = this.className;
    copy.textContent = this.textContent;
    for (const [k, v] of this.attrs) copy.attrs.set(k, v);
    for (const ch of this.children) copy.appendChild(ch.cloneNode());
    return copy;
  }
  matches(sel: string): boolean {
    for (const part of sel.split(",").map(s => s.trim())) {
      if (!part) continue;
      const chain = part.split(/\s+/);
      const last = chain[chain.length - 1]!;
      const matchSingle = (el: FakeEl, token: string): boolean => {
        const attrM = /\[([a-z-]+)="([^"]+)"\]/i.exec(token);
        if (attrM && el.getAttribute(attrM[1]!) !== attrM[2]!) return false;
        const stripped = token.replace(/\[[^\]]+\]/g, "");
        const [tagPart, ...classes] = stripped.split(".");
        if (tagPart && el.tagName.toLowerCase() !== tagPart.toLowerCase()) return false;
        return classes.every(c => !c || el.classList.contains(c));
      };
      if (!matchSingle(this, last)) continue;
      if (chain.length === 1) return true;
      let cur = this.parentNode, ok = false;
      while (cur) { if (matchSingle(cur, chain[0]!)) { ok = true; break; } cur = cur.parentNode; }
      if (ok) return true;
    }
    return false;
  }
  contains(node: FakeEl | null): boolean { for (let at = node; at; at = at.parentNode) if (at === this) return true; return false; }
  closest(sel: string): FakeEl | null { let cur: FakeEl | null = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parentNode; } return null; }
  querySelector(sel: string): FakeEl | null { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    if (sel.startsWith(":scope > ")) {
      const sub = sel.slice(":scope > ".length);
      for (const ch of this.children) if (ch.matches(sub)) out.push(ch);
      return out;
    }
    const walk = (el: FakeEl) => { for (const ch of el.children) { if (ch.matches(sel)) out.push(ch); walk(ch); } };
    walk(this);
    return out;
  }
}

class FakeDoc {
  body: FakeEl;
  defaultView: any;
  fonts: { status: string; ready: Promise<void> };
  resolveFonts!: () => void;
  constructor() {
    this.body = new FakeEl("body", this);
    const ready = new Promise<void>(r => { this.resolveFonts = r; });
    this.fonts = { status: "loaded", ready };
  }
  createElement(tag: string): any {
    const el = new FakeEl(tag, this);
    if (tag === "canvas") {
      (el as any).width = 0; (el as any).height = 0;
      (el as any).getContext = () => ({ font: "", fillStyle: "", fillRect() {}, drawImage() {}, measureText: (t: string) => ({ width: t.length * 7 }) });
      (el as any).toBlob = (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" }));
    }
    return el;
  }
  importNode(node: FakeEl): FakeEl {
    const copy = node.cloneNode();
    const rebind = (el: FakeEl) => { el.ownerDocument = this; for (const c of el.children) rebind(c); };
    rebind(copy);
    return copy;
  }
}

const openedModals: any[] = [];
let mermaidLoadCalls = 0;
let markdownRenderHandler: ((app: any, md: string, el: any, src: string, comp: any) => Promise<void>) | null = null;
const notices: string[] = [];

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "mock:obsidian-diagram-test", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url !== "mock:obsidian-diagram-test") return next(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export class Component { unloaded = false; load() {} unload() { this.unloaded = true; } }
        export class Modal {
          app; modalEl; contentEl; scope; closed = false;
          constructor(app) {
            this.app = app;
            const doc = globalThis.__testDoc;
            this.modalEl = doc.createElement("div");
            this.contentEl = doc.createElement("div");
            this.modalEl.appendChild(this.contentEl);
            this.scope = { keys: [], register(mods, key, fn) { this.keys.push({ mods, key, fn }); } };
          }
          open() { globalThis.__onModalOpen?.(this); this.onOpen(); }
          close() { if (!this.closed) { this.closed = true; this.onClose(); } }
          onOpen() {}
          onClose() {}
        }
        export class Notice { constructor(msg) { globalThis.__notices?.push(String(msg)); } }
        export const MarkdownRenderer = { render: (...args) => globalThis.__mdRender?.(...args) };
        export const loadMermaid = async () => { globalThis.__onLoadMermaid?.(); };
        export const normalizePath = p => String(p || "").replace(/^\\/+|\\/+$/g, "");
        export const setIcon = (el, icon) => el.setAttribute("data-icon", icon);
        export const debounce = (fn) => { const d = (...a) => fn(...a); d.cancel = () => {}; return d; };
      `,
    };
  },
});

const { createObsidianDiagramAdapter } = await import("../../../src/platform/diagram-adapter.ts");

describe("host image-copy repair and Obsidian diagram adapter runtime", () => {
  test("image-copy patches convertible image formats, ignores PNG/JPG/MD, and rasterizes SVG & files to PNG clipboard", { tags: ["diagram.copy-any-image", "diagram.copy-image"] }, async () => {
    const doc = new FakeDoc();
    const createdCanvases: { width: number; height: number }[] = [];
    const origCreate = doc.createElement.bind(doc);
    doc.createElement = (tag: string) => {
      const el = origCreate(tag);
      if (tag === "canvas") createdCanvases.push(el);
      return el;
    };
    const written: Uint8Array[] = [];
    const clipboard: Clipboard = {
      async write(data) { if (data.picture) written.push(data.picture); },
    };
    const win: any = {
      devicePixelRatio: 2,
      URL: { createObjectURL: () => "blob:mock", revokeObjectURL() {} },
      Image: class { onload: (() => void) | null = null; naturalWidth = 120; naturalHeight = 80; set src(_: string) { queueMicrotask(() => this.onload?.()); } },
      XMLSerializer: class { serializeToString(n: FakeEl) { return n.outerHTML; } },
      getComputedStyle: () => ({ getPropertyValue: () => "", backgroundColor: "rgb(255, 255, 255)" }),
    };
    doc.defaultView = win;

    let patchedHandler: (() => void) | null = null;
    const menu: MenuLike = {
      items: [{ section: "image", icon: "lucide-copy", onClick(fn) { patchedHandler = fn; } }],
    };
    for (const ext of ["png", "jpg", "jpeg", "md", ""]) {
      assert.equal(patchImageCopyMenu(menu, { extension: ext }), false, `must ignore .${ext}`);
    }
    for (const ext of ["svg", "webp", "gif", "avif", "bmp", "tiff", "tif"]) {
      assert.equal(patchImageCopyMenu(menu, { extension: ext }), true, `must patch .${ext}`);
    }

    const svgBytes = new TextEncoder().encode('<svg viewBox="0 0 120 80"><rect width="120" height="80"/></svg>');
    const svgFile: ImageFileLike = { extension: "svg", vault: { readBinary: async () => svgBytes.buffer } };
    let copied = 0;
    let doneResolve!: () => void;
    const done = new Promise<void>(r => { doneResolve = r; });
    assert.equal(patchImageCopyMenu(menu, svgFile, { doc: doc as any, win, clipboard, onCopied: () => { copied += 1; doneResolve(); } }), true);
    assert.ok(patchedHandler);
    (patchedHandler as () => void)();
    await done;
    assert.equal(copied, 1);
    assert.equal(written.length, 1);
    assert.deepEqual([...written[0]!.slice(0, 4)], [137, 80, 78, 71]);

    const svgEl = doc.createElement("svg") as FakeEl;
    svgEl.setAttribute("viewBox", "0 0 200 100");
    svgEl.setAttribute("width", "200");
    svgEl.setAttribute("height", "100");
    assert.equal(await copySvgElementAsPng(svgEl as any, { doc: doc as any, win, clipboard }), true);
    assert.equal(written.length, 2);

    const hugeSvg = doc.createElement("svg") as FakeEl;
    hugeSvg.setAttribute("viewBox", "0 0 10000 10000");
    hugeSvg.setAttribute("width", "10000");
    hugeSvg.setAttribute("height", "10000");
    const hugePng = await svgElementToPngBytes(hugeSvg as any, { doc: doc as any, win, scale: 3 });
    assert.deepEqual([...hugePng.slice(0, 4)], [137, 80, 78, 71]);
    const lastCanvas = createdCanvases.at(-1)!;
    assert.ok(lastCanvas.width <= 4096 && lastCanvas.height <= 4096, "oversized SVG must clamp raster scale within 4096 px");
  });

  test("diagram adapter manages Pele lazy wrap/restore, deferred nearest-first mounts, buttons, FullViewModal, LiveHeatmap, LiveFolderMap, language, and diagnostics", { tags: ["diagram.pele", "diagram.lazy", "diagram.buttons", "diagram.full-view", "diagram.fit", "diagram.heatmap", "diagram.folders", "diagram.language", "diagram.diagnostics", "diagram.settings", "diagram.no-trace"] }, async () => {
    const doc = new FakeDoc();
    const ioInstances: { cb: (entries: any[]) => void; opts: any; observed: Set<any>; disconnected: boolean }[] = [];
    const roInstances: { cb: (entries: any[]) => void; observed: Set<any>; disconnected: boolean }[] = [];
    const win: any = {
      innerHeight: 800,
      devicePixelRatio: 2,
      getComputedStyle: () => ({ color: "#222222", fontFamily: "sans-serif", paddingLeft: "0", paddingRight: "0", backgroundColor: "#ffffff", getPropertyValue: () => "" }),
      requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
      cancelAnimationFrame() {},
      IntersectionObserver: class {
        inst: any;
        constructor(cb: any, opts: any) { this.inst = { cb, opts, observed: new Set(), disconnected: false }; ioInstances.push(this.inst); }
        observe(el: any) { this.inst.observed.add(el); }
        unobserve(el: any) { this.inst.observed.delete(el); }
        disconnect() { this.inst.disconnected = true; this.inst.observed.clear(); }
      },
      ResizeObserver: class {
        inst: any;
        constructor(cb: any) { this.inst = { cb, observed: new Set(), disconnected: false }; roInstances.push(this.inst); }
        observe(el: any) { this.inst.observed.add(el); }
        disconnect() { this.inst.disconnected = true; this.inst.observed.clear(); }
      },
      URL: { createObjectURL: () => "blob:mock", revokeObjectURL() {} },
      Image: class { onload: (() => void) | null = null; naturalWidth = 300; naturalHeight = 200; set src(_: string) { queueMicrotask(() => this.onload?.()); } },
      XMLSerializer: class { serializeToString(n: FakeEl) { return n.outerHTML; } },
    };
    doc.defaultView = win;

    const origDOMParser = globalThis.DOMParser;
    const origDocument = globalThis.document;
    (globalThis as any).__testDoc = doc;
    (globalThis as any).__notices = notices;
    (globalThis as any).__onLoadMermaid = () => { mermaidLoadCalls += 1; };
    (globalThis as any).__onModalOpen = (m: any) => openedModals.push(m);
    (globalThis as any).document = doc;
    (globalThis as any).DOMParser = class {
      parseFromString(html: string) {
        const root = doc.createElement("div") as FakeEl;
        const svg = doc.createElement("svg") as FakeEl;
        const idM = /\bid="([^"]+)"/.exec(html), vbM = /\bviewBox="([^"]+)"/.exec(html);
        if (idM) svg.setAttribute("id", idM[1]!);
        if (vbM) svg.setAttribute("viewBox", vbM[1]!);
        svg.textContent = html;
        root.appendChild(svg);
        return { body: root };
      }
    };

    try {
      const wsHandlers = new Map<string, ((...a: any[]) => void)[]>();
      const vaultHandlers = new Map<string, ((...a: any[]) => void)[]>();
      let layoutReadyCb: (() => void) | null = null;
      const folderTree: any = { path: "", name: "", children: [{ path: "Product", name: "Product", children: [] }, { path: "Memory", name: "Memory", children: [] }] };
      const diagnostics: any[] = [];
      let lang: Language = "zh";
      let retiredSplitReads = 0;
      const app: any = {
        plugins: {
          plugins: new Proxy({}, {
            get(_target, prop) {
              if (prop === "orbit-split-explorer") { retiredSplitReads += 1; return { api: { sectionOf: () => "agent" } }; }
              return undefined;
            },
          }),
        },
        orbitDiagnostics: { version: 1, push() { throw new Error("sink exploded"); } },
        vault: {
          getName: () => "Vault",
          getRoot: () => folderTree,
          getAbstractFileByPath: (p: string) => (folderTree.children.find((c: any) => c.path === p) ?? null),
          on: (ev: string, fn: any) => { const list = vaultHandlers.get(ev) ?? []; list.push(fn); vaultHandlers.set(ev, list); return { ev, fn }; },
          offref: (ref: any) => { const list = vaultHandlers.get(ref.ev); if (list) list.splice(list.indexOf(ref.fn), 1); },
        },
        workspace: {
          on: (ev: string, fn: any) => { const list = wsHandlers.get(ev) ?? []; list.push(fn); wsHandlers.set(ev, list); return { ev, fn }; },
          offref: (ref: any) => { const list = wsHandlers.get(ref.ev); if (list) list.splice(list.indexOf(ref.fn), 1); },
          onLayoutReady: (fn: () => void) => { layoutReadyCb = fn; },
          trigger() {},
          iterateAllLeaves: (each: (leaf: object) => void) => { each({ view: { containerEl: doc.body } }); },
        },
      };

      const globalObj: Record<string, unknown> = {};
      mermaidLoadCalls = 0;
      const runtime = createObsidianDiagramAdapter({
        app: app as App,
        getLanguage: () => lang,
        onDiagnostic: e => diagnostics.push(e),
        globalObject: globalObj,
        cssText: ".pele {}",
      });
      assert.equal(runtime.probe.stylesDegraded, true);
      runtime.start();
      assert.equal(mermaidLoadCalls, 0);
      assert.ok(diagnostics.some(d => d.event === "diagrams.pele-styles-degraded"));
      assert.equal(doc.body.classList.contains("orbit-diagrams"), true);
      assert.equal(doc.body.classList.contains("orbit-diagrams-theme"), true);

      const mountOrder: string[] = [];
      const updatedSources: string[] = [];
      const basePele: PeleEngine = {
        mount(el: any, text: string, opts?: Record<string, unknown>) {
          mountOrder.push(text);
          if (text === "BOOM") throw new Error("Pele mount failure");
          const svg = doc.createElement("svg") as FakeEl;
          svg.setAttribute("id", "diag-1");
          svg.setAttribute("viewBox", "-40 -20 300 200");
          el.replaceChildren(svg);
          const res = { svg: svg.outerHTML, width: 300, height: 200, type: "flowchart" };
          (opts?.["onRender"] as ((r: any) => void) | undefined)?.(res);
          return {
            source: text,
            result: res,
            update(next: string) { updatedSources.push(next); },
            refresh() {},
            destroy() {},
          };
        },
        render(text: string) { return { svg: `<svg id="r1">${text}</svg>`, width: 200, height: 100, type: "flowchart" }; },
      };

      globalObj["pele"] = basePele;
      const wrappedPele = globalObj["pele"] as PeleEngine;
      assert.notEqual(wrappedPele, basePele);

      const pane = doc.body.createDiv({ cls: "workspace-leaf-content" }).createDiv({ cls: "markdown-preview-view" });
      const farEl = pane.createDiv({ cls: "mermaid" });
      const nearEl = pane.createDiv({ cls: "mermaid" });
      const badEl = pane.createDiv({ cls: "mermaid" });
      wrappedPele.mount(farEl, "flowchart LR\nFAR-->1", {});
      wrappedPele.mount(nearEl, "flowchart LR\nNEAR-->1", {});
      wrappedPele.mount(badEl, "BOOM", {});
      assert.equal(mountOrder.length, 0);
      assert.equal(ioInstances[0]?.opts.rootMargin, "300px 0px");

      ioInstances[0]!.cb([
        { target: farEl, isIntersecting: true, boundingClientRect: { top: 1050, bottom: 1150 } },
        { target: badEl, isIntersecting: true, boundingClientRect: { top: 820, bottom: 880 } },
        { target: nearEl, isIntersecting: true, boundingClientRect: { top: 100, bottom: 200 } },
      ]);
      assert.deepEqual(mountOrder, ["flowchart LR\nNEAR-->1", "BOOM", "flowchart LR\nFAR-->1"]);
      assert.equal(badEl.querySelector(".pele-error")?.querySelector(".orbit-diagrams-reason")?.textContent, "Pele mount failure");
      assert.ok(badEl.querySelector(".orbit-diagrams-wrong")?.outerHTML.includes("示意图没有画出来。"), "what went wrong is said in the language of the person");
      assert.ok(diagnostics.some(d => d.event === "diagrams.mount-error"));

      const printDoc = new FakeDoc();
      printDoc.defaultView = win;
      const printed = printDoc.body.createDiv({ cls: "workspace-leaf-content" }).createDiv({ cls: "markdown-preview-view" }).createDiv({ cls: "mermaid" });
      wrappedPele.mount(printed, "flowchart LR\nPRINT-->1", {});
      assert.equal(mountOrder.at(-1), "flowchart LR\nPRINT-->1", "nobody scrolls in the window of a print, so a picture there never waits to be seen");

      const copyBtn = nearEl.querySelector('[data-action="copy"]');
      const fullBtn = nearEl.querySelector('[data-action="full"]');
      assert.equal(copyBtn?.getAttribute("aria-label"), "复制图片");
      assert.equal(fullBtn?.getAttribute("aria-label"), "全尺寸查看");

      assert.equal(wsHandlers.has("orbit-split-view:changed"), false, "must not listen to dead orbit-split-view:changed");
      assert.equal(wsHandlers.has("orbit-language:changed"), false, "must not listen to dead orbit-language:changed");
      assert.equal(wsHandlers.has("orbit-personal:loaded"), false, "must not listen to dead orbit-personal:loaded");

      lang = "en";
      assert.equal(runtime.host.followLanguage("en"), true);
      assert.equal(copyBtn?.getAttribute("aria-label"), "Copy image");
      assert.equal(fullBtn?.getAttribute("aria-label"), "Full size");

      openedModals.length = 0;
      const fullViewOpened: any[] = [];
      runtime.host.setFullViewHandler?.(svg => fullViewOpened.push(svg));
      fullBtn?.dispatch("click");
      assert.equal(openedModals.length, 0, "must not open Obsidian Modal");
      assert.equal(fullViewOpened.length, 1);
      assert.equal(fullViewOpened[0].getAttribute("viewBox"), "-40 -20 300 200");
      const picture = nearEl.querySelector("svg")!, press = (to: { x: number; y: number }, more: object = {}) => {
        nearEl.dispatch("pointerdown", { clientX: 10, clientY: 10 });
        nearEl.dispatch("click", { target: picture, clientX: to.x, clientY: to.y, button: 0, defaultPrevented: false, ...more });
      };
      press({ x: 11, y: 10 });
      assert.equal(fullViewOpened.length, 2, "a press on the picture itself shows it large");
      press({ x: 60, y: 10 });
      press({ x: 10, y: 10 }, { defaultPrevented: true });
      press({ x: 10, y: 10 }, { target: nearEl });
      assert.equal(fullViewOpened.length, 2, "dragging, a link and the ground beside the picture do not");
      const exportedPng = await runtime.host.exportSvgPng?.(fullViewOpened[0]);
      assert.ok(exportedPng && exportedPng.length > 4);
      assert.deepEqual([...exportedPng.slice(0, 4)], [137, 80, 78, 71]);

      runtime.host.applySettings({ orbitTheme: true, fitWidth: true, fullSizeButton: false });
      assert.ok(updatedSources.splice(0).length > 0, "without the large view the pictures are drawn again, with the zoom of Obsidian");
      assert.equal(nearEl.querySelector('[data-action="full"]'), null);
      assert.ok(nearEl.querySelector('[data-action="copy"]'));

      const hmEl = pane.createDiv();
      hmEl.clientWidth = 400;
      const hmCtrl = new AbortController();
      runtime.host.mountHeatmap(hmEl, "columns [C1, C2, C3, C4, C5, C6, C7, C8]\nrow Team Alpha [1, 2, 3, 4, 5, 6, 7, 8]", hmCtrl.signal);
      const firstHmNode = hmEl.querySelector("svg");
      const firstHmSvg = firstHmNode?.textContent ?? "";
      assert.ok(firstHmSvg.includes("orbit-diagrams-heat"));
      roInstances[roInstances.length - 1]!.cb([{ contentRect: { width: 415 } }]);
      assert.equal(hmEl.querySelector("svg"), firstHmNode);
      hmEl.clientWidth = 700;
      roInstances[roInstances.length - 1]!.cb([{ contentRect: { width: 700 } }]);
      assert.notEqual(hmEl.querySelector("svg"), firstHmNode);
      assert.notEqual(hmEl.querySelector("svg")?.textContent, firstHmSvg);

      (globalThis as any).__mdRender = async (_a: any, md: string, body: FakeEl) => {
        const m = body.createDiv({ cls: "mermaid" });
        const inner = md.replace(/^```mermaid\n|\n```$/g, "");
        wrappedPele.mount(m, inner, {});
      };
      const fmEl = pane.createDiv();
      const fmCtrl = new AbortController();
      runtime.host.mountFolderMap(fmEl, "depth: 2", fmCtrl.signal);
      await new Promise(r => setImmediate(r));
      assert.ok(fmEl.querySelector(".mermaid"));
      (layoutReadyCb as (() => void) | null)?.();
      for (const fn of vaultHandlers.get("create") ?? []) fn({ path: "note.md" });
      assert.equal(updatedSources.length, 0);
      folderTree.children.push({ path: "Design", name: "Design", children: [] });
      for (const fn of vaultHandlers.get("create") ?? []) fn({ path: "Design", name: "Design", children: [] });
      await new Promise(r => setImmediate(r));
      assert.equal(updatedSources.length, 1);
      assert.match(updatedSources[0]!, /Design/);
      assert.equal(retiredSplitReads, 0, "must never query retired orbit-split-explorer plugin");

      const origNow = performance.now;
      let tick = 1000;
      performance.now = () => (tick += 150);
      try {
        wrappedPele.mount(doc.body.createDiv({ cls: "hover-popover" }).createDiv({ cls: "mermaid" }), "flowchart LR\nSLOW-->1", {});
      } finally { performance.now = origNow; }
      assert.ok(diagnostics.some(d => d.level === "perf" && d.event === "diagrams.mount" && d.ms >= 100));

      runtime.dispose();
      assert.equal(globalObj["pele"], basePele);
      assert.equal(doc.body.classList.contains("orbit-diagrams"), false);
      assert.equal(ioInstances.every(i => i.disconnected), true);
      hmCtrl.abort();
      fmCtrl.abort();
    } finally {
      (globalThis as any).DOMParser = origDOMParser;
      (globalThis as any).document = origDocument;
      delete (globalThis as any).__testDoc;
      delete (globalThis as any).__mdRender;
      delete (globalThis as any).__notices;
      delete (globalThis as any).__onLoadMermaid;
      delete (globalThis as any).__onModalOpen;
    }
  });

  test("opening and closing a note with heatmaps 50 times leaves zero observers or handles behind", { tags: ["diagram.heatmap", "diagram.lazy", "diagram.no-trace"] }, async () => {
    const runCycles = async (withMutationObserver: boolean) => {
      const doc = new FakeDoc();
      const ioInstances: { cb: (entries: any[]) => void; observed: Set<any>; disconnected: boolean }[] = [];
      const roInstances: { cb: (entries: any[]) => void; observed: Set<any>; disconnected: boolean }[] = [];
      const moInstances: { cb: (records: any[]) => void; target: any; disconnected: boolean }[] = [];
      const win: any = {
        innerHeight: 800,
        devicePixelRatio: 1,
        getComputedStyle: () => ({ color: "#222222", fontFamily: "sans-serif", paddingLeft: "0", paddingRight: "0", backgroundColor: "#ffffff", getPropertyValue: () => "" }),
        IntersectionObserver: class {
          inst: any;
          constructor(cb: any) { this.inst = { cb, observed: new Set(), disconnected: false }; ioInstances.push(this.inst); }
          observe(el: any) { this.inst.observed.add(el); }
          unobserve(el: any) { this.inst.observed.delete(el); }
          disconnect() { this.inst.disconnected = true; this.inst.observed.clear(); }
        },
        ResizeObserver: class {
          inst: any;
          constructor(cb: any) { this.inst = { cb, observed: new Set(), disconnected: false }; roInstances.push(this.inst); }
          observe(el: any) { this.inst.observed.add(el); }
          disconnect() { this.inst.disconnected = true; this.inst.observed.clear(); }
        },
        ...(withMutationObserver ? {
          MutationObserver: class {
            inst: any;
            constructor(cb: any) { this.inst = { cb, target: null, disconnected: false }; moInstances.push(this.inst); }
            observe(target: any) { this.inst.target = target; }
            disconnect() { this.inst.disconnected = true; this.inst.target = null; }
          },
        } : {}),
      };
      doc.defaultView = win;

      const origDOMParser = globalThis.DOMParser;
      const origDocument = globalThis.document;
      (globalThis as any).__testDoc = doc;
      (globalThis as any).document = doc;
      (globalThis as any).DOMParser = class {
        parseFromString(html: string) {
          const root = doc.createElement("div") as FakeEl;
          const svg = doc.createElement("svg") as FakeEl;
          svg.textContent = html;
          root.appendChild(svg);
          return { body: root };
        }
      };

      try {
        const wsHandlers = new Map<string, ((...a: any[]) => void)[]>();
        const emitWs = (ev: string) => { for (const fn of wsHandlers.get(ev) ?? []) fn(); };
        const app: any = {
          vault: { getName: () => "Vault", getRoot: () => ({ path: "", name: "", children: [] }), getAbstractFileByPath: () => null, on: () => ({}), offref() {} },
          workspace: {
            on: (ev: string, fn: any) => { const list = wsHandlers.get(ev) ?? []; list.push(fn); wsHandlers.set(ev, list); return { ev, fn }; },
            offref: (ref: any) => { const list = wsHandlers.get(ref.ev); if (list) list.splice(list.indexOf(ref.fn), 1); },
            onLayoutReady() {},
            trigger() {},
            iterateAllLeaves: (each: (leaf: object) => void) => { each({ view: { containerEl: doc.body } }); },
          },
        };
        let peleAlive = 0;
        let peleUpdates = 0;
        const basePele: PeleEngine = {
          mount(el: any, text: string) {
            peleAlive += 1;
            const svg = doc.createElement("svg") as FakeEl;
            el.replaceChildren(svg);
            let alive = true;
            return {
              source: text,
              result: { svg: svg.outerHTML, width: 200, height: 100, type: "flowchart" },
              update() { peleUpdates += 1; },
              refresh() {},
              destroy() { if (alive) { alive = false; peleAlive -= 1; } },
            };
          },
          render() { return { svg: "<svg></svg>", width: 100, height: 100 }; },
        };
        const globalObj: Record<string, unknown> = { pele: basePele };
        const runtime = createObsidianDiagramAdapter({ app: app as App, getLanguage: () => "en", globalObject: globalObj });
        runtime.start();
        const wrappedPele = globalObj["pele"] as PeleEngine;

        const activeRo = () => roInstances.filter(i => !i.disconnected).length;
        const activeIo = () => ioInstances.filter(i => !i.disconnected).length;
        const activeMo = () => moInstances.filter(i => !i.disconnected).length;

        const roBefore = activeRo();
        const ioBefore = activeIo();
        const moBefore = activeMo();
        assert.equal(roBefore, 0);
        assert.equal(ioBefore, 0);
        assert.equal(moBefore, 0);
        assert.equal(peleAlive, 0);

        const detachedHeatmaps: FakeEl[] = [];
        for (let i = 0; i < 50; i += 1) {
          const leaf = doc.body.createDiv({ cls: "workspace-leaf-content" });
          const view = leaf.createDiv({ cls: "markdown-preview-view" });
          const peleHmEl = view.createDiv({ cls: "mermaid" });
          const deferredHmEl = view.createDiv({ cls: "mermaid" });
          const flowEl = view.createDiv({ cls: "mermaid" });
          const fenceHmEl = view.createDiv();
          const hmCtrl = new AbortController();

          const h1 = wrappedPele.mount(peleHmEl, `heatmap\ncolumns [A, B]\nrow R${i} [1, 2]`, {});
          const h2 = wrappedPele.mount(deferredHmEl, `heatmap\ncolumns [A, B]\nrow D${i} [3, 4]`, {});
          const h3 = wrappedPele.mount(flowEl, `flowchart LR\nA${i}-->B${i}`, {});
          const activeIoInst = ioInstances.find(inst => !inst.disconnected);
          activeIoInst?.cb([
            { target: peleHmEl, isIntersecting: true, boundingClientRect: { top: 40, bottom: 140 } },
            { target: flowEl, isIntersecting: true, boundingClientRect: { top: 200, bottom: 300 } },
          ]);
          runtime.host.mountHeatmap(fenceHmEl, `columns [A, B]\nrow F${i} [5, 6]`, hmCtrl.signal);
          detachedHeatmaps.push(peleHmEl, fenceHmEl);

          leaf.remove();
          if (i % 3 === 0) {
            h1.destroy();
            h2.destroy();
            h3.destroy();
            hmCtrl.abort();
          } else if (withMutationObserver) {
            for (const mo of [...moInstances]) if (!mo.disconnected) mo.cb([{ removedNodes: [leaf] }]);
          } else {
            emitWs("layout-change");
          }
        }

        assert.equal(activeRo(), roBefore, "ResizeObservers must return to baseline after 50 open/close cycles");
        assert.equal(activeIo(), ioBefore, "IntersectionObservers must return to baseline after 50 open/close cycles");
        assert.equal(activeMo(), moBefore, "MutationObservers must return to baseline after 50 open/close cycles");
        assert.equal(peleAlive, 0, "Pele handles must return to baseline after 50 open/close cycles");

        const updatesBefore = peleUpdates;
        const svgCountBefore = detachedHeatmaps.map(el => el.querySelector("svg"));
        emitWs("css-change");
        runtime.host.redrawAll();
        assert.equal(peleUpdates, updatesBefore, "detached diagrams must not restyle on redrawAll");
        for (let i = 0; i < detachedHeatmaps.length; i += 1) {
          assert.equal(detachedHeatmaps[i]!.querySelector("svg"), svgCountBefore[i], "detached heatmap must not redraw");
        }

        runtime.dispose();
      } finally {
        (globalThis as any).DOMParser = origDOMParser;
        (globalThis as any).document = origDocument;
        delete (globalThis as any).__testDoc;
      }
    };

    await runCycles(true);
    await runCycles(false);
  });

  after(() => {
    hooks.deregister();
  });
});
