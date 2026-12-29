import type * as DocxModule from "docx";
import type * as DocxMathModule from "docx/math";
import type { StillTheme } from "../../shared/still-theme.ts";
import type { Still, StillListItem } from "../../shared/still.ts";
import type {
  WordExportResult,
  WordExportStats,
  WordExportWarning,
  WordExportWarningCode,
} from "../../shared/word-export.ts";
import type { TablePlan } from "./table-layout.ts";
import type { LocaleLabels } from "./themes.ts";

export type {
  WordExportResult,
  WordExportStats,
  WordExportWarning,
  WordExportWarningCode,
};

export type DocxApi = Pick<
  typeof DocxModule,
  | "AlignmentType"
  | "Bookmark"
  | "BorderStyle"
  | "BuilderElement"
  | "Document"
  | "ExternalHyperlink"
  | "Footer"
  | "FootnoteReferenceRun"
  | "Header"
  | "ImageRun"
  | "InternalHyperlink"
  | "LevelFormat"
  | "LevelSuffix"
  | "LineRuleType"
  | "Packer"
  | "PageNumber"
  | "PageOrientation"
  | "Paragraph"
  | "ShadingType"
  | "Table"
  | "TableCell"
  | "TableLayoutType"
  | "TableRow"
  | "TextRun"
  | "UnderlineType"
  | "VerticalAlign"
  | "VerticalMergeType"
  | "WidthType"
>;

export type DocxMathApi = Pick<typeof DocxMathModule, "Math" | "MathParagraph" | "latexToMath">;

export type WordExportOptions = {
  readonly theme?: StillTheme;
  readonly availableFonts?: ReadonlySet<string>;
};

export type BuildContext = {
  readonly docx: DocxApi;
  readonly math: DocxMathApi;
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
