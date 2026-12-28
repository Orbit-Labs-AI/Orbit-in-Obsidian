import { foldText, foldWithMap } from "./fold.ts";
import { PINYIN_PROVENANCE } from "./pinyin-data.ts";
import { readingsOf } from "./pinyin.ts";
import {
  buildQueryPlan,
  buildRanges,
  computeRecencyBonus,
  computeTextMasks,
  passesPrefilter,
  scoreFieldFast,
  scoreFieldText,
  type QueryPlan,
} from "./score.ts";
import { T2S_PROVENANCE } from "./t2s-data.ts";
import type {
  MatchEntry,
  MatchField,
  MatchHit,
  MatchIndex,
  MatchRange,
  MatchReason,
  MatchWork,
  SearchOptions,
  SearchResult,
} from "./types.ts";

const FLAG_HAS_HAN = 1;
const FLAG_HAS_SYMPTOMS = 2;
const FLAG_NAME_HAN = 4;
const FLAG_NAME_ASCII = 8;
const FLAG_ALT_HAN = 16;
const FLAG_ALT_ASCII = 32;
const FLAG_ISO_IUV_SHIFT = 6;

interface IndexedRecord<T> {
  readonly id: string;
  readonly order: number;
  readonly entry: MatchEntry<T>;
  readonly nameFold: string;
  readonly altFold: string;
  readonly oldFolds: readonly string[] | null;
  readonly sympFolds: readonly string[] | null;
  readonly charMask: number;
  readonly directAsciiMask: number;
  readonly nameWordInitMask: number;
  readonly altWordInitMask: number;
  readonly hanMaskLo: number;
  readonly hanMaskHi: number;
  readonly sylBloom: Uint32Array | null;
  readonly initPairBloom: Uint32Array | null;
  readonly flags: number;
}

interface NarrowCache {
  readonly version: number;
  readonly queryNorm: string;
  readonly candidateSlots: number[];
  readonly editBudget: number;
  readonly pinyinTypoCount: number;
  readonly looseHan: boolean;
  readonly tokenCount: number;
}

interface PendingHit<T> {
  readonly rec: IndexedRecord<T>;
  readonly score: number;
  readonly field: MatchField;
  readonly fieldIdx: number;
}

const buildSylScratch = new Uint32Array(8);
const buildInitPairScratch = new Uint32Array(4);

