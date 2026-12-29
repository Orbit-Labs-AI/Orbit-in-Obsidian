import type { Answer } from "../../contracts/metrics.ts";
import { ActionRow, Button, Disclosure, fill, h, LoadingState, menu, Metric, Native, UnfoldingAction, type State, type Words } from "../../ui/index.ts";
import { lineOf } from "./words.ts";
import { together, type Seen, type Widget } from "./widget.ts";
import { isFigure, type FigureWidget } from "./widgets/figures.ts";
import { standingLine } from "./widgets/overview.ts";
import { trend } from "./widgets/trend.ts";
import { year } from "./widgets/year.ts";

export function inFront(one: Widget) {
  return isFigure(one) && !one.advanced || one.id === "overview" || one.id === "daily";
}

export interface FigureChoice { readonly id: string; readonly label: Words; readonly onPress: () => void }
export interface FrontOptions {
  readonly phone?: boolean;
  readonly notice?: { readonly text: Words; readonly retry: Words; readonly onPress: () => unknown } | undefined;
}

function course(answer: Answer, widget: FigureWidget): Answer {
  if (widget.of.length === 1) return answer;
  const parts = answer.figures.filter(one => widget.of.includes(one.metric));
  const days = answer.days?.map((_, i) => together(parts.map(one => one.days?.[i] ?? null)));
  return days ? { ...answer, figures: answer.figures.map(one => one === parts[0] ? { ...one, days } : one) } : answer;
}

function trace(widget: FigureWidget, seen: Seen, annual: boolean) {
  if (!seen.period.days || annual && !seen.year?.days) return h(LoadingState, { kind: "inline" });
  const metric = widget.title ? { ...seen.metric, name: { zh: widget.title[0], en: widget.title[1] } } : seen.metric;
  const view = { ...seen, metric, period: course(seen.period, widget), year: annual && seen.year ? course(seen.year, widget) : null };
  return (annual ? year : trend).draw(view);
}

const others: Words = ["其他数字", "Other numbers"];

export function figureChoices(widgets: readonly Widget[], seenBy: (widget: Widget) => Seen | null, centre: State<string>): readonly FigureChoice[] {
  const choices = widgets.filter(isFigure).filter(one => !one.advanced);
  const main = choices.find(one => one.id === centre.value) ?? choices[0];
  return choices.flatMap(one => {
    if (one === main) return [];
    const reading = seenBy(one);
    if (!reading) return [];
    const { label: name, value } = one.summary(reading);
    const label = value ? fill(["{name} {value}", "{name} {value}"], { name, value }) : name;
    return [{ id: one.id, label, onPress: () => { centre.value = one.id; } }];
  });
}

export function front(place: string, widgets: readonly Widget[], seenBy: (widget: Widget) => Seen | null, centre: State<string>, annual: boolean, options: FrontOptions = {}) {
  const choices = widgets.filter(isFigure).filter(one => !one.advanced);
  const main = choices.find(one => one.id === centre.value) ?? choices[0];
  const seen = main && seenBy(main);
  if (!seen || !main) return h(LoadingState, { kind: "inline" });
  const rest = figureChoices(widgets, seenBy, centre);
  const { phone = false, notice } = options;
  const summary = main.summary(seen);
  const figure = h(Metric, summary);
  const overview = widgets.find(one => one.id === "overview"), daily = widgets.find(one => one.id === "daily");
  const now = overview && seenBy(overview), details = daily && seenBy(daily);
  const button = ({ id, label, onPress }: FigureChoice) => h(Button, { key: id, label, onPress });
  const retry = notice && h(Button, { key: "metrics.notice.retry", label: notice.retry, onPress: notice.onPress });
  const end = phone
    ? retry ? [retry] : []
    : [...rest.length > 2 ? [button(rest[0]!), button(rest[1]!), h(UnfoldingAction, { key: "more", icon: "ellipsis", label: others, words: "icon", onPress: menu(rest.slice(2)) })] : rest.map(button), ...retry ? [retry] : []];
  const beside = (rest.length > 0 || notice) && h(ActionRow, { label: others, ...(end.length > 0 && { end }) }, figure);
  return [
    beside || figure,
    trace(main, seen, annual),
    overview && now && h(Native, { key: "overview-tune", mount: (el: HTMLElement) => {
      el.hidden = true;
      const at = el.nextElementSibling?.classList.contains("orbit-disclosure") ? el.nextElementSibling as HTMLElement : el.parentElement?.querySelector<HTMLElement>(".orbit-disclosure");
      at?.style.setProperty("--orbit-side", "var(--orbit-text)");
      at?.style.setProperty("--orbit-soft", "var(--orbit-ink)");
    } }),
    overview && now && h(Disclosure, {
      place: `${place}.details`, label: ["现在的情况和每日明细", "Overview and daily details"],
      folds: [{ id: "details", says: notice ? lineOf([standingLine(now), notice.text]) : standingLine(now), draw: () => [overview.draw(now), details && daily?.draw(details)] }],
    }),
  ];
}
