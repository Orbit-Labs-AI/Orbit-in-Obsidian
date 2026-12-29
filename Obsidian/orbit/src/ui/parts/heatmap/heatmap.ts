import { createElement, createRef } from "preact";
import { buildCalendar, clamp, formatValue, heatScale, round1, xTickIndices, type ChartTone, type ValueFormat } from "../../charts.ts";
import { component, state } from "../../component.ts";
import { composing } from "../../layers.ts";
import { s } from "../../schema.ts";
import { inLanguage, type Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type HeatInstead = { readonly value: number; readonly unit: Words };
export type HeatDay = { readonly date: string; readonly value: number | null; readonly instead?: HeatInstead };
export type HeatAxis = { readonly id: string; readonly label: Words; readonly short?: Words };
export type HeatCell = { readonly row: number; readonly col: number; readonly value: number | null };
export type HeatPicked = { readonly row: number; readonly col: number; readonly key: string; readonly label: Words; readonly value: number | null; readonly instead?: HeatInstead };
export type HeatSelected = string | { readonly row: number; readonly col: number };

const WEEKDAYS: readonly Words[] = [
  ["一", "Mon"], ["二", "Tue"], ["三", "Wed"], ["四", "Thu"], ["五", "Fri"], ["六", "Sat"], ["日", "Sun"],
];
const MONTHS: readonly Words[] = [
  ["1月", "Jan"], ["2月", "Feb"], ["3月", "Mar"], ["4月", "Apr"], ["5月", "May"], ["6月", "Jun"],
  ["7月", "Jul"], ["8月", "Aug"], ["9月", "Sep"], ["10月", "Oct"], ["11月", "Nov"], ["12月", "Dec"],
];
const WORDS = {
  less: ["少", "Less"],
  more: ["多", "More"],
  empty: ["这一时间段没有活动记录", "No activity recorded in this period"],
  loading: ["正在载入热力图…", "Loading heatmap…"],
  asTable: ["查看数据表", "View as table"],
  asChart: ["查看热力图", "View as heatmap"],
  earlier: ["更早", "Earlier"],
  later: ["更近", "Later"],
  date: ["日期", "Date"],
  value: ["数值", "Value"],
} as const satisfies Record<string, Words>;

export const Heatmap = component({
  id: "heatmap",
  name: ["热力图", "Heatmap"],
  purpose: ["用单色深浅展示日历活跃度、星期×时段分布或二维矩阵，带数值图例与键盘逐格查看。", "Two-dimensional monotonic intensity matrix for calendar activity, punch cards, or pair matrices."],
  props: {
    title: s.words(),
    unit: s.optional(s.words()),
    format: s.optional(s.own<ValueFormat>()),
    mode: s.preset(s.choice("calendar", "matrix"), "calendar"),
    days: s.optional(s.list(s.own<HeatDay>())),
    rows: s.optional(s.list(s.own<HeatAxis>())),
    columns: s.optional(s.list(s.own<HeatAxis>())),
    cells: s.optional(s.list(s.own<HeatCell>())),
    selected: s.optional(s.own<HeatSelected>()),
    tone: s.preset(s.choice("here", "ink", "ai", "warn", "good", "crit"), "here"),
    loading: s.preset(s.flag(), false),
    frozen: s.preset(s.flag(), false),
    empty: s.optional(s.words()),
    onPick: s.optional(s.act<[picked: HeatPicked]>()),
  },
  words: WORDS,
  role: "group",
  keys: [
    { press: "ArrowLeft", does: ["查看左侧一格", "Move to cell on the left"] },
    { press: "ArrowRight", does: ["查看右侧一格", "Move to cell on the right"] },
    { press: "ArrowUp", does: ["查看上方一格", "Move to cell above"] },
    { press: "ArrowDown", does: ["查看下方一格", "Move to cell below"] },
    { press: "Enter", does: ["打开该格明细", "Open details for this cell"] },
  ],
  states: {
    calendar: ["日历活跃度", "Calendar activity"],
    matrix: ["星期×时段打卡图", "Weekday by hour matrix"],
    pairs: ["协作矩阵", "Collaboration matrix"],
    empty: ["无活动记录", "All zero / empty"],
    loading: ["加载中", "Loading"],
    frozen: ["静态导出", "Frozen export"],
  },
}, ui => {
  const root = createRef<HTMLElement>();
  const width = state(540);
  const focus = state<{ row: number; col: number } | null>(null);
  const offset = state(0);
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

  return ({ title, unit, mode, days = [], rows = [], columns = [], cells = [], tone, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const boxW = clamp(width.value, 260, 960);
    const compact = boxW < 440;

    if (mode === "calendar") {
      const cal = buildCalendar(days);
      const totalWeeks = cal.weeks;
      const allVals = cal.cells.map(c => c.value).filter((v): v is number => v !== null);
      const anyPos = allVals.some(v => v > 0);
      const scale = heatScale(allVals);
      const leftPad = 32, topPad = 20, gap = 2;
      const maxVisible = Math.max(8, Math.floor((boxW - leftPad - 4) / 13));
      const shownWeeks = totalWeeks > 0 ? Math.min(totalWeeks, maxVisible) : 12;
      const maxOff = Math.max(0, totalWeeks - shownWeeks);
      const back = clamp(offset.value, 0, maxOff);
      const startWeek = Math.max(0, totalWeeks - shownWeeks - back);
      const cellSize = clamp(Math.floor((boxW - leftPad - 4) / Math.max(1, shownWeeks)) - gap, 10, 16);
      const step = cellSize + gap;
      const svgW = leftPad + shownWeeks * step + 4;
      const svgH = topPad + 7 * step + 4;
      const byCoord = new Map(cal.cells.map(c => [`${c.week}:${c.day}`, c]));

      const active = focus.value;
      const activeCell = active ? byCoord.get(`${active.col}:${active.row}`) ?? null : null;

      const onKey = (event: KeyboardEvent) => {
        if (composing(event) || frozen || totalWeeks === 0) return;
        const cur = focus.peek() ?? { row: 0, col: startWeek + shownWeeks - 1 };
        let { row, col } = cur;
        if (event.key === "ArrowLeft") col = clamp(col - 1, 0, totalWeeks - 1);
        else if (event.key === "ArrowRight") col = clamp(col + 1, 0, totalWeeks - 1);
        else if (event.key === "ArrowUp") row = clamp(row - 1, 0, 6);
        else if (event.key === "ArrowDown") row = clamp(row + 1, 0, 6);
        else if (event.key === "Home") col = startWeek;
        else if (event.key === "End") col = startWeek + shownWeeks - 1;
        else if (event.key === "Enter") {
          event.preventDefault();
          const cell = byCoord.get(`${col}:${row}`);
          if (cell && onPick) onPick({ row, col, key: cell.date, label: [cell.date, cell.date], value: cell.value });
          return;
        } else return;
        event.preventDefault();
        focus.value = { row, col };
        if (col < startWeek) offset.value = clamp(totalWeeks - shownWeeks - col, 0, maxOff);
        else if (col >= startWeek + shownWeeks) offset.value = clamp(totalWeeks - col - 1, 0, maxOff);
      };

      const visibleMonths = cal.monthStarts.filter(m => m.week >= startWeek && m.week < startWeek + shownWeeks);
      const filteredMonths: typeof visibleMonths = [];
      for (const m of visibleMonths) {
        const prev = filteredMonths.at(-1);
        if (!prev || (m.week - prev.week) * step >= 34) filteredMonths.push(m);
      }

      const swatchStops = [0, scale.stops[0], scale.stops[1], scale.stops[2], scale.stops[3]];
      const nonZero = cal.cells.filter(c => c.value !== null && c.value > 0);

      return createElement("section", {
        ...ui.at(undefined, { mode: "calendar", tone, loading, empty: !loading && !anyPos, frozen }),
        ref: root,
        role: "group",
        "aria-labelledby": ui.id("title"),
      },
        createElement("header", ui.at("head"),
          createElement("div", ui.at("titles"),
            createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
            createElement("div", ui.at("scale"),
              createElement("span", ui.at("scale-label"), ui.say("less")),
              ...swatchStops.map((stop, lv) => createElement("span", {
                key: `s-${lv}`,
                ...ui.at("swatch", { level: lv, tone }),
                title: lv === 0 ? "0" : `≤ ${formatValue(stop, lang)}`,
              })),
              createElement("span", ui.at("scale-label"), ui.say("more"), anyPos ? ` (0–${formatValue(scale.stops[3], lang)}${unit ? ` ${ui.say(unit)}` : ""})` : ""))),
          !frozen && !loading && totalWeeks > 0 && createElement("div", ui.at("tools"),
            maxOff > 0 && !tableMode.value && createElement("span", ui.at("nav"),
              createElement("button", {
                type: "button",
                ...ui.at("nav-btn"),
                disabled: back >= maxOff,
                onClick: () => { offset.value = clamp(back + Math.max(4, Math.floor(shownWeeks / 2)), 0, maxOff); },
              }, ui.say("earlier")),
              createElement("button", {
                type: "button",
                ...ui.at("nav-btn"),
                disabled: back <= 0,
                onClick: () => { offset.value = clamp(back - Math.max(4, Math.floor(shownWeeks / 2)), 0, maxOff); },
              }, ui.say("later"))),
            createElement(UnfoldingAction, {
              icon: "table-2",
              label: tableMode.value ? WORDS.asChart : WORDS.asTable,
              pressed: tableMode.value,
              onPress: () => { tableMode.value = !tableMode.value; },
            }))),
        loading
          ? createElement("div", { ...ui.at("loading"), role: "status" }, ui.say("loading"))
          : tableMode.value && !frozen
            ? createElement("table", ui.at("table"),
                createElement("thead", null,
                  createElement("tr", null,
                    createElement("th", { scope: "col" }, ui.say("date")),
                    createElement("th", { scope: "col", "data-num": "" }, unit ? ui.say(unit) : ui.say("value")))),
                createElement("tbody", null,
                  ...(nonZero.length ? nonZero.slice(-24).reverse() : cal.cells.slice(-7)).map(cell => createElement("tr", { key: cell.date },
                    createElement("th", { scope: "row" }, cell.date),
                    createElement("td", { "data-num": "" }, formatValue(cell.value, lang))))))
            : [
                !frozen && createElement("div", { ...ui.at("readout"), "aria-live": "polite" },
                  activeCell && createElement("span", ui.at("readout-date"), activeCell.date),
                  activeCell && createElement("strong", ui.at("readout-val"), formatValue(activeCell.value, lang), unit ? ` ${ui.say(unit)}` : "")),
                createElement("div", {
                  ...ui.at("grid"),
                  role: "grid",
                  tabIndex: frozen ? undefined : 0,
                  "aria-labelledby": ui.id("title"),
                  onKeyDown: onKey,
                  onPointerLeave: frozen ? undefined : () => { focus.value = null; },
                  onBlur: frozen ? undefined : () => { focus.value = null; },
                },
                createElement("svg", { ...ui.at("svg"), width: svgW, height: svgH, viewBox: `0 0 ${svgW} ${svgH}`, "aria-hidden": "true" },
                  ...filteredMonths.map(m => createElement("text", {
                    key: `m-${m.week}`,
                    x: round1(leftPad + (m.week - startWeek) * step),
                    y: 14,
                    fill: "var(--orbit-soft)",
                    "font-size": 13,
                    class: "orbit-heatmap-tick",
                  }, inLanguage(MONTHS[m.month]!, lang))),
                  ...[0, 2, 4].map(d => createElement("text", {
                    key: `d-${d}`,
                    x: leftPad - 6,
                    y: round1(topPad + d * step + cellSize * 0.8),
                    "text-anchor": "end",
                    fill: "var(--orbit-soft)",
                    "font-size": 13,
                    class: "orbit-heatmap-tick",
                  }, inLanguage(WEEKDAYS[d]!, lang))),
                  ...Array.from({ length: shownWeeks }, (_, wi) => {
                    const week = startWeek + wi;
                    return Array.from({ length: 7 }, (_, day) => {
                      const cell = byCoord.get(`${week}:${day}`);
                      const value = cell ? cell.value : 0;
                      const lv = value === null ? 0 : scale.level(value);
                      const isFocus = active?.col === week && active?.row === day;
                      const x = round1(leftPad + wi * step);
                      const y = round1(topPad + day * step);
                      return createElement("rect", {
                        key: `${week}-${day}`,
                        x,
                        y,
                        width: cellSize,
                        height: cellSize,
                        rx: 2,
                        class: "orbit-heatmap-cell",
                        "data-level": lv,
                        "data-tone": tone,
                        "data-focus": isFocus ? "" : undefined,
                        onPointerEnter: frozen || !cell ? undefined : () => { focus.value = { row: day, col: week }; },
                        onPointerDown: frozen || !cell ? undefined : () => { focus.value = { row: day, col: week }; },
                        onClick: frozen || !cell || !onPick ? undefined : () => { onPick({ row: day, col: week, key: cell.date, label: [cell.date, cell.date], value }); },
                      });
                    });
                  }).flat())),
                !anyPos && createElement("p", ui.at("empty"), ui.say(empty ?? WORDS.empty)),
              ]);
    }

    const nRows = rows.length, nCols = columns.length;
    const byKey = new Map<string, number | null>(cells.map(c => [`${c.row}:${c.col}`, c.value === null ? null : Number.isFinite(c.value) ? Math.max(0, c.value) : 0]));
    const allVals = cells.map(c => c.value).filter((v): v is number => v !== null);
    const anyPos = allVals.some(v => Number.isFinite(v) && v > 0);
    const scale = heatScale(allVals);
    const labelW = clamp(Math.round(boxW * (compact ? 0.22 : 0.18)), 52, 112);
    const topPad = 24, gap = 2;
    const cellW = nCols > 0 ? clamp(Math.floor((boxW - labelW - 6) / nCols) - gap, 10, 24) : 16;
    const cellH = clamp(cellW, 14, 24);
    const stepX = cellW + gap, stepY = cellH + gap;
    const svgW = labelW + Math.max(1, nCols) * stepX + 4;
    const svgH = topPad + Math.max(1, nRows) * stepY + 4;
    const colTicks = xTickIndices(nCols, Math.max(1, nCols) * stepX, compact ? 38 : 44);
    const active = focus.value;
    const activeRow = active && active.row < nRows ? rows[active.row] : null;
    const activeCol = active && active.col < nCols ? columns[active.col] : null;
    const activeVal = active ? (byKey.get(`${active.row}:${active.col}`) ?? 0) : null;

    const onMatrixKey = (event: KeyboardEvent) => {
      if (composing(event) || frozen || nRows === 0 || nCols === 0) return;
      const cur = focus.peek() ?? { row: 0, col: 0 };
      let { row, col } = cur;
      if (event.key === "ArrowLeft") col = clamp(col - 1, 0, nCols - 1);
      else if (event.key === "ArrowRight") col = clamp(col + 1, 0, nCols - 1);
      else if (event.key === "ArrowUp") row = clamp(row - 1, 0, nRows - 1);
      else if (event.key === "ArrowDown") row = clamp(row + 1, 0, nRows - 1);
      else if (event.key === "Home") col = 0;
      else if (event.key === "End") col = nCols - 1;
      else if (event.key === "Enter") {
        event.preventDefault();
        const rItem = rows[row], cItem = columns[col];
        if (rItem && cItem && onPick) onPick({ row, col, key: `${rItem.id}:${cItem.id}`, label: [`${rItem.label[0]} · ${cItem.label[0]}`, `${rItem.label[1]} · ${cItem.label[1]}`], value: byKey.get(`${row}:${col}`) ?? 0 });
        return;
      } else return;
      event.preventDefault();
      focus.value = { row, col };
    };

    const swatchStops = [0, scale.stops[0], scale.stops[1], scale.stops[2], scale.stops[3]];

    return createElement("section", {
      ...ui.at(undefined, { mode: "matrix", tone, loading, empty: !loading && !anyPos, frozen }),
      ref: root,
      role: "group",
      "aria-labelledby": ui.id("title"),
    },
      createElement("header", ui.at("head"),
        createElement("div", ui.at("titles"),
          createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
          createElement("div", ui.at("scale"),
            createElement("span", ui.at("scale-label"), ui.say("less")),
            ...swatchStops.map((stop, lv) => createElement("span", {
              key: `s-${lv}`,
              ...ui.at("swatch", { level: lv, tone }),
              title: lv === 0 ? "0" : `≤ ${formatValue(stop, lang)}`,
            })),
            createElement("span", ui.at("scale-label"), ui.say("more"), anyPos ? ` (0–${formatValue(scale.stops[3], lang)}${unit ? ` ${ui.say(unit)}` : ""})` : ""))),
        !frozen && !loading && nRows > 0 && nCols > 0 && createElement("div", ui.at("tools"),
          createElement(UnfoldingAction, {
            icon: "table-2",
            label: tableMode.value ? WORDS.asChart : WORDS.asTable,
            pressed: tableMode.value,
            onPress: () => { tableMode.value = !tableMode.value; },
          }))),
      loading
        ? createElement("div", { ...ui.at("loading"), role: "status" }, ui.say("loading"))
        : tableMode.value && !frozen
          ? createElement("table", ui.at("table"),
              createElement("thead", null,
                createElement("tr", null,
                  createElement("th", { scope: "col" }, "—"),
                  ...columns.slice(0, compact ? 6 : 12).map(col => createElement("th", { key: col.id, scope: "col", "data-num": "" }, inLanguage(col.short ?? col.label, lang))))),
              createElement("tbody", null,
                ...rows.map((row, rIdx) => createElement("tr", { key: row.id },
                  createElement("th", { scope: "row" }, inLanguage(row.short ?? row.label, lang)),
                  ...columns.slice(0, compact ? 6 : 12).map((col, cIdx) => createElement("td", { key: col.id, "data-num": "" }, formatValue(byKey.get(`${rIdx}:${cIdx}`) ?? 0, lang)))))))
          : [
              !frozen && createElement("div", { ...ui.at("readout"), "aria-live": "polite" },
                activeRow && activeCol && createElement("span", ui.at("readout-date"), `${inLanguage(activeRow.label, lang)} · ${inLanguage(activeCol.label, lang)}`),
                activeRow && activeCol && createElement("strong", ui.at("readout-val"), formatValue(activeVal, lang), unit ? ` ${ui.say(unit)}` : "")),
              createElement("div", {
                ...ui.at("grid"),
                role: "grid",
                tabIndex: frozen ? undefined : 0,
                "aria-labelledby": ui.id("title"),
                onKeyDown: onMatrixKey,
                onPointerLeave: frozen ? undefined : () => { focus.value = null; },
                onBlur: frozen ? undefined : () => { focus.value = null; },
              },
              createElement("svg", { ...ui.at("svg"), width: svgW, height: svgH, viewBox: `0 0 ${svgW} ${svgH}`, "aria-hidden": "true" },
                ...colTicks.map(ci => {
                  const col = columns[ci]!;
                  return createElement("text", {
                    key: `c-${col.id}`,
                    x: round1(labelW + ci * stepX + cellW / 2),
                    y: 15,
                    "text-anchor": "middle",
                    fill: "var(--orbit-soft)",
                    "font-size": 13,
                    class: "orbit-heatmap-tick",
                  }, inLanguage(compact ? (col.short ?? col.label) : col.label, lang));
                }),
                ...rows.map((row, rIdx) => [
                  createElement("text", {
                    key: `r-${row.id}`,
                    x: labelW - 8,
                    y: round1(topPad + rIdx * stepY + cellH * 0.74),
                    "text-anchor": "end",
                    fill: "var(--orbit-soft)",
                    "font-size": 13,
                    class: "orbit-heatmap-tick",
                  }, inLanguage(compact ? (row.short ?? row.label) : row.label, lang)),
                  ...columns.map((col, cIdx) => {
                    const value = byKey.has(`${rIdx}:${cIdx}`) ? byKey.get(`${rIdx}:${cIdx}`)! : 0;
                    const lv = value === null ? 0 : scale.level(value);
                    const isFocus = active?.row === rIdx && active?.col === cIdx;
                    return createElement("rect", {
                      key: `${rIdx}-${cIdx}`,
                      x: round1(labelW + cIdx * stepX),
                      y: round1(topPad + rIdx * stepY),
                      width: cellW,
                      height: cellH,
                      rx: 2,
                      class: "orbit-heatmap-cell",
                      "data-level": lv,
                      "data-tone": tone,
                      "data-focus": isFocus ? "" : undefined,
                      onPointerEnter: frozen ? undefined : () => { focus.value = { row: rIdx, col: cIdx }; },
                      onPointerDown: frozen ? undefined : () => { focus.value = { row: rIdx, col: cIdx }; },
                      onClick: frozen || !onPick ? undefined : () => { onPick({ row: rIdx, col: cIdx, key: `${row.id}:${col.id}`, label: [`${row.label[0]} · ${col.label[0]}`, `${row.label[1]} · ${col.label[1]}`], value }); },
                    });
                  }),
                ]).flat())),
              !anyPos && createElement("p", ui.at("empty"), ui.say(empty ?? WORDS.empty)),
            ]);
  };
});
