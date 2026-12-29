import type { CausesMap, StepRow, Tie } from "../shared/graph/map.ts";
import type { Child, Live, State } from "./component.ts";
import type { Entries } from "./entries.ts";
import type { Opens } from "./press.ts";
import type { Words } from "./words.ts";

/** Changing relations on a picture. The picture asks and shows; what a line means, who may draw it and what is written is decided by whoever owns the rows. */
export interface Ties {
  /** Offered where the line ends, in this order. */
  readonly kinds: readonly { readonly kind: Tie["kind"]; readonly label: Words; readonly icon: string }[];
  /** Asked while the line is held over something, so that a refusal is read before anybody lets go. */
  may(tie: Tie): true | Words;
  mayRemove(tie: Tie): true | Words;
  /** *Wait for…* as a list, for key W and wherever nobody draws a line, such as a phone: every task that this one could wait for, and the reason at those that it can't. */
  choose(to: string): Opens;
  /** True once it is written; until then nothing on the picture says that the line stands. */
  draw(tie: Tie, event: Event): Promise<boolean>;
  remove(tie: Tie, event: Event): Promise<boolean>;
}

/** What stands on a picture without being one of its rows: a parent, a task outside of the view, a decision that is waited for. */
export interface Beside { readonly name: string; readonly sign?: Child; readonly onOpen?: (beside: boolean) => unknown }

interface Pictured<T> extends Entries<T> {
  readonly other: (id: string) => Beside;
  /** The one that is explained. A click on a card chooses it, a click on its name opens it. */
  readonly chosen: State<string | null>;
  /** Without it no port, no button and no key is there. */
  readonly ties?: Ties | undefined;
}

export interface DependencyGraphProps<T> extends Pictured<T> {
  readonly map: CausesMap;
  readonly project: (id: string | null) => Words;
  /** What comes before and after the chosen one: it stands out, everything else steps back. */
  readonly near: Live<ReadonlySet<string>>;
  /** The chosen one in words: beside the map where there is room, else above its lower edge, and never out of sight. */
  readonly explains: (id: string) => Child;
  /** Stands in place of the map where a step has no room for a name. */
  readonly narrow: () => Child;
  readonly onCollapse: (parent: string, collapsed: boolean) => void;
  /** More is said (1) or less (-1): two fingers apart or together, or the wheel with the command key. The text keeps its size. */
  readonly onDepth: (way: 1 | -1) => void;
  /** Shows what has ended, for a project or below a parent. */
  readonly onClosed: (within: string | null) => unknown;
}

/** The same causes without a picture: one row for each step, for a phone, a narrow pane and a note. */
export interface StepRowsProps<T> extends Pictured<T> {
  readonly steps: readonly StepRow[];
}
