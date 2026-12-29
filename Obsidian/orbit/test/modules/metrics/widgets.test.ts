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
