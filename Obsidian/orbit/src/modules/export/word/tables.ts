import type * as DocxModule from "docx";
import {
  isStillCellObject,
  stillTextToPlain,
  type StillAlign,
  type StillCell,
  type StillTableData,
  type StillText,
} from "../../../shared/still.ts";
import type { StillTheme } from "../../../shared/still-theme.ts";
import { normalizeHex, ptToHalfPt } from "./sanitize.ts";

function visualCharWidth(text: string): number {
  let w = 0;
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
      w += 2;
    } else {
      w += 1;
    }
  }
  return w;
}

function isNumericLike(text: string): boolean {
  const s = text.trim();
  if (!s) return true;
  return /^[+-]?\d[\d,._/%:\-\s]*(?:ms|s|kb|mb|gb|pt|px|mm|%|¥|\$|€)?$/i.test(s);
}

function cellPlain(cell: StillCell | undefined): string {
  if (cell === undefined) return "";
  return stillTextToPlain(isStillCellObject(cell) ? cell.content : cell).trim();
}

function hasTallInlineRun(content: StillText): boolean {
  if (typeof content === "string") return false;
  for (const run of content) {
    if (run.is === "math" || run.is === "picture") return true;
    if (run.is === "link" && hasTallInlineRun(run.runs)) return true;
  }
  return false;
}

export function tableColumnCount(table: StillTableData): number {
  let count = table.head.length;
  for (const row of table.rows) {
    let rowCols = 0;
    for (const cell of row) {
      rowCols += isStillCellObject(cell) && cell.colSpan && cell.colSpan > 1 ? Math.floor(cell.colSpan) : 1;
    }
    if (rowCols > count) count = rowCols;
  }
  return count;
}

export function estimateMinTableWidthTwip(table: StillTableData): number {
  const cols = tableColumnCount(table);
  if (cols === 0) return 0;
  let totalMin = 0;
  for (let c = 0; c < cols; c++) {
    const headLen = visualCharWidth(cellPlain(table.head[c]));
    let sampleNumeric = true;
    let maxRowLen = headLen;
    for (const row of table.rows) {
      const txt = cellPlain(row[c]);
      if (txt && !isNumericLike(txt)) sampleNumeric = false;
      const w = visualCharWidth(txt);
      if (w > maxRowLen) maxRowLen = w;
    }
    const minChars = sampleNumeric ? Math.min(12, Math.max(4, maxRowLen)) : Math.min(14, Math.max(6, Math.min(maxRowLen, 14)));
    totalMin += Math.round(minChars * 105) + 220;
  }
  return totalMin;
}

export function shouldUseLandscapeForTable(table: StillTableData, portraitTextWidthTwip: number): boolean {
  const cols = tableColumnCount(table);
  if (cols >= 9) return true;
  return estimateMinTableWidthTwip(table) > portraitTextWidthTwip * 1.3;
}

function longestTokenWidth(text: string): number {
  let best = 0;
  for (const part of text.split(/\s+/)) {
    const w = visualCharWidth(part);
    if (w > best) best = w;
  }
  return best;
}

