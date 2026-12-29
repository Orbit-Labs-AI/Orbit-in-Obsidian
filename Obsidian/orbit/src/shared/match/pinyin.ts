import { CJK_END, CJK_START, isHanCodePoint } from "./fold.ts";
import {
  completesSwap, getFoldedInitMask, getFoldedReadings, getPinyinTables, isPinyinSeparator, osa1Substr,
  passesDisjointIuvTypo1, passesInitPairBloom, passesIuvGroupsMixed, swappedInitial, type ReadingPlan,
} from "./readings.ts";

let dpScoreBuf = new Int32Array(4096);
let dpActBuf = new Int32Array(4096);
let dpGenBuf = new Int32Array(4096);
let dpGen = 1;

let fCpsScratch = new Int32Array(512);
let fNextHanDist = new Int32Array(512);
let startScratch = new Int32Array(512);
const typoPathBuf: number[] = [];
let loadedTargetStr = "";
let loadedTargetLen = 0;
let loadedTargetPyMask = 0;

function ensureDpBuffers(size: number): void {
  if (dpScoreBuf.length >= size) return;
  let next = dpScoreBuf.length;
  while (next < size) next *= 2;
  dpScoreBuf = new Int32Array(next);
  dpActBuf = new Int32Array(next);
  dpGenBuf = new Int32Array(next);
  dpGen = 1;
}

function nextGen(): number {
  dpGen++;
  if (dpGen >= 0x7ffffff0) {
    dpGenBuf.fill(0);
    dpGen = 1;
  }
  return dpGen;
}

function ensureTargetScratch(len: number): void {
  if (fCpsScratch.length >= len) return;
  let next = fCpsScratch.length;
  while (next < len) next *= 2;
  fCpsScratch = new Int32Array(next);
  fNextHanDist = new Int32Array(next);
  startScratch = new Int32Array(next);
}

interface PinyinMatchResult {
  readonly score: number;
  readonly typo?: true;
  readonly cpIndices: number[];
}

function scoreReconstructed(
  L: number,
  cpIndices: number[],
  strongSteps: number,
  initialSteps: number,
  nonSepGaps: number,
  allowPureInitials: boolean,
): PinyinMatchResult | null {
  if (cpIndices.length === 0) return null;
  const firstIdx = cpIndices[0]!;
  const lastIdx = cpIndices[cpIndices.length - 1]!;
  const startsAtWord = firstIdx === 0 || isPinyinSeparator(fCpsScratch[firstIdx - 1]!);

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

  return { score, cpIndices };
}

const NEG = -1e9;
const READING = 1 << 7;
const STRONG = 1 << 8;
let curL = 0;
let curM = 0;
let curStride = 0;
let curGen = 0;
let curQStr = "";
let curOffsets: readonly number[] | null = null;
let stateCount = 1;

function beginSearch(L: number, M: number, query: string, states: number): void {
  curL = L;
  curM = M;
  curStride = M + 1;
  curQStr = query;
  stateCount = states;
  ensureDpBuffers((L + 1) * curStride * states);
  curGen = nextGen();
}

function stateKey(fi: number, qi: number, state: number): number {
  return (fi * curStride + qi) * stateCount + state;
}

