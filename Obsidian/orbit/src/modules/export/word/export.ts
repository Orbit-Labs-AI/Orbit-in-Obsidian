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
  type StillTableData,
  type StillText,
} from "../../../shared/still.ts";
import type { StillTheme } from "../../../shared/still-theme.ts";
import { CODE_TOKEN_COLORS, highlightCodeLine } from "./highlight.ts";
import { clampPictureSize, isImageDataEmpty, makeSolidPng } from "./images.ts";
import { buildDisplayMath, buildInlineMath } from "./math.ts";
import {
  makeBookmarkName,
  mmToTwip,
  normalizeHex,
  sanitizeUrl,
  sanitizeXmlText,
  twipToPx,
} from "./sanitize.ts";
import { buildFontTableXml, buildStylesXml, textHeightTwip, textWidthTwip } from "./styles.ts";
import { buildTable, shouldUseLandscapeForTable } from "./tables.ts";
import { isCjkLanguage, paperDimensionsMm, themeForLanguage } from "./themes.ts";

export type WordExportWarningCode =
  | "math-fallback"
  | "invalid-url"
  | "missing-footnote"
  | "duplicate-footnote"
  | "svg-without-fallback"
  | "empty-image"
  | "wide-table-scaled";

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
  readonly labelZh: string;
  readonly labelEn: string;
};

const CALLOUT_PALETTES: Readonly<Record<string, CalloutPalette>> = {
  note: { accent: "2563EB", bg: "EFF6FF", labelZh: "备注", labelEn: "Note" },
  abstract: { accent: "0891B2", bg: "ECFEFF", labelZh: "摘要", labelEn: "Abstract" },
  info: { accent: "0284C7", bg: "F0F9FF", labelZh: "信息", labelEn: "Info" },
  todo: { accent: "2563EB", bg: "EFF6FF", labelZh: "待办", labelEn: "Todo" },
  tip: { accent: "0D9488", bg: "F0FDFA", labelZh: "提示", labelEn: "Tip" },
  success: { accent: "16A34A", bg: "F0FDF4", labelZh: "成功", labelEn: "Success" },
  question: { accent: "D97706", bg: "FFFBEB", labelZh: "问题", labelEn: "Question" },
  warning: { accent: "D97706", bg: "FFFBEB", labelZh: "注意", labelEn: "Warning" },
  failure: { accent: "DC2626", bg: "FEF2F2", labelZh: "失败", labelEn: "Failure" },
  danger: { accent: "DC2626", bg: "FEF2F2", labelZh: "警告", labelEn: "Danger" },
  bug: { accent: "E11D48", bg: "FFF1F2", labelZh: "缺陷", labelEn: "Bug" },
  example: { accent: "7C3AED", bg: "F5F3FF", labelZh: "示例", labelEn: "Example" },
  quote: { accent: "64748B", bg: "F8FAFC", labelZh: "引用", labelEn: "Quote" },
};

const STATE_TONE_PALETTES: Readonly<Record<StillStateTone, { accent: string; bg: string }>> = {
  neutral: { accent: "64748B", bg: "F8FAFC" },
  info: { accent: "0284C7", bg: "F0F9FF" },
  ok: { accent: "16A34A", bg: "F0FDF4" },
  warn: { accent: "D97706", bg: "FFFBEB" },
  bad: { accent: "DC2626", bg: "FEF2F2" },
};

