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
import { ptToHalfPt } from "./sanitize.ts";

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

type PlacedCell =
  | {
      readonly kind: "cell";
      readonly colIdx: number;
      readonly colSpan: number;
      readonly rowSpan: number;
      readonly content: StillText;
      readonly align: StillAlign | undefined;
    }
  | {
      readonly kind: "continue";
      readonly colIdx: number;
      readonly colSpan: number;
    };

type ActiveMerge = {
  remaining: number;
  readonly colSpan: number;
};

type GridPlan = {
  readonly cols: number;
  readonly headCells: readonly PlacedCell[];
  readonly bodyRows: readonly (readonly PlacedCell[])[];
  readonly warnings: readonly TableWarning[];
};

export type TableWarning = {
  readonly code: "header-rowspan-ignored" | "table-cell-overflow";
  readonly message: string;
  readonly detail?: string;
};

function planTableGrid(table: StillTableData): GridPlan {
  const warnings: TableWarning[] = [];

  let headCols = 0;
  for (const cell of table.head) {
    const isObj = isStillCellObject(cell);
    const span = isObj && cell.colSpan && cell.colSpan > 1 ? Math.floor(cell.colSpan) : 1;
    if (isObj && cell.rowSpan && Math.floor(cell.rowSpan) > 1) {
      warnings.push({
        code: "header-rowspan-ignored",
        message: "rowSpan on a table header cell is not supported in repeating headers and was treated as 1",
        detail: cellPlain(cell),
      });
    }
    headCols += span;
  }

  const probeMerges = new Map<number, ActiveMerge>();
  const isOccupied = (map: Map<number, ActiveMerge>, col: number): boolean => {
    for (const [start, m] of map) {
      if (col >= start && col < start + m.colSpan) return true;
    }
    return false;
  };
  const nextFreeAfter = (map: Map<number, ActiveMerge>, startCol: number): number => {
    let c = startCol;
    while (isOccupied(map, c)) c++;
    return c;
  };

  let maxCols = headCols;
  for (const row of table.rows) {
    let colIdx = 0;
    const rowMerges = new Map<number, ActiveMerge>();
    for (const [k, v] of probeMerges) rowMerges.set(k, { remaining: v.remaining, colSpan: v.colSpan });

    let maxInRow = 0;
    for (const [k, v] of rowMerges) {
      if (k + v.colSpan > maxInRow) maxInRow = k + v.colSpan;
    }
    for (const rawCell of row) {
      colIdx = nextFreeAfter(rowMerges, colIdx);
      const isObj = isStillCellObject(rawCell);
      let span = isObj && rawCell.colSpan && rawCell.colSpan > 1 ? Math.floor(rawCell.colSpan) : 1;
      const rowSpan = isObj && rawCell.rowSpan && rawCell.rowSpan > 1 ? Math.floor(rawCell.rowSpan) : 1;
      for (let s = 1; s < span; s++) {
        if (isOccupied(rowMerges, colIdx + s)) {
          span = s;
          break;
        }
      }
      if (rowSpan > 1) {
        rowMerges.set(colIdx, { remaining: rowSpan, colSpan: span });
      }
      colIdx += span;
      if (colIdx > maxInRow) maxInRow = colIdx;
    }
    if (maxInRow > maxCols) maxCols = maxInRow;

    probeMerges.clear();
    for (const [k, v] of rowMerges) {
      if (v.remaining > 1) {
        probeMerges.set(k, { remaining: v.remaining - 1, colSpan: v.colSpan });
      }
    }
  }

  const cols = maxCols;
  const headCells: PlacedCell[] = [];
  if (table.head.length > 0 && cols > 0) {
    let colIdx = 0;
    for (const rawCell of table.head) {
      const isObj = isStillCellObject(rawCell);
      const requestedSpan = isObj && rawCell.colSpan && rawCell.colSpan > 1 ? Math.floor(rawCell.colSpan) : 1;
      const span = Math.max(1, Math.min(cols - colIdx, requestedSpan));
      headCells.push({
        kind: "cell",
        colIdx,
        colSpan: span,
        rowSpan: 1,
        content: isObj ? rawCell.content : rawCell,
        align: (isObj ? rawCell.align : undefined) ?? table.align[colIdx],
      });
      colIdx += span;
    }
    while (colIdx < cols) {
      headCells.push({ kind: "cell", colIdx, colSpan: 1, rowSpan: 1, content: "", align: table.align[colIdx] });
      colIdx++;
    }
  }

  const bodyRows: PlacedCell[][] = [];
  const activeMerges = new Map<number, ActiveMerge>();
  for (let r = 0; r < table.rows.length; r++) {
    const rawRow = table.rows[r]!;
    const placed: PlacedCell[] = [];
    const nextMerges = new Map<number, ActiveMerge>();
    let colIdx = 0;
    let srcIdx = 0;

    while (colIdx < cols) {
      const ongoing = activeMerges.get(colIdx);
      if (ongoing) {
        placed.push({ kind: "continue", colIdx, colSpan: ongoing.colSpan });
        if (ongoing.remaining > 1) {
          nextMerges.set(colIdx, { remaining: ongoing.remaining - 1, colSpan: ongoing.colSpan });
        }
        colIdx += ongoing.colSpan;
        continue;
      }

      const rawCell = rawRow[srcIdx++];
      if (rawCell === undefined) {
        placed.push({ kind: "cell", colIdx, colSpan: 1, rowSpan: 1, content: "", align: table.align[colIdx] });
        colIdx++;
        continue;
      }

      const isObj = isStillCellObject(rawCell);
      const requestedSpan = isObj && rawCell.colSpan && rawCell.colSpan > 1 ? Math.floor(rawCell.colSpan) : 1;
      let maxAvail = cols - colIdx;
      for (let s = 1; s < Math.min(requestedSpan, maxAvail); s++) {
        if (isOccupied(activeMerges, colIdx + s)) {
          maxAvail = s;
          break;
        }
      }
      const span = Math.max(1, Math.min(requestedSpan, maxAvail));
      if (span < requestedSpan) {
        warnings.push({
          code: "table-cell-overflow",
          message: "Table cell colSpan collided with a vertical merge and was narrowed to fit",
          detail: cellPlain(rawCell),
        });
      }
      const rowSpan = Math.max(1, isObj && rawCell.rowSpan ? Math.floor(rawCell.rowSpan) : 1);
      if (rowSpan > 1) {
        nextMerges.set(colIdx, { remaining: rowSpan - 1, colSpan: span });
      }
      placed.push({
        kind: "cell",
        colIdx,
        colSpan: span,
        rowSpan,
        content: isObj ? rawCell.content : rawCell,
        align: (isObj ? rawCell.align : undefined) ?? table.align[colIdx],
      });
      colIdx += span;
    }

    while (srcIdx < rawRow.length) {
      const extra = rawRow[srcIdx++]!;
      warnings.push({
        code: "table-cell-overflow",
        message: "Extra table cell could not fit in row grid",
        detail: cellPlain(extra),
      });
    }

    bodyRows.push(placed);
    activeMerges.clear();
    for (const [k, v] of nextMerges) activeMerges.set(k, v);
  }

  return { cols, headCells, bodyRows, warnings };
}