function solveSyllables(fi: number, qi: number, gaps: number): number {
  if (qi === curM) return 0;
  if (fi === curL) return NEG;
  const key = stateKey(fi, qi, gaps);
  if (dpGenBuf[key] === curGen) return dpScoreBuf[key]!;

  let best = NEG;
  let bestAct = -1;
  const fcp = fCpsScratch[fi]!;
  const qOff = curOffsets ? curOffsets[qi]! : qi;
  const qcp = curQStr.codePointAt(qOff)!;

  if (qi > 0) {
    const separator = isPinyinSeparator(fcp);
    const nextGaps = separator ? gaps : gaps + 1;
    if (nextGaps < stateCount) {
      const sub = solveSyllables(fi + 1, qi, nextGaps);
      if (sub > NEG / 2) {
        best = sub - (separator ? 4 : 60);
        bestAct = 0;
      }
    }
  }

  if (fcp === qcp) {
    const sub = solveSyllables(fi + 1, qi + 1, gaps);
    if (sub > NEG / 2) {
      const cand = sub + 120;
      if (cand > best) {
        best = cand;
        bestAct = 1 | STRONG;
      }
    }
  }

  if (qcp >= 97 && qcp <= 122) {
    const im = getFoldedInitMask(fcp);
    if ((im & (1 << (qcp - 97))) !== 0) {
      const reads = getFoldedReadings(fcp)!;
      const qRem = curM - qi;
      let triedInitial = false;

      for (let r = 0; r < reads.length; r++) {
        const syl = reads[r]!;
        if (syl.charCodeAt(0) !== qcp) continue;
        const sLen = syl.length;

        if (sLen <= qRem && curQStr.startsWith(syl, qOff)) {
          const sub = solveSyllables(fi + 1, qi + sLen, gaps);
          if (sub > NEG / 2) {
            const cand = sub + 110 + sLen * 12;
            if (cand > best) {
              best = cand;
              bestAct = sLen | READING | STRONG;
            }
          }
        }

        if (qRem >= 2 && qRem < sLen && syl.startsWith(curQStr.slice(qOff))) {
          const cand = 95 + qRem * 10;
          if (cand > best) {
            best = cand;
            bestAct = qRem | READING | STRONG;
          }
        }

        if (!triedInitial) {
          triedInitial = true;
          const sub = solveSyllables(fi + 1, qi + 1, gaps);
          if (sub > NEG / 2) {
            const cand = sub + 82;
            if (cand > best) {
              best = cand;
              bestAct = 1 | READING;
            }
          }
        }
      }
    }
  }

  dpGenBuf[key] = curGen;
  dpScoreBuf[key] = best;
  dpActBuf[key] = bestAct;
  return best;
}

function searchSyllables(
  L: number,
  M: number,
  qStr: string,
  startCount: number,
  allowPureInitials: boolean,
  maxGaps: number,
): PinyinMatchResult | null {
  beginSearch(L, M, qStr, maxGaps + 1);

  let bestResult: PinyinMatchResult | null = null;
  let bestRank = NEG;

  for (let s = 0; s < startCount; s++) {
    const startIdx = startScratch[s]!;
    if (fNextHanDist[startIdx]! >= M + maxGaps) continue;
    const raw = solveSyllables(startIdx, 0, 0);
    if (raw <= NEG / 2) continue;

    const cpIndices: number[] = [];
    let fi = startIdx;
    let qi = 0;
    let gaps = 0;
    let usedReading = false;
    let strongSteps = 0;
    let initialSteps = 0;
    let ok = true;

    while (qi < M && fi < L) {
      const act = dpActBuf[stateKey(fi, qi, gaps)]!;
      if (act < 0) {
        ok = false;
        break;
      }
      if (act === 0) {
        if (!isPinyinSeparator(fCpsScratch[fi]!)) gaps++;
        fi++;
        continue;
      }
      const consumed = act & 0x7f;
      if ((act & READING) !== 0) usedReading = true;
      if ((act & STRONG) !== 0) strongSteps++;
      else initialSteps++;
      cpIndices.push(fi);
      fi++;
      qi += consumed;
    }

    if (!ok || qi !== M || !usedReading) continue;
    const res = scoreReconstructed(L, cpIndices, strongSteps, initialSteps, gaps, allowPureInitials);
    if (res === null) continue;
    const startsAtWord = startIdx === 0 || isPinyinSeparator(fCpsScratch[startIdx - 1]!);
    const rank = res.score * 1000 + raw + (startsAtWord ? 500 : 0) - startIdx;
    if (rank > bestRank) {
      bestRank = rank;
      bestResult = res;
    }
  }

  return bestResult;
}

export function matchPinyin(
  folded: string,
  query: string,
  plan: ReadingPlan,
  hasAscii: boolean,
  isoIuvMask: number,
  sylBloom: Uint32Array | null,
  initPairBloom: Uint32Array | null,
  allowLoose: boolean,
  allowTypo: boolean,
): PinyinMatchResult | null {
  if (passesInitPairBloom(initPairBloom, plan.initPairBits) &&
      passesIuvGroupsMixed(folded, query, hasAscii, isoIuvMask, sylBloom, plan.iuvGroups)) {
    const mixed = matchPinyinMixed(folded, query, allowLoose, plan);
    if (mixed) return mixed;
  }
  return allowTypo && plan.canTypo1 && passesDisjointIuvTypo1(sylBloom, plan.disjointIuvGroups)
    ? matchPinyinTypo1(folded, query, allowLoose, plan.asciiMask) : null;
}

