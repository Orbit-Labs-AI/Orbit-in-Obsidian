import { createElement } from "preact";
import { ChartCursor } from "../../chart-cursor.ts";
import { chartFrame, chartRow, chartTable, numberCell, numberHeading, plotAxis } from "../../chart-frame.ts";
import {
  chartMark,
  chartWords,
  plotHit,
  clamp,
  valueFormatter,
  limitSeries,
  markerPath,
  niceScale,
  round1,
  stackLabels,
  toneVar,
  type ChartTone,
  type ValueFormat,
} from "../../charts.ts";
import { component, state, type State } from "../../component.ts";
import { s } from "../../schema.ts";
import { inLanguage, type Words } from "../../words.ts";

export type TrendPoint = {
  readonly key: string;
  readonly label: Words;
  readonly short?: Words;
  readonly running?: boolean;
};

export type TrendSeries = {
  readonly id: string;
  readonly name: Words;
  readonly values: readonly (number | null)[];
  readonly tone?: ChartTone;
};

const SPARK_W = 96, SPARK_H = 26;
const WORDS = {
  ...chartWords,
  asChart: ["查看趋势图", "View as chart"],
  date: ["时间", "Date"],
  latest: ["最新", "Latest"],
} as const satisfies Record<string, Words>;

type Coords = readonly (readonly [number, number] | null)[];

function isolated(coords: Coords, points: readonly TrendPoint[], i: number) {
  return points[i]?.running || ((!coords[i - 1] || points[i - 1]?.running) && (!coords[i + 1] || points[i + 1]?.running));
}

function buildPath(coords: Coords, points: readonly TrendPoint[]): string {
  let d = "", open = false;
  for (const [index, pt] of coords.entries()) {
    if (!pt || points[index]?.running) { open = false; continue; }
    d += `${open ? "L" : "M"}${round1(pt[0])} ${round1(pt[1])}`;
    open = true;
  }
  return d;
}

