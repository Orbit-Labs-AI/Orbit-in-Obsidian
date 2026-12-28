import type { StillLanguage } from "../../../shared/still.ts";
import type {
  StillColors,
  StillContents,
  StillCover,
  StillFonts,
  StillHeaderFooter,
  StillPaper,
  StillPaperSize,
  StillSizes,
  StillSpacing,
  StillTheme,
} from "../../../shared/still-theme.ts";

export type StillThemePatch = {
  readonly id?: string;
  readonly name?: string;
  readonly language?: StillLanguage;
  readonly fonts?: Partial<StillFonts>;
  readonly sizes?: Partial<StillSizes>;
  readonly colors?: Partial<StillColors>;
  readonly spacing?: Partial<StillSpacing>;
  readonly paper?: Partial<Omit<StillPaper, "marginsMm">> & {
    readonly marginsMm?: Partial<StillPaper["marginsMm"]>;
  };
  readonly headerFooter?: Partial<StillHeaderFooter>;
  readonly cover?: Partial<StillCover>;
  readonly contents?: Partial<StillContents>;
  readonly tableStyle?: StillTheme["tableStyle"];
};

export type LocaleKind = "zh-CN" | "zh-TW" | "en";

export type LocaleLabels = {
  readonly kind: LocaleKind;
  readonly unsupportedLanguage?: string;
  readonly tocTitle: string;
  readonly authorPrefix: string;
  readonly datePrefix: string;
  readonly pagePrefix: string;
  readonly pageSuffix: string;
  readonly totalPagesPrefix: string;
  readonly totalPagesSuffix: string;
  readonly defaultStateLabel: string;
  readonly defaultStateValue: string;
};

export function isCjkLanguage(language: string | undefined): boolean {
  if (!language) return false;
  const low = language.trim().toLowerCase();
  return low.startsWith("zh") || low.startsWith("ja") || low.startsWith("ko");
}

export function defaultPaperForLanguage(language: string | undefined): StillPaperSize {
  const low = (language ?? "").trim().toLowerCase();
  if (low === "en-us" || low === "en-ca") return "Letter";
  return "A4";
}

export function resolveLocale(language: string | undefined): LocaleLabels {
  const raw = (language ?? "").trim();
  const low = raw.toLowerCase();
  if (low === "zh-tw" || low === "zh-hk" || low === "zh-mo" || low.startsWith("zh-hant")) {
    return {
      kind: "zh-TW",
      tocTitle: "目錄",
      authorPrefix: "作者：",
      datePrefix: "日期：",
      pagePrefix: "第 ",
      pageSuffix: " 頁",
      totalPagesPrefix: " / 共 ",
      totalPagesSuffix: " 頁",
      defaultStateLabel: "狀態",
      defaultStateValue: "快照",
    };
  }
  if (low === "zh" || low.startsWith("zh-")) {
    return {
      kind: "zh-CN",
      tocTitle: "目录",
      authorPrefix: "作者：",
      datePrefix: "日期：",
      pagePrefix: "第 ",
      pageSuffix: " 页",
      totalPagesPrefix: " / 共 ",
      totalPagesSuffix: " 页",
      defaultStateLabel: "状态",
      defaultStateValue: "快照",
    };
  }
  const isEnglish = !raw || low === "en" || low.startsWith("en-");
  return {
    kind: "en",
    ...(isEnglish ? {} : { unsupportedLanguage: raw }),
    tocTitle: "Contents",
    authorPrefix: "Author: ",
    datePrefix: "Date: ",
    pagePrefix: "Page ",
    pageSuffix: "",
    totalPagesPrefix: " of ",
    totalPagesSuffix: "",
    defaultStateLabel: "State",
    defaultStateValue: "Snapshot",
  };
}

