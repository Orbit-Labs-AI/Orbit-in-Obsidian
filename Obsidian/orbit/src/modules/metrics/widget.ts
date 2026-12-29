import type { Answer, Asked, MetricId } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import type { Child, Words } from "../../ui/index.ts";

export interface Definition { readonly name: Words; readonly unit: Words; readonly how: Words }

/** What a widget is drawn from. It asks nothing itself: whatever it `needs` is in the answers. */
export interface Seen {
  /** The period that the sentence of the page names. */
  readonly period: Answer;
  /** The chosen day, or the period as long as none is chosen. */
  readonly shown: Answer;
  /** The last 371 days, once they are there; only for widgets with `needs.year`. */
  readonly year: Answer | null;
  readonly day: Day | null;
  define(metric: MetricId): Definition;
  /** Chooses a day for the whole page; the one that is chosen, or null, takes the choice back. */
  choose(day: Day | null): void;
  openFolder(folder: string): void;
  /** The metric that somebody chose for this widget, or its first one. */
  readonly metric: MetricId;
}

export interface Widget {
  readonly id: string;
  readonly title: Words;
  /** One sentence: what it shows. It stands behind the info mark and where somebody adds the widget. */
  readonly about: Words;
  readonly wide?: true;
  /** It is offered under Advanced and isn't shown until somebody adds it. */
  readonly advanced?: true;
  readonly needs: { readonly also: NonNullable<Asked["also"]>; readonly metrics: readonly MetricId[]; readonly year?: true };
  /** Metrics that somebody can choose from; the first is shown at the beginning. */
  readonly choice?: readonly MetricId[];
  draw(seen: Seen): Child;
  /** Head and rows of its table, also for Copy as CSV. A number that wasn't measured is null. */
  rows?(seen: Seen): readonly (readonly (string | number | null)[])[];
}