function matchPinyinMixed(
  foldedTarget: string,
  qCompact: string,
  allowLoose: boolean,
  plan: ReadingPlan,
): PinyinMatchResult | null {
  const qLen = qCompact.length;
  const tLen = foldedTarget.length;
  if (qLen === 0 || qLen > 64 || tLen === 0) return null;

  const { initMasks: iMasks, charMasks: cMasks, maxSylLens: mLens, extra } = getPinyinTables();

  if (qLen === 1) {
    if (!allowLoose) return null;
    const qcp = qCompact.charCodeAt(0);
    if (qcp < 97 || qcp > 122) return null;
    const bit = 1 << (qcp - 97);
    let cpIdx = 0;
    let prevSep = true;
    for (let i = 0; i < tLen; ) {
      let cp = foldedTarget.charCodeAt(i);
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < tLen) {
        cp = foldedTarget.codePointAt(i)!;
        i += 2;
      } else {
        i += 1;
      }
      if (prevSep && (getFoldedInitMask(cp) & bit) !== 0) {
        const score = (cpIdx === 0 ? 785 : 715) + Math.round((1 / Math.max(1, tLen)) * 40);
        return { score, cpIndices: [cpIdx] };
      }
      prevSep = isPinyinSeparator(cp);
      cpIdx++;
    }
    return null;
  }

  const M = plan.offsets?.length ?? qLen;
  const firstQ = qCompact.codePointAt(0)!;
  const firstQBit = firstQ >= 97 && firstQ <= 122 ? 1 << (firstQ - 97) : 0;

  ensureTargetScratch(tLen);
  let L = 0;
  let startCount = 0;
  let maxCapacity = 0;
  let fieldAsciiOrPyMask = 0;
  let fieldPyOnlyMask = 0;
  let hasHan = false;

  for (let i = 0; i < tLen; ) {
    let cp = foldedTarget.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < tLen) {
      cp = foldedTarget.codePointAt(i)!;
      i += 2;
    } else {
      i += 1;
    }
    fCpsScratch[L] = cp;
    if (cp >= CJK_START && cp <= CJK_END) {
      hasHan = true;
      const slot = cp - CJK_START;
      const ml = mLens[slot]!;
      maxCapacity += ml > 0 ? ml : 1;
      const cm = cMasks[slot]!;
      fieldAsciiOrPyMask |= cm;
      fieldPyOnlyMask |= cm;
      if (cp === firstQ || (firstQBit !== 0 && (iMasks[slot]! & firstQBit) !== 0)) {
        startScratch[startCount++] = L;
      }
    } else if (cp >= 97 && cp <= 122) {
      const bit = 1 << (cp - 97);
      maxCapacity += 1;
      fieldAsciiOrPyMask |= bit;
      if (cp === firstQ) startScratch[startCount++] = L;
    } else if (cp >= 0x3400) {
      const ex = extra.get(cp);
      if (ex !== undefined) {
        hasHan = true;
        maxCapacity += ex.maxSylLen;
        fieldAsciiOrPyMask |= ex.charMask;
        fieldPyOnlyMask |= ex.charMask;
        if (cp === firstQ || (firstQBit !== 0 && (ex.initMask & firstQBit) !== 0)) {
          startScratch[startCount++] = L;
        }
      } else {
        if (isHanCodePoint(cp)) hasHan = true;
        maxCapacity += 1;
        if (cp === firstQ) startScratch[startCount++] = L;
      }
    } else {
      maxCapacity += 1;
      if (cp === firstQ) startScratch[startCount++] = L;
    }
    L++;
  }

  loadedTargetStr = foldedTarget;
  loadedTargetLen = L;
  loadedTargetPyMask = fieldPyOnlyMask;

  if (!hasHan || startCount === 0 || maxCapacity < M) return null;
  if ((plan.asciiMask & ~fieldAsciiOrPyMask) !== 0) return null;

  let hasNonHanStart = false;
  for (let s = 0; s < startCount; s++) {
    if (getFoldedInitMask(fCpsScratch[startScratch[s]!]!) === 0) {
      hasNonHanStart = true;
      break;
    }
  }
  if (hasNonHanStart) {
    let dist = 10000;
    for (let i = L - 1; i >= 0; i--) {
      const cp = fCpsScratch[i]!;
      if (getFoldedInitMask(cp) !== 0) {
        dist = 0;
      } else if (!isPinyinSeparator(cp)) {
        dist++;
      }
      fNextHanDist[i] = dist;
    }
  } else {
    for (let s = 0; s < startCount; s++) {
      fNextHanDist[startScratch[s]!] = 0;
    }
  }

  curOffsets = plan.offsets;
  const contiguous = searchSyllables(L, M, qCompact, startCount, allowLoose, 0);
  if (contiguous !== null) return contiguous;
  if (!allowLoose || M < 2) return null;
  if (!plan.hasExactSyl && !plan.offsets) return null;
  return searchSyllables(L, M, qCompact, startCount, false, 3);
}