export const zhReportTheme: StillTheme = {
  id: "zh-report",
  name: "中文报告",
  language: "zh-CN",
  fonts: {
    latin: { primary: "Times New Roman", fallback: "Georgia" },
    eastAsia: { primary: "Songti SC", fallback: "SimSun" },
    headingLatin: { primary: "Helvetica Neue", fallback: "Calibri" },
    headingEastAsia: { primary: "PingFang SC", fallback: "Microsoft YaHei" },
    tableLatin: { primary: "Helvetica Neue", fallback: "Arial" },
    tableEastAsia: { primary: "Songti SC", fallback: "SimSun" },
    mono: { primary: "Menlo", fallback: "Consolas" },
  },
  sizes: {
    bodyPt: 10.5,
    h1Pt: 18,
    h2Pt: 14,
    h3Pt: 12,
    h4Pt: 11,
    h5Pt: 10.5,
    h6Pt: 10,
    codePt: 9,
    tablePt: 9.5,
    footnotePt: 8.5,
    captionPt: 9,
    headerFooterPt: 8.5,
    coverTitlePt: 26,
    coverSubtitlePt: 13,
  },
  colors: {
    text: "#1F2328",
    muted: "#59636E",
    heading: "#102A43",
    accent: "#1D4ED8",
    link: "#1D4ED8",
    border: "#CBD5E1",
    subtleBg: "#F8FAFC",
    codeBg: "#F4F6F8",
    codeText: "#1F2328",
    highlightBg: "#FEF08A",
    tableHeaderBg: "#F1F5F9",
    tableStripeBg: "#F8FAFC",
  },
  spacing: {
    lineHeight: 1.5,
    paragraphBeforePt: 0,
    paragraphAfterPt: 6,
    firstLineIndentChars: 2,
    headingBeforePt: [20, 16, 12, 10, 8, 8],
    headingAfterPt: [8, 6, 4, 4, 3, 3],
    justify: true,
    cjkAutoSpace: true,
    cjkPunctuationRules: true,
  },
  paper: {
    size: "A4",
    orientation: "portrait",
    marginsMm: { top: 25.4, bottom: 25.4, left: 26, right: 26 },
  },
  headerFooter: {
    showHeader: true,
    showFooter: true,
    showPageNumber: true,
    showTotalPages: true,
    differentFirstPage: true,
  },
  cover: {
    enabled: true,
    showAuthor: true,
    showDate: true,
    showSummary: true,
    style: "accent-bar",
  },
  contents: {
    enabled: "auto",
    minHeadings: 5,
    title: "目录",
    maxLevel: 3,
    pageBreakAfter: true,
  },
  tableStyle: "three-line",
};

export const zhGridTheme: StillTheme = mergeTheme(zhReportTheme, {
  id: "zh-grid",
  name: "中文网格报告",
  tableStyle: "grid",
});

export const zhNoteTheme: StillTheme = mergeTheme(zhReportTheme, {
  id: "zh-note",
  name: "中文笔记",
  cover: { enabled: false },
  contents: { enabled: "auto", minHeadings: 5, pageBreakAfter: true },
});

export const enReportTheme: StillTheme = {
  id: "en-report",
  name: "English Report",
  language: "en-US",
  fonts: {
    latin: { primary: "Georgia", fallback: "Times New Roman" },
    eastAsia: { primary: "PingFang SC", fallback: "Microsoft YaHei" },
    headingLatin: { primary: "Helvetica Neue", fallback: "Calibri" },
    headingEastAsia: { primary: "PingFang SC", fallback: "Microsoft YaHei" },
    tableLatin: { primary: "Helvetica Neue", fallback: "Arial" },
    tableEastAsia: { primary: "PingFang SC", fallback: "Microsoft YaHei" },
    mono: { primary: "Menlo", fallback: "Consolas" },
  },
  sizes: {
    bodyPt: 10.5,
    h1Pt: 20,
    h2Pt: 15,
    h3Pt: 12.5,
    h4Pt: 11,
    h5Pt: 10.5,
    h6Pt: 10,
    codePt: 9,
    tablePt: 9.5,
    footnotePt: 8.5,
    captionPt: 9,
    headerFooterPt: 8.5,
    coverTitlePt: 28,
    coverSubtitlePt: 13.5,
  },
  colors: {
    text: "#1F2937",
    muted: "#6B7280",
    heading: "#0F172A",
    accent: "#2563EB",
    link: "#1D4ED8",
    border: "#D1D5DB",
    subtleBg: "#F9FAFB",
    codeBg: "#F3F4F6",
    codeText: "#111827",
    highlightBg: "#FEF08A",
    tableHeaderBg: "#EFF6FF",
    tableStripeBg: "#F8FAFC",
  },
  spacing: {
    lineHeight: 1.35,
    paragraphBeforePt: 0,
    paragraphAfterPt: 7,
    firstLineIndentChars: 0,
    headingBeforePt: [20, 15, 11, 9, 8, 6],
    headingAfterPt: [7, 5, 4, 3, 3, 2],
    justify: false,
    cjkAutoSpace: true,
    cjkPunctuationRules: true,
  },
  paper: {
    size: "Letter",
    orientation: "portrait",
    marginsMm: { top: 25.4, bottom: 25.4, left: 25.4, right: 25.4 },
  },
  headerFooter: {
    showHeader: true,
    showFooter: true,
    showPageNumber: true,
    showTotalPages: true,
    differentFirstPage: true,
  },
  cover: {
    enabled: true,
    showAuthor: true,
    showDate: true,
    showSummary: true,
    style: "clean",
  },
  contents: {
    enabled: "auto",
    minHeadings: 5,
    title: "Contents",
    maxLevel: 3,
    pageBreakAfter: true,
  },
  tableStyle: "grid",
};

export const enNoteTheme: StillTheme = mergeTheme(enReportTheme, {
  id: "en-note",
  name: "English Note",
  cover: { enabled: false },
  contents: { enabled: "auto", minHeadings: 5, pageBreakAfter: true },
});

