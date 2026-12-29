import type * as DocxModule from "docx";
import type * as DocxMathModule from "docx/math";
import type { StillTheme } from "../../../shared/still-theme.ts";
import type { Still, StillListItem } from "../../../shared/still.ts";
import type { LocaleLabels } from "./themes.ts";

import type { TablePlan } from "./table-layout.ts";

export type WordExportWarningCode =
  | "math-fallback"
  | "math-partial"
  | "invalid-url"
  | "missing-bookmark"
  | "missing-footnote"
  | "duplicate-footnote"
  | "unsupported-in-footnote"
  | "svg-without-fallback"
  | "empty-image"
  | "invalid-image"
  | "wide-table-scaled"
  | "header-rowspan-ignored"
  | "table-cell-overflow"
  | "unsupported-language-labels"
  | "unknown-block";

export type WordExportWarning = {
  readonly code: WordExportWarningCode;
  readonly message: string;
  readonly detail?: string;
};

export type WordExportOptions = {
  readonly theme?: StillTheme;
  readonly availableFonts?: ReadonlySet<string>;
};

export type WordExportStats = {
  readonly blocks: number;
  readonly headings: number;
  readonly tables: number;
  readonly formulas: number;
  readonly formulaFallbacks: number;
  readonly pictures: number;
  readonly footnotes: number;
  readonly durationMs: number;
};

export type WordExportResult = {
  readonly bytes: Uint8Array;
  readonly warnings: readonly WordExportWarning[];
  readonly stats: WordExportStats;
};

export type BuildContext = {
  readonly docx: typeof DocxModule;
  readonly math: typeof DocxMathModule;
  readonly theme: StillTheme;
  readonly effectiveLanguage: string;
  readonly cjk: boolean;
  readonly locale: LocaleLabels;
  readonly warnings: WordExportWarning[];
  readonly bookmarkById: Map<string, string>;
  readonly blockBookmarks: Map<Still, string>;
  readonly itemBookmarks: Map<StillListItem, string>;
  readonly footnoteIdMap: Map<string, number>;
  readonly orderedStartConfigs: Map<string, { readonly level: number; readonly start: number }>;
  listInstance: number;
  inFootnote: boolean;
  quoteDepth: number;
  nextTable: TablePlan | undefined;
  readonly stats: { -readonly [K in Exclude<keyof WordExportStats, "durationMs">]: number };
};
