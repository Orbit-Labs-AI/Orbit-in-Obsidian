import type {
  PdfBreakBefore,
  PdfInternalLinksMode,
  PdfMarginPreset,
  PdfMultiMode,
  PdfPaperSize,
  PdfSettings,
  PdfThemeMode,
  PdfZoomMode,
} from "../../../platform/export-adapter.ts";

export const PAPER: Readonly<Record<Exclude<PdfPaperSize, "Custom" | "Single">, readonly [number, number]>> = Object.freeze({
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  B5: [176, 250],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
  Tabloid: [279.4, 431.8],
});

export const MARGINS: Readonly<Record<Exclude<PdfMarginPreset, "custom">, readonly [number, number, number, number]>> = Object.freeze({
  normal: [20, 18, 20, 18],
  narrow: [12.7, 12.7, 12.7, 12.7],
  wide: [25.4, 31.8, 25.4, 31.8],
  none: [0, 0, 0, 0],
});

export const MAX_PAGE_MM = 5000;
export const PLUGIN_KEYS: readonly (keyof PdfSettings)[] = Object.freeze(["replaceBuiltin", "customCss", "lastDir"]);

export const DEFAULT_SETTINGS: Readonly<PdfSettings> = Object.freeze({
  replaceBuiltin: true,
  pageSize: "A4",
  customWidth: 210,
  customHeight: 297,
  landscape: false,
  margin: "normal",
  marginTop: 20,
  marginRight: 18,
  marginBottom: 20,
  marginLeft: 18,
  zoomMode: "manual",
  scale: 100,
  theme: "light",
  pageBackground: true,
  includeTitle: true,
  showProperties: false,
  outline: true,
  expandCallouts: true,
  wrapCode: true,
  fitWide: true,
  avoidBreaks: true,
  breakBefore: "none",
  headerLeft: "",
  headerCenter: "",
  headerRight: "",
  footerLeft: "",
  footerCenter: "{{page}} / {{pages}}",
  footerRight: "",
  hfFontSize: 9,
  fontFamily: "",
  cjkFont: "",
  fontSize: 0,
  internalLinks: "obsidian",
  usePrintStyles: false,
  customCss: "",
  openAfterExport: true,
  multiMode: "merge",
  lastDir: "",
});

const PAGE_SIZES = new Set<string>(["A3", "A4", "A5", "B5", "Letter", "Legal", "Tabloid", "Custom", "Single"]);
const MARGIN_PRESETS = new Set<string>(["normal", "narrow", "wide", "none", "custom"]);
const ZOOM_MODES = new Set<string>(["manual", "match"]);
const THEME_MODES = new Set<string>(["light", "dark", "app"]);
const BREAK_MODES = new Set<string>(["none", "h1", "h2", "hr"]);
const LINK_MODES = new Set<string>(["obsidian", "plain"]);
const MULTI_MODES = new Set<string>(["merge", "separate"]);

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function cleanName(value: unknown): string {
  return String(value ?? "").replace(/[\\/:*?"<>|]/g, " ").trim() || "export";
}

export function settingsFrom(data: Record<string, unknown> | null | undefined): PdfSettings {
  const out: PdfSettings = { ...DEFAULT_SETTINGS };
  if (!data || typeof data !== "object") return out;
  const assign = <K extends keyof PdfSettings>(key: K, value: PdfSettings[K]): void => {
    out[key] = value;
  };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof PdfSettings)[]) {
    const raw = data[key];
    const fallback = DEFAULT_SETTINGS[key];
    if (typeof raw !== typeof fallback) continue;
    if (typeof raw === "number" && !Number.isFinite(raw)) continue;
    if (key === "pageSize" && !PAGE_SIZES.has(raw as string)) continue;
    if (key === "margin" && !MARGIN_PRESETS.has(raw as string)) continue;
    if (key === "zoomMode" && !ZOOM_MODES.has(raw as string)) continue;
    if (key === "theme" && !THEME_MODES.has(raw as string)) continue;
    if (key === "breakBefore" && !BREAK_MODES.has(raw as string)) continue;
    if (key === "internalLinks" && !LINK_MODES.has(raw as string)) continue;
    if (key === "multiMode" && !MULTI_MODES.has(raw as string)) continue;
    assign(key, raw as PdfSettings[typeof key]);
  }
  return out;
}

export function applyObsidianPdfExportConfig(settings: PdfSettings, rawConfig: unknown): PdfSettings {
  if (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig)) return settings;
  const cfg = rawConfig as Record<string, unknown>;
  const next: PdfSettings = { ...settings };
  if (typeof cfg.pageSize === "string" && Object.hasOwn(PAPER, cfg.pageSize)) {
    next.pageSize = cfg.pageSize as PdfPaperSize;
  }
  if (typeof cfg.landscape === "boolean") next.landscape = cfg.landscape;
  if (typeof cfg.includeName === "boolean") next.includeTitle = cfg.includeName;
  if (typeof cfg.downscalePercent === "number" && Number.isFinite(cfg.downscalePercent)) {
    next.scale = clamp(cfg.downscalePercent, 30, 200);
  }
  if (cfg.margin === "1" || cfg.margin === "2") {
    next.margin = cfg.margin === "1" ? "none" : "narrow";
  }
  return next;
}

export function settingsKey(settings: PdfSettings): string {
  const { openAfterExport: _a, multiMode: _b, lastDir: _c, replaceBuiltin: _d, ...rest } = settings;
  return JSON.stringify(rest);
}

export function isPaperPreset(value: string): value is Exclude<PdfPaperSize, "Custom" | "Single"> {
  return Object.hasOwn(PAPER, value);
}

export function isMarginPreset(value: string): value is Exclude<PdfMarginPreset, "custom"> {
  return Object.hasOwn(MARGINS, value);
}

export type {
  PdfBreakBefore,
  PdfInternalLinksMode,
  PdfMarginPreset,
  PdfMultiMode,
  PdfPaperSize,
  PdfSettings,
  PdfThemeMode,
  PdfZoomMode,
};
