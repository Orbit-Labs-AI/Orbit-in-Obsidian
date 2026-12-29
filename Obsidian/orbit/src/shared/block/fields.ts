import type { Asked } from "../../contracts/component.ts";
import { nameOf, numberIn, unitOf } from "./columns.ts";
import { dayIn } from "./days.ts";
import { limits } from "./limits.ts";

const isDate = (cell: string): boolean => /^\d{4}\D/.test(cell) && dayIn(cell, "2000-01-01") !== null;
/** What a column asks for follows from what stands in it. */
export function fieldOf(column: string, cells: readonly string[], today: string): Asked {
  const unit = unitOf(column), base = { name: column, label: unit ? `${nameOf(column)}（${unit}）` : column, needed: false, most: limits.typed };
  if (cells.length ? cells.every(isDate) : /日期|^date$|^day$/iu.test(nameOf(column))) return { ...base, as: "day", start: today };
  if (cells.length && cells.every(cell => /^[-+]?[\d,.\s]+$/.test(cell) && numberIn(cell) !== null)) return { ...base, as: "number" };
  const different = [...new Set(cells)], comeAgain = cells.length > 2 && different.length <= Math.max(2, cells.length * 0.7);
  if (comeAgain && different.every(one => one.length <= 24)) return { ...base, as: "choice", choices: different.map(one => ({ id: one, text: one })) };
  return { ...base, as: cells.some(cell => cell.length > 60) ? "long" : "text" };
}
