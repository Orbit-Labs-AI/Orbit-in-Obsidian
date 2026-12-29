import zlib from "node:zlib";
import { createClock, type VirtualClock } from "../../../../../orbit-testkit/clock.mjs";
import { createDom, type VirtualDom } from "../../../../../orbit-testkit/dom.mjs";
import type {
  ElectronPrintOptions,
  ExportAvailability,
  ExportHostAdapter,
  ExportNoteRef,
  ExportRenderLifetime,
  MobilePdfBackend,
  PdfDesktopBackend,
  PdfJsLib,
  PdfPrintOptions,
  PdfSettings,
  PrintWindowHandle,
} from "../../../../src/platform/export-adapter.ts";
import { ExportModule } from "../../../../src/modules/export/module.ts";
import { ExportSession, type Format } from "../../../../src/modules/export/session.ts";
import { Life, state, type Host, type Screens } from "../../../../src/ui/index.ts";
import { exportFolder } from "../../../../src/platform/export-files.ts";
import { createMockWordAdapter } from "./word-host.ts";
import { PrintDocument } from "../../../../src/modules/export/pdf/engine.ts";
import type { ExportPdfModule } from "../../../../src/modules/export/pdf/module.ts";

const A4_PT = Object.freeze({ width: 595, height: 842 });

export interface Gate<T = void> {
  readonly opened: Promise<T>;
  open(value: T): void;
}

export function createGate<T = void>(): Gate<T> {
  let resolveFn!: (value: T) => void;
  const opened = new Promise<T>(resolve => {
    resolveFn = resolve;
  });
  return { opened, open: resolveFn };
}

export interface PrintedRecord {
  readonly notes: string[];
  readonly options: ElectronPrintOptions;
  readonly settings?: PdfPrintOptions;
}

export interface ResourceCounters {
  openWindows: number;
  maxOpenWindows: number;
  activeListeners: number;
  activeTimers: number;
  activeTempDirs: number;
  totalWindowsOpened: number;
  totalWindowsClosed: number;
  desktopLoads: number;
}

export interface MockPdfHostOptions {
  readonly files?: Record<string, string>;
  readonly existingOutFiles?: Record<string, string>;
  readonly settings?: Record<string, unknown> | null;
  readonly legacySettings?: Record<string, unknown> | null;
  readonly vaultConfig?: Record<string, unknown>;
  readonly language?: string;
  readonly isMacOS?: boolean;
  readonly available?: ExportAvailability;
  readonly mobilePdf?: MobilePdfBackend | null;
  readonly renderMarkdown?: (markdown: string, container: HTMLElement, sourcePath: string) => Promise<void>;
  readonly pagesFor?: (payload: Record<string, unknown>) => number;
  readonly saveDialog?: () => Promise<string | null>;
  readonly folderDialog?: () => Promise<string | null>;
  readonly word?: Parameters<typeof createMockWordAdapter>[0];
  readonly useRealEngine?: boolean;
}

export interface MockPdfWorld {
  readonly clock: VirtualClock;
  readonly dom: VirtualDom;
  readonly adapter: ExportHostAdapter;
  readonly exports: ExportModule;
  readonly module: ExportPdfModule;
  readonly word: ReturnType<typeof createMockWordAdapter> & { written: Map<string, Uint8Array>; opened: string[] };
  readonly resources: ResourceCounters;
  readonly messages: string[];
  readonly writtenFiles: Map<string, Uint8Array>;
  readonly openedPaths: string[];
  readonly asked: { save: (string | undefined)[]; folder: (string | undefined)[] };
  readonly prints: PrintedRecord[];
  readonly jobs: PrintDocument[];
  readonly builtinState: { calls: number; proto: { printToPdf: (note: ExportNoteRef) => unknown } };
  storedOwnData: Record<string, unknown> | null;
  onBuild: ((job: PrintDocument, settings: PdfSettings) => Promise<void> | void) | null;
  onApply: ((job: PrintDocument, settings: PdfSettings) => Promise<void> | void) | null;
  onPrint: ((job: PrintDocument, options: PdfPrintOptions) => Promise<Uint8Array | void> | Uint8Array | void) | null;
  triggerCssChange(): void;
  /** One export as its window has it, with a place for the pages. Closing it is what closing the window does. */
  open(paths: readonly string[], options?: { readonly title?: string; readonly format?: Format }): Promise<{ readonly session: ExportSession; hidePreview(): void; close(): void }>;
  note(path: string): ExportNoteRef;
  settle(ms?: number): Promise<void>;
  readJsonFile(targetPath: string): Record<string, unknown>;
  dispose(): void;
}

