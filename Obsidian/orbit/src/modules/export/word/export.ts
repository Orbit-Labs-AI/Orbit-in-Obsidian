import type * as DocxModule from "docx";
import type * as DocxMathModule from "docx/math";
import {
  stillTextToPlain,
  stillTextToRuns,
  type Still,
  type StillAlign,
  type StillCalloutKind,
  type StillDocument,
  type StillImageData,
  type StillListItem,
  type StillRun,
  type StillStateTone,
  type StillText,
} from "../../../shared/still.ts";
import type { StillTheme } from "../../../shared/still-theme.ts";
import { CODE_TOKEN_COLORS, highlightCodeLine } from "./highlight.ts";
import { clampPictureSize, hasValidRasterSignature, makeSolidPng, validateImageData } from "./images.ts";
import { buildDisplayMath, buildInlineMath } from "./math.ts";
import {
  makeBookmarkName,
  mmToTwip,
  normalizeHex,
  ptToHalfPt,
  sanitizeUrl,
  sanitizeXmlText,
  twipToPx,
} from "./sanitize.ts";
import { buildFontTableXml, eastAsianFonts } from "./fonts.ts";
import { buildStylesXml, textHeightTwip, textWidthTwip } from "./styles.ts";
import { buildTable, shouldUseLandscapeForTable } from "./tables.ts";
import {
  isCjkLanguage,
  paperDimensionsMm,
  resolveLocale,
  themeForLanguage,
  type LocaleLabels,
} from "./themes.ts";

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
  readonly wideTableLandscape?: boolean;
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

type LoadedDocx = {
  readonly docx: typeof DocxModule;
  readonly math: typeof DocxMathModule;
};

let cachedDocx: Promise<LoadedDocx> | undefined;

function loadDocx(): Promise<LoadedDocx> {
  if (!cachedDocx) {
    cachedDocx = Promise.all([import("docx"), import("docx/math")]).then(([docx, math]) => ({
      docx,
      math,
    }));
  }
  return cachedDocx;
}

type CalloutPalette = {
  readonly accent: string;
  readonly bg: string;
  readonly labelZhCn: string;
  readonly labelZhTw: string;
  readonly labelEn: string;
};

const CALLOUT_PALETTES: Readonly<Record<string, CalloutPalette>> = {
  note: { accent: "2563EB", bg: "EFF6FF", labelZhCn: "备注", labelZhTw: "備註", labelEn: "Note" },
  abstract: { accent: "0891B2", bg: "ECFEFF", labelZhCn: "摘要", labelZhTw: "摘要", labelEn: "Abstract" },
  info: { accent: "0284C7", bg: "F0F9FF", labelZhCn: "信息", labelZhTw: "資訊", labelEn: "Info" },
  todo: { accent: "2563EB", bg: "EFF6FF", labelZhCn: "待办", labelZhTw: "待辦", labelEn: "Todo" },
  tip: { accent: "0D9488", bg: "F0FDFA", labelZhCn: "提示", labelZhTw: "提示", labelEn: "Tip" },
  success: { accent: "16A34A", bg: "F0FDF4", labelZhCn: "成功", labelZhTw: "成功", labelEn: "Success" },
  question: { accent: "D97706", bg: "FFFBEB", labelZhCn: "问题", labelZhTw: "問題", labelEn: "Question" },
  warning: { accent: "D97706", bg: "FFFBEB", labelZhCn: "注意", labelZhTw: "注意", labelEn: "Warning" },
  failure: { accent: "DC2626", bg: "FEF2F2", labelZhCn: "失败", labelZhTw: "失敗", labelEn: "Failure" },
  danger: { accent: "DC2626", bg: "FEF2F2", labelZhCn: "警告", labelZhTw: "警告", labelEn: "Danger" },
  bug: { accent: "E11D48", bg: "FFF1F2", labelZhCn: "缺陷", labelZhTw: "缺陷", labelEn: "Bug" },
  example: { accent: "7C3AED", bg: "F5F3FF", labelZhCn: "示例", labelZhTw: "範例", labelEn: "Example" },
  quote: { accent: "64748B", bg: "F8FAFC", labelZhCn: "引用", labelZhTw: "引用", labelEn: "Quote" },
};

const STATE_TONE_PALETTES: Readonly<Record<StillStateTone, { accent: string; bg: string }>> = {
  neutral: { accent: "64748B", bg: "F8FAFC" },
  info: { accent: "0284C7", bg: "F0F9FF" },
  ok: { accent: "16A34A", bg: "F0FDF4" },
  warn: { accent: "D97706", bg: "FFFBEB" },
  bad: { accent: "DC2626", bg: "FEF2F2" },
};

function calloutPalette(kind: StillCalloutKind, locale: LocaleLabels): { accent: string; bg: string; defaultTitle: string } {
  const raw = sanitizeXmlText(kind).trim();
  const key = raw.toLowerCase();
  const builtIn = CALLOUT_PALETTES[key];
  if (builtIn) {
    const defaultTitle =
      locale.kind === "zh-TW" ? builtIn.labelZhTw : locale.kind === "zh-CN" ? builtIn.labelZhCn : builtIn.labelEn;
    return { accent: builtIn.accent, bg: builtIn.bg, defaultTitle };
  }
  const customTitle =
    raw.length > 0
      ? /^[a-z]/.test(raw)
        ? raw[0]!.toUpperCase() + raw.slice(1)
        : raw
      : locale.kind === "zh-TW"
        ? "備註"
        : locale.kind === "zh-CN"
          ? "备注"
          : "Note";
  return { accent: "2563EB", bg: "EFF6FF", defaultTitle: customTitle };
}

function alignToDocx(
  docx: typeof DocxModule,
  align: StillAlign | undefined,
): (typeof DocxModule.AlignmentType)[keyof typeof DocxModule.AlignmentType] | undefined {
  if (align === "left") return docx.AlignmentType.LEFT;
  if (align === "center") return docx.AlignmentType.CENTER;
  if (align === "right") return docx.AlignmentType.RIGHT;
  return undefined;
}

type BodyStyleId = "Normal" | "BodyNoIndent" | "Quote" | "CalloutBody" | "FootnoteText";

type BuildContext = {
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
  readonly stats: {
    blocks: number;
    headings: number;
    tables: number;
    formulas: number;
    formulaFallbacks: number;
    pictures: number;
    footnotes: number;
  };
};

function preIndexBookmarks(blocks: readonly Still[], ctx: BuildContext, used: Set<string>) {
  let headingCounter = 1;
  let blockCounter = 1;
  const walk = (list: readonly Still[]) => {
    for (const block of list) {
      if (block.is === "heading") {
        const bm = makeBookmarkName(block.id, "sec_" + headingCounter++, used);
        ctx.blockBookmarks.set(block, bm);
        if (block.id && !ctx.bookmarkById.has(block.id)) {
          ctx.bookmarkById.set(block.id, bm);
        }
      } else if (block.id) {
        const bm = makeBookmarkName(block.id, "blk_" + blockCounter++, used);
        ctx.blockBookmarks.set(block, bm);
        if (!ctx.bookmarkById.has(block.id)) {
          ctx.bookmarkById.set(block.id, bm);
        }
      }
      if (block.is === "quote" || block.is === "callout" || block.is === "group") {
        walk(block.blocks);
      } else if (block.is === "list") {
        for (const item of block.items) {
          if (item.id) {
            const bm = makeBookmarkName(item.id, "item_" + blockCounter++, used);
            ctx.itemBookmarks.set(item, bm);
            if (!ctx.bookmarkById.has(item.id)) {
              ctx.bookmarkById.set(item.id, bm);
            }
          }
          if (item.blocks) walk(item.blocks);
        }
      }
    }
  };
  walk(blocks);
}

function ensureOrderedStartRef(ctx: BuildContext, level: number, start: number): string {
  const safeStart = Math.max(0, Math.floor(start));
  if (safeStart === 1) return "orbit-ordered";
  const key = "orbit-ordered-l" + level + "-s" + safeStart;
  if (!ctx.orderedStartConfigs.has(key)) {
    ctx.orderedStartConfigs.set(key, { level, start: safeStart });
  }
  return key;
}

function createNumberingConfig(ctx: BuildContext, eastFont: string): DocxModule.INumberingOptions {
  const { docx, theme } = ctx;
  const bullets = ["•", "◦", "▪", "‣", "•", "◦", "▪", "‣", "•"];
  const orderedFormats = [
    docx.LevelFormat.DECIMAL,
    docx.LevelFormat.LOWER_LETTER,
    docx.LevelFormat.LOWER_ROMAN,
    docx.LevelFormat.DECIMAL,
    docx.LevelFormat.LOWER_LETTER,
    docx.LevelFormat.LOWER_ROMAN,
    docx.LevelFormat.DECIMAL,
    docx.LevelFormat.LOWER_LETTER,
    docx.LevelFormat.LOWER_ROMAN,
  ];
  const latinFont = theme.fonts.latin.primary;

  const makeOrderedLevels = (overrideLevel?: number, overrideStart?: number) =>
    orderedFormats.map((format, level) => ({
      level,
      format,
      text: "%" + (level + 1) + ".",
      alignment: docx.AlignmentType.LEFT,
      start: overrideLevel === level && overrideStart !== undefined ? overrideStart : 1,
      suffix: docx.LevelSuffix.SPACE,
      style: {
        paragraph: {
          indent: { left: 400 + level * 320, hanging: 260 },
        },
        run: {
          font: { ascii: latinFont, hAnsi: latinFont, eastAsia: eastFont },
        },
      },
    }));

  const config: DocxModule.INumberingOptions["config"][number][] = [
    {
      reference: "orbit-bullet",
      levels: bullets.map((sym, level) => ({
        level,
        format: docx.LevelFormat.BULLET,
        text: sym,
        alignment: docx.AlignmentType.LEFT,
        suffix: docx.LevelSuffix.SPACE,
        style: {
          paragraph: {
            indent: { left: 360 + level * 320, hanging: 220 },
          },
          run: {
            font: { ascii: latinFont, hAnsi: latinFont, eastAsia: eastFont },
          },
        },
      })),
    },
    {
      reference: "orbit-ordered",
      levels: makeOrderedLevels(),
    },
  ];

  for (const [reference, spec] of ctx.orderedStartConfigs) {
    config.push({
      reference,
      levels: makeOrderedLevels(spec.level, spec.start),
    });
  }

  return { config };
}