export function computeTableColumnWidths(
  table: StillTableData,
  cols: number,
  availableWidthTwip: number,
  fontPt = 9.5,
  cellPadH = 120,
): number[] {
  if (cols <= 0) return [];
  if (table.widths && table.widths.length >= cols) {
    const positive = table.widths.slice(0, cols).map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
    const sum = positive.reduce((a, b) => a + b, 0);
    if (sum > 0) {
      const widths = positive.map((w) => Math.max(420, Math.round((w / sum) * availableWidthTwip)));
      adjustWidthsToExactSum(widths, availableWidthTwip);
      return widths;
    }
  }

  const halfEmTwip = Math.round(fontPt * 11.2);
  const padTotal = cellPadH * 2 + 120;
  const minWidths: number[] = [];
  const extraWeights: number[] = [];

  for (let c = 0; c < cols; c++) {
    const headText = cellPlain(table.head[c]);
    const headW = visualCharWidth(headText);
    const headTok = longestTokenWidth(headText);
    const rowLens: number[] = [];
    let maxShortCell = headW;
    let maxTok = headTok;
    let numericCount = 0;
    let nonEmptyCount = 0;
    for (const row of table.rows) {
      const txt = cellPlain(row[c]);
      const w = visualCharWidth(txt);
      if (txt) {
        nonEmptyCount++;
        if (isNumericLike(txt)) numericCount++;
        const tok = longestTokenWidth(txt);
        if (tok > maxTok && tok <= 14) maxTok = tok;
      }
      if (w > maxShortCell) maxShortCell = w;
      rowLens.push(w);
    }
    rowLens.sort((a, b) => a - b);
    const p85 = rowLens.length > 0 ? rowLens[Math.min(rowLens.length - 1, Math.floor(rowLens.length * 0.85))]! : 0;
    const maxLen = rowLens.length > 0 ? rowLens[rowLens.length - 1]! : 0;
    const isNumCol = nonEmptyCount > 0 && numericCount / nonEmptyCount >= 0.8;
    const isCompactCol = isNumCol || maxShortCell <= 12;

    const minUnits = isCompactCol
      ? Math.max(4, Math.min(16, Math.max(headW, maxShortCell)))
      : Math.max(6, Math.min(14, Math.max(Math.min(headW, 12), maxTok)));

    const minW = Math.round(minUnits * halfEmTwip + padTotal);
    minWidths.push(minW);

    const blended = Math.max(headW, Math.round(p85 * 0.7 + maxLen * 0.3));
    const surplusUnits = isCompactCol ? Math.max(0.5, (blended - minUnits) * 0.3) : Math.max(2, Math.min(54, blended - minUnits + 6));
    extraWeights.push(surplusUnits);
  }

  const sumMin = minWidths.reduce((a, b) => a + b, 0);
  if (sumMin <= availableWidthTwip) {
    const remaining = availableWidthTwip - sumMin;
    const sumExtra = extraWeights.reduce((a, b) => a + b, 0) || cols;
    const widths = minWidths.map((m, i) => m + Math.round((extraWeights[i]! / sumExtra) * remaining));
    adjustWidthsToExactSum(widths, availableWidthTwip);
    return widths;
  }

  const scale = availableWidthTwip / sumMin;
  const widths = minWidths.map((m) => Math.max(360, Math.round(m * scale)));
  adjustWidthsToExactSum(widths, availableWidthTwip);
  return widths;
}

function adjustWidthsToExactSum(widths: number[], target: number) {
  let sum = widths.reduce((a, b) => a + b, 0);
  let diff = target - sum;
  if (diff === 0 || widths.length === 0) return;
  let widestIdx = 0;
  for (let i = 1; i < widths.length; i++) {
    if (widths[i]! > widths[widestIdx]!) widestIdx = i;
  }
  if (widths[widestIdx]! + diff >= 360) {
    widths[widestIdx] = widths[widestIdx]! + diff;
    return;
  }
  const scale = target / sum;
  for (let i = 0; i < widths.length; i++) {
    widths[i] = Math.max(240, Math.round(widths[i]! * scale));
  }
  sum = widths.reduce((a, b) => a + b, 0);
  widths[widths.length - 1] = Math.max(240, widths[widths.length - 1]! + (target - sum));
}

function toDocxAlign(docx: typeof DocxModule, align: StillAlign | undefined): (typeof DocxModule.AlignmentType)[keyof typeof DocxModule.AlignmentType] {
  if (align === "center") return docx.AlignmentType.CENTER;
  if (align === "right") return docx.AlignmentType.RIGHT;
  return docx.AlignmentType.LEFT;
}

export type BuildRunsFn = (
  text: StillText,
  overrides?: { readonly sizeHalfPt?: number; readonly bold?: boolean },
) => DocxModule.ParagraphChild[];

export type BuiltTableResult = {
  readonly elements: DocxModule.FileChild[];
  readonly scaled: boolean;
};

