import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMatchIndex, foldText, readingsOf, type MatchEntry, type MatchRange } from "../../../src/shared/match/index.ts";

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function refSubsequence(foldedTarget: string, foldedQuery: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < foldedTarget.length && qi < foldedQuery.length; ti++) {
    if (foldedTarget[ti] === foldedQuery[qi]) qi++;
  }
  return qi === foldedQuery.length;
}

function refPinyinMatch(foldedTarget: string, foldedQuery: string): boolean {
  const chars = [...foldedTarget];
  const q = foldedQuery.replace(/\s+/g, "");
  if (!q) return false;
  const memo = new Map<number, boolean>();

  function dfs(ci: number, qi: number, started: boolean): boolean {
    if (qi === q.length) return true;
    if (ci === chars.length) return false;
    const key = ((ci * 512 + qi) << 1) | (started ? 1 : 0);
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let ok = false;
    const ch = chars[ci]!;
    if (ch === q[qi] && dfs(ci + 1, qi + 1, true)) {
      ok = true;
    }
    if (!ok) {
      const reads = readingsOf(ch);
      for (const syl of reads) {
        if (q[qi] === syl[0] && dfs(ci + 1, qi + 1, true)) {
          ok = true;
          break;
        }
        if (q.startsWith(syl, qi) && dfs(ci + 1, qi + syl.length, true)) {
          ok = true;
          break;
        }
        if (qi + syl.length > q.length && syl.startsWith(q.slice(qi))) {
          ok = true;
          break;
        }
      }
    }
    if (!ok && !started) {
      ok = dfs(ci + 1, qi, false);
    }
    memo.set(key, ok);
    return ok;
  }

  return dfs(0, 0, false);
}

function assertRangesSafe(text: string, ranges: readonly MatchRange[]): void {
  let prev = 0;
  for (const r of ranges) {
    assert.ok(r.start >= prev && r.start < r.end && r.end <= text.length);
    const c0 = text.charCodeAt(r.start);
    assert.ok(!(c0 >= 0xdc00 && c0 <= 0xdfff));
    if (r.end < text.length) {
      const c1 = text.charCodeAt(r.end);
      assert.ok(!(c1 >= 0xdc00 && c1 <= 0xdfff));
    }
    prev = r.end;
  }
}

describe("randomized tests against slow reference oracle", () => {
  it("never misses exact, substring, ordered-gap, pinyin, mixed, or reordered-word hits across 150 random queries and incremental typing", () => {
    const rand = mulberry32(20261229);
    const zhWords = ["正文", "宽度", "归档", "评论", "横幅", "同步", "银行", "行为", "重要", "重新", "调整", "调度", "卡片", "图表", "目录", "历史", "标签", "工作空间", "🚀发布", "𠀀生僻"];
    const enWords = ["text", "width", "archive", "margin", "banner", "sync", "board", "task", "vote", "review", "diagram", "card", "split", "folder", "cache", "export", "guide", "cafe"];
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;

    const entries: MatchEntry[] = [];
    for (let i = 0; i < 120; i++) {
      const z1 = pick(zhWords);
      const z2 = pick(zhWords);
      const e1 = pick(enWords);
      const e2 = pick(enWords);
      entries.push({
        id: `r-${i}`,
        name: `${z1}${z2}`,
        altName: `${e1} ${e2}`,
        ...(i % 3 === 0 ? { oldNames: [`old_${e1}_${i}`] } : {}),
      });
    }

    const index = createMatchIndex(entries);

    for (let qIdx = 0; qIdx < 150; qIdx++) {
      const target = pick(entries);
      const mode = qIdx % 5;
      let query = "";
      if (mode === 0) {
        const cps = [...target.name];
        const start = Math.floor(rand() * Math.max(1, cps.length - 1));
        const end = Math.min(cps.length, start + 2 + Math.floor(rand() * 2));
        query = cps.slice(start, end).join("");
      } else if (mode === 1) {
        const words = (target.altName ?? "").split(" ");
        query = words.length >= 2 ? `${words[1]} ${words[0]}` : words[0] ?? "";
      } else if (mode === 2) {
        const cps = [...foldText(target.name)].filter(c => readingsOf(c).length > 0);
        query = cps.map((c, idx) => {
          const r = readingsOf(c)[0]!;
          return idx % 2 === 0 ? r : r[0]!;
        }).join("");
      } else if (mode === 3) {
        const cps = [...foldText(target.name)].filter(c => readingsOf(c).length > 0);
        query = cps.map((c, idx) => idx === 1 ? c : (readingsOf(c)[0] ?? c)).join("");
      } else {
        const cps = [...target.name];
        query = cps.length >= 3 ? `${cps[0]}${cps[cps.length - 1]}` : target.name;
      }

      if (!query.trim()) continue;
      const coldHits = index.search(query, { limit: entries.length });
      for (const hit of coldHits) assertRangesSafe(hit.matchedText, hit.ranges);

      const coldIds = new Set(coldHits.map(h => h.id));
      const fQuery = foldText(query);
      const fName = foldText(target.name);
      const fAlt = foldText(target.altName ?? "");
      const refShouldMatch =
        fName.includes(fQuery) ||
        fAlt.includes(fQuery) ||
        refSubsequence(fName, fQuery) ||
        refPinyinMatch(fName, fQuery) ||
        fQuery.split(/\s+/).filter(Boolean).every(w => fAlt.includes(w));

      if (refShouldMatch) {
        assert.ok(coldIds.has(target.id), `query "${query}" (mode ${mode}) missed target ${target.id} ("${target.name}" / "${target.altName}")`);
      }

      const fresh = createMatchIndex(entries);
      const qChars = [...query];
      let incHits = coldHits;
      for (let len = 1; len <= qChars.length; len++) {
        incHits = fresh.search(qChars.slice(0, len).join(""), { limit: entries.length });
      }
      assert.deepEqual(
        incHits.map(h => h.id),
        coldHits.map(h => h.id),
        `incremental typing diverged from cold search on "${query}"`,
      );
    }
  });
});
