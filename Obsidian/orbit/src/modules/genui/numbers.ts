import type { CellTable as Table, Figure as Item, Here, KindCode, Said, Shown, TableSource as Source, Values } from "../../contracts/component.ts";
import { listMetrics, recounted, type Answer } from "../../contracts/metrics.ts";
import { column, isNumbers, nameOf, numberIn, rowsIn, timeColumn, unitOf } from "../../shared/block/columns.ts";
import { period, saysPeriod, saysSpan, span, type Period } from "../../shared/block/days.ts";
import { figures, source, VERBS, type Figure } from "../../shared/block/sources.ts";
import { amount, type Amount } from "../../shared/block/values.ts";
import { same, words } from "../../shared/block/words.ts";
import { both, dayOnPaper, dayWords, now, numberWords, say } from "../../shared/block/say.ts";
import { daysBetween } from "../../shared/day.ts";

export function statistics(metrics: string[], when: Period | undefined, here: Here, chart = false) {
  const { from, to = here.today } = when ? span(when, here.today) : {};
  const days = from ? daysBetween(from, to) + 1 : undefined;
  return {
    read: listMetrics, renews: recounted,
    with: { metrics, to, ...(days === undefined ? {} : { days }), ...(chart ? { also: ["days"] } : {}) },
  };
}

export const noNumbers = (table: Table, at: number): boolean => table.rows.length > 0 && !isNumbers(table, at);
export const quote = (names: readonly string[], zh: boolean): string => names.map(one => `“${one}”`).join(zh ? "、" : ", ");
export const no = (at: string, en: string, zh: string, to?: string | null) => [{ at, says: words(en, zh), ...(to === undefined ? {} : { to }) }];

