export type StillAlign = "left" | "center" | "right";

export type StillLanguage = "zh-CN" | "zh-TW" | "en-US" | "en-GB" | (string & {});

export type StillRasterKind = "png" | "jpg" | "gif" | "bmp";

export type StillRasterImage = {
  readonly kind: StillRasterKind;
  readonly bytes: Uint8Array;
};

export type StillSvgImage = {
  readonly kind: "svg";
  readonly svg: string;
  readonly fallback?: {
    readonly kind: "png" | "jpg";
    readonly bytes: Uint8Array;
  };
};

export type StillImageData = StillRasterImage | StillSvgImage;

export type StillRun =
  | {
      readonly is: "text";
      readonly text: string;
      readonly bold?: true;
      readonly italic?: true;
      readonly code?: true;
      readonly highlight?: true | string;
      readonly struck?: true;
      readonly underline?: true;
      readonly sup?: true;
      readonly sub?: true;
    }
  | {
      readonly is: "link";
      readonly to: string;
      readonly runs: readonly StillRun[];
      readonly title?: string;
      readonly internal?: true;
    }
  | {
      readonly is: "footnote";
      readonly id: string;
    }
  | {
      readonly is: "math";
      readonly latex: string;
    }
  | {
      readonly is: "picture";
      readonly data: StillImageData;
      readonly width: number;
      readonly height: number;
      readonly says: string;
    }
  | {
      readonly is: "break";
    };

export type StillText = string | readonly StillRun[];

export type StillListItem = (
  | { readonly text: string; readonly runs?: never }
  | { readonly runs: readonly StillRun[]; readonly text?: never }
) & {
  readonly level: number;
  readonly ordered?: boolean;
  readonly number?: number;
  readonly ticked?: boolean;
};

export type StillCellObject = {
  readonly content: StillText;
  readonly align?: StillAlign;
  readonly colSpan?: number;
  readonly rowSpan?: number;
};

export type StillCell = StillText | StillCellObject;

export type StillNumberItem = {
  readonly value: string;
  readonly label: string;
  readonly aside?: string;
};

export type StillStateTone = "neutral" | "info" | "ok" | "warn" | "bad";

export type StillTableData = {
  readonly head: readonly StillCell[];
  readonly align: readonly StillAlign[];
  readonly rows: readonly (readonly StillCell[])[];
  readonly levels?: readonly number[];
  readonly widths?: readonly number[];
  readonly caption?: StillText;
};

export type StillCalloutKind =
  | "note"
  | "abstract"
  | "info"
  | "todo"
  | "tip"
  | "success"
  | "question"
  | "warning"
  | "failure"
  | "danger"
  | "bug"
  | "example"
  | "quote"
  | (string & {});

export type Still =
  | { readonly is: "title"; readonly text: string; readonly id?: string }
  | {
      readonly is: "heading";
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly content: StillText;
      readonly id?: string;
    }
  | { readonly is: "text"; readonly text: string; readonly quiet?: true }
  | {
      readonly is: "paragraph";
      readonly runs: readonly StillRun[];
      readonly align?: StillAlign;
      readonly quiet?: true;
      readonly firstLineIndent?: boolean;
    }
  | ({ readonly is: "table" } & StillTableData)
  | {
      readonly is: "list";
      readonly ordered?: boolean;
      readonly start?: number;
      readonly items: readonly StillListItem[];
    }
  | { readonly is: "numbers"; readonly items: readonly StillNumberItem[] }
  | {
      readonly is: "quote";
      readonly blocks: readonly Still[];
      readonly attribution?: StillText;
    }
  | {
      readonly is: "callout";
      readonly kind: StillCalloutKind;
      readonly title?: StillText;
      readonly blocks: readonly Still[];
      readonly folded?: boolean;
    }
  | {
      readonly is: "code";
      readonly code: string;
      readonly language?: string;
      readonly title?: string;
    }
  | {
      readonly is: "math";
      readonly latex: string;
      readonly number?: string;
      readonly fallback?: {
        readonly data: StillImageData;
        readonly width: number;
        readonly height: number;
      };
    }
  | {
      readonly is: "picture";
      readonly data: StillImageData;
      readonly says: string;
      readonly width: number;
      readonly height: number;
      readonly caption?: StillText;
      readonly align?: StillAlign;
      readonly table?: StillTableData;
    }
  | {
      readonly is: "picture";
      readonly svg: string;
      readonly fallback?: {
        readonly kind: "png" | "jpg";
        readonly bytes: Uint8Array;
      };
      readonly says: string;
      readonly width: number;
      readonly height: number;
      readonly caption?: StillText;
      readonly align?: StillAlign;
      readonly table?: StillTableData;
    }
  | {
      readonly is: "state";
      readonly label: string;
      readonly value: string;
      readonly asOf?: string;
      readonly tone?: StillStateTone;
    }
  | { readonly is: "rule" }
  | { readonly is: "page-break" }
  | {
      readonly is: "group";
      readonly blocks: readonly Still[];
      readonly keepTogether?: boolean;
      readonly label?: string;
      readonly state?: string;
      readonly asOf?: string;
    };

export type StillFootnote = {
  readonly id: string;
  readonly blocks: readonly Still[];
};

export type StillMeta = {
  readonly title?: string;
  readonly subtitle?: string;
  readonly author?: string;
  readonly date?: string;
  readonly language?: StillLanguage;
  readonly subject?: string;
  readonly keywords?: readonly string[];
  readonly summary?: string;
};

export type StillDocument = {
  readonly meta: StillMeta;
  readonly blocks: readonly Still[];
  readonly footnotes?: readonly StillFootnote[];
};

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
  readonly body: number;
  readonly h1: number;
  readonly h2: number;
  readonly h3: number;
  readonly h4: number;
  readonly h5: number;
  readonly h6: number;
  readonly code: number;
  readonly table: number;
  readonly footnote: number;
  readonly caption: number;
  readonly headerFooter: number;
  readonly coverTitle: number;
  readonly coverSubtitle: number;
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
  readonly paragraphBefore: number;
  readonly paragraphAfter: number;
  readonly firstLineIndentChars: number;
  readonly headingBefore: readonly [number, number, number, number, number, number];
  readonly headingAfter: readonly [number, number, number, number, number, number];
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
  readonly enabled: boolean;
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

export function stillTextToRuns(text: StillText): readonly StillRun[] {
  if (typeof text === "string") {
    return text.length > 0 ? [{ is: "text", text }] : [];
  }
  return text;
}

export function stillRunsToPlain(runs: readonly StillRun[]): string {
  let out = "";
  for (const run of runs) {
    if (run.is === "text") out += run.text;
    else if (run.is === "link") out += stillRunsToPlain(run.runs);
    else if (run.is === "math") out += run.latex;
    else if (run.is === "picture") out += run.says;
    else if (run.is === "break") out += "\n";
  }
  return out;
}

export function stillTextToPlain(text: StillText): string {
  return typeof text === "string" ? text : stillRunsToPlain(text);
}

export function isStillCellObject(cell: StillCell): cell is StillCellObject {
  return typeof cell === "object" && !Array.isArray(cell);
}
