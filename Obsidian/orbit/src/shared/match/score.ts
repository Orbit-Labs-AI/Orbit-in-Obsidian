import { foldWithMap, mapCpIndicesToRanges, mapUtf16SpanToRanges, mergeRanges } from "./fold.ts";
import { matchPinyin } from "./pinyin.ts";
import type { QueryPlan } from "./query.ts";
import { isPinyinSeparator } from "./readings.ts";
import type { FieldScore, MatchEntry, MatchField, MatchRange, MatchReason } from "./types.ts";
import { hasAnyFuzzyChunk, isAsciiWordChar, matchAsciiTokenFuzzyOnWords, matchWordInitials, scanAsciiWords } from "./words.ts";

function isWordBoundaryChar(code: number): boolean {
  return code === 40 || code === 41 || isPinyinSeparator(code);
}

function matchHanSubsequence(folded: string, plan: QueryPlan, withSpans: boolean): FieldScore | null {
  for (let i = 0; i < plan.hanChars.length; i++) {
    if (folded.indexOf(plan.hanChars[i]!) < 0) return null;
  }

  const qCompact = plan.compact;
  const qCps: number[] = [];
  for (let i = 0; i < qCompact.length; ) {
    const cp = qCompact.codePointAt(i)!;
    qCps.push(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  if (qCps.length < 2) return null;

  const fCps: number[] = [];
  for (let i = 0; i < folded.length; ) {
    const cp = folded.codePointAt(i)!;
    fCps.push(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  if (qCps.length > fCps.length) return null;

  let bestIndices: number[] | null = null;
  let bestSpan = 1e9;
  let bestStart = 1e9;

  for (let start = 0; start <= fCps.length - qCps.length; start++) {
    if (fCps[start] !== qCps[0]) continue;
    const indices: number[] = [start];
    let fi = start + 1;
    let qi = 1;
    while (fi < fCps.length && qi < qCps.length) {
      if (fCps[fi] === qCps[qi]) {
        indices.push(fi);
        qi++;
      }
      fi++;
    }
    if (qi === qCps.length) {
      const span = indices[indices.length - 1]! - start + 1;
      if (span < bestSpan || (span === bestSpan && start < bestStart)) {
        bestSpan = span;
        bestStart = start;
        bestIndices = indices;
      }
    }
  }

  if (bestIndices === null) return null;
  const gaps = bestSpan - qCps.length;
  if (gaps > 10) return null;

  const density = qCps.length / bestSpan;
  const score =
    (bestStart === 0 ? 695 : 645) +
    Math.round(density * 55) -
    Math.min(gaps, 8) * 14 +
    Math.round((qCps.length / fCps.length) * 30);
  return withSpans ? { score, reason: "name", cpIndices: bestIndices } : { score, reason: "name" };
}

function matchSymptomOverlap(folded: string, raw: string, plan: QueryPlan, withSpans: boolean): FieldScore | null {
  if (plan.hanCount >= 4) {
    let overlap = 0;
    for (let i = 0; i < plan.hanChars.length; i++) {
      if (folded.indexOf(plan.hanChars[i]!) >= 0) overlap++;
    }
    const ratio = overlap / Math.max(1, plan.hanChars.length);
    if (overlap >= 3 && ratio >= 0.7) {
      const score = 520 + Math.round(ratio * 140);
      if (!withSpans) return { score, reason: "symptom" };
      const qHanSet = new Set<number>();
      for (let i = 0; i < plan.hanChars.length; i++) {
        qHanSet.add(plan.hanChars[i]!.codePointAt(0)!);
      }
      const cpIndices: number[] = [];
      let cpIdx = 0;
      for (let i = 0; i < folded.length; ) {
        const cp = folded.codePointAt(i)!;
        if (qHanSet.has(cp)) cpIndices.push(cpIdx);
        cpIdx++;
        i += cp > 0xffff ? 2 : 1;
      }
      return { score, reason: "symptom", cpIndices };
    }
  }

  if (plan.tokens.length >= 3) {
    let wordCount = -1;
    let matched = 0;
    let eligible = 0;
    const spans: [number, number][] | null = withSpans ? [] : null;
    for (let i = 0; i < plan.tokens.length; i++) {
      const token = plan.tokens[i]!;
      const tok = token.text;
      if (token.ascii && tok.length < 3) continue;
      eligible++;
      let idx = -1;
      if (token.ascii) {
        let pos = 0;
        while ((pos = folded.indexOf(tok, pos)) >= 0) {
          if (pos === 0 || !isAsciiWordChar(folded.charCodeAt(pos - 1))) { idx = pos; break; }
          pos += 1;
        }
      } else {
        idx = folded.indexOf(tok);
      }
      if (idx >= 0) {
        matched++;
        if (spans !== null) spans.push([idx, idx + tok.length]);
      } else if (token.editBudget > 0 && hasAnyFuzzyChunk(folded, token.fuzzyChunks)) {
        if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
        const fuzzy = matchAsciiTokenFuzzyOnWords(
          tok,
          token.asciiMask,
          folded,
          wordCount,
          token.editBudget,
        );
        if (fuzzy !== null) {
          matched++;
          if (spans !== null) spans.push([fuzzy.start, fuzzy.end]);
        }
      }
    }
    const ratio = matched / Math.max(1, eligible);
    if (eligible >= 2 && matched >= 2 && ratio >= 0.66) {
      const score = 510 + Math.round(ratio * 140);
      return spans !== null ? { score, reason: "symptom", utf16Spans: spans } : { score, reason: "symptom" };
    }
  }

  return null;
}

function cpIndexToUtf16Offset(folded: string, targetCpIdx: number): number {
  let cpIdx = 0;
  let pos = 0;
  const len = folded.length;
  while (pos < len && cpIdx < targetCpIdx) {
    const c = folded.charCodeAt(pos);
    pos += c >= 0xd800 && c <= 0xdbff && pos + 1 < len ? 2 : 1;
    cpIdx++;
  }
  return pos;
}

function findDirectTokenMatch(
  folded: string,
  raw: string,
  tok: string,
  isAsciiTok: boolean,
): { readonly score: number; readonly start: number; readonly end: number } | null {
  const firstIdx = folded.indexOf(tok);
  if (firstIdx < 0) return null;

  const fLen = folded.length;
  const tLen = tok.length;
  const sameLen = raw.length === fLen;

  let bestScore = 0;
  let bestStart = firstIdx;
  let bestEnd = firstIdx + tLen;

  let pos = firstIdx;
  while (pos >= 0) {
    const prevIsWord = pos > 0 && isAsciiWordChar(folded.charCodeAt(pos - 1));
    const isCamelStart =
      prevIsWord &&
      sameLen &&
      raw.charCodeAt(pos - 1) >= 97 &&
      raw.charCodeAt(pos - 1) <= 122 &&
      raw.charCodeAt(pos) >= 65 &&
      raw.charCodeAt(pos) <= 90;
    const atWordStart = !prevIsWord || isCamelStart;

    const end = pos + tLen;
    const nextIsWord = end < fLen && isAsciiWordChar(folded.charCodeAt(end));
    const isCamelEnd =
      nextIsWord &&
      sameLen &&
      raw.charCodeAt(end - 1) >= 97 &&
      raw.charCodeAt(end - 1) <= 122 &&
      raw.charCodeAt(end) >= 65 &&
      raw.charCodeAt(end) <= 90;
    const atWordEnd = !nextIsWord || isCamelEnd;

    let sc: number;
    if (isAsciiTok && atWordStart && atWordEnd) {
      return { score: 100, start: pos, end };
    } else if (isAsciiTok && atWordStart) {
      sc = 92;
    } else {
      const atBoundary = pos === 0 || isWordBoundaryChar(folded.charCodeAt(pos - 1));
      sc = atBoundary ? 90 : 80;
    }

    if (sc > bestScore) {
      bestScore = sc;
      bestStart = pos;
      bestEnd = end;
    }
    if (!isAsciiTok && bestScore >= 90) break;
    pos = folded.indexOf(tok, pos + 1);
  }

  return { score: bestScore, start: bestStart, end: bestEnd };
}

function matchMultiToken(
  folded: string,
  raw: string,
  field: MatchField,
  plan: QueryPlan,
  hasHanField: boolean,
  hasAsciiField: boolean,
  isoIuvMask: number,
  sylBloom: Uint32Array | null,
  initPairBloom: Uint32Array | null,
  withSpans: boolean,
): FieldScore | null {
  const tokenCount = plan.tokens.length;
  if (tokenCount < 2) return null;

  const spans: [number, number][] | null = withSpans ? [] : null;
  const cpIndices: number[] | null = withSpans ? [] : null;
  const tokStarts = new Int32Array(tokenCount);
  let sum = 0;
  let usedReading = false;
  let usedFuzzy = false;
  let totalEdits = 0;
  let wordCount = -1;

  for (let ord = 0; ord < tokenCount; ord++) {
    const t = plan.tokenOrder[ord]!;
    const token = plan.tokens[t]!;
    const tok = token.text;
    const tokMask = token.asciiMask;

    let bestTokScore = 0;
    let tokStart = -1;
    let tokEnd = -1;
    let tokReading = false;
    let tokFuzzy = false;
    let tokEdits = 0;
    let tokCpIndices: readonly number[] | null = null;

    const direct = findDirectTokenMatch(folded, raw, tok, token.ascii);
    if (direct !== null) {
      bestTokScore = direct.score;
      tokStart = direct.start;
      tokEnd = direct.end;
    }

    if (bestTokScore === 0 && hasHanField && tokMask !== 0) {
      const py = matchPinyin(
        folded, tok, token.readings, hasAsciiField, isoIuvMask, sylBloom, initPairBloom, field !== "symptom", true,
      );
      if (py !== null) {
        bestTokScore = py.typo ? 62 : 76;
        tokReading = true;
        tokFuzzy = !!py.typo;
        tokEdits = py.typo ? 1 : 0;
        tokCpIndices = py.cpIndices;
        tokStart = cpIndexToUtf16Offset(folded, py.cpIndices[0]!);
      }
    }

    if (
      bestTokScore === 0 &&
      hasAsciiField &&
      token.editBudget > 0 &&
      hasAnyFuzzyChunk(folded, token.fuzzyChunks)
    ) {
      if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
      const fuzzy = matchAsciiTokenFuzzyOnWords(
        tok,
        tokMask,
        folded,
        wordCount,
        token.editBudget,
      );
      if (fuzzy !== null) {
        bestTokScore = fuzzy.edits === 1 ? 66 : 54;
        tokStart = fuzzy.start;
        tokEnd = fuzzy.end;
        tokFuzzy = true;
        tokEdits = fuzzy.edits;
      }
    }

    if (bestTokScore === 0) return null;

    tokStarts[t] = tokStart;
    if (tokReading) usedReading = true;
    if (tokFuzzy) {
      usedFuzzy = true;
      totalEdits += tokEdits;
    }
    if (withSpans) {
      if (tokCpIndices !== null) {
        for (let k = 0; k < tokCpIndices.length; k++) cpIndices!.push(tokCpIndices[k]!);
      } else if (tokStart >= 0 && tokEnd > tokStart) {
        spans!.push([tokStart, tokEnd]);
      }
    }
    sum += bestTokScore;
  }

  let inOrder = true;
  for (let i = 1; i < tokenCount; i++) {
    if (tokStarts[i]! < tokStarts[i - 1]!) {
      inOrder = false;
      break;
    }
  }

  const avg = sum / tokenCount;
  const brevity = Math.min(40, (plan.compact.length / Math.max(plan.compact.length, folded.length)) * 40);
  let score = 500 + avg * 2.8 + brevity;
  if (inOrder) score += 35;
  else score -= 12;
  if (usedFuzzy) score -= totalEdits * 35;

  return {
    score,
    reason: usedReading ? "reading" : "name",
    ...(spans !== null && spans.length > 0 ? { utf16Spans: spans } : {}),
    ...(cpIndices !== null && cpIndices.length > 0 ? { cpIndices } : {}),
  };
}

function applyFieldOffset(
  rawScore: number,
  rawReason: MatchReason,
  field: MatchField,
): { readonly score: number; readonly reason: MatchReason } | null {
  const minFloor = field === "symptom" ? 450 : 420;
  if (rawScore < minFloor) return null;
  let finalReason: MatchReason = rawReason;
  let fieldOffset = 0;
  if (field === "name") {
    fieldOffset = rawReason === "reading" ? -18 : 0;
  } else if (field === "altName") {
    fieldOffset = rawReason === "reading" ? -42 : -30;
  } else if (field === "oldName") {
    finalReason = "oldName";
    fieldOffset = rawReason === "reading" ? -125 : -105;
  } else {
    finalReason = "symptom";
    fieldOffset = -105;
  }
  return { score: rawScore + fieldOffset, reason: finalReason };
}

export function scoreField(
  folded: string,
  raw: string,
  field: MatchField,
  hasHanField: boolean,
  hasAsciiField: boolean,
  isoIuvMask: number,
  wordInitMask: number,
  sylBloom: Uint32Array | null,
  initPairBloom: Uint32Array | null,
  plan: QueryPlan,
  withSpans: boolean,
): FieldScore | null {
  if (!folded) return null;

  let bestScore = -1;
  let bestReason: MatchReason = "name";
  let bestUtf16: readonly (readonly [number, number])[] | undefined;
  let bestCps: readonly number[] | undefined;

  const brevity = Math.min(45, (plan.compact.length / Math.max(plan.compact.length, folded.length)) * 45);

  function accept(
    sc: number,
    reason: MatchReason,
    utf16?: readonly (readonly [number, number])[],
    cps?: readonly number[],
  ): void {
    if (sc > bestScore) {
      bestScore = sc;
      bestReason = reason;
      if (withSpans) {
        bestUtf16 = utf16;
        bestCps = cps;
      }
    }
  }

  if (folded === plan.norm) {
    accept(1000, "name", withSpans ? [[0, folded.length]] : undefined);
  } else if (folded.startsWith(plan.norm)) {
    accept(865 + brevity, "name", withSpans ? [[0, plan.norm.length]] : undefined);
  } else {
    const subIdx = folded.indexOf(plan.norm);
    if (subIdx >= 0) {
      const atBoundary = subIdx === 0 || isWordBoundaryChar(folded.charCodeAt(subIdx - 1));
      const base = atBoundary ? 775 : 700;
      const posPenalty = Math.min(25, subIdx * 1.2);
      accept(
        base + brevity - posPenalty,
        "name",
        withSpans ? [[subIdx, subIdx + plan.norm.length]] : undefined,
      );
    } else if (plan.norm !== plan.compact) {
      const compactIdx = folded.indexOf(plan.compact);
      if (compactIdx >= 0) {
        const atBoundary = compactIdx === 0 || isWordBoundaryChar(folded.charCodeAt(compactIdx - 1));
        accept(
          (atBoundary ? 750 : 680) + brevity,
          "name",
          withSpans ? [[compactIdx, compactIdx + plan.compact.length]] : undefined,
        );
      }
    }
  }

  if (bestScore < 850) {
    let wordCount = -1;
    const single = plan.tokens.length === 1 ? plan.tokens[0] : undefined;
    if (plan.tokens.length >= 2) {
      const mt = matchMultiToken(
        folded,
        raw,
        field,
        plan,
        hasHanField,
        hasAsciiField,
        isoIuvMask,
        sylBloom,
        initPairBloom,
        withSpans,
      );
      if (mt !== null) accept(mt.score, mt.reason, mt.utf16Spans, mt.cpIndices);
    }

    if (
      hasAsciiField &&
      single?.ascii &&
      plan.compact.length >= 2 &&
      (wordInitMask === 0 || (plan.asciiMask & ~wordInitMask) === 0)
    ) {
      if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
      if (wordCount >= 2) {
        const wi = matchWordInitials(plan.compact, wordCount, withSpans);
        if (wi !== null) accept(wi.score, wi.reason, wi.utf16Spans);
      }
    }

    if (hasHanField && plan.tryCompactReading) {
      const allowTypo = single !== undefined && plan.hanCount === 0 && bestScore < 620;
      const py = matchPinyin(
        folded, plan.compact, plan.readings, hasAsciiField, isoIuvMask, sylBloom, initPairBloom,
        field !== "symptom", allowTypo,
      );
      if (py !== null) accept(py.score, "reading", undefined, py.cpIndices);
    }

    if (hasHanField && plan.hanCount >= 2 && bestScore < 740) {
      const hs = matchHanSubsequence(folded, plan, withSpans);
      if (hs !== null) accept(hs.score, hs.reason, undefined, hs.cpIndices);
    }

    if (
      hasAsciiField &&
      single !== undefined &&
      single.editBudget > 0 &&
      bestScore < 640 &&
      hasAnyFuzzyChunk(folded, single.fuzzyChunks)
    ) {
      if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
      const fuzzy = matchAsciiTokenFuzzyOnWords(
        single.text,
        single.asciiMask,
        folded,
        wordCount,
        single.editBudget,
      );
      if (fuzzy !== null) {
        const startBonus = fuzzy.start === 0 ? 35 : 0;
        const wordBonus = fuzzy.exactWord ? 30 : 0;
        const sc = 590 - fuzzy.edits * 75 + startBonus + wordBonus + Math.round(brevity * 0.6);
        accept(sc, "name", withSpans ? [[fuzzy.start, fuzzy.end]] : undefined);
      }
    }

    if (field === "symptom" && bestScore < 620) {
      const sym = matchSymptomOverlap(folded, raw, plan, withSpans);
      if (sym !== null) accept(sym.score, sym.reason, sym.utf16Spans, sym.cpIndices);
    }
  }

  if (bestScore < 0) return null;
  const adjusted = applyFieldOffset(bestScore, bestReason, field);
  if (!withSpans || adjusted === null) return adjusted;
  return {
    score: adjusted.score,
    reason: adjusted.reason,
    ...(bestUtf16 !== undefined ? { utf16Spans: bestUtf16 } : {}),
    ...(bestCps !== undefined ? { cpIndices: bestCps } : {}),
  };
}

export function buildRanges(rawText: string, hit: FieldScore): MatchRange[] {
  const folded = foldWithMap(rawText);
  const out: MatchRange[] = [];
  if (hit.cpIndices !== undefined && hit.cpIndices.length > 0) {
    const mapped = mapCpIndicesToRanges(folded, hit.cpIndices);
    for (let i = 0; i < mapped.length; i++) out.push(mapped[i]!);
  }
  if (hit.utf16Spans !== undefined && hit.utf16Spans.length > 0) {
    for (let i = 0; i < hit.utf16Spans.length; i++) {
      const span = hit.utf16Spans[i]!;
      const mapped = mapUtf16SpanToRanges(folded, span[0], span[1]);
      for (let j = 0; j < mapped.length; j++) out.push(mapped[j]!);
    }
  }
  return mergeRanges(out);
}

export function computeRecencyBonus(
  entry: MatchEntry<unknown>,
  markedAt: number | undefined,
  recentMap: Map<string, number> | null,
  now: number,
  queryCompactLen: number,
): number {
  let weight = 0;
  if (recentMap !== null) {
    const rank = recentMap.get(entry.id);
    if (rank !== undefined) {
      weight = Math.max(weight, 1 / (1 + rank * 0.25));
    }
  }
  const ts =
    markedAt !== undefined && entry.recentAt !== undefined
      ? Math.max(markedAt, entry.recentAt)
      : (markedAt ?? entry.recentAt);
  if (ts !== undefined && ts > 0) {
    const ageMs = Math.max(0, now - ts);
    const halfLifeMs = 7 * 24 * 60 * 60 * 1000;
    const decay = Math.pow(0.5, ageMs / halfLifeMs);
    if (decay > weight) weight = decay;
  }
  if (weight <= 0) return 0;

  const scale = queryCompactLen === 0 ? 220 : queryCompactLen <= 2 ? 185 : queryCompactLen === 3 ? 115 : 42;
  return weight * scale;
}
