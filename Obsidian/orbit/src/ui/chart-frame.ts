import { createElement, createRef } from "preact";
import { createTextMeasurer, formatTicks, pickXTicks, readChartFont, round1, type Scale, type TextMeasure, type ValueFormat } from "./charts.ts";
import { state, type Child, type State, type Ui } from "./component.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";
import type { Language, Words } from "./words.ts";

type ChartUi = Pick<Ui<{}, Record<"asChart" | "asTable" | "loading" | "empty", Words>>, "life" | "drawn" | "at" | "id" | "say" | "words">;

type Panel = {
  title: Words;
  caption: Child;
  states: Parameters<ChartUi["at"]>[1];
  loading: boolean;
  frozen: boolean;
  hasData: boolean;
  empty: Words | undefined;
  error?: Words | false;
  tools?: Child;
  showTools?: boolean;
  keepEmptyPlot?: boolean;
};

export function numberHeading(text: string, key?: string) {
  return createElement("th", { key, scope: "col", "data-num": "" }, text);
}

export function numberCell(text: string, key?: string, selected?: boolean) {
  return createElement("td", { key, "data-num": "", "data-selected": selected ? "" : undefined }, text);
}

export function chartRow(key: string, label: string, selected: boolean, ...cells: Child[]) {
  return createElement("tr", { key, "data-selected": selected ? "" : undefined, "aria-current": selected ? "true" : undefined },
    createElement("th", { scope: "row" }, label), ...cells);
}

export function chartTable(at: ChartUi["at"], name: string, headings: Child[], rows: Child[]) {
  return createElement("div", at("table-wrap"),
    createElement("table", at("table"),
      createElement("thead", null, createElement("tr", null, createElement("th", { scope: "col" }, name), ...headings)),
      createElement("tbody", null, ...rows)));
}

export function plotAxis(scale: Scale, metrics: { compact: boolean; fontPx: number; measure: TextMeasure }, lang: Language, format: ValueFormat | undefined, kind: "bar" | "trend") {
  const { compact, fontPx, measure } = metrics;
  const labels = formatTicks(scale.ticks, scale.step, lang, format ? { format } : {});
  const padLeft = Math.ceil(Math.max(0, ...labels.map(text => measure(text, fontPx, 400)))) + 12;
  /** What is read at a point stands above the uppermost line of a trend, not on it. */
  const padTop = Math.ceil(fontPx * (kind === "trend" ? 1.7 : 0.85)) + 4;
  const plotH = compact ? 156 : 188;
  const yOf = (v: number) => padTop + plotH - ((v - scale.min) / (scale.max - scale.min || 1)) * plotH;
  const tickStyle = (axis: "x" | "y") => ({
    fill: "var(--orbit-soft)", class: `orbit-${kind}-chart-tick`, "data-axis": kind === "trend" ? axis : undefined,
  });
  return {
    padLeft, padTop, plotH, yOf,
    grid(plotW: number) {
      return scale.ticks.map((tick, i) => {
        const y = round1(yOf(tick));
        return createElement("g", { key: `y-${tick}` },
          createElement("line", { x1: padLeft, x2: padLeft + plotW, y1: y, y2: y, stroke: tick === 0 ? "var(--orbit-edge)" : "var(--orbit-line)", "stroke-width": 1 }),
          createElement("text", { x: padLeft - 8, y, "text-anchor": "end", "dominant-baseline": "central", ...tickStyle("y") }, labels[i]));
      });
    },
    ticks(text: readonly string[], xOf: (i: number) => number, width: number, y: number, key: (i: number) => string) {
      return pickXTicks(text, xOf, { minX: 2, maxX: width - 2, minGap: 10, edgeAnchors: kind === "trend" }, measure, fontPx)
        .map(tick => createElement("text", { key: `x-${key(tick.index)}`, x: tick.x, y, "text-anchor": tick.anchor, ...tickStyle("x") }, tick.text));
    },
  };
}

/** `led` is given where the sign for the table stands outside of the chart, such as in the line above a page. */
export function chartFrame(ui: ChartUi, initialWidth: number, led: () => State<boolean> | undefined = () => undefined) {
  const root = createRef<HTMLElement>();
  const width = state(initialWidth);
  const font = state(readChartFont(null));
  const own = state(false), table = () => led() ?? own;
  let watching: Element | null = null;
  let stopSize: (() => void) | undefined;

  const syncFont = (el: Element) => {
    const next = readChartFont(el), cur = font.peek();
    if (Math.abs(next.px - cur.px) > 0.05 || next.family !== cur.family) font.value = next;
  };

  ui.drawn(() => {
    const el = root.current;
    if (el) syncFont(el);
    if (el === watching) return;
    stopSize?.();
    watching = el;
    if (!el) return;
    const measured = Math.round(el.getBoundingClientRect().width);
    if (measured > 0) width.value = measured;
    stopSize = ui.life.size(el, size => {
      syncFont(el);
      const next = Math.round(size.width);
      if (next > 0 && Math.abs(next - width.peek()) > 2) width.value = next;
    });
  });

  return {
    root,
    get table() { return table().value; },
    metrics() {
      const boxW = Math.max(160, Math.min(width.value, 960));
      const current = font.value;
      return { boxW, compact: boxW < 440, fontPx: current.px, measure: createTextMeasurer(root.current, current) };
    },
    section(panel: Panel, asTable: () => Child, plot: () => Child) {
      const { title, caption, loading, hasData, frozen, error, tools, showTools = hasData, keepEmptyPlot } = panel, outside = led() !== undefined, asked = table();
      const empty = !loading && !error && !hasData;
      const header = createElement("header", ui.at("head"),
        createElement("div", ui.at("titles"),
          createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)), caption),
        !frozen && !loading && showTools && (!outside || tools) && createElement("div", ui.at("tools"), tools,
          !outside && createElement(UnfoldingAction, {
            icon: "table-2",
            label: ui.words(asked.value ? "asChart" : "asTable"),
            pressed: asked.value,
            onPress: () => { asked.value = !asked.value; },
          })));
      const message = empty && createElement("p", ui.at("empty"), ui.say(panel.empty ?? "empty"));
      return createElement("section", {
        ...ui.at(undefined, { ...panel.states, loading, empty, frozen, led: outside }),
        ref: root, role: "group", "aria-labelledby": ui.id("title"),
      }, header,
      loading ? createElement("div", { ...ui.at("loading"), role: "status" }, ui.say("loading"))
        : error ? createElement("p", { ...ui.at("error"), role: "alert" }, ui.say(error))
        : empty && !keepEmptyPlot ? message
        : asked.value && !frozen ? asTable()
        : keepEmptyPlot ? [plot(), message] : plot());
    },
  };
}
