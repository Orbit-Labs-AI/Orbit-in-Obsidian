import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMatchIndex, type MatchEntry, type MatchHit } from "../../../src/shared/match/index.ts";
import { CORPUS_CASES, REAL_ENTRIES_EN, REAL_ENTRIES_ZH } from "./corpus.ts";

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function signature(hits: readonly MatchHit<unknown>[]): string {
  return JSON.stringify(
    hits.map(h => [h.id, Math.round(h.score * 1e6), h.field, h.reason, h.ranges]),
  );
}

describe("typed equals pasted invariant", () => {
  it("matches cold search identically at every prefix of every corpus pair", () => {
    const now = 1_800_000_000_000;
    const opts = { now, limit: 100 };
    const zhLive = createMatchIndex(REAL_ENTRIES_ZH);
    const enLive = createMatchIndex(REAL_ENTRIES_EN);
    const zhCold = createMatchIndex(REAL_ENTRIES_ZH);
    const enCold = createMatchIndex(REAL_ENTRIES_EN);

    let prefixCount = 0;
    for (const item of CORPUS_CASES) {
      const live = item.useEnglishIndex ? enLive : zhLive;
      const cold = item.useEnglishIndex ? enCold : zhCold;
      const entries = item.useEnglishIndex ? REAL_ENTRIES_EN : REAL_ENTRIES_ZH;
      const cps = [...item.query];
      live.search("");
      for (let len = 1; len <= cps.length; len++) {
        const prefix = cps.slice(0, len).join("");
        const liveRes = live.search(prefix, opts);
        cold.set(entries[0]!);
        const coldRes = cold.search(prefix, opts);
        prefixCount++;
        assert.equal(
          signature(liveRes),
          signature(coldRes),
          `[${item.category}] prefix "${prefix}" of "${item.query}" diverged from cold search`,
        );
      }
    }
    assert.ok(prefixCount >= 1500, `expected >= 1500 prefix checks across corpus, ran ${prefixCount}`);
  });

  it("matches cold search under random typing, mid-query deletions, insertions, pastes, and live mutations", () => {
    const rand = mulberry32(2026122901);
    const pickInt = (n: number): number => Math.floor(rand() * n);
    const now = 1_800_000_000_000;
    const opts = { now, limit: 100 };

    const pool: MatchEntry[] = [
      ...REAL_ENTRIES_ZH,
      ...REAL_ENTRIES_EN.map(e => ({ ...e, id: `en:${e.id}` })),
    ];
    const queries = CORPUS_CASES.map(c => c.query);
    const active = new Map<string, MatchEntry>();
    const used = new Map<string, number>();
    const live = createMatchIndex<unknown>();

    for (let i = 0; i < Math.min(80, pool.length); i++) {
      const e = pool[i]!;
      active.set(e.id, e);
      live.set(e);
    }

    let goal = "";
    let current = "";
    const extraChars = [..."abcdeghijklmnopqrstuvwxyz 正文宽度同步归档通知卡片"];

    for (let step = 0; step < 1200; step++) {
      const op = pickInt(14);
      if (op < 5) {
        if (!goal.startsWith(current) || current.length >= goal.length) {
          goal = queries[pickInt(queries.length)]!;
          const gcps = [...goal];
          current = gcps.slice(0, 1).join("");
        } else {
          const gcps = [...goal];
          const ccps = [...current];
          current = gcps.slice(0, ccps.length + 1).join("");
        }
      } else if (op < 7) {
        const ccps = [...current];
        if (ccps.length >= 2) {
          const delIdx = pickInt(ccps.length);
          ccps.splice(delIdx, 1);
          current = ccps.join("");
        } else {
          current = "";
        }
      } else if (op < 9) {
        const ccps = [...current];
        const insIdx = pickInt(ccps.length + 1);
        ccps.splice(insIdx, 0, extraChars[pickInt(extraChars.length)]!);
        current = ccps.join("");
      } else if (op < 10) {
        current = queries[pickInt(queries.length)]!;
      } else if (op < 11) {
        const ccps = [...current];
        current = ccps.slice(0, Math.max(0, ccps.length - 1)).join("");
      } else if (op < 12) {
        const e = pool[pickInt(pool.length)]!;
        active.set(e.id, e);
        live.set(e);
      } else if (op < 13 && active.size > 10) {
        const ids = Array.from(active.keys());
        const id = ids[pickInt(ids.length)]!;
        active.delete(id);
        used.delete(id);
        live.delete(id);
      } else {
        const ids = Array.from(active.keys());
        const id = ids[pickInt(ids.length)]!;
        const ts = now - pickInt(1_000_000_000);
        used.set(id, ts);
        live.markUsed(id, ts);
      }

      const fresh = createMatchIndex(Array.from(active.values()));
      for (const [id, at] of used) fresh.markUsed(id, at);

      assert.equal(
        signature(live.search(current, opts)),
        signature(fresh.search(current, opts)),
        `step ${step} query "${current}" diverged from cold search`,
      );
    }
  });
});
