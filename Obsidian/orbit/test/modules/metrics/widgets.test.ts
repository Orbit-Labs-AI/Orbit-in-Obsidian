import assert from "node:assert/strict";
import { test } from "node:test";
import { scores, written, type Answer, type MetricId } from "../../../src/contracts/metrics.ts";
import { alone } from "../../../src/modules/metrics/alone.ts";
import { scoreOf, scoreSeries } from "../../../src/modules/metrics/score.ts";
import type { Seen } from "../../../src/modules/metrics/widget.ts";

const day = "2026-12-29";
const metric = (id: MetricId) => written.find(one => one.id === id);
const work = { "metrics.words": 61, "metrics.agent-words": 10, "metrics.outside-words": 9, "metrics.bulk-words": 500, "metrics.active-days": 1 };
const figures = Object.entries(work).map(([id, value]) => ({ metric: id as MetricId, value, before: null, agents: null, days: [null, value] }));
const answer: Answer = {
  who: "me", from: "2026-12-28", to: day, before: null, days: ["2026-12-28", day], figures,
  coverage: { from: day, missing: ["2026-12-28"], estimated: [], history: "none", here: ["keywords", "hours"], people: null, says: [] },
  hours: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => d === 1 && h === 18 ? 17 : 0)),
  folders: [{ folder: "Drafts", notes: 4, own: 61, agent: 10, outside: 9, bulk: 500 }],
  keywords: [{ word: "harbour", notes: 3 }], pairs: [{ a: "Drafts", b: "Letters", weight: 2, by: { together: 2 } }],
  score: { ...scoreOf([work], scores.solo), ...scoreSeries([null, work], scores.solo, 0), before: null },
};
const seen: Seen = { shown: answer, period: answer, year: null, day: null, metric: metric("metrics.words")!, choice: null, define: metric, choose() {}, openFolder() {} };
function rows(id: string, input = seen) {
  const widget = alone(null).find(one => one.id === id);
  assert.ok(widget?.rows, id);
  return widget.rows(input);
}

test("the running day keeps its count but does not halve the only completed day's average", { tags: ["metrics.trend"] }, () => {
  const trend = alone(null).find(one => one.id === "trend")!;
  const period: Answer = { ...answer, figures: [{ metric: seen.metric.id, value: 210, before: null, agents: null, days: [210, 0] }] };
  const chart = trend.draw({ ...seen, period, shown: period, today: day });
  assert.ok(chart && typeof chart === "object" && "props" in chart);
  assert.deepEqual(chart.props.series[0].values, [210, 0]);
  assert.match(chart.props.title[1], /210 words/);
  assert.doesNotMatch(chart.props.title[1], /105 words/);
  assert.deepEqual(chart.props.points.map((p: { running?: boolean }) => !!p.running), [false, true]);
  assert.deepEqual(chart.props.points[1].short, ["今天（统计中）", "Today so far"]);
  const days: NonNullable<Answer["days"]> = ["2026-12-27", "2026-12-28", day];
  const caption = (values: (number | null)[]) => {
    const data = { ...period, from: days[0]!, days, figures: [{ ...period.figures[0]!, days: values }] };
    const plot = trend.draw({ ...seen, period: data, shown: data, today: day });
    assert.ok(plot && typeof plot === "object" && "props" in plot);
    return plot.props.title;
  };
  assert.match(caption([180, 0, 30])[1], /^Daily average over 2 completed days: 90 words/);
  assert.deepEqual(caption([null, null, 210]), ["今天截至目前：210 字", "Today so far: 210 words"]);
});

test("the trend averages only days with data and keeps measured zeroes in the selected week", { tags: ["metrics.trend"] }, () => {
  const trend = alone(null).find(one => one.id === "trend")!;
  const days: NonNullable<Answer["days"]> = ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", day];
  function caption(value: number | null, values: (number | null)[]): readonly [string, string] {
    const period: Answer = { ...answer, from: days[0]!, days, figures: [{ metric: seen.metric.id, value, before: null, agents: null, days: values }] };
    const chart = trend.draw({ ...seen, period, shown: period });
    assert.ok(chart && typeof chart === "object" && "props" in chart);
    assert.deepEqual(chart.props.series[0].values, values);
    return chart.props.title;
  }
  assert.deepEqual(caption(null, [null, null, null, null, null, null, null]), ["这段时间没有统计到", "Nothing was measured in this time"]);
  const single = caption(37, [null, null, null, null, null, null, 37]);
  assert.match(single[1], /^Data for 1 of 7 days: .+, 37 words$/);
  assert.match(single[0], /^7 天中仅 1 天有记录：.*37 字$/);
  const quiet = caption(0, [null, null, null, null, null, 0, null]);
  assert.match(quiet[1], /^Data for 1 of 7 days: .+, 0 words$/);
  assert.match(quiet[0], /^7 天中仅 1 天有记录：.*0 字$/);
  const partial = caption(36, [null, null, 0, null, null, null, 36]);
  assert.match(partial[1], /^Daily average \(2 of 7 days recorded\): 18 words\. Peak on .+: 36 words$/);
  assert.match(partial[0], /^7 天中 2 天有记录，日均 18 字/);
  assert.deepEqual(caption(0, [null, 0, null, null, null, null, 0]), ["7 天中 2 天有记录，日均 0 字", "Daily average (2 of 7 days recorded): 0 words"]);
  const full = caption(7, [0, 0, 0, 0, 0, 0, 7]);
  assert.match(full[1], /^Daily average over 7 days: 1 word\. Peak on .+: 7 words$/);
  assert.match(full[0], /^7 天内日均 1 字/);
});

test("source tables keep gaps and the contributions of four writers, by date and by folder", { tags: ["metrics.sources", "metrics.active-folders"] }, () => {
  assert.deepEqual(rows("sources").slice(1), [["2026-12-28", null, null, null, null], [day, 61, 10, 9, 500]]);
  assert.deepEqual(rows("folders")[1], ["Drafts", 4, 61, 10, 9, 500]);
});
test("the signed-in device counts terms by note and edits per hour from Monday; related folders count days", { tags: ["metrics.hours", "metrics.keywords", "metrics.folder-links"] }, () => {
  assert.deepEqual(rows("keywords")[1], ["harbour", 3]);
  assert.equal(rows("hours")[2]?.[19], 17);
  assert.deepEqual(rows("related")[1], ["Drafts", "Letters", 2]);
  const chosen: Seen = { ...seen, day, shown: { ...answer, keywords: [], folders: [], pairs: [], hours: [] } };
  for (const id of ["keywords", "folders", "related", "hours"]) assert.equal(rows(id, chosen).length, 1);
});
test("the score table uses the credited quantity, weekly rate and weight of the same calculation as the headline", { tags: ["metrics.score"] }, () => {
  const table = rows("score");
  assert.equal(table.length, 6);
  assert.deepEqual(table[1]!.slice(2, 8), [61, 3000, 61, 427, 5000, 40]);
  assert.deepEqual(table[2]!.slice(2, 8), [519, 10000, 519, 3633, 30000, 10]);
});
