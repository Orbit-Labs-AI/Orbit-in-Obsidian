import type { Child } from "./component.ts";
import type { ToolbarAction } from "./parts/toolbar/toolbar.ts";
import { s } from "./schema.ts";
import { assertWords, type Words } from "./words.ts";

/** What a place in a row may hold: components, words of ours, or data as it was written. */
export type Cell = Child | Words | string | number;

export const isWords = (value: unknown): value is Words => Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "string";
/** What a drawing takes: words in the language of the person, everything else as it is. */
export const drawCell = (say: (words: Words) => string, cell: Cell): Child | string | number => isWords(cell) ? say(cell) : cell as Child | string | number;
/** The last word of a name, or its last two signs in Chinese: what follows the name stays on one line with it. */
export const lastWord = (name: string) => /[\p{L}\p{N}][^\s\p{Script=Han}]{0,15}$/u.exec(name)?.[0] ?? [...name].slice(-2).join("");
export const isNothing = (cell: Cell) => cell === null || cell === undefined || typeof cell === "boolean" || cell === "" || (isWords(cell) && cell[0] === "" && cell[1] === "");

/** One thing that is known of every row: who, when, where. */
export type Fact<T> = {
  readonly id: string;
  readonly name: Words;
  /** In pixels at the size of text that Obsidian begins with; it grows with the text. */
  readonly width: number;
  /** Down to this it can still be read, cut off at the end. Without it, numbers and dates never get narrower and the rest down to 104. */
  readonly least?: number;
  /** Nothing (null) where a row has no such fact. */
  readonly draw: (row: T) => Cell;
  /** Numbers and dates stand at the end of their column. */
  readonly end?: boolean;
  /** A default takes no second line. A fact already conveyed by the sign yields to a new one. */
  readonly below?: (row: T) => "omit" | "spare" | undefined;
  /** Below a title the name stands before the value, for what does not explain itself. */
  readonly named?: boolean;
};

/** A width in pixels, or nothing where there is none: a number above zero. */
export function assertWidth(width: number | undefined, at: string, what = "width"): void {
  if (width !== undefined && (!Number.isFinite(width) || width <= 0)) throw new Error(`${at}: ${what} must be a number above zero, got ${width}`);
}

export function assertFacts<T>(facts: readonly Fact<T>[], where: string): void {
  for (const fact of facts) {
    if (!fact.id) throw new Error(`${where}: a fact needs an ID of its own`);
    const at = `${where}.${fact.id}`;
    assertWords(fact.name, at);
    assertWidth(fact.width, at, "width");
    assertWidth(fact.least, at, "least");
  }
}

export type Group = {
  readonly id: string;
  readonly name: Words;
  /** What is said beside the name instead of the counts. */
  readonly more?: Cell;
  /** Collapsed until somebody opens it. */
  readonly folded?: boolean;
  /** No new one can begin here, so no plus stands there. */
  readonly adds?: false;
  readonly actions?: readonly ToolbarAction[];
};

/** Where a row can go: under a heading or into a column, into the cell of a column and a band, onto another row, or between two rows that stand below each other. The IDs are those of headings and rows. */
export type Spot =
  | { readonly at: "group"; readonly id: string; readonly end?: true }
  | { readonly at: "cell"; readonly id: string; readonly band: string }
  | { readonly at: "onto"; readonly id: string }
  | { readonly at: "between"; readonly after: string | null; readonly before: string | null };
/** What a move means, said before it is made; or why it cannot be. */
export type Verdict = Words | { readonly refused: Words };
/** Moving rows, the same by pointer, finger, key and menu. Nothing is done before the person lets go or chooses, and it gets the event of that. */
export type Moves<T> = {
  readonly stamp?: (row: T) => unknown;
  readonly onMenu?: (row: T, event: Event) => unknown;
  readonly beginOrder?: () => boolean;
  readonly means: (row: T, to: Spot) => Verdict;
  readonly onMove: (row: T, to: Spot, event: Event) => unknown;
};

/**
 * Rows, declared once for List, Table and Columns: whoever switches between them passes the same object, so nothing is lost.
 * Declare the functions outside of a drawing: a row is drawn again when its object or one of them is another.
 */
