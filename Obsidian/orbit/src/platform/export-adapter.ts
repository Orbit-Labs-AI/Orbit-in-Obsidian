import {
  Component,
  MarkdownRenderer,
  MarkdownView,
  Modal,
  Notice,
  Platform,
  PluginSettingTab,
  TFile,
  TFolder,
  debounce,
  getFrontMatterInfo,
  loadPdfJs,
  parseLinktext,
  parseYaml,
  requireApiVersion,
  setIcon,
  setTooltip,
  type App,
  type Plugin,
} from "obsidian";

export type PdfPaperSize = "A3" | "A4" | "A5" | "B5" | "Letter" | "Legal" | "Tabloid" | "Custom" | "Single";
export type PdfMarginPreset = "normal" | "narrow" | "wide" | "none" | "custom";
export type PdfZoomMode = "manual" | "match";
export type PdfThemeMode = "light" | "dark" | "app";
export type PdfBreakBefore = "none" | "h1" | "h2" | "hr";
export type PdfInternalLinksMode = "obsidian" | "plain";
export type PdfMultiMode = "merge" | "separate";

export interface PdfSettings {
  replaceBuiltin: boolean;
  pageSize: PdfPaperSize;
  customWidth: number;
  customHeight: number;
  landscape: boolean;
  margin: PdfMarginPreset;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  zoomMode: PdfZoomMode;
  scale: number;
  theme: PdfThemeMode;
  pageBackground: boolean;
  includeTitle: boolean;
  showProperties: boolean;
  outline: boolean;
  expandCallouts: boolean;
  wrapCode: boolean;
  fitWide: boolean;
  avoidBreaks: boolean;
  breakBefore: PdfBreakBefore;
  headerLeft: string;
  headerCenter: string;
  headerRight: string;
  footerLeft: string;
  footerCenter: string;
  footerRight: string;
  hfFontSize: number;
  fontFamily: string;
  cjkFont: string;
  fontSize: number;
  internalLinks: PdfInternalLinksMode;
  usePrintStyles: boolean;
  customCss: string;
  openAfterExport: boolean;
  multiMode: PdfMultiMode;
  lastDir: string;
}

export interface PdfPrintOptions extends PdfSettings {
  pageRange?: string | undefined;
  pageCount?: number | undefined;
}

export interface PdfZlibCodec {
  inflate(data: Uint8Array): Uint8Array;
  deflate(data: Uint8Array): Uint8Array;
}

export interface ElectronPrintOptions {
  open: boolean;
  printBackground: boolean;
  preferCSSPageSize: boolean;
  scale: number;
  generateDocumentOutline: boolean;
  generateTaggedPDF: boolean;
  pageRanges?: string | undefined;
}

export interface PrintWindowHandle {
  readonly win: Window;
  readonly doc: Document;
  printToBytes(options: ElectronPrintOptions): Promise<Uint8Array>;
  close(): void;
}

export interface PdfDesktopBackend {
  readonly zlib: PdfZlibCodec;
  openPrintWindow(options: { width: number; height: number }): Promise<PrintWindowHandle>;
  pickSavePath(defaultName: string, lastDir?: string): Promise<string | null>;
  pickFolder(lastDir?: string): Promise<string | null>;
  openPath(targetPath: string): void;
  writeFile(targetPath: string, bytes: Uint8Array): Promise<void>;
  listDirNames(dirPath: string): Promise<string[]>;
  isAbsolutePath(targetPath: string): boolean;
  normalizePath(targetPath: string): string;
  joinPath(...parts: string[]): string;
  dirnamePath(targetPath: string): string;
  readLegacyOrbitPdfData(vaultBasePath: string, configDir: string): Promise<Record<string, unknown> | null>;
}

export interface ExportNoteRef {
  readonly kind: "note";
  readonly path: string;
  readonly basename: string;
  readonly extension: string;
}

export interface ExportFolderRef {
  readonly kind: "folder";
  readonly path: string;
  readonly name: string;
  readonly isRoot: boolean;
}

export interface ExportMenuHandle {
  addItem(spec: { title: string; icon: string; section: string; onClick: () => void }): void;
}

export interface ExportCommandHandle {
  setName(name: string): void;
}

export interface ExportRibbonHandle {
  setLabel(label: string): void;
}

export interface ExportModalHandle {
  readonly modalEl: HTMLElement;
  readonly contentEl: HTMLElement;
  registerModEnter(handler: () => void): void;
  close(): void;
}

