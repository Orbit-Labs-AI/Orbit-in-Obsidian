import type { CellTable as Table, ChartPart, KindCode, Said, Shown, TableSource as Source, Values } from "../../contracts/component.ts";
import type { Answer } from "../../contracts/metrics.ts";
import { column, isNumbers, nameOf, numberIn, rowsIn, timeColumn, unitOf } from "../../shared/block/columns.ts";
import { period, saysPeriod, saysSpan, span, type Period } from "../../shared/block/days.ts";
import { limits } from "../../shared/block/limits.ts";
import { METRIC, source } from "../../shared/block/sources.ts";
import { amount, choice, name, nameList, text, type Amount } from "../../shared/block/values.ts";
import { words } from "../../shared/block/words.ts";
import { both, dayOnPaper, say } from "../../shared/block/say.ts";
import { addDays, weekday } from "../../shared/day.ts";
import { no, noNumbers, quote, statistics } from "./numbers.ts";

function grouped(days: readonly string[], step: string) {
  const groups = new Map<string, number[]>();
  days.forEach((day, i) => {
    const key = step === "week" ? addDays(day, 1 - weekday(day)) : step === "month" ? day.slice(0, 7) : day;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(i);
  });
  return groups;
}

const inOrder = (cells: readonly string[]): boolean => cells.length > 3 && cells.every(cell => /^\s*(?:\d{4}(?:[-/.年]\s*\d{1,2}(?:[-/.月]\s*\d{1,2}\s*日?|\s*月)?|\s*年)?|\d{1,2}\s*(?:月|日|号|时|点)|W\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?)\s*$/iu.test(cell));


const HOW = [{ id: "bars", words: words("Bars", "柱形"), also: ["bar", "column", "columns", "柱状图", "柱形图", "条形图"] }, { id: "lines", words: words("Lines", "折线"), also: ["line", "trend", "折线图", "曲线"] }, { id: "heatmap", words: words("Heatmap", "热力图"), also: ["heat map", "heat"] }];
const bounds = { ...amount(), says: words("two ends: `0 to 100`", "两头都要写：`0 to 100`"), read: (raw: string) => { const got = amount().read(raw); return "value" in got && (got.value.from === undefined || got.value.to === undefined || got.value.from >= got.value.to) ? { wrong: words("A scale has two ends, for example 0 to 100.", "刻度要写两头，例如 0 to 100。") } : got; } };
const STEP = [{ id: "day", words: words("Day", "天") }, { id: "week", words: words("Week", "周") }, { id: "month", words: words("Month", "月") }];

const isMetrics = (values: Values): boolean => { const from = values["from"] as Source | undefined, show = values["show"] as readonly string[] | undefined; return from ? "statistics" in from : show?.length ? show.every(one => METRIC.test(one)) : false; };

const drawn = (values: Values, table: Table): { by: number; show: number[] } => {
  const by = values["by"] === undefined ? 0 : column(table, values["by"] as string);
  return { by, show: (values["show"] as readonly string[] | undefined)?.map(one => column(table, one)) ?? table.columns.map((_, at) => at).filter(at => at !== by && isNumbers(table, at)) };
};

