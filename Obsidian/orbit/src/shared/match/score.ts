import { foldText, foldWithMap, isHanCodePoint, mapCpIndicesToRanges, mapUtf16SpanToRanges, mergeRanges } from "./fold.ts";
import {
  computeQuerySylBloom,
  getPinyinTables,
  hanPinyinInitMask,
  matchPinyinMixed,
  matchPinyinTypo1,
  orExtraSylBits,
  type IuvSylGroup,
} from "./pinyin.ts";
import type { MatchEntry, MatchField, MatchRange, MatchReason } from "./types.ts";

const DIGIT_BIT = 1 << 26;
const CJK_START = 0x4e00;
const CJK_END = 0x9fff;

export interface QueryPlan {
  readonly raw: string;
  readonly norm: string;
  readonly compact: string;
  readonly tokens: readonly string[];
  readonly tokenAsciiMasks: readonly number[];
  readonly tokenEditBudgets: readonly number[];
  readonly tokenPinyinTypo: readonly boolean[];
  readonly tokenHasFullSyl: readonly boolean[];
  readonly tokenSylBits: readonly (Uint32Array | null)[];
  readonly tokenIuvGroups: readonly (readonly IuvSylGroup[])[];
  readonly tokenDisjointIuv: readonly (readonly IuvSylGroup[])[];
  readonly tokenInitPairBits: readonly (Uint32Array | null)[];
  readonly tokenFuzzyChunks: readonly (readonly string[] | null)[];
  readonly tokenOrder: readonly number[];
  readonly compactHasFullSyl: boolean;
  readonly compactCanTypo1: boolean;
  readonly compactSylBits: Uint32Array | null;
  readonly compactIuvGroups: readonly IuvSylGroup[];
  readonly compactDisjointIuv: readonly IuvSylGroup[];
  readonly compactInitPairBits: Uint32Array | null;
  readonly hanMaskLo: number;
  readonly hanMaskHi: number;
  readonly hanCount: number;
  readonly hanChars: readonly string[];
  readonly asciiMask: number;
  readonly hasDigits: boolean;
  readonly mayBeTypo: boolean;
  readonly editBudgetSum: number;
  readonly pinyinTypoCount: number;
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
  readonly wordInitMask: number;
  readonly pyInitMask: number;
  readonly hanMaskLo: number;
  readonly hanMaskHi: number;
  readonly hasHan: boolean;
  readonly isoIuvMask: number;
}

export function hanBitLo(cp: number): number {
  return 1 << (Math.imul(cp, 2654435761) >>> 27);
}

export function hanBitHi(cp: number): number {
  return 1 << (Math.imul(cp, 2246822519) >>> 27);
}

