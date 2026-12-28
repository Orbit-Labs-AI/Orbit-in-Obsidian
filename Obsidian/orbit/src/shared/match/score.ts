import { foldText, foldWithMap, isHanCodePoint, mapCpIndicesToRanges, mapUtf16SpanToRanges, mergeRanges } from "./fold.ts";
import { hanPinyinCharMask, matchPinyinMixed } from "./pinyin.ts";
import type { MatchEntry, MatchField, MatchRange, MatchReason } from "./types.ts";

const DIGIT_BIT = 1 << 26;

export interface WordSpan {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface QueryPlan {
  readonly raw: string;
  readonly norm: string;
  readonly compact: string;
  readonly tokens: readonly string[];
  readonly tokenAsciiMasks: readonly number[];
  readonly tokenEditBudgets: readonly number[];
  readonly hanMask: number;
  readonly hanCount: number;
  readonly asciiMask: number;
  readonly hasDigits: boolean;
  readonly mayBeTypo: boolean;
  readonly maxMissingAscii: number;
}

export interface FieldScore {
  readonly score: number;
  readonly reason: MatchReason;
  readonly utf16Spans?: readonly (readonly [number, number])[];
  readonly cpIndices?: readonly number[];
}

export interface TextMasks {
  readonly charMask: number;
  readonly directAsciiMask: number;
  readonly hanMask: number;
  readonly hasHan: boolean;
}

export function hanBit(cp: number): number {
  return 1 << (Math.imul(cp, 2654435761) >>> 27);
}

export function popcount32(x: number): number {
  let v = x | 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

export function computeTextMasks(folded: string): TextMasks {
  let charMask = 0;
  let directAsciiMask = 0;
  let hanMask = 0;
  let hasHan = false;

  for (let i = 0; i < folded.length; ) {
    const cp = folded.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    if (cp >= 97 && cp <= 122) {
      const bit = 1 << (cp - 97);
      charMask |= bit;
      directAsciiMask |= bit;
    } else if (cp >= 48 && cp <= 57) {
      charMask |= DIGIT_BIT;
    } else if (isHanCodePoint(cp)) {
      hasHan = true;
      hanMask |= hanBit(cp);
      charMask |= hanPinyinCharMask(cp);
    }
  }

  return { charMask, directAsciiMask, hanMask, hasHan };
}

function tokenEditBudget(token: string): number {
  if (token.length < 4) return 0;
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    if (c < 97 || c > 122) return 0;
  }
  return token.length >= 7 ? 2 : 1;
}

export function buildQueryPlan(rawQuery: string): QueryPlan {
  const folded = foldText(rawQuery).trim();
  const norm = folded.replace(/\s+/g, " ");
  const compact = norm.replace(/\s+/g, "");
  const tokens = norm ? norm.split(" ") : [];

  let hanMask = 0;
  let hanCount = 0;
  let asciiMask = 0;
  let hasDigits = false;

  for (let i = 0; i < compact.length; ) {
    const cp = compact.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    if (cp >= 97 && cp <= 122) {
      asciiMask |= 1 << (cp - 97);
    } else if (cp >= 48 && cp <= 57) {
      hasDigits = true;
    } else if (isHanCodePoint(cp)) {
      hanCount++;
      hanMask |= hanBit(cp);
    }
  }

  const tokenAsciiMasks: number[] = [];
  const tokenEditBudgets: number[] = [];
  let totalBudget = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    let tm = 0;
    for (let j = 0; j < tok.length; j++) {
      const c = tok.charCodeAt(j);
      if (c >= 97 && c <= 122) tm |= 1 << (c - 97);
    }
    tokenAsciiMasks.push(tm);
    const b = tokenEditBudget(tok);
    tokenEditBudgets.push(b);
    totalBudget += b;
  }
  const maxMissingAscii = Math.min(3, totalBudget);

  return {
    raw: rawQuery,
    norm,
    compact,
    tokens,
    tokenAsciiMasks,
    tokenEditBudgets,
    hanMask,
    hanCount,
    asciiMask,
    hasDigits,
    mayBeTypo: totalBudget > 0,
    maxMissingAscii,
  };
}

