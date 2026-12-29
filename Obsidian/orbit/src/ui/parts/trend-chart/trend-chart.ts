import { createElement, createRef } from "preact";
import {
  clamp,
  createTextMeasurer,
  formatTicks,
  formatValue,
  limitSeries,
  markerPath,
  niceScale,
  pickXTicks,
  readChartFont,
  round1,
  stackLabels,
  toneVar,
  type ChartFont,
  type ChartTone,
  type ValueFormat,
} from "../../charts.ts";
import { component, state } from "../../component.ts";
import { composing } from "../../layers.ts";
import { s } from "../../schema.ts";
import { inLanguage, type Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type TrendPoint = {
  readonly key: string;
  readonly label: Words;
  readonly short?: Words;
};

export type TrendSeries = {
  readonly id: string;
  readonly name: Words;
  readonly values: readonly (number | null)[];
  readonly tone?: ChartTone;
};

const SPARK_W = 96, SPARK_H = 26;
const WORDS = {
  empty: ["这一时间段没有数据", "No data in this period"],
  loading: ["正在载入统计图…", "Loading chart…"],
  asTable: ["查看数据表", "View as table"],
  asChart: ["查看趋势图", "View as chart"],
  date: ["时间", "Date"],
  latest: ["最新", "Latest"],
} as const satisfies Record<string, Words>;

function buildPath(coords: readonly (readonly [number, number] | null)[]): string {
  let d = "", open = false;
  for (const pt of coords) {
    if (!pt) { open = false; continue; }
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
    frozen: ["静态导出", "Frozen export"],
  },
}, ui => {
  const root = createRef<HTMLElement>();
  const width = state(520);
  const font = state<ChartFont>({ px: 13, family: "sans-serif" });
  const active = state<number | null>(null);
  const highlight = state<string | null>(null);
  const tableMode = state(false);
  let watching: Element | null = null;
  let stopSize: (() => void) | null = null;

  const syncFont = (el: Element) => {
    const next = readChartFont(el);
    const cur = font.peek();
    if (Math.abs(next.px - cur.px) > 0.05 || next.family !== cur.family) font.value = next;
  };

  ui.drawn(() => {
    const el = root.current;
    if (!el) return;
    syncFont(el);
    if (el === watching) return;
    stopSize?.();
    watching = el;
    const measured = Math.round(el.getBoundingClientRect().width);
    if (measured > 0) width.value = measured;
    stopSize = ui.life.size(el, size => {
      syncFont(el);
      const next = Math.round(size.width);
      if (next > 0 && Math.abs(next - width.peek()) > 2) width.value = next;
    });
  });

  const pickAt = (index: number) => {
    const { points, onPick } = ui.props.peek();
    const pt = points[index];
    if (pt && onPick) onPick(index, pt);
  };

  const startIndex = () => {
    const { points, selected } = ui.props.peek();
    if (!points.length) return null;
    if (selected) {
      const found = points.findIndex(pt => pt.key === selected);
      if (found >= 0) return found;
    }
    return points.length - 1;
  };

  const onKey = (event: KeyboardEvent) => {
    if (composing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const { points, frozen } = ui.props.peek();
    const count = points.length;
    if (frozen || count === 0) return;
    const cur = active.peek() ?? startIndex() ?? count - 1;
    let next: number | null = null;
    if (event.key === "ArrowLeft") next = clamp(cur - 1, 0, count - 1);
    else if (event.key === "ArrowRight") next = clamp(cur + 1, 0, count - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else if (event.key === "Enter") { event.preventDefault(); active.value = cur; pickAt(cur); return; }
    else return;
    event.preventDefault();
    active.value = next;
  };

  const onPlotFocus = () => {
    const { frozen, points } = ui.props.peek();
    if (frozen || !points.length) return;
    if (active.peek() === null) active.value = startIndex();
  };

  return ({ title, unit, format, points, series, variant, selected, fromZero, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const curFont = font.value;
    const fontPx = curFont.px;
    const measure = createTextMeasurer(root.current, curFont);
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
    const idx = active.value !== null && active.value < n ? active.value : null;
    const selectedIdx = selected ? points.findIndex(pt => pt.key === selected) : -1;
    const fmtOpts = format ? { format } : {};
    const fmtVal = (v: number | null | undefined, compactNum = false) => formatValue(v, lang, { compact: compactNum, ...fmtOpts });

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
        ref: root,
        role: "group",
        "aria-labelledby": ui.id("title"),
      },
        createElement("span", { ...ui.at("unseen", { unseen: true }), id: ui.id("title") }, ui.say(title)),
        hasData
          ? createElement("span", {
              ...ui.at("spark-plot"),
              role: "img",
              tabIndex: frozen ? undefined : 0,
              "aria-labelledby": ui.id("title"),
              onKeyDown: onKey,
              onFocus: onPlotFocus,
              onPointerMove: frozen ? undefined : (event: PointerEvent) => { if (event.pointerType === "mouse" || event.buttons > 0 || event.pointerType === "touch") active.value = sparkHit(event.currentTarget as Element, event.clientX); },
              onPointerDown: frozen ? undefined : (event: PointerEvent) => { active.value = sparkHit(event.currentTarget as Element, event.clientX); },
              onPointerLeave: frozen ? undefined : (event: PointerEvent) => { if (event.pointerType === "mouse") active.value = null; },
              onBlur: frozen ? undefined : () => { active.value = null; },
              onClick: frozen ? undefined : (event: MouseEvent) => {
                const hit = event.detail > 0 ? sparkHit(event.currentTarget as Element, event.clientX) : (active.peek() ?? startIndex());
                if (hit !== null) { active.value = hit; if (onPick) pickAt(hit); }
              },
            },
            createElement("svg", {
              ...ui.at("svg"),
              viewBox: `0 0 ${SPARK_W} ${SPARK_H}`,
              width: SPARK_W,
              height: SPARK_H,
              "aria-hidden": "true",
            },
              n > 1 && createElement("path", { d: buildPath(coords), fill: "none", stroke: tone, "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" }),
              shownIdx !== null && coords[shownIdx] && createElement("circle", { cx: round1(coords[shownIdx]![0]), cy: round1(coords[shownIdx]![1]), r: 3, fill: tone })))
          : createElement("span", ui.at("spark-empty"), "—"),
        activePoint && createElement("span", { ...ui.at("spark-readout"), "aria-live": "polite" },
          `${inLanguage(activePoint.short ?? activePoint.label, lang)} ${fmtVal(activeVal)}${unit ? ` ${ui.say(unit)}` : ""}`));
    }

    const boxW = Math.max(160, Math.min(width.value, 960));
    const compact = boxW < 440;
    const scale = hasData ? niceScale(Math.min(...flat), Math.max(...flat), { count: 4, fromZero }) : { min: 0, max: 1, step: 1, ticks: [0, 1] };
    const yTickTexts = formatTicks(scale.ticks, scale.step, lang, { compact: true, ...fmtOpts });
    const maxYW = Math.max(0, ...yTickTexts.map(text => measure(text, fontPx, 400)));
    const padLeft = Math.ceil(maxYW) + 12;
    const padTop = Math.ceil(fontPx * 0.85) + 4;
    const padBottom = Math.ceil(fontPx * 1.55) + 8;

    const endMeta = items.map((sItem, sIdx) => {
      let lastI = -1;
      for (let i = n - 1; i >= 0; i -= 1) {
        const v = sItem.values[i];
        if (v !== null && v !== undefined && Number.isFinite(v)) { lastI = i; break; }
      }
      if (lastI < 0) return null;
      const value = sItem.values[lastI]!;
      const text = `${inLanguage(sItem.name, lang)} ${fmtVal(value, true)}`;
      return { id: sItem.id, sIdx, lastI, value, text, width: measure(text, fontPx, 600) };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    const maxEndW = Math.max(0, ...endMeta.map(m => m.width));
    const minPlotForEnd = Math.max(180, Math.round(boxW * 0.52));
    const placeEndLabels = !compact && hasData && endMeta.length > 0 && (padLeft + minPlotForEnd + Math.ceil(maxEndW) + 16 <= boxW);
    const endRoom = placeEndLabels ? Math.ceil(maxEndW) + 16 : 12;
    const plotW = Math.max(96, boxW - padLeft - endRoom);
    const plotH = compact ? 156 : 188;
    const svgH = padTop + plotH + padBottom;

    const xOf = (i: number) => n <= 1 ? padLeft + plotW / 2 : padLeft + (i * plotW) / (n - 1);
    const yOf = (v: number) => padTop + plotH - ((v - scale.min) / (scale.max - scale.min || 1)) * plotH;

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
    const placedXTicks = pickXTicks(rawXLabels, xOf, { minX: 2, maxX: boxW - 2, minGap: 10, edgeAnchors: true }, measure, fontPx);
    const xTickY = round1(padTop + plotH + Math.ceil(fontPx * 1.15) + 4);

    const showLegendAbove = hasData && !placeEndLabels && !compact && endMeta.length > 0;
    const showReadout = idx !== null || (compact && hasData);
    const focusIdx = idx ?? (compact && hasData ? (selectedIdx >= 0 ? selectedIdx : n - 1) : null);
    const focusPoint = showReadout && focusIdx !== null ? points[focusIdx] : null;

    const hitIndex = (el: Element, clientX: number): number => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const localX = ((clientX - rect.left) / rect.width) * boxW;
      const ratio = clamp((localX - padLeft) / Math.max(1, plotW), 0, 1);
      return n <= 1 ? 0 : Math.round(ratio * (n - 1));
    };

    const scrub = (event: PointerEvent) => {
      if (frozen || !hasData) return;
      if (event.type === "pointermove" && event.pointerType !== "mouse" && event.buttons === 0 && event.pointerType !== "touch") return;
      active.value = hitIndex(event.currentTarget as Element, event.clientX);
    };

    return createElement("section", {
      ...ui.at(undefined, { loading, empty: !loading && !hasData, frozen, table: tableMode.value }),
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
            ? createElement("div", ui.at("table-wrap"),
                createElement("table", ui.at("table"),
                  createElement("thead", null,
                    createElement("tr", null,
                      createElement("th", { scope: "col" }, ui.say("date")),
                      ...items.map(sItem => createElement("th", { key: sItem.id, scope: "col", "data-num": "" },
                        inLanguage(sItem.name, lang), unit ? ` (${ui.say(unit)})` : "")))),
                  createElement("tbody", null,
                    ...points.map((pt, pIdx) => createElement("tr", {
                      key: pt.key,
                      "data-selected": pIdx === selectedIdx ? "" : undefined,
                      "aria-current": pIdx === selectedIdx ? "true" : undefined,
                    },
                      createElement("th", { scope: "row" }, inLanguage(pt.label, lang)),
                      ...items.map(sItem => createElement("td", { key: sItem.id, "data-num": "" },
                        fmtVal(sItem.values[pIdx]))))))))
            : [
                showLegendAbove && createElement("div", ui.at("legend"),
                  ...endMeta.map(m => {
                    const sItem = items[m.sIdx]!;
                    const dimmed = highlight.value !== null && highlight.value !== sItem.id;
                    return createElement("span", {
                      key: sItem.id,
                      ...ui.at("legend-item", { dim: dimmed }),
                      onPointerEnter: frozen ? undefined : () => { highlight.value = sItem.id; },
                      onPointerLeave: frozen ? undefined : () => { highlight.value = null; },
                    },
                      createElement("i", { ...ui.at("swatch", { tone: sItem.tone, shape: sItem.shape }), "aria-hidden": "true" }),
                      createElement("span", ui.at("legend-name"), inLanguage(sItem.name, lang)),
                      createElement("strong", ui.at("legend-val"), fmtVal(m.value, true)));
                  })),
                !frozen && createElement("div", { ...ui.at("readout", { active: idx !== null }), "aria-live": "polite" },
                  focusPoint && createElement("span", ui.at("readout-date"),
                    idx === null ? `${ui.say("latest")} · ${inLanguage(focusPoint.label, lang)}` : inLanguage(focusPoint.label, lang)),
                  ...(focusPoint ? items.map(sItem => {
                    const val = focusIdx !== null ? sItem.values[focusIdx] : null;
                    const dimmed = highlight.value !== null && highlight.value !== sItem.id;
                    return createElement("span", {
                      key: sItem.id,
                      ...ui.at("readout-item", { tone: sItem.tone, dim: dimmed }),
                      onPointerEnter: () => { highlight.value = sItem.id; },
                      onPointerLeave: () => { highlight.value = null; },
                    },
                      createElement("i", { ...ui.at("swatch", { tone: sItem.tone, shape: sItem.shape }), "aria-hidden": "true" }),
                      createElement("span", ui.at("readout-name"), inLanguage(sItem.name, lang)),
                      createElement("strong", ui.at("readout-val"), fmtVal(val), unit ? ` ${ui.say(unit)}` : ""));
                  }) : [])),
                createElement("div", {
                  ...ui.at("plot"),
                  role: "img",
                  tabIndex: frozen ? undefined : 0,
                  "aria-labelledby": ui.id("title"),
                  onKeyDown: onKey,
                  onFocus: onPlotFocus,
                  onPointerMove: scrub,
                  onPointerDown: scrub,
                  onPointerLeave: frozen ? undefined : (event: PointerEvent) => { if (event.pointerType === "mouse") active.value = null; },
                  onBlur: frozen ? undefined : () => { active.value = null; },
                  onClick: frozen ? undefined : (event: MouseEvent) => {
                    const hit = event.detail > 0 ? hitIndex(event.currentTarget as Element, event.clientX) : (active.peek() ?? startIndex());
                    if (hit !== null) {
                      active.value = hit;
                      if (onPick) pickAt(hit);
                    }
                  },
                },
                createElement("svg", {
                  ...ui.at("svg"),
                  viewBox: `0 0 ${boxW} ${svgH}`,
                  "aria-hidden": "true",
                },
                  ...scale.ticks.map((tick, tIdx) => {
                    const y = round1(yOf(tick));
                    return createElement("g", { key: `y-${tick}` },
                      createElement("line", { x1: padLeft, x2: padLeft + plotW, y1: y, y2: y, stroke: tick === 0 ? "var(--orbit-edge)" : "var(--orbit-line)", "stroke-width": 1 }),
                      createElement("text", { x: padLeft - 8, y, "text-anchor": "end", "dominant-baseline": "central", fill: "var(--orbit-soft)", class: "orbit-trend-chart-tick", "data-axis": "y" },
                        yTickTexts[tIdx]));
                  }),
                  ...placedXTicks.map(tick => createElement("text", {
                    key: `x-${points[tick.index]!.key}`,
                    x: tick.x,
                    y: xTickY,
                    "text-anchor": tick.anchor,
                    fill: "var(--orbit-soft)",
                    class: "orbit-trend-chart-tick",
                    "data-axis": "x",
                  }, tick.text)),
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
                    const dimmed = highlight.value !== null && highlight.value !== sItem.id;
                    const opacity = dimmed ? 0.3 : 1;
                    const showDots = n <= 8;
                    return createElement("g", { key: sItem.id, opacity },
                      n > 1 && createElement("path", {
                        d: buildPath(coords),
                        fill: "none",
                        stroke: color,
                        "stroke-width": 2,
                        "stroke-dasharray": sItem.dash || undefined,
                        "stroke-linecap": "round",
                        "stroke-linejoin": "round",
                      }),
                      ...coords.map((pt, pIdx) => {
                        if (!pt) return null;
                        const isolated = (!coords[pIdx - 1] && !coords[pIdx + 1]);
                        const isFocus = idx === pIdx;
                        const isSel = selectedIdx === pIdx;
                        if (!showDots && !isolated && !isFocus && !isSel) return null;
                        return createElement("path", {
                          key: `p-${pIdx}`,
                          d: markerPath(sItem.shape, pt[0], pt[1], isFocus || isSel ? 4.4 : isolated ? 4 : 2.8),
                          fill: color,
                          stroke: isSel ? "var(--orbit-ground)" : undefined,
                          "stroke-width": isSel ? 1.5 : undefined,
                        });
                      }));
                  }),
                  placeEndLabels && endTargets.map(target => {
                    const sItem = items[target.sIdx]!;
                    const labelY = round1(endMap.get(target.id) ?? target.y);
                    const color = toneVar(sItem.tone);
                    const dimmed = highlight.value !== null && highlight.value !== sItem.id;
                    return createElement("g", {
                      key: `end-${sItem.id}`,
                      opacity: dimmed ? 0.35 : 1,
                      onPointerEnter: frozen ? undefined : () => { highlight.value = sItem.id; },
                      onPointerLeave: frozen ? undefined : () => { highlight.value = null; },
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