function solveTypo1(fi: number, qi: number, usedEdit: number): boolean {
  if (qi === curM) {
    return usedEdit === 1 && typoPathBuf.length >= 2;
  }
  if (fi >= curL) return false;
  const key = stateKey(fi, qi, usedEdit);
  if (dpGenBuf[key] === curGen) return false;

  const fcp = fCpsScratch[fi]!;
  if (typoPathBuf.length > 0 && isPinyinSeparator(fcp)) {
    if (solveTypo1(fi + 1, qi, usedEdit)) return true;
    dpGenBuf[key] = curGen;
    return false;
  }

  const reads = getFoldedReadings(fcp);
  if (reads === undefined) {
    dpGenBuf[key] = curGen;
    return false;
  }

  const rem = curM - qi;
  const qCompact = curQStr;
  for (let r = 0; r < reads.length; r++) {
    const syl = reads[r]!;
    const sl = syl.length;

    if (sl <= rem && qCompact.startsWith(syl, qi)) {
      typoPathBuf.push(fi);
      if (solveTypo1(fi + 1, qi + sl, usedEdit)) return true;
      typoPathBuf.pop();
    }

    if (usedEdit === 1 && typoPathBuf.length >= 2 && rem >= 2 && rem < sl && syl.startsWith(qCompact.slice(qi))) {
      typoPathBuf.push(fi);
      return true;
    }

    if (usedEdit === 0) {
      for (let d = 0; d < 3; d++) {
        const delta = d === 0 ? 0 : d === 1 ? -1 : 1;
        const len = sl + delta;
        if (len <= 0 || len > rem) continue;
        if (osa1Substr(syl, qCompact, qi, len) === 1) {
          typoPathBuf.push(fi);
          if (solveTypo1(fi + 1, qi + len, 1)) return true;
          typoPathBuf.pop();
        }
      }

      if (fi + 1 < curL) {
        const initial = swappedInitial(syl, qCompact, qi);
        const next = initial < 0 ? undefined : getFoldedReadings(fCpsScratch[fi + 1]!);
        if (next !== undefined) {
          for (const syl2 of next) {
            if (!completesSwap(syl2, qCompact, qi + sl, initial)) continue;
            typoPathBuf.push(fi, fi + 1);
            if (solveTypo1(fi + 2, qi + sl + syl2.length, 1)) return true;
            typoPathBuf.pop();
            typoPathBuf.pop();
          }
        }
      }
    }
  }

  dpGenBuf[key] = curGen;
  return false;
}

