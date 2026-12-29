import { createElement, createRef } from "preact";
import {
  binDateBars,
  clamp,
  createTextMeasurer,
  formatTicks,
  formatValue,
  niceScale,
  pickXTicks,
  readChartFont,
  round1,
  SERIES_TONES,
  toneVar,
  wrapText,
  type ChartFont,
  type ChartTone,
  type ValueFormat,
} from "../../charts.ts";
import { component, state, type Child } from "../../component.ts";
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
    frozen: ["静态导出", "Frozen export"],
  },
}, ui => {
  const root = createRef<HTMLElement>();
  const width = state(520);
  const font = state<ChartFont>({ px: 13, family: "sans-serif" });
  const active = state<number | null>(null);
  const expanded = state(false);
  const tableMode = state(false);
  let watching: Element | null = null;
  let stopSize: (() => void) | null = null;
  let currentBars: readonly BarItem[] = [];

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

  const pickAt = (index: number, list: readonly BarItem[] = currentBars) => {
    const { onPick } = ui.props.peek();
    const item = list[index];
    if (item && onPick) onPick(item, index);
  };

  const startColIndex = (list: readonly BarItem[]) => {
    if (!list.length) return null;
    const { selected } = ui.props.peek();
    if (selected) {
      const found = list.findIndex(item => item.id === selected);
      if (found >= 0) return found;
    }
    return 0;
  };

  const onColKey = (event: KeyboardEvent) => {
    if (composing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const { frozen } = ui.props.peek();
    const count = currentBars.length;
    if (frozen || count === 0) return;
    const cur = active.peek() ?? startColIndex(currentBars) ?? 0;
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

  const onColFocus = () => {
    const { frozen } = ui.props.peek();
    if (frozen || !currentBars.length) return;
    if (active.peek() === null) active.value = startColIndex(currentBars);
  };

  const onRowKey = (event: KeyboardEvent, index: number, visibleCount: number) => {
    if (composing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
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

  return ({ title, unit, format, bars, orientation, selected, limit, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const curFont = font.value;
    const fontPx = curFont.px;
    const measure = createTextMeasurer(root.current, curFont);
    const fmtOpts = format ? { format } : {};
    const fmtVal = (v: number | null | undefined, compactNum = false) => formatValue(v, lang, { compact: compactNum, ...fmtOpts });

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

    const shareText = (item: BarItem): string | null => {
      if (hasNeg) return null;
      const ratio = item.share !== undefined ? item.share : total > 0 ? item.value / total : null;
      if (ratio === null || !Number.isFinite(ratio)) return null;
      return `${Math.round(ratio * 100)}%`;
    };

    const renderLegend = () => isStacked && createElement("div", ui.at("legend"),
      ...partDefs.map(def => createElement("span", { key: def.id, ...ui.at("legend-item") },
        createElement("i", { ...ui.at("swatch", { tone: def.tone }), "aria-hidden": "true" }),
        createElement("span", ui.at("legend-name"), inLanguage(def.name, lang)))));

    const renderTable = () => createElement("div", ui.at("table-wrap"),
      createElement("table", ui.at("table"),
        createElement("thead", null,
          createElement("tr", null,
            createElement("th", { scope: "col" }, ui.say("category")),
            ...(isStacked ? partDefs.map(def => createElement("th", { key: def.id, scope: "col", "data-num": "" }, inLanguage(def.name, lang))) : []),
            createElement("th", { scope: "col", "data-num": "" }, isStacked ? (unit ? `${ui.say("total")} (${ui.say(unit)})` : ui.say("total")) : (unit ? ui.say(unit) : ui.say("value"))),
            !hasNeg && (hasShare || total > 0) && createElement("th", { scope: "col", "data-num": "" }, ui.say("share")))),
        createElement("tbody", null,
          ...clean.map(item => createElement("tr", {
            key: item.id,
            "data-selected": selected === item.id ? "" : undefined,
            "aria-current": selected === item.id ? "true" : undefined,
          },
            createElement("th", { scope: "row" }, inLanguage(item.label, lang)),
            ...(isStacked ? partDefs.map(def => {
              const found = item.parts?.find(p => p.id === def.id);
              return createElement("td", { key: def.id, "data-num": "" }, fmtVal(found?.value ?? 0));
            }) : []),
            createElement("td", { "data-num": "" }, fmtVal(item.value)),
            !hasNeg && (hasShare || total > 0) && createElement("td", { "data-num": "" }, shareText(item) ?? "—"))))));

    let groupedBy: "week" | "month" | null = null;
    let verticalBlock: Child = null;

    if (orientation === "vertical" && hasData && !loading && !(tableMode.value && !frozen)) {
      const boxW = Math.max(160, Math.min(width.value, 960));
      const compact = boxW < 440;
      const prelimExtents = clean.map(itemExtents);
      const prelimScale = niceScale(Math.min(0, ...prelimExtents.map(e => e.neg)), Math.max(0, ...prelimExtents.map(e => e.pos)), { count: 4, fromZero: true });
      const prelimY = formatTicks(prelimScale.ticks, prelimScale.step, lang, { compact: true, ...fmtOpts });
      const prelimPadLeft = Math.ceil(Math.max(0, ...prelimY.map(t => measure(t, fontPx, 400)))) + 12;
      const prelimPlotW = Math.max(96, boxW - prelimPadLeft - PAD_RIGHT);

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
      currentBars = plotted;

      const n = plotted.length;
      const extents = plotted.map(itemExtents);
      const minNeg = Math.min(0, ...extents.map(e => e.neg));
      const maxPos = Math.max(0, ...extents.map(e => e.pos));
      const scale = niceScale(minNeg, maxPos, { count: 4, fromZero: true });
      const yTickTexts = formatTicks(scale.ticks, scale.step, lang, { compact: true, ...fmtOpts });
      const maxYW = Math.max(0, ...yTickTexts.map(text => measure(text, fontPx, 400)));
      const padLeft = Math.ceil(maxYW) + 12;
      const padTop = Math.ceil(fontPx * 0.85) + 4;
      const basePlotW = Math.max(96, boxW - padLeft - PAD_RIGHT);
      const needsScroll = basePlotW / Math.max(1, n) < 1.4;
      const svgW = needsScroll ? Math.ceil(padLeft + PAD_RIGHT + n * 1.6) : boxW;
      const plotW = Math.max(96, svgW - padLeft - PAD_RIGHT);
      const plotH = compact ? 156 : 188;
      const band = plotW / Math.max(1, n);
      const barW = band >= 6
        ? clamp(band * 0.64, 3, 36)
        : band >= 2
          ? Math.max(1, round1(band - Math.max(0.8, band * 0.28)))
          : Math.max(1, round1(band * 0.7));
      const xCenter = (i: number) => padLeft + band * (i + 0.5);
      const yOf = (v: number) => padTop + plotH - ((v - scale.min) / (scale.max - scale.min || 1)) * plotH;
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
      const placedXTicks = useWrappedCols
        ? null
        : pickXTicks(rawXLabels, xCenter, { minX: 2, maxX: svgW - 2, minGap: 10, edgeAnchors: false }, measure, fontPx);
      const maxLabelLines = wrappedCols ? Math.max(1, ...wrappedCols.map(c => c.lines.length)) : 1;
      const lineStep = Math.ceil(fontPx * 1.25);
      const padBottom = maxLabelLines * lineStep + 12;
      const svgH = padTop + plotH + padBottom;
      const firstTickY = round1(padTop + plotH + Math.ceil(fontPx * 1.05) + 4);

      const idx = active.value !== null && active.value < n ? active.value : null;
      const shownItem = idx !== null ? plotted[idx] : null;
      const plottedTotal = plotted.reduce((sum, item) => sum + item.value, 0);

      const hitIndex = (el: Element, clientX: number): number => {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        const localX = ((clientX - rect.left) / rect.width) * svgW;
        return clamp(Math.floor((localX - padLeft) / Math.max(0.5, band)), 0, n - 1);
      };

      const scrub = (event: PointerEvent) => {
        if (frozen) return;
        if (event.type === "pointermove" && event.pointerType !== "mouse" && event.buttons === 0 && event.pointerType !== "touch") return;
        active.value = hitIndex(event.currentTarget as Element, event.clientX);
      };

      const shownShare = (item: BarItem): string | null => {
        if (hasNeg) return null;
        const ratio = item.share !== undefined ? item.share : plottedTotal > 0 ? item.value / plottedTotal : null;
        return ratio !== null && Number.isFinite(ratio) ? `${Math.round(ratio * 100)}%` : null;
      };

      verticalBlock = [
        renderLegend(),
        ...(!frozen ? [createElement("div", { ...ui.at("readout", { active: idx !== null }), "aria-live": "polite" },
          shownItem && createElement("span", ui.at("readout-name"), inLanguage(shownItem.label, lang)),
          shownItem && createElement("strong", ui.at("readout-val"),
            fmtVal(shownItem.value),
            unit ? ` ${ui.say(unit)}` : "",
            !hasNeg && shownShare(shownItem) ? ` (${shownShare(shownItem)})` : ""),
          ...(shownItem?.parts?.length ? shownItem.parts.map(p => createElement("span", { key: p.id, ...ui.at("readout-part") },
            createElement("i", { ...ui.at("swatch", { tone: p.tone ?? toneByPart.get(p.id) ?? "ink" }), "aria-hidden": "true" }),
            createElement("span", null, inLanguage(p.name, lang)),
            createElement("strong", null, fmtVal(p.value)))) : []))] : []),
        createElement("div", {
          ...ui.at("plot", { scroll: needsScroll }),
          role: "img",
          tabIndex: frozen ? undefined : 0,
          "aria-labelledby": ui.id("title"),
          onKeyDown: onColKey,
          onFocus: onColFocus,
          onPointerMove: frozen ? undefined : scrub,
          onPointerDown: frozen ? undefined : scrub,
          onPointerLeave: frozen ? undefined : (event: PointerEvent) => { if (event.pointerType === "mouse") active.value = null; },
          onBlur: frozen ? undefined : () => { active.value = null; },
          onClick: frozen ? undefined : (event: MouseEvent) => {
            const hit = event.detail > 0 ? hitIndex(event.currentTarget as Element, event.clientX) : (active.peek() ?? startColIndex(plotted));
            if (hit !== null) {
              active.value = hit;
              if (onPick) pickAt(hit, plotted);
            }
          },
        },
        createElement("svg", {
          ...ui.at("svg"),
          viewBox: `0 0 ${svgW} ${svgH}`,
          style: needsScroll ? { inlineSize: `${svgW}px` } : undefined,
          "aria-hidden": "true",
        },
          ...scale.ticks.map((tick, tIdx) => {
            const y = round1(yOf(tick));
            return createElement("g", { key: `y-${tick}` },
              createElement("line", { x1: padLeft, x2: padLeft + plotW, y1: y, y2: y, stroke: tick === 0 ? "var(--orbit-edge)" : "var(--orbit-line)", "stroke-width": 1 }),
              createElement("text", { x: padLeft - 8, y, "text-anchor": "end", "dominant-baseline": "central", fill: "var(--orbit-soft)", class: "orbit-bar-chart-tick" },
                yTickTexts[tIdx]));
          }),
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
                if (p.value > 0) {
                  const yTop = round1(yOf(posAcc + p.value));
                  const yBot = round1(yOf(posAcc));
                  posAcc += p.value;
                  const h = Math.max(1, round1(yBot - yTop));
                  return createElement("rect", { key: p.id, x, y: round1(yBot - h), width: round1(barW), height: h, fill: fillTone });
                }
                const yTop = round1(yOf(negAcc));
                const yBot = round1(yOf(negAcc + p.value));
                negAcc += p.value;
                const h = Math.max(1, round1(yBot - yTop));
                return createElement("rect", { key: p.id, x, y: yTop, width: round1(barW), height: h, fill: fillTone });
              });
              return createElement("g", { key: item.id, opacity }, ...segs);
            }
            if (item.value > 0) {
              const yTop = round1(yOf(item.value));
              const h = Math.max(2, round1(yZero - yTop));
              const fillTone = toneVar(isSel ? "here" : (item.tone ?? "ink"));
              return createElement("rect", { key: item.id, x, y: round1(yZero - h), width: round1(barW), height: h, rx, fill: fillTone, opacity });
            }
            if (item.value < 0) {
              const yBot = round1(yOf(item.value));
              const h = Math.max(2, round1(yBot - yZero));
              const fillTone = toneVar(isSel ? "here" : (item.tone ?? "warn"));
              return createElement("rect", { key: item.id, x, y: yZero, width: round1(barW), height: h, rx, fill: fillTone, opacity });
            }
            return createElement("rect", { key: item.id, x, y: round1(yZero - 1), width: round1(barW), height: 1, fill: "var(--orbit-edge)", opacity });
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
                createElement("title", null, col.full),
                ...col.lines.map((line, lIdx) => createElement("tspan", {
                  key: lIdx,
                  x: col.x,
                  dy: lIdx === 0 ? 0 : lineStep,
                }, line))))
            : (placedXTicks ?? []).map(tick => createElement("text", {
                key: `x-${plotted[tick.index]!.id}`,
                x: tick.x,
                y: firstTickY,
                "text-anchor": tick.anchor,
                fill: "var(--orbit-soft)",
                class: "orbit-bar-chart-tick",
              }, tick.text))))),
      ];
    } else {
      currentBars = clean;
    }

    const renderHorizontal = () => {
      const shown = !frozen && !expanded.value && clean.length > limit ? clean.slice(0, limit) : clean;
      const extents = clean.map(itemExtents);
      const maxPos = Math.max(0, ...extents.map(e => e.pos));
      const minNeg = Math.min(0, ...extents.map(e => e.neg));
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
                    onClick: () => pickAt(idx, clean),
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

    return createElement("section", {
      ...ui.at(undefined, { orientation, loading, empty: !loading && !hasData, frozen, table: tableMode.value }),
      ref: root,
      role: "group",
      "aria-labelledby": ui.id("title"),
    },
      createElement("header", ui.at("head"),
        createElement("div", ui.at("titles"),
          createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
          unitLine && createElement("p", ui.at("unit"), unitLine)),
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
              ? verticalBlock
              : renderHorizontal());
  };
});
