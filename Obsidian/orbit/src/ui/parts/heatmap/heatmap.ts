import { createElement, createRef } from "preact";
import {
  buildCalendar,
  clamp,
  createTextMeasurer,
  formatValue,
  heatScale,
  readChartFont,
  round1,
  truncateText,
  type ChartFont,
  type ValueFormat,
} from "../../charts.ts";
import { component, state } from "../../component.ts";
import { composing } from "../../layers.ts";
import { px } from "../../place.ts";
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
  unmeasured: ["未记录", "Not measured"],
  instead: ["替代指标", "instead"],
  badDates: ["日期格式无效，请使用 YYYY-MM-DD。", "Invalid date format; expected YYYY-MM-DD."],
  missingAxes: ["矩阵热力图缺少行或列定义。", "Matrix heatmap is missing rows or columns."],
} as const satisfies Record<string, Words>;

export const Heatmap = component({
  id: "heatmap",
  name: ["热力图", "Heatmap"],
  purpose: ["用单色深浅展示日历活跃度、星期×时段分布或二维矩阵，带数值图例、完整数据表与键盘逐格查看。", "Two-dimensional monotonic intensity matrix for calendar activity, punch cards, or pair matrices, with complete tables and keyboard navigation."],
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
  const font = state<ChartFont>({ px: 13, family: "sans-serif" });
  const focus = state<{ row: number; col: number } | null>(null);
  const offset = state(0);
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

  return ({ title, unit, format, mode, days = [], rows = [], columns = [], cells = [], selected, tone, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const curFont = font.value;
    const fontPx = curFont.px;
    const measure = createTextMeasurer(root.current, curFont);
    const boxW = Math.max(160, Math.min(width.value, 960));
    const compact = boxW < 440;
    const fmtOpts = format ? { format } : {};
    const fmtVal = (v: number | null | undefined) => formatValue(v, lang, fmtOpts);

    if (mode === "calendar") {
      const cal = buildCalendar(days);
      const badDatesOnly = !loading && days.length > 0 && cal.weeks === 0 && cal.invalidCount > 0;
      const totalWeeks = cal.weeks;
      const allVals = cal.cells.map(c => c.value).filter((v): v is number => v !== null);
      const insteadVals = cal.cells.filter(c => c.value === null && c.instead).map(c => c.instead!.value);
      const anyActive = allVals.some(v => v !== 0) || insteadVals.some(v => v !== 0);
      const scale = heatScale(allVals);
      const insteadScale = heatScale(insteadVals);

      const dayLabels = WEEKDAYS.map(w => inLanguage(w, lang));
      const leftPad = Math.ceil(Math.max(measure(dayLabels[0]!, fontPx, 400), measure(dayLabels[2]!, fontPx, 400), measure(dayLabels[4]!, fontPx, 400))) + 8;
      const topPad = Math.ceil(fontPx * 1.35) + 4;
      const gap = 2;
      const minCell = Math.max(11, Math.ceil(fontPx * 0.85));
      const maxVisible = Math.max(8, Math.floor((boxW - leftPad - 4) / (minCell + gap)));
      const shownWeeks = totalWeeks > 0 ? Math.min(totalWeeks, maxVisible) : 12;
      const maxOff = Math.max(0, totalWeeks - shownWeeks);
      const back = clamp(offset.value, 0, maxOff);
      const startWeek = Math.max(0, totalWeeks - shownWeeks - back);
      const cellSize = clamp(Math.floor((boxW - leftPad - 4) / Math.max(1, shownWeeks)) - gap, minCell, 16);
      const step = cellSize + gap;
      const svgW = leftPad + shownWeeks * step + 4;
      const svgH = topPad + 7 * step + 4;
      const byCoord = new Map(cal.cells.map(c => [`${c.week}:${c.day}`, c]));
      const selectedDate = typeof selected === "string" ? selected : null;
      const selectedCoord = selectedDate ? cal.cells.find(c => c.date === selectedDate) ?? null : null;

      const describeCell = (cell: typeof cal.cells[number]): string => {
        if (cell.value === null) {
          if (cell.instead) return `${fmtVal(cell.instead.value)} ${inLanguage(cell.instead.unit, lang)} (${ui.say("instead")})`;
          return ui.say("unmeasured");
        }
        return `${fmtVal(cell.value)}${unit ? ` ${ui.say(unit)}` : ""}`;
      };

      const active = focus.value;
      const activeCell = active ? byCoord.get(`${active.col}:${active.row}`) ?? null : null;
      const activeCellId = active && activeCell ? ui.id(`c-${active.col}-${active.row}`) : undefined;

      const startFocus = () => {
        if (selectedCoord && selectedCoord.week >= startWeek && selectedCoord.week < startWeek + shownWeeks) {
          return { row: selectedCoord.day, col: selectedCoord.week };
        }
        return { row: 0, col: startWeek + shownWeeks - 1 };
      };

      const onKey = (event: KeyboardEvent) => {
        if (composing(event) || event.altKey || event.ctrlKey || event.metaKey || frozen || totalWeeks === 0) return;
        const cur = focus.peek() ?? startFocus();
        let { row, col } = cur;
        if (event.key === "ArrowLeft") col = clamp(col - 1, 0, totalWeeks - 1);
        else if (event.key === "ArrowRight") col = clamp(col + 1, 0, totalWeeks - 1);
        else if (event.key === "ArrowUp") row = clamp(row - 1, 0, 6);
        else if (event.key === "ArrowDown") row = clamp(row + 1, 0, 6);
        else if (event.key === "Home") col = startWeek;
        else if (event.key === "End") col = startWeek + shownWeeks - 1;
        else if (event.key === "Enter") {
          event.preventDefault();
          focus.value = cur;
          const cell = byCoord.get(`${col}:${row}`);
          if (cell && onPick) onPick({ row, col, key: cell.date, label: [cell.date, cell.date], value: cell.value, ...(cell.instead ? { instead: cell.instead } : {}) });
          return;
        } else return;
        event.preventDefault();
        focus.value = { row, col };
        if (col < startWeek) offset.value = clamp(totalWeeks - shownWeeks - col, 0, maxOff);
        else if (col >= startWeek + shownWeeks) offset.value = clamp(totalWeeks - col - 1, 0, maxOff);
      };

      const onGridFocus = () => {
        if (frozen || totalWeeks === 0) return;
        if (focus.peek() === null) focus.value = startFocus();
      };

      const visibleMonths = cal.monthStarts.filter(m => m.week >= startWeek && m.week < startWeek + shownWeeks);
      const filteredMonths: { week: number; month: number; x: number; text: string }[] = [];
      let prevMonthRight = -Infinity;
      for (const m of visibleMonths) {
        const text = inLanguage(MONTHS[m.month]!, lang);
        const w = measure(text, fontPx, 400);
        const x = round1(leftPad + (m.week - startWeek) * step);
        if (x >= prevMonthRight + 8 && x + w <= svgW - 2) {
          filteredMonths.push({ week: m.week, month: m.month, x, text });
          prevMonthRight = x + w;
        }
      }

      const swatchStops = [0, scale.stops[0], scale.stops[1], scale.stops[2], scale.stops[3]];
      const inputDays = cal.cells.filter(c => c.inInput).reverse();

      return createElement("section", {
        ...ui.at(undefined, { mode: "calendar", tone, loading, empty: !loading && !badDatesOnly && !anyActive, frozen }),
        ref: root,
        role: "group",
        "aria-labelledby": ui.id("title"),
      },
        createElement("header", ui.at("head"),
          createElement("div", ui.at("titles"),
            createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
            !badDatesOnly && createElement("div", ui.at("scale"),
              createElement("span", ui.at("scale-label"), ui.say("less")),
              ...swatchStops.map((stop, lv) => createElement("span", {
                key: `s-${lv}`,
                ...ui.at("swatch", { level: lv, tone }),
                title: lv === 0 ? "0" : `≤ ${fmtVal(stop)}`,
              })),
              createElement("span", ui.at("scale-label"), ui.say("more"), anyActive ? ` (0–${fmtVal(scale.stops[3])}${unit ? ` ${ui.say(unit)}` : ""})` : ""))),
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
          : badDatesOnly
            ? createElement("p", { ...ui.at("error"), role: "alert" }, ui.say("badDates"))
            : tableMode.value && !frozen
              ? createElement("div", ui.at("table-wrap"),
                  createElement("table", ui.at("table"),
                    createElement("thead", null,
                      createElement("tr", null,
                        createElement("th", { scope: "col" }, ui.say("date")),
                        createElement("th", { scope: "col", "data-num": "" }, unit ? ui.say(unit) : ui.say("value")))),
                    createElement("tbody", null,
                      ...inputDays.map(cell => createElement("tr", {
                        key: cell.date,
                        "data-selected": selectedDate === cell.date ? "" : undefined,
                        "aria-current": selectedDate === cell.date ? "true" : undefined,
                      },
                        createElement("th", { scope: "row" }, cell.date),
                        createElement("td", { "data-num": "" }, describeCell(cell)))))))
              : [
                  !frozen && createElement("div", { ...ui.at("readout"), "aria-live": "polite" },
                    activeCell && createElement("span", ui.at("readout-date"), activeCell.date),
                    activeCell && createElement("strong", ui.at("readout-val"), describeCell(activeCell))),
                  createElement("div", {
                    ...ui.at("grid"),
                    role: "grid",
                    tabIndex: frozen ? undefined : 0,
                    "aria-labelledby": ui.id("title"),
                    "aria-activedescendant": activeCellId,
                    onKeyDown: onKey,
                    onFocus: onGridFocus,
                    onPointerLeave: frozen ? undefined : (event: PointerEvent) => { if (event.pointerType === "mouse") focus.value = null; },
                    onBlur: frozen ? undefined : () => { focus.value = null; },
                  },
                  createElement("svg", { ...ui.at("svg"), role: "presentation", width: svgW, height: svgH, viewBox: `0 0 ${svgW} ${svgH}` },
                    ...filteredMonths.map(m => createElement("text", {
                      key: `m-${m.week}`,
                      x: m.x,
                      y: Math.ceil(fontPx),
                      fill: "var(--orbit-soft)",
                      class: "orbit-heatmap-tick",
                      "aria-hidden": "true",
                    }, m.text)),
                    ...[0, 2, 4].map(d => createElement("text", {
                      key: `d-${d}`,
                      x: leftPad - 6,
                      y: round1(topPad + d * step + cellSize / 2),
                      "text-anchor": "end",
                      "dominant-baseline": "central",
                      fill: "var(--orbit-soft)",
                      class: "orbit-heatmap-tick",
                      "aria-hidden": "true",
                    }, dayLabels[d])),
                    ...Array.from({ length: 7 }, (_, day) => createElement("g", {
                      key: `row-${day}`,
                      role: "row",
                    },
                      createElement("title", null, dayLabels[day]),
                      ...Array.from({ length: shownWeeks }, (_, wi) => {
                        const week = startWeek + wi;
                        const cell = byCoord.get(`${week}:${day}`);
                        const value = cell ? cell.value : 0;
                        const isInstead = value === null && Boolean(cell?.instead);
                        const isUnmeasured = value === null && !isInstead;
                        const isNeg = value !== null && value < 0;
                        const lv = isInstead ? insteadScale.level(cell!.instead!.value) : value === null ? 0 : scale.level(value);
                        const isFocus = active?.col === week && active?.row === day;
                        const isSel = Boolean(selectedDate && cell?.date === selectedDate);
                        const x = round1(leftPad + wi * step);
                        const y = round1(topPad + day * step);
                        const label = cell ? `${cell.date}: ${describeCell(cell)}` : "";
                        return createElement("rect", {
                          key: `${week}-${day}`,
                          id: cell ? ui.id(`c-${week}-${day}`) : undefined,
                          role: "gridcell",
                          "aria-selected": isSel ? "true" : "false",
                          x,
                          y,
                          width: cellSize,
                          height: cellSize,
                          rx: 2,
                          class: "orbit-heatmap-cell",
                          "data-level": lv,
                          "data-tone": tone,
                          "data-state": isUnmeasured ? "unmeasured" : undefined,
                          "data-instead": isInstead ? "" : undefined,
                          "data-negative": isNeg ? "" : undefined,
                          "data-focus": isFocus ? "" : undefined,
                          "data-selected": isSel ? "" : undefined,
                          onPointerEnter: frozen || !cell ? undefined : () => { focus.value = { row: day, col: week }; },
                          onPointerDown: frozen || !cell ? undefined : () => { focus.value = { row: day, col: week }; },
                          onClick: frozen || !cell ? undefined : () => {
                            focus.value = { row: day, col: week };
                            if (onPick) onPick({ row: day, col: week, key: cell.date, label: [cell.date, cell.date], value, ...(cell.instead ? { instead: cell.instead } : {}) });
                          },
                        }, label ? createElement("title", null, label) : null);
                      }))))),
                  !anyActive && createElement("p", ui.at("empty"), ui.say(empty ?? WORDS.empty)),
                ]);
    }

    const nRows = rows.length, nCols = columns.length;
    const missingAxes = !loading && (nRows === 0 || nCols === 0) && (days.length > 0 || cells.length > 0);
    const byKey = new Map<string, number | null>(cells.map(c => [`${c.row}:${c.col}`, c.value === null ? null : Number.isFinite(c.value) ? c.value : null]));
    const allVals = cells.map(c => c.value).filter((v): v is number => v !== null && Number.isFinite(v));
    const anyActive = allVals.some(v => v !== 0);
    const scale = heatScale(allVals);

    const rowTexts = rows.map(r => inLanguage(compact ? (r.short ?? r.label) : r.label, lang));
    const colTexts = columns.map(c => inLanguage(compact ? (c.short ?? c.label) : c.label, lang));
    const maxRowW = Math.max(0, ...rowTexts.map(t => measure(t, fontPx, 400)));
    const rowColW = clamp(Math.ceil(maxRowW) + 12, 48, Math.min(168, Math.round(boxW * 0.36)));
    const shownRowTexts = rowTexts.map(t => truncateText(measure, t, rowColW - 10, fontPx, 400));

    const maxColW = Math.max(0, ...colTexts.map(t => measure(t, fontPx, 400)));
    const availW = Math.max(100, boxW - rowColW);
    const gap = 2;
    const fitCellW = nCols > 0 ? Math.floor((availW - 8) / nCols) - gap : 18;
    const useVerticalCols = maxColW > 34;
    const minVertStep = Math.ceil(fontPx * 1.4) + 6;
    const cellW = useVerticalCols
      ? clamp(fitCellW, Math.max(16, minVertStep - gap), 32)
      : clamp(fitCellW, Math.max(14, Math.ceil(maxColW) + 4), 28);
    const cellH = Math.max(Math.ceil(fontPx * 1.25), clamp(cellW, 18, 26));
    const stepX = cellW + gap, stepY = cellH + gap;
    const maxHeaderLen = useVerticalCols ? Math.min(116, Math.max(44, Math.ceil(maxColW) + 2)) : 0;
    const shownColTexts = useVerticalCols ? colTexts.map(t => truncateText(measure, t, maxHeaderLen, fontPx, 400)) : colTexts;
    const topPad = useVerticalCols ? maxHeaderLen + 10 : Math.ceil(fontPx * 1.45) + 6;
    const firstColHalf = nCols > 0 ? (useVerticalCols ? fontPx / 2 : measure(shownColTexts[0]!, fontPx, 400) / 2) : 0;
    const lastColHalf = nCols > 0 ? (useVerticalCols ? fontPx / 2 : measure(shownColTexts[nCols - 1]!, fontPx, 400) / 2) : 0;
    const gridLeft = Math.ceil(Math.max(2, firstColHalf - cellW / 2 + 2));
    const rightNeed = nCols > 0 ? gridLeft + (nCols - 1) * stepX + cellW / 2 + lastColHalf + 4 : 4;
    const svgW = Math.ceil(Math.max(gridLeft + Math.max(1, nCols) * stepX + 4, rightNeed));
    const svgH = topPad + Math.max(1, nRows) * stepY + 4;

    const isSelectedCell = (rIdx: number, cIdx: number): boolean => {
      if (!selected) return false;
      if (typeof selected === "string") return `${rows[rIdx]?.id}:${columns[cIdx]?.id}` === selected;
      return selected.row === rIdx && selected.col === cIdx;
    };

    const describeVal = (val: number | null): string => (val === null ? ui.say("unmeasured") : `${fmtVal(val)}${unit ? ` ${ui.say(unit)}` : ""}`);

    const active = focus.value;
    const activeRow = active && active.row < nRows ? rows[active.row] : null;
    const activeCol = active && active.col < nCols ? columns[active.col] : null;
    const activeVal = active ? (byKey.has(`${active.row}:${active.col}`) ? byKey.get(`${active.row}:${active.col}`)! : 0) : null;
    const activeCellId = active && activeRow && activeCol ? ui.id(`m-${active.row}-${active.col}`) : undefined;

    const startMatrixFocus = () => {
      if (selected && typeof selected !== "string" && selected.row < nRows && selected.col < nCols) return selected;
      return { row: 0, col: 0 };
    };

    const onMatrixKey = (event: KeyboardEvent) => {
      if (composing(event) || event.altKey || event.ctrlKey || event.metaKey || frozen || nRows === 0 || nCols === 0) return;
      const cur = focus.peek() ?? startMatrixFocus();
      let { row, col } = cur;
      if (event.key === "ArrowLeft") col = clamp(col - 1, 0, nCols - 1);
      else if (event.key === "ArrowRight") col = clamp(col + 1, 0, nCols - 1);
      else if (event.key === "ArrowUp") row = clamp(row - 1, 0, nRows - 1);
      else if (event.key === "ArrowDown") row = clamp(row + 1, 0, nRows - 1);
      else if (event.key === "Home") col = 0;
      else if (event.key === "End") col = nCols - 1;
      else if (event.key === "Enter") {
        event.preventDefault();
        focus.value = cur;
        const rItem = rows[row], cItem = columns[col];
        const v = byKey.has(`${row}:${col}`) ? byKey.get(`${row}:${col}`)! : 0;
        if (rItem && cItem && onPick) onPick({ row, col, key: `${rItem.id}:${cItem.id}`, label: [`${rItem.label[0]} · ${cItem.label[0]}`, `${rItem.label[1]} · ${cItem.label[1]}`], value: v });
        return;
      } else return;
      event.preventDefault();
      focus.value = { row, col };
    };

    const onMatrixFocus = () => {
      if (frozen || nRows === 0 || nCols === 0) return;
      if (focus.peek() === null) focus.value = startMatrixFocus();
    };

    const swatchStops = [0, scale.stops[0], scale.stops[1], scale.stops[2], scale.stops[3]];

    return createElement("section", {
      ...ui.at(undefined, { mode: "matrix", tone, loading, empty: !loading && !missingAxes && !anyActive, frozen }),
      ref: root,
      role: "group",
      "aria-labelledby": ui.id("title"),
    },
      createElement("header", ui.at("head"),
        createElement("div", ui.at("titles"),
          createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
          !missingAxes && createElement("div", ui.at("scale"),
            createElement("span", ui.at("scale-label"), ui.say("less")),
            ...swatchStops.map((stop, lv) => createElement("span", {
              key: `s-${lv}`,
              ...ui.at("swatch", { level: lv, tone }),
              title: lv === 0 ? "0" : `≤ ${fmtVal(stop)}`,
            })),
            createElement("span", ui.at("scale-label"), ui.say("more"), anyActive ? ` (0–${fmtVal(scale.stops[3])}${unit ? ` ${ui.say(unit)}` : ""})` : ""))),
        !frozen && !loading && nRows > 0 && nCols > 0 && createElement("div", ui.at("tools"),
          createElement(UnfoldingAction, {
            icon: "table-2",
            label: tableMode.value ? WORDS.asChart : WORDS.asTable,
            pressed: tableMode.value,
            onPress: () => { tableMode.value = !tableMode.value; },
          }))),
      loading
        ? createElement("div", { ...ui.at("loading"), role: "status" }, ui.say("loading"))
        : missingAxes
          ? createElement("p", { ...ui.at("error"), role: "alert" }, ui.say("missingAxes"))
          : tableMode.value && !frozen
            ? createElement("div", ui.at("table-wrap"),
                createElement("table", ui.at("table"),
                  createElement("thead", null,
                    createElement("tr", null,
                      createElement("th", { scope: "col" }, "—"),
                      ...columns.map(col => createElement("th", { key: col.id, scope: "col", "data-num": "" }, inLanguage(col.short ?? col.label, lang))))),
                  createElement("tbody", null,
                    ...rows.map((row, rIdx) => createElement("tr", { key: row.id },
                      createElement("th", { scope: "row" }, inLanguage(row.label, lang)),
                      ...columns.map((col, cIdx) => {
                        const v = byKey.has(`${rIdx}:${cIdx}`) ? byKey.get(`${rIdx}:${cIdx}`)! : 0;
                        return createElement("td", {
                          key: col.id,
                          "data-num": "",
                          "data-selected": isSelectedCell(rIdx, cIdx) ? "" : undefined,
                        }, v === null ? ui.say("unmeasured") : fmtVal(v));
                      }))))))
            : [
                !frozen && createElement("div", { ...ui.at("readout"), "aria-live": "polite" },
                  activeRow && activeCol && createElement("span", ui.at("readout-date"), `${inLanguage(activeRow.label, lang)} · ${inLanguage(activeCol.label, lang)}`),
                  activeRow && activeCol && createElement("strong", ui.at("readout-val"), describeVal(activeVal))),
                nRows > 0 && nCols > 0 && createElement("div", {
                  ...ui.at("grid"),
                  role: "grid",
                  tabIndex: frozen ? undefined : 0,
                  "aria-labelledby": ui.id("title"),
                  "aria-activedescendant": activeCellId,
                  onKeyDown: onMatrixKey,
                  onFocus: onMatrixFocus,
                  onPointerLeave: frozen ? undefined : (event: PointerEvent) => { if (event.pointerType === "mouse") focus.value = null; },
                  onBlur: frozen ? undefined : () => { focus.value = null; },
                },
                createElement("div", ui.at("matrix-wrap"),
                  createElement("div", {
                    ...ui.at("rows"),
                    "aria-hidden": "true",
                    style: { inlineSize: px(rowColW), paddingBlockStart: px(topPad) },
                  },
                    ...rows.map((row, rIdx) => createElement("span", {
                      key: row.id,
                      ...ui.at("row-label"),
                      title: inLanguage(row.label, lang),
                      style: { blockSize: px(cellH), marginBlockEnd: px(gap) },
                    }, shownRowTexts[rIdx]))),
                  createElement("div", ui.at("scroll"),
                    createElement("svg", { ...ui.at("svg"), role: "presentation", width: svgW, height: svgH, viewBox: `0 0 ${svgW} ${svgH}` },
                      ...columns.map((col, cIdx) => {
                        const cx = round1(gridLeft + cIdx * stepX + cellW / 2);
                        const ty = useVerticalCols ? topPad - 6 : Math.ceil(fontPx * 1.1);
                        return createElement("text", {
                          key: `c-${col.id}`,
                          x: cx,
                          y: ty,
                          "text-anchor": useVerticalCols ? "start" : "middle",
                          "dominant-baseline": useVerticalCols ? "central" : undefined,
                          transform: useVerticalCols ? `rotate(-90 ${cx} ${ty})` : undefined,
                          fill: "var(--orbit-soft)",
                          class: "orbit-heatmap-tick",
                          "aria-hidden": "true",
                        },
                          createElement("title", null, inLanguage(col.label, lang)),
                          shownColTexts[cIdx]);
                      }),
                      ...rows.map((row, rIdx) => createElement("g", {
                        key: `r-${row.id}`,
                        role: "row",
                      },
                        createElement("title", null, inLanguage(row.label, lang)),
                        ...columns.map((col, cIdx) => {
                          const value = byKey.has(`${rIdx}:${cIdx}`) ? byKey.get(`${rIdx}:${cIdx}`)! : 0;
                          const isUnmeasured = value === null;
                          const isNeg = value !== null && value < 0;
                          const lv = value === null ? 0 : scale.level(value);
                          const isFocus = active?.row === rIdx && active?.col === cIdx;
                          const isSel = isSelectedCell(rIdx, cIdx);
                          const cellLabel = `${inLanguage(row.label, lang)} · ${inLanguage(col.label, lang)}: ${describeVal(value)}`;
                          return createElement("rect", {
                            key: `${rIdx}-${cIdx}`,
                            id: ui.id(`m-${rIdx}-${cIdx}`),
                            role: "gridcell",
                            "aria-selected": isSel ? "true" : "false",
                            x: round1(gridLeft + cIdx * stepX),
                            y: round1(topPad + rIdx * stepY),
                            width: cellW,
                            height: cellH,
                            rx: 2,
                            class: "orbit-heatmap-cell",
                            "data-level": lv,
                            "data-tone": tone,
                            "data-state": isUnmeasured ? "unmeasured" : undefined,
                            "data-negative": isNeg ? "" : undefined,
                            "data-focus": isFocus ? "" : undefined,
                            "data-selected": isSel ? "" : undefined,
                            onPointerEnter: frozen ? undefined : () => { focus.value = { row: rIdx, col: cIdx }; },
                            onPointerDown: frozen ? undefined : () => { focus.value = { row: rIdx, col: cIdx }; },
                            onClick: frozen ? undefined : () => {
                              focus.value = { row: rIdx, col: cIdx };
                              if (onPick) onPick({ row: rIdx, col: cIdx, key: `${row.id}:${col.id}`, label: [`${row.label[0]} · ${col.label[0]}`, `${row.label[1]} · ${col.label[1]}`], value });
                            },
                          }, createElement("title", null, cellLabel));
                        }))))))),
                !anyActive && createElement("p", ui.at("empty"), ui.say(empty ?? WORDS.empty)),
              ]);
  };
});
