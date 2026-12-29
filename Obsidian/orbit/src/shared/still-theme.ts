import type { StillLanguage } from "./still.ts";

export type StillFontPair = {
  readonly primary: string;
  readonly fallback: string;
};

export type StillFonts = {
  readonly latin: StillFontPair;
  readonly eastAsia: StillFontPair;
  readonly headingLatin?: StillFontPair;
  readonly headingEastAsia?: StillFontPair;
  readonly tableLatin?: StillFontPair;
  readonly tableEastAsia?: StillFontPair;
  readonly mono: StillFontPair;
};

export type StillSizes = {
  readonly bodyPt: number;
  readonly h1Pt: number;
  readonly h2Pt: number;
  readonly h3Pt: number;
  readonly h4Pt: number;
  readonly h5Pt: number;
  readonly h6Pt: number;
  readonly codePt: number;
  readonly tablePt: number;
  readonly footnotePt: number;
  readonly captionPt: number;
  readonly headerFooterPt: number;
  readonly coverTitlePt: number;
  readonly coverSubtitlePt: number;
};

export type StillColors = {
  readonly text: string;
  readonly muted: string;
  readonly heading: string;
  readonly accent: string;
  readonly link: string;
  readonly border: string;
  readonly subtleBg: string;
  readonly codeBg: string;
  readonly codeText: string;
  readonly highlightBg: string;
  readonly tableHeaderBg: string;
  readonly tableStripeBg: string;
};

export type StillSpacing = {
  readonly lineHeight: number;
  readonly paragraphBeforePt: number;
  readonly paragraphAfterPt: number;
  readonly firstLineIndentChars: number;
  readonly headingBeforePt: readonly [number, number, number, number, number, number];
  readonly headingAfterPt: readonly [number, number, number, number, number, number];
  readonly justify: boolean;
  readonly cjkAutoSpace: boolean;
  readonly cjkPunctuationRules: boolean;
};

export type StillPaperSize =
  | "A4"
  | "Letter"
  | "A5"
  | "B5"
  | "Legal"
  | "Tabloid"
  | { readonly widthMm: number; readonly heightMm: number };

export type StillPaper = {
  readonly size: StillPaperSize;
  readonly orientation: "portrait" | "landscape";
  readonly marginsMm: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
  };
};

export type StillHeaderFooter = {
  readonly showHeader: boolean;
  readonly headerText?: string;
  readonly showFooter: boolean;
  readonly showPageNumber: boolean;
  readonly showTotalPages: boolean;
  readonly differentFirstPage: boolean;
};

export type StillCover = {
  readonly enabled: boolean;
  readonly showAuthor: boolean;
  readonly showDate: boolean;
  readonly showSummary: boolean;
  readonly style: "clean" | "accent-bar" | "academic";
};

export type StillContents = {
  readonly enabled: boolean | "auto";
  readonly minHeadings?: number;
  readonly title?: string;
  readonly maxLevel: 1 | 2 | 3 | 4 | 5 | 6;
  readonly pageBreakAfter: boolean;
};

export type StillTableStyle = "three-line" | "grid" | "minimal";

export type StillTheme = {
  readonly id: string;
  readonly name: string;
  readonly language: StillLanguage;
  readonly fonts: StillFonts;
  readonly sizes: StillSizes;
  readonly colors: StillColors;
  readonly spacing: StillSpacing;
  readonly paper: StillPaper;
  readonly headerFooter: StillHeaderFooter;
  readonly cover: StillCover;
  readonly contents: StillContents;
  readonly tableStyle: StillTableStyle;
};
