import type { Answer } from "../../contracts/metrics.ts";
import { ActionRow, Disclosure, fill, h, LoadingState, Metric, Native, sentence, type State, type Words } from "../../ui/index.ts";
import { together, valueOf, type Seen, type Widget } from "./widget.ts";
import { isFigure, type FigureWidget } from "./widgets/figures.ts";
import { standingLine } from "./widgets/overview.ts";
import { drawTrend } from "./widgets/trend.ts";
import { drawYear } from "./widgets/year.ts";

/** These stand beside each other; the others are chosen in the menu of the page. */
const FIRST: readonly string[] = ["words", "notes", "tasks"];
const words = {
  figures: ["数字", "Figures"], none: ["这段时间没有可统计的内容。", "There is nothing to count in this period."],
  later: ["有数据后，这里显示每天的变化。", "Once there is data, the daily trend appears here."],
} as const satisfies Record<string, Words>;

export function inFront(one: Widget) {
  return isFigure(one) && !one.advanced || one.id === "overview" || one.id === "daily";
}

export interface FigureChoice { readonly id: string; readonly label: Words; readonly onPress: () => void }
type SeenBy = (widget: Widget) => Seen | null;

function course(answer: Answer, widget: FigureWidget): Answer {
  if (widget.of.length === 1) return answer;
  const parts = answer.figures.filter(one => widget.of.includes(one.metric));
  const days = answer.days?.map((_, i) => together(parts.map(one => one.days?.[i] ?? null)));
  return days ? { ...answer, figures: answer.figures.map(one => one === parts[0] ? { ...one, days } : one) } : answer;
}

const some = ({ period }: Seen, widget: FigureWidget) => widget.of.some(metric => (valueOf(period, metric) ?? 0) > 0);

function chosenOf(widgets: readonly Widget[], centre: State<string>) {
  const all = widgets.filter(isFigure).filter(one => !one.advanced), main = all.find(one => one.id === centre.value) ?? all[0];
  const beside = all.filter(one => FIRST.includes(one.id)).sort((a, b) => FIRST.indexOf(a.id) - FIRST.indexOf(b.id));
  return { all, main, row: main && !beside.includes(main) ? [...beside, main] : beside };
}

/** The figures that have no place in the row, each with its number. */
export function figureChoices(widgets: readonly Widget[], seenBy: SeenBy, centre: State<string>): readonly FigureChoice[] {
  const { all, row } = chosenOf(widgets, centre);
  return all.flatMap(one => {
    const seen = row.includes(one) ? null : seenBy(one);
    if (!seen) return [];
    const { label: name, value } = one.summary(seen);
    return [{ id: one.id, label: value ? fill(["{name} {value}", "{name} {value}"], { name, value }) : name, onPress: () => { centre.value = one.id; } }];
  });
}

/** Whether there is anything to draw, and so a table of it. */
export function hasCourse(widgets: readonly Widget[], seenBy: SeenBy, centre: State<string>) {
  const { main } = chosenOf(widgets, centre), seen = main && seenBy(main);
  return Boolean(seen && some(seen, main));
}

function trace(widget: FigureWidget, seen: Seen, annual: boolean, table: State<boolean>, change: Words | undefined, coverage?: Words) {
  if (!seen.period.days || annual && !seen.year?.days) return h(LoadingState, { kind: "inline" });
  const metric = widget.title ? { ...seen.metric, name: { zh: widget.title[0], en: widget.title[1] } } : seen.metric;
  const view = { ...seen, metric, period: course(seen.period, widget), year: annual && seen.year ? course(seen.year, widget) : null };
  return (annual ? drawYear : drawTrend)(view, { table, change, coverage });
}

export function front(place: string, widgets: readonly Widget[], seenBy: SeenBy, centre: State<string>, annual: boolean, table: State<boolean>, coverage?: Words) {
  const { all, main, row } = chosenOf(widgets, centre), seen = main && seenBy(main);
  if (!seen || !main) return h(LoadingState, { kind: "inline" });
  const overview = widgets.find(one => one.id === "overview"), daily = widgets.find(one => one.id === "daily");
  const now = overview && seenBy(overview), details = daily && seenBy(daily), nothing = all.every(one => { const seen = seenBy(one); return !seen || !some(seen, one); });
  const { change, ...summary } = main.summary(seen);
  return [
    nothing ? sentence(words.none, {}) : [
      h(ActionRow, { key: "figures", label: words.figures }, row.flatMap(one => {
        const seen = one === main ? null : seenBy(one);
        return one === main ? [h(Metric, { key: one.id, ...summary, chosen: true })]
          : seen ? [h(Metric, { key: one.id, ...one.summary(seen), chosen: false, onPress: () => { centre.value = one.id; } })] : [];
      })),
      some(seen, main) ? trace(main, seen, annual, table, change, coverage) : sentence(words.later, {}, "side"),
    ],
    overview && now && h(Native, { key: "overview-tune", mount: (el: HTMLElement) => {
      el.hidden = true;
      const line = (el.nextElementSibling?.classList.contains("orbit-disclosure")
        ? el.nextElementSibling
        : el.parentElement?.querySelector(".orbit-disclosure"))?.querySelector<HTMLElement>(".orbit-disclosure-line");
      line?.style.setProperty("--orbit-side", "var(--orbit-text)");
      line?.style.setProperty("--orbit-soft", "var(--orbit-ink)");
    } }),
    overview && now && h(Disclosure, {
      place: `${place}.details`, label: ["现在的情况和每日明细", "Overview and daily details"],
      folds: [{ id: "details", says: standingLine(now), draw: () => [overview.draw(now), details && daily?.draw(details)] }],
    }),
  ];
}
