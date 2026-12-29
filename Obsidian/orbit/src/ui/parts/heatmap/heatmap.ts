import { createElement } from "preact";
import { buildCalendar, MONTHS, type HeatDay, type HeatInstead } from "../../chart-dates.ts";
import { chartFrame, chartRow, chartTable, numberCell, numberHeading } from "../../chart-frame.ts";
import {
  clamp,
  valueFormatter,
  heatScale,
  round1,
  truncateText,
  type HeatScale,
  type ValueFormat,
} from "../../charts.ts";
import { component, state, type State } from "../../component.ts";
import { composing } from "../../layers.ts";
import { px } from "../../place.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";

export type { HeatDay, HeatInstead } from "../../chart-dates.ts";

export type HeatAxis = { readonly id: string; readonly label: Words; readonly short?: Words };
export type HeatCell = { readonly row: number; readonly col: number; readonly value: number | null };
export type HeatPicked = { readonly row: number; readonly col: number; readonly key: string; readonly label: Words; readonly value: number | null; readonly instead?: HeatInstead };
export type HeatSelected = string | { readonly row: number; readonly col: number };

const WEEKDAYS: readonly Words[] = [
  ["一", "Mon"], ["二", "Tue"], ["三", "Wed"], ["四", "Thu"], ["五", "Fri"], ["六", "Sat"], ["日", "Sun"],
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
    /** Whether the table stands there, where the sign for it is outside of the chart. */
    table: s.optional(s.own<State<boolean>>()),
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
    frozen: ["静态导出", "Static export"],
  },
}, ui => {
  const { at, say, id } = ui;
  const tick = { fill: "var(--orbit-soft)", class: "orbit-heatmap-tick", "aria-hidden": "true" } as const;
  const svg = (width: number, height: number) => ({
    ...at("svg"), role: "presentation", width, height, viewBox: `0 0 ${width} ${height}`,
  });
  const frame = chartFrame(ui, 540, () => ui.props.value.table);
  type Position = { row: number; col: number };
  const focus = state<Position | null>(null);
  const offset = state(0);

  return ({ title, unit, format, mode, days = [], rows = [], columns = [], cells = [], selected, tone, loading, frozen, empty, onPick }) => {
    const lang = ui.host.language.value;
    const { boxW, compact, fontPx, measure } = frame.metrics();
    const fmtVal = valueFormatter(lang, format);
    const unitText = unit ? ` ${say(unit)}` : "";
    const widthOf = (label: string) => measure(label, fontPx, 400);
    const widest = (labels: readonly string[]) => Math.max(0, ...labels.map(widthOf));
    const axisText = ({ short, label }: HeatAxis) => say(compact ? short ?? label : label);
    const shorten = (label: string, max: number) => truncateText(measure, label, max, fontPx, 400);
    const scaleKey = (scale: HeatScale, anyActive: boolean) => createElement("div", at("scale"),
      createElement("span", at("scale-label"), say("less")),
      ...[0, ...scale.stops].map((stop, lv) => createElement("span", {
        key: `s-${lv}`,
        ...at("swatch", { level: lv, tone }),
        title: lv === 0 ? "0" : `≤ ${fmtVal(stop)}`,
      })),
      createElement("span", at("scale-label"), say("more"), anyActive ? ` (0–${fmtVal(scale.stops[3])}${unitText})` : ""));

    const active = focus.value;
    const describeVal = (val: number | null): string => val === null ? say("unmeasured") : `${fmtVal(val)}${unitText}`;
    const panel = (scale: HeatScale, hasData: boolean, showTools: boolean, error: Words | false) => ({
      title, loading, hasData, frozen, empty, error, showTools, keepEmptyPlot: true, states: { mode, tone },
      caption: !error && scaleKey(scale, hasData),
    });
    const readout = (name?: string, value?: string) => createElement("div", { ...at("readout"), "aria-live": "polite" },
      name !== undefined && createElement("span", at("readout-date"), name),
      value !== undefined && createElement("strong", at("readout-val"), value));
    const grid = ({
      nRows, nCols, first = 0, last = nCols - 1, start, pick, reveal, activeCellId, width, height,
    }: {
      nRows: number; nCols: number; first?: number; last?: number;
      start(): Position; pick(row: number, col: number): void; reveal?(col: number): void;
      activeCellId: string | undefined; width: number; height: number;
    }) => {
      const enabled = !frozen && nRows > 0 && nCols > 0;
      const onKeyDown = (event: KeyboardEvent) => {
        if (!enabled || composing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
        const cur = focus.peek() ?? start();
        let { row, col } = cur;
        const { key } = event;
        if (key === "ArrowLeft" || key === "ArrowRight") col = clamp(col + (key === "ArrowLeft" ? -1 : 1), 0, nCols - 1);
        else if (key === "ArrowUp" || key === "ArrowDown") row = clamp(row + (key === "ArrowUp" ? -1 : 1), 0, nRows - 1);
        else if (key === "Home") col = first;
        else if (key === "End") col = last;
        else if (key === "Enter") {
          event.preventDefault();
          focus.value = cur;
          pick(row, col);
          return;
        } else return;
        event.preventDefault();
        focus.value = { row, col };
        reveal?.(col);
      };
      const props = {
        ...at("grid"), role: "grid", tabIndex: frozen ? undefined : 0,
        "aria-labelledby": id("title"), "aria-activedescendant": activeCellId,
        onKeyDown,
        onFocus: () => { if (enabled && focus.peek() === null) focus.value = start(); },
        onPointerLeave: frozen ? undefined : (event: PointerEvent) => { if (event.pointerType === "mouse") focus.value = null; },
        onBlur: frozen ? undefined : () => { focus.value = null; },
      };
      const rect = (row: number, col: number, x: number, y: number, value: number | null, level: number, chosen: boolean, label: string, instead = false) => {
        const key = mode === "calendar" ? `${col}-${row}` : `${row}-${col}`;
        const point = frozen || !label ? undefined : () => { focus.value = { row, col }; };
        return createElement("rect", {
          key, id: label ? id(`${mode === "calendar" ? "c" : "m"}-${key}`) : undefined,
          role: "gridcell", "aria-selected": chosen ? "true" : "false",
          x: round1(x), y: round1(y), width, height, rx: 2,
          class: "orbit-heatmap-cell", "data-level": level, "data-tone": tone,
          "data-state": value === null && !instead ? "unmeasured" : undefined,
          "data-instead": instead ? "" : undefined,
          "data-negative": value !== null && value < 0 ? "" : undefined,
          "data-focus": active?.row === row && active?.col === col ? "" : undefined,
          "data-selected": chosen ? "" : undefined,
          onPointerEnter: point, onPointerDown: point,
          onClick: point && (() => { point(); pick(row, col); }),
        }, label ? createElement("title", null, label) : null);
      };
      return { props, rect };
    };

    if (mode === "calendar") {
      const cal = buildCalendar(days);
      const badDatesOnly = !loading && days.length > 0 && cal.weeks === 0 && cal.invalidCount > 0;
      const totalWeeks = cal.weeks;
      const allVals = cal.cells.map(c => c.value).filter((v): v is number => v !== null);
      const insteadVals = cal.cells.filter(c => c.value === null && c.instead).map(c => c.instead!.value);
      const anyActive = allVals.some(v => v !== 0) || insteadVals.some(v => v !== 0);
      const scale = heatScale(allVals);
      const insteadScale = heatScale(insteadVals);

      const dayLabels = WEEKDAYS.map(day => say(day)), labeledDays = [0, 2, 4];
      const leftPad = Math.ceil(widest(labeledDays.map(day => dayLabels[day]!))) + 8;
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

      const describeCell = (cell: HeatDay): string => cell.value === null && cell.instead
        ? `${fmtVal(cell.instead.value)} ${say(cell.instead.unit)} (${say("instead")})`
        : describeVal(cell.value);
      const activeCell = active ? byCoord.get(`${active.col}:${active.row}`) ?? null : null;
      const activeCellId = active && activeCell ? id(`c-${active.col}-${active.row}`) : undefined;

      const endWeek = startWeek + shownWeeks;
      const visible = ({ week }: { week: number }) => week >= startWeek && week < endWeek;
      const startFocus = () => selectedCoord && visible(selectedCoord)
        ? { row: selectedCoord.day, col: selectedCoord.week }
        : { row: 0, col: endWeek - 1 };

      const { props, rect } = grid({
        nRows: 7, nCols: totalWeeks, first: startWeek, last: endWeek - 1,
        start: startFocus, activeCellId, width: cellSize, height: cellSize,
        pick(row, col) {
          const cell = byCoord.get(`${col}:${row}`);
          if (cell && onPick) onPick({ row, col, key: cell.date, label: [cell.date, cell.date], value: cell.value, ...(cell.instead ? { instead: cell.instead } : {}) });
        },
        reveal(col) {
          if (col < startWeek) offset.value = clamp(totalWeeks - shownWeeks - col, 0, maxOff);
          else if (col >= endWeek) offset.value = clamp(totalWeeks - col - 1, 0, maxOff);
        },
      });

      const visibleMonths = cal.monthStarts.filter(visible);
      const filteredMonths: { week: number; x: number; text: string }[] = [];
      let prevMonthRight = -Infinity;
      for (const m of visibleMonths) {
        const text = say(MONTHS[m.month]!);
        const w = widthOf(text);
        const x = round1(leftPad + (m.week - startWeek) * step);
        if (x >= prevMonthRight + 8 && x + w <= svgW - 2) {
          filteredMonths.push({ week: m.week, x, text });
          prevMonthRight = x + w;
        }
      }

      const renderTable = () => chartTable(at, say("date"),
        [numberHeading(unit ? say(unit) : say("value"))],
        cal.cells.filter(c => c.inInput).reverse().map(cell => chartRow(cell.date, cell.date, selectedDate === cell.date, numberCell(describeCell(cell)))));
      const page = Math.max(4, Math.floor(shownWeeks / 2));
      const nav = (label: "earlier" | "later", by: number, disabled: boolean) => createElement("button", {
        type: "button", ...at("nav-btn"), disabled,
        onClick: () => { offset.value = clamp(back + by, 0, maxOff); },
      }, say(label));
      return frame.section({
        ...panel(scale, anyActive, totalWeeks > 0, badDatesOnly && WORDS.badDates),
        tools: maxOff > 0 && !frame.table && createElement("span", at("nav"),
          nav("earlier", page, back >= maxOff), nav("later", -page, back <= 0)),
      }, renderTable, () => [
        !frozen && (activeCell ? readout(activeCell.date, describeCell(activeCell)) : readout()),
        createElement("div", props,
          createElement("svg", svg(svgW, svgH),
            ...filteredMonths.map(m => createElement("text", {
              key: `m-${m.week}`,
              x: m.x,
              y: Math.ceil(fontPx),
              ...tick,
            }, m.text)),
            ...labeledDays.map(d => createElement("text", {
              key: `d-${d}`,
              x: leftPad - 6,
              y: round1(topPad + d * step + cellSize / 2),
              "text-anchor": "end",
              "dominant-baseline": "central",
              ...tick,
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
                const level = isInstead ? insteadScale.level(cell!.instead!.value) : value === null ? 0 : scale.level(value);
                return rect(day, week, leftPad + wi * step, topPad + day * step, value, level,
                  Boolean(selectedDate && cell?.date === selectedDate), cell ? `${cell.date}: ${describeCell(cell)}` : "", isInstead);
              }))))),
      ]);
    }

    const nRows = rows.length, nCols = columns.length;
    const missingAxes = !loading && (nRows === 0 || nCols === 0) && (days.length > 0 || cells.length > 0);
    const byKey = new Map<string, number | null>(), allVals: number[] = [];
    for (const { row, col, value } of cells) {
      const measured = Number.isFinite(value) ? value : null;
      byKey.set(`${row}:${col}`, measured);
      if (measured !== null) allVals.push(measured);
    }
    const anyActive = allVals.some(v => v !== 0);
    const scale = heatScale(allVals);

    const rowTexts = rows.map(axisText), colTexts = columns.map(axisText);
    const maxRowW = widest(rowTexts);
    const rowColW = clamp(Math.ceil(maxRowW) + 12, 48, Math.min(168, Math.round(boxW * 0.36)));
    const shownRowTexts = rowTexts.map(t => shorten(t, rowColW - 10));

    const maxColW = widest(colTexts);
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
    const maxHeaderLen = useVerticalCols ? Math.min(124, Math.max(44, Math.ceil(maxColW) + 4)) : 0;
    const shownColTexts = useVerticalCols ? colTexts.map(t => shorten(t, maxHeaderLen)) : colTexts;
    const topPad = useVerticalCols ? maxHeaderLen + 16 : Math.ceil(fontPx * 1.45) + 6;
    const halfWidth = (column: number) => nCols > 0 ? (useVerticalCols ? fontPx : widthOf(shownColTexts[column]!)) / 2 : 0;
    const firstColHalf = halfWidth(0), lastColHalf = halfWidth(nCols - 1);
    const gridLeft = Math.ceil(Math.max(2, firstColHalf - cellW / 2 + 2));
    const rightNeed = nCols > 0 ? gridLeft + (nCols - 1) * stepX + cellW / 2 + lastColHalf + 4 : 4;
    const svgW = Math.ceil(Math.max(gridLeft + Math.max(1, nCols) * stepX + 4, rightNeed));
    const svgH = topPad + Math.max(1, nRows) * stepY + 4;

    const isSelectedCell = (rIdx: number, cIdx: number): boolean => {
      if (!selected) return false;
      if (typeof selected === "string") return `${rows[rIdx]?.id}:${columns[cIdx]?.id}` === selected;
      return selected.row === rIdx && selected.col === cIdx;
    };

    const valueAt = (row: number, col: number) => {
      const value = byKey.get(`${row}:${col}`);
      return value === undefined ? 0 : value;
    };
    const pair = (row: HeatAxis, col: HeatAxis) => `${say(row.label)} · ${say(col.label)}`;
    const activeRow = active && active.row < nRows ? rows[active.row] : null;
    const activeCol = active && active.col < nCols ? columns[active.col] : null;
    const activeVal = active ? valueAt(active.row, active.col) : null;
    const activeCellId = active && activeRow && activeCol ? id(`m-${active.row}-${active.col}`) : undefined;

    const startMatrixFocus = () => {
      if (selected && typeof selected !== "string" && selected.row < nRows && selected.col < nCols) return selected;
      return { row: 0, col: 0 };
    };

    const { props, rect } = grid({
      nRows, nCols, start: startMatrixFocus, activeCellId, width: cellW, height: cellH,
      pick(row, col) {
        const rItem = rows[row], cItem = columns[col];
        if (rItem && cItem && onPick) onPick({
          row, col, key: `${rItem.id}:${cItem.id}`, value: valueAt(row, col),
          label: [`${rItem.label[0]} · ${cItem.label[0]}`, `${rItem.label[1]} · ${cItem.label[1]}`],
        });
      },
    });
    const renderTable = () => chartTable(at, "—",
      columns.map(col => numberHeading(say(col.short ?? col.label), col.id)),
      rows.map((row, rIdx) => chartRow(row.id, say(row.label), false,
        ...columns.map((col, cIdx) => {
          const value = valueAt(rIdx, cIdx);
          return numberCell(value === null ? say("unmeasured") : fmtVal(value), col.id, isSelectedCell(rIdx, cIdx));
        }))));
    const hasAxes = nRows > 0 && nCols > 0;
    return frame.section(panel(scale, anyActive, hasAxes, missingAxes && WORDS.missingAxes), renderTable, () => [
      !frozen && (activeRow && activeCol ? readout(pair(activeRow, activeCol), describeVal(activeVal)) : readout()),
      hasAxes && createElement("div", props,
        createElement("div", at("matrix-wrap"),
          createElement("div", {
            ...at("rows"),
            "aria-hidden": "true",
            style: { inlineSize: px(rowColW), paddingBlockStart: px(topPad) },
          },
            ...rows.map((row, rIdx) => createElement("span", {
              key: row.id,
              ...at("row-label"),
              title: say(row.label),
              style: { blockSize: px(cellH), marginBlockEnd: px(gap) },
            }, shownRowTexts[rIdx]))),
          createElement("div", at("scroll"),
            createElement("svg", svg(svgW, svgH),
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
                  ...tick,
                }, shownColTexts[cIdx]);
              }),
              ...rows.map((row, rIdx) => createElement("g", {
                key: `r-${row.id}`,
                role: "row",
              },
                createElement("title", null, say(row.label)),
                ...columns.map((col, cIdx) => {
                  const value = valueAt(rIdx, cIdx);
                  return rect(rIdx, cIdx, gridLeft + cIdx * stepX, topPad + rIdx * stepY, value,
                    value === null ? 0 : scale.level(value), isSelectedCell(rIdx, cIdx),
                    `${pair(row, col)}: ${describeVal(value)}`);
                }))))))),
    ]);
  };
});