function calloutPalette(kind: StillCalloutKind): CalloutPalette {
  const key = kind.trim().toLowerCase();
  return CALLOUT_PALETTES[key] ?? CALLOUT_PALETTES["note"]!;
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

type BuildContext = {
  readonly docx: typeof DocxModule;
  readonly math: typeof DocxMathModule;
  readonly theme: StillTheme;
  readonly cjk: boolean;
  readonly warnings: WordExportWarning[];
  readonly bookmarkById: Map<string, string>;
  readonly headingBookmarks: Map<Still, string>;
  readonly footnoteIdMap: Map<string, number>;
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
  const walk = (list: readonly Still[]) => {
    for (const block of list) {
      if (block.is === "heading") {
        const bm = makeBookmarkName(block.id, "sec_" + headingCounter++, used);
        ctx.headingBookmarks.set(block, bm);
        if (block.id && !ctx.bookmarkById.has(block.id)) {
          ctx.bookmarkById.set(block.id, bm);
        }
      } else if (block.id) {
        const bm = makeBookmarkName(block.id, "blk_" + headingCounter++, used);
        ctx.headingBookmarks.set(block, bm);
        if (!ctx.bookmarkById.has(block.id)) {
          ctx.bookmarkById.set(block.id, bm);
        }
      }
      if (block.is === "quote" || block.is === "callout" || block.is === "group") {
        walk(block.blocks);
      } else if (block.is === "list") {
        for (const item of block.items) {
          if (item.id && !ctx.bookmarkById.has(item.id)) {
            const bm = makeBookmarkName(item.id, "item_" + headingCounter++, used);
            ctx.bookmarkById.set(item.id, bm);
          }
          if (item.blocks) walk(item.blocks);
        }
      }
    }
  };
  walk(blocks);
}

function createNumberingConfig(docx: typeof DocxModule, theme: StillTheme): DocxModule.INumberingOptions {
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
  const eastFont = theme.fonts.eastAsia.primary;
  const latinFont = theme.fonts.latin.primary;

  return {
    config: [
      {
        reference: "orbit-bullet",
        levels: bullets.map((sym, level) => ({
          level,
          format: docx.LevelFormat.BULLET,
          text: sym,
          alignment: docx.AlignmentType.LEFT,
          style: {
            paragraph: {
              indent: { left: 420 + level * 360, hanging: 240 },
            },
            run: {
              font: { ascii: latinFont, hAnsi: latinFont, eastAsia: eastFont },
            },
          },
        })),
      },
      {
        reference: "orbit-ordered",
        levels: orderedFormats.map((format, level) => ({
          level,
          format,
          text: "%" + (level + 1) + ".",
          alignment: docx.AlignmentType.LEFT,
          style: {
            paragraph: {
              indent: { left: 420 + level * 360, hanging: 280 },
            },
            run: {
              font: { ascii: latinFont, hAnsi: latinFont, eastAsia: eastFont },
            },
          },
        })),
      },
    ],
  };
}

function makeImageRun(
  ctx: BuildContext,
  data: StillImageData,
  widthPx: number,
  heightPx: number,
  says: string,
): DocxModule.ImageRun | null {
  if (isImageDataEmpty(data)) {
    ctx.warnings.push({
      code: "empty-image",
      message: "Image has no bytes and was replaced by its text description",
      detail: says,
    });
    return null;
  }
  const alt = sanitizeXmlText(says || "image").slice(0, 200);
  if (data.kind === "svg") {
    const svgBytes = new TextEncoder().encode(sanitizeXmlText(data.svg));
    if (data.fallback && data.fallback.bytes.byteLength > 0) {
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
      message: "SVG picture supplied without raster fallback; generated a placeholder fallback PNG for legacy viewers",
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

function buildRuns(
  ctx: BuildContext,
  text: StillText,
  maxWidthTwip: number,
  overrides?: { readonly sizeHalfPt?: number; readonly bold?: boolean; readonly color?: string },
): DocxModule.ParagraphChild[] {
  const runs = stillTextToRuns(text);
  const out: DocxModule.ParagraphChild[] = [];
  const highlightHex = normalizeHex(ctx.theme.colors.highlightBg, "FEF08A");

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
        out.push(
          new ctx.docx.TextRun({
            text: part,
            ...(i > 0 ? { break: 1 } : {}),
            ...(runStyle ? { style: runStyle } : {}),
            ...(isBold !== undefined ? { bold: isBold } : {}),
            ...(run.italic ? { italics: true } : {}),
            ...(run.struck ? { strike: true } : {}),
            ...(run.underline ? { underline: { type: ctx.docx.UnderlineType.SINGLE } } : {}),
            ...(run.sup ? { superScript: true } : {}),
            ...(run.sub ? { subScript: true } : {}),
            ...(overrides?.sizeHalfPt !== undefined ? { size: overrides.sizeHalfPt } : {}),
            ...(runColor ? { color: runColor } : {}),
            ...(hlFill && !run.code
              ? { shading: { type: ctx.docx.ShadingType.CLEAR, fill: hlFill } }
              : {}),
          }),
        );
      }
      return;
    }

    if (run.is === "break") {
      out.push(new ctx.docx.TextRun({ break: 1 }));
      return;
    }

    if (run.is === "footnote") {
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
      out.push(
        buildInlineMath(ctx.docx, ctx.math, run.latex, (latex, reason) => {
          ctx.stats.formulaFallbacks++;
          ctx.warnings.push({
            code: "math-fallback",
            message: "Inline LaTeX could not be converted to OMML: " + reason,
            detail: latex,
          });
        }),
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
      const childRuns: DocxModule.ParagraphChild[] = [];
      const prevLen = out.length;
      for (const child of run.runs) emitRun(child, true);
      childRuns.push(...out.splice(prevLen));
      if (childRuns.length === 0) {
        childRuns.push(new ctx.docx.TextRun({ text: sanitizeXmlText(run.to), style: "Hyperlink" }));
      }

      if (run.internal || run.to.startsWith("#")) {
        const rawTarget = run.to.startsWith("#") ? run.to.slice(1) : run.to;
        const anchor = ctx.bookmarkById.get(rawTarget);
        if (anchor) {
          out.push(new ctx.docx.InternalHyperlink({ anchor, children: childRuns }));
        } else {
          out.push(...childRuns);
        }
        return;
      }

      const safe = sanitizeUrl(run.to);
      if (!safe) {
        ctx.warnings.push({
          code: "invalid-url",
          message: "Skipped unsafe or malformed hyperlink URL",
          detail: run.to,
        });
        out.push(
          new ctx.docx.TextRun({
            text: sanitizeXmlText(stillTextToPlain(run.runs) || run.to),
          }),
        );
        return;
      }
      out.push(new ctx.docx.ExternalHyperlink({ link: safe, children: childRuns }));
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
): DocxModule.FileChild[] {
  const cleaned = sanitizeXmlText(code).replace(/\r\n?/g, "\n");
  const lines = cleaned.split("\n");
  const bg = normalizeHex(ctx.theme.colors.codeBg, "F4F6F8");
  const borderCol = normalizeHex(ctx.theme.colors.border, "CBD5E1");
  const headerBg = normalizeHex(ctx.theme.colors.tableHeaderBg, "EDF2F7");

  const paragraphs: DocxModule.Paragraph[] = [];
  const labelParts: string[] = [];
  if (title) labelParts.push(sanitizeXmlText(title));
  if (language) labelParts.push(sanitizeXmlText(language.toUpperCase()));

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
    cellChildren.push(
      new ctx.docx.Paragraph({
        style: "CodeBlock",
        children: runs,
      }),
    );
  }
  if (cellChildren.length === 0) {
    cellChildren.push(new ctx.docx.Paragraph({ style: "CodeBlock", children: [new ctx.docx.TextRun({ text: " " })] }));
  }

  const rows: DocxModule.TableRow[] = [];
  if (labelParts.length > 0) {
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
                children: [new ctx.docx.TextRun({ text: labelParts.join("  ·  ") })],
              }),
            ],
          }),
        ],
      }),
    );
  }
  rows.push(
    new ctx.docx.TableRow({
      cantSplit: lines.length <= 28,
      children: [
        new ctx.docx.TableCell({
          width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
          shading: { type: ctx.docx.ShadingType.CLEAR, fill: bg },
          margins: { top: 100, bottom: 100, left: 160, right: 160 },
          children: cellChildren,
        }),
      ],
    }),
  );

  const borderSpec = { style: ctx.docx.BorderStyle.SINGLE, size: 4, color: borderCol };
  const table = new ctx.docx.Table({
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: [availableWidthTwip],
    layout: ctx.docx.TableLayoutType.FIXED,
    borders: {
      top: borderSpec,
      bottom: borderSpec,
      left: { style: ctx.docx.BorderStyle.SINGLE, size: 12, color: normalizeHex(ctx.theme.colors.accent, "1D4ED8") },
      right: borderSpec,
      insideHorizontal: borderSpec,
      insideVertical: { style: ctx.docx.BorderStyle.NONE, size: 0, color: "auto" },
    },
    rows,
  });

  paragraphs.push(
    new ctx.docx.Paragraph({
      style: "BodyNoIndent",
      spacing: { before: 0, after: 80 },
      children: [],
    }),
  );
  return [table, ...paragraphs];
}

