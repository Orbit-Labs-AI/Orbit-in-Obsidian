import { createElement, createRef } from "preact";
import { clamp, formatValue, niceScale, round1, toneVar, xTickIndices, type ChartTone, type ValueFormat } from "../../charts.ts";
import { component, state } from "../../component.ts";
import { composing } from "../../layers.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type BarPart = {
  readonly id: string;
  readonly name: Words;
  readonly value: number;
  readonly tone?: ChartTone;
};

export type BarItem = {
  readonly id: string;
  readonly label: Words;
  readonly short?: Words;
  readonly value: number;
  readonly share?: number;
  readonly tone?: ChartTone;
  readonly parts?: readonly BarPart[];
  readonly date?: string;
};

const PAD_TOP = 14, PAD_BOTTOM = 28, PAD_LEFT = 46, PAD_RIGHT = 12;
const WORDS = {
  empty: ["这一时间段没有数据", "No data in this period"],
  loading: ["正在载入统计图…", "Loading chart…"],
  asTable: ["查看数据表", "View as table"],
  asChart: ["查看柱形图", "View as chart"],
  category: ["项目", "Category"],
  value: ["数值", "Value"],
  share: ["占比", "Share"],
  showAll: ["展开全部 {count} 项", "Show all {count}"],
  showLess: ["只看前 {count} 项", "Show top {count}"],
} as const satisfies Record<string, Words>;