export function buildTable(
  docx: typeof DocxModule,
  table: StillTableData,
  theme: StillTheme,
  availableWidthTwip: number,
  buildRuns: BuildRunsFn,
  keepAllWithNext?: boolean,
): BuiltTableResult {
  const cols = tableColumnCount(table);
  if (cols === 0) {
    return { elements: [], scaled: false };
  }

  const minEstimated = estimateMinTableWidthTwip(table);
  const compressedRatio = minEstimated > availableWidthTwip ? availableWidthTwip / minEstimated : 1;
  const scaled = compressedRatio < 0.92;
  const fontPt = scaled ? Math.max(7.5, Number((theme.sizes.tablePt * Math.max(0.76, compressedRatio)).toFixed(1))) : theme.sizes.tablePt;
  const fontHalfPt = scaled ? ptToHalfPt(fontPt) : undefined;
  const cellPadH = scaled ? 60 : 120;
  const cellPadV = scaled ? 60 : 90;
  const colWidths = computeTableColumnWidths(table, cols, availableWidthTwip, fontPt, cellPadH);

  const textCol = normalizeHex(theme.colors.text, "1F2328");
  const borderCol = normalizeHex(theme.colors.border, "CBD5E1");
  const headerBg = normalizeHex(theme.colors.tableHeaderBg, "F1F5F9");
  const stripeBg = normalizeHex(theme.colors.tableStripeBg, "F8FAFC");

  const noneBorder = { style: docx.BorderStyle.NONE, size: 0, color: "auto" } as const;
  const styleKind = theme.tableStyle;

  const tableBorders =
    styleKind === "three-line"
      ? {
          top: { style: docx.BorderStyle.SINGLE, size: 12, color: textCol },
          bottom: { style: docx.BorderStyle.SINGLE, size: 12, color: textCol },
          left: noneBorder,
          right: noneBorder,
          insideHorizontal: noneBorder,
          insideVertical: noneBorder,
        }
      : styleKind === "minimal"
        ? {
            top: { style: docx.BorderStyle.SINGLE, size: 8, color: borderCol },
            bottom: { style: docx.BorderStyle.SINGLE, size: 8, color: borderCol },
            left: noneBorder,
            right: noneBorder,
            insideHorizontal: { style: docx.BorderStyle.SINGLE, size: 4, color: borderCol },
            insideVertical: noneBorder,
          }
        : {
            top: { style: docx.BorderStyle.SINGLE, size: 6, color: borderCol },
            bottom: { style: docx.BorderStyle.SINGLE, size: 6, color: borderCol },
            left: { style: docx.BorderStyle.SINGLE, size: 6, color: borderCol },
            right: { style: docx.BorderStyle.SINGLE, size: 6, color: borderCol },
            insideHorizontal: { style: docx.BorderStyle.SINGLE, size: 4, color: borderCol },
            insideVertical: { style: docx.BorderStyle.SINGLE, size: 4, color: borderCol },
          };

  const rows: DocxModule.TableRow[] = [];

  if (table.head.length > 0) {
    const headerCells: DocxModule.TableCell[] = [];
    let colIdx = 0;
    for (let i = 0; i < table.head.length && colIdx < cols; i++) {
      const rawCell = table.head[i]!;
      const isObj = isStillCellObject(rawCell);
      const span = Math.max(1, Math.min(cols - colIdx, isObj && rawCell.colSpan ? Math.floor(rawCell.colSpan) : 1));
      const content = isObj ? rawCell.content : rawCell;
      const align = (isObj ? rawCell.align : undefined) ?? table.align[colIdx];
      let width = 0;
      for (let s = 0; s < span; s++) width += colWidths[colIdx + s] ?? 720;

      const cellBorders =
        styleKind === "three-line"
          ? {
              top: { style: docx.BorderStyle.SINGLE, size: 12, color: textCol },
              bottom: { style: docx.BorderStyle.SINGLE, size: 6, color: textCol },
              left: noneBorder,
              right: noneBorder,
            }
          : undefined;

      headerCells.push(
        new docx.TableCell({
          ...(span > 1 ? { columnSpan: span } : {}),
          width: { size: width, type: docx.WidthType.DXA },
          verticalAlign: docx.VerticalAlign.CENTER,
          ...(cellBorders ? { borders: cellBorders } : {}),
          ...(styleKind === "grid"
            ? { shading: { type: docx.ShadingType.CLEAR, fill: headerBg } }
            : {}),
          margins: { top: cellPadV, bottom: cellPadV, left: cellPadH, right: cellPadH },
          children: [
            new docx.Paragraph({
              style: "TableHeader",
              alignment: toDocxAlign(docx, align),
              ...(hasTallInlineRun(content) ? { spacing: { before: 20, after: 20, line: 276, lineRule: docx.LineRuleType.AUTO } } : {}),
              children: buildRuns(content, fontHalfPt ? { sizeHalfPt: fontHalfPt } : undefined),
            }),
          ],
        }),
      );
      colIdx += span;
    }
    while (colIdx < cols) {
      headerCells.push(
        new docx.TableCell({
          width: { size: colWidths[colIdx] ?? 720, type: docx.WidthType.DXA },
          verticalAlign: docx.VerticalAlign.CENTER,
          margins: { top: cellPadV, bottom: cellPadV, left: cellPadH, right: cellPadH },
          children: [new docx.Paragraph({ style: "TableHeader", children: [] })],
        }),
      );
      colIdx++;
    }
    rows.push(new docx.TableRow({ tableHeader: true, cantSplit: true, children: headerCells }));
  }

  const activeRowSpans: number[] = Array(cols).fill(0);
  for (let r = 0; r < table.rows.length; r++) {
    const rawRow = table.rows[r]!;
    const rowLevel = Math.max(0, Math.min(6, Math.floor(table.levels?.[r] ?? 0)));
    const isStriped = styleKind === "grid" && r % 2 === 1;
    const isLastRow = r === table.rows.length - 1;
    const keepRowWithNext =
      !isLastRow &&
      (Boolean(keepAllWithNext) ||
        (table.rows.length >= 2 && (r === 0 || r === table.rows.length - 2)));
    const cells: DocxModule.TableCell[] = [];
    let colIdx = 0;
    let srcIdx = 0;

    while (colIdx < cols) {
      if (activeRowSpans[colIdx]! > 0) {
        activeRowSpans[colIdx] = activeRowSpans[colIdx]! - 1;
        cells.push(
          new docx.TableCell({
            width: { size: colWidths[colIdx] ?? 720, type: docx.WidthType.DXA },
            verticalMerge: docx.VerticalMergeType.CONTINUE,
            ...(isStriped ? { shading: { type: docx.ShadingType.CLEAR, fill: stripeBg } } : {}),
            margins: { top: cellPadV, bottom: cellPadV, left: cellPadH, right: cellPadH },
            children: [
              new docx.Paragraph({
                style: "TableCell",
                ...(keepRowWithNext ? { keepNext: true } : {}),
                children: [],
              }),
            ],
          }),
        );
        colIdx++;
        continue;
      }

      const rawCell = rawRow[srcIdx++];
      const isObj = rawCell !== undefined && isStillCellObject(rawCell);
      const span = Math.max(1, Math.min(cols - colIdx, isObj && rawCell.colSpan ? Math.floor(rawCell.colSpan) : 1));
      const rowSpan = Math.max(1, isObj && rawCell.rowSpan ? Math.floor(rawCell.rowSpan) : 1);
      if (rowSpan > 1) {
        for (let s = 0; s < span; s++) {
          activeRowSpans[colIdx + s] = rowSpan - 1;
        }
      }
      const content: StillText = rawCell === undefined ? "" : isObj ? rawCell.content : rawCell;
      const align = (isObj ? rawCell.align : undefined) ?? table.align[colIdx];
      let width = 0;
      for (let s = 0; s < span; s++) width += colWidths[colIdx + s] ?? 720;

      const indentLeft = colIdx === 0 && rowLevel > 0 ? rowLevel * 220 : undefined;
      const cellBorders =
        styleKind === "three-line" && isLastRow
          ? {
              top: noneBorder,
              bottom: { style: docx.BorderStyle.SINGLE, size: 12, color: textCol },
              left: noneBorder,
              right: noneBorder,
            }
          : undefined;

      cells.push(
        new docx.TableCell({
          ...(span > 1 ? { columnSpan: span } : {}),
          ...(rowSpan > 1 ? { verticalMerge: docx.VerticalMergeType.RESTART } : {}),
          width: { size: width, type: docx.WidthType.DXA },
          verticalAlign: docx.VerticalAlign.CENTER,
          ...(cellBorders ? { borders: cellBorders } : {}),
          ...(isStriped ? { shading: { type: docx.ShadingType.CLEAR, fill: stripeBg } } : {}),
          margins: { top: cellPadV, bottom: cellPadV, left: cellPadH, right: cellPadH },
          children: [
            new docx.Paragraph({
              style: "TableCell",
              alignment: toDocxAlign(docx, align),
              ...(indentLeft ? { indent: { left: indentLeft } } : {}),
              ...(keepRowWithNext ? { keepNext: true } : {}),
              ...(hasTallInlineRun(content) ? { spacing: { before: 20, after: 20, line: 276, lineRule: docx.LineRuleType.AUTO } } : {}),
              children: buildRuns(content, fontHalfPt ? { sizeHalfPt: fontHalfPt } : undefined),
            }),
          ],
        }),
      );
      colIdx += span;
    }

    rows.push(new docx.TableRow({ cantSplit: true, children: cells }));
  }

  const elements: DocxModule.FileChild[] = [];
  if (table.caption) {
    elements.push(
      new docx.Paragraph({
        style: "Caption",
        keepNext: true,
        children: buildRuns(table.caption),
      }),
    );
  }
  elements.push(
    new docx.Table({
      width: { size: availableWidthTwip, type: docx.WidthType.DXA },
      columnWidths: colWidths,
      layout: docx.TableLayoutType.FIXED,
      alignment: docx.AlignmentType.CENTER,
      borders: tableBorders,
      rows,
    }),
  );
  elements.push(
    new docx.Paragraph({
      style: "BodyNoIndent",
      spacing: { before: 0, after: 80 },
      children: [],
    }),
  );
  return { elements, scaled };
}