function buildRecord<T>(entry: MatchEntry<T>, order: number): IndexedRecord<T> {
  buildSylScratch.fill(0);
  buildInitPairScratch.fill(0);
  const nameFold = foldText(entry.name);
  const nameMasks = computeTextMasks(nameFold, entry.name, buildSylScratch, 0, buildInitPairScratch);

  let charMask = nameMasks.charMask;
  let directAsciiMask = nameMasks.directAsciiMask;
  let hanMaskLo = nameMasks.hanMaskLo;
  let hanMaskHi = nameMasks.hanMaskHi;
  let flags = 0;
  if (nameMasks.hasHan) flags |= FLAG_HAS_HAN | FLAG_NAME_HAN;
  if (nameMasks.directAsciiMask !== 0) flags |= FLAG_NAME_ASCII;
  flags |= nameMasks.isoIuvMask << FLAG_ISO_IUV_SHIFT;

  let altFold = "";
  let altWordInitMask = 0;
  if (entry.altName) {
    altFold = foldText(entry.altName);
    const m = computeTextMasks(altFold, entry.altName, buildSylScratch, 0, buildInitPairScratch);
    altWordInitMask = m.wordInitMask;
    if (m.hasHan) flags |= FLAG_HAS_HAN | FLAG_ALT_HAN;
    if (m.directAsciiMask !== 0) flags |= FLAG_ALT_ASCII;
    flags |= m.isoIuvMask << FLAG_ISO_IUV_SHIFT;
    charMask |= m.charMask;
    directAsciiMask |= m.directAsciiMask;
    hanMaskLo |= m.hanMaskLo;
    hanMaskHi |= m.hanMaskHi;
  }

  let oldFolds: string[] | null = null;
  if (entry.oldNames !== undefined && entry.oldNames.length > 0) {
    oldFolds = [];
    for (let i = 0; i < entry.oldNames.length; i++) {
      const f = foldText(entry.oldNames[i]!);
      const m = computeTextMasks(f, entry.oldNames[i]!, buildSylScratch, 0, buildInitPairScratch);
      oldFolds.push(f);
      charMask |= m.charMask;
      directAsciiMask |= m.directAsciiMask;
      hanMaskLo |= m.hanMaskLo;
      hanMaskHi |= m.hanMaskHi;
      if (m.hasHan) flags |= FLAG_HAS_HAN;
      flags |= m.isoIuvMask << FLAG_ISO_IUV_SHIFT;
    }
  }

  let sympFolds: string[] | null = null;
  if (entry.symptoms !== undefined && entry.symptoms.length > 0) {
    sympFolds = [];
    flags |= FLAG_HAS_SYMPTOMS;
    for (let i = 0; i < entry.symptoms.length; i++) {
      const f = foldText(entry.symptoms[i]!);
      const m = computeTextMasks(f, entry.symptoms[i]!, buildSylScratch, 0, buildInitPairScratch);
      sympFolds.push(f);
      charMask |= m.charMask;
      directAsciiMask |= m.directAsciiMask;
      hanMaskLo |= m.hanMaskLo;
      hanMaskHi |= m.hanMaskHi;
      if (m.hasHan) flags |= FLAG_HAS_HAN;
      flags |= m.isoIuvMask << FLAG_ISO_IUV_SHIFT;
    }
  }

  const hasHan = (flags & FLAG_HAS_HAN) !== 0;
  const sylBloom = hasHan ? buildSylScratch.slice() : null;
  const initPairBloom = hasHan ? buildInitPairScratch.slice() : null;

  return {
    id: entry.id,
    order,
    entry,
    nameFold,
    altFold,
    oldFolds,
    sympFolds,
    charMask,
    directAsciiMask,
    nameWordInitMask: nameMasks.wordInitMask,
    altWordInitMask,
    hanMaskLo,
    hanMaskHi,
    sylBloom,
    initPairBloom,
    flags,
  };
}

