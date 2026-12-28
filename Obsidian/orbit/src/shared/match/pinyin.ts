import { foldHanCodePoint, foldText, isHanCodePoint } from "./fold.ts";
import { PINYIN_TABLE } from "./pinyin-data.ts";

const CJK_START = 0x4e00;
const CJK_LEN = 0x9fff - CJK_START + 1;
const EMPTY_READINGS: readonly string[] = [];

const UV_EQUIV = new Set([
  "ju", "jun", "jue", "juan",
  "qu", "qun", "que", "quan",
  "xu", "xun", "xue", "xuan",
  "yu", "yun", "yue", "yuan",
  "lv", "lve", "nv", "nve",
]);

let readingTable: (string[] | undefined)[] | null = null;
let initMasks: Uint32Array | null = null;
let charMasks: Uint32Array | null = null;
let maxSylLens: Uint8Array | null = null;

let dpScoreBuf = new Int32Array(2048);
let dpActBuf = new Int32Array(2048);
const fCpsScratch = new Int32Array(256);
const qCpsScratch = new Int32Array(128);
const qOffScratch = new Int32Array(129);

function ensureDpBuffers(size: number): void {
  if (dpScoreBuf.length >= size) return;
  let next = dpScoreBuf.length;
  while (next < size) next *= 2;
  dpScoreBuf = new Int32Array(next);
  dpActBuf = new Int32Array(next);
}

function letterBit(code: number): number {
  return code >= 97 && code <= 122 ? 1 << (code - 97) : 0;
}

function addReading(
  table: (string[] | undefined)[],
  iMasks: Uint32Array,
  cMasks: Uint32Array,
  mLens: Uint8Array,
  slot: number,
  syl: string,
): void {
  let list = table[slot];
  if (list === undefined) {
    list = [syl];
    table[slot] = list;
  } else if (!list.includes(syl)) {
    list.push(syl);
  }
  iMasks[slot] = iMasks[slot]! | letterBit(syl.charCodeAt(0));
  let cm = cMasks[slot]!;
  for (let i = 0; i < syl.length; i++) {
    cm |= letterBit(syl.charCodeAt(i));
  }
  cMasks[slot] = cm;
  if (syl.length > mLens[slot]!) mLens[slot] = syl.length;
}

function ensurePinyin(): void {
  if (readingTable !== null) return;
  const table = new Array<string[] | undefined>(CJK_LEN);
  const iMasks = new Uint32Array(CJK_LEN);
  const cMasks = new Uint32Array(CJK_LEN);
  const mLens = new Uint8Array(CJK_LEN);

  let pos = 0;
  const len = PINYIN_TABLE.length;
  while (pos < len) {
    const colon = PINYIN_TABLE.indexOf(":", pos);
    if (colon < 0) break;
    let pipe = PINYIN_TABLE.indexOf("|", colon + 1);
    if (pipe < 0) pipe = len;
    const syl = PINYIN_TABLE.slice(pos, colon);
    const alt = UV_EQUIV.has(syl)
      ? (syl.includes("v") ? syl.replace("v", "u") : syl.replace("u", "v"))
      : "";

    for (let i = colon + 1; i < pipe; i++) {
      const cp = PINYIN_TABLE.charCodeAt(i);
      const slot = cp - CJK_START;
      if (slot < 0 || slot >= CJK_LEN) continue;
      addReading(table, iMasks, cMasks, mLens, slot, syl);
      if (alt) addReading(table, iMasks, cMasks, mLens, slot, alt);
    }
    pos = pipe + 1;
  }

  readingTable = table;
  initMasks = iMasks;
  charMasks = cMasks;
  maxSylLens = mLens;
}

export function readingsOfCodePoint(cp: number): readonly string[] {
  ensurePinyin();
  const folded = foldHanCodePoint(cp);
  const slot = folded - CJK_START;
  if (slot < 0 || slot >= CJK_LEN) return EMPTY_READINGS;
  return readingTable![slot] ?? EMPTY_READINGS;
}

export function readingsOf(char: string): readonly string[] {
  if (!char) return EMPTY_READINGS;
  const folded = foldText(char);
  if (!folded) return EMPTY_READINGS;
  return readingsOfCodePoint(folded.codePointAt(0)!);
}

export function hanPinyinCharMask(foldedCp: number): number {
  ensurePinyin();
  const slot = foldedCp - CJK_START;
  if (slot < 0 || slot >= CJK_LEN) return 0;
  return charMasks![slot]!;
}

export function hanPinyinInitMask(foldedCp: number): number {
  ensurePinyin();
  const slot = foldedCp - CJK_START;
  if (slot < 0 || slot >= CJK_LEN) return 0;
  return initMasks![slot]!;
}

export interface PinyinMatchResult {
  readonly score: number;
  readonly usedReading: boolean;
  readonly cpIndices: number[];
}

function isSeparatorCp(cp: number): boolean {
  return cp === 32 || cp === 45 || cp === 95 || cp === 47 || cp === 46 || cp === 58 || cp === 183;
}