export function passesPrefilter(
  charMask: number,
  directAsciiMask: number,
  hanMask: number,
  hasHan: boolean,
  hasSymptoms: boolean,
  plan: QueryPlan,
): boolean {
  if (plan.hanCount > 0) {
    if (!hasHan) return false;
    if ((!hasSymptoms || plan.hanCount <= 3) && (hanMask & plan.hanMask) !== plan.hanMask) {
      return false;
    }
  }
  if (plan.asciiMask !== 0) {
    const allowPartialSymptom = hasSymptoms && plan.tokens.length >= 3;
    let passedTokens = 0;
    for (let i = 0; i < plan.tokenAsciiMasks.length; i++) {
      const tm = plan.tokenAsciiMasks[i]!;
      if (tm === 0) {
        passedTokens++;
        continue;
      }
      const exactInAll = (tm & ~charMask) === 0;
      const b = plan.tokenEditBudgets[i]!;
      const ok = exactInAll || (b > 0 && popcount32(tm & ~directAsciiMask) <= b);
      if (ok) {
        passedTokens++;
      } else if (!allowPartialSymptom) {
        return false;
      }
    }
    if (allowPartialSymptom && passedTokens / plan.tokens.length < 0.66) {
      return false;
    }
  }
  if (plan.hasDigits && (charMask & DIGIT_BIT) === 0 && !hasSymptoms) {
    return false;
  }
  return true;
}

function isWordBoundaryChar(code: number): boolean {
  return (
    code === 32 ||
    code === 45 ||
    code === 95 ||
    code === 47 ||
    code === 46 ||
    code === 58 ||
    code === 40 ||
    code === 41 ||
    code === 183
  );
}

function isAsciiWordChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

function extractWords(folded: string, raw?: string): WordSpan[] {
  const words: WordSpan[] = [];
  const sameLen = raw !== undefined && raw.length === folded.length;
  let i = 0;
  while (i < folded.length) {
    if (!isAsciiWordChar(folded.charCodeAt(i))) {
      i++;
      continue;
    }
    const start = i;
    i++;
    while (i < folded.length && isAsciiWordChar(folded.charCodeAt(i))) {
      if (sameLen) {
        const prevRaw = raw.charCodeAt(i - 1);
        const curRaw = raw.charCodeAt(i);
        if (prevRaw >= 97 && prevRaw <= 122 && curRaw >= 65 && curRaw <= 90) {
          words.push({ text: folded.slice(start, i), start, end: i });
          break;
        }
      }
      i++;
    }
    const last = words[words.length - 1];
    if (last === undefined || last.end !== i) {
      const segStart = last !== undefined && last.end > start ? last.end : start;
      words.push({ text: folded.slice(segStart, i), start: segStart, end: i });
    }
  }
  return words;
}

let osaPrev2 = new Int32Array(64);
let osaPrev1 = new Int32Array(64);
let osaCurr = new Int32Array(64);

function ensureOsaBuffers(size: number): void {
  if (osaCurr.length >= size) return;
  const next = Math.max(size, osaCurr.length * 2);
  osaPrev2 = new Int32Array(next);
  osaPrev1 = new Int32Array(next);
  osaCurr = new Int32Array(next);
}

function boundedOsa(a: string, b: string, maxEdits: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxEdits) return maxEdits + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  ensureOsaBuffers(lb + 1);
  for (let j = 0; j <= lb; j++) osaPrev1[j] = j;

  for (let i = 1; i <= la; i++) {
    const ca = a.charCodeAt(i - 1);
    osaCurr[0] = i;
    let rowMin = i;
    const jMin = Math.max(1, i - maxEdits - 1);
    const jMax = Math.min(lb, i + maxEdits + 1);
    if (jMin > 1) osaCurr[jMin - 1] = maxEdits + 1;

    for (let j = jMin; j <= jMax; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = osaPrev1[j]! + 1;
      const ins = osaCurr[j - 1]! + 1;
      if (ins < val) val = ins;
      const sub = osaPrev1[j - 1]! + cost;
      if (sub < val) val = sub;
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        const trans = osaPrev2[j - 2]! + 1;
        if (trans < val) val = trans;
      }
      osaCurr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (jMax < lb) osaCurr[jMax + 1] = maxEdits + 1;
    if (rowMin > maxEdits) return maxEdits + 1;

    const tmp = osaPrev2;
    osaPrev2 = osaPrev1;
    osaPrev1 = osaCurr;
    osaCurr = tmp;
  }

  return osaPrev1[lb]!;
}

