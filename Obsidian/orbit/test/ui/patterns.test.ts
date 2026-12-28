import assert from "node:assert/strict";
import { test } from "node:test";
import { filterMentions, findMentionTrigger } from "../../src/ui/parts/composer/composer.ts";
import { formatFailureDetails } from "../../src/ui/parts/failed-state/failed-state.ts";
import { isNearBottom } from "../../src/ui/parts/thread/thread.ts";
import { clampStep } from "../../src/ui/parts/wizard/wizard.ts";
import { findHighlightRanges, matchCandidate, splitHighlight } from "../../src/ui/parts/rail-page/search.ts";
import {
  LOAD_DEADLINE_MS,
  LOADING_DELAY_MS,
  LOADING_SLOW_MS,
  SKELETON_MAX_ITEMS,
  clampSkeletonCount,
  progressPercent,
  stageAt,
} from "../../src/ui/parts/loading-state/phase.ts";

test("loading stage stays silent within 300 ms, shows active, slows after 3 s, and times out at deadline", () => {
  assert.equal(LOADING_DELAY_MS, 300);
  assert.equal(LOADING_SLOW_MS, 3000);
  assert.equal(LOAD_DEADLINE_MS, 15_000);
  assert.equal(stageAt(0, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "grace");
  assert.equal(stageAt(299, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "grace");
  assert.equal(stageAt(300, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "active");
  assert.equal(stageAt(2999, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "active");
  assert.equal(stageAt(3000, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "slow");
  assert.equal(stageAt(15_000, LOADING_DELAY_MS, LOADING_SLOW_MS, LOAD_DEADLINE_MS), "timed-out");
  assert.equal(stageAt(90_000, LOADING_DELAY_MS, LOADING_SLOW_MS, 0), "slow");
});

test("skeleton row count clamps cleanly between 1 and SKELETON_MAX_ITEMS", () => {
  assert.equal(clampSkeletonCount(0), 1);
  assert.equal(clampSkeletonCount(-5), 1);
  assert.equal(clampSkeletonCount(4.9), 4);
  assert.equal(clampSkeletonCount(100), SKELETON_MAX_ITEMS);
  assert.equal(clampSkeletonCount(Number.NaN), 3);
});

test("progressPercent computes determinate percentages and ignores invalid bounds", () => {
  assert.equal(progressPercent(120, 480, undefined), 25);
  assert.equal(progressPercent(500, 480, undefined), 100);
  assert.equal(progressPercent(-4, 100, undefined), 0);
  assert.equal(progressPercent(undefined, undefined, 0.42), 42);
  assert.equal(progressPercent(10, 0, undefined), null);
  assert.equal(progressPercent(undefined, undefined, undefined), null);
});

test("formatFailureDetails structures diagnostic fields without dropping raw details", () => {
  assert.equal(
    formatFailureDetails({ code: "ORBIT_NET", module: "sync", at: "2026-12-29T00:00:00Z", raw: "offline" }),
    "code: ORBIT_NET\nmodule: sync\nat: 2026-12-29T00:00:00Z\noffline",
  );
  assert.equal(formatFailureDetails({ raw: "plain" }), "plain");
});

test("rail-page search matches label, cross-language label, pinyin keyword, and symptom with exact highlight ranges", () => {
  const candidate = {
    id: "text-width",
    pageId: "general",
    label: ["正文默认宽度", "Default text width"] as const,
    summary: ["控制笔记正文的舒适阅读列宽。", "Sets the reading column width."] as const,
    keywords: ["zwkd", "zhengwenkuandu"],
    symptoms: [["正文太窄了", "Note text is too narrow"] as const],
  };
  const zhHit = matchCandidate(candidate, "宽度", "zh");
  assert.equal(zhHit.matched, true);
  assert.equal(zhHit.field, "label");
  assert.deepEqual(splitHighlight("正文默认宽度", zhHit.ranges), [
    { text: "正文默认", mark: false },
    { text: "宽度", mark: true },
  ]);
  assert.equal(matchCandidate(candidate, "width", "zh").matched, true);
  assert.equal(matchCandidate(candidate, "zwkd", "zh").field, "keyword");
  const symptomHit = matchCandidate(candidate, "正文太窄", "zh");
  assert.equal(symptomHit.matched, true);
  assert.equal(symptomHit.field, "symptom");
  assert.equal(matchCandidate(candidate, "量子", "zh").matched, false);
  assert.deepEqual(findHighlightRanges("Backup to GitHub", "github backup"), [
    { start: 0, end: 6 },
    { start: 10, end: 16 },
  ]);
});

test("composer mention trigger detects @ after start or space and filters members out in personal workspace", () => {
  assert.deepEqual(findMentionTrigger("@Alp", 4), { start: 0, query: "Alp" });
  assert.deepEqual(findMentionTrigger("请 @沈", 4), { start: 2, query: "沈" });
  assert.equal(findMentionTrigger("mail@example.com", 16), null);
  assert.equal(findMentionTrigger("@Alp hello", 10), null);
  const all = [
    { id: "a", name: "AlphainO", kind: "agent" as const },
    { id: "p", name: "沈以宁", kind: "person" as const },
    { id: "n", name: "物种页.md", kind: "note" as const },
  ];
  assert.deepEqual(filterMentions(all, "", "personal").map(x => x.id), ["a", "n"]);
  assert.deepEqual(filterMentions(all, "沈", "team").map(x => x.id), ["p"]);
});

test("thread near-bottom detection keeps streaming sticky near bottom and pauses when scrolled up", () => {
  assert.equal(isNearBottom(360, 400, 800), true);
  assert.equal(isNearBottom(200, 400, 800), false);
});

test("wizard clampStep bounds indices safely for empty and multi-step flows", () => {
  assert.equal(clampStep(-2, 3), 0);
  assert.equal(clampStep(1.8, 3), 1);
  assert.equal(clampStep(9, 3), 2);
  assert.equal(clampStep(1, 0), 0);
});
