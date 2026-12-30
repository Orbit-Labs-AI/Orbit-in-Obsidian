import {
  Component,
  MarkdownRenderer,
  MarkdownView,
  Platform,
  TFile,
  TFolder,
  getFrontMatterInfo,
  finishRenderMath,
  loadMathJax,
  loadPdfJs,
  renderMath,
  parseLinktext,
  parseYaml,
  requireApiVersion,
  setIcon,
  type App,
  type Plugin,
} from "obsidian";

import { createMarkdownPlace, type PackMarkdown, type MarkdownPlace } from "./markdown-place.ts";
import { resolveLinkPath } from "./services/links.ts";
import { guardedExportVault, type ExportExtension, type ExportFolder } from "./export-files.ts";
import { createMobilePdfBackend, type MobilePdfBackend } from "./mobile-pdf.ts";

export type { MobilePdfBackend } from "./mobile-pdf.ts";

export type PdfPaperSize = "A3" | "A4" | "A5" | "B5" | "Letter" | "Legal" | "Tabloid" | "Custom" | "Single";
export type PdfMarginPreset = "normal" | "narrow" | "wide" | "none" | "custom";
export type PdfZoomMode = "manual" | "match";
export type PdfThemeMode = "light" | "dark" | "app";
export type PdfBreakBefore = "none" | "h1" | "h2" | "hr";
export type PdfInternalLinksMode = "obsidian" | "plain" | "path" | "embed";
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

export type ExportChoices = Pick<PdfSettings, "replaceBuiltin" | "customCss">;
export type MarkdownMemory = { readonly reader: "github" | "plain"; readonly as: "folder" | "archive" };
export type ExportDialogMemory = Omit<PdfSettings, keyof ExportChoices> & {
  readonly markdownReader?: "github" | "plain";
  readonly markdownAs?: "folder" | "archive";
};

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

export interface PrintSurfaceHandle {
  readonly win: Window;
  readonly doc: Document;
  resize?(width: number, height: number): void;
  close(): void;
}

export interface PrintWindowHandle extends PrintSurfaceHandle {
  printToBytes(options: ElectronPrintOptions): Promise<Uint8Array>;
}

export interface DesktopExportFiles {
  pickSavePath(title: string, lastDir?: string, format?: ExportExtension, reason?: string): Promise<string | null>;
  pickFolder(lastDir?: string): Promise<string | null>;
  openPath(targetPath: string): void;
  writeFile(targetPath: string, bytes: Uint8Array): Promise<void>;
  folder(targetPath: string): Promise<ExportFolder>;
  dirnamePath(targetPath: string): string;
  checkPrivatePlace?(targetPath: string, kind: "file" | "folder"): Promise<void>;
}

export interface PdfDesktopBackend extends DesktopExportFiles {
  readonly zlib: PdfZlibCodec;
  openPrintWindow(options: { width: number; height: number }): Promise<PrintWindowHandle>;
}

export interface ExportNoteRef {
  readonly kind: "note";
  readonly path: string;
  readonly basename: string;
  readonly extension: string;
}

export type ExportPdfMode = "desktop" | "mobile";

export type ExportAvailability =
  | { readonly available: true; readonly mode?: ExportPdfMode }
  | { readonly available: false; readonly reason: { readonly zh: string; readonly en: string }; readonly mobileUnsupported?: boolean };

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

/** Draws one formula, in a line or on a line of its own. */
export type Formula = (latex: string, block: boolean) => HTMLElement;

export interface PdfRenderHost {
  shared?(path: string): boolean;
  sharedTarget?(path: string): boolean;
  privateNote?(path: string): boolean;
  rootRefusalWords?(path: string): { readonly zh: string; readonly en: string } | undefined;
  readonly isMacOS: boolean;
  desktop(): Promise<PdfDesktopBackend | null>;
  mobilePdf?(): Promise<MobilePdfBackend | null>;
  getVaultName(): string;
  getVaultConfig(key: string): unknown;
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
  formatDateNow(): { date: string; time: string };
  isAppDarkTheme(): boolean;
}

export interface ExportHostAdapter extends PdfRenderHost {
  markdownPlace?(pack: PackMarkdown): MarkdownPlace;
  availability(): ExportAvailability;
  readonly paperLocale: () => string;