export function popcount32(x: number): number {
  let v = x | 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function isAsciiWordChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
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

function isPinyinSep(cp: number): boolean {
  return cp === 32 || cp === 45 || cp === 95 || cp === 47 || cp === 46 || cp === 58 || cp === 183;
}

export function computeTextMasks(
  folded: string,
  raw?: string,
  outSylBloom?: Uint32Array,
  outSylOff = 0,
  outInitPair?: Uint32Array,
): TextMasks {
  const { initMasks, charMasks, charSylBits } = getPinyinTables();
  let charMask = 0;
  let directAsciiMask = 0;
  let wordInitMask = 0;
  let pyInitMask = 0;
  let hanMaskLo = 0;
  let hanMaskHi = 0;
  let hasHan = false;
  let isoIuvMask = 0;

  let s0 = outSylBloom !== undefined ? outSylBloom[outSylOff]! : 0;
  let s1 = outSylBloom !== undefined ? outSylBloom[outSylOff + 1]! : 0;
  let s2 = outSylBloom !== undefined ? outSylBloom[outSylOff + 2]! : 0;
  let s3 = outSylBloom !== undefined ? outSylBloom[outSylOff + 3]! : 0;
  let s4 = outSylBloom !== undefined ? outSylBloom[outSylOff + 4]! : 0;
  let s5 = outSylBloom !== undefined ? outSylBloom[outSylOff + 5]! : 0;
  let s6 = outSylBloom !== undefined ? outSylBloom[outSylOff + 6]! : 0;
  let s7 = outSylBloom !== undefined ? outSylBloom[outSylOff + 7]! : 0;

  let p0 = outInitPair !== undefined ? outInitPair[0]! : 0;
  let p1 = outInitPair !== undefined ? outInitPair[1]! : 0;
  let p2 = outInitPair !== undefined ? outInitPair[2]! : 0;
  let p3 = outInitPair !== undefined ? outInitPair[3]! : 0;
  let prevInitMask = 0;

  const len = folded.length;
  const sameLen = raw !== undefined && raw.length === len;
  let inWord = false;
  let prevRaw = 0;

  for (let i = 0; i < len; ) {
    let cp = folded.charCodeAt(i);
    let step = 1;
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < len) {
      cp = folded.codePointAt(i)!;
      step = 2;
    }

    let curInitMask = 0;
    if (cp >= 97 && cp <= 122) {
      const bit = 1 << (cp - 97);
      charMask |= bit;
      directAsciiMask |= bit;
      pyInitMask |= bit;
      curInitMask = bit;
      if (cp === 105 || cp === 117 || cp === 118) {
        const prevA = i > 0 && folded.charCodeAt(i - 1) >= 97 && folded.charCodeAt(i - 1) <= 122;
        const nextA = i + 1 < len && folded.charCodeAt(i + 1) >= 97 && folded.charCodeAt(i + 1) <= 122;
        if (!prevA && !nextA) isoIuvMask |= cp === 105 ? 1 : cp === 117 ? 2 : 4;
      }
      const curRaw = sameLen ? raw.charCodeAt(i) : 0;
      const isCamel = inWord && sameLen && prevRaw >= 97 && prevRaw <= 122 && curRaw >= 65 && curRaw <= 90;
      if (!inWord || isCamel) {
        wordInitMask |= bit;
        inWord = true;
      }
      prevRaw = curRaw;
    } else if (cp >= 48 && cp <= 57) {
      charMask |= DIGIT_BIT;
      inWord = true;
      prevRaw = sameLen ? raw.charCodeAt(i) : 0;
      prevInitMask = 0;
    } else if (cp >= CJK_START && cp <= CJK_END) {
      inWord = false;
      prevRaw = 0;
      hasHan = true;
      hanMaskLo |= hanBitLo(cp);
      hanMaskHi |= hanBitHi(cp);
      const slot = cp - CJK_START;
      charMask |= charMasks[slot]!;
      curInitMask = initMasks[slot]!;
      pyInitMask |= curInitMask;
      if (outSylBloom !== undefined) {
        const o = slot * 8;
        s0 |= charSylBits[o]!;
        s1 |= charSylBits[o + 1]!;
        s2 |= charSylBits[o + 2]!;
        s3 |= charSylBits[o + 3]!;
        s4 |= charSylBits[o + 4]!;
        s5 |= charSylBits[o + 5]!;
        s6 |= charSylBits[o + 6]!;
        s7 |= charSylBits[o + 7]!;
      }
    } else {
      inWord = false;
      prevRaw = 0;
      if (cp >= 0x3400 && isHanCodePoint(cp)) {
        hasHan = true;
        hanMaskLo |= hanBitLo(cp);
        hanMaskHi |= hanBitHi(cp);
        curInitMask = hanPinyinInitMask(cp);
        pyInitMask |= curInitMask;
        if (outSylBloom !== undefined) {
          outSylBloom[outSylOff] = s0;
          outSylBloom[outSylOff + 1] = s1;
          outSylBloom[outSylOff + 2] = s2;
          outSylBloom[outSylOff + 3] = s3;
          outSylBloom[outSylOff + 4] = s4;
          outSylBloom[outSylOff + 5] = s5;
          outSylBloom[outSylOff + 6] = s6;
          outSylBloom[outSylOff + 7] = s7;
          charMask |= orExtraSylBits(cp, outSylBloom, outSylOff);
          s0 = outSylBloom[outSylOff]!;
          s1 = outSylBloom[outSylOff + 1]!;
          s2 = outSylBloom[outSylOff + 2]!;
          s3 = outSylBloom[outSylOff + 3]!;
          s4 = outSylBloom[outSylOff + 4]!;
          s5 = outSylBloom[outSylOff + 5]!;
          s6 = outSylBloom[outSylOff + 6]!;
          s7 = outSylBloom[outSylOff + 7]!;
        }
      } else if (!isPinyinSep(cp)) {
        prevInitMask = 0;
      }
    }

    if (outInitPair !== undefined && curInitMask !== 0) {
      if (prevInitMask !== 0) {
        let pm = prevInitMask;
        while (pm !== 0) {
          const lbA = pm & -pm;
          const a = 31 - Math.clz32(lbA);
          pm ^= lbA;
          let cm = curInitMask;
          while (cm !== 0) {
            const lbB = cm & -cm;
            const b = 31 - Math.clz32(lbB);
            cm ^= lbB;
            const h = (a * 26 + b) & 127;
            const w = h >>> 5;
            const bit = 1 << (h & 31);
            if (w === 0) p0 |= bit;
            else if (w === 1) p1 |= bit;
            else if (w === 2) p2 |= bit;
            else p3 |= bit;
          }
        }
      }
      prevInitMask = curInitMask;
    } else if (curInitMask === 0 && cp >= CJK_START && cp <= CJK_END) {
      prevInitMask = 0;
    }

    i += step;
  }

  if (outSylBloom !== undefined) {
    outSylBloom[outSylOff] = s0;
    outSylBloom[outSylOff + 1] = s1;
    outSylBloom[outSylOff + 2] = s2;
    outSylBloom[outSylOff + 3] = s3;
    outSylBloom[outSylOff + 4] = s4;
    outSylBloom[outSylOff + 5] = s5;
    outSylBloom[outSylOff + 6] = s6;
    outSylBloom[outSylOff + 7] = s7;
  }
  if (outInitPair !== undefined) {
    outInitPair[0] = p0;
    outInitPair[1] = p1;
    outInitPair[2] = p2;
    outInitPair[3] = p3;
  }

  return { charMask, directAsciiMask, wordInitMask, pyInitMask, hanMaskLo, hanMaskHi, hasHan, isoIuvMask };
}