function runPinyinDp(
  L: number,
  M: number,
  qStr: string,
  allowGaps: boolean,
  allowPureInitials: boolean,
): PinyinMatchResult | null {
  const STRIDE = M + 1;
  const totalStates = (L + 1) * STRIDE * 2;
  ensureDpBuffers(totalStates);
  const memoScore = dpScoreBuf;
  const memoAction = dpActBuf;
  memoScore.fill(-1, 0, totalStates);

  const NEG = -1e9;
  const table = readingTable!;
  const iMasks = initMasks!;

  function solve(fi: number, qi: number, started: number): number {
    if (qi === M) return 0;
    if (fi === L) return NEG;
    const key = ((fi * STRIDE + qi) << 1) | started;
    const cached = memoScore[key]!;
    if (cached !== -1) return cached;

    let best = NEG;
    let bestAct = -1;
    const fcp = fCpsScratch[fi]!;
    const qcp = qCpsScratch[qi]!;
    const isSep = isSeparatorCp(fcp);

    if (!started) {
      const sub = solve(fi + 1, qi, 0);
      if (sub > NEG / 2) {
        const cand = sub - (isSep ? 0 : 8);
        if (cand > best) {
          best = cand;
          bestAct = 0;
        }
      }
    } else if (isSep) {
      const sub = solve(fi + 1, qi, 1);
      if (sub > NEG / 2) {
        const cand = sub - 4;
        if (cand > best) {
          best = cand;
          bestAct = 0;
        }
      }
    } else if (allowGaps) {
      const sub = solve(fi + 1, qi, 1);
      if (sub > NEG / 2) {
        const cand = sub - 60;
        if (cand > best) {
          best = cand;
          bestAct = 0;
        }
      }
    }

    if (fcp === qcp) {
      const sub = solve(fi + 1, qi + 1, 1);
      if (sub > NEG / 2) {
        const bonus = !started && (fi === 0 || isSeparatorCp(fCpsScratch[fi - 1]!)) ? 28 : 0;
        const cand = sub + 120 + bonus;
        if (cand > best) {
          best = cand;
          bestAct = 1 | (1 << 8);
        }
      }
    }

    if (fcp >= CJK_START && fcp <= 0x9fff && qcp >= 97 && qcp <= 122) {
      const slot = fcp - CJK_START;
      if ((iMasks[slot]! & (1 << (qcp - 97))) !== 0) {
        const reads = table[slot]!;
        const qOff = qOffScratch[qi]!;
        const qRem = M - qi;
        const wordStartBonus = !started && (fi === 0 || isSeparatorCp(fCpsScratch[fi - 1]!)) ? 28 : 0;
        let triedInitial = false;

        for (let r = 0; r < reads.length; r++) {
          const syl = reads[r]!;
          if (syl.charCodeAt(0) !== qcp) continue;
          const sLen = syl.length;

          if (sLen <= qRem && qStr.startsWith(syl, qOff)) {
            const sub = solve(fi + 1, qi + sLen, 1);
            if (sub > NEG / 2) {
              const cand = sub + 110 + sLen * 12 + wordStartBonus;
              if (cand > best) {
                best = cand;
                bestAct = sLen | (1 << 7) | (1 << 8);
              }
            }
          }

          if (qRem >= 2 && qRem < sLen && syl.startsWith(qStr.slice(qOff))) {
            const cand = 95 + qRem * 10 + wordStartBonus;
            if (cand > best) {
              best = cand;
              bestAct = qRem | (1 << 7) | (1 << 8) | (1 << 9);
            }
          }

          if (!triedInitial) {
            triedInitial = true;
            const sub = solve(fi + 1, qi + 1, 1);
            if (sub > NEG / 2) {
              const cand = sub + 82 + wordStartBonus;
              if (cand > best) {
                best = cand;
                bestAct = 1 | (1 << 7);
              }
            }
          }
        }
      }
    }

    memoScore[key] = best;
    memoAction[key] = bestAct;
    return best;
  }

  const rawBest = solve(0, 0, 0);
  if (rawBest <= NEG / 2) return null;

  const cpIndices: number[] = [];
  let fi = 0;
  let qi = 0;
  let started = 0;
  let usedReading = false;
  let strongSteps = 0;
  let initialSteps = 0;
  let nonSepGaps = 0;

  while (qi < M && fi < L) {
    const key = ((fi * STRIDE + qi) << 1) | started;
    const act = memoAction[key]!;
    if (act < 0) return null;
    if (act === 0) {
      if (started && !isSeparatorCp(fCpsScratch[fi]!)) nonSepGaps++;
      fi++;
      continue;
    }
    const consumed = act & 0x7f;
    if ((act & (1 << 7)) !== 0) usedReading = true;
    if ((act & (1 << 8)) !== 0) strongSteps++;
    else initialSteps++;
    cpIndices.push(fi);
    fi++;
    qi += consumed;
    started = 1;
  }

  if (qi !== M || cpIndices.length === 0 || !usedReading) return null;

  const firstIdx = cpIndices[0]!;
  const lastIdx = cpIndices[cpIndices.length - 1]!;
  const startsAtWord = firstIdx === 0 || isSeparatorCp(fCpsScratch[firstIdx - 1]!);

  if (strongSteps === 0) {
    if (!allowPureInitials) return null;
    if (nonSepGaps > 0) return null;
    if (initialSteps === 1 && !startsAtWord) return null;
    if (initialSteps === 2 && !startsAtWord && cpIndices.length < L) return null;
  } else {
    if (nonSepGaps > 3) return null;
    const span = lastIdx - firstIdx + 1;
    if (cpIndices.length / span < 0.4 && nonSepGaps > 1) return null;
  }

  const coverage = cpIndices.length / Math.max(1, L);
  let score = 680;
  if (strongSteps > 0 && initialSteps === 0 && nonSepGaps === 0) {
    score = startsAtWord ? 830 : 770;
  } else if (strongSteps > 0 && nonSepGaps === 0) {
    score = startsAtWord ? 805 : 745;
  } else if (strongSteps === 0 && nonSepGaps === 0) {
    score = startsAtWord ? 785 : 715;
  } else {
    score = (startsAtWord ? 730 : 665) - nonSepGaps * 38;
  }

  score += Math.round(coverage * 40);
  if (firstIdx === 0 && lastIdx === L - 1 && nonSepGaps === 0) score += 25;
  if (firstIdx > 0 && !startsAtWord) score -= 20;

  return { score, usedReading, cpIndices };
}