function makeImageRun(
  ctx: BuildContext,
  data: StillImageData,
  widthPx: number,
  heightPx: number,
  says: string,
): DocxModule.ImageRun | null {
  const check = validateImageData(data);
  if (!check.ok) {
    const isEmpty =
      data.kind === "svg" ? data.svg.trim().length === 0 : data.bytes.byteLength === 0;
    ctx.warnings.push({
      code: isEmpty ? "empty-image" : "invalid-image",
      message: isEmpty
        ? "Image has no bytes and was replaced by its text description"
        : "Image data failed format check (" + check.reason + ") and was replaced by its text description",
      detail: says,
    });
    return null;
  }
  const alt = sanitizeXmlText(says || "image").slice(0, 200);
  if (data.kind === "svg") {
    const svgBytes = new TextEncoder().encode(sanitizeXmlText(data.svg));
    if (data.fallback && hasValidRasterSignature(data.fallback.kind, data.fallback.bytes)) {
      return new ctx.docx.ImageRun({
        type: "svg",
        data: svgBytes,
        fallback: { type: data.fallback.kind, data: data.fallback.bytes },
        transformation: { width: widthPx, height: heightPx },
        altText: { title: alt, description: alt, name: "picture" },
      });
    }
    ctx.warnings.push({
      code: "svg-without-fallback",
      message: "SVG picture supplied without valid raster fallback; generated a placeholder fallback PNG for legacy viewers",
      detail: alt,
    });
    return new ctx.docx.ImageRun({
      type: "svg",
      data: svgBytes,
      fallback: { type: "png", data: makeSolidPng(32, 20, [241, 245, 249]) },
      transformation: { width: widthPx, height: heightPx },
      altText: { title: alt, description: alt, name: "picture" },
    });
  }
  return new ctx.docx.ImageRun({
    type: data.kind,
    data: data.bytes,
    transformation: { width: widthPx, height: heightPx },
    altText: { title: alt, description: alt, name: "picture" },
  });
}

const CJK_CHAR_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
const AMBIGUOUS_CJK_PUNCT_SPLIT = /([“”‘’—…·]+)/g;

function splitEastAsiaPunctuation(part: string, preferEastAsia: boolean): { text: string; eastAsiaHint: boolean }[] {
  if (!preferEastAsia || !/[“”‘’—…·]/.test(part)) {
    return [{ text: part, eastAsiaHint: false }];
  }
  const pieces = part.split(AMBIGUOUS_CJK_PUNCT_SPLIT).filter((s) => s.length > 0);
  return pieces.map((piece) => ({
    text: piece,
    eastAsiaHint: /^[“”‘’—…·]+$/.test(piece),
  }));
}

function buildRuns(
  ctx: BuildContext,
  text: StillText,
  maxWidthTwip: number,
  overrides?: {
    readonly sizeHalfPt?: number;
    readonly mathSizeHalfPt?: number;
    readonly bold?: boolean;
    readonly color?: string;
  },
): DocxModule.ParagraphChild[] {
  const runs = stillTextToRuns(text);
  const out: DocxModule.ParagraphChild[] = [];
  const highlightHex = normalizeHex(ctx.theme.colors.highlightBg, "FEF08A");
  const wholePlain = stillTextToPlain(text);
  const preferEastAsiaPunct = ctx.cjk || CJK_CHAR_RE.test(wholePlain);

  const emitRun = (run: StillRun, inLink: boolean) => {
    if (run.is === "text") {
      const cleaned = sanitizeXmlText(run.text);
      if (!cleaned) return;
      const lines = cleaned.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const part = lines[i]!;
        const hlFill =
          typeof run.highlight === "string"
            ? normalizeHex(run.highlight, highlightHex)
            : run.highlight
              ? highlightHex
              : undefined;
        const runStyle = run.code ? "InlineCode" : inLink ? "Hyperlink" : undefined;
        const isBold = run.bold ?? overrides?.bold;
        const runColor = !inLink && !run.code ? overrides?.color : undefined;
        const segments = run.code
          ? [{ text: part, eastAsiaHint: false }]
          : splitEastAsiaPunctuation(part, preferEastAsiaPunct);

        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s]!;
          out.push(
            new ctx.docx.TextRun({
              text: seg.text,
              ...(i > 0 && s === 0 ? { break: 1 } : {}),
              ...(runStyle ? { style: runStyle } : {}),
              ...(seg.eastAsiaHint ? { font: { hint: "eastAsia" } } : {}),
              ...(isBold !== undefined ? { bold: isBold } : {}),
              ...(run.italic ? { italics: true } : {}),
              ...(run.struck ? { strike: true } : {}),
              ...(run.underline ? { underline: { type: ctx.docx.UnderlineType.SINGLE } } : {}),
              ...(run.sup ? { superScript: true } : {}),
              ...(run.sub ? { subScript: true } : {}),
              ...(overrides?.sizeHalfPt !== undefined ? { size: overrides.sizeHalfPt } : {}),
              ...(runColor ? { color: runColor } : {}),
              ...(hlFill
                ? { shading: { type: ctx.docx.ShadingType.CLEAR, fill: hlFill } }
                : {}),
            }),
          );
        }
      }
      return;
    }

    if (run.is === "break") {
      out.push(new ctx.docx.TextRun({ break: 1 }));
      return;
    }

    if (run.is === "footnote") {
      if (ctx.inFootnote) {
        ctx.warnings.push({
          code: "unsupported-in-footnote",
          message: "Nested footnote reference inside a footnote is not supported in Word; kept as plain marker",
          detail: run.id,
        });
        out.push(
          new ctx.docx.TextRun({
            text: "[" + sanitizeXmlText(run.id) + "]",
            superScript: true,
            color: normalizeHex(ctx.theme.colors.muted, "59636E"),
          }),
        );
        return;
      }
      const fnNum = ctx.footnoteIdMap.get(run.id);
      if (fnNum !== undefined) {
        out.push(new ctx.docx.FootnoteReferenceRun(fnNum));
      } else {
        ctx.warnings.push({
          code: "missing-footnote",
          message: "Footnote reference has no matching definition",
          detail: run.id,
        });
        out.push(
          new ctx.docx.TextRun({
            text: "[" + sanitizeXmlText(run.id) + "]",
            superScript: true,
            color: normalizeHex(ctx.theme.colors.muted, "59636E"),
          }),
        );
      }
      return;
    }

    if (run.is === "math") {
      ctx.stats.formulas++;
      const mathSize = overrides?.mathSizeHalfPt ?? overrides?.sizeHalfPt;
      out.push(
        buildInlineMath(
          ctx.docx,
          ctx.math,
          run.latex,
          (latex, reason) => {
            ctx.stats.formulaFallbacks++;
            ctx.warnings.push({
              code: "math-fallback",
              message: "Inline LaTeX could not be converted to OMML: " + reason,
              detail: latex,
            });
          },
          (latex, reason) => {
            ctx.warnings.push({
              code: "math-partial",
              message: reason,
              detail: latex,
            });
          },
          mathSize,
        ),
      );
      return;
    }

    if (run.is === "picture") {
      ctx.stats.pictures++;
      const maxInlineW = Math.min(240, Math.round(twipToPx(maxWidthTwip) * 0.45));
      const clamped = clampPictureSize(run.widthPx, run.heightPx, maxInlineW, 120);
      const img = makeImageRun(ctx, run.data, clamped.widthPx, clamped.heightPx, run.says);
      if (img) {
        out.push(img);
      } else {
        out.push(new ctx.docx.TextRun({ text: "[" + sanitizeXmlText(run.says) + "]", italics: true }));
      }
      return;
    }

    if (run.is === "link") {
      const tooltip = run.title ? sanitizeXmlText(run.title).slice(0, 260) : undefined;

      if (run.internal || run.to.startsWith("#")) {
        const rawTarget = run.to.startsWith("#") ? run.to.slice(1) : run.to;
        const anchor = ctx.bookmarkById.get(rawTarget);
        const childRuns: DocxModule.ParagraphChild[] = [];
        const prevLen = out.length;
        for (const child of run.runs) emitRun(child, Boolean(anchor));
        childRuns.push(...out.splice(prevLen));
        if (childRuns.length === 0) {
          childRuns.push(
            new ctx.docx.TextRun({
              text: sanitizeXmlText(run.to),
              ...(anchor ? { style: "Hyperlink" } : {}),
            }),
          );
        }
        if (anchor) {
          out.push(
            new ctx.docx.InternalHyperlink({
              anchor,
              ...(tooltip ? { tooltip } : {}),
              children: childRuns,
            }),
          );
        } else {
          ctx.warnings.push({
            code: "missing-bookmark",
            message: "Internal link target was not found in the document; kept formatted link text",
            detail: run.to,
          });
          out.push(...childRuns);
        }
        return;
      }

      const safe = sanitizeUrl(run.to);
      if (!safe) {
        ctx.warnings.push({
          code: "invalid-url",
          message: "Skipped unsafe or malformed hyperlink URL; preserved formatted link content",
          detail: run.to,
        });
        const childRuns: DocxModule.ParagraphChild[] = [];
        const prevLen = out.length;
        for (const child of run.runs) emitRun(child, false);
        childRuns.push(...out.splice(prevLen));
        if (childRuns.length === 0) {
          childRuns.push(new ctx.docx.TextRun({ text: sanitizeXmlText(run.to) }));
        }
        out.push(...childRuns);
        return;
      }

      const childRuns: DocxModule.ParagraphChild[] = [];
      const prevLen = out.length;
      for (const child of run.runs) emitRun(child, true);
      childRuns.push(...out.splice(prevLen));
      if (childRuns.length === 0) {
        childRuns.push(new ctx.docx.TextRun({ text: sanitizeXmlText(run.to), style: "Hyperlink" }));
      }
      out.push(
        new ctx.docx.ExternalHyperlink({
          link: safe,
          ...(tooltip ? { tooltip } : {}),
          children: childRuns,
        }),
      );
    }
  };

  for (const run of runs) emitRun(run, false);
  return out;
}