export interface ExportSettingsLoadResult {
  readonly state: "ok" | "missing" | "unreadable";
  readonly data: Record<string, unknown> | null;
  readonly legacyData?: Record<string, unknown> | null;
}

export type ExportAvailability =
  | { readonly available: true }
  | { readonly available: false; readonly reason: { readonly zh: string; readonly en: string } };

export interface ExportRenderLifetime {
  load(): void;
  unload(): void;
}

export interface PdfJsViewport {
  readonly width: number;
  readonly height: number;
}

export interface PdfJsPage {
  getViewport(params: { scale: number }): PdfJsViewport;
  render(params: { canvasContext: CanvasRenderingContext2D | null; viewport: PdfJsViewport; canvas: HTMLCanvasElement }): { promise: Promise<void> };
}

export interface PdfJsDocument {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPage>;
  destroy(): void | Promise<void>;
}

export interface PdfJsLib {
  getDocument(params: { data: Uint8Array }): { promise: Promise<PdfJsDocument> };
}

export interface DebouncedFn<T extends (...args: never[]) => void> {
  (...args: Parameters<T>): void;
  cancel(): void;
}

export interface ExportHostAdapter {
  readonly isMacOS: boolean;
  availability(): ExportAvailability;
  desktop(): Promise<PdfDesktopBackend | null>;
  getLanguage(): string;
  getVaultName(): string;
  getVaultConfig(key: string): unknown;
  loadSettings(): Promise<ExportSettingsLoadResult>;
  saveSettings(settings: PdfSettings): Promise<"ok" | "changed">;
  registerSettingsTab(render: (containerEl: HTMLElement) => void): { redraw(): void };
  patchBuiltinExport(handler: (note: ExportNoteRef) => boolean): () => void;
  addRibbonIcon(icon: string, label: string, onClick: () => void): ExportRibbonHandle | null;
  addCommand(spec: { id: string; name: string; check: (checking: boolean) => boolean }): ExportCommandHandle | null;
  onFileMenu(handler: (menu: ExportMenuHandle, target: ExportNoteRef | ExportFolderRef, source: string, inMarkdownView: boolean) => void): () => void;
  onFilesMenu(handler: (menu: ExportMenuHandle, targets: readonly (ExportNoteRef | ExportFolderRef)[]) => void): () => void;
  onCssChange(handler: () => void): () => void;
  onLanguageChange(handler: () => void): () => void;
  onPageHide(handler: () => void): () => void;
  registerCleanup(fn: () => void): void;
  openModal(onOpen: (modal: ExportModalHandle) => void, onClose: () => void): ExportModalHandle;
  showNotice(message: string, timeoutMs?: number): void;
  debounce<T extends (...args: never[]) => void>(fn: T, waitMs: number, resetTimer?: boolean): DebouncedFn<T>;
  getActiveNote(): ExportNoteRef | null;
  getNoteByPath(notePath: string): ExportNoteRef | null;
  listNotesInFolder(folderPath: string): ExportNoteRef[];
  readNoteMarkdown(note: ExportNoteRef): Promise<string>;
  getOpenNoteWidth(notePath: string): number | null;
  createRenderLifetime(): ExportRenderLifetime;
  renderMarkdown(markdown: string, container: HTMLElement, sourcePath: string, lifetime: ExportRenderLifetime): Promise<void>;
  finishRenderMath(): Promise<void>;
  parseFrontmatter(markdown: string): Record<string, unknown> | null;
  parseLinktext(linktext: string): { path: string; subpath: string };
  resolveLink(linkpath: string, sourcePath: string): string | null;
  getPropertyType(key: string, value: unknown): { type: string; icon?: string } | null;
  setIcon(el: HTMLElement, icon: string): void;
  loadPdfJs(): Promise<PdfJsLib>;
  formatDateNow(): { date: string; time: string };
  isAppDarkTheme(): boolean;
}

const PHONE_REASON = Object.freeze({
  zh: "手机端不支持打印窗口 PDF 导出。",
  en: "PDF export via a print window is not available on this device.",
});

const NO_WINDOW_REASON = Object.freeze({
  zh: "当前环境无法打开打印窗口，PDF 导出不可用。",
  en: "A print window cannot be opened in this environment; PDF export is unavailable.",
});

const EXPORT_DATA_KEY = "exportPdf";

interface VaultInternals {
  configDir?: string;
  getConfig?(key: string): unknown;
  adapter?: {
    basePath?: string;
    exists?(normalizedPath: string): Promise<boolean>;
    read?(normalizedPath: string): Promise<string>;
    write?(normalizedPath: string, data: string): Promise<void>;
  };
}