export const chartCode: KindCode<Values, Answer | null> = {
  lines: {
    show: { words: words("Show", "显示"), also: ["y", "values", "series", "columns", "数据", "数值"], takes: nameList("column", words("up to five columns of the table, with commas", "最多五列，写列名，用逗号隔开")), without: words("every column with numbers", "所有是数字的列") },
    by: { words: words("By", "按"), also: ["x", "along", "category", "categories", "横轴"], takes: name("column", words("the column that stands along the bottom", "横轴用哪一列")), without: words("the first column", "第一列") },
    from: { words: words("From", "数据来源"), also: ["source", "data", "来自", "来源"], takes: source(true), without: words("the table above", "上面的表") },
    in: { words: words("In", "时间"), also: ["range", "period", "since", "范围", "时间范围"], takes: period(), without: words("all there is", "全部") },
    as: { words: words("As", "画成"), also: ["type", "style", "kind", "图形"], takes: choice(HOW), without: words("lines when the bottom is time, else bars", "横轴是时间时画折线，否则画柱形") },
    unit: { words: words("Unit", "单位"), takes: text(12), without: words("what stands in brackets behind the column's name", "列名后面括号里的单位") },
    scale: { words: words("Scale", "刻度"), also: ["range of values", "domain", "刻度范围"], takes: bounds, without: words("from zero, or from the lowest to the highest in a heatmap", "从零开始；热力图从最低到最高") },
  },
  check(values, table) {
    const by = values["by"] as string | undefined, show = values["show"] as readonly string[] | undefined, when = values["in"] as Period | undefined;
    if (when === null) return no("in", "A chart needs a span of time here, not `none`.", "这里要写一段时间，不能写 `none`。", null);
    if (show && show.length > limits.series) return no("show", `Five lines or colours can be told apart; here are ${show.length}.`, `一张图最多五条线或五种颜色，这里有 ${show.length} 列。`);
    if (show?.some(one => METRIC.test(one)) && !isMetrics(values)) return no("show", "One chart takes either columns of a table or metrics, not both.", "一张图要么用表格的列，要么用指标，不能混在一起。");
    if (isMetrics(values)) {
      if (!show?.length) return no("from", "Say which metrics: `show: task.done`.", "还要写明是哪几个指标，例如 `show: task.done`。");
      if (values["unit"] !== undefined) return no("unit", "A metric has its own unit.", "指标自带单位，不用写。", null);
      return by !== undefined && !STEP.some(one => one.id === by) ? no("by", "Metrics go by day, week or month.", "指标只能按 day（天）、week（周）或 month（月）。") : [];
    }
    if (!table) return [];
    if (when !== undefined) { const time = timeColumn(table, by ?? table.columns[0]); if ("says" in time) return [{ at: "in", says: time.says }]; }
    const { show: at } = drawn(values, table), empty = at.filter(one => noNumbers(table, one)).map(one => table.columns[one]!);
    if (show && empty.length) return no("show", `${quote(empty, false)} has other text than numbers.`, `${quote(empty, true)}里不全是数字，画不了。`);
    const units = [...new Set(at.map(one => unitOf(table.columns[one]!)))], own = values["unit"] as string | undefined;
    if (own !== undefined ? units.some(one => one && one !== own) : units.length > 1) {
      const first = table.columns[at.find(one => unitOf(table.columns[one]!)) ?? at[0]!]!;
      return no(own !== undefined ? "unit" : show ? "show" : "chart", `These columns count different things (${units.map(one => one ? `“${one}”` : "no unit").join(", ")}), and one scale can't show both. Take one, for example \`show: ${first}\`${units.includes("") ? ", or write `unit: …` if it is the same for all" : ""}.`, `这几列的单位不同（${units.map(one => one ? `“${one}”` : "没写单位").join("、")}），一把刻度量不了两样东西。只画一种，例如 \`show: ${first}\`${units.includes("") ? "；如果其实一样，写一行 `unit: …`" : ""}。`);
    }
    return [];
  },
  wants(values, here) {
    if (isMetrics(values)) return { ask: statistics([...(values["show"] as readonly string[])], values["in"] as Period | undefined, here, true) };
    return { table: (values["from"] as Source | undefined) ?? { table: "above" } };
  },
  shows(values, { answer: data, table }, here, title): Shown {
    let across: string[] = [], series: { name: string; values: (number | null)[] }[] = [], unit = (values["unit"] as string | undefined) ?? "", time = true, left = 0;
    const notes: Said[] = [], when = values["in"] as Period | undefined;
    if (data) {
      const groups = grouped(data.days ?? [], (values["by"] as string | undefined) ?? "day");
      const entries = [...groups].slice(-limits.places);
      across = entries.map(([key]) => key);
      series = data.figures.map(one => ({
        name: here.nameOf(one.metric),
        values: entries.map(([, indices]) => indices.reduce<number | null>((sum, at) => {
          const n = one.days?.[at];
          return n == null || sum === null ? null : sum + n;
        }, 0)),
      }));
      notes.push(...data.coverage.says.map(note => note[here.language]));
      if (groups.size > entries.length) notes.push(say(here, `Only the last ${entries.length} of ${groups.size} periods are drawn`, `只画了最后 ${entries.length} 期，共 ${groups.size} 期`));
    } else if (table) {
      const { by, show } = drawn(values, table), rows = rowsIn(table, when ? span(when, here.today) : null, values["by"] as string | undefined ?? table.columns[0]);
      time = inOrder(rows.map(row => row[by] ?? ""));
      const seen = rows.length <= limits.places ? rows : time ? rows.slice(-limits.places) : rows.slice(0, limits.places), columns = show.slice(0, limits.series);
      left = rows.length - seen.length;
      if (left) notes.push(say(here, `Only the ${time ? "last" : "first"} ${seen.length} of ${rows.length} rows are drawn`, `只画了${time ? "最后" : "前"} ${seen.length} 行，共 ${rows.length} 行`));
      if (show.length > columns.length) notes.push(say(here, `Not drawn: ${show.slice(limits.series).map(at => nameOf(table.columns[at]!)).join(", ")}`, `没有画：${show.slice(limits.series).map(at => nameOf(table.columns[at]!)).join("、")}`));
      across = seen.map(row => (row[by] ?? "").trim());
      series = columns.map(at => ({ name: nameOf(table.columns[at]!), values: seen.map(row => numberIn(row[at] ?? "")) }));
      unit ||= columns.map(at => unitOf(table.columns[at]!)).find(Boolean) ?? "";
    }
    if (when) notes.unshift(both(say(here, saysPeriod(when, "en"), saysPeriod(when, "zh")), saysSpan(when, here.today, here.language, day => dayOnPaper(day, here))));
    const how = (values["as"] as ChartPart["as"] | undefined) ?? (time ? "lines" : "bars"), scale = values["scale"] as Amount | undefined;
    if (scale) notes.push(say(here, "This chart uses an automatic scale.", "此图使用自动刻度。"));
    const filled = series.some(one => one.values.some(value => value !== null));
    const from = values["from"] as Source | undefined, inNote = !data && !(from && "link" in from && !from.link.startsWith("#"));
    const part: ChartPart = { part: "chart", as: how, unit, across, series, ...(inNote ? { inNote: true as const } : {}), ...(scale ? { scale: [scale.from!, scale.to!] as const } : {}) };
    const list = series.map(one => one.name).join(say(here, ", ", "、"));
    return { title, says: say(here, `Chart (${how}) of ${list}, ${across[0] ?? ""} to ${across.at(-1) ?? ""}`, `${HOW.find(one => one.id === how)!.words.zh.replace(/图$/u, "")}图：${list}，${across[0] ?? ""}到${across.at(-1) ?? ""}`), parts: filled ? [part] : [], ...(notes.length ? { notes } : {}), ...(data || when ? { alive: true as const } : {}), ...(filled ? {} : { empty: say(here, "There are no numbers to draw yet.", "还没有可以画的数字。") }) };
  },
};
