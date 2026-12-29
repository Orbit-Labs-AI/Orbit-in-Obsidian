import { createElement, createRef } from "preact";
import { createTextMeasurer, readChartFont } from "./charts.ts";
import { state, type Child, type Ui } from "./component.ts";
import { UnfoldingAction } from "./parts/unfolding-action/unfolding-action.ts";
import type { Words } from "./words.ts";

type ChartUi = Pick<Ui<{}, Record<"asChart" | "asTable", Words>>, "life" | "drawn" | "at" | "id" | "say" | "words">;

export function chartFrame(ui: ChartUi, initialWidth: number) {
  const root = createRef<HTMLElement>();
  const width = state(initialWidth);
  const font = state(readChartFont(null));
  const table = state(false);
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
    get table() { return table.value; },
    metrics() {
      const boxW = Math.max(160, Math.min(width.value, 960));
      const current = font.value;
      return { boxW, compact: boxW < 440, fontPx: current.px, measure: createTextMeasurer(root.current, current) };
    },
    header(title: Words, caption: Child, showTools: boolean, tools?: Child) {
      return createElement("header", ui.at("head"),
        createElement("div", ui.at("titles"),
          createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)), caption),
        showTools && createElement("div", ui.at("tools"), tools,
          createElement(UnfoldingAction, {
            icon: "table-2",
            label: ui.words(table.value ? "asChart" : "asTable"),
            pressed: table.value,
            onPress: () => { table.value = !table.value; },
          })));
    },
  };
}
