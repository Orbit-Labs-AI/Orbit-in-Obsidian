export { plainIdeographs } from "./cjk-text.ts";
export { ExportDialogController, buildOptions, type ExportDialogOwner } from "./dialog.ts";
export {
  PrintDocument,
  printRenderedPageToBytes,
  renderNotesToPdfBytes,
  sleep,
  type PdfEngineHost,
  type RenderedPageInput,
} from "./engine.ts";
export { createTranslator, isZhLanguage, type TranslateFn } from "./i18n.ts";
export {
  BASE_CSS,
  CJK_RE,
  FONTS,
  ICONS,
  MAC_CJK,
  MATH_SEL,
  PENDING,
  PRINTED_LINE_PX,
  PX,
  SCAFFOLD,
  cjkFallbackFonts,
  computeGeometry,
  dirOf,
  fitZoom,
  flattenRules,
  fontChoices,
  fontList,
  loadLinkedStyles,
  mm,
  normH,
  num,
  parsePageRange,
  qStr,
  rebaseUrls,
  resetInstalledFontCache,
  rewriteCssText,
  rewriteMedia,
  sheetCss,
  tplContent,
  type FontEntry,
  type PageGeometry,
  type PageRangeResult,
  type TemplateVars,
} from "./layout.ts";
export { ExportPdfModule, type ExportFileResult } from "./module.ts";
export {
  PREVIEW_CANVASES_MAX,
  PREVIEW_CANVAS_MAX_PIXELS,
  PdfPreview,
  type PdfPreviewInfo,
  type PdfPreviewOptions,
} from "./preview.ts";
export { repairPdfBytes } from "./repair.ts";
export {
  DEFAULT_SETTINGS,
  MARGINS,
  MAX_PAGE_MM,
  PAPER,
  PLUGIN_KEYS,
  applyObsidianPdfExportConfig,
  clamp,
  cleanName,
  settingsFrom,
  settingsKey,
} from "./settings.ts";
