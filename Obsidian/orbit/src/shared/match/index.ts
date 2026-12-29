import { foldText, foldWithMap } from "./fold.ts";
import { PINYIN_PROVENANCE } from "./pinyin-data.ts";
import { buildQueryPlan, computeTextMasks, passesPrefilter, type QueryPlan } from "./query.ts";
import { readingsOf } from "./readings.ts";
import { buildRanges, computeRecencyBonus, scoreField } from "./score.ts";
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
  readonly oldInitMasks: readonly number[] | null;
  readonly sympFolds: readonly string[] | null;
  readonly sympInitMasks: readonly number[] | null;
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
  let charMask = 0, directAsciiMask = 0, hanMaskLo = 0, hanMaskHi = 0, flags = 0;

  function addField(raw: string, han = 0, ascii = 0): { readonly folded: string; readonly initMask: number } {
    const folded = foldText(raw);
    const masks = computeTextMasks(folded, raw, buildSylScratch, buildInitPairScratch);
    charMask |= masks.charMask;
    directAsciiMask |= masks.directAsciiMask;
    hanMaskLo |= masks.hanMaskLo;
    hanMaskHi |= masks.hanMaskHi;
    if (masks.hasHan) flags |= FLAG_HAS_HAN | han;
    if (masks.directAsciiMask) flags |= ascii;
    flags |= masks.isoIuvMask << FLAG_ISO_IUV_SHIFT;
    return { folded, initMask: masks.wordInitMask };
  }

  function foldAliases(names?: readonly string[]): { readonly folds: readonly string[]; readonly initMasks: readonly number[] } | null {
    if (!names?.length) return null;
    const folds: string[] = [], initMasks: number[] = [];
    for (const name of names) {
      const field = addField(name);
      folds.push(field.folded);
      initMasks.push(field.initMask);
    }
    return { folds, initMasks };
  }

  const nameField = addField(entry.name, FLAG_NAME_HAN, FLAG_NAME_ASCII);
  const altField = entry.altName ? addField(entry.altName, FLAG_ALT_HAN, FLAG_ALT_ASCII) : null;
  const nameFold = nameField.folded, altFold = altField?.folded ?? "";
  const nameWordInitMask = nameField.initMask, altWordInitMask = altField?.initMask ?? 0;

  const oldFields = foldAliases(entry.oldNames);
  const sympFields = foldAliases(entry.symptoms);
  const oldFolds = oldFields?.folds ?? null, oldInitMasks = oldFields?.initMasks ?? null;
  const sympFolds = sympFields?.folds ?? null, sympInitMasks = sympFields?.initMasks ?? null;
  if (sympFolds) flags |= FLAG_HAS_SYMPTOMS;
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
    oldInitMasks,
    sympFolds,
    sympInitMasks,
    charMask,
    directAsciiMask,
    nameWordInitMask,
    altWordInitMask,
    hanMaskLo,
    hanMaskHi,
    sylBloom,
    initPairBloom,
    flags,
  };
}

function rawField<T>(entry: MatchEntry<T>, field: MatchField, index: number): string {
  if (field === "oldName") return entry.oldNames![index]!;
  if (field === "symptom") return entry.symptoms![index]!;
  return entry[field]!;
}

function scoreIndexed<T>(rec: IndexedRecord<T>, plan: QueryPlan, field: MatchField, index: number, raw: string, detailed: boolean) {
  const { flags } = rec;
  let folded: string, han = FLAG_HAS_HAN, ascii = true, initials = 0;
  if (field === "name") {
    folded = rec.nameFold;
    han = FLAG_NAME_HAN;
    ascii = !!(flags & FLAG_NAME_ASCII);
    initials = rec.nameWordInitMask;
  } else if (field === "altName") {
    folded = rec.altFold;
    han = FLAG_ALT_HAN;
    ascii = !!(flags & FLAG_ALT_ASCII);
    initials = rec.altWordInitMask;
  } else {
    folded = (field === "oldName" ? rec.oldFolds : rec.sympFolds)![index]!;
    initials = (field === "oldName" ? rec.oldInitMasks : rec.sympInitMasks)![index]!;
  }
  return scoreField(folded, raw, field, !!(flags & han), ascii, (flags >>> FLAG_ISO_IUV_SHIFT) & 7,
    initials, rec.sylBloom, rec.initPairBloom, plan, detailed);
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

  function check(field: MatchField, index = 0): void {
    checks++;
    const raw = rawField(rec.entry, field, index);
    const score = scoreIndexed(rec, plan, field, index, raw, false)?.score ?? -1;
    if (score > bestScore) {
      bestScore = score;
      bestField = field;
      bestFieldIdx = index;
    }
  }

  check("name");
  const nameScore = bestScore;
  if (rec.altFold && bestScore < 980) check("altName");
  if (rec.oldFolds && bestScore < 930) {
    for (let i = 0; i < rec.oldFolds.length; i++) {
      if (nameScore < 560 || rec.oldFolds[i] === plan.norm) check("oldName", i);
    }
  }
  if (rec.sympFolds && bestScore < 900) {
    for (let i = 0; i < rec.sympFolds.length; i++) check("symptom", i);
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
  const { rec, field, fieldIdx } = item;
  const raw = rawField(rec.entry, field, fieldIdx);
  const detailed = scoreIndexed(rec, plan, field, fieldIdx, raw, true);
  const reason = detailed?.reason ?? (field === "altName" ? "name" : field);
  const ranges = detailed ? buildRanges(raw, detailed) : [];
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
  let nextOrder = 0;
  let cache: NarrowCache | null = null;

  function setEntry(entry: MatchEntry<T>): void {
    const existing = idToSlot.get(entry.id);
    if (existing !== undefined) {
      const prev = slots[existing]!;
      slots[existing] = buildRecord(entry, prev.order);
    } else {
      const rec = buildRecord(entry, nextOrder++);
      const slot = freeSlots.pop() ?? slots.length;
      slots[slot] = rec;
      idToSlot.set(entry.id, slot);
    }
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
    const narrowed =
      filter === undefined &&
      cache !== null &&
      cache.editBudget === plan.editBudgetSum &&
      cache.pinyinTypoCount === plan.pinyinTypoCount &&
      cache.looseHan === looseHan &&
      (plan.tokens.length < 3 || cache.tokenCount === plan.tokens.length) &&
      plan.norm.startsWith(cache.queryNorm);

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
      return idToSlot.size;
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