function evaluateRecordFast<T>(
  rec: IndexedRecord<T>,
  plan: QueryPlan,
  markedAt: number | undefined,
  recentMap: Map<string, number> | null,
  now: number,
  outPending: PendingHit<T>[],
): number {
  let checks = 0;
  let bestScore = -1;
  let bestField: MatchField = "name";
  let bestFieldIdx = 0;

  const hasHanAny = (rec.flags & FLAG_HAS_HAN) !== 0;
  const hasIsoIuv = (rec.flags >>> FLAG_ISO_IUV_SHIFT) & 7;
  checks++;
  const nameScore = scoreFieldFast(
    rec.nameFold,
    rec.entry.name,
    "name",
    (rec.flags & FLAG_NAME_HAN) !== 0,
    (rec.flags & FLAG_NAME_ASCII) !== 0,
    hasIsoIuv,
    rec.nameWordInitMask,
    rec.sylBloom,
    rec.initPairBloom,
    plan,
  );
  if (nameScore >= 0) {
    bestScore = nameScore;
  }

  if (rec.altFold && bestScore < 980) {
    checks++;
    const altScore = scoreFieldFast(
      rec.altFold,
      rec.entry.altName!,
      "altName",
      (rec.flags & FLAG_ALT_HAN) !== 0,
      (rec.flags & FLAG_ALT_ASCII) !== 0,
      hasIsoIuv,
      rec.altWordInitMask,
      rec.sylBloom,
      rec.initPairBloom,
      plan,
    );
    if (altScore > bestScore) {
      bestScore = altScore;
      bestField = "altName";
    }
  }

  if (rec.oldFolds !== null && bestScore < 930) {
    const rawOld = rec.entry.oldNames!;
    for (let i = 0; i < rec.oldFolds.length; i++) {
      const oldFold = rec.oldFolds[i]!;
      if (nameScore >= 560 && oldFold !== plan.norm) continue;
      checks++;
      const sc = scoreFieldFast(oldFold, rawOld[i]!, "oldName", hasHanAny, true, hasIsoIuv, 0, rec.sylBloom, rec.initPairBloom, plan);
      if (sc > bestScore) {
        bestScore = sc;
        bestField = "oldName";
        bestFieldIdx = i;
      }
    }
  }

  if (rec.sympFolds !== null && bestScore < 900) {
    const rawSymp = rec.entry.symptoms!;
    for (let i = 0; i < rec.sympFolds.length; i++) {
      checks++;
      const sc = scoreFieldFast(rec.sympFolds[i]!, rawSymp[i]!, "symptom", hasHanAny, true, hasIsoIuv, 0, rec.sylBloom, rec.initPairBloom, plan);
      if (sc > bestScore) {
        bestScore = sc;
        bestField = "symptom";
        bestFieldIdx = i;
      }
    }
  }

  if (bestScore >= 0) {
    const recency = computeRecencyBonus(rec.entry, markedAt, recentMap, now, plan.compact.length);
    const boost = rec.entry.boost ?? 0;
    outPending.push({
      rec,
      score: bestScore + recency + boost,
      field: bestField,
      fieldIdx: bestFieldIdx,
    });
  }

  return checks;
}

function materializeHit<T>(item: PendingHit<T>, plan: QueryPlan): MatchHit<T> {
  const rec = item.rec;
  let folded: string;
  let raw: string;
  let hasHan: boolean;
  let hasAscii: boolean;
  let wordInitMask = 0;
  if (item.field === "name") {
    folded = rec.nameFold;
    raw = rec.entry.name;
    hasHan = (rec.flags & FLAG_NAME_HAN) !== 0;
    hasAscii = (rec.flags & FLAG_NAME_ASCII) !== 0;
    wordInitMask = rec.nameWordInitMask;
  } else if (item.field === "altName") {
    folded = rec.altFold;
    raw = rec.entry.altName!;
    hasHan = (rec.flags & FLAG_ALT_HAN) !== 0;
    hasAscii = (rec.flags & FLAG_ALT_ASCII) !== 0;
    wordInitMask = rec.altWordInitMask;
  } else if (item.field === "oldName") {
    folded = rec.oldFolds![item.fieldIdx]!;
    raw = rec.entry.oldNames![item.fieldIdx]!;
    hasHan = (rec.flags & FLAG_HAS_HAN) !== 0;
    hasAscii = true;
  } else {
    folded = rec.sympFolds![item.fieldIdx]!;
    raw = rec.entry.symptoms![item.fieldIdx]!;
    hasHan = (rec.flags & FLAG_HAS_HAN) !== 0;
    hasAscii = true;
  }
  const detailed = scoreFieldText(folded, raw, item.field, hasHan, hasAscii, (rec.flags >>> FLAG_ISO_IUV_SHIFT) & 7, wordInitMask, rec.sylBloom, rec.initPairBloom, plan);
  const reason: MatchReason =
    detailed !== null
      ? detailed.reason
      : item.field === "oldName"
        ? "oldName"
        : item.field === "symptom"
          ? "symptom"
          : "name";
  const ranges: MatchRange[] = detailed !== null ? buildRanges(raw, detailed) : [];
  return {
    id: rec.id,
    entry: rec.entry,
    score: item.score,
    reason,
    field: item.field,
    matchedText: raw,
    ranges,
  };
}

