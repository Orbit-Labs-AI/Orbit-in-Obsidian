import type * as DocxModule from "docx";
import type { Still, StillCalloutKind } from "../../../shared/still.ts";
import type { BuildContext } from "./context.ts";
import { clampPictureSize } from "./images.ts";
import { buildDisplayMath } from "./math.ts";
import { ensureOrderedStartRef } from "./numbering.ts";
import { buildCodeBlock, buildNumbersStrip, buildStateBadge } from "./panels.ts";
import { bookmarked } from "./bookmarks.ts";
import { makeImageRun, buildRuns } from "./runs.ts";
import { normalizeHex, ptToHalfPt, sanitizeXmlText, twipToPx } from "./sanitize.ts";
import { buildTable } from "./tables.ts";
import type { LocaleLabels } from "./themes.ts";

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

type BodyStyleId = "Normal" | "BodyNoIndent" | "Quote" | "CalloutBody" | "FootnoteText";

function buildCallout(
  ctx: BuildContext,
  block: Extract<Still, { is: "callout" }>,
  availableWidthTwip: number,
  maxHeightTwip: number,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  const { kind, title, blocks } = block;
  const pal = calloutPalette(kind, ctx.locale);
  const innerWidth = Math.max(1800, availableWidthTwip - 360);
  const titleRuns = title
    ? buildRuns(ctx, title, innerWidth, { bold: true, color: pal.accent, mathSizeHalfPt: ptToHalfPt(ctx.theme.sizes.bodyPt) })
    : [new ctx.docx.TextRun({ text: pal.defaultTitle, bold: true, color: pal.accent })];
  const titleChildren = bookmarked(ctx.docx, bookmarkId, titleRuns);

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
  quote: Extract<Still, { is: "quote" }>,
  availableWidthTwip: number,
  maxHeightTwip: number,
  bodyStyle: BodyStyleId,
  bookmarkId?: string,
  pageBreakBefore?: boolean,
): DocxModule.FileChild[] {
  const { blocks, attribution } = quote;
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
    const attrChildren = bookmarked(ctx.docx, pendingBm, attrRuns);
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

function normalizeListStart(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.floor(n));
}

function buildList(
  ctx: BuildContext,
  list: Extract<Still, { is: "list" }>,
  availableWidthTwip: number,
  maxHeightTwip: number,
  level: number,
  bodyStyle: BodyStyleId,
  listBookmarkId?: string,
  listPageBreak?: boolean,
): DocxModule.FileChild[] {
  const { ordered, start, items } = list;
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

    const itemChildren = bookmarked(ctx.docx, itemBm, runs);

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
              child,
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
          const paraAlign = child.align;
          out.push(
            new ctx.docx.Paragraph({
              style: child.quiet ? "QuietNote" : childBodyStyle,
              indent: { left: childIndent },
              ...(paraAlign ? { alignment: paraAlign } : {}),
              children: bookmarked(ctx.docx, bm, childRuns),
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
  const align = block.align;
  const hasFollowing = Boolean(block.caption || block.table || keepNextAfter);
  const captionMathSize = ptToHalfPt(ctx.theme.sizes.captionPt);

  if (imgRun) {
    const picChildren = bookmarked(ctx.docx, bookmarkId, [imgRun]);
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
    const fallbackChildren = bookmarked(ctx.docx, bookmarkId, [fallbackRun]);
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

export function buildBlock(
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
    const children = bookmarked(ctx.docx, bm, runs);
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
    const children = bookmarked(ctx.docx, bm, [run]);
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
    const paraAlign = block.align;
    const runs = buildRuns(ctx, block.content, availableWidthTwip, {
      ...(mathSizeHalfPt !== undefined ? { mathSizeHalfPt } : {}),
    });
    const children = bookmarked(ctx.docx, bm, runs);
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
      block,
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
    return buildQuote(ctx, block, availableWidthTwip, maxHeightTwip, bodyStyle, bm, pageBreakBefore);
  }

  if (block.is === "callout") {
    return buildCallout(ctx, block, availableWidthTwip, maxHeightTwip, bm, pageBreakBefore);
  }

  if (block.is === "code") {
    return buildCodeBlock(ctx, block, availableWidthTwip, bm, pageBreakBefore);
  }

  if (block.is === "math") {
    ctx.stats.formulas++;
    return [
      buildDisplayMath(
        ctx.docx,
        ctx.math,
        block,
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
    const children = bookmarked(ctx.docx, bm, []);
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
        children: bookmarked(ctx.docx, bm, []),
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
            children: bookmarked(ctx.docx, pendingBm, [labelRun]),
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
