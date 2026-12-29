import type { MetricId } from "../../../contracts/metrics.ts";
import type { Day } from "../../../kernel/index.ts";
import { Chip, component, formatDay, h, s, state, table, type Fact, type Sort, type Words } from "../../../ui/index.ts";
import { eachDay, together, type Seen, type Widget } from "../widget.ts";
import { dayOf, numberOf } from "../words.ts";

interface Column { readonly id: string; readonly name: Words; readonly of: readonly MetricId[] }
const columns: readonly Column[] = [
  { id: "words", name: ["写入", "Written"], of: ["metrics.words"] }, { id: "cut", name: ["删除", "Removed"], of: ["metrics.words-cut"] },
  { id: "agent", name: ["Agent 写入", "By agents"], of: ["metrics.agent-words"] }, { id: "outside", name: ["外部写入", "Outside"], of: ["metrics.outside-words"] },
  { id: "notes", name: ["笔记", "Notes"], of: ["metrics.notes"] }, { id: "new", name: ["新建", "New"], of: ["metrics.new-notes"] }, { id: "changes", name: ["修改次数", "Changes"], of: ["metrics.changes"] },
  { id: "votes", name: ["投票", "Votes"], of: ["decision.voted"] },
  { id: "done", name: ["完成任务", "Tasks done"], of: ["task.done"] }, { id: "comments", name: ["评论", "Comments"], of: ["comment.written"] }, { id: "decided", name: ["决定", "Decisions"], of: ["decision.decided"] }, { id: "reviews", name: ["审阅", "Reviews"], of: ["review.approved", "review.sent-back"] },
];
interface Row { readonly day: Day; readonly numbers: Readonly<Record<string, number | null>>; readonly chosen: boolean; readonly estimated: boolean }

const known = ({ define }: Seen) => columns.filter(one => one.of.every(define));
/** The last day first. */
function rowsOf({ period, day }: Seen, shown: readonly Column[]): readonly Row[] {
  const each = shown.map(one => ({ id: one.id, of: one.of.map(metric => eachDay(period, metric)) })), estimated = new Set(period.coverage.estimated);
  return period.days!.map((date, at) => ({ day: date, chosen: date === day, estimated: estimated.has(date), numbers: Object.fromEntries(each.map(({ id, of }) => [id, together(of.map(values => values[at] ?? null))])) })).reverse();
}
const facts = new Map<Column, Fact<Row>>(columns.map(one => [one, { id: one.id, name: one.name, width: 92, end: true, beside: one.id !== "words", named: true, draw: ({ numbers }) => { const value = numbers[one.id] ?? null; return value === null ? null : numberOf(value); } }]));
const marks = ({ chosen, estimated }: Row) => [chosen && h(Chip, { key: "chosen", label: ["所选", "Chosen"] }), estimated && h(Chip, { key: "estimated", label: ["估算", "Estimated"] })];

const Daily = component({
  id: "metrics-daily", name: ["每日明细", "Daily details"], purpose: ["每天一行，可以按一列排序。", "A row for each day, which can be ordered by a column."],
  props: { seen: s.own<Seen>() }, words: { days: ["每日明细", "Daily details"], day: ["日期", "Day"], none: ["这段时间没有日子", "No days in this time"] }, role: "group", keys: [], states: {},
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
  id: "daily", title: ["每日明细", "Daily details"], wide: 6,
  about: ["这段时间里每天的数字。空着的格子表示没有统计到，不是 0。点按一行，整页都只说那一天。", "The numbers of each day in the period. An empty cell wasn’t measured; it isn’t 0. Press a row and the whole page speaks of that day."],
  needs: { also: ["days"], metrics: columns.flatMap(one => one.of) },
  draw: seen => h(Daily, { seen }),
  rows(seen) {
    const shown = known(seen), rows = rowsOf(seen, shown), estimated = rows.some(one => one.estimated);
    return [[["日期", "Date"], ...shown.map(one => one.name), ...estimated ? [["估算", "Estimated"] as Words] : []], ...rows.map(row => [row.day, ...shown.map(one => row.numbers[one.id] ?? null), ...estimated ? [row.estimated ? "≈" : ""] : []])];
  },
};