function buildCodeBlock(
  ctx: BuildContext,
  code: string,
  language: string | undefined,
  title: string | undefined,
  availableWidthTwip: number,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  const cleaned = sanitizeXmlText(code).replace(/\r\n?/g, "\n");
  const lines = cleaned.split("\n");
  const headerBg = normalizeHex(ctx.theme.colors.tableHeaderBg, "EDF2F7");

  const labelParts: string[] = [];
  if (title) labelParts.push(sanitizeXmlText(title));
  if (language) labelParts.push(sanitizeXmlText(language.toUpperCase()));

  let pendingBm = bookmarkId;
  let pendingBreak = Boolean(pageBreakBefore);

  const rows: DocxModule.TableRow[] = [];
  if (labelParts.length > 0) {
    const titleRun = new ctx.docx.TextRun({ text: labelParts.join("  ·  ") });
    const titleChildren: DocxModule.ParagraphChild[] = pendingBm
      ? [new ctx.docx.Bookmark({ id: pendingBm, children: [titleRun] })]
      : [titleRun];
    pendingBm = undefined;
    const pBreak = pendingBreak;
    pendingBreak = false;

    rows.push(
      new ctx.docx.TableRow({
        cantSplit: true,
        children: [
          new ctx.docx.TableCell({
            width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
            shading: { type: ctx.docx.ShadingType.CLEAR, fill: headerBg },
            margins: { top: 60, bottom: 60, left: 160, right: 160 },
            children: [
              new ctx.docx.Paragraph({
                style: "CodeTitle",
                ...(pBreak ? { pageBreakBefore: true } : {}),
                children: titleChildren,
              }),
            ],
          }),
        ],
      }),
    );
  }

  const cellChildren: DocxModule.Paragraph[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const tokens = highlightCodeLine(line, language);
    const runs =
      tokens.length > 0
        ? tokens.map(
            (tok) =>
              new ctx.docx.TextRun({
                text: tok.text.replace(/\t/g, "  "),
                color: CODE_TOKEN_COLORS[tok.kind],
                ...(tok.kind === "comment" ? { italics: true } : {}),
                ...(tok.kind === "keyword" ? { bold: true } : {}),
              }),
          )
        : [new ctx.docx.TextRun({ text: " " })];
    const children: DocxModule.ParagraphChild[] =
      i === 0 && pendingBm ? [new ctx.docx.Bookmark({ id: pendingBm, children: runs })] : runs;
    if (i === 0) pendingBm = undefined;
    const pBreak = i === 0 && pendingBreak;
    if (i === 0) pendingBreak = false;

    cellChildren.push(
      new ctx.docx.Paragraph({
        style: "CodeBlock",
        ...(pBreak ? { pageBreakBefore: true } : {}),
        children,
      }),
    );
  }
  if (cellChildren.length === 0) {
    cellChildren.push(
      new ctx.docx.Paragraph({
        style: "CodeBlock",
        ...(pendingBreak ? { pageBreakBefore: true } : {}),
        children: [new ctx.docx.TextRun({ text: " " })],
      }),
    );
  }

  rows.push(
    new ctx.docx.TableRow({
      cantSplit: lines.length <= 28,
      children: [
        new ctx.docx.TableCell({
          width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
          children: cellChildren,
        }),
      ],
    }),
  );

  const table = new ctx.docx.Table({
    style: "OrbitCodeBox",
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: [availableWidthTwip],
    layout: ctx.docx.TableLayoutType.FIXED,
    rows,
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "SpacerAfterTable", children: [] }),
  ];
}

function buildCallout(
  ctx: BuildContext,
  kind: StillCalloutKind,
  title: StillText | undefined,
  blocks: readonly Still[],
  availableWidthTwip: number,
  maxHeightTwip: number,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  const pal = calloutPalette(kind, ctx.locale);
  const innerWidth = Math.max(1800, availableWidthTwip - 360);
  const titleRuns = title
    ? buildRuns(ctx, title, innerWidth, { bold: true, color: pal.accent, mathSizeHalfPt: ptToHalfPt(ctx.theme.sizes.bodyPt) })
    : [new ctx.docx.TextRun({ text: pal.defaultTitle, bold: true, color: pal.accent })];
  const titleChildren: DocxModule.ParagraphChild[] = bookmarkId
    ? [new ctx.docx.Bookmark({ id: bookmarkId, children: titleRuns })]
    : titleRuns;

  const cellChildren: (DocxModule.Paragraph | DocxModule.Table)[] = [
    new ctx.docx.Paragraph({
      style: "CalloutTitle",
      ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
      children: titleChildren,
    }),
  ];

  for (const child of blocks) {
    for (const item of buildBlock(ctx, child, innerWidth, maxHeightTwip, "CalloutBody")) {
      if (item instanceof ctx.docx.Paragraph || item instanceof ctx.docx.Table) {
        cellChildren.push(item);
      }
    }
  }
  const last = cellChildren[cellChildren.length - 1];
  if (!last || !(last instanceof ctx.docx.Paragraph)) {
    cellChildren.push(new ctx.docx.Paragraph({ style: "CalloutBody", children: [] }));
  }

  const table = new ctx.docx.Table({
    style: "OrbitCallout",
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: [availableWidthTwip],
    layout: ctx.docx.TableLayoutType.FIXED,
    borders: {
      left: { style: ctx.docx.BorderStyle.SINGLE, size: 24, color: pal.accent },
    },
    rows: [
      new ctx.docx.TableRow({
        cantSplit: blocks.length <= 4,
        children: [
          new ctx.docx.TableCell({
            width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
            shading: { type: ctx.docx.ShadingType.CLEAR, fill: pal.bg },
            children: cellChildren,
          }),
        ],
      }),
    ],
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "SpacerAfterTable", children: [] }),
  ];
}

function buildQuote(
  ctx: BuildContext,
  blocks: readonly Still[],
  attribution: StillText | undefined,
  availableWidthTwip: number,
  maxHeightTwip: number,
  bodyStyle: BodyStyleId,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  const depth = ctx.quoteDepth;
  const indentTwip = depth > 0 ? 180 : 0;
  const tableWidth = Math.max(1800, availableWidthTwip - indentTwip);
  const innerWidth = Math.max(1440, tableWidth - 340);

  ctx.quoteDepth++;
  const cellChildren: (DocxModule.Paragraph | DocxModule.Table)[] = [];
  let pendingBreak = Boolean(pageBreakBefore);
  let pendingBm = bookmarkId;
  const childBodyStyle: BodyStyleId = bodyStyle === "FootnoteText" ? "FootnoteText" : "Quote";

  for (const child of blocks) {
    const built = buildBlock(ctx, child, innerWidth, maxHeightTwip, childBodyStyle, pendingBreak, pendingBm);
    pendingBreak = false;
    pendingBm = undefined;
    for (const item of built) {
      if (item instanceof ctx.docx.Paragraph || item instanceof ctx.docx.Table) {
        cellChildren.push(item);
      }
    }
  }
  ctx.quoteDepth--;

  if (attribution) {
    const attrRuns = [
      new ctx.docx.TextRun({ text: "— " }),
      ...buildRuns(ctx, attribution, innerWidth, { mathSizeHalfPt: ptToHalfPt(ctx.theme.sizes.captionPt) }),
    ];
    const attrChildren: DocxModule.ParagraphChild[] = pendingBm
      ? [new ctx.docx.Bookmark({ id: pendingBm, children: attrRuns })]
      : attrRuns;
    pendingBm = undefined;
    cellChildren.push(
      new ctx.docx.Paragraph({
        style: "QuoteAttribution",
        ...(pendingBreak ? { pageBreakBefore: true } : {}),
        children: attrChildren,
      }),
    );
    pendingBreak = false;
  }

  const last = cellChildren[cellChildren.length - 1];
  if (!last || !(last instanceof ctx.docx.Paragraph)) {
    cellChildren.push(
      new ctx.docx.Paragraph({
        style: childBodyStyle,
        ...(pendingBreak ? { pageBreakBefore: true } : {}),
        children: [],
      }),
    );
  }

  const borderColors = [
    normalizeHex(ctx.theme.colors.accent, "1D4ED8"),
    normalizeHex(ctx.theme.colors.muted, "59636E"),
    normalizeHex(ctx.theme.colors.border, "CBD5E1"),
  ];
  const barColor = borderColors[Math.min(depth, borderColors.length - 1)]!;

  const table = new ctx.docx.Table({
    style: "OrbitQuote",
    width: { size: tableWidth, type: ctx.docx.WidthType.DXA },
    columnWidths: [tableWidth],
    ...(indentTwip > 0 ? { indent: { size: indentTwip, type: ctx.docx.WidthType.DXA } } : {}),
    layout: ctx.docx.TableLayoutType.FIXED,
    ...(depth > 0
      ? {
          borders: {
            left: { style: ctx.docx.BorderStyle.SINGLE, size: 12, color: barColor },
          },
        }
      : {}),
    rows: [
      new ctx.docx.TableRow({
        cantSplit: blocks.length <= 3,
        children: [
          new ctx.docx.TableCell({
            width: { size: tableWidth, type: ctx.docx.WidthType.DXA },
            children: cellChildren,
          }),
        ],
      }),
    ],
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "SpacerAfterTable", children: [] }),
  ];
}

