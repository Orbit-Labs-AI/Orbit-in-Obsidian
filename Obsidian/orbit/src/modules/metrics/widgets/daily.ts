import type { MetricId } from "../../../contracts/metrics.ts";
import type { Day } from "../../../kernel/index.ts";
import { Chip, component, formatDay, h, s, state, table, type Fact, type Sort, type Words } from "../../../ui/index.ts";
import { eachDay, together, type Seen, type Widget } from "../widget.ts";
import { dayOf, numberOf } from "../words.ts";
import { dateColumn } from "./days.ts";

const title: Words = ["每日明细", "Daily details"], estimate: Words = ["估算", "Estimated"];
interface Column { readonly id: string; readonly name: Words; readonly of: readonly MetricId[] }
const column = (id: string, name: Words, ...of: MetricId[]): Column => ({ id, name, of });
const columns: readonly Column[] = [
  column("words", ["写入", "Written"], "metrics.words"),
  column("cut", ["删除", "Removed"], "metrics.words-cut"),
  column("agent", ["Agent 写入", "By agents"], "metrics.agent-words"),
  column("outside", ["外部写入", "Outside"], "metrics.outside-words"),
  column("notes", ["笔记", "Notes"], "metrics.notes"),
  column("new", ["新建", "New"], "metrics.new-notes"),
  column("changes", ["修改次数", "Changes"], "metrics.changes"),
  column("votes", ["投票", "Votes"], "decision.voted"),
  column("done", ["完成任务", "Tasks done"], "task.done"),
  column("comments", ["评论", "Comments"], "comment.written"),
  column("decided", ["决定", "Decisions"], "decision.decided"),
  column("reviews", ["审阅", "Reviews"], "review.approved", "review.sent-back"),
];
interface Row { readonly day: Day; readonly numbers: Readonly<Record<string, number | null>>; readonly chosen: boolean; readonly estimated: boolean }

const known = ({ define }: Seen) => columns.filter(one => one.of.every(define));
/** The last day first. */
function rowsOf({ period, day }: Seen, shown: readonly Column[]): readonly Row[] {
  const each = shown.map(one => ({ id: one.id, of: one.of.map(metric => eachDay(period, metric)) })), estimated = new Set(period.coverage.estimated);
  return period.days!.map((date, at) => ({ day: date, chosen: date === day, estimated: estimated.has(date), numbers: Object.fromEntries(each.map(({ id, of }) => [id, together(of.map(values => values[at] ?? null))])) })).reverse();
}
const facts = new Map<Column, Fact<Row>>(columns.map(one => [one, { id: one.id, name: one.name, width: 92, end: true, below: () => one.id === "words" ? undefined : "omit", named: true, draw: ({ numbers }) => { const value = numbers[one.id] ?? null; return value === null ? null : numberOf(value); } } satisfies Fact<Row>]));
const marks = ({ chosen, estimated }: Row) => [chosen && h(Chip, { key: "chosen", label: ["所选", "Chosen"] }), estimated && h(Chip, { key: "estimated", label: estimate })];

const Daily = component({
  id: "metrics-daily", name: title, purpose: ["每天一行，可以按一列排序。", "A row for each day, which can be ordered by a column."],
  props: { seen: s.own<Seen>() }, words: { days: title, day: ["日期", "Day"], none: ["这段时间没有日子", "No days in this time"] }, role: "group", keys: [], states: {},
}, ui => {
  const sort = state<Sort>(null);
  return ({ seen }) => {
    const shown = known(seen), rows = rowsOf(seen, shown), by = sort.value;
    return table<Row>({
      label: ui.words("days"), titleName: ui.words("day"), place: "metrics.daily", dense: true, sort, empty: ui.words("none"), after: marks,
      rows: by ? [...rows].sort((a, b) => ((a.numbers[by.id] ?? -1) - (b.numbers[by.id] ?? -1) || (a.day < b.day ? -1 : 1)) * (by.down ? -1 : 1)) : rows,
      id: row => row.day, name: row => formatDay(row.day, ui.host.language.value, { relative: false }), title: row => dayOf(row.day), facts: shown.map(one => facts.get(one)!), onOpen: row => seen.choose(row.day),
    });
  };
});

export const daily: Widget = {
  id: "daily", title, wide: 6,
  about: ["这段时间里每天的数字。空着的格子表示没有统计到，不是 0。点按一行，整页都只说那一天。", "The numbers of each day in the period. An empty cell wasn’t measured; it isn’t 0. Press a row and the whole page speaks of that day."],
  needs: { also: ["days"], metrics: columns.flatMap(one => one.of) },
  draw: seen => h(Daily, { seen }),
  rows(seen) {
    const shown = known(seen), rows = rowsOf(seen, shown), estimated = rows.some(one => one.estimated);
    return [[dateColumn, ...shown.map(one => one.name), ...estimated ? [estimate] : []], ...rows.map(row => [row.day, ...shown.map(one => row.numbers[one.id] ?? null), ...estimated ? [row.estimated ? "≈" : ""] : []])];
  },
};
