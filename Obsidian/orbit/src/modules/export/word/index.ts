export {
  exportWord,
  type WordExportOptions,
  type WordExportResult,
  type WordExportStats,
  type WordExportWarning,
  type WordExportWarningCode,
} from "./export.ts";
export {
  academicPaperTheme,
  defaultPaperForLanguage,
  enNoteTheme,
  enReportTheme,
  isCjkLanguage,
  mergeTheme,
  paperDimensionsMm,
  resolveLocale,
  themeForLanguage,
  zhGridTheme,
  zhNoteTheme,
  zhReportTheme,
  type LocaleKind,
  type LocaleLabels,
  type StillThemePatch,
} from "./themes.ts";
export { buildFontTableXml } from "./fonts.ts";
export { buildStylesXml } from "./styles.ts";
