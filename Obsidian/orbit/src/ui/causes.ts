import type { CausesMap, MapGoal, StepRow, Tie } from "../shared/graph/map.ts";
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

/** What stands on a picture without being one of its rows: a task that a filter leaves out, a decision that is waited for. */
export interface Beside { readonly name: string; readonly sign?: Child; readonly onOpen?: (beside: boolean) => unknown }

interface Pictured<T> extends Entries<T> {
  readonly other: (id: string) => Beside;
  /** The one that is explained. A click on a card chooses it, a click on its name opens it; by finger the first tap chooses. */
  readonly chosen: State<string | null>;
  /** Without it no port, no button and no key is there. */
  readonly ties?: Ties | undefined;
}

/** The way to one goal. `facts` say who and when; they stand on what can be done now and on the chosen one, everything else is a name. */
export interface DependencyGraphProps<T> extends Pictured<T> {
  /** Null while there is no goal: then `empty` stands there. */
  readonly map: CausesMap | null;
  /** All of them, the one that is due first on top: a press on the title lists them. */
  readonly goals: readonly MapGoal[];
  /** One of the goals, or a parent on the way that somebody goes into: it is the goal from now on. */
  readonly onGoal: (id: string) => void;
  /** Where somebody was before going into a parent; its name stands before the title and leads there. */
  readonly back?: string | undefined;
  readonly onBack: () => void;
  /** Open tasks that lead to no goal: the list of goals ends with them. */
  readonly loose?: { readonly count: number; readonly onOpen: () => unknown } | undefined;
  /** Which of the facts is the day: where it contradicts another one it stands on every card, in red. */
  readonly day: string;
  /** What comes before and after the chosen one: it stands out, everything else steps back. */
  readonly near: Live<ReadonlySet<string>>;
  /** The chosen one in words, below its name: beside the way where there is room, else above its lower edge, and never out of sight. */
  readonly explains: (id: string) => Child;
  /** Stands in place of the picture where a step has no room for a name. */
  readonly narrow: () => Child;
}

/** The same causes without a picture: one row for each step, for a phone, a narrow pane and a note. */
export interface StepRowsProps<T> extends Pictured<T> {
  readonly steps: readonly StepRow[];
}