export type Entries<T> = {
  /** What stands here, such as "Tasks"; read aloud. */
  readonly label: Words;
  /** The name under which this device remembers what is collapsed. */
  readonly place: string;
  readonly rows: readonly T[];
  readonly id: (row: T) => string;
  /** The name as text, also for a screen reader and for what a move says. */
  readonly name: (row: T) => string;
  /** The names are written in a field with formatting: links, bold, italic and code are drawn in the name of a row. */
  readonly formatted?: boolean | undefined;
  /** The name as it is drawn, for example with what a search has found. */
  readonly title?: ((row: T) => Cell) | undefined;
  /** A small sign before the name: a status, a person. */
  readonly sign?: ((row: T) => Child) | undefined;
  /** Small facts right behind the name: a number, three comments. */
  readonly after?: ((row: T) => Cell) | undefined;
  /** Whole lines below the name, such as the passage that was found. */
  readonly more?: ((row: T) => Cell) | undefined;
  /** In the order in which they are read. Where room gets short the first ones give way first, so the most important comes last. */
  readonly facts: readonly Fact<T>[];
  /** What the row is a part of. A part whose whole is not above it is `apart`, and `belongs` says what that is; it is asked for every row, since one may belong elsewhere than its whole. */
  readonly parent?: ((row: T) => string | null) | undefined;
  readonly belongs?: ((row: T, apart: boolean) => Cell) | undefined;
  /** A whole whose parts are collapsed until somebody opens them. With "press" it is nothing by itself, so a press on it opens and collapses them. */
  readonly shut?: ((row: T) => boolean | "press") | undefined;
  /** Under which heading the row stands; parts stand with their whole. */
  readonly group?: ((row: T) => string | null) | undefined;
  readonly groups?: readonly Group[] | undefined;
  /** Closed rows are quiet, and more than two of a level collapse into one line. What was closed without being finished gives the words of a line of its own, with {count}. */
  readonly done?: ((row: T) => boolean | Words) | undefined;
  readonly unread?: ((row: T) => boolean) | undefined;
  /** A click, a tap or Enter; with the command key or the middle button it opens beside what is there. */
  readonly onOpen?: ((row: T, beside: boolean) => unknown) | undefined;
  /** What one can do with a row: a single action stands there, several open from one sign. */
  readonly actions?: ((row: T) => readonly ToolbarAction[]) | undefined;
  /** What the menu of a row offers (right button, Shift+F10, a held finger) where the row itself shows no action signs; without it, actions. */
  readonly menu?: ((row: T) => readonly ToolbarAction[]) | undefined;
  /** With it rows can be moved. */
  readonly moves?: Moves<T> | undefined;
  /** With it a plus stands at each heading or column where a new one can begin; it gets the ID of that. */
  readonly onAdd?: ((group: string) => unknown) | undefined;
  /** More rows in the same height. */
  readonly dense?: boolean | undefined;
  /** What is said when there are no rows; a component where there is a way out. */
  readonly empty: Cell;
};
/** Whatever a row is: only the functions of its owner look into it. */
export type Row = unknown;
type Of<K extends keyof Entries<Row>> = NonNullable<Entries<Row>[K]>;

export const entryProps = {
  label: s.words(), place: s.text(), rows: s.own<readonly Row[]>(), id: s.own<Of<"id">>(), name: s.own<Of<"name">>(), facts: s.own<Of<"facts">>(), empty: s.own<Cell>(),
  title: s.optional(s.own<Of<"title">>()), sign: s.optional(s.own<Of<"sign">>()), after: s.optional(s.own<Of<"after">>()), more: s.optional(s.own<Of<"more">>()),
  parent: s.optional(s.own<Of<"parent">>()), shut: s.optional(s.own<Of<"shut">>()), belongs: s.optional(s.own<Of<"belongs">>()), group: s.optional(s.own<Of<"group">>()), groups: s.optional(s.own<Of<"groups">>()),
  done: s.optional(s.own<Of<"done">>()), unread: s.optional(s.own<Of<"unread">>()), onOpen: s.optional(s.own<Of<"onOpen">>()), actions: s.optional(s.own<Of<"actions">>()), menu: s.optional(s.own<Of<"menu">>()),
  moves: s.optional(s.own<Of<"moves">>()), onAdd: s.optional(s.act<[group: string]>()), dense: s.preset(s.flag(), false), formatted: s.preset(s.flag(), false),
};