function buildNumbersStrip(
  ctx: BuildContext,
  items: readonly { readonly value: string; readonly label: string; readonly aside?: string }[],
  availableWidthTwip: number,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  if (items.length === 0) return [];
  const perRow = Math.min(4, items.length);
  const colW = Math.floor(availableWidthTwip / perRow);
  const colWidths = Array.from({ length: perRow }, (_, i) =>
    i === perRow - 1 ? availableWidthTwip - colW * (perRow - 1) : colW,
  );
  const rows: DocxModule.TableRow[] = [];
  let pendingBm = bookmarkId;
  let pendingBreak = Boolean(pageBreakBefore);

  for (let start = 0; start < items.length; start += perRow) {
    const slice = items.slice(start, start + perRow);
    const cells: DocxModule.TableCell[] = [];
    for (let i = 0; i < perRow; i++) {
      const item = slice[i];
      const pBreak = pendingBreak;
      pendingBreak = false;
      const bm = pendingBm;
      pendingBm = undefined;

      const children: DocxModule.Paragraph[] = item
        ? [
            new ctx.docx.Paragraph({
              style: "NumbersValue",
              ...(pBreak ? { pageBreakBefore: true } : {}),
              children: bm
                ? [new ctx.docx.Bookmark({ id: bm, children: [new ctx.docx.TextRun({ text: sanitizeXmlText(item.value) })] })]
                : [new ctx.docx.TextRun({ text: sanitizeXmlText(item.value) })],
            }),
            new ctx.docx.Paragraph({
              style: "NumbersLabel",
              children: [new ctx.docx.TextRun({ text: sanitizeXmlText(item.label) })],
            }),
            ...(item.aside
              ? [
                  new ctx.docx.Paragraph({
                    style: "NumbersAside",
                    children: [new ctx.docx.TextRun({ text: sanitizeXmlText(item.aside) })],
                  }),
                ]
              : []),
          ]
        : [
            new ctx.docx.Paragraph({
              style: "BodyNoIndent",
              ...(pBreak ? { pageBreakBefore: true } : {}),
              children: [],
            }),
          ];

      cells.push(
        new ctx.docx.TableCell({
          width: { size: colWidths[i]!, type: ctx.docx.WidthType.DXA },
          children,
        }),
      );
    }
    rows.push(new ctx.docx.TableRow({ cantSplit: true, children: cells }));
  }

  const table = new ctx.docx.Table({
    style: "OrbitNumbers",
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: colWidths,
    layout: ctx.docx.TableLayoutType.FIXED,
    rows,
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "SpacerAfterTable", children: [] }),
  ];
}