const goalOf = (value: number, goal: Amount, unit: string, here: Parameters<typeof say>[0]): NonNullable<Item["goal"]> => {
  const { from, to } = goal, most = to ?? from!, written = (one: number): string => numberWords(one, here.language) + (unit ? ` ${unit}` : "");
  return {
    says: from === to ? say(here, `goal ${written(from!)}`, `目标 ${written(from!)}`) : from === undefined ? say(here, `at most ${written(to!)}`, `至多 ${written(to!)}`) : to === undefined ? say(here, `at least ${written(from)}`, `至少 ${written(from)}`) : say(here, `${written(from)} to ${written(to)}`, `${written(from)}到 ${written(to)}`),
    share: most ? Math.max(0, Math.min(1, value / most)) : 0, met: (from === undefined || value >= from) && (to === undefined || from === to || value <= to),
  };
};
export const numbersCode: KindCode<Values, Answer | null> = {
  lines: {
    show: { words: words("Show", "显示"), also: ["metrics", "values", "数据"], needed: true, takes: figures() },
    from: { words: words("From", "数据来源"), also: ["source", "data", "来自", "来源"], takes: source(false), without: words("the table above", "上面的表") },
    in: { words: words("In", "时间"), also: ["range", "period", "时间范围"], takes: period(), without: words("this month for metrics, every row for a table", "指标按本月算，表格算全部的行") },
    goal: { words: words("Goal", "目标"), also: ["target", "of"], takes: amount(), without: words("no bar", "不画进度") },
  },
  check(values, table) {
    const show = values["show"] as readonly Figure[], when = values["in"] as Period | undefined, [first] = show;
    if (values["goal"] !== undefined && show.length > 1) return no("goal", "A goal belongs to one number; here are several.", "目标只能配一个数，这里有好几个。");
    if (values["goal"] !== undefined && first && ("days" in first || "verb" in first && first.verb === "latest")) return no("goal", "A goal needs a number that is counted; this one isn't.", "目标只能配统计出来的数，这个不是。", null);
    if (when === null) return no("in", "Numbers need a span of time here, not `none`.", "这里要写一段时间，不能写 `none`。", null);
    if (when !== undefined && show.every(one => "days" in one)) return no("in", "The days to a date don't depend on a span of time.", "离某天还有几天，和时间范围无关。", null);
    if (!table) return [];
    if (when !== undefined) { const time = timeColumn(table); if ("says" in time) return [{ at: "in", says: time.says }]; }
    const texts = show.flatMap(one => "verb" in one && one.verb !== "latest" && one.verb !== "different" && noNumbers(table, column(table, one.column)) ? [one.column] : []);
    return texts.length ? no("show", `${quote(texts, false)} has other text than numbers.`, `${quote(texts, true)}里不全是数字，算不了。`) : [];
  },
  wants(values, here) {
    const show = values["show"] as readonly Figure[], when = (values["in"] as Period | undefined) ?? { ref: "this-month" as const };
    const metrics = show.flatMap(one => "metric" in one ? [one.metric] : []);
    return { ...(metrics.length ? { ask: statistics(metrics, when, here) } : {}), ...(show.some(one => "verb" in one || "rows" in one) ? { table: (values["from"] as Source | undefined) ?? { table: "above" } } : {}) };
  },
  shows(values, { answer, table }, here, title): Shown {
    const goal = values["goal"] as Amount | undefined, asked = values["in"] as Period | undefined, when = asked ?? { ref: "this-month" as const }, show = values["show"] as readonly Figure[];
    const rows = table ? rowsIn(table, asked ? span(asked, here.today) : null) : [];
    const items = show.map((one): Item => {
      if ("days" in one) { const days = daysBetween(here.today, one.days), at = (day: string): string => say(here, `${days < 0 ? "since" : "until"} ${day}`, `${days < 0 ? "从" : "到"}${/^\d/.test(day) ? " " : ""}${day}`); return { label: both(at(dayWords(one.days, here, false)), at(dayOnPaper(one.days, here))), value: say(here, Math.abs(days) === 1 ? "1 day" : `${Math.abs(days)} days`, `${Math.abs(days)} 天`), means: one.days }; }
      if ("metric" in one) {
        const metric = answer?.figures.find(item => item.metric === one.metric);
        const label = here.nameOf(one.metric);
        if (!metric || metric.value === null) return { label, value: "—", means: say(here, "This number isn't counted here.", "这里没有统计这个数。") };
        const change = metric.before === null ? null : metric.value - metric.before;
        return {
          label, value: numberWords(metric.value, here.language), means: label,
          ...(change === null ? {} : { change: change === 0 ? say(here, "as before", "和上期一样") : say(here, `${change > 0 ? "+" : "−"}${numberWords(Math.abs(change), "en")} on the time before`, `比上期${change > 0 ? "多" : "少"} ${numberWords(Math.abs(change), "zh")}`) }),
          ...(goal ? { goal: goalOf(metric.value, goal, "", here) } : {}),
        };
      }
      if ("rows" in one) return { label: say(here, "rows", "记录"), value: numberWords(rows.length, here.language) + say(here, "", " 条"), means: say(here, "rows in the table", "表格里的行数"), ...(goal ? { goal: goalOf(rows.length, goal, "", here) } : {}) };
      const at = table ? column(table, one.column) : -1, head = table?.columns[at] ?? one.column, cells = rows.map(row => (row[at] ?? "").trim()).filter(Boolean), found = cells.map(numberIn).filter(value => value !== null), unit = unitOf(head);
      const label = say(here, `${VERBS[one.verb].en} ${nameOf(head)}`, one.verb === "sum" ? `${nameOf(head)}${/[\p{Script=Han}\p{P}]$/u.test(nameOf(head)) ? "" : " "}合计` : `${{ average: "平均", highest: "最高", lowest: "最低", latest: "最近", different: "不同" }[one.verb]}${/^[\p{Script=Han}\p{P}]/u.test(nameOf(head)) ? "" : " "}${nameOf(head)}`), last = cells.at(-1), day = last && /^\d{4}-\d\d-\d\d$/.test(last);
      const value = one.verb === "different" ? new Set(cells.map(same)).size : one.verb === "latest" || !found.length ? null : one.verb === "sum" ? found.reduce((a, b) => a + b, 0) : one.verb === "average" ? found.reduce((a, b) => a + b, 0) / found.length : one.verb === "highest" ? found.reduce((a, b) => Math.max(a, b)) : found.reduce((a, b) => Math.min(a, b));
      return { label, value: one.verb === "latest" ? day ? both(dayWords(last, here, false), dayOnPaper(last, here)) : last === undefined ? "—" : numberIn(last) !== null && unit ? `${numberWords(numberIn(last)!, here.language)} ${unit}` : last : value === null ? "—" : numberWords(value, here.language) + (one.verb === "different" ? say(here, "", " 种") : unit ? ` ${unit}` : ""), means: say(here, `${VERBS[one.verb].en} ${head}, ${cells.length} rows`, `${head}这一列，${cells.length} 行`), ...(goal && value !== null ? { goal: goalOf(value, goal, one.verb === "different" ? "" : unit, here) } : {}) };
    });
    const spanSaid = (value: Period): Said => both(say(here, saysPeriod(value, "en"), saysPeriod(value, "zh")), saysSpan(value, here.today, here.language, day => dayOnPaper(day, here)));
    const metric = show.some(one => "metric" in one), days = show.some(one => "days" in one), mixed = metric && !!table && asked === undefined;
    const notes: Said[] = metric || asked ? [spanSaid(when), ...(mixed ? [say(here, "The numbers from the table count all its rows", "表格的数按全部的行算")] : [])] : [];
    if (answer) notes.push(...answer.coverage.says.map(note => note[here.language]));
    return { title, says: items.map(one => `${now(one.label)} ${now(one.value)}`).join(say(here, ", ", "，")), parts: [{ part: "numbers", items }], ...(notes.length ? { notes } : {}), ...(metric || days || asked ? { alive: true as const } : {}) };
  },
};
