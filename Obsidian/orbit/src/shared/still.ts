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
      readonly widthPx: number;
      readonly heightPx: number;
      readonly says: string;
    }
  | {
      readonly is: "break";
    };

export type StillText = string | readonly StillRun[];

export type StillListItem = {
  readonly id?: string;
  readonly content: StillText;
  readonly number?: number;
  readonly ticked?: boolean;
  readonly blocks?: readonly Still[];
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
  | {
      readonly is: "title";
      readonly id?: string;
      readonly text: string;
    }
  | {
      readonly is: "heading";
      readonly id?: string;
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly content: StillText;
    }
  | {
      readonly is: "paragraph";
      readonly id?: string;
      readonly content: StillText;
      readonly align?: StillAlign;
      readonly quiet?: true;
    }
  | ({
      readonly is: "table";
      readonly id?: string;
    } & StillTableData)
  | {
      readonly is: "list";
      readonly id?: string;
      readonly ordered?: boolean;
      readonly start?: number;
      readonly items: readonly StillListItem[];
    }
  | {
      readonly is: "numbers";
      readonly id?: string;
      readonly items: readonly StillNumberItem[];
    }
  | {
      readonly is: "quote";
      readonly id?: string;
      readonly blocks: readonly Still[];
      readonly attribution?: StillText;
    }
  | {
      readonly is: "callout";
      readonly id?: string;
      readonly kind: StillCalloutKind;
      readonly title?: StillText;
      readonly blocks: readonly Still[];
      readonly folded?: boolean;
    }
  | {
      readonly is: "code";
      readonly id?: string;
      readonly code: string;
      readonly language?: string;
      readonly title?: string;
    }
  | {
      readonly is: "math";
      readonly id?: string;
      readonly latex: string;
      readonly number?: string;
      readonly fallback?: {
        readonly data: StillImageData;
        readonly widthPx: number;
        readonly heightPx: number;
      };
    }
  | {
      readonly is: "picture";
      readonly id?: string;
      readonly data: StillImageData;
      readonly says: string;
      readonly widthPx: number;
      readonly heightPx: number;
      readonly caption?: StillText;
      readonly align?: StillAlign;
      readonly table?: StillTableData;
    }
  | {
      readonly is: "state";
      readonly id?: string;
      readonly label: string;
      readonly value: string;
      readonly asOf?: string;
      readonly tone?: StillStateTone;
    }
  | {
      readonly is: "rule";
      readonly id?: string;
    }
  | {
      readonly is: "page-break";
      readonly id?: string;
    }
  | {
      readonly is: "group";
      readonly id?: string;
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
