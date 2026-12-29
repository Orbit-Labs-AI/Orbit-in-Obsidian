import { createElement } from "preact";
import { ChartCursor } from "../../chart-cursor.ts";
import { binDateBars, type BarItem } from "../../chart-dates.ts";
import { chartFrame, chartRow, chartTable, numberCell, numberHeading, plotAxis } from "../../chart-frame.ts";
import {
  clamp,
  valueFormatter,
  niceScale,
  round1,
  SERIES_TONES,
  toneVar,
  wrapText,
  type ChartTone,
  type ValueFormat,
} from "../../charts.ts";
import { component, state, type Child } from "../../component.ts";
import { composing } from "../../layers.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";

export type { BarItem, BarPart } from "../../chart-dates.ts";

const PAD_RIGHT = 12;
const WORDS = {
  empty: ["这一时间段没有数据", "No data in this period"],
  loading: ["正在载入统计图…", "Loading chart…"],
  asTable: ["查看数据表", "View as table"],
  asChart: ["查看柱形图", "View as chart"],
  category: ["项目", "Category"],
  value: ["数值", "Value"],
  total: ["合计", "Total"],
  share: ["占比", "Share"],
  showAll: ["展开全部 {count} 项", "Show all {count}"],
  showLess: ["只看前 {count} 项", "Show top {count}"],
  weekly: ["按周汇总", "Weekly"],
  monthly: ["按月汇总", "Monthly"],
} as const satisfies Record<string, Words>;

type PartDef = { readonly id: string; readonly name: Words; readonly tone: ChartTone };

function collectPartDefs(items: readonly BarItem[]): readonly PartDef[] {
  const seen = new Map<string, PartDef>();
  for (const item of items) {
    if (!item.parts) continue;
    for (const p of item.parts) {
      if (!seen.has(p.id)) {
        seen.set(p.id, { id: p.id, name: p.name, tone: p.tone ?? SERIES_TONES[seen.size % SERIES_TONES.length]! });
      }
    }
  }
  return [...seen.values()];
}

function itemExtents(item: BarItem): { readonly pos: number; readonly neg: number } {
  if (item.parts && item.parts.length > 0) {
    let pos = 0, neg = 0;
    for (const p of item.parts) {
      if (p.value > 0) pos += p.value;
      else if (p.value < 0) neg += p.value;
    }
    return { pos, neg };
  }
  return { pos: Math.max(0, item.value), neg: Math.min(0, item.value) };
}

function barRange(items: readonly BarItem[]) {
  const extents = items.map(itemExtents);
  const minNeg = Math.min(0, ...extents.map(e => e.neg));
  const maxPos = Math.max(0, ...extents.map(e => e.pos));
  return { minNeg, maxPos };
}