interface AppInternals {
  isMobile?: boolean;
  plugins?: {
    plugins?: Record<string, { settings?: { language?: string } } | undefined>;
  };
  setting?: { activeTab?: unknown };
  metadataTypeManager?: {
    getTypeInfo?(key: string, value: unknown): { expected?: { type?: string; icon?: string } } | null;
    getAssignedWidget?(key: string): string | null;
  };
}

interface MomentGlobal {
  (): { format(pattern: string): string };
  locale?(): string;
}

function toNoteRef(file: TFile): ExportNoteRef {
  return { kind: "note", path: file.path, basename: file.basename, extension: file.extension };
}

function toFolderRef(folder: TFolder): ExportFolderRef {
  return { kind: "folder", path: folder.path, name: folder.name, isRoot: folder.isRoot() };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

class ExportModalBridge extends Modal {
  private readonly onOpenCb: (modal: ExportModalHandle) => void;
  private readonly onCloseCb: () => void;
  readonly handle: ExportModalHandle;

  constructor(app: App, onOpenCb: (modal: ExportModalHandle) => void, onCloseCb: () => void) {
    super(app);
    this.onOpenCb = onOpenCb;
    this.onCloseCb = onCloseCb;
    this.handle = {
      modalEl: this.modalEl,
      contentEl: this.contentEl,
      registerModEnter: handler => {
        this.scope.register(["Mod"], "Enter", () => {
          handler();
          return false;
        });
      },
      close: () => this.close(),
    };
  }

  override onOpen(): void {
    this.onOpenCb(this.handle);
  }

  override onClose(): void {
    this.onCloseCb();
  }
}

class ExportSettingsTabBridge extends PluginSettingTab {
  private readonly renderCb: (containerEl: HTMLElement) => void;

  constructor(app: App, plugin: Plugin, renderCb: (containerEl: HTMLElement) => void) {
    super(app, plugin);
    this.renderCb = renderCb;
  }

  override display(): void {
    this.renderCb(this.containerEl);
  }
}

class LifetimeBridge implements ExportRenderLifetime {
  readonly component = new Component();
  load(): void {
    this.component.load();
  }
  unload(): void {
    this.component.unload();
  }
}

function resolveObsidianLanguage(app: App): string {
  const plugins = (app as unknown as AppInternals).plugins?.plugins;
  for (const id of ["orbit", "orbit-personal", "orbit-identity"]) {
    const lang = plugins?.[id]?.settings?.language;
    if (typeof lang === "string" && lang && lang !== "auto") return lang;
  }
  try {
    const stored = globalThis.window?.localStorage?.getItem?.("language");
    if (stored) return stored;
  } catch {
  }
  const mom = (globalThis as { moment?: MomentGlobal }).moment;
  return mom?.locale?.() || "zh-CN";
}

export function createObsidianExportAdapter(plugin: Plugin): ExportHostAdapter {
  const app = plugin.app;
  const vault = app.vault as unknown as App["vault"] & VaultInternals;
  const appInternals = app as unknown as AppInternals;
  let desktopPromise: Promise<PdfDesktopBackend> | null = null;
  let lastRawJson: string | null = null;

  const isMobileHost = (): boolean => Boolean(Platform.isMobile || appInternals.isMobile);

  const availability = (): ExportAvailability => {
    if (isMobileHost()) return { available: false, reason: PHONE_REASON };
    if (typeof window === "undefined" || typeof window.open !== "function") {
      return { available: false, reason: NO_WINDOW_REASON };
    }
    return { available: true };
  };

  const loadDesktop = async (): Promise<PdfDesktopBackend | null> => {
    if (!availability().available) return null;
    if (!desktopPromise) {
      desktopPromise = import("./desktop/pdf-desktop.ts").then(mod => mod.createDesktopPdfBackend({ requireApiVersion }));
    }
    return desktopPromise;
  };

  const dataJsonPath = (): string => (vault.configDir || ".obsidian") + "/plugins/" + plugin.manifest.id + "/data.json";

  const readOwnDataFile = async (): Promise<{ state: "ok" | "missing" | "unreadable"; root: Record<string, unknown> | null; raw: string | null }> => {
    const adapter = vault.adapter;
    const rel = dataJsonPath();
    if (adapter?.exists && adapter.read) {
      try {
        const exists = await adapter.exists(rel);
        if (!exists) return { state: "missing", root: null, raw: null };
        const raw = await adapter.read(rel);
        if (!raw.trim()) return { state: "missing", root: null, raw };
        try {
          const parsed = JSON.parse(raw);
          if (!isPlainObject(parsed)) return { state: "unreadable", root: null, raw };
          return { state: "ok", root: parsed, raw };
        } catch {
          try {
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const backup = (vault.configDir || ".obsidian") + "/plugins/" + plugin.manifest.id + "/data.unreadable-" + stamp + ".json";
            await adapter.write?.(backup, raw);
          } catch {
          }
          return { state: "unreadable", root: null, raw };
        }
      } catch {
      }
    }
    try {
      const loaded = await plugin.loadData();
      if (loaded == null) return { state: "missing", root: null, raw: null };
      if (!isPlainObject(loaded)) return { state: "unreadable", root: null, raw: null };
      return { state: "ok", root: loaded, raw: JSON.stringify(loaded) };
    } catch {
      return { state: "unreadable", root: null, raw: null };
    }
  };

  const readLegacyData = async (): Promise<Record<string, unknown> | null> => {
    const configDir = vault.configDir || ".obsidian";
    const rel = configDir + "/plugins/orbit-pdf/data.json";
    const adapter = vault.adapter;
    if (adapter?.exists && adapter.read) {
      try {
        if (await adapter.exists(rel)) {
          const text = await adapter.read(rel);
          const parsed = JSON.parse(text);
          if (isPlainObject(parsed)) return parsed;
        }
      } catch {
      }
    }
    const basePath = adapter?.basePath;
    if (basePath) {
      const desktop = await loadDesktop();
      if (desktop) {
        return desktop.readLegacyOrbitPdfData(basePath, configDir);
      }
    }
    return null;
  };

  return {
    isMacOS: Boolean(Platform.isMacOS),
    availability,
    desktop: loadDesktop,
    getLanguage: () => resolveObsidianLanguage(app),
    getVaultName: () => app.vault.getName(),
    getVaultConfig: key => {
      try {
        return vault.getConfig?.(key);
      } catch {
        return undefined;
      }
    },

    async loadSettings(): Promise<ExportSettingsLoadResult> {
      const own = await readOwnDataFile();
      if (own.state === "unreadable") {
        lastRawJson = null;
        return { state: "unreadable", data: null };
      }
      lastRawJson = own.raw;
      const ownExport = own.root && isPlainObject(own.root[EXPORT_DATA_KEY]) ? own.root[EXPORT_DATA_KEY] : null;
      if (ownExport) {
        return { state: "ok", data: ownExport };
      }
      const legacy = await readLegacyData();
      if (legacy) {
        return { state: "ok", data: legacy, legacyData: legacy };
      }
      return { state: "missing", data: null };
    },

    async saveSettings(settings: PdfSettings): Promise<"ok" | "changed"> {
      const own = await readOwnDataFile();
      if (own.state === "unreadable") {
        throw new Error("The settings were not saved: the settings file could not be written.");
      }
      if (lastRawJson !== null && own.raw !== null && own.raw !== lastRawJson) {
        lastRawJson = own.raw;
        return "changed";
      }
      const nextRoot: Record<string, unknown> = { ...(own.root || {}), [EXPORT_DATA_KEY]: { ...settings } };
      await plugin.saveData(nextRoot);
      const after = await readOwnDataFile();
      lastRawJson = after.raw ?? JSON.stringify(nextRoot);
      return "ok";
    },

    registerSettingsTab(render) {
      const tab = new ExportSettingsTabBridge(app, plugin, render);
      plugin.addSettingTab(tab);
      return {
        redraw() {
          if (tab.containerEl?.isConnected || appInternals.setting?.activeTab === tab) {
            tab.display();
          }
        },
      };
    },

    patchBuiltinExport(handler) {
      const proto = MarkdownView.prototype as unknown as {
        printToPdf?: (this: MarkdownView, ...args: unknown[]) => unknown;
      };
      const orig = proto.printToPdf;
      if (typeof orig !== "function") return () => {};
      let active = true;
      const replacement = function (this: MarkdownView, ...args: unknown[]): unknown {
        if (active && this.file instanceof TFile && this.file.extension === "md") {
          if (handler(toNoteRef(this.file))) return undefined;
        }
        return orig.apply(this, args);
      };
      proto.printToPdf = replacement;
      const restore = () => {
        active = false;
        if (proto.printToPdf === replacement) {
          proto.printToPdf = orig;
        }
      };
      plugin.register(restore);
      return restore;
    },

    addRibbonIcon(icon, label, onClick) {
      const ribbonEl = plugin.addRibbonIcon(icon, label, onClick);
      if (!ribbonEl) return null;
      return {
        setLabel(nextLabel: string) {
          ribbonEl.setAttribute("aria-label", nextLabel);
          try {
            setTooltip(ribbonEl, nextLabel);
          } catch {
          }
        },
      };
    },

    addCommand({ id, name, check }) {
      const cmd = plugin.addCommand({
        id,
        name,
        checkCallback: checking => check(checking),
      });
      if (!cmd) return null;
      const prefix = typeof cmd.name === "string" && cmd.name.endsWith(name)
        ? cmd.name.slice(0, cmd.name.length - name.length)
        : "";
      return {
        setName(nextName: string) {
          cmd.name = prefix + nextName;
        },
      };
    },

    onFileMenu(handler) {
      const ref = app.workspace.on("file-menu", (menu, file, source, leaf) => {
        const wrappedMenu: ExportMenuHandle = {
          addItem(spec) {
            menu.addItem(item => {
              item.setSection(spec.section).setTitle(spec.title).setIcon(spec.icon).onClick(spec.onClick);
            });
          },
        };
        if (file instanceof TFolder) {
          handler(wrappedMenu, toFolderRef(file), source, false);
          return;
        }
        if (file instanceof TFile) {
          const inMarkdownView = leaf?.view instanceof MarkdownView;
          handler(wrappedMenu, toNoteRef(file), source, inMarkdownView);
        }
      });
      plugin.registerEvent(ref);
      return () => app.workspace.offref(ref);
    },

    onFilesMenu(handler) {
      const ref = app.workspace.on("files-menu", (menu, files) => {
        const wrappedMenu: ExportMenuHandle = {
          addItem(spec) {
            menu.addItem(item => {
              item.setSection(spec.section).setTitle(spec.title).setIcon(spec.icon).onClick(spec.onClick);
            });
          },
        };
        const targets: (ExportNoteRef | ExportFolderRef)[] = [];
        for (const f of files) {
          if (f instanceof TFile) targets.push(toNoteRef(f));
          else if (f instanceof TFolder) targets.push(toFolderRef(f));
        }
        handler(wrappedMenu, targets);
      });
      plugin.registerEvent(ref);
      return () => app.workspace.offref(ref);
    },

    onCssChange(handler) {
      const ref = app.workspace.on("css-change", handler);
      plugin.registerEvent(ref);
      return () => app.workspace.offref(ref);
    },

    onLanguageChange(handler) {
      const refs = [
        app.workspace.on("orbit-language:changed" as "css-change", handler),
        app.workspace.on("orbit-personal:loaded" as "css-change", handler),
      ];
      for (const ref of refs) plugin.registerEvent(ref);
      return () => {
        for (const ref of refs) app.workspace.offref(ref);
      };
    },

    onPageHide(handler) {
      if (typeof window === "undefined") return () => {};
      plugin.registerDomEvent(window, "pagehide", handler);
      return () => window.removeEventListener("pagehide", handler);
    },

    registerCleanup(fn) {
      plugin.register(fn);
    },

    openModal(onOpen, onClose) {
      const modal = new ExportModalBridge(app, onOpen, onClose);
      modal.open();
      return modal.handle;
    },

    showNotice(message, timeoutMs) {
      if (timeoutMs === undefined) new Notice(message);
      else new Notice(message, timeoutMs);
    },

    debounce<T extends (...args: never[]) => void>(fn: T, waitMs: number, resetTimer = true): DebouncedFn<T> {
      const d = debounce(fn, waitMs, resetTimer);
      return Object.assign((...args: Parameters<T>) => d(...args), { cancel: () => d.cancel() });
    },

    getActiveNote() {
      const file = app.workspace.getActiveViewOfType(MarkdownView)?.file;
      return file instanceof TFile && file.extension === "md" ? toNoteRef(file) : null;
    },

    getNoteByPath(notePath) {
      const found = app.vault.getAbstractFileByPath(notePath);
      return found instanceof TFile && found.extension === "md" ? toNoteRef(found) : null;
    },

    listNotesInFolder(folderPath) {
      const root = folderPath === "" || folderPath === "/"
        ? app.vault.getRoot()
        : app.vault.getAbstractFileByPath(folderPath);
      if (!(root instanceof TFolder)) return [];
      const out: ExportNoteRef[] = [];
      const walk = (entry: unknown) => {
        if (entry instanceof TFile) {
          if (entry.extension === "md") out.push(toNoteRef(entry));
        } else if (entry instanceof TFolder) {
          for (const child of entry.children) walk(child);
        }
      };
      walk(root);
      return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    },

    async readNoteMarkdown(note) {
      const abstractFile = app.vault.getAbstractFileByPath(note.path);
      if (!(abstractFile instanceof TFile)) {
        throw new Error("Note not found: " + note.path);
      }
      let openText: string | null = null;
      app.workspace.iterateAllLeaves(leaf => {
        if (openText === null && leaf.view instanceof MarkdownView && leaf.view.file === abstractFile) {
          openText = leaf.view.getViewData?.() ?? null;
        }
      });
      if (openText !== null) return openText;
      return app.vault.cachedRead(abstractFile);
    },

    getOpenNoteWidth(notePath) {
      let view: MarkdownView | null = null;
      app.workspace.iterateAllLeaves(leaf => {
        if (!view && leaf.view instanceof MarkdownView && leaf.view.file?.path === notePath) {
          view = leaf.view;
        }
      });
      if (!view) return null;
      const mv = view as MarkdownView;
      const cssWidth = (el: Element): number => {
        const raw = window.getComputedStyle(el).getPropertyValue("--file-line-width").trim();
        if (!raw) return 0;
        const probe = document.createElement("div");
        probe.style.cssText = "position:absolute;visibility:hidden;width:" + raw;
        document.body.appendChild(probe);
        const w = probe.getBoundingClientRect().width;
        probe.remove();
        return w;
      };
      for (const selector of [".markdown-preview-view .markdown-preview-sizer", ".markdown-source-view .cm-sizer"]) {
        const el = mv.containerEl.querySelector(selector) as HTMLElement | null;
        if (el && el.offsetParent !== null) {
          const w = el.getBoundingClientRect().width;
          if (w > 100) return w;
        }
      }
      if (vault.getConfig?.("readableLineLength") ?? true) {
        const preview = mv.containerEl.querySelector(".markdown-preview-view");
        if (preview) {
          const w = cssWidth(preview);
          if (w > 100) return w;
        }
      }
      return null;
    },

    createRenderLifetime: () => new LifetimeBridge(),

    async renderMarkdown(markdown, container, sourcePath, lifetime) {
      const comp = lifetime instanceof LifetimeBridge ? lifetime.component : new Component();
      await MarkdownRenderer.render(app, markdown, container, sourcePath, comp);
    },

    async finishRenderMath() {
      const mod = await import("obsidian");
      const finish = (mod as unknown as { finishRenderMath?: () => Promise<void> }).finishRenderMath;
      if (typeof finish === "function") {
        await finish();
      }
    },

    parseFrontmatter(markdown) {
      try {
        const info = getFrontMatterInfo(markdown);
        if (!info?.exists) return null;
        const parsed = parseYaml(info.frontmatter);
        return isPlainObject(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },

    parseLinktext(linktext) {
      try {
        return parseLinktext(linktext);
      } catch {
        return { path: linktext, subpath: "" };
      }
    },

    resolveLink(linkpath, sourcePath) {
      const target = app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
      return target ? target.path : null;
    },

    getPropertyType(key, value) {
      const tm = appInternals.metadataTypeManager;
      try {
        const expected = tm?.getTypeInfo?.(key, value)?.expected;
        if (typeof expected?.type === "string") {
          return expected.icon ? { type: expected.type, icon: expected.icon } : { type: expected.type };
        }
      } catch {
      }
      try {
        const assigned = tm?.getAssignedWidget?.(key);
        if (typeof assigned === "string") return { type: assigned };
      } catch {
      }
      return null;
    },

    setIcon(el, icon) {
      try {
        setIcon(el, icon);
      } catch {
      }
    },

    async loadPdfJs() {
      return (await loadPdfJs()) as unknown as PdfJsLib;
    },

    formatDateNow() {
      const mom = (globalThis as { moment?: MomentGlobal }).moment;
      if (typeof mom === "function") {
        const now = mom();
        return { date: now.format("YYYY-MM-DD"), time: now.format("HH:mm") };
      }
      return { date: new Date().toISOString().slice(0, 10), time: "" };
    },

    isAppDarkTheme() {
      return typeof document !== "undefined" && document.body.classList.contains("theme-dark");
    },
  };
}