function matchPinyinTypo1(
  foldedTarget: string,
  qCompact: string,
  allowTwoCharMatch: boolean,
  qAsciiMask: number,
): PinyinMatchResult | null {
  const M = qCompact.length;
  const tLen = foldedTarget.length;
  if (M < 6 || M > 48 || tLen < 2) return null;

  ensureTargetScratch(tLen);
  const { initMasks: iMasks, secondMasks: sMasks, charMasks: cMasks, extra } = getPinyinTables();
  const q0 = qCompact.charCodeAt(0);
  const q1 = qCompact.charCodeAt(1);
  const q0Bit = 1 << (q0 - 97);
  const q1Bit = 1 << (q1 - 97);
  const q01Bits = q0Bit | q1Bit;

  let L = 0;
  let fieldPyMask = 0;
  let startCount = 0;

  if (loadedTargetStr === foldedTarget) {
    L = loadedTargetLen;
    fieldPyMask = loadedTargetPyMask;
    const missing0 = qAsciiMask & ~fieldPyMask;
    if (missing0 !== 0 && (missing0 & (missing0 - 1)) !== 0) return null;
    for (let i = 0; i < L; i++) {
      const cp = fCpsScratch[i]!;
      if (cp >= CJK_START && cp <= CJK_END) {
        const slot = cp - CJK_START;
        if ((iMasks[slot]! & q01Bits) !== 0 || (sMasks[slot]! & q1Bit) !== 0) {
          startScratch[startCount++] = i;
        }
      } else if (cp >= 0x3400) {
        const ex = extra.get(cp);
        if (ex !== undefined && (ex.charMask & q01Bits) !== 0) {
          startScratch[startCount++] = i;
        }
      }
    }
  } else {
    for (let i = 0; i < tLen; ) {
      let cp = foldedTarget.charCodeAt(i);
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < tLen) {
        cp = foldedTarget.codePointAt(i)!;
        i += 2;
      } else {
        i += 1;
      }
      fCpsScratch[L] = cp;
      if (cp >= CJK_START && cp <= CJK_END) {
        const slot = cp - CJK_START;
        fieldPyMask |= cMasks[slot]!;
        if ((iMasks[slot]! & q01Bits) !== 0 || (sMasks[slot]! & q1Bit) !== 0) {
          startScratch[startCount++] = L;
        }
      } else if (cp >= 0x3400) {
        const ex = extra.get(cp);
        if (ex !== undefined) {
          fieldPyMask |= ex.charMask;
          if ((ex.charMask & q01Bits) !== 0) {
            startScratch[startCount++] = L;
          }
        }
      }
      L++;
    }
    loadedTargetStr = foldedTarget;
    loadedTargetLen = L;
    loadedTargetPyMask = fieldPyMask;
  }

  if (startCount === 0) return null;
  const missing = qAsciiMask & ~fieldPyMask;
  if (missing !== 0 && (missing & (missing - 1)) !== 0) return null;

  beginSearch(L, M, qCompact, 2);

  for (let s = 0; s < startCount; s++) {
    const startIdx = startScratch[s]!;
    const r0 = getFoldedReadings(fCpsScratch[startIdx]!);
    if (r0 === undefined) continue;
    let canStart = false;
    for (let r = 0; r < r0.length; r++) {
      const syl = r0[r]!;
      if (
        syl.charCodeAt(0) === q0 ||
        syl.charCodeAt(0) === q1 ||
        (syl.length > 1 && syl.charCodeAt(1) === q1)
      ) {
        canStart = true;
        break;
      }
    }
    if (!canStart) continue;

    typoPathBuf.length = 0;
    if (!solveTypo1(startIdx, 0, 0)) continue;

    const firstIdx = typoPathBuf[0]!;
    const lastIdx = typoPathBuf[typoPathBuf.length - 1]!;
    const startsAtWord = firstIdx === 0 || isPinyinSeparator(fCpsScratch[firstIdx - 1]!);
    const endsAtWord = lastIdx === L - 1 || isPinyinSeparator(fCpsScratch[lastIdx + 1]!);

    if (typoPathBuf.length === 2) {
      if (!allowTwoCharMatch) continue;
      if (!startsAtWord) continue;
      if (firstIdx > 0 && !endsAtWord) continue;
    }

    const coverage = typoPathBuf.length / Math.max(1, L);
    let score = (startsAtWord ? 585 : 545) + Math.round(coverage * 40);
    if (firstIdx === 0 && lastIdx === L - 1) score += 20;
    return { score, typo: true, cpIndices: typoPathBuf.slice() };
  }

  return null;
}