function buildCallout(
  ctx: BuildContext,
  kind: StillCalloutKind,
  title: StillText | undefined,
  blocks: readonly Still[],
  availableWidthTwip: number,
  maxHeightTwip: number,
): DocxModule.FileChild[] {
  const pal = calloutPalette(kind);
  const innerWidth = Math.max(1800, availableWidthTwip - 360);
  const defaultTitle = ctx.cjk ? pal.labelZh : pal.labelEn;
  const titleRuns = title
    ? buildRuns(ctx, title, innerWidth, { bold: true, color: pal.accent })
    : [new ctx.docx.TextRun({ text: defaultTitle, bold: true, color: pal.accent })];

  const cellChildren: (DocxModule.Paragraph | DocxModule.Table)[] = [
    new ctx.docx.Paragraph({
      style: "CalloutTitle",
      children: titleRuns,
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

  const none = { style: ctx.docx.BorderStyle.NONE, size: 0, color: "auto" } as const;
  const table = new ctx.docx.Table({
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: [availableWidthTwip],
    layout: ctx.docx.TableLayoutType.FIXED,
    borders: {
      top: none,
      bottom: none,
      right: none,
      insideHorizontal: none,
      insideVertical: none,
      left: { style: ctx.docx.BorderStyle.SINGLE, size: 24, color: pal.accent },
    },
    rows: [
      new ctx.docx.TableRow({
        cantSplit: blocks.length <= 4,
        children: [
          new ctx.docx.TableCell({
            width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
            shading: { type: ctx.docx.ShadingType.CLEAR, fill: pal.bg },
            margins: { top: 100, bottom: 100, left: 180, right: 160 },
            children: cellChildren,
          }),
        ],
      }),
    ],
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "BodyNoIndent", spacing: { before: 0, after: 80 }, children: [] }),
  ];
}

function buildNumbersStrip(
  ctx: BuildContext,
  items: readonly { readonly value: string; readonly label: string; readonly aside?: string }[],
  availableWidthTwip: number,
): DocxModule.FileChild[] {
  if (items.length === 0) return [];
  const perRow = Math.min(4, items.length);
  const colW = Math.floor(availableWidthTwip / perRow);
  const colWidths = Array.from({ length: perRow }, (_, i) =>
    i === perRow - 1 ? availableWidthTwip - colW * (perRow - 1) : colW,
  );
  const borderCol = normalizeHex(ctx.theme.colors.border, "CBD5E1");
  const accentCol = normalizeHex(ctx.theme.colors.accent, "1D4ED8");
  const subtleBg = normalizeHex(ctx.theme.colors.subtleBg, "F8FAFC");
  const rows: DocxModule.TableRow[] = [];

  for (let start = 0; start < items.length; start += perRow) {
    const slice = items.slice(start, start + perRow);
    const cells: DocxModule.TableCell[] = [];
    for (let i = 0; i < perRow; i++) {
      const item = slice[i];
      const children: DocxModule.Paragraph[] = item
        ? [
            new ctx.docx.Paragraph({
              style: "NumbersValue",
              children: [new ctx.docx.TextRun({ text: sanitizeXmlText(item.value) })],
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
        : [new ctx.docx.Paragraph({ style: "BodyNoIndent", children: [] })];

      cells.push(
        new ctx.docx.TableCell({
          width: { size: colWidths[i]!, type: ctx.docx.WidthType.DXA },
          shading: { type: ctx.docx.ShadingType.CLEAR, fill: subtleBg },
          margins: { top: 100, bottom: 100, left: 100, right: 100 },
          children,
        }),
      );
    }
    rows.push(new ctx.docx.TableRow({ cantSplit: true, children: cells }));
  }

  const thin = { style: ctx.docx.BorderStyle.SINGLE, size: 4, color: borderCol };
  const table = new ctx.docx.Table({
    width: { size: availableWidthTwip, type: ctx.docx.WidthType.DXA },
    columnWidths: colWidths,
    layout: ctx.docx.TableLayoutType.FIXED,
    borders: {
      top: { style: ctx.docx.BorderStyle.SINGLE, size: 12, color: accentCol },
      bottom: thin,
      left: thin,
      right: thin,
      insideHorizontal: thin,
      insideVertical: thin,
    },
    rows,
  });

  return [
    table,
    new ctx.docx.Paragraph({ style: "BodyNoIndent", spacing: { before: 0, after: 80 }, children: [] }),
  ];
}

function buildStateBadge(
  ctx: BuildContext,
  label: string,
  value: string,
  asOf: string | undefined,
  tone: StillStateTone | undefined,
  keepNext?: boolean,
): DocxModule.Paragraph {
  const pal = STATE_TONE_PALETTES[tone ?? "neutral"];
  const muted = normalizeHex(ctx.theme.colors.muted, "59636E");
  const children: DocxModule.ParagraphChild[] = [
    new ctx.docx.TextRun({ text: sanitizeXmlText(label) + ": ", color: muted }),
    new ctx.docx.TextRun({ text: sanitizeXmlText(value), bold: true, color: pal.accent }),
  ];
  if (asOf) {
    children.push(
      new ctx.docx.TextRun({
        text: "  ·  " + sanitizeXmlText(asOf),
        color: muted,
      }),
    );
  }
  return new ctx.docx.Paragraph({
    style: "StateBadge",
    border: { left: { style: ctx.docx.BorderStyle.SINGLE, size: 18, space: 8, color: pal.accent } },
    shading: { type: ctx.docx.ShadingType.CLEAR, fill: pal.bg },
    indent: { left: 120 },
    ...(keepNext ? { keepNext: true } : {}),
    children,
  });
}

function buildList(
  ctx: BuildContext,
  ordered: boolean,
  items: readonly StillListItem[],
  availableWidthTwip: number,
  maxHeightTwip: number,
  level = 0,
): DocxModule.FileChild[] {
  const accentCol = normalizeHex(ctx.theme.colors.accent, "1D4ED8");
  const mutedCol = normalizeHex(ctx.theme.colors.muted, "59636E");
  const clampedLevel = Math.max(0, Math.min(8, level));
  const childIndent = 420 + clampedLevel * 360;
  const out: DocxModule.FileChild[] = [];

  for (const item of items) {
    const runs = buildRuns(ctx, item.content, Math.max(1200, availableWidthTwip - childIndent));
    const bm = item.id ? ctx.bookmarkById.get(item.id) : undefined;
    const itemChildren: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: runs })]
      : runs;

    if (item.ticked !== undefined) {
      const box = item.ticked ? "☑ " : "☐ ";
      out.push(
        new ctx.docx.Paragraph({
          style: "ListParagraph",
          indent: { left: childIndent, hanging: 240 },
          children: [
            new ctx.docx.TextRun({
              text: box,
              color: item.ticked ? accentCol : mutedCol,
            }),
            ...itemChildren,
          ],
        }),
      );
    } else {
      out.push(
        new ctx.docx.Paragraph({
          style: "ListParagraph",
          numbering: {
            reference: ordered ? "orbit-ordered" : "orbit-bullet",
            level: clampedLevel,
          },
          children: itemChildren,
        }),
      );
    }

    if (item.blocks && item.blocks.length > 0) {
      for (const child of item.blocks) {
        if (child.is === "list") {
          out.push(...buildList(ctx, Boolean(child.ordered), child.items, availableWidthTwip, maxHeightTwip, clampedLevel + 1));
        } else {
          out.push(...buildBlock(ctx, child, Math.max(1200, availableWidthTwip - childIndent), maxHeightTwip, "BodyNoIndent"));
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
): DocxModule.FileChild[] {
  ctx.stats.pictures++;
  const maxW = Math.round(twipToPx(availableWidthTwip));
  const maxH = Math.round(twipToPx(maxHeightTwip) * 0.82);
  const clamped = clampPictureSize(block.widthPx, block.heightPx, maxW, maxH);
  const imgRun = makeImageRun(ctx, block.data, clamped.widthPx, clamped.heightPx, block.says);

  const elements: DocxModule.FileChild[] = [];
  const align = alignToDocx(ctx.docx, block.align) ?? ctx.docx.AlignmentType.CENTER;
  const hasFollowing = Boolean(block.caption || block.table || keepNextAfter);

  if (imgRun) {
    elements.push(
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        alignment: align,
        keepNext: hasFollowing,
        spacing: { before: 120, after: block.caption ? 40 : 120 },
        children: [imgRun],
      }),
    );
  } else {
    elements.push(
      new ctx.docx.Paragraph({
        style: "Caption",
        keepNext: hasFollowing,
        children: [new ctx.docx.TextRun({ text: "[" + sanitizeXmlText(block.says || "Image") + "]", italics: true })],
      }),
    );
  }

  if (block.caption) {
    elements.push(
      new ctx.docx.Paragraph({
        style: "Caption",
        keepNext: Boolean(block.table || keepNextAfter),
        children: buildRuns(ctx, block.caption, availableWidthTwip),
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
      keepWholeTable,
    );
    elements.push(...built.elements);
  }

  return elements;
}

function buildBlock(
  ctx: BuildContext,
  block: Still,
  availableWidthTwip: number,
  maxHeightTwip: number,
  bodyStyle: "Normal" | "BodyNoIndent" | "Quote" | "CalloutBody" = "Normal",
): DocxModule.FileChild[] {
  ctx.stats.blocks++;

  if (block.is === "heading") {
    ctx.stats.headings++;
    const styleId = "Heading" + block.level;
    const bm = ctx.headingBookmarks.get(block);
    const runs = buildRuns(ctx, block.content, availableWidthTwip);
    const children: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: runs })]
      : runs;
    return [new ctx.docx.Paragraph({ style: styleId, children })];
  }

  if (block.is === "title") {
    const bm = ctx.headingBookmarks.get(block);
    const run = new ctx.docx.TextRun({ text: sanitizeXmlText(block.text) });
    const children: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: [run] })]
      : [run];
    return [new ctx.docx.Paragraph({ style: "BlockTitle", children })];
  }

  if (block.is === "paragraph") {
    const style = block.quiet ? "QuietNote" : bodyStyle;
    const paraAlign = alignToDocx(ctx.docx, block.align);
    const bm = ctx.headingBookmarks.get(block);
    const runs = buildRuns(ctx, block.content, availableWidthTwip);
    const children: DocxModule.ParagraphChild[] = bm
      ? [new ctx.docx.Bookmark({ id: bm, children: runs })]
      : runs;
    return [
      new ctx.docx.Paragraph({
        style,
        ...(paraAlign ? { alignment: paraAlign } : {}),
        children,
      }),
    ];
  }

  if (block.is === "list") {
    return buildList(ctx, Boolean(block.ordered), block.items, availableWidthTwip, maxHeightTwip, 0);
  }

  if (block.is === "table") {
    ctx.stats.tables++;
    const built = buildTable(
      ctx.docx,
      block,
      ctx.theme,
      availableWidthTwip,
      (t, ov) => buildRuns(ctx, t, availableWidthTwip, ov),
    );
    if (built.scaled) {
      ctx.warnings.push({
        code: "wide-table-scaled",
        message: "Wide table font and padding were scaled down to fit the page width",
      });
    }
    return built.elements;
  }

  if (block.is === "numbers") {
    return buildNumbersStrip(ctx, block.items, availableWidthTwip);
  }

  if (block.is === "state") {
    return [buildStateBadge(ctx, block.label, block.value, block.asOf, block.tone)];
  }

  if (block.is === "quote") {
    const out: DocxModule.FileChild[] = [];
    for (const child of block.blocks) {
      out.push(...buildBlock(ctx, child, Math.max(1800, availableWidthTwip - 600), maxHeightTwip, "Quote"));
    }
    if (block.attribution) {
      out.push(
        new ctx.docx.Paragraph({
          style: "Quote",
          alignment: ctx.docx.AlignmentType.RIGHT,
          children: [
            new ctx.docx.TextRun({ text: "— " }),
            ...buildRuns(ctx, block.attribution, Math.max(1800, availableWidthTwip - 600)),
          ],
        }),
      );
    }
    return out;
  }

  if (block.is === "callout") {
    return buildCallout(ctx, block.kind, block.title, block.blocks, availableWidthTwip, maxHeightTwip);
  }

  if (block.is === "code") {
    return buildCodeBlock(ctx, block.code, block.language, block.title, availableWidthTwip);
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
      ),
    ];
  }

  if (block.is === "picture") {
    return buildPicture(ctx, block, availableWidthTwip, maxHeightTwip);
  }

  if (block.is === "rule") {
    const borderCol = normalizeHex(ctx.theme.colors.border, "CBD5E1");
    return [
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        spacing: { before: 140, after: 140 },
        border: { bottom: { style: ctx.docx.BorderStyle.SINGLE, size: 6, space: 1, color: borderCol } },
        children: [],
      }),
    ];
  }

  if (block.is === "page-break") {
    return [
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        pageBreakBefore: true,
        spacing: { before: 0, after: 0 },
        children: [],
      }),
    ];
  }

  if (block.is === "group") {
    const out: DocxModule.FileChild[] = [];
    if (block.state || block.asOf) {
      const label = block.label ?? (ctx.cjk ? "状态" : "State");
      const val = block.state ?? (ctx.cjk ? "快照" : "Snapshot");
      out.push(buildStateBadge(ctx, label, val, block.asOf, "info", Boolean(block.keepTogether && block.blocks.length > 0)));
    }
    for (let i = 0; i < block.blocks.length; i++) {
      const child = block.blocks[i]!;
      const keepNext = Boolean(block.keepTogether && i < block.blocks.length - 1);
      if (child.is === "picture") {
        out.push(...buildPicture(ctx, child, availableWidthTwip, maxHeightTwip, keepNext));
      } else {
        out.push(...buildBlock(ctx, child, availableWidthTwip, maxHeightTwip, bodyStyle));
      }
    }
    return out;
  }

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

