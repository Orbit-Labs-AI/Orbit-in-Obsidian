import { createElement } from "preact";
import type { Child } from "./component.ts";
import { Icon } from "./icon.ts";
import type { Line } from "./outline.ts";
import type { Row } from "./entries.ts";

/** What the rows of List, Table and Tree begin with: thin lines for the levels, the sign to collapse, the ring to choose, the sign of the row. */
export function stem(line: Line<Row>, { fold, picks, chosen, sign }: { readonly fold: (line: Line<Row>) => void; readonly picks: boolean; readonly chosen: boolean | null; readonly sign?: ((row: Row) => Child) | undefined }): Child[] {
  return [
    line.open !== null && createElement("span", { class: "orbit orbit-stem-fold", onClick: () => fold(line) }, createElement(Icon, { name: "chevron-right" })),
    picks && line.row !== null && createElement("span", { class: "orbit orbit-stem-pick", "data-pick": "", "aria-hidden": "true" }, chosen && createElement(Icon, { name: "check" })),
    sign && line.row !== null && createElement("span", { class: "orbit orbit-stem-sign" }, sign(line.row)),
  ];
}
/** A part that also carries a style of the stem. */
export const stemming = <A extends { readonly class: string }>(attributes: A, name: "orbit-stem" | "orbit-stems"): A => ({ ...attributes, class: `${attributes.class} ${name}` });
/** Which of these have a place in this list. */
export const stems = ({ folds, picks, signs, slim }: { readonly folds: boolean; readonly picks: boolean; readonly signs: boolean; readonly slim: boolean }) => ({ "data-folds": folds ? "" : undefined, "data-picks": picks ? "" : undefined, "data-signs": signs ? "" : undefined, "data-slim": slim ? "" : undefined });
