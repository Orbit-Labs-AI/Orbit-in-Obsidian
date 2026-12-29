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

export function defaultPaperForLanguage(language: string | undefined): "A4" | "Letter" {
  const low = (language ?? "").trim().toLowerCase();
  if (low === "en-us" || low === "en-ca") return "Letter";
  return "A4";
}
