import type { Spot } from "./entries.ts";
import type { Line } from "./outline.ts";
import type { Words } from "./words.ts";

export const moveKeys = [
  { press: "Alt+ArrowUp", does: ["在同级中上移", "Move up one sibling"] },
  { press: "Alt+ArrowDown", does: ["在同级中下移", "Move down one sibling"] },
  { press: "Alt+ArrowLeft", does: ["移到上一级", "Move out one level"] },
  { press: "Alt+ArrowRight", does: ["移到上一行下面", "Nest under the previous row"] },
  { press: "m", does: ["移到…", "Move to…"] },
] as const;

export function arrowSpot(lines: readonly Line<unknown>[], index: number, key: string, nest: boolean): Spot | { refused: Words } {
  const line = lines[index]!;
  if (!nest && (key === "ArrowRight" || key === "ArrowLeft")) return { refused: ["请从“移到…”选择上级", "Choose a parent with Move to…"] };
  if (key === "ArrowLeft") {
    return line.parent !== null && line.depth > 0 ? { at: "between", after: line.parent, before: null }
      : { refused: ["已在最上层", "Already at the top level"] };
  }
  const down = key === "ArrowDown", step = down ? 1 : -1;
  for (let at = index + step; at >= 0 && at < lines.length; at += step) {
    const next = lines[at]!;
    if (next.level < line.level) break;
    if (next.level > line.level) continue;
    if (next.parent !== line.parent) break;
    if (next.kind !== "row") continue;
    if (key === "ArrowRight") return { at: "onto", id: next.id };
    return { at: "between", after: down ? next.id : null, before: down ? null : next.id };
  }
  return { refused: down ? ["已是同级最后一行", "Already last at this level"] : ["已是同级第一行", "Already first at this level"] };
}
