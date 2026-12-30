import type { Answer, Asked, Metric, MetricId } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import type { Child, ChartTile, Words } from "../../ui/index.ts";

/** What a widget is drawn from. It asks nothing itself: whatever it `needs` is in the answers. */
export interface Seen {
  /** The period that the sentence of the page names. */
  readonly period: Answer;
  readonly today?: Day;
  /** The chosen day, or the period as long as none is chosen. */
  readonly shown: Answer;
  /** The last 371 days, once they are there; only for widgets with `needs.year`. */
  readonly year: Answer | null;
  readonly day: Day | null;
  /** The metric as it is counted now; none where the module that counts it is switched off. */
  define(metric: MetricId): Metric | undefined;
  /** Chooses a day for the whole page; the one that is chosen, or null, takes the choice back. */
  choose(day: Day | null): void;
  openFolder(path: string): void;
  /** The metric that somebody chose for this widget, or its first one, and the word with which he changes it. */
  readonly metric: Metric;
  readonly choice: Child;
}

export interface Widget {
  readonly id: string;
  /** Without a title and a sentence of its own it has the name and the definition of its first metric. */
  readonly title?: Words;
  /** One sentence: what it shows. It stands behind the info mark and where somebody adds the widget. */
  readonly about?: Words;
  readonly wide: NonNullable<ChartTile["wide"]>;
  /** It is offered under Advanced and isn't shown until somebody adds it. */
  readonly advanced?: true;
  /** Of the metrics those are left out whose module is off. A widget that needs some and finds none isn't offered. */
  readonly needs: { readonly also: NonNullable<Asked["also"]>; readonly metrics: readonly MetricId[]; readonly year?: true };
  /** Metrics that somebody can choose from; the first is shown at the beginning. */
  readonly choice?: readonly MetricId[];
  /** Whether it makes sense here, for what only some vaults have. */
  offered?(period: Answer): boolean;
  /** What stands there instead of the title; false where the drawing brings its own heading. */
  heading?(seen: Seen): Child;
  draw(seen: Seen): Child;
  /** Head and rows of its table, also for Copy as CSV. A number that wasn't measured is null. */
  rows?(seen: Seen): readonly (readonly (Words | string | number | null)[])[];
}

const figure = (answer: Answer, metric: MetricId) => answer.figures.find(one => one.metric === metric);
export const valueOf = (answer: Answer, metric: MetricId): number | null => figure(answer, metric)?.value ?? null;
export const beforeOf = (answer: Answer, metric: MetricId): number | null => figure(answer, metric)?.before ?? null;
export const byAgents = (answer: Answer, metric: MetricId): number => figure(answer, metric)?.agents ?? 0;
/** One for each of `answer.days`, null where nothing was measured. */
export const eachDay = (answer: Answer, metric: MetricId): readonly (number | null)[] => figure(answer, metric)?.days ?? (answer.days ?? []).map(() => null);
export const nowOf = (answer: Answer, metric: MetricId) => answer.now?.find(one => one.metric === metric);
/** The sum of several, null where one of them wasn't measured. */
export const together = (values: readonly (number | null)[]): number | null => values.reduce<number | null>((sum, one) => sum === null || one === null ? null : sum + one, 0);
