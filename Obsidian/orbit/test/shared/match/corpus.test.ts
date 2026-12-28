import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMatchIndex, type MatchRange } from "../../../src/shared/match/index.ts";
import { CORPUS_CASES, REAL_ENTRIES_EN, REAL_ENTRIES_ZH } from "./corpus.ts";

function assertValidRanges(text: string, ranges: readonly MatchRange[], label: string): void {
  let prevEnd = 0;
  for (const r of ranges) {
    assert.ok(Number.isInteger(r.start) && Number.isInteger(r.end), `${label}: non-integer range`);
    assert.ok(r.start >= prevEnd && r.start < r.end && r.end <= text.length, `${label}: invalid bounds [${r.start}, ${r.end}) for length ${text.length}`);
    const startCode = text.charCodeAt(r.start);
    assert.ok(!(startCode >= 0xdc00 && startCode <= 0xdfff), `${label}: range starts on low surrogate at ${r.start}`);
    if (r.end < text.length) {
      const endCode = text.charCodeAt(r.end);
      assert.ok(!(endCode >= 0xdc00 && endCode <= 0xdfff), `${label}: range splits surrogate pair at ${r.end}`);
    }
    prevEnd = r.end;
  }
}

describe("real Orbit query corpus (>= 200 pairs, >= 20% negative)", () => {
  it("meets corpus size and negative-ratio requirements", () => {
    const negatives = CORPUS_CASES.filter(c => c.expectedId === null);
    assert.ok(CORPUS_CASES.length >= 200, `expected >= 200 pairs, got ${CORPUS_CASES.length}`);
    assert.ok(negatives.length / CORPUS_CASES.length >= 0.2, `expected >= 20% negative pairs, got ${negatives.length}/${CORPUS_CASES.length}`);
  });

  it("achieves high top-1 and top-3 recall with zero false hits on negative queries and valid highlight ranges", () => {
    const zhIndex = createMatchIndex(REAL_ENTRIES_ZH);
    const enIndex = createMatchIndex(REAL_ENTRIES_EN);

    let positiveTotal = 0;
    let top1 = 0;
    let top3 = 0;
    let negativeTotal = 0;
    let falseHits = 0;
    const misses: string[] = [];
    const falseHitList: string[] = [];

    for (const item of CORPUS_CASES) {
      const index = item.useEnglishIndex ? enIndex : zhIndex;
      const hits = index.search(item.query, { limit: 10 });

      for (const hit of hits) {
        assertValidRanges(hit.matchedText, hit.ranges, `${item.category} "${item.query}" -> ${hit.id}`);
        assert.ok(hit.ranges.length > 0, `${item.category} "${item.query}" -> ${hit.id}: non-empty query must produce highlight ranges`);
      }

      if (item.expectedId === null) {
        negativeTotal++;
        if (hits.length > 0) {
          falseHits++;
          falseHitList.push(`"${item.query}" -> [${hits.slice(0, 3).map(h => `${h.id}(${h.score.toFixed(1)})`).join(", ")}]`);
        }
        continue;
      }

      positiveTotal++;
      const rank = hits.findIndex(h => h.id === item.expectedId);
      if (rank === 0) top1++;
      if (rank >= 0 && rank < 3) {
        top3++;
        const matched = hits[rank]!;
        if (item.expectedReason) {
          assert.equal(
            matched.reason,
            item.expectedReason,
            `[${item.category}] "${item.query}" expected reason ${item.expectedReason}, got ${matched.reason}`,
          );
        }
      } else {
        misses.push(`[${item.category}] "${item.query}" expected ${item.expectedId}, got [${hits.slice(0, 3).map(h => h.id).join(", ")}]`);
      }
    }

    assert.equal(falseHits, 0, `expected 0 false hits out of ${negativeTotal}, got ${falseHits}:\n${falseHitList.join("\n")}`);
    assert.ok(top1 / positiveTotal >= 0.94, `top-1 ${top1}/${positiveTotal} below 94%:\n${misses.join("\n")}`);
    assert.ok(top3 / positiveTotal >= 0.98, `top-3 ${top3}/${positiveTotal} below 98%:\n${misses.join("\n")}`);
  });
});