interface FuzzyWordHit {
  readonly edits: number;
  readonly start: number;
  readonly end: number;
  readonly exactWord: boolean;
  readonly prefixMatch: boolean;
}

function asciiMaskOf(str: string): number {
  let m = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c >= 97 && c <= 122) m |= 1 << (c - 97);
  }
  return m;
}

function matchAsciiTokenFuzzy(token: string, words: readonly WordSpan[]): FuzzyWordHit | null {
  const maxEdits = tokenEditBudget(token);
  if (maxEdits === 0) return null;
  const tokMask = asciiMaskOf(token);

  let best: FuzzyWordHit | null = null;

  function consider(candText: string, start: number, end: number, exactWord: boolean, prefixMatch: boolean): void {
    if (Math.abs(token.length - candText.length) > maxEdits) return;
    const cm = asciiMaskOf(candText);
    if (popcount32(tokMask & ~cm) > maxEdits) return;
    const edits = boundedOsa(token, candText, maxEdits);
    if (edits > maxEdits) return;
    const denom = Math.max(token.length, candText.length);
    if (edits / denom > 0.29) return;
    if (token.length === 4 && edits === 1 && token.charCodeAt(0) !== candText.charCodeAt(0)) {
      if (token.slice(1) !== candText.slice(1)) return;
    }
    if (
      best === null ||
      edits < best.edits ||
      (edits === best.edits && exactWord && !best.exactWord) ||
      (edits === best.edits && exactWord === best.exactWord && start < best.start)
    ) {
      best = { edits, start, end, exactWord, prefixMatch };
    }
  }

  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w.text.length >= 3) {
      consider(w.text, w.start, w.end, true, false);
      if (w.text.length > token.length && token.length >= 4) {
        const pref = w.text.slice(0, token.length);
        consider(pref, w.start, w.start + token.length, false, true);
      }
    }
    if (i + 1 < words.length) {
      const next = words[i + 1]!;
      if (next.start - w.end <= 1) {
        const joined = w.text + next.text;
        consider(joined, w.start, next.end, true, false);
      }
    }
  }

  return best;
}