export const TrendChart = component({
  id: "trend-chart",
  name: ["趋势图", "Trend chart"],
  purpose: ["展示数值随时间的变化，标题说出结论，线条末端直接标名，也支持行内迷你趋势线。", "Shows values over time with the finding in the title, direct labels at line ends, and an inline sparkline form."],
  props: {
    title: s.words(),
    unit: s.optional(s.words()),
    format: s.optional(s.own<ValueFormat>()),
    points: s.list(s.own<TrendPoint>()),
    series: s.list(s.own<TrendSeries>()),
    variant: s.preset(s.choice("line", "sparkline"), "line"),
    selected: s.optional(s.text()),
    fromZero: s.preset(s.flag(), true),
    loading: s.preset(s.flag(), false),
    frozen: s.preset(s.flag(), false),
    empty: s.optional(s.words()),
    /** Whether the table stands there, where the sign for it is outside of the chart. */
    table: s.optional(s.own<State<boolean>>()),
    onPick: s.optional(s.act<[index: number, point: TrendPoint]>()),
  },
  words: WORDS,
  role: "group",
  keys: [
    { press: "ArrowLeft", does: ["查看上一个时间点", "Inspect previous point"] },
    { press: "ArrowRight", does: ["查看下一个时间点", "Inspect next point"] },
    { press: "Home", does: ["跳到第一个点", "Jump to first point"] },
    { press: "End", does: ["跳到最后一个点", "Jump to last point"] },
    { press: "Enter", does: ["打开该时间点明细", "Open details for this point"] },
  ],
  states: {
    rest: ["单条趋势线", "Single trend line"],
    multi: ["多条曲线对比", "Multiple series"],
    sparkline: ["行内迷你趋势线", "Inline sparkline"],
    single: ["单个数据点", "Single data point"],
    extreme: ["极大值与缺失点", "Very large value and gap"],
    empty: ["没有数据", "No data"],
    loading: ["加载中", "Loading"],
    frozen: ["静态导出", "Static export"],
  },
}, ui => {
  const frame = chartFrame(ui, 520, () => ui.props.value.table);
  const cursor = new ChartCursor();
  const highlight = state<string | null>(null);

  return ({ title, unit, format, points, series, variant, selected, fromZero, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const items = limitSeries(series, 4);
    const n = points.length;
    const flat: number[] = [];
    for (const sItem of items) {
      for (let i = 0; i < n; i += 1) {
        const v = sItem.values[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) flat.push(v);
      }
    }
    const hasData = n > 0 && flat.length > 0;
    const idx = cursor.index(n);
    const selectedIdx = selected ? points.findIndex(pt => pt.key === selected) : -1;
    const controls = (hit: (el: Element, clientX: number) => number) => cursor.controls({
      items: points, frozen, hit,
      start: () => selectedIdx >= 0 ? selectedIdx : n - 1,
      pick: (point, index) => onPick?.(index, point),
    });
    const fmtVal = valueFormatter(lang, format);

    if (variant === "sparkline") {
      const sparkVals = items[0]?.values.slice(0, n) ?? [];
      const numeric = sparkVals.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
      const scale = niceScale(numeric.length ? Math.min(...numeric) : 0, numeric.length ? Math.max(...numeric) : 1, { count: 2, fromZero });
      const pad = 4, spanX = SPARK_W - pad * 2, spanY = SPARK_H - pad * 2;
      const xOf = (i: number) => n <= 1 ? SPARK_W / 2 : pad + (i * spanX) / (n - 1);
      const yOf = (v: number) => pad + spanY - ((v - scale.min) / (scale.max - scale.min || 1)) * spanY;
      const coords = sparkVals.map((v, i) => v === null || v === undefined || !Number.isFinite(v) ? null : [xOf(i), yOf(v)] as const);
      const lastIdx = coords.reduce((acc, c, i) => c ? i : acc, -1);
      const shownIdx = idx ?? (selectedIdx >= 0 ? selectedIdx : (lastIdx >= 0 ? lastIdx : null));
      const tone = toneVar(items[0]?.tone ?? "ink");
      const activeVal = shownIdx !== null ? sparkVals[shownIdx] : null;
      const activePoint = shownIdx !== null ? points[shownIdx] : null;
      const sparkHit = (el: Element, clientX: number) => {
        const box = el.getBoundingClientRect();
        const ratio = box.width > 0 ? clamp((clientX - box.left - pad) / Math.max(1, box.width - pad * 2), 0, 1) : 0;
        return n <= 1 ? 0 : Math.round(ratio * (n - 1));
      };
      return createElement("span", {
        ...ui.at(undefined, { variant: "sparkline", frozen }),
        ref: frame.root,
        role: "group",
        "aria-labelledby": ui.id("title"),
      },
        createElement("span", { ...ui.at("unseen", { unseen: true }), id: ui.id("title") }, ui.say(title)),
        hasData
          ? createElement("span", {
              ...ui.at("spark-plot"),
              role: "img",
              "aria-labelledby": ui.id("title"),
              ...controls(sparkHit),
            },
            createElement("svg", {
              ...ui.at("svg"),
              viewBox: `0 0 ${SPARK_W} ${SPARK_H}`,
              width: SPARK_W,
              height: SPARK_H,
              "aria-hidden": "true",
            },
              n > 1 && createElement("path", { d: buildPath(coords, points), fill: "none", stroke: tone, "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" }),
              ...coords.map((xy, i) => xy && (i === shownIdx || isolated(coords, points, i)) && createElement("circle", {
                key: i, cx: round1(xy[0]), cy: round1(xy[1]), r: 3,
                fill: points[i]?.running ? "var(--orbit-ground)" : tone, stroke: points[i]?.running ? tone : undefined,
              }))))
          : createElement("span", ui.at("spark-empty"), "—"),
        activePoint && createElement("span", { ...ui.at("spark-readout"), "aria-live": "polite" },
          `${inLanguage(activePoint.short ?? activePoint.label, lang)} ${fmtVal(activeVal)}${unit ? ` ${ui.say(unit)}` : ""}`));
    }

    const metrics = frame.metrics(), { boxW, compact, fontPx, measure } = metrics;
    const scale = hasData ? niceScale(Math.min(...flat), Math.max(...flat), { count: 4, fromZero }) : { min: 0, max: 1, step: 1, ticks: [0, 1] };
    const axis = plotAxis(scale, metrics, lang, format, "trend");
    const { padLeft, padTop, plotH, yOf } = axis;
    const padBottom = Math.ceil(fontPx * 1.55) + 8;

    const endMeta = items.map((sItem, sIdx) => {
      let lastI = -1;
      for (let i = n - 1; i >= 0; i -= 1) {
        const v = sItem.values[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) { lastI = i; break; }
      }
      if (lastI < 0) return null;
      const value = sItem.values[lastI]!;
      const text = items.length > 1 ? `${inLanguage(sItem.name, lang)} ${fmtVal(value, true)}` : fmtVal(value, true);
      return { id: sItem.id, sIdx, lastI, value, text, width: measure(text, fontPx, 600) };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    const maxEndW = Math.max(0, ...endMeta.map(m => m.width));
    const minPlotForEnd = Math.max(180, Math.round(boxW * 0.52));
    const placeEndLabels = !compact && hasData && endMeta.length > 0 && (padLeft + minPlotForEnd + Math.ceil(maxEndW) + 16 <= boxW);
    const endRoom = placeEndLabels ? Math.ceil(maxEndW) + 16 : 12;
    const plotW = Math.max(96, boxW - padLeft - endRoom);
    const svgH = padTop + plotH + padBottom;

    const xOf = (i: number) => n <= 1 ? padLeft + plotW / 2 : padLeft + (i * plotW) / (n - 1);

    const seriesCoords = items.map(sItem => Array.from({ length: n }, (_, i) => {
      const v = sItem.values[i];
      return v !== null && v !== undefined && Number.isFinite(v) ? [xOf(i), yOf(v)] as const : null;
    }));

    const endTargets = endMeta.map(m => ({ ...m, y: seriesCoords[m.sIdx]![m.lastI]![1] }));
    const placedEnds = stackLabels(
      endTargets.map(t => ({ id: t.id, y: t.y })),
      padTop + Math.ceil(fontPx * 0.5),
      padTop + plotH - Math.ceil(fontPx * 0.5),
      Math.ceil(fontPx * 1.35),
    );
    const endMap = new Map(placedEnds.map(p => [p.id, p.y]));

    const rawXLabels = points.map(pt => inLanguage(compact ? (pt.short ?? pt.label) : pt.label, lang));
    const xTickY = round1(padTop + plotH + Math.ceil(fontPx * 1.15) + 4);

    const showLegendAbove = hasData && !placeEndLabels && !compact && endMeta.length > 0;
    const showReadout = idx !== null || (compact && hasData);
    const focusIdx = idx ?? (compact && hasData ? (selectedIdx >= 0 ? selectedIdx : n - 1) : null);
    const focusPoint = showReadout && focusIdx !== null ? points[focusIdx] : null;

    const hitIndex = plotHit(boxW, padLeft, x =>
      n <= 1 ? 0 : Math.round(clamp(x / Math.max(1, plotW), 0, 1) * (n - 1)));
    const dim = (id: string) => highlight.value !== null && highlight.value !== id;
    const hover = (id: string) => ({
      onPointerEnter: frozen ? undefined : () => { highlight.value = id; },
      onPointerLeave: frozen ? undefined : () => { highlight.value = null; },
    });
    const seriesLabel = (part: "legend" | "readout", item: typeof items[number], value: number | null | undefined) => {
      const { id, tone, shape, name } = item;
      const legend = part === "legend";
      return createElement("span", {
        key: id,
        ...ui.at(`${part}-item`, { tone: legend ? undefined : tone, dim: dim(id) }),
        ...hover(id),
      },
        createElement("i", { ...chartMark(ui.at("swatch", { tone, shape })), "aria-hidden": "true" }),
        (legend || items.length > 1) && createElement("span", ui.at(`${part}-name`), inLanguage(name, lang)),
        createElement("strong", ui.at(`${part}-val`), fmtVal(value, legend), !legend && unit ? ` ${ui.say(unit)}` : ""));
    };

    const renderTable = () => chartTable(ui.at, ui.say("date"),
      items.map(item => numberHeading(inLanguage(item.name, lang) + (unit ? ` (${ui.say(unit)})` : ""), item.id)),
      points.map((pt, i) => chartRow(pt.key, inLanguage(pt.label, lang), i === selectedIdx,
        ...items.map(item => numberCell(fmtVal(item.values[i]), item.id)))));

    return frame.section({
      title, loading, hasData, frozen, empty, states: { table: frame.table },
      caption: unit && !ui.say(title).trimEnd().endsWith(ui.say(unit)) && createElement("p", ui.at("unit"), ui.say(unit)),
    }, renderTable, () => [
      showLegendAbove && createElement("div", ui.at("legend"),
        ...endMeta.map(m => seriesLabel("legend", items[m.sIdx]!, m.value))),
      !frozen && createElement("div", { ...ui.at("readout", { active: idx !== null }), style: { paddingInlineStart: `${padLeft}px` }, "aria-live": "polite" },
        focusPoint && createElement("span", ui.at("readout-date"),
          idx === null ? `${ui.say("latest")} · ${inLanguage(focusPoint.label, lang)}` : inLanguage(focusPoint.label, lang)),
        ...(focusPoint ? items.map(item => seriesLabel("readout", item, focusIdx !== null ? item.values[focusIdx] : null)) : [])),
      createElement("div", {
        ...ui.at("plot"),
        role: "img",
        "aria-labelledby": ui.id("title"),
        ...controls(hitIndex),
      },
        createElement("svg", {
          ...ui.at("svg"),
          viewBox: `0 0 ${boxW} ${svgH}`,
          "aria-hidden": "true",
        },
          ...axis.grid(plotW),
          ...axis.ticks(rawXLabels, xOf, boxW, xTickY, i => points[i]!.key),
          selectedIdx >= 0 && createElement("line", {
            x1: round1(xOf(selectedIdx)),
            x2: round1(xOf(selectedIdx)),
            y1: padTop,
            y2: padTop + plotH,
            stroke: "var(--orbit-here)",
            "stroke-width": 1.5,
            "stroke-dasharray": "4 3",
            class: "orbit-trend-chart-selected-line",
          }),
          idx !== null && createElement("line", {
            x1: round1(xOf(idx)),
            x2: round1(xOf(idx)),
            y1: padTop,
            y2: padTop + plotH,
            stroke: "var(--orbit-edge)",
            "stroke-width": 1,
          }),
          ...items.map((sItem, sIdx) => {
            const coords = seriesCoords[sIdx]!;
            const color = toneVar(sItem.tone);
            const opacity = dim(sItem.id) ? 0.3 : 1;
            const showDots = n <= 8;
            return createElement("g", { key: sItem.id, opacity },
              n > 1 && createElement("path", {
                d: buildPath(coords, points),
                fill: "none",
                stroke: color,
                "stroke-width": 2,
                "stroke-dasharray": sItem.dash || undefined,
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
              }),
              ...coords.map((pt, pIdx) => {
                if (!pt) return null;
                const running = points[pIdx]?.running;
                const alone = isolated(coords, points, pIdx);
                const isFocus = idx === pIdx;
                const isSel = selectedIdx === pIdx;
                if (!showDots && !alone && !isFocus && !isSel) return null;
                return createElement("path", {
                  key: `p-${pIdx}`,
                  d: markerPath(sItem.shape, pt[0], pt[1], isFocus || isSel ? 4.4 : alone ? 4 : 2.8),
                  fill: running ? "var(--orbit-ground)" : color,
                  stroke: running ? color : isSel ? "var(--orbit-ground)" : undefined,
                  "stroke-width": running || isSel ? 1.5 : undefined,
                });
              }));
          }),
          placeEndLabels && endTargets.map(target => {
            const sItem = items[target.sIdx]!;
            const labelY = round1(endMap.get(target.id) ?? target.y);
            const color = toneVar(sItem.tone);
            return createElement("g", {
              key: `end-${sItem.id}`,
              opacity: dim(sItem.id) ? 0.35 : 1,
              ...hover(sItem.id),
            },
              createElement("text", {
                x: round1(padLeft + plotW + 8),
                y: labelY,
                "dominant-baseline": "central",
                fill: color,
                "font-weight": 600,
                class: "orbit-trend-chart-end",
              }, target.text));
          }))),
    ]);
  };
});