export const BarChart = component({
  id: "bar-chart",
  name: ["柱形图", "Bar chart"],
  purpose: ["以零为起点比较各项数量，支持竖向柱形与横向排行，替代词云准确比较频次。", "Compares counts from a zero baseline as vertical columns or horizontal ranked bars."],
  props: {
    title: s.words(),
    unit: s.optional(s.words()),
    format: s.optional(s.own<ValueFormat>()),
    bars: s.list(s.own<BarItem>()),
    orientation: s.preset(s.choice("vertical", "horizontal"), "horizontal"),
    selected: s.optional(s.text()),
    limit: s.preset(s.number({ min: 1 }), 8),
    loading: s.preset(s.flag(), false),
    frozen: s.preset(s.flag(), false),
    empty: s.optional(s.words()),
    onPick: s.optional(s.act<[bar: BarItem, index: number]>()),
  },
  words: WORDS,
  role: "group",
  keys: [
    { press: "ArrowLeft", does: ["竖向柱形时查看上一根柱", "Inspect previous column"] },
    { press: "ArrowRight", does: ["竖向柱形时查看下一根柱", "Inspect next column"] },
    { press: "ArrowUp", does: ["横向排行时查看上一项", "Inspect previous bar"] },
    { press: "ArrowDown", does: ["横向排行时查看下一项", "Inspect next bar"] },
    { press: "Home", does: ["跳到第一项", "Jump to first bar"] },
    { press: "End", does: ["跳到最后一项", "Jump to last bar"] },
    { press: "Enter", does: ["按该项筛选或打开明细", "Filter or open details for this bar"] },
  ],
  states: {
    horizontal: ["横向排行与展开", "Horizontal ranked bars"],
    vertical: ["竖向柱形与选中", "Vertical columns with selection"],
    single: ["单项、零值与极大值", "Single, zero, and very large values"],
    empty: ["没有数据", "No data"],
    loading: ["加载中", "Loading"],
    frozen: ["静态导出", "Frozen export"],
  },
}, ui => {
  const root = createRef<HTMLElement>();
  const width = state(520);
  const active = state<number | null>(null);
  const expanded = state(false);
  const tableMode = state(false);
  let watching: Element | null = null;
  let stopSize: (() => void) | null = null;

  ui.drawn(() => {
    const el = root.current;
    if (!el || el === watching) return;
    stopSize?.();
    watching = el;
    const measured = Math.round(el.getBoundingClientRect().width);
    if (measured > 0) width.value = measured;
    stopSize = ui.life.size(el, size => {
      const next = Math.round(size.width);
      if (next > 0 && Math.abs(next - width.peek()) > 2) width.value = next;
    });
  });

  const pickAt = (index: number) => {
    const { bars, onPick } = ui.props.peek();
    const item = bars[index];
    if (item && onPick) onPick(item, index);
  };

  const onColKey = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const { bars, frozen } = ui.props.peek();
    const count = bars.length;
    if (frozen || count === 0) return;
    const cur = active.peek() ?? 0;
    let next: number | null = null;
    if (event.key === "ArrowLeft") next = clamp(cur - 1, 0, count - 1);
    else if (event.key === "ArrowRight") next = clamp(cur + 1, 0, count - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else if (event.key === "Enter") { event.preventDefault(); pickAt(cur); return; }
    else return;
    event.preventDefault();
    active.value = next;
  };

  const onRowKey = (event: KeyboardEvent, index: number, visibleCount: number) => {
    if (composing(event)) return;
    let next: number | null = null;
    if (event.key === "ArrowUp") next = clamp(index - 1, 0, visibleCount - 1);
    else if (event.key === "ArrowDown") next = clamp(index + 1, 0, visibleCount - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = visibleCount - 1;
    else return;
    event.preventDefault();
    active.value = next;
    const items = root.current?.querySelectorAll<HTMLElement>("[data-bar-row]");
    items?.[next]?.focus();
  };

  return ({ title, unit, bars, orientation, selected, limit, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const clean = bars.map(item => ({ ...item, value: Number.isFinite(item.value) ? Math.max(0, item.value) : 0 }));
    const total = clean.reduce((sum, item) => sum + item.value, 0);
    const hasData = clean.length > 0 && total > 0;
    const maxVal = clean.reduce((hi, item) => Math.max(hi, item.value), 0);
    const hasShare = clean.some(item => item.share !== undefined);

    const shareText = (item: BarItem): string | null => {
      const ratio = item.share !== undefined ? item.share : total > 0 ? item.value / total : null;
      if (ratio === null || !Number.isFinite(ratio)) return null;
      return `${Math.round(ratio * 100)}%`;
    };

    const renderTable = () => createElement("table", ui.at("table"),
      createElement("thead", null,
        createElement("tr", null,
          createElement("th", { scope: "col" }, ui.say("category")),
          createElement("th", { scope: "col", "data-num": "" }, unit ? ui.say(unit) : ui.say("value")),
          (hasShare || total > 0) && createElement("th", { scope: "col", "data-num": "" }, ui.say("share")))),
      createElement("tbody", null,
        ...clean.map(item => createElement("tr", { key: item.id },
          createElement("th", { scope: "row" }, inLanguage(item.label, lang)),
          createElement("td", { "data-num": "" }, formatValue(item.value, lang)),
          (hasShare || total > 0) && createElement("td", { "data-num": "" }, shareText(item) ?? "—")))));

    const renderHorizontal = () => {
      const shown = !frozen && !expanded.value && clean.length > limit ? clean.slice(0, limit) : clean;
      const denom = maxVal > 0 ? maxVal : 1;
      return [
        createElement("ul", { ...ui.at("list"), role: "list" },
          ...shown.map((item, idx) => {
            const pct = clamp((item.value / denom) * 100, 0, 100);
            const isSelected = selected === item.id;
            const tone: ChartTone = isSelected ? "here" : (item.tone ?? "ink");
            const share = item.share !== undefined ? shareText(item) : null;
            const valueStr = `${formatValue(item.value, lang)}${unit ? ` ${ui.say(unit)}` : ""}${share ? ` · ${share}` : ""}`;
            const interactive = !frozen && Boolean(onPick);
            const content = [
              createElement("span", ui.at("row-head"),
                createElement("span", ui.at("row-label"), inLanguage(item.label, lang)),
                createElement("span", ui.at("row-value"), valueStr)),
              createElement("span", { ...ui.at("track"), "aria-hidden": "true" },
                createElement("span", {
                  ...ui.at("fill", { tone, zero: item.value === 0 }),
                  style: { inlineSize: `${item.value > 0 ? Math.max(pct, 1.2) : 0}%` },
                })),
            ];
            return createElement("li", { key: item.id, ...ui.at("item", { selected: isSelected }) },
              interactive
                ? createElement("button", {
                    type: "button",
                    ...ui.at("row-btn", { selected: isSelected }),
                    "data-bar-row": "",
                    "aria-pressed": isSelected ? "true" : undefined,
                    onClick: () => pickAt(idx),
                    onKeyDown: (event: KeyboardEvent) => onRowKey(event, idx, shown.length),
                  }, ...content)
                : createElement("div", {
                    ...ui.at("row"),
                    "data-bar-row": "",
                    tabIndex: frozen ? undefined : 0,
                    onKeyDown: frozen ? undefined : (event: KeyboardEvent) => onRowKey(event, idx, shown.length),
                  }, ...content));
          })),
        !frozen && clean.length > limit && createElement("button", {
          type: "button",
          ...ui.at("more"),
          onClick: () => { expanded.value = !expanded.value; },
        }, ui.say(fill(expanded.value ? WORDS.showLess : WORDS.showAll, { count: expanded.value ? limit : clean.length }))),
      ];
    };

    const renderVertical = () => {
      const n = clean.length;
      const boxW = clamp(width.value, 260, 960);
      const compact = boxW < 440;
      const plotW = Math.max(120, boxW - PAD_LEFT - PAD_RIGHT);
      const plotH = compact ? 156 : 188;
      const svgH = PAD_TOP + plotH + PAD_BOTTOM;
      const scale = niceScale(0, maxVal, { count: 4, fromZero: true });
      const band = plotW / Math.max(1, n);
      const barW = clamp(band * 0.62, 6, 36);
      const xCenter = (i: number) => PAD_LEFT + band * (i + 0.5);
      const yOf = (v: number) => PAD_TOP + plotH - (v / (scale.max || 1)) * plotH;
      const ticksX = xTickIndices(n, plotW, compact ? 68 : 96);
      const idx = active.value !== null && active.value < n ? active.value : null;
      const shownItem = idx !== null ? clean[idx] : null;

      const hitIndex = (event: PointerEvent) => {
        const rect = (event.currentTarget as Element).getBoundingClientRect();
        if (rect.width <= 0) return;
        const localX = ((event.clientX - rect.left) / rect.width) * boxW;
        active.value = clamp(Math.floor((localX - PAD_LEFT) / Math.max(1, band)), 0, n - 1);
      };

      return [
        !frozen && createElement("div", { ...ui.at("readout", { active: idx !== null }), "aria-live": "polite" },
          shownItem && createElement("span", ui.at("readout-name"), inLanguage(shownItem.label, lang)),
          shownItem && createElement("strong", ui.at("readout-val"),
            formatValue(shownItem.value, lang),
            unit ? ` ${ui.say(unit)}` : "",
            total > 0 ? ` (${shareText(shownItem)})` : "")),
        createElement("div", {
          ...ui.at("plot"),
          role: "img",
          tabIndex: frozen ? undefined : 0,
          "aria-labelledby": ui.id("title"),
          onKeyDown: onColKey,
          onPointerMove: frozen ? undefined : hitIndex,
          onPointerDown: frozen ? undefined : hitIndex,
          onPointerLeave: frozen ? undefined : () => { active.value = null; },
          onBlur: frozen ? undefined : () => { active.value = null; },
          onClick: () => { if (!frozen && onPick && active.peek() !== null) pickAt(active.peek()!); },
        },
        createElement("svg", { ...ui.at("svg"), viewBox: `0 0 ${boxW} ${svgH}`, "aria-hidden": "true" },
          ...scale.ticks.map(tick => {
            const y = round1(yOf(tick));
            return createElement("g", { key: `y-${tick}` },
              createElement("line", { x1: PAD_LEFT, x2: PAD_LEFT + plotW, y1: y, y2: y, stroke: tick === 0 ? "var(--orbit-edge)" : "var(--orbit-line)", "stroke-width": 1 }),
              createElement("text", { x: PAD_LEFT - 8, y: y + 4, "text-anchor": "end", fill: "var(--orbit-soft)", "font-size": 12, class: "orbit-bar-chart-tick" },
                formatValue(tick, lang, { compact: true })));
          }),
          ...clean.map((item, i) => {
            const x = round1(xCenter(i) - barW / 2);
            const h = item.value > 0 ? Math.max(2, round1(PAD_TOP + plotH - yOf(item.value))) : 1;
            const y = round1(PAD_TOP + plotH - h);
            const isSel = selected === item.id || idx === i;
            const fillTone = toneVar(isSel ? "here" : (item.tone ?? "ink"));
            return createElement("rect", {
              key: item.id,
              x,
              y,
              width: round1(barW),
              height: h,
              rx: item.value > 0 ? 2 : 0,
              fill: item.value > 0 ? fillTone : "var(--orbit-edge)",
              opacity: idx !== null && idx !== i && selected !== item.id ? 0.55 : 1,
            });
          }),
          ...ticksX.map(i => {
            const item = clean[i]!;
            return createElement("text", {
              key: `x-${item.id}`,
              x: round1(xCenter(i)),
              y: PAD_TOP + plotH + 18,
              "text-anchor": "middle",
              fill: "var(--orbit-soft)",
              "font-size": 12,
              class: "orbit-bar-chart-tick",
            }, inLanguage(compact ? (item.short ?? item.label) : item.label, lang));
          }))),
      ];
    };

    return createElement("section", {
      ...ui.at(undefined, { orientation, loading, empty: !loading && !hasData, frozen, table: tableMode.value }),
      ref: root,
      role: "group",
      "aria-labelledby": ui.id("title"),
    },
      createElement("header", ui.at("head"),
        createElement("div", ui.at("titles"),
          createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
          unit && createElement("p", ui.at("unit"), ui.say(unit))),
        !frozen && !loading && hasData && createElement("div", ui.at("tools"),
          createElement(UnfoldingAction, {
            icon: "table-2",
            label: tableMode.value ? WORDS.asChart : WORDS.asTable,
            pressed: tableMode.value,
            onPress: () => { tableMode.value = !tableMode.value; },
          }))),
      loading
        ? createElement("div", { ...ui.at("loading"), role: "status" }, ui.say("loading"))
        : !hasData
          ? createElement("p", ui.at("empty"), ui.say(empty ?? WORDS.empty))
          : tableMode.value && !frozen
            ? renderTable()
            : orientation === "vertical"
              ? renderVertical()
              : renderHorizontal());
  };
});
