import type { RelationKind, RelationStep } from "./relations.ts";

/** How much is said of each task: a line for each project, a line for each goal, parents collapsed, every task. */
export const depths = ["projects", "goals", "parts", "tasks"] as const;
export type Depth = typeof depths[number];

export interface Tie { readonly kind: RelationKind; readonly from: string; readonly to: string }

/**
 * The tasks from beginning to end without a single pixel. A column is a step, and step 1 can be done now; rows are counted from 0.
 * The page gives columns their width and rows their height, so text decides how high a card is and never gets smaller.
 */
export interface CausesMap {
  /** The last step of all that is shown. */
  readonly steps: number;
  readonly projects: readonly MapProject[];
  readonly lines: readonly MapLine[];
  /** Loops and damaged records lie on no way and in no step: they stand here, each with what repairs it. */
  readonly faults: readonly MapFault[];
}

export interface MapProject {
  readonly project: string | null;
  /** What is connected stays together, under the project of its goal; the goal that is due first stands on top. */
  readonly groups: readonly MapGroup[];
  /** Tasks without relations and without parts. A parent is a group of its own, since it has an end. */
  readonly anyTime: readonly MapBranch[];
  readonly closed: readonly string[];
}

/** Open work without relations, in its levels: any step is right for it. */
export interface MapBranch {
  readonly task: string;
  readonly collapsed: boolean;
  readonly parts: readonly MapBranch[];
  readonly closed: readonly string[];
}

export interface MapGroup {
  /** The same from one reading to the next: what is open and where one was hang on it. */
  readonly key: string;
  readonly goals: readonly MapGoal[];
  readonly flow: MapFlow;
}

export interface MapGoal {
  readonly task: string;
  /** Its line ends in this row of the group. */
  readonly row: number;
  readonly parts: { readonly done: number; readonly all: number };
  /** The longest open way to it (`GraphRead.chain`), from what can be done now to its last task. */
  readonly chain: readonly string[];
  readonly days: number | null;
}

export interface MapFlow {
  readonly rows: number;
  readonly items: readonly MapItem[];
  /** Parts without relations, in a band below the rows. */
  readonly anyTime: readonly MapBranch[];
}

interface MapPlace {
  readonly key: string;
  /** First and last step. */
  readonly from: number;
  readonly to: number;
  readonly row: number;
  readonly rows: number;
}
export type MapItem = MapPlace & (
  | { readonly is: "task"; readonly task: string }
  /** Three or more parts that wait for the same and hold up nothing share one line. */
  | { readonly is: "bundle"; readonly tasks: readonly string[] }
  /** The tasks of one step where they aren't drawn one by one: in a collapsed parent, on the line of a goal or of a project. */
  | { readonly is: "marks"; readonly tasks: readonly string[] }
  /** A parent around its parts, never a step of its own. Collapsed, its flow holds marks. */
  | { readonly is: "frame"; readonly task: string; readonly collapsed: boolean; readonly flow: MapFlow; readonly closed: readonly string[] }
  /** Outside of what the view shows, but in front of or behind a task that it shows. */
  | { readonly is: "outside"; readonly task: string; readonly side: "before" | "after" }
);

/** `to` waits for `from`. The line joins two items: a collapsed parent stands for what it hides. */
export interface MapLine {
  readonly from: string;
  readonly to: string;
  readonly source: string;
  readonly target: string;
  /** Between two tasks of the chain of a goal. */
  readonly deciding: boolean;
  /** `to` is due before `from`. */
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
