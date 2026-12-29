import type { CellTable, NamedChoice, Words } from "../../contracts/component.ts";
import { within, type Days } from "./days.ts";
import { seek, words } from "./words.ts";

export const unitOf = (column: string): string => /[（(]\s*([^（()）]{1,12})\s*[)）]\s*$/u.exec(column)?.[1] ?? "";
export const nameOf = (column: string): string => column.replace(/\s*[（(][^（()）]{1,12}[)）]\s*$/u, "").trim() || column;
export const columnsNamed = ({ columns }: CellTable): readonly NamedChoice[] => columns.map(id => ({ id, also: [nameOf(id)] }));
export function column(table: CellTable, name: string): number {
  const got = seek(name, columnsNamed(table).map((one, at) => ({ ...one, at })));
  return got && "hit" in got ? got.hit.at : -1;
}

export function numberIn(cell: string): number | null {
  const text = cell.normalize("NFKC").replace(/[\s,'_*`~]/g, "").replace(/[−–]/g, "-");
  const hit = /^[^\d.+-]{0,4}([-+]?(?:\d+\.?\d*|\.\d+))[^\d]{0,8}$/u.exec(text);
  return hit ? Number(hit[1]) : null;
}
const isBlank = (cell: string): boolean => /^\s*[-–—/]?\s*$/.test(cell);
export function isNumbers({ rows }: CellTable, at: number): boolean {
  const cells = rows.map(row => row[at] ?? "").filter(cell => !isBlank(cell));
  return cells.length > 0 && cells.every(cell => numberIn(cell) !== null);
}
export const isDays = ({ rows }: CellTable, at: number): boolean => rows.length > 0 && rows.every(row => within(row[at] ?? "", {}) !== null);

/** The column that says when. A period holds only if exactly one does; otherwise the line is refused with these words. */
export function timeColumn(table: CellTable, wanted?: string): { readonly at: number } | { readonly says: Words } {
  const { columns, rows } = table, asked = wanted === undefined ? undefined : column(table, wanted);
  const all = columns.flatMap((_, at) => (asked === undefined || at === asked) && isDays(table, at) ? [at] : []);
  if (all.length === 1 || !rows.length) return { at: all[0] ?? 0 };
  const names = all.map(at => columns[at]);
  if (names.length) return { says: words(
    `This table has ${names.length} columns with days: ${names.join(", ")}. A period would have to guess which one counts.`,
    `这个表有 ${names.length} 列日期：${names.join("、")}，没法确定时间按哪一列算。`,
  ) };
  return { says: words(
    `A period needs a column in which every row has its day or month with the year, such as 2026-12-06${wanted === undefined ? "" : `; “${wanted}” has other text`}.`,
    `按时间筛选，要有一列每行都写着带年份的日期或月份，例如 2026-12-06${wanted === undefined ? "" : `；“${wanted}”里不是`}。`,
  ) };
}
export function rowsIn(table: CellTable, days: Days | null, wanted?: string): CellTable["rows"] {
  if (!days) return table.rows;
  const time = timeColumn(table, wanted);
  return "at" in time ? table.rows.filter(row => within(row[time.at] ?? "", days)) : [];
}
