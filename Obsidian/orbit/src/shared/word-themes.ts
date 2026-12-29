import type { StillLanguage } from "./still.ts";
import type { StillPaper, StillPaperSize, StillTheme } from "./still-theme.ts";
const songti = { primary: "Songti SC", fallback: "SimSun" };
const pingFang = { primary: "PingFang SC", fallback: "Microsoft YaHei" };
const mmToTwip = (mm: number) => Math.round((mm / 25.4) * 1440);

type PaperPatch = Partial<Omit<StillPaper, "marginsMm">> & { readonly marginsMm?: Partial<StillPaper["marginsMm"]> };

export type StillThemePatch = {
  [K in keyof StillTheme]?: K extends "paper" ? PaperPatch
    : StillTheme[K] extends object ? Partial<StillTheme[K]> : StillTheme[K];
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

export function defaultPaperForLanguage(language: string | undefined): "A4" | "Letter" {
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
    eastAsia: songti,
    headingLatin: { primary: "Helvetica Neue", fallback: "Calibri" },
    headingEastAsia: pingFang,
    tableLatin: { primary: "Helvetica Neue", fallback: "Arial" },
    tableEastAsia: songti,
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
});

export const enReportTheme: StillTheme = {
  ...zhReportTheme,
  id: "en-report",
  name: "English Report",
  language: "en-US",
  fonts: {
    ...zhReportTheme.fonts,
    latin: { primary: "Georgia", fallback: "Times New Roman" },
    eastAsia: pingFang,
    tableEastAsia: pingFang,
  },
  sizes: {
    ...zhReportTheme.sizes,
    h1Pt: 20,
    h2Pt: 15,
    h3Pt: 12.5,
    coverTitlePt: 28,
    coverSubtitlePt: 13.5,
  },
  colors: {
    ...zhReportTheme.colors,
    text: "#1F2937",
    muted: "#6B7280",
    heading: "#0F172A",
    accent: "#2563EB",
    border: "#D1D5DB",
    subtleBg: "#F9FAFB",
    codeBg: "#F3F4F6",
    codeText: "#111827",
    tableHeaderBg: "#EFF6FF",
  },
  spacing: {
    ...zhReportTheme.spacing,
    lineHeight: 1.35,
    paragraphAfterPt: 7,
    firstLineIndentChars: 0,
    headingBeforePt: [20, 15, 11, 9, 8, 6],
    headingAfterPt: [7, 5, 4, 3, 3, 2],
    justify: false,
  },
  paper: {
    ...zhReportTheme.paper,
    size: "Letter",
    marginsMm: { top: 25.4, bottom: 25.4, left: 25.4, right: 25.4 },
  },
  cover: { ...zhReportTheme.cover, style: "clean" },
  contents: { ...zhReportTheme.contents, title: "Contents" },
  tableStyle: "grid",
};

export const enNoteTheme: StillTheme = mergeTheme(enReportTheme, {
  id: "en-note",
  name: "English Note",
  cover: { enabled: false },
});

export const academicPaperTheme: StillTheme = {
  ...zhReportTheme,
  id: "academic-paper",
  name: "Academic Paper",
  language: "en-US",
  fonts: {
    ...zhReportTheme.fonts,
    headingLatin: zhReportTheme.fonts.latin,
    headingEastAsia: songti,
    tableLatin: { primary: "Times New Roman", fallback: "Times New Roman" },
  },
  sizes: {
    ...zhReportTheme.sizes,
    h1Pt: 15,
    h2Pt: 12.5,
    h3Pt: 11,
    h4Pt: 10.5,
    h5Pt: 10,
    h6Pt: 9.5,
    codePt: 8.5,
    tablePt: 9,
    coverTitlePt: 18,
    coverSubtitlePt: 11.5,
  },
  colors: {
    ...zhReportTheme.colors,
    text: "#111827",
    muted: "#4B5563",
    heading: "#111827",
    accent: "#1E3A8A",
    link: "#1E40AF",
    border: "#9CA3AF",
    subtleBg: "#F9FAFB",
    codeBg: "#F3F4F6",
    codeText: "#111827",
    tableHeaderBg: "#F3F4F6",
    tableStripeBg: "#F9FAFB",
  },
  spacing: {
    ...zhReportTheme.spacing,
    lineHeight: 1.4,
    firstLineIndentChars: 0,
    headingBeforePt: [16, 13, 10, 8, 6, 6],
    headingAfterPt: [6, 4, 3, 3, 2, 2],
  },
  paper: { ...zhReportTheme.paper, marginsMm: enReportTheme.paper.marginsMm },
  headerFooter: { ...zhReportTheme.headerFooter, showTotalPages: false },
  cover: { ...zhReportTheme.cover, enabled: false, style: "academic" },
  contents: { enabled: false, title: "Contents", maxLevel: 3, pageBreakAfter: false },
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
    ...base,
    ...patch,
    fonts: { ...base.fonts, ...patch.fonts },
    sizes: { ...base.sizes, ...patch.sizes },
    colors: { ...base.colors, ...patch.colors },
    spacing: { ...base.spacing, ...patch.spacing },
    paper: {
      ...base.paper,
      ...patch.paper,
      marginsMm: { ...base.paper.marginsMm, ...patch.paper?.marginsMm },
    },
    headerFooter: { ...base.headerFooter, ...patch.headerFooter },
    cover: { ...base.cover, ...patch.cover },
    contents: { ...base.contents, ...patch.contents },
  };
}


const paperSizes = {
  Letter: [215.9, 279.4],
  A4: [210, 297],
  A5: [148, 210],
  B5: [176, 250],
  Legal: [215.9, 355.6],
  Tabloid: [279.4, 431.8],
} as const;

export function paperDimensionsMm(size: StillPaperSize, orientation: StillPaper["orientation"]) {
  const [width, height] = typeof size === "object"
    ? [Math.max(80, size.widthMm), Math.max(80, size.heightMm)] as const
    : paperSizes[size];
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  return orientation === "landscape"
    ? { widthMm: long, heightMm: short }
    : { widthMm: short, heightMm: long };
}

export function textArea({ paper }: StillTheme, orientation = paper.orientation) {
  const { widthMm, heightMm } = paperDimensionsMm(paper.size, orientation);
  const { left, right, top, bottom } = paper.marginsMm;
  return {
    width: Math.max(2880, mmToTwip(widthMm - left - right)),
    height: Math.max(2880, mmToTwip(heightMm - top - bottom)),
  };
}