function isPureLowerAscii(token: string): boolean {
  if (token.length === 0) return false;
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    if (c < 97 || c > 122) return false;
  }
  return true;
}

function tokenEditBudget(token: string): number {
  if (token.length < 4 || !isPureLowerAscii(token)) return 0;
  return token.length >= 7 ? 2 : 1;
}

function buildFuzzyChunks(token: string, budget: number): readonly string[] | null {
  const len = token.length;
  if (budget === 1) {
    if (len === 4) return [token.slice(0, 2), token.slice(2, 4), token[0]! + token[2]!];
    if (len === 5) return [token.slice(0, 2), token.slice(3, 5)];
    if (len === 6) return [token.slice(0, 2), token.slice(3, 6)];
    return null;
  }
  if (budget === 2) {
    if (len === 7) {
      return [
        token.slice(0, 2),
        token.slice(2, 4),
        token.slice(4, 6),
        token.slice(5, 7),
        token[0]! + token[2]!,
        token[2]! + token[4]!,
      ];
    }
    if (len === 8) return [token.slice(0, 2), token.slice(3, 5), token.slice(6, 8)];
    if (len === 9) return [token.slice(0, 2), token.slice(3, 5), token.slice(6, 9)];
    if (len >= 10) {
      const mid = Math.floor(len / 2);
      return [token.slice(0, 3), token.slice(mid - 1, mid + 1), token.slice(len - 3)];
    }
    return null;
  }
  return null;
}

function buildInitPairBits(q: string): Uint32Array | null {
  if (q.length < 2 || !isPureLowerAscii(q)) return null;
  const out = new Uint32Array(4);
  for (let i = 0; i + 1 < q.length; i++) {
    const a = q.charCodeAt(i) - 97;
    const b = q.charCodeAt(i + 1) - 97;
    const h = (a * 26 + b) & 127;
    out[h >>> 5] = out[h >>> 5]! | (1 << (h & 31));
  }
  return out;
}

function passesInitPairBloom(recPair: Uint32Array | null, qPair: Uint32Array | null): boolean {
  if (recPair === null || qPair === null) return true;
  return (
    (qPair[0]! & ~recPair[0]!) === 0 &&
    (qPair[1]! & ~recPair[1]!) === 0 &&
    (qPair[2]! & ~recPair[2]!) === 0 &&
    (qPair[3]! & ~recPair[3]!) === 0
  );
}

function hasValidAsciiBi(folded: string, bi: string, neighborChar: number, checkBefore: boolean): boolean {
  let pos = folded.indexOf(bi);
  const fLen = folded.length;
  while (pos >= 0) {
    if (neighborChar === 0) return true;
    if (checkBefore) {
      if (pos === 0) return true;
      const start = Math.max(0, pos - 4);
      for (let j = pos - 1; j >= start; j--) {
        const c = folded.charCodeAt(j);
        if (c === neighborChar || c >= 0x3400) return true;
      }
    } else {
      const end = pos + 2;
      if (end >= fLen) return true;
      const stop = Math.min(fLen, end + 4);
      for (let j = end; j < stop; j++) {
        const c = folded.charCodeAt(j);
        if (c === neighborChar || c >= 0x3400) return true;
      }
    }
    pos = folded.indexOf(bi, pos + 1);
  }
  return false;
}

function passesIuvGroupsMixed(
  folded: string,
  q: string,
  hasAsciiField: boolean,
  isoIuvMask: number,
  sylBloom: Uint32Array | null,
  groups: readonly IuvSylGroup[],
): boolean {
  if (groups.length === 0 || sylBloom === null) return true;
  const qLen = q.length;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    const ch = q.charCodeAt(g.pos);
    const isoBit = ch === 105 ? 1 : ch === 117 ? 2 : 4;
    if ((isoIuvMask & isoBit) !== 0) continue;
    if (sylBloomOverlaps(sylBloom, g.sylBits)) continue;
    if (hasAsciiField) {
      const nextAfterLeft = g.pos + 1 < qLen ? q.charCodeAt(g.pos + 1) : 0;
      if (g.leftBi && hasValidAsciiBi(folded, g.leftBi, nextAfterLeft, false)) continue;
      const prevBeforeRight = g.pos > 0 ? q.charCodeAt(g.pos - 1) : 0;
      if (g.rightBi && hasValidAsciiBi(folded, g.rightBi, prevBeforeRight, true)) continue;
    }
    return false;
  }
  return true;
}

