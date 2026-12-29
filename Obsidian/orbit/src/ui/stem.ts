import { createElement } from "preact";
import type { Child } from "./component.ts";
import { Icon } from "./icon.ts";
import type { Line } from "./outline.ts";
import type { Row } from "./entries.ts";

export const DEEPEST = { wide: 5, slim: 3 } as const;

type Fold = (line: Line<Row>) => void;
/** The sign to collapse what a line holds. */
export const foldSign = (line: Line<Row>, fold: Fold): Child => line.open !== null && createElement("span", { class: "orbit orbit-stem-fold", key: "fold", onClick: () => fold(line) }, createElement(Icon, { name: "chevron-right" }));
/** What the rows of List, Table and Tree begin with: thin lines for the levels, the sign to collapse, the ring to choose, the sign of the row. Without `fold` the sign to collapse stands elsewhere. */
export function stem(line: Line<Row>, { fold, picks, chosen, sign }: { readonly fold?: Fold | undefined; readonly picks: boolean; readonly chosen: boolean | null; readonly sign?: ((row: Row) => Child) | undefined }): Child[] {
  return [
    fold && foldSign(line, fold),
    picks && line.row !== null && createElement("span", { class: "orbit orbit-stem-pick", "data-pick": "", "aria-hidden": "true" }, chosen && createElement(Icon, { name: "check" })),
    sign && line.row !== null && createElement("span", { class: "orbit orbit-stem-sign" }, sign(line.row)),
  ];
}
/** A part that also carries a style of the stem. */
export const stemming = <A extends { readonly class: string }>(attributes: A, name: "orbit-stem" | "orbit-stems"): A => ({ ...attributes, class: `${attributes.class} ${name}` });
/** Which of these have a place in this list. */
export const stems = ({ folds, picks, picked, signs, slim }: { readonly folds: boolean; readonly picks: boolean; readonly picked: boolean; readonly signs: boolean; readonly slim: boolean }, style: Record<string, string>) => ({
  "data-folds": folds ? "" : undefined, "data-picks": picks ? "" : undefined, "data-picked": picked ? "" : undefined, "data-signs": signs ? "" : undefined, "data-slim": slim ? "" : undefined,
  style: { ...style, "--orbit-deepest": slim ? DEEPEST.slim : DEEPEST.wide },
});