export const academicPaperTheme: StillTheme = {
  id: "academic-paper",
  name: "Academic Paper",
  language: "en-US",
  fonts: {
    latin: { primary: "Times New Roman", fallback: "Georgia" },
    eastAsia: { primary: "Songti SC", fallback: "SimSun" },
    headingLatin: { primary: "Times New Roman", fallback: "Georgia" },
    headingEastAsia: { primary: "Songti SC", fallback: "SimSun" },
    tableLatin: { primary: "Times New Roman", fallback: "Times New Roman" },
    tableEastAsia: { primary: "Songti SC", fallback: "SimSun" },
    mono: { primary: "Menlo", fallback: "Consolas" },
  },
  sizes: {
    bodyPt: 10.5,
    h1Pt: 15,
    h2Pt: 12.5,
    h3Pt: 11,
    h4Pt: 10.5,
    h5Pt: 10,
    h6Pt: 9.5,
    codePt: 8.5,
    tablePt: 9,
    footnotePt: 8.5,
    captionPt: 9,
    headerFooterPt: 8.5,
    coverTitlePt: 18,
    coverSubtitlePt: 11.5,
  },
  colors: {
    text: "#111827",
    muted: "#4B5563",
    heading: "#111827",
    accent: "#1E3A8A",
    link: "#1E40AF",
    border: "#9CA3AF",
    subtleBg: "#F9FAFB",
    codeBg: "#F3F4F6",
    codeText: "#111827",
    highlightBg: "#FEF08A",
    tableHeaderBg: "#F3F4F6",
    tableStripeBg: "#F9FAFB",
  },
  spacing: {
    lineHeight: 1.4,
    paragraphBeforePt: 0,
    paragraphAfterPt: 6,
    firstLineIndentChars: 0,
    headingBeforePt: [16, 13, 10, 8, 6, 6],
    headingAfterPt: [6, 4, 3, 3, 2, 2],
    justify: true,
    cjkAutoSpace: true,
    cjkPunctuationRules: true,
  },
  paper: {
    size: "A4",
    orientation: "portrait",
    marginsMm: { top: 25.4, bottom: 25.4, left: 25.4, right: 25.4 },
  },
  headerFooter: {
    showHeader: true,
    showFooter: true,
    showPageNumber: true,
    showTotalPages: false,
    differentFirstPage: true,
  },
  cover: {
    enabled: false,
    showAuthor: true,
    showDate: true,
    showSummary: true,
    style: "academic",
  },
  contents: {
    enabled: false,
    title: "Contents",
    maxLevel: 3,
    pageBreakAfter: false,
  },
  tableStyle: "three-line",
};

export function themeForLanguage(language: StillLanguage | undefined): StillTheme {
  const effectiveLang = language?.trim() || "en-US";
  const base = isCjkLanguage(effectiveLang) ? zhNoteTheme : enNoteTheme;
  const locale = resolveLocale(effectiveLang);
  return mergeTheme(base, {
    language: effectiveLang,
    paper: { size: defaultPaperForLanguage(effectiveLang) },
    contents: { title: locale.tocTitle },
  });
}

export function mergeTheme(base: StillTheme, patch: StillThemePatch): StillTheme {
  return {
    id: patch.id ?? base.id,
    name: patch.name ?? base.name,
    language: patch.language ?? base.language,
    fonts: { ...base.fonts, ...patch.fonts },
    sizes: { ...base.sizes, ...patch.sizes },
    colors: { ...base.colors, ...patch.colors },
    spacing: { ...base.spacing, ...patch.spacing },
    paper: {
      size: patch.paper?.size ?? base.paper.size,
      orientation: patch.paper?.orientation ?? base.paper.orientation,
      marginsMm: { ...base.paper.marginsMm, ...patch.paper?.marginsMm },
    },
    headerFooter: { ...base.headerFooter, ...patch.headerFooter },
    cover: { ...base.cover, ...patch.cover },
    contents: { ...base.contents, ...patch.contents },
    tableStyle: patch.tableStyle ?? base.tableStyle,
  };
}

export function paperDimensionsMm(size: StillPaperSize, orientation: "portrait" | "landscape"): { widthMm: number; heightMm: number } {
  let widthMm: number;
  let heightMm: number;
  if (typeof size === "object") {
    widthMm = Math.max(80, size.widthMm);
    heightMm = Math.max(80, size.heightMm);
  } else if (size === "Letter") {
    widthMm = 215.9;
    heightMm = 279.4;
  } else if (size === "A5") {
    widthMm = 148;
    heightMm = 210;
  } else if (size === "B5") {
    widthMm = 176;
    heightMm = 250;
  } else if (size === "Legal") {
    widthMm = 215.9;
    heightMm = 355.6;
  } else if (size === "Tabloid") {
    widthMm = 279.4;
    heightMm = 431.8;
  } else {
    widthMm = 210;
    heightMm = 297;
  }
  return orientation === "landscape"
    ? { widthMm: Math.max(widthMm, heightMm), heightMm: Math.min(widthMm, heightMm) }
    : { widthMm: Math.min(widthMm, heightMm), heightMm: Math.max(widthMm, heightMm) };
}