function passesDisjointIuvTypo1(
  sylBloom: Uint32Array | null,
  disjointGroups: readonly IuvSylGroup[],
): boolean {
  if (disjointGroups.length < 2 || sylBloom === null) return true;
  let misses = 0;
  for (let i = 0; i < disjointGroups.length; i++) {
    if (!sylBloomOverlaps(sylBloom, disjointGroups[i]!.sylBits)) {
      misses++;
      if (misses > 1) return false;
    }
  }
  return true;
}

export function sylBloomOverlaps(
  recBloom: Uint32Array | null,
  qBits: Uint32Array | null,
): boolean {
  if (recBloom === null || qBits === null) return true;
  return (
    (recBloom[0]! & qBits[0]!) !== 0 ||
    (recBloom[1]! & qBits[1]!) !== 0 ||
    (recBloom[2]! & qBits[2]!) !== 0 ||
    (recBloom[3]! & qBits[3]!) !== 0 ||
    (recBloom[4]! & qBits[4]!) !== 0 ||
    (recBloom[5]! & qBits[5]!) !== 0 ||
    (recBloom[6]! & qBits[6]!) !== 0 ||
    (recBloom[7]! & qBits[7]!) !== 0
  );
}

export function buildQueryPlan(rawQuery: string): QueryPlan {
  const folded = foldText(rawQuery).trim();
  const norm = folded.replace(/\s+/g, " ");
  const compact = norm.replace(/\s+/g, "");
  const tokens = norm ? norm.split(" ") : [];

  let hanMaskLo = 0;
  let hanMaskHi = 0;
  let hanCount = 0;
  let asciiMask = 0;
  let hasDigits = false;
  const hanCharSet = new Set<string>();

  for (let i = 0; i < compact.length; ) {
    const cp = compact.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    if (cp >= 97 && cp <= 122) {
      asciiMask |= 1 << (cp - 97);
    } else if (cp >= 48 && cp <= 57) {
      hasDigits = true;
    } else if (isHanCodePoint(cp)) {
      hanCount++;
      hanMaskLo |= hanBitLo(cp);
      hanMaskHi |= hanBitHi(cp);
      hanCharSet.add(compact.slice(i, i + step));
    }
    i += step;
  }

  const tokenAsciiMasks: number[] = [];
  const tokenEditBudgets: number[] = [];
  const tokenPinyinTypo: boolean[] = [];
  const tokenHasFullSyl: boolean[] = [];
  const tokenSylBits: (Uint32Array | null)[] = [];
  const tokenIuvGroups: (readonly IuvSylGroup[])[] = [];
  const tokenDisjointIuv: (readonly IuvSylGroup[])[] = [];
  const tokenInitPairBits: (Uint32Array | null)[] = [];
  const tokenFuzzyChunks: (readonly string[] | null)[] = [];
  let editBudgetSum = 0;
  let pinyinTypoCount = 0;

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
    editBudgetSum += b;
    tokenFuzzyChunks.push(b > 0 ? buildFuzzyChunks(tok, b) : null);

    if (tm !== 0 && tok.length >= 2) {
      const info = computeQuerySylBloom(tok);
      tokenPinyinTypo.push(info.canTypo1);
      tokenHasFullSyl.push(info.hasExactSyl);
      tokenSylBits.push(info.canTypo1 ? info.exactSylBits : null);
      tokenIuvGroups.push(info.iuvGroups);
      tokenDisjointIuv.push(info.disjointIuvGroups);
      tokenInitPairBits.push(!info.hasExactSyl ? buildInitPairBits(tok) : null);
      if (info.canTypo1) pinyinTypoCount++;
    } else {
      tokenPinyinTypo.push(false);
      tokenHasFullSyl.push(false);
      tokenSylBits.push(null);
      tokenIuvGroups.push([]);
      tokenDisjointIuv.push([]);
      tokenInitPairBits.push(null);
    }
  }

  let compactHasFullSyl = false;
  let compactCanTypo1 = false;
  let compactSylBits: Uint32Array | null = null;
  let compactIuvGroups: readonly IuvSylGroup[] = [];
  let compactDisjointIuv: readonly IuvSylGroup[] = [];
  let compactInitPairBits: Uint32Array | null = null;
  if (tokens.length === 1) {
    compactHasFullSyl = tokenHasFullSyl[0]!;
    compactCanTypo1 = tokenPinyinTypo[0]!;
    compactSylBits = tokenSylBits[0]!;
    compactIuvGroups = tokenIuvGroups[0]!;
    compactDisjointIuv = tokenDisjointIuv[0]!;
    compactInitPairBits = tokenInitPairBits[0]!;
  } else if (asciiMask !== 0 && compact.length >= 2) {
    const info = computeQuerySylBloom(compact);
    compactHasFullSyl = info.hasExactSyl;
    compactIuvGroups = info.iuvGroups;
    compactDisjointIuv = info.disjointIuvGroups;
    compactInitPairBits = !info.hasExactSyl ? buildInitPairBits(compact) : null;
  }

  const tokenOrder = tokens.map((_, idx) => idx);
  tokenOrder.sort((a, b) => {
    const strictA = tokenEditBudgets[a]! === 0 && !tokenPinyinTypo[a]! ? 0 : 1;
    const strictB = tokenEditBudgets[b]! === 0 && !tokenPinyinTypo[b]! ? 0 : 1;
    if (strictA !== strictB) return strictA - strictB;
    return tokens[b]!.length - tokens[a]!.length || a - b;
  });

  return {
    raw: rawQuery,
    norm,
    compact,
    tokens,
    tokenAsciiMasks,
    tokenEditBudgets,
    tokenPinyinTypo,
    tokenHasFullSyl,
    tokenSylBits,
    tokenIuvGroups,
    tokenDisjointIuv,
    tokenInitPairBits,
    tokenFuzzyChunks,
    tokenOrder,
    compactHasFullSyl,
    compactCanTypo1,
    compactSylBits,
    compactIuvGroups,
    compactDisjointIuv,
    compactInitPairBits,
    hanMaskLo,
    hanMaskHi,
    hanCount,
    hanChars: Array.from(hanCharSet),
    asciiMask,
    hasDigits,
    mayBeTypo: editBudgetSum > 0 || pinyinTypoCount > 0,
    editBudgetSum,
    pinyinTypoCount,
  };
}