export function matchPinyinMixed(
  foldedTarget: string,
  qCompact: string,
  allowPureInitials = true,
): PinyinMatchResult | null {
  ensurePinyin();
  const qLen = qCompact.length;
  if (qLen === 0 || qLen > 64 || foldedTarget.length === 0) return null;

  const iMasks = initMasks!;
  const cMasks = charMasks!;
  const mLens = maxSylLens!;

  if (qLen === 1) {
    if (!allowPureInitials) return null;
    const qcp = qCompact.charCodeAt(0);
    if (qcp < 97 || qcp > 122) return null;
    const bit = 1 << (qcp - 97);
    let cpIdx = 0;
    let prevSep = true;
    for (let i = 0; i < foldedTarget.length; ) {
      const cp = foldedTarget.codePointAt(i)!;
      if (prevSep && cp >= CJK_START && cp <= 0x9fff && (iMasks[cp - CJK_START]! & bit) !== 0) {
        const L = foldedTarget.length;
        const score = (cpIdx === 0 ? 785 : 715) + Math.round((1 / Math.max(1, L)) * 40);
        return { score, usedReading: true, cpIndices: [cpIdx] };
      }
      prevSep = isSeparatorCp(cp);
      cpIdx++;
      i += cp > 0xffff ? 2 : 1;
    }
    return null;
  }

  let M = 0;
  let u = 0;
  let qAsciiMask = 0;
  for (let i = 0; i < qLen; ) {
    const cp = qCompact.codePointAt(i)!;
    qOffScratch[M] = u;
    qCpsScratch[M] = cp;
    if (cp >= 97 && cp <= 122) qAsciiMask |= 1 << (cp - 97);
    M++;
    const step = cp > 0xffff ? 2 : 1;
    i += step;
    u += step;
  }
  qOffScratch[M] = u;
  if (M === 0 || M > 64) return null;

  let L = 0;
  let maxCapacity = 0;
  let fieldAsciiOrPyMask = 0;
  let fieldInitOrDirectMask = 0;
  let hasHan = false;

  for (let i = 0; i < foldedTarget.length && L < 256; ) {
    const cp = foldedTarget.codePointAt(i)!;
    fCpsScratch[L++] = cp;
    if (cp >= CJK_START && cp <= 0x9fff) {
      hasHan = true;
      const slot = cp - CJK_START;
      const ml = mLens[slot]!;
      maxCapacity += ml > 0 ? ml : 1;
      fieldAsciiOrPyMask |= cMasks[slot]!;
      fieldInitOrDirectMask |= iMasks[slot]!;
    } else if (cp >= 97 && cp <= 122) {
      const bit = 1 << (cp - 97);
      maxCapacity += 1;
      fieldAsciiOrPyMask |= bit;
      fieldInitOrDirectMask |= bit;
    } else {
      if (isHanCodePoint(cp)) hasHan = true;
      maxCapacity += 1;
    }
    i += cp > 0xffff ? 2 : 1;
  }

  if (!hasHan || maxCapacity < M) return null;
  if ((qAsciiMask & ~fieldAsciiOrPyMask) !== 0) return null;

  const firstQ = qCpsScratch[0]!;
  if (firstQ >= 97 && firstQ <= 122 && (fieldInitOrDirectMask & (1 << (firstQ - 97))) === 0) {
    return null;
  }

  const contiguous = runPinyinDp(L, M, qCompact, false, allowPureInitials);
  if (contiguous !== null) return contiguous;
  if (M < 2) return null;
  return runPinyinDp(L, M, qCompact, true, allowPureInitials);
}