export const BarChart = component({
  id: "bar-chart",
  name: ["柱形图", "Bar chart"],
  purpose: ["以零为起点比较各项数量，支持竖向柱形、堆叠对比与横向排行，替代词云准确比较频次。", "Compares counts from a zero baseline as vertical columns, stacked bars, or horizontal ranked bars."],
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
    stacked: ["按来源堆叠对比", "Stacked columns by source"],
    single: ["单项、零值与极大值", "Single, zero, and very large values"],
    empty: ["没有数据", "No data"],
    loading: ["加载中", "Loading"],
    frozen: ["静态导出", "Static export"],
  },
}, ui => {
  const frame = chartFrame(ui, 520);
  const cursor = new ChartCursor();
  const expanded = state(false);

  const onRowKey = (event: KeyboardEvent, index: number, visibleCount: number) => {
    if (composing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | null = null;
    if (event.key === "ArrowUp") next = clamp(index - 1, 0, visibleCount - 1);
    else if (event.key === "ArrowDown") next = clamp(index + 1, 0, visibleCount - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = visibleCount - 1;
    else return;
    event.preventDefault();
    cursor.move(next);
    const items = frame.root.current?.querySelectorAll<HTMLElement>("[data-bar-row]");
    items?.[next]?.focus();
  };

  return ({ title, unit, format, bars, orientation, selected, limit, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const fmtVal = valueFormatter(lang, format);

    const clean: readonly BarItem[] = bars.map(item => {
      const parts = item.parts?.map(p => ({ ...p, value: Number.isFinite(p.value) ? p.value : 0 }));
      const rawVal = Number.isFinite(item.value) ? item.value : (parts ? parts.reduce((sum, p) => sum + p.value, 0) : 0);
      return { ...item, value: rawVal, ...(parts ? { parts } : {}) };
    });

    const partDefs = collectPartDefs(clean);
    const toneByPart = new Map(partDefs.map(d => [d.id, d.tone]));
    const isStacked = partDefs.length > 0;
    const hasNeg = clean.some(item => item.value < 0 || (item.parts?.some(p => p.value < 0) ?? false));
    const total = clean.reduce((sum, item) => sum + item.value, 0);
    const hasData = clean.length > 0 && clean.some(item => item.value !== 0 || (item.parts?.some(p => p.value !== 0) ?? false));
    const hasShare = !hasNeg && clean.some(item => item.share !== undefined);

    const shareText = (item: BarItem, sum = total): string | null => {
      if (hasNeg) return null;
      const ratio = item.share !== undefined ? item.share : sum > 0 ? item.value / sum : null;
      if (ratio === null || !Number.isFinite(ratio)) return null;
      return `${Math.round(ratio * 100)}%`;
    };

    const renderLegend = () => isStacked && createElement("div", ui.at("legend"),
      ...partDefs.map(def => createElement("span", { key: def.id, ...ui.at("legend-item") },
        createElement("i", { ...ui.at("swatch", { tone: def.tone }), "aria-hidden": "true" }),
        createElement("span", ui.at("legend-name"), inLanguage(def.name, lang)))));

    const renderTable = () => {
      const shares = !hasNeg && (hasShare || total > 0);
      const value = unit ? ui.say(unit) : ui.say("value");
      const sum = unit ? `${ui.say("total")} (${value})` : ui.say("total");
      return chartTable(ui.at, ui.say("category"), [
        ...partDefs.map(def => numberHeading(inLanguage(def.name, lang), def.id)),
        numberHeading(isStacked ? sum : value),
        shares && numberHeading(ui.say("share")),
      ], clean.map(item => chartRow(item.id, inLanguage(item.label, lang), selected === item.id,
        ...partDefs.map(def => numberCell(fmtVal(item.parts?.find(p => p.id === def.id)?.value ?? 0), def.id)),
        numberCell(fmtVal(item.value)),
        shares && numberCell(shareText(item) ?? "—"))));
    };

    let groupedBy: "week" | "month" | null = null;
    let verticalBlock: Child = null;

    if (orientation === "vertical" && hasData && !loading && !(frame.table && !frozen)) {
      const metrics = frame.metrics(), { boxW, compact, fontPx, measure } = metrics;
      const axisFor = (items: readonly BarItem[]) => {
        const { minNeg, maxPos } = barRange(items);
        return plotAxis(niceScale(minNeg, maxPos, { count: 4, fromZero: true }), metrics, lang, format, "bar");
      };
      const initialAxis = axisFor(clean);
      const prelimPlotW = Math.max(96, boxW - initialAxis.padLeft - PAD_RIGHT);

      let plotted: readonly BarItem[] = clean;
      if (prelimPlotW / Math.max(1, clean.length) < 3) {
        const weekly = binDateBars(clean, "week");
        if (weekly) {
          if (prelimPlotW / Math.max(1, weekly.length) < 3) {
            const monthly = binDateBars(clean, "month");
            if (monthly) { plotted = monthly; groupedBy = "month"; }
            else { plotted = weekly; groupedBy = "week"; }
          } else {
            plotted = weekly;
            groupedBy = "week";
          }
        }
      }

      const n = plotted.length;
      const axis = plotted === clean ? initialAxis : axisFor(plotted);
      const { padLeft, padTop, plotH, yOf } = axis;
      const basePlotW = Math.max(96, boxW - padLeft - PAD_RIGHT);
      const needsScroll = basePlotW / Math.max(1, n) < 1.4;
      const svgW = needsScroll ? Math.ceil(padLeft + PAD_RIGHT + n * 1.6) : boxW;
      const plotW = Math.max(96, svgW - padLeft - PAD_RIGHT);
      const band = plotW / Math.max(1, n);
      const barW = band >= 6
        ? clamp(band * 0.64, 3, 36)
        : band >= 2
          ? Math.max(1, round1(band - Math.max(0.8, band * 0.28)))
          : Math.max(1, round1(band * 0.7));
      const xCenter = (i: number) => padLeft + band * (i + 0.5);
      const yZero = round1(yOf(0));

      const rawXLabels = plotted.map(item => inLanguage(compact ? (item.short ?? item.label) : item.label, lang));
      const useWrappedCols = n <= 12 && band >= 46;
      const wrappedCols = useWrappedCols
        ? plotted.map((item, i) => {
            const cx = xCenter(i);
            const edgeHalf = Math.min(cx - 2, svgW - 2 - cx);
            const slotW = Math.max(24, Math.min(band - 8, edgeHalf * 2));
            return { id: item.id, x: round1(cx), lines: wrapText(measure, rawXLabels[i]!, slotW, 2, fontPx, 400), full: inLanguage(item.label, lang) };
          })
        : null;
      const maxLabelLines = wrappedCols ? Math.max(1, ...wrappedCols.map(c => c.lines.length)) : 1;
      const lineStep = Math.ceil(fontPx * 1.25);
      const padBottom = maxLabelLines * lineStep + 12;
      const svgH = padTop + plotH + padBottom;
      const firstTickY = round1(padTop + plotH + Math.ceil(fontPx * 1.05) + 4);

      const idx = cursor.index(n);
      const shownItem = idx !== null ? plotted[idx] : null;
      const plottedTotal = plotted.reduce((sum, item) => sum + item.value, 0);

      const hitIndex = (el: Element, clientX: number): number => {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        const localX = ((clientX - rect.left) / rect.width) * svgW;
        return clamp(Math.floor((localX - padLeft) / Math.max(0.5, band)), 0, n - 1);
      };

      const shownShare = shownItem && shareText(shownItem, plottedTotal);

      verticalBlock = [
        renderLegend(),
        ...(!frozen ? [createElement("div", { ...ui.at("readout", { active: idx !== null }), "aria-live": "polite" },
          shownItem && createElement("span", ui.at("readout-name"), inLanguage(shownItem.label, lang)),
          shownItem && createElement("strong", ui.at("readout-val"),
            fmtVal(shownItem.value),
            unit ? ` ${ui.say(unit)}` : "",
            shownShare ? ` (${shownShare})` : ""),
          ...(shownItem?.parts?.length ? shownItem.parts.map(p => createElement("span", { key: p.id, ...ui.at("readout-part") },
            createElement("i", { ...ui.at("swatch", { tone: p.tone ?? toneByPart.get(p.id) ?? "ink" }), "aria-hidden": "true" }),
            createElement("span", null, inLanguage(p.name, lang)),
            createElement("strong", null, fmtVal(p.value)))) : []))] : []),
        createElement("div", {
          ...ui.at("plot", { scroll: needsScroll }),
          role: "img",
          "aria-labelledby": ui.id("title"),
          ...cursor.controls({
            items: plotted, frozen, hit: hitIndex, pick: onPick,
            start: () => selected ? Math.max(0, plotted.findIndex(item => item.id === selected)) : 0,
          }),
        },
        createElement("svg", {
          ...ui.at("svg"),
          viewBox: `0 0 ${svgW} ${svgH}`,
          style: needsScroll ? { inlineSize: `${svgW}px` } : undefined,
          "aria-hidden": "true",
        },
          ...axis.grid(plotW),
          ...plotted.map((item, i) => {
            const x = round1(xCenter(i) - barW / 2);
            const isSel = selected === item.id || idx === i;
            const dimmed = idx !== null && idx !== i && selected !== item.id;
            const opacity = dimmed ? 0.5 : 1;
            const rx = barW >= 4 ? 2 : 0;
            if (item.parts && item.parts.length > 0) {
              let posAcc = 0, negAcc = 0;
              const segs = item.parts.map(p => {
                if (p.value === 0) return null;
                const fillTone = toneVar(p.tone ?? toneByPart.get(p.id) ?? "ink");
                const positive = p.value > 0;
                const start = positive ? posAcc : negAcc;
                if (positive) posAcc += p.value;
                else negAcc += p.value;
                const base = round1(yOf(start));
                const height = Math.max(1, round1(Math.abs(base - round1(yOf(start + p.value)))));
                return createElement("rect", { key: p.id, x, y: positive ? round1(base - height) : base, width: round1(barW), height, fill: fillTone });
              });
              return createElement("g", { key: item.id, opacity }, ...segs);
            }
            if (item.value === 0) {
              return createElement("rect", { key: item.id, x, y: round1(yZero - 1), width: round1(barW), height: 1, fill: "var(--orbit-edge)", opacity });
            }
            const positive = item.value > 0;
            const height = Math.max(2, round1(Math.abs(yZero - round1(yOf(item.value)))));
            const fill = toneVar(isSel ? "here" : item.tone ?? (positive ? "ink" : "warn"));
            return createElement("rect", { key: item.id, x, y: positive ? round1(yZero - height) : yZero, width: round1(barW), height, rx, fill, opacity });
          }),
          ...(wrappedCols
            ? wrappedCols.map(col => createElement("text", {
                key: `x-${col.id}`,
                x: col.x,
                y: firstTickY,
                "text-anchor": "middle",
                fill: "var(--orbit-soft)",
                class: "orbit-bar-chart-tick",
              },
                ...col.lines.map((line, lIdx) => createElement("tspan", {
                  key: lIdx,
                  x: col.x,
                  dy: lIdx === 0 ? 0 : lineStep,
                }, line))))
            : axis.ticks(rawXLabels, xCenter, svgW, firstTickY, i => plotted[i]!.id)))),
      ];
    }

    const renderHorizontal = () => {
      const shown = !frozen && !expanded.value && clean.length > limit ? clean.slice(0, limit) : clean;
      const { minNeg, maxPos } = barRange(clean);
      const span = Math.max(1e-9, maxPos - minNeg);
      const zeroPct = hasNeg ? (-minNeg / span) * 100 : 0;

      return [
        renderLegend(),
        createElement("ul", { ...ui.at("list"), role: "list" },
          ...shown.map((item, idx) => {
            const isSelected = selected === item.id;
            const tone: ChartTone = isSelected ? "here" : (item.tone ?? (item.value < 0 ? "warn" : "ink"));
            const share = item.share !== undefined ? shareText(item) : null;
            const valueStr = `${fmtVal(item.value)}${unit ? ` ${ui.say(unit)}` : ""}${share ? ` · ${share}` : ""}`;
            const interactive = !frozen && Boolean(onPick);

            const renderTrack = () => {
              if (item.parts && item.parts.length > 0 && !hasNeg) {
                const denom = maxPos > 0 ? maxPos : 1;
                return createElement("span", { ...ui.at("track", { stacked: true }), "aria-hidden": "true" },
                  ...item.parts.filter(p => p.value > 0).map(p => createElement("span", {
                    key: p.id,
                    ...ui.at("seg", { tone: p.tone ?? toneByPart.get(p.id) ?? "ink" }),
                    style: { inlineSize: `${clamp((p.value / denom) * 100, 0.5, 100)}%` },
                  })));
              }
              if (hasNeg) {
                const startPct = item.value >= 0 ? zeroPct : zeroPct - (Math.abs(item.value) / span) * 100;
                const widthPct = item.value === 0 ? 0 : Math.max((Math.abs(item.value) / span) * 100, 1.2);
                return createElement("span", { ...ui.at("track", { signed: true }), "aria-hidden": "true" },
                  createElement("span", { ...ui.at("zero"), style: { insetInlineStart: `${zeroPct}%` } }),
                  widthPct > 0 && createElement("span", {
                    ...ui.at("fill", { tone, signed: true }),
                    style: { insetInlineStart: `${clamp(startPct, 0, 100)}%`, inlineSize: `${clamp(widthPct, 0, 100)}%` },
                  }));
              }
              const denom = maxPos > 0 ? maxPos : 1;
              const pct = clamp((item.value / denom) * 100, 0, 100);
              return createElement("span", { ...ui.at("track"), "aria-hidden": "true" },
                createElement("span", {
                  ...ui.at("fill", { tone, zero: item.value === 0 }),
                  style: { inlineSize: `${item.value > 0 ? Math.max(pct, 1.2) : 0}%` },
                }));
            };

            const content = [
              createElement("span", ui.at("row-head"),
                createElement("span", ui.at("row-label"), inLanguage(item.label, lang)),
                createElement("span", ui.at("row-value"), valueStr)),
              renderTrack(),
            ];
            return createElement("li", { key: item.id, ...ui.at("item", { selected: isSelected }) },
              interactive
                ? createElement("button", {
                    type: "button",
                    ...ui.at("row-btn", { selected: isSelected }),
                    "data-bar-row": "",
                    "aria-pressed": isSelected ? "true" : undefined,
                    onClick: () => onPick?.(item, idx),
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

    const groupWord = groupedBy === "week" ? ui.say("weekly") : groupedBy === "month" ? ui.say("monthly") : null;
    const unitLine = unit && groupWord ? `${ui.say(unit)} · ${groupWord}` : unit ? ui.say(unit) : groupWord;

    return frame.section({
      title, loading, hasData, frozen, empty, states: { orientation, table: frame.table },
      caption: unitLine ? createElement("p", ui.at("unit"), unitLine) : null,
    }, renderTable, () => orientation === "vertical" ? verticalBlock : renderHorizontal());
  };
});