function matchWordInitialsFast(qCompact: string, folded: string, raw?: string): number {
  const qLen = qCompact.length;
  if (qLen < 2) return -1;
  for (let i = 0; i < qLen; i++) {
    const c = qCompact.charCodeAt(i);
    if (c < 97 || c > 122) return -1;
  }
  const sameLen = raw !== undefined && raw.length === folded.length;
  let wCount = 0;
  let inWord = false;
  let prevRaw = 0;
  const inits: number[] = [];
  for (let i = 0; i < folded.length; i++) {
    const c = folded.charCodeAt(i);
    const isW = isAsciiWordChar(c);
    if (!isW) {
      inWord = false;
      continue;
    }
    const curRaw = sameLen ? raw.charCodeAt(i) : 0;
    const isCamel = inWord && sameLen && prevRaw >= 97 && prevRaw <= 122 && curRaw >= 65 && curRaw <= 90;
    if (!inWord || isCamel) {
      inits.push(c);
      wCount++;
      inWord = true;
    }
    prevRaw = curRaw;
  }
  if (wCount < 2 || qLen > wCount) return -1;

  for (let s = 0; s <= wCount - qLen; s++) {
    let ok = true;
    for (let j = 0; j < qLen; j++) {
      if (inits[s + j] !== qCompact.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return (s === 0 ? 775 : 725) + Math.round((qLen / wCount) * 35);
    }
  }

  if (qLen < 3 || qLen / wCount < 0.45) return -1;
  let wi = 0;
  let firstIdx = -1;
  let lastIdx = -1;
  for (let qi = 0; qi < qLen; qi++) {
    const target = qCompact.charCodeAt(qi);
    while (wi < wCount && inits[wi] !== target) wi++;
    if (wi === wCount) return -1;
    if (firstIdx < 0) firstIdx = wi;
    lastIdx = wi;
    wi++;
  }
  const skipped = lastIdx - firstIdx + 1 - qLen;
  if (skipped > 2) return -1;
  return (firstIdx === 0 ? 720 : 680) - skipped * 25 + Math.round((qLen / wCount) * 30);
}

function matchWordInitials(qCompact: string, words: readonly WordSpan[]): FieldScore | null {
  if (qCompact.length < 2 || qCompact.length > words.length || words.length < 2) return null;
  for (let i = 0; i < qCompact.length; i++) {
    const c = qCompact.charCodeAt(i);
    if (c < 97 || c > 122) return null;
  }

  let contiguousStart = -1;
  for (let s = 0; s <= words.length - qCompact.length; s++) {
    let ok = true;
    for (let j = 0; j < qCompact.length; j++) {
      if (words[s + j]!.text.charCodeAt(0) !== qCompact.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      contiguousStart = s;
      break;
    }
  }

  if (contiguousStart >= 0) {
    const spans: [number, number][] = [];
    for (let j = 0; j < qCompact.length; j++) {
      const w = words[contiguousStart + j]!;
      spans.push([w.start, w.start + 1]);
    }
    const coverage = qCompact.length / words.length;
    const score = (contiguousStart === 0 ? 775 : 725) + Math.round(coverage * 35);
    return { score, reason: "name", utf16Spans: spans };
  }

  if (qCompact.length < 3 || qCompact.length / words.length < 0.45) return null;

  let wi = 0;
  const matched: WordSpan[] = [];
  for (let qi = 0; qi < qCompact.length; qi++) {
    const target = qCompact.charCodeAt(qi);
    while (wi < words.length && words[wi]!.text.charCodeAt(0) !== target) wi++;
    if (wi === words.length) return null;
    matched.push(words[wi]!);
    wi++;
  }

  const firstWordIdx = words.indexOf(matched[0]!);
  const lastWordIdx = words.indexOf(matched[matched.length - 1]!);
  const skipped = lastWordIdx - firstWordIdx + 1 - matched.length;
  if (skipped > 2) return null;

  const spans: [number, number][] = matched.map(w => [w.start, w.start + 1]);
  const score = (firstWordIdx === 0 ? 720 : 680) - skipped * 25 + Math.round((matched.length / words.length) * 30);
  return { score, reason: "name", utf16Spans: spans };
}

function matchHanSubsequence(folded: string, qCompact: string): FieldScore | null {
  const fCps: number[] = [];
  for (let i = 0; i < folded.length; ) {
    const cp = folded.codePointAt(i)!;
    fCps.push(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  const qCps: number[] = [];
  for (let i = 0; i < qCompact.length; ) {
    const cp = qCompact.codePointAt(i)!;
    qCps.push(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  if (qCps.length < 2 || qCps.length > fCps.length) return null;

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
  return { score, reason: "name", cpIndices: bestIndices };
}

function matchSymptomOverlap(folded: string, plan: QueryPlan): FieldScore | null {
  if (plan.hanCount >= 4) {
    const fCps: number[] = [];
    const fHanSet = new Set<number>();
    for (let i = 0; i < folded.length; ) {
      const cp = folded.codePointAt(i)!;
      fCps.push(cp);
      if (isHanCodePoint(cp)) fHanSet.add(cp);
      i += cp > 0xffff ? 2 : 1;
    }
    const qHanSet = new Set<number>();
    for (let i = 0; i < plan.compact.length; ) {
      const cp = plan.compact.codePointAt(i)!;
      if (isHanCodePoint(cp)) qHanSet.add(cp);
      i += cp > 0xffff ? 2 : 1;
    }
    let overlap = 0;
    for (const cp of qHanSet) {
      if (fHanSet.has(cp)) overlap++;
    }
    const ratio = overlap / Math.max(1, qHanSet.size);
    if (overlap >= 3 && ratio >= 0.7) {
      const cpIndices: number[] = [];
      for (let i = 0; i < fCps.length; i++) {
        if (qHanSet.has(fCps[i]!)) cpIndices.push(i);
      }
      return { score: 520 + Math.round(ratio * 140), reason: "symptom", cpIndices };
    }
  }

  if (plan.tokens.length >= 3) {
    const words = extractWords(folded);
    let matched = 0;
    const spans: [number, number][] = [];
    for (let i = 0; i < plan.tokens.length; i++) {
      const tok = plan.tokens[i]!;
      const idx = folded.indexOf(tok);
      if (idx >= 0) {
        matched++;
        spans.push([idx, idx + tok.length]);
      } else {
        const fuzzy = matchAsciiTokenFuzzy(tok, words);
        if (fuzzy !== null) {
          matched++;
          spans.push([fuzzy.start, fuzzy.end]);
        }
      }
    }
    const ratio = matched / plan.tokens.length;
    if (matched >= 2 && ratio >= 0.66) {
      return { score: 510 + Math.round(ratio * 140), reason: "symptom", utf16Spans: spans };
    }
  }

  return null;
}

function matchMultiToken(
  folded: string,
  raw: string,
  plan: QueryPlan,
  words: readonly WordSpan[],
  hasHanField: boolean,
): FieldScore | null {
  if (plan.tokens.length < 2) return null;

  const spans: [number, number][] = [];
  let sum = 0;
  let lastStart = -1;
  let inOrder = true;
  let usedReading = false;
  let usedFuzzy = false;
  let totalEdits = 0;

  for (let t = 0; t < plan.tokens.length; t++) {
    const tok = plan.tokens[t]!;
    let bestTokScore = 0;
    let tokStart = -1;
    let tokEnd = -1;
    let tokReading = false;
    let tokFuzzy = false;
    let tokEdits = 0;

    for (let w = 0; w < words.length; w++) {
      const word = words[w]!;
      if (word.text === tok) {
        bestTokScore = 100;
        tokStart = word.start;
        tokEnd = word.end;
        break;
      }
      if (word.text.startsWith(tok) && bestTokScore < 92) {
        bestTokScore = 92;
        tokStart = word.start;
        tokEnd = word.start + tok.length;
      }
    }

    if (bestTokScore < 85) {
      const idx = folded.indexOf(tok);
      if (idx >= 0) {
        const atBoundary = idx === 0 || isWordBoundaryChar(folded.charCodeAt(idx - 1));
        const sc = atBoundary ? 90 : 80;
        if (sc > bestTokScore) {
          bestTokScore = sc;
          tokStart = idx;
          tokEnd = idx + tok.length;
        }
      }
    }

    if (bestTokScore === 0 && hasHanField) {
      const py = matchPinyinMixed(folded, tok);
      if (py !== null) {
        bestTokScore = 76;
        tokReading = true;
        const fMap = foldWithMap(raw);
        const mapped = mapCpIndicesToRanges(fMap, py.cpIndices);
        if (mapped.length > 0) {
          tokStart = mapped[0]!.start;
          tokEnd = mapped[mapped.length - 1]!.end;
        }
      }
    }

    if (bestTokScore === 0) {
      const fuzzy = matchAsciiTokenFuzzy(tok, words);
      if (fuzzy !== null) {
        bestTokScore = fuzzy.edits === 1 ? 66 : 54;
        tokStart = fuzzy.start;
        tokEnd = fuzzy.end;
        tokFuzzy = true;
        tokEdits = fuzzy.edits;
      }
    }

    if (bestTokScore === 0) return null;

    if (tokStart < lastStart) inOrder = false;
    lastStart = tokStart;
    if (tokReading) usedReading = true;
    if (tokFuzzy) {
      usedFuzzy = true;
      totalEdits += tokEdits;
    }
    if (tokStart >= 0 && tokEnd > tokStart) {
      spans.push([tokStart, tokEnd]);
    }
    sum += bestTokScore;
  }

  const avg = sum / plan.tokens.length;
  const brevity = Math.min(40, (plan.compact.length / Math.max(plan.compact.length, folded.length)) * 40);
  let score = 500 + avg * 2.8 + brevity;
  if (inOrder) score += 35;
  else score -= 12;
  if (usedFuzzy) score -= totalEdits * 35;
  return {
    score,
    reason: usedReading ? "reading" : "name",
    utf16Spans: spans,
  };
}

function applyFieldOffset(rawScore: number, rawReason: MatchReason, field: MatchField): { readonly score: number; readonly reason: MatchReason } | null {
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

function evaluateFieldCore(
  folded: string,
  raw: string,
  field: MatchField,
  hasHanField: boolean,
  hasAsciiField: boolean,
  plan: QueryPlan,
  withSpans: boolean,
): {
  readonly score: number;
  readonly reason: MatchReason;
  readonly utf16Spans?: readonly (readonly [number, number])[];
  readonly cpIndices?: readonly number[];
} | null {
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
    let words: WordSpan[] | null = null;
    const getWords = (): WordSpan[] => (words ??= hasAsciiField ? extractWords(folded, raw) : []);

    if (plan.tokens.length >= 2) {
      const mt = matchMultiToken(folded, raw, plan, getWords(), hasHanField);
      if (mt !== null) accept(mt.score, mt.reason, mt.utf16Spans, mt.cpIndices);
    }

    if (hasAsciiField && plan.tokens.length === 1 && plan.hanCount === 0 && plan.compact.length >= 2) {
      if (!withSpans) {
        const wi = matchWordInitialsFast(plan.compact, folded, raw);
        if (wi > bestScore) accept(wi, "name");
      } else {
        const ws = getWords();
        if (ws.length >= 2) {
          const wi = matchWordInitials(plan.compact, ws);
          if (wi !== null) accept(wi.score, wi.reason, wi.utf16Spans);
        }
      }
    }

    if (hasHanField && plan.asciiMask !== 0) {
      const py = matchPinyinMixed(folded, plan.compact, field !== "symptom");
      if (py !== null) accept(py.score, "reading", undefined, py.cpIndices);
    }

    if (hasHanField && plan.hanCount >= 2 && bestScore < 740) {
      const hs = matchHanSubsequence(folded, plan.compact);
      if (hs !== null) accept(hs.score, hs.reason, undefined, hs.cpIndices);
    }

    if (hasAsciiField && plan.tokens.length === 1 && plan.mayBeTypo && bestScore < 640) {
      const ws = getWords();
      if (ws.length > 0) {
        const fuzzy = matchAsciiTokenFuzzy(plan.tokens[0]!, ws);
        if (fuzzy !== null) {
          const startBonus = fuzzy.start === 0 ? 35 : 0;
          const wordBonus = fuzzy.exactWord ? 30 : 0;
          const sc = 590 - fuzzy.edits * 75 + startBonus + wordBonus + Math.round(brevity * 0.6);
          accept(sc, "name", withSpans ? [[fuzzy.start, fuzzy.end]] : undefined);
        }
      }
    }

    if (field === "symptom" && bestScore < 620) {
      const sym = matchSymptomOverlap(folded, plan);
      if (sym !== null) accept(sym.score, sym.reason, sym.utf16Spans, sym.cpIndices);
    }
  }

  if (bestScore < 0) return null;
  const adjusted = applyFieldOffset(bestScore, bestReason, field);
  if (adjusted === null) return null;
  return {
    score: adjusted.score,
    reason: adjusted.reason,
    ...(bestUtf16 !== undefined ? { utf16Spans: bestUtf16 } : {}),
    ...(bestCps !== undefined ? { cpIndices: bestCps } : {}),
  };
}

export function scoreFieldFast(
  folded: string,
  raw: string,
  field: MatchField,
  hasHanField: boolean,
  hasAsciiField: boolean,
  plan: QueryPlan,
): number {
  const res = evaluateFieldCore(folded, raw, field, hasHanField, hasAsciiField, plan, false);
  return res === null ? -1 : res.score;
}

export function scoreFieldText(
  folded: string,
  raw: string,
  field: MatchField,
  hasHanField: boolean,
  hasAsciiField: boolean,
  plan: QueryPlan,
): FieldScore | null {
  return evaluateFieldCore(folded, raw, field, hasHanField, hasAsciiField, plan, true);
}

export function buildRanges(rawText: string, hit: FieldScore): MatchRange[] {
  const folded = foldWithMap(rawText);
  if (hit.cpIndices !== undefined) {
    return mapCpIndicesToRanges(folded, hit.cpIndices);
  }
  if (hit.utf16Spans !== undefined && hit.utf16Spans.length > 0) {
    const out: MatchRange[] = [];
    for (let i = 0; i < hit.utf16Spans.length; i++) {
      const span = hit.utf16Spans[i]!;
      const mapped = mapUtf16SpanToRanges(folded, span[0], span[1]);
      for (let j = 0; j < mapped.length; j++) out.push(mapped[j]!);
    }
    return mergeRanges(out);
  }
  return [];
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
  const ts = markedAt !== undefined && entry.recentAt !== undefined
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