function buildStateBadge(
  ctx: BuildContext,
  label: string,
  value: string,
  asOf: string | undefined,
  tone: StillStateTone | undefined,
  keepNext?: boolean,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.Paragraph {
  const pal = STATE_TONE_PALETTES[tone ?? "neutral"];
  const muted = normalizeHex(ctx.theme.colors.muted, "59636E");
  const runs: DocxModule.ParagraphChild[] = [
    new ctx.docx.TextRun({ text: sanitizeXmlText(label) + ": ", color: muted }),
    new ctx.docx.TextRun({ text: sanitizeXmlText(value), bold: true, color: pal.accent }),
  ];
  if (asOf) {
    runs.push(
      new ctx.docx.TextRun({
        text: "  ·  " + sanitizeXmlText(asOf),
        color: muted,
      }),
    );
  }
  const children: DocxModule.ParagraphChild[] = bookmarkId
    ? [new ctx.docx.Bookmark({ id: bookmarkId, children: runs })]
    : runs;
  return new ctx.docx.Paragraph({
    style: "StateBadge",
    border: { left: { style: ctx.docx.BorderStyle.SINGLE, size: 18, space: 10, color: pal.accent } },
    shading: { type: ctx.docx.ShadingType.CLEAR, fill: pal.bg },
    ...(keepNext ? { keepNext: true } : {}),
    ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
    children,
  });
}

function normalizeListStart(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return 1;
  return Math.max(0, Math.floor(n));
}

function buildList(
  ctx: BuildContext,
  ordered: boolean,
  start: number | undefined,
  items: readonly StillListItem[],
  availableWidthTwip: number,
  maxHeightTwip: number,
  level: number,
  bodyStyle: BodyStyleId,
  listBookmarkId?: string,
  listPageBreak?: boolean,
): DocxModule.FileChild[] {
  const accentCol = normalizeHex(ctx.theme.colors.accent, "1D4ED8");
  const mutedCol = normalizeHex(ctx.theme.colors.muted, "59636E");
  const clampedLevel = Math.max(0, Math.min(8, level));
  const childIndent = (ordered ? 400 : 360) + clampedLevel * 320;
  const out: DocxModule.FileChild[] = [];
  const isFootnote = bodyStyle === "FootnoteText";
  const mathSizeHalfPt = isFootnote
    ? ptToHalfPt(ctx.theme.sizes.footnotePt)
    : bodyStyle === "CalloutBody"
      ? ptToHalfPt(ctx.theme.sizes.tablePt)
      : undefined;

  let currentInstance = ++ctx.listInstance;
  const initialStart = normalizeListStart(start ?? items[0]?.number ?? 1);
  let expectedNumber = initialStart;
  let currentRef = ordered ? ensureOrderedStartRef(ctx, clampedLevel, initialStart) : "orbit-bullet";
  let pendingListBm = listBookmarkId;
  let pendingListBreak = Boolean(listPageBreak);

  const symbolFont = {
    ascii: "Arial Unicode MS",
    hAnsi: "Arial Unicode MS",
    eastAsia: "Arial Unicode MS",
    cs: "Arial Unicode MS",
  };

  for (const item of items) {
    const runs = buildRuns(ctx, item.content, Math.max(1200, availableWidthTwip - childIndent), {
      ...(mathSizeHalfPt !== undefined ? { mathSizeHalfPt } : {}),
    });
    const itemBm = ctx.itemBookmarks.get(item) ?? pendingListBm;
    pendingListBm = undefined;
    const itemBreak = pendingListBreak;
    pendingListBreak = false;

    const itemChildren: DocxModule.ParagraphChild[] = itemBm
      ? [new ctx.docx.Bookmark({ id: itemBm, children: runs })]
      : runs;

    if (item.ticked !== undefined) {
      const box = item.ticked ? "\u2611\uFE0E " : "\u2610\uFE0E ";
      out.push(
        new ctx.docx.Paragraph({
          style: isFootnote ? "FootnoteText" : "ChecklistItem",
          ...(clampedLevel > 0 || isFootnote ? { indent: { left: 360 + clampedLevel * 320, hanging: 240 } } : {}),
          ...(itemBreak ? { pageBreakBefore: true } : {}),
          children: [
            new ctx.docx.TextRun({
              text: box,
              font: symbolFont,
              color: item.ticked ? accentCol : mutedCol,
            }),
            ...itemChildren,
          ],
        }),
      );
    } else if (ordered) {
      if (item.number !== undefined) {
        const target = normalizeListStart(item.number);
        if (target !== expectedNumber) {
          currentInstance = ++ctx.listInstance;
          currentRef = ensureOrderedStartRef(ctx, clampedLevel, target);
          expectedNumber = target;
        }
      }
      out.push(
        new ctx.docx.Paragraph({
          style: isFootnote ? "FootnoteText" : "ListParagraph",
          numbering: {
            reference: currentRef,
            level: clampedLevel,
            instance: currentInstance,
          },
          ...(itemBreak ? { pageBreakBefore: true } : {}),
          children: itemChildren,
        }),
      );
      expectedNumber++;
    } else {
      out.push(
        new ctx.docx.Paragraph({
          style: isFootnote ? "FootnoteText" : "ListParagraph",
          numbering: {
            reference: "orbit-bullet",
            level: clampedLevel,
            instance: currentInstance,
          },
          ...(itemBreak ? { pageBreakBefore: true } : {}),
          children: itemChildren,
        }),
      );
    }

    if (item.blocks && item.blocks.length > 0) {
      const childBodyStyle: BodyStyleId = isFootnote ? "FootnoteText" : bodyStyle === "Quote" ? "Quote" : bodyStyle === "CalloutBody" ? "CalloutBody" : "BodyNoIndent";
      for (const child of item.blocks) {
        if (child.is === "list") {
          out.push(
            ...buildList(
              ctx,
              Boolean(child.ordered),
              child.start,
              child.items,
              availableWidthTwip,
              maxHeightTwip,
              clampedLevel + 1,
              bodyStyle,
              ctx.blockBookmarks.get(child),
            ),
          );
        } else if (child.is === "paragraph") {
          ctx.stats.blocks++;
          const childRuns = buildRuns(ctx, child.content, Math.max(1200, availableWidthTwip - childIndent), {
            ...(mathSizeHalfPt !== undefined ? { mathSizeHalfPt } : {}),
          });
          const bm = ctx.blockBookmarks.get(child);
          const paraAlign = alignToDocx(ctx.docx, child.align);
          out.push(
            new ctx.docx.Paragraph({
              style: child.quiet ? "QuietNote" : childBodyStyle,
              indent: { left: childIndent },
              ...(paraAlign ? { alignment: paraAlign } : {}),
              children: bm ? [new ctx.docx.Bookmark({ id: bm, children: childRuns })] : childRuns,
            }),
          );
        } else {
          out.push(
            ...buildBlock(ctx, child, Math.max(1200, availableWidthTwip - childIndent), maxHeightTwip, childBodyStyle),
          );
        }
      }
    }
  }
  return out;
}

function buildPicture(
  ctx: BuildContext,
  block: Extract<Still, { is: "picture" }>,
  availableWidthTwip: number,
  maxHeightTwip: number,
  keepNextAfter?: boolean,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  ctx.stats.pictures++;
  const maxW = Math.round(twipToPx(availableWidthTwip));
  const maxH = Math.round(twipToPx(maxHeightTwip) * 0.82);
  const clamped = clampPictureSize(block.widthPx, block.heightPx, maxW, maxH);
  const imgRun = makeImageRun(ctx, block.data, clamped.widthPx, clamped.heightPx, block.says);

  const elements: DocxModule.FileChild[] = [];
  const align = alignToDocx(ctx.docx, block.align);
  const hasFollowing = Boolean(block.caption || block.table || keepNextAfter);
  const captionMathSize = ptToHalfPt(ctx.theme.sizes.captionPt);

  if (imgRun) {
    const picChildren: DocxModule.ParagraphChild[] = bookmarkId
      ? [new ctx.docx.Bookmark({ id: bookmarkId, children: [imgRun] })]
      : [imgRun];
    elements.push(
      new ctx.docx.Paragraph({
        style: block.caption ? "PictureWithCaption" : "Picture",
        ...(align ? { alignment: align } : {}),
        ...(hasFollowing && !block.caption ? { keepNext: true } : {}),
        ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
        children: picChildren,
      }),
    );
  } else {
    const fallbackRun = new ctx.docx.TextRun({ text: "[" + sanitizeXmlText(block.says || "Image") + "]", italics: true });
    const fallbackChildren: DocxModule.ParagraphChild[] = bookmarkId
      ? [new ctx.docx.Bookmark({ id: bookmarkId, children: [fallbackRun] })]
      : [fallbackRun];
    elements.push(
      new ctx.docx.Paragraph({
        style: "Caption",
        keepNext: hasFollowing,
        ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
        children: fallbackChildren,
      }),
    );
  }

  if (block.caption) {
    elements.push(
      new ctx.docx.Paragraph({
        style: "Caption",
        keepNext: Boolean(block.table || keepNextAfter),
        ...(block.table ? { spacing: { before: 60, after: 180 } } : {}),
        children: buildRuns(ctx, block.caption, availableWidthTwip, { mathSizeHalfPt: captionMathSize }),
      }),
    );
  }

  if (block.table) {
    ctx.stats.tables++;
    const keepWholeTable = Boolean(keepNextAfter && block.table.rows.length <= 3);
    const built = buildTable(
      ctx.docx,
      block.table,
      ctx.theme,
      availableWidthTwip,
      (t, ov) => buildRuns(ctx, t, availableWidthTwip, ov),
      { keepAllWithNext: keepWholeTable, captionSizeHalfPt: captionMathSize },
    );
    if (built.scaled) {
      ctx.warnings.push({
        code: "wide-table-scaled",
        message: "Wide picture data table font and padding were scaled down to fit the page width",
      });
    }
    for (const w of built.warnings) ctx.warnings.push(w);
    elements.push(...built.elements);
  }

  return elements;
}

function buildBlock(
  ctx: BuildContext,
  block: Still,
  availableWidthTwip: number,
  maxHeightTwip: number,
  bodyStyle: BodyStyleId = "Normal",
  pageBreakBefore?: boolean,
  overrideBookmarkId?: string,
): DocxModule.FileChild[] {
  ctx.stats.blocks++;
  const bm = overrideBookmarkId ?? ctx.blockBookmarks.get(block);
  const mathSizeHalfPt =
    bodyStyle === "FootnoteText"
      ? ptToHalfPt(ctx.theme.sizes.footnotePt)
      : bodyStyle === "CalloutBody"
        ? ptToHalfPt(ctx.theme.sizes.tablePt)
        : undefined;

  if (block.is === "heading") {
    ctx.stats.headings++;
    const styleId = ctx.inFootnote ? "FootnoteText" : "Heading" + block.level;
    const runs = buildRuns(ctx, block.content, availableWidthTwip, {
      ...(ctx.inFootnote ? { bold: true } : {}),
      ...(ctx.inFootnote && mathSizeHalfPt !== undefined ? { mathSizeHalfPt } : {}),
    });
    const children: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: runs })]
      : runs;
    return [
      new ctx.docx.Paragraph({
        style: styleId,
        ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
        children,
      }),
    ];
  }

  if (block.is === "title") {
    const run = new ctx.docx.TextRun({
      text: sanitizeXmlText(block.text),
      ...(ctx.inFootnote ? { bold: true } : {}),
    });
    const children: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: [run] })]
      : [run];
    return [
      new ctx.docx.Paragraph({
        style: ctx.inFootnote ? "FootnoteText" : "BlockTitle",
        ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
        children,
      }),
    ];
  }

  if (block.is === "paragraph") {
    const style = block.quiet && bodyStyle !== "FootnoteText" ? "QuietNote" : bodyStyle;
    const paraAlign = alignToDocx(ctx.docx, block.align);
    const runs = buildRuns(ctx, block.content, availableWidthTwip, {
      ...(mathSizeHalfPt !== undefined ? { mathSizeHalfPt } : {}),
    });
    const children: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: runs })]
      : runs;
    return [
      new ctx.docx.Paragraph({
        style,
        ...(paraAlign ? { alignment: paraAlign } : {}),
        ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
        children,
      }),
    ];
  }

  if (block.is === "list") {
    return buildList(
      ctx,
      Boolean(block.ordered),
      block.start,
      block.items,
      availableWidthTwip,
      maxHeightTwip,
      0,
      bodyStyle,
      bm,
      pageBreakBefore,
    );
  }

  if (block.is === "table") {
    ctx.stats.tables++;
    const built = buildTable(
      ctx.docx,
      block,
      ctx.theme,
      availableWidthTwip,
      (t, ov) => buildRuns(ctx, t, availableWidthTwip, ov),
      {
        ...(bm ? { bookmarkId: bm } : {}),
        ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
        captionSizeHalfPt: ptToHalfPt(ctx.theme.sizes.captionPt),
      },
    );
    if (built.scaled) {
      ctx.warnings.push({
        code: "wide-table-scaled",
        message: "Wide table font and padding were scaled down to fit the page width",
      });
    }
    for (const w of built.warnings) ctx.warnings.push(w);
    return built.elements;
  }

  if (block.is === "numbers") {
    return buildNumbersStrip(ctx, block.items, availableWidthTwip, bm, pageBreakBefore);
  }

  if (block.is === "state") {
    return [buildStateBadge(ctx, block.label, block.value, block.asOf, block.tone, undefined, bm, pageBreakBefore)];
  }

  if (block.is === "quote") {
    return buildQuote(ctx, block.blocks, block.attribution, availableWidthTwip, maxHeightTwip, bodyStyle, bm, pageBreakBefore);
  }

  if (block.is === "callout") {
    return buildCallout(ctx, block.kind, block.title, block.blocks, availableWidthTwip, maxHeightTwip, bm, pageBreakBefore);
  }

  if (block.is === "code") {
    return buildCodeBlock(ctx, block.code, block.language, block.title, availableWidthTwip, bm, pageBreakBefore);
  }

  if (block.is === "math") {
    ctx.stats.formulas++;
    const displayInput = {
      latex: block.latex,
      ...(block.number ? { number: block.number } : {}),
      ...(block.fallback ? { fallback: block.fallback } : {}),
    };
    return [
      buildDisplayMath(
        ctx.docx,
        ctx.math,
        displayInput,
        ctx.theme,
        availableWidthTwip,
        maxHeightTwip,
        (latex, reason) => {
          ctx.stats.formulaFallbacks++;
          ctx.warnings.push({
            code: "math-fallback",
            message: "Display LaTeX could not be converted to OMML: " + reason,
            detail: latex,
          });
        },
        (says) => {
          ctx.warnings.push({
            code: "svg-without-fallback",
            message: "SVG fallback picture supplied without raster fallback",
            detail: says,
          });
        },
        (latex, reason) => {
          ctx.warnings.push({
            code: "math-partial",
            message: reason,
            detail: latex,
          });
        },
        mathSizeHalfPt,
        bm,
        pageBreakBefore,
      ),
    ];
  }

  if (block.is === "picture") {
    return buildPicture(ctx, block, availableWidthTwip, maxHeightTwip, undefined, bm, pageBreakBefore);
  }

  if (block.is === "rule") {
    const children: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: [] })]
      : [];
    return [
      new ctx.docx.Paragraph({
        style: "Rule",
        ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
        children,
      }),
    ];
  }

  if (block.is === "page-break") {
    if (ctx.inFootnote) {
      ctx.warnings.push({
        code: "unsupported-in-footnote",
        message: "Page break inside a footnote is not supported in Word and was skipped",
      });
      return [];
    }
    return [
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        pageBreakBefore: true,
        spacing: { before: 0, after: 0 },
        children: bm ? [new ctx.docx.Bookmark({ id: bm, children: [] })] : [],
      }),
    ];
  }

  if (block.is === "group") {
    const out: DocxModule.FileChild[] = [];
    let pendingBreak = Boolean(pageBreakBefore);
    let pendingBm = bm;

    if (block.state || block.asOf) {
      const label = block.label ?? ctx.locale.defaultStateLabel;
      const val = block.state ?? ctx.locale.defaultStateValue;
      out.push(
        buildStateBadge(
          ctx,
          label,
          val,
          block.asOf,
          "info",
          Boolean(block.keepTogether && block.blocks.length > 0),
          pendingBm,
          pendingBreak,
        ),
      );
      pendingBreak = false;
      pendingBm = undefined;
    } else if (block.label) {
      const firstChild = block.blocks[0];
      const alreadyShownAsTitle =
        firstChild !== undefined &&
        firstChild.is === "title" &&
        firstChild.text.trim() === block.label.trim();
      if (!alreadyShownAsTitle) {
        const labelRun = new ctx.docx.TextRun({ text: sanitizeXmlText(block.label) });
        out.push(
          new ctx.docx.Paragraph({
            style: ctx.inFootnote ? "FootnoteText" : "BlockTitle",
            ...(block.keepTogether && block.blocks.length > 0 ? { keepNext: true } : {}),
            ...(pendingBreak ? { pageBreakBefore: true } : {}),
            children: pendingBm ? [new ctx.docx.Bookmark({ id: pendingBm, children: [labelRun] })] : [labelRun],
          }),
        );
        pendingBreak = false;
        pendingBm = undefined;
      }
    }

    for (let i = 0; i < block.blocks.length; i++) {
      const child = block.blocks[i]!;
      const keepNext = Boolean(block.keepTogether && i < block.blocks.length - 1);
      if (child.is === "picture") {
        out.push(
          ...buildPicture(ctx, child, availableWidthTwip, maxHeightTwip, keepNext, pendingBm ?? ctx.blockBookmarks.get(child), pendingBreak),
        );
      } else {
        out.push(...buildBlock(ctx, child, availableWidthTwip, maxHeightTwip, bodyStyle, pendingBreak, pendingBm));
      }
      pendingBreak = false;
      pendingBm = undefined;
    }
    return out;
  }

  const unknown: never = block;
  const kindName = typeof (unknown as { is?: unknown }).is === "string" ? String((unknown as { is: string }).is) : "unknown";
  ctx.warnings.push({
    code: "unknown-block",
    message: "Encountered unsupported Still block kind and skipped it",
    detail: kindName,
  });
  return [];
}

