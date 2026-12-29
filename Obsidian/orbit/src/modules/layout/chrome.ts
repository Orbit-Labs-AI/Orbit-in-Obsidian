import { type Item, type Way } from "../../kernel/index.ts";
import { canonicalRibbonKey } from "./workspace.ts";

export type DeclaredWay = Item<Way, never>;
export function orderRibbonEntries(
  ways: readonly DeclaredWay[],
  order: readonly string[],
  hidden: Readonly<Record<string, boolean>>,
): readonly DeclaredWay[] {
  const hiddenNorm = new Set(Object.entries(hidden).filter(([, isHidden]) => isHidden).map(([key]) => canonicalRibbonKey(key)));
  const rank = new Map(order.map((id, index) => [canonicalRibbonKey(id), index]));
  return ways
    .filter(way => way.data.kind === "ribbon" && !hiddenNorm.has(canonicalRibbonKey(way.id)))
    .sort((a, b) => {
      const ra = rank.get(canonicalRibbonKey(a.id)), rb = rank.get(canonicalRibbonKey(b.id));
      if (ra !== undefined || rb !== undefined) return ra === undefined ? 1 : rb === undefined ? -1 : ra - rb;
      return ((a.data.order ?? a.order ?? 50) - (b.data.order ?? b.order ?? 50)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
}