  /** What this plugin's file and that of the old plugin still say; the newer one counts. */
  readOldChoices(): Promise<Record<string, unknown>>;
  patchBuiltinExport(handler: (note: ExportNoteRef) => boolean): () => void;
  onCssChange(handler: () => void): () => void;
  getNoteByPath(notePath: string): ExportNoteRef | null;
  listNotesInFolder(folderPath: string): ExportNoteRef[];
  formulas(): Promise<Formula>;
  loadPdfJs(): Promise<PdfJsLib>;
}

const MOBILE_VERSION_REASON = Object.freeze({
  zh: "移动端 PDF 导出需要 Obsidian 1.16 及以上版本，当前可改用 Word 文档。",
  en: "PDF export on mobile requires Obsidian 1.16 or newer; choose Word document instead.",
});

const NO_WINDOW_REASON = Object.freeze({
  zh: "当前环境无法打开打印窗口，PDF 导出不可用。",
  en: "A print window cannot be opened in this environment; PDF export is unavailable.",
});

interface VaultInternals {
  getConfig?(key: string): unknown;
}

interface AppInternals {
  isMobile?: boolean;
  metadataTypeManager?: {
    getTypeInfo?(key: string, value: unknown): { expected?: { type?: string; icon?: string } } | null;
    getAssignedWidget?(key: string): string | null;
  };
}

interface MomentGlobal {
  (): { format(pattern: string): string };
}

