import type { RelationKind, RelationStep } from "./relations.ts";

export interface Tie { readonly kind: RelationKind; readonly from: string; readonly to: string }

export interface GoalsAsk {
  readonly shown: readonly string[] | null;
  readonly project: (id: string) => string | null;
  readonly due: (id: string) => string | null;
}

export interface MapAsk extends GoalsAsk {
  readonly goal: string;
  readonly before?: CausesMap;
}

export interface MapGoal {
  readonly task: string;
  readonly project: string | null;
  readonly due: string | null;
  /** Open steps to it, as `read.steps` counts them. */
  readonly steps: number;
  /** What can be done now on its way. */
  readonly now: number;
  readonly asks?: number;
  readonly parts: { readonly done: number; readonly all: number };
  readonly days: number | null;
  /** Something on its way contradicts a day, its own included. */
  readonly late: boolean;
}

/**
 * The way to one goal without a single pixel. A column holds one non-empty step, from 0 at the left to the goal at the right;
 * rows are counted from 0. The page gives columns their width and rows their height, so text decides how high a card is.
 */
export interface CausesMap {
  readonly goal: MapGoal;
  readonly items: readonly MapItem[];
  /** Between two items; the last ones end in the goal. */
  readonly lines: readonly MapLine[];
  /** `read.chain(goal)`. */
  readonly chain: readonly string[];
  readonly closed: readonly string[];
  /** Those that touch this way; a loop lies on none. */
  readonly faults: readonly MapFault[];
}

interface MapPlace {
  readonly key: string;
  /** Of a parent: the last step it holds. */
  readonly step: number;
  /** From 0; a step where nothing stands takes no column. */
  readonly column: number;
  readonly row: number;
  /** Left out by the filter of the board: quiet. */
  readonly outside: boolean;
  /** Its own day contradicts something it waits for, or one of its own open parts (`parent-early`). */
  readonly late: boolean;
}

export type MapItem = MapPlace & (
  | { readonly is: "task"; readonly task: string }
  | { readonly is: "parent"; readonly task: string; readonly parts: { readonly done: number; readonly all: number } }
  | { readonly is: "more"; readonly tasks: readonly string[] }
  | { readonly is: "goal"; readonly task: string }
);

/** `to` waits for `from`. The line joins two items; the last ones end in the goal. */
export interface MapLine {
  readonly from: string;
  readonly to: string;
  readonly source: string;
  readonly target: string;
  /** Between two tasks of the chain of the goal, or from its last task to the goal. */
  readonly deciding: boolean;
  /** `to` is due before `from`, or a part is due after its parent. */
  readonly late: boolean;
}

export type MapFault =
  /** `cut` is the relation that every device proposes to take away. */
  | { readonly is: "loop"; readonly path: readonly string[]; readonly via: readonly RelationStep[]; readonly cut: Tie | null }
  | { readonly is: "duplicate" | "conflicted" | "unknownState"; readonly task: string };

/** The way to a task and on from it, as rows for a narrow place and for a note: what stands in one row can be done side by side. */
export interface StepRow {
  readonly step: number;
  readonly tasks: readonly string[];
  readonly side: "before" | "here" | "after";
  /** The next row waits for every task of this one. */
  readonly meets: boolean;
}