function collapseSingleLine(raw: string): string {
  return sanitizeXmlText(raw).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function visualEmWidth(text: string): number {
  let ems = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      (cp >= 0x2e80 && cp <= 0x9fff) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x20000 && cp <= 0x2fa1f)
    ) {
      ems += 1.0;
    } else if (ch === " ") {
      ems += 0.26;
    } else if (ch >= "A" && ch <= "Z") {
      ems += 0.62;
    } else if (ch >= "0" && ch <= "9") {
      ems += 0.52;
    } else {
      ems += 0.46;
    }
  }
  return ems;
}

const STICK_TO_PREV = /^[）》，、：；。！？.,:;!?\)\]”’]+$/;
const STICK_TO_NEXT = /^[（《“‘(\[【]+$/;
const PREFERRED_AFTER = /[：:—–，、&]$/;
const PREFERRED_BEFORE = /^(?:与|及|和|对|于|在|中|暨|of|and|for|in|with|to|on|by)$/i;

function segmentTitleChunks(line: string, language: string): string[] {
  const rawTokens: string[] = [];
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const seg = new Intl.Segmenter(language || "zh-CN", { granularity: "word" });
    for (const part of seg.segment(line)) {
      if (part.segment) rawTokens.push(part.segment);
    }
  } else {
    for (const part of line.split(/(\s+)/)) {
      if (part) rawTokens.push(part);
    }
  }
  const chunks: string[] = [];
  for (const tok of rawTokens) {
    if (chunks.length > 0 && STICK_TO_PREV.test(tok)) {
      chunks[chunks.length - 1] = chunks[chunks.length - 1]! + tok;
    } else if (chunks.length > 0 && STICK_TO_NEXT.test(chunks[chunks.length - 1]!)) {
      chunks[chunks.length - 1] = chunks[chunks.length - 1]! + tok;
    } else {
      chunks.push(tok);
    }
  }
  return chunks;
}

function balanceTitleLines(
  raw: string,
  availableWidthTwip: number,
  fontSizePt: number,
  language: string,
): string[] {
  const cleaned = sanitizeXmlText(raw).replace(/\r\n?/g, "\n").trim();
  if (!cleaned) return [];
  if (cleaned.includes("\n")) {
    return cleaned.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  }
  const maxEms = (availableWidthTwip / 20) / Math.max(10, fontSizePt);
  const totalEms = visualEmWidth(cleaned);
  if (totalEms <= maxEms * 0.94) {
    return [cleaned];
  }
  const chunks = segmentTitleChunks(cleaned, language);
  if (chunks.length <= 1) return [cleaned];

  const targetLines = Math.max(2, Math.ceil(totalEms / (maxEms * 0.88)));
  if (targetLines === 2) {
    let bestSplit = -1;
    let bestScore = Infinity;
    for (let i = 1; i < chunks.length; i++) {
      const left = chunks.slice(0, i).join("").trimEnd();
      const right = chunks.slice(i).join("").trimStart();
      if (!left || !right) continue;
      const lw = visualEmWidth(left);
      const rw = visualEmWidth(right);
      if (lw > maxEms * 0.95 || rw > maxEms * 0.95) continue;
      let score = Math.abs(lw - rw);
      if (lw < rw * 0.72) score += 1.2;
      if (PREFERRED_AFTER.test(left)) score -= 1.8;
      const firstRight = chunks[i]!.trim();
      if (PREFERRED_BEFORE.test(firstRight)) score -= 1.0;
      const lastLeft = chunks[i - 1]!.trim();
      if (PREFERRED_BEFORE.test(lastLeft)) score += 2.2;
      if (score < bestScore) {
        bestScore = score;
        bestSplit = i;
      }
    }
    if (bestSplit > 0) {
      return [
        chunks.slice(0, bestSplit).join("").trimEnd(),
        chunks.slice(bestSplit).join("").trimStart(),
      ];
    }
  }

  const targetWidth = totalEms / targetLines;
  const lines: string[] = [];
  let current = "";
  for (const chunk of chunks) {
    const candidate = current + chunk;
    if (current.trim().length > 0 && visualEmWidth(candidate.trim()) > Math.min(maxEms * 0.94, targetWidth * 1.15)) {
      lines.push(current.trim());
      current = chunk.trimStart();
    } else {
      current = candidate;
    }
  }
  if (current.trim().length > 0) lines.push(current.trim());
  return lines.length > 0 ? lines : [cleaned];
}

function makeMultilineRuns(docx: typeof DocxModule, lines: readonly string[]): DocxModule.TextRun[] {
  return lines.map(
    (line, idx) =>
      new docx.TextRun({
        text: line,
        ...(idx > 0 ? { break: 1 } : {}),
      }),
  );
}

function buildCoverElements(
  ctx: BuildContext,
  doc: StillDocument,
  availableWidthTwip: number,
): { readonly elements: DocxModule.FileChild[]; readonly wantsBreakAfter: boolean } {
  const { meta } = doc;
  const { cover } = ctx.theme;
  const hasMeta = Boolean(meta.title || meta.subtitle || meta.author || meta.date || meta.summary);
  if (!hasMeta) return { elements: [], wantsBreakAfter: false };

  const lang = ctx.effectiveLanguage;
  const accentCol = normalizeHex(ctx.theme.colors.accent, "1D4ED8");
  const borderCol = normalizeHex(ctx.theme.colors.border, "CBD5E1");
  const out: DocxModule.FileChild[] = [];

  if (cover.enabled) {
    if (cover.style === "accent-bar") {
      out.push(
        new ctx.docx.Paragraph({
          style: "BodyNoIndent",
          spacing: { before: 400, after: 0 },
          border: { top: { style: ctx.docx.BorderStyle.SINGLE, size: 36, space: 1, color: accentCol } },
          children: [],
        }),
      );
    }
    if (meta.title) {
      const titleLines = balanceTitleLines(meta.title, availableWidthTwip, ctx.theme.sizes.coverTitlePt, lang);
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverTitle",
          children: makeMultilineRuns(ctx.docx, titleLines),
        }),
      );
    }
    if (meta.subtitle) {
      const subLines = sanitizeXmlText(meta.subtitle).replace(/\r\n?/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSubtitle",
          children: makeMultilineRuns(ctx.docx, subLines),
        }),
      );
    }
    out.push(
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        spacing: { before: 120, after: 280 },
        border: { bottom: { style: ctx.docx.BorderStyle.SINGLE, size: 6, space: 1, color: borderCol } },
        children: [],
      }),
    );
    if (cover.showAuthor && meta.author) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          children: [
            new ctx.docx.TextRun({ text: ctx.locale.authorPrefix, bold: true }),
            new ctx.docx.TextRun({ text: sanitizeXmlText(meta.author) }),
          ],
        }),
      );
    }
    if (cover.showDate && meta.date) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          children: [
            new ctx.docx.TextRun({ text: ctx.locale.datePrefix, bold: true }),
            new ctx.docx.TextRun({ text: sanitizeXmlText(meta.date) }),
          ],
        }),
      );
    }
    if (cover.showSummary && meta.summary) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSummary",
          children: [new ctx.docx.TextRun({ text: sanitizeXmlText(meta.summary) })],
        }),
      );
    }
    return { elements: out, wantsBreakAfter: true };
  }

  if (meta.title) {
    const titleLines = balanceTitleLines(meta.title, availableWidthTwip, ctx.theme.sizes.coverTitlePt, lang);
    out.push(
      new ctx.docx.Paragraph({
        style: "CoverTitle",
        alignment: ctx.docx.AlignmentType.CENTER,
        spacing: { before: 120, after: 100 },
        children: makeMultilineRuns(ctx.docx, titleLines),
      }),
    );
    if (meta.subtitle) {
      const subLines = sanitizeXmlText(meta.subtitle).replace(/\r\n?/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSubtitle",
          alignment: ctx.docx.AlignmentType.CENTER,
          spacing: { before: 0, after: 100 },
          children: makeMultilineRuns(ctx.docx, subLines),
        }),
      );
    }
    const metaLine = [meta.author, meta.date].filter(Boolean).map((s) => sanitizeXmlText(s!)).join("  ·  ");
    if (metaLine) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          alignment: ctx.docx.AlignmentType.CENTER,
          spacing: { before: 0, after: 160 },
          children: [new ctx.docx.TextRun({ text: metaLine })],
        }),
      );
    }
    if (meta.summary) {
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverSummary",
          spacing: { before: 80, after: 180 },
          children: [new ctx.docx.TextRun({ text: sanitizeXmlText(meta.summary) })],
        }),
      );
    }
  }
  return { elements: out, wantsBreakAfter: false };
}

