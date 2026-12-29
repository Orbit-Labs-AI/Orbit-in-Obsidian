import {
  isStillCellObject,
  stillTextToPlain,
  type StillAlign,
  type StillCell,
  type StillTableData,
  type StillText,
} from "../../../shared/still.ts";
import type { WordExportWarning } from "./context.ts";
import { visualWidth } from "./measure.ts";

export type PlacedCell =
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
  readonly remaining: number;
  readonly colSpan: number;
};

function span(value: number | undefined): number {
  return value && value > 1 && Number.isFinite(value) ? Math.floor(value) : 1;
}

export function planTable(table: StillTableData) {
  const warnings: WordExportWarning[] = [];
  let cols = 0;
  let merges = new Map<number, ActiveMerge>();

  const place = (row: readonly StillCell[], header: boolean) => {
    const cells: PlacedCell[] = [];
    const next = new Map<number, ActiveMerge>();
    let colIdx = 0;
    let source = 0;
    while (source < row.length || colIdx < cols) {
      const ongoing = merges.get(colIdx);
      if (ongoing) {
        const { remaining, colSpan } = ongoing;
        cells.push({ kind: "continue", colIdx, colSpan });
        if (remaining > 1) next.set(colIdx, { remaining: remaining - 1, colSpan });
        colIdx += colSpan;
        continue;
      }

      const raw = row[source++] ?? "";
      const cell = isStillCellObject(raw) ? raw : { content: raw };
      const requested = span(cell.colSpan);
      let colSpan = requested;
      const rowSpan = header ? 1 : span(cell.rowSpan);
      if (header && span(cell.rowSpan) > 1) {
        warnings.push({
          code: "header-rowspan-ignored",
          message: "rowSpan on a table header cell is not supported in repeating headers and was treated as 1",
          detail: stillTextToPlain(cell.content).trim(),
        });
      }
      for (const start of merges.keys()) {
        if (start > colIdx && start < colIdx + colSpan) colSpan = start - colIdx;
      }
      if (colSpan < requested) {
        warnings.push({
          code: "table-cell-overflow",
          message: "Table cell colSpan collided with a vertical merge and was narrowed to fit",
          detail: stillTextToPlain(cell.content).trim(),
        });
      }
      if (rowSpan > 1) next.set(colIdx, { remaining: rowSpan - 1, colSpan });
      cells.push({
        kind: "cell", colIdx, colSpan, rowSpan,
        content: cell.content, align: cell.align ?? table.align[colIdx],
      });
      colIdx += colSpan;
    }
    merges = next;
    cols = Math.max(cols, colIdx);
    return cells;
  };

  const headCells = place(table.head, true);
  const bodyRows = table.rows.map(row => place(row, false));
  const pad = (row: PlacedCell[]) => {
    const last = row.at(-1);
    for (let colIdx = last ? last.colIdx + last.colSpan : 0; colIdx < cols; colIdx++) {
      row.push({ kind: "cell", colIdx, colSpan: 1, rowSpan: 1, content: "", align: table.align[colIdx] });
    }
  };
  if (headCells.length) pad(headCells);
  for (const row of bodyRows) pad(row);

  const columns = Array.from({ length: cols }, (_, index) => measureColumn(index, headCells, bodyRows));
  const minimum = columns.reduce((sum, column) => sum + column.minimum, 0);
  return { table, headCells, bodyRows, warnings, columns, minimum };
}

export type TablePlan = ReturnType<typeof planTable>;

function isNumericLike(text: string): boolean {
  return /^[+-]?\d[\d,._/%:\-\s]*(?:ms|s|kb|mb|gb|pt|px|mm|%|¥|\$|€)?$/i.test(text);
}

function longestTokenWidth(text: string): number {
  let best = 0;
  for (const part of text.split(/\s+/)) {
    const w = visualWidth(part, "columns");
    if (w > best) best = w;
  }
  return best;
}

function measureColumn(index: number, head: PlacedCell[], rows: PlacedCell[][]) {
  const single = (row: PlacedCell[]) => {
    const cell = row.find(c => c.colIdx === index && c.colSpan === 1);
    return cell?.kind === "cell" ? stillTextToPlain(cell.content).trim() : undefined;
  };
  const title = single(head) ?? "";
  const titleWidth = visualWidth(title, "columns");
  let longest = titleWidth;
  let token = longestTokenWidth(title);
  let numbers = 0;
  let filled = 0;
  const lengths: number[] = [];
  for (const row of rows) {
    const text = single(row);
    if (text === undefined) continue;
    const width = visualWidth(text, "columns");
    lengths.push(width);
    longest = Math.max(longest, width);
    if (!text) continue;
    filled++;
    if (isNumericLike(text)) numbers++;
    const word = longestTokenWidth(text);
    if (word <= 14) token = Math.max(token, word);
  }

  const chars = numbers === filled ? Math.min(12, Math.max(4, longest)) : Math.min(14, Math.max(6, longest));
  const minimum = Math.round(chars * 105) + 220;
  if (!filled && !titleWidth) {
    for (const row of rows) {
      const shared = row.find(c => c.colSpan > 1 && c.colIdx <= index && index < c.colIdx + c.colSpan);
      if (shared?.kind !== "cell") continue;
      const width = Math.ceil(visualWidth(stillTextToPlain(shared.content).trim(), "columns") / shared.colSpan);
      lengths.push(width);
      longest = Math.max(longest, width);
    }
  }
  lengths.sort((a, b) => a - b);
  const typical = lengths[Math.floor(lengths.length * 0.85)] ?? 0;
  const largest = lengths.at(-1) ?? 0;
  const compact = longest <= 12 || (filled > 0 && numbers / filled >= 0.8);
  const units = compact
    ? Math.max(4, Math.min(16, longest))
    : Math.max(6, Math.min(14, Math.max(Math.min(titleWidth, 12), token)));
  const blended = Math.max(titleWidth, Math.round(typical * 0.7 + largest * 0.3));
  const weight = compact ? Math.max(0.5, (blended - units) * 0.3) : Math.max(2, Math.min(54, blended - units + 6));
  return { minimum, units, weight };
}

export function tableColumnWidths(plan: TablePlan, available: number, fontPt: number, padding: number): number[] {
  const { table, columns } = plan;
  let widths: number[];
  if (table.widths && table.widths.length >= columns.length) {
    const positive = table.widths.slice(0, columns.length).map(w => Number.isFinite(w) && w > 0 ? w : 1);
    const sum = positive.reduce((a, b) => a + b, 0);
    widths = positive.map(w => Math.max(420, Math.round(w / sum * available)));
  } else {
    const halfEm = Math.round(fontPt * 11.2);
    const minima = columns.map(c => Math.round(c.units * halfEm + padding * 2 + 120));
    const sum = minima.reduce((a, b) => a + b, 0);
    if (sum <= available) {
      const total = columns.reduce((n, c) => n + c.weight, 0);
      widths = minima.map((m, i) => m + Math.round(columns[i]!.weight / total * (available - sum)));
    } else {
      const scale = available / sum;
      widths = minima.map(m => Math.max(360, Math.round(m * scale)));
    }
  }
  adjustWidthsToExactSum(widths, available);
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