function toNoteRef(file: TFile): ExportNoteRef {
  return { kind: "note", path: file.path, basename: file.basename, extension: file.extension };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const PDF_ENUMS: Readonly<Partial<Record<keyof PdfSettings, ReadonlySet<string>>>> = {
  pageSize: new Set<PdfPaperSize>(["A3", "A4", "A5", "B5", "Letter", "Legal", "Tabloid", "Custom", "Single"]),
  margin: new Set<PdfMarginPreset>(["normal", "narrow", "wide", "none", "custom"]),
  zoomMode: new Set<PdfZoomMode>(["manual", "match"]),
  theme: new Set<PdfThemeMode>(["light", "dark", "app"]),
  breakBefore: new Set<PdfBreakBefore>(["none", "h1", "h2", "hr"]),
  internalLinks: new Set<PdfInternalLinksMode>(["obsidian", "plain", "path", "embed"]),
  multiMode: new Set<PdfMultiMode>(["merge", "separate"]),
};

const PDF_FIELD_TYPES: Readonly<Record<keyof PdfSettings, "boolean" | "number" | "string">> = {
  replaceBuiltin: "boolean", pageSize: "string", customWidth: "number", customHeight: "number",
  landscape: "boolean", margin: "string", marginTop: "number", marginRight: "number",
  marginBottom: "number", marginLeft: "number", zoomMode: "string", scale: "number",
  theme: "string", pageBackground: "boolean", includeTitle: "boolean", showProperties: "boolean",
  outline: "boolean", expandCallouts: "boolean", wrapCode: "boolean", fitWide: "boolean",
  avoidBreaks: "boolean", breakBefore: "string", headerLeft: "string", headerCenter: "string",
  headerRight: "string", footerLeft: "string", footerCenter: "string", footerRight: "string",
  hfFontSize: "number", fontFamily: "string", cjkFont: "string", fontSize: "number",
  internalLinks: "string", usePrintStyles: "boolean", customCss: "string", openAfterExport: "boolean",
  multiMode: "string", lastDir: "string",
};

function validPdfFields(source: unknown): Record<string, unknown> {
  if (!isPlainObject(source)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(PDF_FIELD_TYPES) as [keyof PdfSettings, "boolean" | "number" | "string"][]) {
    const value = source[key];
    if (typeof value !== kind) continue;
    if (kind === "number" && !Number.isFinite(value as number)) continue;
    const allowed = PDF_ENUMS[key];
    if (allowed && !allowed.has(value as string)) continue;
    out[key] = value;
  }
  return out;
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

export function createObsidianExportAdapter(plugin: Plugin, paperLocale: () => string, checkCreation: (path: string) => void): ExportHostAdapter {
  const app = plugin.app;
  const vault = app.vault as unknown as App["vault"] & VaultInternals;
  const appInternals = app as unknown as AppInternals;
  let desktopPromise: Promise<PdfDesktopBackend> | null = null;

  const isMobileHost = (): boolean => Boolean(Platform.isMobile || appInternals.isMobile);
  const probeMobile = (): MobilePdfBackend | null => createMobilePdfBackend({ platform: Platform });

  const availability = (): ExportAvailability => {
    if (isMobileHost()) {
      if (probeMobile()) return { available: true, mode: "mobile" };
      return { available: false, mobileUnsupported: true, reason: MOBILE_VERSION_REASON };
    }
    if (typeof window === "undefined" || typeof window.open !== "function") {
      return { available: false, reason: NO_WINDOW_REASON };
    }
    return { available: true, mode: "desktop" };
  };

  const vaultBasePath = (): string | null => {
    const base = (app.vault.adapter as { getBasePath?: () => unknown }).getBasePath?.();
    return typeof base === "string" && base ? base : null;
  };

  const loadDesktop = async (): Promise<PdfDesktopBackend | null> => {
    if (isMobileHost()) return null;
    if (!desktopPromise) {
      desktopPromise = import("./desktop/pdf-desktop.ts").then(mod => mod.createDesktopPdfBackend({ requireApiVersion, vaultRoot: vaultBasePath }));
    }
    return desktopPromise;
  };

  const loadMobilePdf = async (): Promise<MobilePdfBackend | null> => {
    if (!isMobileHost()) return null;
    return probeMobile();
  };

  const readData = async (path: string): Promise<Record<string, unknown> | null> => {
    if (!await app.vault.adapter.exists(path)) return null;
    let raw: string;
    try {
      raw = await app.vault.adapter.read(path);
    } catch (error) {
      if ((error as { code?: string } | null)?.code === "ENOENT") return null;
      throw error;
    }
    try {
      const found: unknown = JSON.parse(raw);
      return isPlainObject(found) ? found : null;
    } catch (error) {
      console.error(error);
      return null;
    }
  };

  const getNoteByPath = (notePath: string): ExportNoteRef | null => {
    const found = app.vault.getAbstractFileByPath(notePath);
    return found instanceof TFile && found.extension === "md" ? toNoteRef(found) : null;
  };

  return {
    isMacOS: Boolean(Platform.isMacOS),
    availability,
    desktop: loadDesktop,
    mobilePdf: loadMobilePdf,
    markdownPlace: pack => createMarkdownPlace(loadDesktop, guardedExportVault(app.vault, checkCreation), pack),
    paperLocale,
    getVaultName: () => app.vault.getName(),
    getVaultConfig: key => {
      try {
        return vault.getConfig?.(key);
      } catch {
        return undefined;
      }
    },

    async readOldChoices() {
      const { dir, id } = plugin.manifest, plugins = app.vault.configDir + "/plugins/";
      const [own, old] = await Promise.all([readData((dir ?? plugins + id) + "/data.json"), readData(plugins + "orbit-pdf/data.json")]);
      const current = validPdfFields(own?.exportPdf);
      const personal = { pageSize: "A4", pageBackground: true };
      if (old) return { ...personal, ...validPdfFields(old), ...current };
      if (!Object.keys(current).length && (await readData(plugins + "orbit-pdf/manifest.json"))?.id === "orbit-pdf") {
        return { ...personal, usePersonalVaultDefaults: true };
      }
      return current;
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
      return () => {
        active = false;
        if (proto.printToPdf === replacement) proto.printToPdf = orig;
      };
    },

    onCssChange(handler) {
      const ref = app.workspace.on("css-change", handler);
      return () => app.workspace.offref(ref);
    },

    getNoteByPath,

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
      container.dataset.orbitPaper = "";
      const comp = lifetime instanceof LifetimeBridge ? lifetime.component : new Component();
      await MarkdownRenderer.render(app, markdown, container, sourcePath, comp);
    },

    finishRenderMath: () => finishRenderMath(),

    async formulas() {
      await loadMathJax();
      return (latex, block) => {
        const drawn = renderMath(latex, block);
        void finishRenderMath();
        return drawn;
      };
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
      return resolveLinkPath(linkpath, sourcePath, app);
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