export function passesPrefilter(
  charMask: number,
  directAsciiMask: number,
  hanMaskLo: number,
  hanMaskHi: number,
  hasHan: boolean,
  hasSymptoms: boolean,
  plan: QueryPlan,
): boolean {
  if (plan.hanCount > 0) {
    if (!hasHan) return false;
    if (
      (!hasSymptoms || plan.hanCount <= 3) &&
      ((plan.hanMaskLo & ~hanMaskLo) !== 0 ||
        (plan.hanMaskHi & ~hanMaskHi) !== 0)
    ) {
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
      const pyTypo = hasHan && plan.tokenPinyinTypo[i]!;
      const ok =
        exactInAll ||
        (b > 0 && popcount32(tm & ~directAsciiMask) <= b) ||
        (pyTypo && popcount32(tm & ~charMask) <= 1);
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

function boundedOsaSpan(a: string, bStr: string, bStart: number, lb: number, maxEdits: number): number {
  const la = a.length;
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
      const cb = bStr.charCodeAt(bStart + j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = osaPrev1[j]! + 1;
      const ins = osaCurr[j - 1]! + 1;
      if (ins < val) val = ins;
      const sub = osaPrev1[j - 1]! + cost;
      if (sub < val) val = sub;
      if (
        i > 1 &&
        j > 1 &&
        ca === bStr.charCodeAt(bStart + j - 2) &&
        a.charCodeAt(i - 2) === cb
      ) {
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

function boundedOsaJoined(
  a: string,
  bStr: string,
  s1: number,
  l1: number,
  s2: number,
  l2: number,
  maxEdits: number,
): number {
  const la = a.length;
  const lb = l1 + l2;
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
      const idx = j - 1;
      const cb = idx < l1 ? bStr.charCodeAt(s1 + idx) : bStr.charCodeAt(s2 + idx - l1);
      const cost = ca === cb ? 0 : 1;
      let val = osaPrev1[j]! + 1;
      const ins = osaCurr[j - 1]! + 1;
      if (ins < val) val = ins;
      const sub = osaPrev1[j - 1]! + cost;
      if (sub < val) val = sub;
      if (i > 1 && j > 1) {
        const idxPrev = j - 2;
        const cbPrev = idxPrev < l1 ? bStr.charCodeAt(s1 + idxPrev) : bStr.charCodeAt(s2 + idxPrev - l1);
        if (ca === cbPrev && a.charCodeAt(i - 2) === cb) {
          const trans = osaPrev2[j - 2]! + 1;
          if (trans < val) val = trans;
        }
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

let wordStartBuf = new Int32Array(128);
let wordEndBuf = new Int32Array(128);
let wordMaskBuf = new Int32Array(128);
let wordInitCharBuf = new Int32Array(128);

function ensureWordBuffers(count: number): void {
  if (wordStartBuf.length >= count) return;
  let next = wordStartBuf.length;
  while (next < count) next *= 2;
  wordStartBuf = new Int32Array(next);
  wordEndBuf = new Int32Array(next);
  wordMaskBuf = new Int32Array(next);
  wordInitCharBuf = new Int32Array(next);
}

function scanAsciiWords(folded: string, raw?: string, from = 0, to = folded.length): number {
  const len = folded.length;
  const sameLen = raw !== undefined && raw.length === len;
  let count = 0;
  let i = from;

  while (i < to) {
    const c0 = folded.charCodeAt(i);
    if (!isAsciiWordChar(c0)) {
      i++;
      continue;
    }
    let segStart = i;
    let mask = c0 >= 97 && c0 <= 122 ? 1 << (c0 - 97) : 0;
    let prevRaw = sameLen ? raw.charCodeAt(i) : 0;
    i++;

    while (i < len) {
      const c = folded.charCodeAt(i);
      if (!isAsciiWordChar(c)) break;
      const curRaw = sameLen ? raw.charCodeAt(i) : 0;
      if (sameLen && prevRaw >= 97 && prevRaw <= 122 && curRaw >= 65 && curRaw <= 90) {
        ensureWordBuffers(count + 1);
        wordStartBuf[count] = segStart;
        wordEndBuf[count] = i;
        wordMaskBuf[count] = mask;
        wordInitCharBuf[count] = folded.charCodeAt(segStart);
        count++;
        segStart = i;
        mask = 0;
      }
      if (c >= 97 && c <= 122) mask |= 1 << (c - 97);
      prevRaw = curRaw;
      i++;
    }

    ensureWordBuffers(count + 1);
    wordStartBuf[count] = segStart;
    wordEndBuf[count] = i;
    wordMaskBuf[count] = mask;
    wordInitCharBuf[count] = folded.charCodeAt(segStart);
    count++;
  }

  return count;
}

function spanMatchesSuffix1(token: string, folded: string, start: number): boolean {
  for (let i = 1; i < token.length; i++) {
    if (token.charCodeAt(i) !== folded.charCodeAt(start + i)) return false;
  }
  return true;
}

function joinedMatchesSuffix1(token: string, folded: string, s1: number, l1: number, s2: number): boolean {
  for (let i = 1; i < token.length; i++) {
    const cb = i < l1 ? folded.charCodeAt(s1 + i) : folded.charCodeAt(s2 + i - l1);
    if (token.charCodeAt(i) !== cb) return false;
  }
  return true;
}

function matchAsciiTokenFuzzyOnWords(
  token: string,
  tokMask: number,
  folded: string,
  wordCount: number,
  maxEdits: number,
): FuzzyWordHit | null {
  if (maxEdits === 0 || wordCount === 0) return null;
  const tokLen = token.length;
  const tokFirst = token.charCodeAt(0);

  let bestEdits = maxEdits + 1;
  let bestStart = 0;
  let bestEnd = 0;
  let bestExact = false;
  let bestPrefix = false;

  function record(edits: number, start: number, end: number, exactWord: boolean, prefixMatch: boolean): void {
    if (
      edits < bestEdits ||
      (edits === bestEdits && exactWord && !bestExact) ||
      (edits === bestEdits && exactWord === bestExact && start < bestStart)
    ) {
      bestEdits = edits;
      bestStart = start;
      bestEnd = end;
      bestExact = exactWord;
      bestPrefix = prefixMatch;
    }
  }

  for (let i = 0; i < wordCount; i++) {
    const ws = wordStartBuf[i]!;
    const we = wordEndBuf[i]!;
    const wLen = we - ws;
    const wm = wordMaskBuf[i]!;

    if (wLen >= 3) {
      if (
        Math.abs(tokLen - wLen) <= maxEdits &&
        popcount32(tokMask & ~wm) <= maxEdits &&
        popcount32(wm & ~tokMask) <= maxEdits
      ) {
        const edits = boundedOsaSpan(token, folded, ws, wLen, maxEdits);
        if (edits <= maxEdits) {
          const denom = tokLen > wLen ? tokLen : wLen;
          if (
            edits / denom <= 0.29 &&
            !(tokLen === 4 && edits === 1 && tokFirst !== folded.charCodeAt(ws) && !spanMatchesSuffix1(token, folded, ws))
          ) {
            record(edits, ws, we, true, false);
          }
        }
      }

      if (wLen > tokLen && tokLen >= 4 && popcount32(tokMask & ~wm) <= maxEdits) {
        let pm = 0;
        for (let k = 0; k < tokLen; k++) {
          const c = folded.charCodeAt(ws + k);
          if (c >= 97 && c <= 122) pm |= 1 << (c - 97);
        }
        if (popcount32(tokMask & ~pm) <= maxEdits && popcount32(pm & ~tokMask) <= maxEdits) {
          const edits = boundedOsaSpan(token, folded, ws, tokLen, maxEdits);
          if (edits <= maxEdits) {
            if (
              edits / tokLen <= 0.29 &&
              !(tokLen === 4 && edits === 1 && tokFirst !== folded.charCodeAt(ws) && !spanMatchesSuffix1(token, folded, ws))
            ) {
              record(edits, ws, ws + tokLen, false, true);
            }
          }
        }
      }
    }

    if (i + 1 < wordCount) {
      const ns = wordStartBuf[i + 1]!;
      if (ns - we <= 1) {
        const ne = wordEndBuf[i + 1]!;
        const nLen = ne - ns;
        const jLen = wLen + nLen;
        if (Math.abs(tokLen - jLen) <= maxEdits) {
          const jm = wm | wordMaskBuf[i + 1]!;
          if (popcount32(tokMask & ~jm) <= maxEdits && popcount32(jm & ~tokMask) <= maxEdits) {
            const edits = boundedOsaJoined(token, folded, ws, wLen, ns, nLen, maxEdits);
            if (edits <= maxEdits) {
              const denom = tokLen > jLen ? tokLen : jLen;
              if (
                edits / denom <= 0.29 &&
                !(tokLen === 4 && edits === 1 && tokFirst !== folded.charCodeAt(ws) && !joinedMatchesSuffix1(token, folded, ws, wLen, ns))
              ) {
                record(edits, ws, ne, true, false);
              }
            }
          }
        }
      }
    }
  }

  if (bestEdits > maxEdits) return null;
  return {
    edits: bestEdits,
    start: bestStart,
    end: bestEnd,
    exactWord: bestExact,
    prefixMatch: bestPrefix,
  };
}

function hasAnyFuzzyChunk(folded: string, chunks: readonly string[] | null): boolean {
  if (chunks === null) return true;
  for (let i = 0; i < chunks.length; i++) {
    if (folded.indexOf(chunks[i]!) >= 0) return true;
  }
  return false;
}

function matchWordInitials(
  qCompact: string,
  wordCount: number,
  withSpans: boolean,
): FieldScore | null {
  const qLen = qCompact.length;
  if (qLen < 2 || qLen > wordCount || wordCount < 2) return null;
  for (let i = 0; i < qLen; i++) {
    const c = qCompact.charCodeAt(i);
    if (c < 97 || c > 122) return null;
  }

  for (let s = 0; s <= wordCount - qLen; s++) {
    let ok = true;
    for (let j = 0; j < qLen; j++) {
      if (wordInitCharBuf[s + j] !== qCompact.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const score = (s === 0 ? 775 : 725) + Math.round((qLen / wordCount) * 35);
      if (!withSpans) return { score, reason: "name" };
      const spans: [number, number][] = [];
      for (let j = 0; j < qLen; j++) {
        const ws = wordStartBuf[s + j]!;
        spans.push([ws, ws + 1]);
      }
      return { score, reason: "name", utf16Spans: spans };
    }
  }

  if (qLen < 3 || qLen / wordCount < 0.45) return null;

  let wi = 0;
  let firstWordIdx = -1;
  let lastWordIdx = -1;
  const matchedStarts: number[] | null = withSpans ? [] : null;
  for (let qi = 0; qi < qLen; qi++) {
    const target = qCompact.charCodeAt(qi);
    while (wi < wordCount && wordInitCharBuf[wi] !== target) wi++;
    if (wi === wordCount) return null;
    if (firstWordIdx < 0) firstWordIdx = wi;
    lastWordIdx = wi;
    if (matchedStarts !== null) matchedStarts.push(wordStartBuf[wi]!);
    wi++;
  }

  const skipped = lastWordIdx - firstWordIdx + 1 - qLen;
  if (skipped > 2) return null;

  const score = (firstWordIdx === 0 ? 720 : 680) - skipped * 25 + Math.round((qLen / wordCount) * 30);
  if (!withSpans) return { score, reason: "name" };
  return {
    score,
    reason: "name",
    utf16Spans: matchedStarts!.map(ws => [ws, ws + 1] as const),
  };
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
    const spans: [number, number][] | null = withSpans ? [] : null;
    for (let i = 0; i < plan.tokens.length; i++) {
      const tok = plan.tokens[i]!;
      const idx = folded.indexOf(tok);
      if (idx >= 0) {
        matched++;
        if (spans !== null) spans.push([idx, idx + tok.length]);
      } else if (plan.tokenEditBudgets[i]! > 0 && hasAnyFuzzyChunk(folded, plan.tokenFuzzyChunks[i]!)) {
        if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
        const fuzzy = matchAsciiTokenFuzzyOnWords(
          tok,
          plan.tokenAsciiMasks[i]!,
          folded,
          wordCount,
          plan.tokenEditBudgets[i]!,
        );
        if (fuzzy !== null) {
          matched++;
          if (spans !== null) spans.push([fuzzy.start, fuzzy.end]);
        }
      }
    }
    const ratio = matched / plan.tokens.length;
    if (matched >= 2 && ratio >= 0.66) {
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
    const tok = plan.tokens[t]!;
    const tokMask = plan.tokenAsciiMasks[t]!;
    const isAsciiTok = tokMask !== 0 && isPureLowerAscii(tok);

    let bestTokScore = 0;
    let tokStart = -1;
    let tokEnd = -1;
    let tokReading = false;
    let tokFuzzy = false;
    let tokEdits = 0;
    let tokCpIndices: readonly number[] | null = null;

    const direct = findDirectTokenMatch(folded, raw, tok, isAsciiTok);
    if (direct !== null) {
      bestTokScore = direct.score;
      tokStart = direct.start;
      tokEnd = direct.end;
    }

    if (bestTokScore === 0 && hasHanField && tokMask !== 0) {
      const canMixed =
        passesInitPairBloom(initPairBloom, plan.tokenInitPairBits[t]!) &&
        passesIuvGroupsMixed(folded, tok, hasAsciiField, isoIuvMask, sylBloom, plan.tokenIuvGroups[t]!);
      const py = canMixed
        ? matchPinyinMixed(
            folded,
            tok,
            field !== "symptom",
            field !== "symptom",
            plan.tokenHasFullSyl[t]!,
          )
        : null;
      if (py !== null) {
        bestTokScore = 76;
        tokReading = true;
        tokCpIndices = py.cpIndices;
        tokStart = cpIndexToUtf16Offset(folded, py.cpIndices[0]!);
      } else if (
        plan.tokenPinyinTypo[t]! &&
        sylBloomOverlaps(sylBloom, plan.tokenSylBits[t]!) &&
        passesDisjointIuvTypo1(sylBloom, plan.tokenDisjointIuv[t]!)
      ) {
        const pyTypo = matchPinyinTypo1(folded, tok, field !== "symptom");
        if (pyTypo !== null) {
          bestTokScore = 62;
          tokReading = true;
          tokFuzzy = true;
          tokEdits = 1;
          tokCpIndices = pyTypo.cpIndices;
          tokStart = cpIndexToUtf16Offset(folded, pyTypo.cpIndices[0]!);
        }
      }
    }

    if (
      bestTokScore === 0 &&
      hasAsciiField &&
      plan.tokenEditBudgets[t]! > 0 &&
      hasAnyFuzzyChunk(folded, plan.tokenFuzzyChunks[t]!)
    ) {
      if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
      const fuzzy = matchAsciiTokenFuzzyOnWords(
        tok,
        tokMask,
        folded,
        wordCount,
        plan.tokenEditBudgets[t]!,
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

function evaluateFieldCore(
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
      plan.tokens.length === 1 &&
      plan.hanCount === 0 &&
      plan.compact.length >= 2 &&
      (wordInitMask === 0 || (plan.asciiMask & ~wordInitMask) === 0)
    ) {
      if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
      if (wordCount >= 2) {
        const wi = matchWordInitials(plan.compact, wordCount, withSpans);
        if (wi !== null) accept(wi.score, wi.reason, wi.utf16Spans);
      }
    }

    if (hasHanField && plan.asciiMask !== 0) {
      const tryCompactPy =
        plan.tokens.length === 1 ||
        plan.hanCount > 0 ||
        (plan.compact.length <= 16 && plan.tokens.every(t => t.length <= 6));
      if (tryCompactPy) {
        const canMixed =
          passesInitPairBloom(initPairBloom, plan.compactInitPairBits) &&
          passesIuvGroupsMixed(folded, plan.compact, hasAsciiField, isoIuvMask, sylBloom, plan.compactIuvGroups);
        const py = canMixed
          ? matchPinyinMixed(
              folded,
              plan.compact,
              field !== "symptom",
              field !== "symptom",
              plan.compactHasFullSyl,
            )
          : null;
        if (py !== null) {
          accept(py.score, "reading", undefined, py.cpIndices);
        } else if (
          plan.tokens.length === 1 &&
          plan.hanCount === 0 &&
          plan.compactCanTypo1 &&
          bestScore < 620 &&
          sylBloomOverlaps(sylBloom, plan.compactSylBits) &&
          passesDisjointIuvTypo1(sylBloom, plan.compactDisjointIuv)
        ) {
          const pyTypo = matchPinyinTypo1(folded, plan.compact, field !== "symptom");
          if (pyTypo !== null) accept(pyTypo.score, "reading", undefined, pyTypo.cpIndices);
        }
      }
    }

    if (hasHanField && plan.hanCount >= 2 && bestScore < 740) {
      const hs = matchHanSubsequence(folded, plan, withSpans);
      if (hs !== null) accept(hs.score, hs.reason, undefined, hs.cpIndices);
    }

    if (
      hasAsciiField &&
      plan.tokens.length === 1 &&
      plan.tokenEditBudgets[0]! > 0 &&
      bestScore < 640 &&
      hasAnyFuzzyChunk(folded, plan.tokenFuzzyChunks[0]!)
    ) {
      if (wordCount < 0) wordCount = scanAsciiWords(folded, raw);
      const fuzzy = matchAsciiTokenFuzzyOnWords(
        plan.tokens[0]!,
        plan.tokenAsciiMasks[0]!,
        folded,
        wordCount,
        plan.tokenEditBudgets[0]!,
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
  isoIuvMask: number,
  wordInitMask: number,
  sylBloom: Uint32Array | null,
  initPairBloom: Uint32Array | null,
  plan: QueryPlan,
): number {
  const res = evaluateFieldCore(
    folded,
    raw,
    field,
    hasHanField,
    hasAsciiField,
    isoIuvMask,
    wordInitMask,
    sylBloom,
    initPairBloom,
    plan,
    false,
  );
  return res === null ? -1 : res.score;
}

export function scoreFieldText(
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
): FieldScore | null {
  return evaluateFieldCore(
    folded,
    raw,
    field,
    hasHanField,
    hasAsciiField,
    isoIuvMask,
    wordInitMask,
    sylBloom,
    initPairBloom,
    plan,
    true,
  );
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