type TocHeadingEntry = {
  readonly level: number;
  readonly text: string;
  readonly bookmark: string;
};

function collectTocHeadings(blocks: readonly Still[], maxLevel: number, ctx: BuildContext): TocHeadingEntry[] {
  const out: TocHeadingEntry[] = [];
  const walk = (list: readonly Still[]) => {
    for (const block of list) {
      if (block.is === "heading" && block.level <= maxLevel) {
        const bm = ctx.blockBookmarks.get(block);
        const text = sanitizeXmlText(stillTextToPlain(block.content)).replace(/[\r\n]+/g, " ").trim();
        if (bm && text) {
          out.push({ level: block.level, text, bookmark: bm });
        }
      } else if (block.is === "group") {
        walk(block.blocks);
      }
    }
  };
  walk(blocks);
  return out;
}

function buildCleanTocSdt(
  docx: typeof DocxModule,
  title: string,
  maxLevel: number,
  entries: readonly TocHeadingEntry[],
): DocxModule.FileChild {
  const fldBeginRun = new docx.BuilderElement({
    name: "w:r",
    children: [
      new docx.BuilderElement({ name: "w:fldChar", attributes: { type: { key: "w:fldCharType", value: "begin" } } }),
      (() => {
        const instr = new docx.BuilderElement({
          name: "w:instrText",
          attributes: { space: { key: "xml:space", value: "preserve" } },
        });
        (instr as unknown as { root: unknown[] }).root.push(' TOC \\o "1-' + maxLevel + '" \\h ');
        return instr;
      })(),
      new docx.BuilderElement({ name: "w:fldChar", attributes: { type: { key: "w:fldCharType", value: "separate" } } }),
    ],
  });
  const fldEndRun = new docx.BuilderElement({
    name: "w:r",
    children: [
      new docx.BuilderElement({ name: "w:fldChar", attributes: { type: { key: "w:fldCharType", value: "end" } } }),
    ],
  });

  const entryParagraphs = entries.map((entry, idx) => {
    const link = new docx.InternalHyperlink({
      anchor: entry.bookmark,
      children: [new docx.TextRun({ text: entry.text })],
    });
    const children: DocxModule.ParagraphChild[] = [];
    if (idx === 0) children.push(fldBeginRun as unknown as DocxModule.ParagraphChild);
    children.push(link);
    if (idx === entries.length - 1) children.push(fldEndRun as unknown as DocxModule.ParagraphChild);
    return new docx.Paragraph({
      style: "TOC" + entry.level,
      children,
    });
  });

  const sdtPr = new docx.BuilderElement({
    name: "w:sdtPr",
    children: [
      new docx.BuilderElement({ name: "w:alias", attributes: { val: { key: "w:val", value: title } } }),
      new docx.BuilderElement({
        name: "w:docPartObj",
        children: [
          new docx.BuilderElement({ name: "w:docPartGallery", attributes: { val: { key: "w:val", value: "Table of Contents" } } }),
          new docx.BuilderElement({ name: "w:docPartUnique" }),
        ],
      }),
    ],
  });

  const sdtContent = new docx.BuilderElement({
    name: "w:sdtContent",
    children: entryParagraphs,
  });

  return new docx.BuilderElement({
    name: "w:sdt",
    children: [sdtPr, sdtContent],
  }) as unknown as DocxModule.FileChild;
}

function buildTocElements(
  ctx: BuildContext,
  doc: StillDocument,
  pageBreakBefore: boolean,
): { readonly elements: DocxModule.FileChild[]; readonly wantsBreakAfter: boolean } {
  const { contents } = ctx.theme;
  if (contents.enabled === false) return { elements: [], wantsBreakAfter: false };
  const entries = collectTocHeadings(doc.blocks, contents.maxLevel, ctx);
  const threshold = contents.enabled === "auto" ? Math.max(1, contents.minHeadings ?? 5) : 1;
  if (entries.length < threshold) return { elements: [], wantsBreakAfter: false };

  const title = sanitizeXmlText(contents.title ?? ctx.locale.tocTitle);
  const out: DocxModule.FileChild[] = [
    new ctx.docx.Paragraph({
      style: "TOCHeading",
      ...(pageBreakBefore ? { pageBreakBefore: true } : {}),
      children: [new ctx.docx.TextRun({ text: title })],
    }),
    buildCleanTocSdt(ctx.docx, title, contents.maxLevel, entries),
  ];
  return { elements: out, wantsBreakAfter: contents.pageBreakAfter };
}

function makeHeadersFooters(
  ctx: BuildContext,
  doc: StillDocument,
  differentFirst: boolean,
): { headers?: DocxModule.ISectionOptions["headers"]; footers?: DocxModule.ISectionOptions["footers"] } {
  const { headerFooter } = ctx.theme;
  const result: { headers?: DocxModule.ISectionOptions["headers"]; footers?: DocxModule.ISectionOptions["footers"] } = {};

  if (headerFooter.showHeader) {
    const title = collapseSingleLine(headerFooter.headerText ?? doc.meta.title ?? "");
    const defaultHeader = new ctx.docx.Header({
      children: [
        new ctx.docx.Paragraph({
          style: "Header",
          children: title ? [new ctx.docx.TextRun({ text: title })] : [],
        }),
      ],
    });
    const emptyHeader = new ctx.docx.Header({
      children: [new ctx.docx.Paragraph({ style: "BodyNoIndent", children: [] })],
    });
    result.headers = differentFirst ? { default: defaultHeader, first: emptyHeader } : { default: defaultHeader };
  }

  if (headerFooter.showFooter) {
    const footerRuns: DocxModule.ParagraphChild[] = [];
    if (headerFooter.showPageNumber) {
      footerRuns.push(
        new ctx.docx.TextRun({ text: ctx.locale.pagePrefix }),
        new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.CURRENT] }),
      );
      if (ctx.locale.pageSuffix) {
        footerRuns.push(new ctx.docx.TextRun({ text: ctx.locale.pageSuffix }));
      }
      if (headerFooter.showTotalPages) {
        footerRuns.push(
          new ctx.docx.TextRun({ text: ctx.locale.totalPagesPrefix }),
          new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.TOTAL_PAGES] }),
        );
        if (ctx.locale.totalPagesSuffix) {
          footerRuns.push(new ctx.docx.TextRun({ text: ctx.locale.totalPagesSuffix }));
        }
      }
    }
    const defaultFooter = new ctx.docx.Footer({
      children: [new ctx.docx.Paragraph({ style: "Footer", children: footerRuns })],
    });
    const emptyFooter = new ctx.docx.Footer({
      children: [new ctx.docx.Paragraph({ style: "BodyNoIndent", children: [] })],
    });
    result.footers = differentFirst ? { default: defaultFooter, first: emptyFooter } : { default: defaultFooter };
  }

  return result;
}

function makeSectionProperties(
  docx: typeof DocxModule,
  theme: StillTheme,
  orientation: "portrait" | "landscape",
  differentFirst: boolean,
): DocxModule.ISectionPropertiesOptions {
  const portraitDims = paperDimensionsMm(theme.paper.size, "portrait");
  return {
    titlePage: differentFirst,
    page: {
      size: {
        width: mmToTwip(portraitDims.widthMm),
        height: mmToTwip(portraitDims.heightMm),
        orientation:
          orientation === "landscape"
            ? docx.PageOrientation.LANDSCAPE
            : docx.PageOrientation.PORTRAIT,
      },
      margin: {
        top: mmToTwip(theme.paper.marginsMm.top),
        bottom: mmToTwip(theme.paper.marginsMm.bottom),
        left: mmToTwip(theme.paper.marginsMm.left),
        right: mmToTwip(theme.paper.marginsMm.right),
        header: mmToTwip(12.5),
        footer: mmToTwip(12.5),
      },
    },
  };
}

