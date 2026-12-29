import type * as DocxModule from "docx";
import type { StillTableData, StillText } from "../../../shared/still.ts";
import { bookmarked } from "./bookmarks.ts";
import type { BuildContext } from "./context.ts";
import { buildRuns } from "./runs.ts";
import { ptToHalfPt } from "./sanitize.ts";
import { planTable, tableColumnWidths, type PlacedCell } from "./table-layout.ts";

function hasTallInlineRun(content: StillText): boolean {
  if (typeof content === "string") return false;
  for (const run of content) {
    if (run.is === "math" || run.is === "picture") return true;
    if (run.is === "link" && hasTallInlineRun(run.runs)) return true;
  }
  return false;
}

const scalingMessage = {
  body: "Wide table font and padding were scaled down to fit the page width",
  landscape: "Wide landscape table font and padding were scaled down to fit",
  picture: "Wide picture data table font and padding were scaled down to fit the page width",
};

export function needsLandscape(ctx: BuildContext, table: StillTableData, portraitWidth: number) {
  if (ctx.nextTable?.table !== table) ctx.nextTable = planTable(table);
  return ctx.nextTable.columns.length >= 9 || ctx.nextTable.minimum > portraitWidth * 1.3;
}

type TablePlacement =
  | { kind: "body"; bookmarkId: string | undefined; pageBreakBefore: boolean | undefined }
  | { kind: "landscape"; bookmarkId: string | undefined }
  | { kind: "picture"; keepAllWithNext: boolean };

export function buildTable(
  ctx: BuildContext,
  table: StillTableData,
  availableWidthTwip: number,
  placement: TablePlacement,
): DocxModule.FileChild[] {
  const { docx, theme } = ctx;
  ctx.stats.tables++;
  const plan = ctx.nextTable?.table === table ? ctx.nextTable : planTable(table);
  if (ctx.nextTable === plan) ctx.nextTable = undefined;
  if (plan.columns.length === 0) {
    ctx.warnings.push(...plan.warnings);
    return [];
  }
  const compressedRatio = Math.min(1, availableWidthTwip / plan.minimum);
  const scaled = compressedRatio < 0.92;
  const fontPt = scaled
    ? Math.max(7.5, Number((theme.sizes.tablePt * Math.max(0.76, compressedRatio)).toFixed(1)))
    : theme.sizes.tablePt;
  const size = ptToHalfPt(fontPt);
  const colWidths = tableColumnWidths(plan, availableWidthTwip, fontPt, scaled ? 60 : 120);
  const styleKind = theme.tableStyle;
  const tableStyleId = styleKind === "three-line" ? "OrbitTableThreeLine"
    : styleKind === "minimal" ? "OrbitTableMinimal" : "OrbitTableGrid";
  const bookmark = placement.kind === "picture" ? undefined : placement.bookmarkId;
  const pageBreak = placement.kind === "body" && placement.pageBreakBefore;
  let firstCell = !table.caption;

  const makeCell = (cell: PlacedCell, header: boolean, level: number, keepNext: boolean) => {
    const { colIdx, colSpan } = cell;
    let width = 0;
    for (let col = colIdx; col < colIdx + colSpan; col++) width += colWidths[col]!;
    const cellProperties = {
      ...(colSpan > 1 ? { columnSpan: colSpan } : {}),
      width: { size: width, type: docx.WidthType.DXA },
      ...(scaled ? { margins: { top: 60, bottom: 60, left: 60, right: 60 } } : {}),
    };
    const keep = keepNext ? { keepNext: true } : {};
    if (cell.kind === "continue") {
      return new docx.TableCell({
        ...cellProperties,
        verticalMerge: docx.VerticalMergeType.CONTINUE,
        children: [new docx.Paragraph({ style: "TableCell", ...keep, children: [] })],
      });
    }
    const runs = buildRuns(ctx, cell.content, availableWidthTwip, {
      ...(scaled ? { sizeHalfPt: size } : {}),
      mathSizeHalfPt: size,
    });
    const paragraph = new docx.Paragraph({
      style: header ? "TableHeader" : "TableCell",
      alignment: cell.align ?? "left",
      ...(colIdx === 0 && level > 0 ? { indent: { left: level * 220 } } : {}),
      ...(firstCell && pageBreak ? { pageBreakBefore: true } : {}),
      ...keep,
      ...(hasTallInlineRun(cell.content)
        ? { spacing: { before: 20, after: 20, line: 276, lineRule: docx.LineRuleType.AUTO } }
        : {}),
      children: bookmarked(docx, firstCell ? bookmark : undefined, runs),
    });
    firstCell = false;
    return new docx.TableCell({
      ...cellProperties,
      ...(cell.rowSpan > 1 ? { verticalMerge: docx.VerticalMergeType.RESTART } : {}),
      verticalAlign: docx.VerticalAlign.CENTER,
      children: [paragraph],
    });
  };

  const rows: DocxModule.TableRow[] = [];
  if (plan.headCells.length) {
    rows.push(new docx.TableRow({
      tableHeader: true,
      cantSplit: true,
      children: plan.headCells.map(cell => makeCell(cell, true, 0, false)),
    }));
  }
  const last = plan.bodyRows.length - 1;
  const together = placement.kind === "picture" && placement.keepAllWithNext;
  for (const [index, row] of plan.bodyRows.entries()) {
    const level = Math.max(0, Math.min(6, Math.floor(table.levels?.[index] ?? 0)));
    const keep = index < last && (together || index === 0 || index === last - 1);
    rows.push(new docx.TableRow({
      cantSplit: true,
      children: row.map(cell => makeCell(cell, false, level, keep)),
    }));
  }
  const elements: DocxModule.FileChild[] = [];
  if (table.caption) {
    const runs = buildRuns(ctx, table.caption, availableWidthTwip, { mathSizeHalfPt: ptToHalfPt(theme.sizes.captionPt) });
    elements.push(new docx.Paragraph({
      style: "Caption",
      keepNext: true,
      ...(pageBreak ? { pageBreakBefore: true } : {}),
      children: bookmarked(docx, bookmark, runs),
    }));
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
  elements.push(new docx.Paragraph({ style: "SpacerAfterTable", children: [] }));
  if (scaled) ctx.warnings.push({ code: "wide-table-scaled", message: scalingMessage[placement.kind] });
  ctx.warnings.push(...plan.warnings);
  return elements;
}