export async function createMockPdfWorld(opts: MockPdfHostOptions = {}): Promise<MockPdfWorld> {
  const clock = createClock({ platform: opts.isMacOS === false ? "linux" : "darwin" });
  const dom = createDom({ clock, language: opts.language ?? "zh-CN", platform: opts.isMacOS === false ? "linux" : "darwin" });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevIO = globalThis.IntersectionObserver;
  const prevMO = globalThis.MutationObserver;

  const win = dom.window;
  const doc = dom.document;
  class StubIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return []; }
  }
  class StubMutationObserver {
    observe() {}
    disconnect() {}
    takeRecords() { return []; }
  }
  win.IntersectionObserver = StubIntersectionObserver as unknown as typeof IntersectionObserver;
  (win.HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ({ measureText: () => ({ width: 1 }) });
  (globalThis as Record<string, unknown>).window = win;
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).IntersectionObserver = StubIntersectionObserver;
  (globalThis as Record<string, unknown>).MutationObserver = StubMutationObserver;

  const files = new Map<string, string>(Object.entries(opts.files ?? {}));
  const writtenFiles = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(opts.existingOutFiles ?? {})) {
    writtenFiles.set(k, new TextEncoder().encode(v));
  }
  const resources: ResourceCounters = {
    openWindows: 0,
    maxOpenWindows: 0,
    activeListeners: 0,
    activeTimers: 0,
    activeTempDirs: 0,
    totalWindowsOpened: 0,
    totalWindowsClosed: 0,
    desktopLoads: 0,
  };
  const messages: string[] = [];
  const openedPaths: string[] = [];
  const asked: { save: (string | undefined)[]; folder: (string | undefined)[] } = { save: [], folder: [] };
  const prints: PrintedRecord[] = [];
  const jobs: PrintDocument[] = [];
  const cssListeners = new Set<() => void>();
  const builtinState = {
    calls: 0,
    proto: {
      printToPdf(_note: ExportNoteRef): unknown {
        builtinState.calls++;
        return undefined;
      },
    },
  };

  let storedOwnData: Record<string, unknown> | null = opts.settings ? { ...opts.settings } : null;
  const legacyData = opts.legacySettings ? { ...opts.legacySettings } : null;
  const language = opts.language ?? "zh-CN";

  const noteRef = (notePath: string): ExportNoteRef => {
    const base = notePath.split("/").pop() ?? notePath;
    const dot = base.lastIndexOf(".");
    const basename = dot > 0 ? base.slice(0, dot) : base;
    const extension = dot > 0 ? base.slice(dot + 1) : "";
    return { kind: "note", path: notePath, basename, extension };
  };

  const desktopBackend: PdfDesktopBackend = {
    zlib: {
      inflate: data => new Uint8Array(zlib.inflateSync(data)),
      deflate: data => new Uint8Array(zlib.deflateSync(data)),
    },
    async openPrintWindow(): Promise<PrintWindowHandle> {
      const popupDom = createDom({ clock, language });
      const popupDoc = popupDom.document as unknown as Record<string, unknown>;
      popupDoc.open = () => {};
      popupDoc.write = (html: string) => {
        const headMatch = /<head>([\s\S]*?)<\/head>/i.exec(html);
        const bodyMatch = /<body>([\s\S]*?)<\/body>/i.exec(html);
        if (headMatch?.[1]) popupDom.document.head.innerHTML = headMatch[1];
        if (bodyMatch?.[1]) popupDom.document.body.innerHTML = bodyMatch[1];
      };
      popupDoc.close = () => {};
      popupDoc.fonts = { ready: Promise.resolve() };
      popupDoc.createTreeWalker = (root: Node) => {
        const nodes: Node[] = [];
        const walk = (node: Node) => {
          for (const child of Array.from(node.childNodes)) {
            if (child.nodeType === 3) nodes.push(child);
            walk(child);
          }
        };
        walk(root);
        let idx = 0;
        return { nextNode: () => nodes[idx++] ?? null };
      };
      (popupDom.window as unknown as { resizeTo?: () => void }).resizeTo = () => {};
      resources.openWindows++;
      resources.totalWindowsOpened++;
      resources.maxOpenWindows = Math.max(resources.maxOpenWindows, resources.openWindows);
      let closed = false;
      let cancelActive: (() => void) | null = null;

      return {
        win: popupDom.window,
        doc: popupDom.document,
        printToBytes(printOpts: ElectronPrintOptions): Promise<Uint8Array> {
          if (closed) return Promise.reject(new Error("The print window could not be opened."));
          resources.activeTempDirs++;
          resources.activeListeners++;
          resources.activeTimers++;
          return new Promise<Uint8Array>((resolve, reject) => {
            let settled = false;
            const cleanup = () => {
              clock.clearTimeout(timer);
              resources.activeTimers--;
              resources.activeListeners--;
              resources.activeTempDirs--;
              if (cancelActive === cancel) cancelActive = null;
            };
            const cancel = () => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(new Error("The print window could not be opened."));
            };
            const timer = clock.setTimeout(() => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(new Error("Printing took too long."));
            }, 180_000);
            cancelActive?.();
            cancelActive = cancel;
            prints.push({ notes: [], options: { ...printOpts } });
            queueMicrotask(() => {
              if (settled) return;
              settled = true;
              cleanup();
              const html = popupDom.document.getElementById("p")?.innerHTML ?? "";
              resolve(new TextEncoder().encode(JSON.stringify({ ok: true, htmlLen: html.length, options: printOpts })));
            });
          });
        },
        close() {
          if (closed) return;
          closed = true;
          cancelActive?.();
          resources.openWindows--;
          resources.totalWindowsClosed++;
        },
      };
    },
    async pickSavePath(defaultName, lastDir, format = "pdf") {
      asked.save.push(lastDir);
      if (opts.saveDialog) return opts.saveDialog();
      return "/out/" + defaultName + "." + format;
    },
    async pickFolder(lastDir?: string): Promise<string | null> {
      asked.folder.push(lastDir);
      if (opts.folderDialog) return opts.folderDialog();
      return "/out";
    },
    openPath(targetPath: string): void {
      openedPaths.push(targetPath);
    },
    async writeFile(targetPath: string, bytes: Uint8Array): Promise<void> {
      writtenFiles.set(targetPath, new Uint8Array(bytes));
    },
    async folder(dir) {
      if (!dir.startsWith("/")) throw new Error("The folder dialog is not available.");
      const prefix = dir.replace(/\/+$/, "") + "/";
      const names = [...writtenFiles.keys()].filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length));
      return exportFolder(dir, names, (_, name) => prefix + name);
    },
    dirnamePath: p => {
      const idx = p.lastIndexOf("/");
      return idx <= 0 ? "/" : p.slice(0, idx);
    },
  };

  const pdfJsLib: PdfJsLib = {
    getDocument({ data }) {
      let count = 3;
      try {
        const parsed = JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>;
        if (opts.pagesFor) count = opts.pagesFor(parsed);
      } catch {
      }
      if (data.buffer.byteLength > 0) {
        structuredClone(data, { transfer: [data.buffer] });
      }
      const page = {
        getViewport: ({ scale }: { scale: number }) => ({ width: A4_PT.width * scale, height: A4_PT.height * scale }),
        render: () => ({ promise: Promise.resolve() }),
      };
      return {
        promise: Promise.resolve({
          numPages: count,
          getPage: async () => page,
          destroy() {},
        }),
      };
    },
  };

  const adapter: ExportHostAdapter = {
    paperLocale: () => language,
    isMacOS: opts.isMacOS ?? true,
    availability: () => opts.available ?? { available: true },
    async desktop() {
      const can = opts.available ?? { available: true };
      if (!can.available || can.mode === "mobile") return null;
      resources.desktopLoads++;
      return desktopBackend;
    },
    async mobilePdf() {
      return opts.mobilePdf ?? null;
    },
    getVaultName: () => "TestVault",
    getVaultConfig: key => opts.vaultConfig?.[key],
    readOldChoices: async () => ({ ...legacyData, ...storedOwnData }),
    patchBuiltinExport(handler) {
      const orig = builtinState.proto.printToPdf;
      let active = true;
      const replacement = (note: ExportNoteRef): unknown => {
        if (active && handler(note)) return undefined;
        return orig.call(builtinState.proto, note);
      };
      builtinState.proto.printToPdf = replacement;
      return () => {
        active = false;
        if (builtinState.proto.printToPdf === replacement) {
          builtinState.proto.printToPdf = orig;
        }
      };
    },
    onCssChange(handler) {
      cssListeners.add(handler);
      return () => cssListeners.delete(handler);
    },
    getNoteByPath: p => (files.has(p) ? noteRef(p) : null),
    listNotesInFolder(folderPath: string): ExportNoteRef[] {
      const prefix = folderPath === "" || folderPath === "/" ? "" : (folderPath.endsWith("/") ? folderPath : folderPath + "/");
      const out: ExportNoteRef[] = [];
      for (const p of files.keys()) {
        if ((!prefix || p.startsWith(prefix)) && p.endsWith(".md")) out.push(noteRef(p));
      }
      return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    },
    async readNoteMarkdown(note: ExportNoteRef): Promise<string> {
      const content = files.get(note.path);
      if (content === undefined) throw new Error("Note not found: " + note.path);
      return content;
    },
    getOpenNoteWidth: () => 700,
    createRenderLifetime(): ExportRenderLifetime {
      return { load() {}, unload() {} };
    },
    async renderMarkdown(markdown: string, container: HTMLElement, sourcePath: string): Promise<void> {
      if (opts.renderMarkdown) {
        await opts.renderMarkdown(markdown, container, sourcePath);
        return;
      }
      const p = container.ownerDocument.createElement("p");
      p.textContent = markdown;
      container.appendChild(p);
    },
    async finishRenderMath(): Promise<void> {},
    formulas: async () => latex => { const node = doc.createElement("i"); node.textContent = latex; return node; },
    parseFrontmatter: () => null,
    parseLinktext(linktext: string) {
      const hash = linktext.indexOf("#");
      return hash < 0 ? { path: linktext, subpath: "" } : { path: linktext.slice(0, hash), subpath: linktext.slice(hash) };
    },
    resolveLink(linkpath: string, sourcePath: string): string | null {
      const dir = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1) : "";
      const assets = new Set(Object.keys(opts.word?.assets ?? {}));
      for (const candidate of [linkpath, linkpath + ".md", dir + linkpath, dir + linkpath + ".md"]) {
        if (files.has(candidate) || assets.has(candidate)) return candidate;
      }
      return null;
    },
    getPropertyType: () => null,
    setIcon(el: HTMLElement, icon: string) {
      const svg = el.ownerDocument.createElement("svg");
      svg.classList.add(icon);
      el.appendChild(svg);
    },
    loadPdfJs: async () => pdfJsLib,
    formatDateNow: () => ({ date: "2026-12-29", time: "03:00" }),
    isAppDarkTheme: () => false,
  };

  const word = { ...createMockWordAdapter(opts.word), written: writtenFiles, opened: openedPaths };
  const around = {
    win: state(win), report: (error: unknown) => { throw error; },
    clock: { now: () => clock.now(), after: (ms: number, run: () => void) => { const id = clock.setTimeout(run, ms); return () => { clock.clearTimeout(id); }; } },
  };
  const home = new Life(around), host = { language: state(language.startsWith("zh") ? "zh" : "en"), life: home, clock: around.clock } as unknown as Host;
  const exports = new ExportModule(adapter, word.adapter, { host, here: { ...around, host, view: home } } as unknown as Screens, {
    read: () => storedOwnData, write: async options => { storedOwnData = { ...options }; },
  });
  exports.say = said => { messages.push(exports.inLanguage(said)); };
  const module = exports.pdf;
  const world: MockPdfWorld = {
    clock,
    dom,
    adapter,
    exports,
    module,
    word,
    resources,
    messages,
    writtenFiles,
    openedPaths,
    asked,
    prints,
    jobs,
    builtinState,
    get storedOwnData() { return storedOwnData; },
    set storedOwnData(v) { storedOwnData = v; },
    onBuild: null,
    onApply: null,
    onPrint: null,
    triggerCssChange() { for (const fn of cssListeners) fn(); },
    async open(paths, { title, format = "pdf" } = {}) {
      const life = home.child(), notes = paths.map(noteRef), session = new ExportSession(exports, life, notes, title ?? notes[0]!.basename, format), place = doc.createElement("div");
      doc.body.append(place);
      const preview = life.child();
      if (format === "pdf") session.show(place, preview);
      const window = { close: () => { life.end(); place.remove(); exports.dialogs.delete(window); } };
      exports.dialogs.add(window);
      await world.settle(1000);
      return { session, hidePreview: () => { preview.end(); place.remove(); }, ...window };
    },
    note: noteRef,
    async settle(ms = 0) {
      await clock.advance(ms);
    },
    readJsonFile(targetPath: string) {
      const raw = writtenFiles.get(targetPath);
      if (!raw) throw new Error("Missing written file: " + targetPath);
      return JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
    },
    dispose() {
      exports.stop();
      home.end();
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).document = prevDoc;
      (globalThis as Record<string, unknown>).IntersectionObserver = prevIO;
      (globalThis as Record<string, unknown>).MutationObserver = prevMO;
    },
  };

  if (!opts.useRealEngine) {
    module.setDocumentFactory((docFiles, title) => {
      const job = new PrintDocument(module.engineHost, docFiles, title);
      let builtFor = "";
      job.build = async (settings: PdfSettings) => {
        jobs.push(job);
        builtFor = settings.theme;
        resources.openWindows++;
        resources.totalWindowsOpened++;
        resources.maxOpenWindows = Math.max(resources.maxOpenWindows, resources.openWindows);
        try {
          await world.onBuild?.(job, settings);
        } catch (err) {
          job.destroy();
          throw err;
        }
        if (!job.destroyed) job.ready = true;
      };
      job.apply = async (settings: PdfSettings) => {
        await world.onApply?.(job, settings);
      };
      job.printToBytes = async (options: PdfPrintOptions) => {
        if (job.destroyed) throw new Error("The print window could not be opened.");
        resources.activeTempDirs++;
        resources.activeListeners++;
        resources.activeTimers++;
        try {
          const custom = await world.onPrint?.(job, options);
          if (job.destroyed) throw new Error("The print window could not be opened.");
          prints.push({
            notes: docFiles.map(f => f.path),
            options: {
              open: false,
              printBackground: true,
              preferCSSPageSize: true,
              scale: 1,
              generateDocumentOutline: options.outline,
              generateTaggedPDF: options.outline,
              pageRanges: options.pageRange,
            },
            settings: { ...options },
          });
          if (custom) return custom;
          const text = JSON.stringify({
            notes: docFiles.map(f => f.path),
            pageSize: options.pageSize,
            theme: options.theme || builtFor,
            customWidth: options.customWidth,
            pageRange: options.pageRange || "",
          });
          return new TextEncoder().encode(text);
        } finally {
          resources.activeTempDirs--;
          resources.activeListeners--;
          resources.activeTimers--;
        }
      };
      const origDestroy = job.destroy.bind(job);
      let countedClose = false;
      job.destroy = () => {
        const wasBuilt = jobs.includes(job);
        origDestroy();
        if (wasBuilt && !countedClose) {
          countedClose = true;
          resources.openWindows--;
          resources.totalWindowsClosed++;
        }
      };
      return job;
    });
  }

  return world;
}