function buildCoverElements(ctx: BuildContext, doc: StillDocument, availableWidthTwip: number): DocxModule.FileChild[] {
  const { meta } = doc;
  const { cover } = ctx.theme;
  const hasMeta = Boolean(meta.title || meta.subtitle || meta.author || meta.date || meta.summary);
  if (!hasMeta) return [];

  const lang = doc.meta.language ?? ctx.theme.language;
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
      const label = ctx.cjk ? "作者：" : "Author: ";
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          children: [
            new ctx.docx.TextRun({ text: label, bold: true }),
            new ctx.docx.TextRun({ text: sanitizeXmlText(meta.author) }),
          ],
        }),
      );
    }
    if (cover.showDate && meta.date) {
      const label = ctx.cjk ? "日期：" : "Date: ";
      out.push(
        new ctx.docx.Paragraph({
          style: "CoverMeta",
          children: [
            new ctx.docx.TextRun({ text: label, bold: true }),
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
    out.push(
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        pageBreakBefore: true,
        spacing: { before: 0, after: 0 },
        children: [],
      }),
    );
    return out;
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
  return out;
}

function buildTocElements(ctx: BuildContext, doc: StillDocument): DocxModule.FileChild[] {
  const { contents } = ctx.theme;
  if (!contents.enabled) return [];
  const hasHeading = doc.blocks.some((b) => b.is === "heading");
  if (!hasHeading) return [];

  const title = sanitizeXmlText(contents.title ?? (ctx.cjk ? "目录" : "Contents"));
  const out: DocxModule.FileChild[] = [
    new ctx.docx.Paragraph({
      style: "TOCHeading",
      children: [new ctx.docx.TextRun({ text: title })],
    }),
    new ctx.docx.TableOfContents(title, {
      hyperlink: true,
      headingStyleRange: "1-" + contents.maxLevel,
    }),
  ];
  if (contents.pageBreakAfter) {
    out.push(
      new ctx.docx.Paragraph({
        style: "BodyNoIndent",
        pageBreakBefore: true,
        spacing: { before: 0, after: 0 },
        children: [],
      }),
    );
  }
  return out;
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
      if (ctx.cjk) {
        footerRuns.push(
          new ctx.docx.TextRun({ text: "第 " }),
          new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.CURRENT] }),
          new ctx.docx.TextRun({ text: " 页" }),
        );
        if (headerFooter.showTotalPages) {
          footerRuns.push(
            new ctx.docx.TextRun({ text: " / 共 " }),
            new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.TOTAL_PAGES] }),
            new ctx.docx.TextRun({ text: " 页" }),
          );
        }
      } else {
        footerRuns.push(
          new ctx.docx.TextRun({ text: "Page " }),
          new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.CURRENT] }),
        );
        if (headerFooter.showTotalPages) {
          footerRuns.push(
            new ctx.docx.TextRun({ text: " of " }),
            new ctx.docx.TextRun({ children: [ctx.docx.PageNumber.TOTAL_PAGES] }),
          );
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
  const cjk = isCjkLanguage(doc.meta.language ?? theme.language);

  const ctx: BuildContext = {
    docx,
    math,
    theme,
    cjk,
    warnings: [],
    bookmarkById: new Map(),
    headingBookmarks: new Map(),
    footnoteIdMap: new Map(),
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
  pushToCurrent(buildCoverElements(ctx, doc, initialWidth));
  pushToCurrent(buildTocElements(ctx, doc));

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
      );
      ctx.stats.blocks++;
      ctx.stats.tables++;
      if (built.scaled) {
        ctx.warnings.push({
          code: "wide-table-scaled",
          message: "Wide landscape table font and padding were scaled down to fit",
        });
      }
      landscapeChildren.push(...built.elements);
      sections.push({ orientation: "landscape", children: landscapeChildren });
      sections.push({ orientation: "portrait", children: [] });
      i = wideIdx;
      continue;
    }

    const availW = theme.paper.orientation === "landscape" ? landscapeWidth : portraitWidth;
    const availH = theme.paper.orientation === "landscape" ? landscapeHeight : portraitHeight;
    pushToCurrent(buildBlock(ctx, block, availW, availH, "Normal"));
  }

  const nonEmptySections = sections.filter((s) => s.children.length > 0);
  if (nonEmptySections.length === 0) {
    nonEmptySections.push({
      orientation: theme.paper.orientation,
      children: [new docx.Paragraph({ style: "Normal", children: [] })],
    });
  }

  const footnotesRecord: Record<number, { children: DocxModule.Paragraph[] }> = {};
  for (const fn of uniqueFootnotes) {
    const fnParas: DocxModule.Paragraph[] = [];
    for (const blk of fn.blocks) {
      if (blk.is === "paragraph") {
        fnParas.push(
          new docx.Paragraph({
            style: "FootnoteText",
            children: buildRuns(ctx, blk.content, portraitWidth),
          }),
        );
      } else {
        const plain = sanitizeXmlText(stillTextToPlain(blk.is === "heading" ? blk.content : blk.is === "title" ? blk.text : ""));
        if (plain) {
          fnParas.push(new docx.Paragraph({ style: "FootnoteText", children: [new docx.TextRun({ text: plain })] }));
        }
      }
    }
    if (fnParas.length === 0) {
      fnParas.push(new docx.Paragraph({ style: "FootnoteText", children: [] }));
    }
    footnotesRecord[fn.num] = { children: fnParas };
    ctx.stats.footnotes++;
  }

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

  const externalStyles = buildStylesXml(theme);
  const fontTableXml = buildFontTableXml(theme);

  const wordDoc = new docx.Document({
    ...(doc.meta.title ? { title: collapseSingleLine(doc.meta.title) } : {}),
    creator: doc.meta.author ? sanitizeXmlText(doc.meta.author) : "Orbit in Obsidian",
    ...(doc.meta.subject ? { subject: sanitizeXmlText(doc.meta.subject) } : {}),
    ...(doc.meta.summary ? { description: sanitizeXmlText(doc.meta.summary) } : {}),
    ...(doc.meta.keywords ? { keywords: sanitizeXmlText(doc.meta.keywords.join(", ")) } : {}),
    lastModifiedBy: doc.meta.author ? sanitizeXmlText(doc.meta.author) : "Orbit in Obsidian",
    features: { updateFields: true },
    externalStyles,
    numbering: createNumberingConfig(docx, theme),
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