export function createMatchIndex<T = unknown>(entries: readonly MatchEntry<T>[] = []): MatchIndex<T> {
  const slots: (IndexedRecord<T> | null)[] = [];
  const freeSlots: number[] = [];
  const idToSlot = new Map<string, number>();
  const usedAt = new Map<string, number>();
  let liveCount = 0;
  let nextOrder = 0;
  let version = 0;
  let cache: NarrowCache | null = null;

  function setEntry(entry: MatchEntry<T>): void {
    const existing = idToSlot.get(entry.id);
    if (existing !== undefined) {
      const prev = slots[existing]!;
      slots[existing] = buildRecord(entry, prev.order);
    } else {
      const rec = buildRecord(entry, nextOrder++);
      const slot = freeSlots.length > 0 ? freeSlots.pop()! : slots.length;
      slots[slot] = rec;
      idToSlot.set(entry.id, slot);
      liveCount++;
    }
    version++;
    cache = null;
  }

  for (let i = 0; i < entries.length; i++) {
    setEntry(entries[i]!);
  }

  function runScan(
    plan: QueryPlan,
    slotSource: readonly number[] | null,
    recentMap: Map<string, number> | null,
    now: number,
    filter: ((entry: MatchEntry<T>) => boolean) | undefined,
    collectCandidates: boolean,
  ): {
    readonly pending: PendingHit<T>[];
    readonly nextCandidates: number[];
    readonly scanned: number;
    readonly scored: number;
    readonly fieldChecks: number;
  } {
    const pending: PendingHit<T>[] = [];
    const nextCandidates: number[] = [];
    let scanned = 0;
    let scored = 0;
    let fieldChecks = 0;

    const totalSlots = slotSource !== null ? slotSource.length : slots.length;
    for (let i = 0; i < totalSlots; i++) {
      const slotIdx = slotSource !== null ? slotSource[i]! : i;
      const rec = slots[slotIdx];
      if (rec === null || rec === undefined) continue;
      scanned++;
      if (filter !== undefined && !filter(rec.entry)) continue;

      if (
        !passesPrefilter(
          rec.charMask,
          rec.directAsciiMask,
          rec.hanMaskLo,
          rec.hanMaskHi,
          (rec.flags & FLAG_HAS_HAN) !== 0,
          (rec.flags & FLAG_HAS_SYMPTOMS) !== 0,
          plan,
        )
      ) {
        continue;
      }
      scored++;
      if (collectCandidates) nextCandidates.push(slotIdx);
      fieldChecks += evaluateRecordFast(rec, plan, usedAt.get(rec.id), recentMap, now, pending);
    }

    return { pending, nextCandidates, scanned, scored, fieldChecks };
  }

  function searchDetailed(query: string, options: SearchOptions<T> = {}): SearchResult<T> {
    const limit = options.limit ?? 50;
    const now = options.now ?? Date.now();
    const filter = options.filter;
    let recentMap: Map<string, number> | null = null;
    if (options.recentIds !== undefined && options.recentIds.length > 0) {
      recentMap = new Map();
      for (let i = 0; i < options.recentIds.length; i++) {
        const rid = options.recentIds[i]!;
        if (!recentMap.has(rid)) recentMap.set(rid, i);
      }
    }

    const plan = buildQueryPlan(query);

    if (!plan.norm) {
      const list: { readonly rec: IndexedRecord<T>; readonly score: number }[] = [];
      let scanned = 0;
      for (let i = 0; i < slots.length; i++) {
        const rec = slots[i];
        if (rec === null || rec === undefined) continue;
        scanned++;
        if (filter !== undefined && !filter(rec.entry)) continue;
        const score =
          computeRecencyBonus(rec.entry, usedAt.get(rec.id), recentMap, now, 0) + (rec.entry.boost ?? 0);
        list.push({ rec, score });
      }
      list.sort((a, b) => b.score - a.score || a.rec.order - b.rec.order);
      const slice = list.slice(0, limit);
      const hits: MatchHit<T>[] = slice.map(item => ({
        id: item.rec.id,
        entry: item.rec.entry,
        score: item.score,
        reason: "name",
        field: "name",
        matchedText: item.rec.entry.name,
        ranges: [],
      }));
      return {
        hits,
        total: list.length,
        work: { scanned, narrowed: false, scored: list.length, fieldChecks: 0 },
      };
    }

    const looseHan = plan.hanCount > 3;
    const canUseCache =
      filter === undefined &&
      cache !== null &&
      cache.version === version &&
      cache.editBudget === plan.editBudgetSum &&
      cache.pinyinTypoCount === plan.pinyinTypoCount &&
      cache.looseHan === looseHan &&
      (plan.tokens.length < 3 || cache.tokenCount === plan.tokens.length) &&
      cache.queryNorm.length >= 1 &&
      plan.norm.startsWith(cache.queryNorm);

    const narrowed = canUseCache;
    const scan = runScan(
      plan,
      narrowed ? cache!.candidateSlots : null,
      recentMap,
      now,
      filter,
      filter === undefined,
    );

    if (filter === undefined) {
      cache = {
        version,
        queryNorm: plan.norm,
        candidateSlots: scan.nextCandidates,
        editBudget: plan.editBudgetSum,
        pinyinTypoCount: plan.pinyinTypoCount,
        looseHan,
        tokenCount: plan.tokens.length,
      };
    }

    const cmp = (a: PendingHit<T>, b: PendingHit<T>): number =>
      b.score - a.score ||
      a.rec.nameFold.length - b.rec.nameFold.length ||
      a.rec.order - b.rec.order;

    let slice: PendingHit<T>[];
    if (limit <= 0) {
      slice = [];
    } else if (scan.pending.length <= limit * 4 || limit > 128) {
      scan.pending.sort(cmp);
      slice = scan.pending.slice(0, limit);
    } else {
      slice = [];
      for (let i = 0; i < scan.pending.length; i++) {
        const cur = scan.pending[i]!;
        if (slice.length === limit && cmp(cur, slice[limit - 1]!) >= 0) continue;
        let lo = 0;
        let hi = slice.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (cmp(slice[mid]!, cur) <= 0) lo = mid + 1;
          else hi = mid;
        }
        slice.splice(lo, 0, cur);
        if (slice.length > limit) slice.pop();
      }
    }
    const hits: MatchHit<T>[] = slice.map(item => materializeHit(item, plan));

    const work: MatchWork = {
      scanned: scan.scanned,
      narrowed,
      scored: scan.scored,
      fieldChecks: scan.fieldChecks,
    };

    return {
      hits,
      total: scan.pending.length,
      work,
    };
  }

  return {
    get size(): number {
      return liveCount;
    },
    search(query: string, options?: SearchOptions<T>): readonly MatchHit<T>[] {
      return searchDetailed(query, options).hits;
    },
    searchDetailed,
    set: setEntry,
    delete(id: string): boolean {
      const slot = idToSlot.get(id);
      if (slot === undefined) return false;
      slots[slot] = null;
      freeSlots.push(slot);
      idToSlot.delete(id);
      usedAt.delete(id);
      liveCount--;
      version++;
      cache = null;
      return true;
    },
    has(id: string): boolean {
      return idToSlot.has(id);
    },
    get(id: string): MatchEntry<T> | undefined {
      const slot = idToSlot.get(id);
      return slot === undefined ? undefined : slots[slot]?.entry;
    },
    markUsed(id: string, at: number = Date.now()): void {
      if (idToSlot.has(id)) {
        usedAt.set(id, at);
      }
    },
    clearHistory(): void {
      usedAt.clear();
    },
  };
}

export { foldText, foldWithMap, readingsOf, PINYIN_PROVENANCE, T2S_PROVENANCE };
export type {
  MatchEntry,
  MatchField,
  MatchHit,
  MatchIndex,
  MatchRange,
  MatchReason,
  MatchWork,
  SearchOptions,
  SearchResult,
};