export async function exportWord(
  doc: StillDocument,
  options?: WordExportOptions,
): Promise<WordExportResult> {
  const startedAt = performance.now();
  const { docx, math } = await loadDocx();
  const theme = options?.theme ?? themeForLanguage(doc.meta.language);
  const effectiveLanguage = (doc.meta.language ?? theme.language).trim() || "en-US";
  const cjk = isCjkLanguage(effectiveLanguage);
  const locale = resolveLocale(effectiveLanguage);

  const ctx: BuildContext = {
    docx,
    math,
    theme,
    effectiveLanguage,
    cjk,
    locale,
    warnings: [],
    bookmarkById: new Map(),
    blockBookmarks: new Map(),
    itemBookmarks: new Map(),
    footnoteIdMap: new Map(),
    orderedStartConfigs: new Map(),
    listInstance: 0,
    inFootnote: false,
    quoteDepth: 0,
    stats: {
      blocks: 0,
      headings: 0,
      tables: 0,
      formulas: 0,
      formulaFallbacks: 0,
      pictures: 0,
      footnotes: 0,
    },
  };

  if (locale.unsupportedLanguage) {
    ctx.warnings.push({
      code: "unsupported-language-labels",
      message: "Generated document labels (contents, footer, callouts) fall back to English for language " + locale.unsupportedLanguage,
      detail: locale.unsupportedLanguage,
    });
  }

  const usedBookmarks = new Set<string>();
  preIndexBookmarks(doc.blocks, ctx, usedBookmarks);

  const uniqueFootnotes: { num: number; blocks: readonly Still[] }[] = [];
  if (doc.footnotes) {
    let nextFn = 1;
    for (const fn of doc.footnotes) {
      if (ctx.footnoteIdMap.has(fn.id)) {
        ctx.warnings.push({
          code: "duplicate-footnote",
          message: "Duplicate footnote id ignored; first definition kept",
          detail: fn.id,
        });
        continue;
      }
      ctx.footnoteIdMap.set(fn.id, nextFn);
      uniqueFootnotes.push({ num: nextFn, blocks: fn.blocks });
      nextFn++;
    }
  }

  const portraitWidth = textWidthTwip(theme, "portrait");
  const portraitHeight = textHeightTwip(theme, "portrait");
  const landscapeWidth = textWidthTwip(theme, "landscape");
  const landscapeHeight = textHeightTwip(theme, "landscape");
  const allowLandscapeWide = options?.wideTableLandscape !== false && theme.paper.orientation === "portrait";

  type SectionChunk = {
    orientation: "portrait" | "landscape";
    children: DocxModule.FileChild[];
  };

  const sections: SectionChunk[] = [{ orientation: theme.paper.orientation, children: [] }];
  const pushToCurrent = (items: DocxModule.FileChild[]) => {
    sections[sections.length - 1]!.children.push(...items);
  };

  const initialWidth = theme.paper.orientation === "landscape" ? landscapeWidth : portraitWidth;
  const coverBuilt = buildCoverElements(ctx, doc, initialWidth);
  pushToCurrent(coverBuilt.elements);
  let pendingPageBreak = coverBuilt.wantsBreakAfter;

  const tocBuilt = buildTocElements(ctx, doc, pendingPageBreak);
  if (tocBuilt.elements.length > 0) {
    pushToCurrent(tocBuilt.elements);
    pendingPageBreak = tocBuilt.wantsBreakAfter;
  }

  const isWideTable = (b: Still | undefined): b is Extract<Still, { is: "table" }> =>
    Boolean(allowLandscapeWide && b && b.is === "table" && shouldUseLandscapeForTable(b, portraitWidth));

  const isShortLeadIn = (b: Still | undefined): boolean => {
    if (!b) return false;
    if (b.is === "paragraph" && !b.quiet) return stillTextToPlain(b.content).length <= 240;
    return false;
  };

  for (let i = 0; i < doc.blocks.length; i++) {
    const block = doc.blocks[i]!;
    let wideIdx = -1;
    if (isWideTable(block)) {
      wideIdx = i;
    } else if (block.is === "heading" && isWideTable(doc.blocks[i + 1])) {
      wideIdx = i + 1;
    } else if (block.is === "heading" && isShortLeadIn(doc.blocks[i + 1]) && isWideTable(doc.blocks[i + 2])) {
      wideIdx = i + 2;
    }

    if (wideIdx >= i) {
      pendingPageBreak = false;
      const landscapeChildren: DocxModule.FileChild[] = [];
      for (let j = i; j < wideIdx; j++) {
        landscapeChildren.push(...buildBlock(ctx, doc.blocks[j]!, landscapeWidth, landscapeHeight, "Normal"));
      }
      const wideBlock = doc.blocks[wideIdx] as Extract<Still, { is: "table" }>;
      const built = buildTable(
        docx,
        wideBlock,
        theme,
        landscapeWidth,
        (t, ov) => buildRuns(ctx, t, landscapeWidth, ov),
        {
          ...(ctx.blockBookmarks.get(wideBlock) ? { bookmarkId: ctx.blockBookmarks.get(wideBlock)! } : {}),
          captionSizeHalfPt: ptToHalfPt(theme.sizes.captionPt),
        },
      );
      ctx.stats.blocks++;
      ctx.stats.tables++;
      if (built.scaled) {
        ctx.warnings.push({
          code: "wide-table-scaled",
          message: "Wide landscape table font and padding were scaled down to fit",
        });
      }
      for (const w of built.warnings) ctx.warnings.push(w);
      landscapeChildren.push(...built.elements);
      sections.push({ orientation: "landscape", children: landscapeChildren });
      sections.push({ orientation: "portrait", children: [] });
      i = wideIdx;
      continue;
    }

    const availW = theme.paper.orientation === "landscape" ? landscapeWidth : portraitWidth;
    const availH = theme.paper.orientation === "landscape" ? landscapeHeight : portraitHeight;
    const built = buildBlock(ctx, block, availW, availH, "Normal", pendingPageBreak);
    if (built.length > 0) pendingPageBreak = false;
    pushToCurrent(built);
  }

  const nonEmptySections = sections.filter((s) => s.children.length > 0);
  if (nonEmptySections.length === 0) {
    nonEmptySections.push({
      orientation: theme.paper.orientation,
      children: [new docx.Paragraph({ style: "Normal", children: [] })],
    });
  }

  const footnotesRecord: Record<number, { children: (DocxModule.Paragraph | DocxModule.Table)[] }> = {};
  ctx.inFootnote = true;
  for (const fn of uniqueFootnotes) {
    const fnChildren: (DocxModule.Paragraph | DocxModule.Table)[] = [];
    for (const blk of fn.blocks) {
      const built = buildBlock(ctx, blk, portraitWidth, portraitHeight, "FootnoteText");
      for (const item of built) {
        if (item instanceof docx.Paragraph || item instanceof docx.Table) {
          fnChildren.push(item);
        }
      }
    }
    const last = fnChildren[fnChildren.length - 1];
    if (!last || !(last instanceof docx.Paragraph)) {
      fnChildren.push(new docx.Paragraph({ style: "FootnoteText", children: [] }));
    }
    footnotesRecord[fn.num] = { children: fnChildren };
    ctx.stats.footnotes++;
  }
  ctx.inFootnote = false;

  const firstDifferent = Boolean(
    theme.headerFooter.differentFirstPage && (theme.cover.enabled || Boolean(doc.meta.title)),
  );
  const docxSections: DocxModule.ISectionOptions[] = nonEmptySections.map((sec, idx) => {
    const diffFirst = idx === 0 && firstDifferent;
    const hf = makeHeadersFooters(ctx, doc, diffFirst);
    return {
      properties: makeSectionProperties(docx, theme, sec.orientation, diffFirst),
      ...(hf.headers ? { headers: hf.headers } : {}),
      ...(hf.footers ? { footers: hf.footers } : {}),
      children: sec.children,
    };
  });

  const east = eastAsianFonts(theme.fonts);
  const externalStyles = buildStylesXml(theme, effectiveLanguage, east);
  const fontTableXml = buildFontTableXml(theme, east);

  const wordDoc = new docx.Document({
    ...(doc.meta.title ? { title: collapseSingleLine(doc.meta.title) } : {}),
    creator: doc.meta.author ? sanitizeXmlText(doc.meta.author) : "Orbit in Obsidian",
    ...(doc.meta.subject ? { subject: sanitizeXmlText(doc.meta.subject) } : {}),
    ...(doc.meta.summary ? { description: sanitizeXmlText(doc.meta.summary) } : {}),
    ...(doc.meta.keywords ? { keywords: sanitizeXmlText(doc.meta.keywords.join(", ")) } : {}),
    lastModifiedBy: doc.meta.author ? sanitizeXmlText(doc.meta.author) : "Orbit in Obsidian",
    compatibility: { doNotExpandShiftReturn: true },
    externalStyles,
    numbering: createNumberingConfig(ctx, east.body.primary),
    ...(Object.keys(footnotesRecord).length > 0 ? { footnotes: footnotesRecord } : {}),
    sections: docxSections,
  });

  const arrayBuffer = await docx.Packer.toArrayBuffer(wordDoc, false, [
    { path: "word/fontTable.xml", data: fontTableXml },
  ]);

  return {
    bytes: new Uint8Array(arrayBuffer),
    warnings: ctx.warnings,
    stats: {
      ...ctx.stats,
      durationMs: Number((performance.now() - startedAt).toFixed(2)),
    },
  };
}