export function tableColumnCount(table: StillTableData): number {
  return planTableGrid(table).cols;
}

export function estimateMinTableWidthTwip(table: StillTableData): number {
  const plan = planTableGrid(table);
  if (plan.cols === 0) return 0;
  let totalMin = 0;
  for (let c = 0; c < plan.cols; c++) {
    let sampleNumeric = true;
    let maxRowLen = 0;
    const headCell = plan.headCells.find((p) => p.kind === "cell" && p.colIdx === c && p.colSpan === 1);
    if (headCell && headCell.kind === "cell") {
      maxRowLen = visualCharWidth(stillTextToPlain(headCell.content).trim());
    }
    for (const row of plan.bodyRows) {
      const cell = row.find((p) => p.kind === "cell" && p.colIdx === c && p.colSpan === 1);
      if (!cell || cell.kind !== "cell") continue;
      const txt = stillTextToPlain(cell.content).trim();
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
  existingPlan?: GridPlan,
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

  const plan = existingPlan ?? planTableGrid(table);
  const halfEmTwip = Math.round(fontPt * 11.2);
  const padTotal = cellPadH * 2 + 120;
  const minWidths: number[] = [];
  const extraWeights: number[] = [];

  for (let c = 0; c < cols; c++) {
    const headSingle = plan.headCells.find((p) => p.kind === "cell" && p.colIdx === c && p.colSpan === 1);
    const headText = headSingle && headSingle.kind === "cell" ? stillTextToPlain(headSingle.content).trim() : "";
    const headW = visualCharWidth(headText);
    const headTok = longestTokenWidth(headText);
    const rowLens: number[] = [];
    let maxShortCell = headW;
    let maxTok = headTok;
    let numericCount = 0;
    let nonEmptyCount = 0;

    for (const row of plan.bodyRows) {
      const cell = row.find((p) => p.kind === "cell" && p.colIdx === c && p.colSpan === 1);
      if (!cell || cell.kind !== "cell") continue;
      const txt = stillTextToPlain(cell.content).trim();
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

    if (nonEmptyCount === 0 && headW === 0) {
      for (const row of plan.bodyRows) {
        const spanCell = row.find((p) => p.kind === "cell" && p.colIdx <= c && c < p.colIdx + p.colSpan && p.colSpan > 1);
        if (spanCell && spanCell.kind === "cell") {
          const share = Math.ceil(visualCharWidth(stillTextToPlain(spanCell.content).trim()) / spanCell.colSpan);
          rowLens.push(share);
          if (share > maxShortCell) maxShortCell = share;
        }
      }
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
  const diff = target - sum;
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
  overrides?: { readonly sizeHalfPt?: number; readonly mathSizeHalfPt?: number; readonly bold?: boolean },
) => DocxModule.ParagraphChild[];

export type BuiltTableResult = {
  readonly elements: DocxModule.FileChild[];
  readonly scaled: boolean;
  readonly warnings: readonly TableWarning[];
};

export function buildTable(
  docx: typeof DocxModule,
  table: StillTableData,
  theme: StillTheme,
  availableWidthTwip: number,
  buildRuns: BuildRunsFn,
  options?: {
    readonly keepAllWithNext?: boolean;
    readonly bookmarkId?: string;
    readonly pageBreakBefore?: boolean;
    readonly captionSizeHalfPt?: number;
  },
): BuiltTableResult {
  const plan = planTableGrid(table);
  if (plan.cols === 0) {
    return { elements: [], scaled: false, warnings: plan.warnings };
  }

  const minEstimated = estimateMinTableWidthTwip(table);
  const compressedRatio = minEstimated > availableWidthTwip ? availableWidthTwip / minEstimated : 1;
  const scaled = compressedRatio < 0.92;
  const fontPt = scaled ? Math.max(7.5, Number((theme.sizes.tablePt * Math.max(0.76, compressedRatio)).toFixed(1))) : theme.sizes.tablePt;
  const cellMathSizeHalfPt = ptToHalfPt(fontPt);
  const explicitTextSizeHalfPt = scaled ? cellMathSizeHalfPt : undefined;
  const cellPadH = scaled ? 60 : 120;
  const cellPadV = scaled ? 60 : 90;
  const colWidths = computeTableColumnWidths(table, plan.cols, availableWidthTwip, fontPt, cellPadH, plan);

  const styleKind = theme.tableStyle;
  const tableStyleId =
    styleKind === "three-line"
      ? "OrbitTableThreeLine"
      : styleKind === "minimal"
        ? "OrbitTableMinimal"
        : "OrbitTableGrid";

  const rows: DocxModule.TableRow[] = [];
  let bookmarkPending = options?.bookmarkId;
  let breakPending = Boolean(options?.pageBreakBefore && !table.caption);

  const spanWidth = (colIdx: number, colSpan: number): number => {
    let w = 0;
    for (let s = 0; s < colSpan; s++) w += colWidths[colIdx + s] ?? 720;
    return w;
  };

  if (plan.headCells.length > 0) {
    const headerCells: DocxModule.TableCell[] = [];
    for (const cell of plan.headCells) {
      if (cell.kind !== "cell") continue;
      const runs = buildRuns(cell.content, {
        ...(explicitTextSizeHalfPt !== undefined ? { sizeHalfPt: explicitTextSizeHalfPt } : {}),
        mathSizeHalfPt: cellMathSizeHalfPt,
      });
      const children: DocxModule.ParagraphChild[] =
        bookmarkPending && !table.caption
          ? [new docx.Bookmark({ id: bookmarkPending, children: runs })]
          : runs;
      if (!table.caption) bookmarkPending = undefined;
      const paraBreak = breakPending;
      breakPending = false;

      headerCells.push(
        new docx.TableCell({
          ...(cell.colSpan > 1 ? { columnSpan: cell.colSpan } : {}),
          width: { size: spanWidth(cell.colIdx, cell.colSpan), type: docx.WidthType.DXA },
          verticalAlign: docx.VerticalAlign.CENTER,
          ...(scaled ? { margins: { top: cellPadV, bottom: cellPadV, left: cellPadH, right: cellPadH } } : {}),
          children: [
            new docx.Paragraph({
              style: "TableHeader",
              alignment: toDocxAlign(docx, cell.align),
              ...(paraBreak ? { pageBreakBefore: true } : {}),
              ...(hasTallInlineRun(cell.content) ? { spacing: { before: 20, after: 20, line: 276, lineRule: docx.LineRuleType.AUTO } } : {}),
              children,
            }),
          ],
        }),
      );
    }
    rows.push(new docx.TableRow({ tableHeader: true, cantSplit: true, children: headerCells }));
  }

  for (let r = 0; r < plan.bodyRows.length; r++) {
    const rowCells = plan.bodyRows[r]!;
    const rowLevel = Math.max(0, Math.min(6, Math.floor(table.levels?.[r] ?? 0)));
    const isLastRow = r === plan.bodyRows.length - 1;
    const keepRowWithNext =
      !isLastRow &&
      (Boolean(options?.keepAllWithNext) ||
        (plan.bodyRows.length >= 2 && (r === 0 || r === plan.bodyRows.length - 2)));
    const cells: DocxModule.TableCell[] = [];

    for (const cell of rowCells) {
      const width = spanWidth(cell.colIdx, cell.colSpan);
      if (cell.kind === "continue") {
        cells.push(
          new docx.TableCell({
            ...(cell.colSpan > 1 ? { columnSpan: cell.colSpan } : {}),
            width: { size: width, type: docx.WidthType.DXA },
            verticalMerge: docx.VerticalMergeType.CONTINUE,
            ...(scaled ? { margins: { top: cellPadV, bottom: cellPadV, left: cellPadH, right: cellPadH } } : {}),
            children: [
              new docx.Paragraph({
                style: "TableCell",
                ...(keepRowWithNext ? { keepNext: true } : {}),
                children: [],
              }),
            ],
          }),
        );
        continue;
      }

      const indentLeft = cell.colIdx === 0 && rowLevel > 0 ? rowLevel * 220 : undefined;
      const runs = buildRuns(cell.content, {
        ...(explicitTextSizeHalfPt !== undefined ? { sizeHalfPt: explicitTextSizeHalfPt } : {}),
        mathSizeHalfPt: cellMathSizeHalfPt,
      });
      const children: DocxModule.ParagraphChild[] =
        bookmarkPending && !table.caption
          ? [new docx.Bookmark({ id: bookmarkPending, children: runs })]
          : runs;
      if (!table.caption) bookmarkPending = undefined;
      const paraBreak = breakPending;
      breakPending = false;

      cells.push(
        new docx.TableCell({
          ...(cell.colSpan > 1 ? { columnSpan: cell.colSpan } : {}),
          ...(cell.rowSpan > 1 ? { verticalMerge: docx.VerticalMergeType.RESTART } : {}),
          width: { size: width, type: docx.WidthType.DXA },
          verticalAlign: docx.VerticalAlign.CENTER,
          ...(scaled ? { margins: { top: cellPadV, bottom: cellPadV, left: cellPadH, right: cellPadH } } : {}),
          children: [
            new docx.Paragraph({
              style: "TableCell",
              alignment: toDocxAlign(docx, cell.align),
              ...(indentLeft ? { indent: { left: indentLeft } } : {}),
              ...(paraBreak ? { pageBreakBefore: true } : {}),
              ...(keepRowWithNext ? { keepNext: true } : {}),
              ...(hasTallInlineRun(cell.content) ? { spacing: { before: 20, after: 20, line: 276, lineRule: docx.LineRuleType.AUTO } } : {}),
              children,
            }),
          ],
        }),
      );
    }

    rows.push(new docx.TableRow({ cantSplit: true, children: cells }));
  }

  const elements: DocxModule.FileChild[] = [];
  if (table.caption) {
    const captionRuns = buildRuns(table.caption, options?.captionSizeHalfPt !== undefined ? { mathSizeHalfPt: options.captionSizeHalfPt } : undefined);
    const captionChildren: DocxModule.ParagraphChild[] = bookmarkPending
      ? [new docx.Bookmark({ id: bookmarkPending, children: captionRuns })]
      : captionRuns;
    elements.push(
      new docx.Paragraph({
        style: "Caption",
        keepNext: true,
        ...(options?.pageBreakBefore ? { pageBreakBefore: true } : {}),
        children: captionChildren,
      }),
    );
  }
  elements.push(
    new docx.Table({
      style: tableStyleId,
      tableLook: {
        firstRow: plan.headCells.length > 0,
        lastRow: true,
        noHBand: styleKind !== "grid",
        noVBand: true,
      },
      width: { size: availableWidthTwip, type: docx.WidthType.DXA },
      columnWidths: colWidths,
      layout: docx.TableLayoutType.FIXED,
      alignment: docx.AlignmentType.CENTER,
      rows,
    }),
  );
  elements.push(
    new docx.Paragraph({
      style: "SpacerAfterTable",
      children: [],
    }),
  );
  return { elements, scaled, warnings: plan.warnings };
}
