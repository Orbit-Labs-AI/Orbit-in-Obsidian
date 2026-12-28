import { foldHanCodePoint, foldText, isHanCodePoint } from "./fold.ts";
import { PINYIN_TABLE } from "./pinyin-data.ts";

const CJK_START = 0x4e00;
const CJK_END = 0x9fff;
const CJK_LEN = CJK_END - CJK_START + 1;
const EMPTY_READINGS: readonly string[] = [];
const EXTRA_NAME_READINGS = "pei:珮|rui:叡|yun:贠貟";

const UV_EQUIV = new Set([
  "ju", "jun", "jue", "juan",
  "qu", "qun", "que", "quan",
  "xu", "xun", "xue", "xuan",
  "yu", "yun", "yue", "yuan",
  "lv", "lve", "nv", "nve",
]);

interface ExtraReading {
  readonly readings: string[];
  initMask: number;
  charMask: number;
  maxSylLen: number;
  readonly sylBits: Uint32Array;
}

let readingTable: (string[] | undefined)[] | null = null;
let initMasks: Uint32Array | null = null;
let secondMasks: Uint32Array | null = null;
let charMasks: Uint32Array | null = null;
let maxSylLens: Uint8Array | null = null;
let charSylBits: Uint32Array | null = null;
let extraTable: Map<number, ExtraReading> | null = null;
let allSyllables: Set<string> | null = null;
let sylIdMap: Map<string, number> | null = null;
let sylByFirst: string[][] | null = null;

let dpScoreBuf = new Int32Array(4096);
let dpActBuf = new Int32Array(4096);
let dpGenBuf = new Int32Array(4096);
let dpGen = 1;

let fCpsScratch = new Int32Array(512);
let fNextHanDist = new Int32Array(512);
let startScratch = new Int32Array(512);
const qCpsScratch = new Int32Array(128);
const qOffScratch = new Int32Array(129);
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

function letterBit(code: number): number {
  return code >= 97 && code <= 122 ? 1 << (code - 97) : 0;
}

function registerSyllable(
  syls: Set<string>,
  ids: Map<string, number>,
  byFirst: string[][],
  syl: string,
): number {
  let id = ids.get(syl);
  if (id === undefined) {
    id = ids.size;
    ids.set(syl, id);
    syls.add(syl);
    const bucket = byFirst[syl.charCodeAt(0) - 97];
    if (bucket !== undefined) bucket.push(syl);
  }
  return id;
}

function addUroReading(
  table: (string[] | undefined)[],
  iMasks: Uint32Array,
  sMasks: Uint32Array,
  cMasks: Uint32Array,
  mLens: Uint8Array,
  sBits: Uint32Array,
  slot: number,
  syl: string,
  sylId: number,
): void {
  let list = table[slot];
  if (list === undefined) {
    list = [syl];
    table[slot] = list;
  } else if (!list.includes(syl)) {
    list.push(syl);
  }
  iMasks[slot] = iMasks[slot]! | letterBit(syl.charCodeAt(0));
  if (syl.length > 1) sMasks[slot] = sMasks[slot]! | letterBit(syl.charCodeAt(1));
  let cm = cMasks[slot]!;
  for (let i = 0; i < syl.length; i++) {
    cm |= letterBit(syl.charCodeAt(i));
  }
  cMasks[slot] = cm;
  if (syl.length > mLens[slot]!) mLens[slot] = syl.length;
  const w = (sylId >>> 5) & 7;
  sBits[slot * 8 + w] = sBits[slot * 8 + w]! | (1 << (sylId & 31));
}

function addExtraReading(
  extra: Map<number, ExtraReading>,
  cp: number,
  syl: string,
  sylId: number,
): void {
  let rec = extra.get(cp);
  if (rec === undefined) {
    rec = { readings: [syl], initMask: 0, charMask: 0, maxSylLen: 0, sylBits: new Uint32Array(8) };
    extra.set(cp, rec);
  } else if (!rec.readings.includes(syl)) {
    rec.readings.push(syl);
  }
  rec.initMask |= letterBit(syl.charCodeAt(0));
  for (let i = 0; i < syl.length; i++) {
    rec.charMask |= letterBit(syl.charCodeAt(i));
  }
  if (syl.length > rec.maxSylLen) rec.maxSylLen = syl.length;
  const w = (sylId >>> 5) & 7;
  rec.sylBits[w] = rec.sylBits[w]! | (1 << (sylId & 31));
}

export function ensurePinyin(): void {
  if (readingTable !== null) return;
  const table = new Array<string[] | undefined>(CJK_LEN);
  const iMasks = new Uint32Array(CJK_LEN);
  const sMasks = new Uint32Array(CJK_LEN);
  const cMasks = new Uint32Array(CJK_LEN);
  const mLens = new Uint8Array(CJK_LEN);
  const sBits = new Uint32Array(CJK_LEN * 8);
  const extra = new Map<number, ExtraReading>();
  const syls = new Set<string>();
  const ids = new Map<string, number>();
  const byFirst: string[][] = Array.from({ length: 26 }, () => []);

  const source = `${PINYIN_TABLE}|${EXTRA_NAME_READINGS}`;
  let pos = 0;
  const len = source.length;
  while (pos < len) {
    const colon = source.indexOf(":", pos);
    if (colon < 0) break;
    let pipe = source.indexOf("|", colon + 1);
    if (pipe < 0) pipe = len;
    const syl = source.slice(pos, colon);
    const sylId = registerSyllable(syls, ids, byFirst, syl);
    const alt = UV_EQUIV.has(syl)
      ? (syl.includes("v") ? syl.replace("v", "u") : syl.replace("u", "v"))
      : "";
    const altId = alt ? registerSyllable(syls, ids, byFirst, alt) : -1;

    for (let i = colon + 1; i < pipe; ) {
      const cp = source.codePointAt(i)!;
      i += cp > 0xffff ? 2 : 1;
      if (cp >= CJK_START && cp <= CJK_END) {
        const slot = cp - CJK_START;
        addUroReading(table, iMasks, sMasks, cMasks, mLens, sBits, slot, syl, sylId);
        if (alt) addUroReading(table, iMasks, sMasks, cMasks, mLens, sBits, slot, alt, altId);
      } else {
        addExtraReading(extra, cp, syl, sylId);
        if (alt) addExtraReading(extra, cp, alt, altId);
      }
    }
    pos = pipe + 1;
  }

  readingTable = table;
  initMasks = iMasks;
  secondMasks = sMasks;
  charMasks = cMasks;
  maxSylLens = mLens;
  charSylBits = sBits;
  extraTable = extra;
  allSyllables = syls;
  sylIdMap = ids;
  sylByFirst = byFirst;
}

export function getPinyinTables(): {
  readonly initMasks: Uint32Array;
  readonly charMasks: Uint32Array;
  readonly charSylBits: Uint32Array;
} {
  ensurePinyin();
  return { initMasks: initMasks!, charMasks: charMasks!, charSylBits: charSylBits! };
}

export function orExtraSylBits(cp: number, out: Uint32Array, off: number): number {
  const ex = extraTable!.get(cp);
  if (ex === undefined) return 0;
  const sb = ex.sylBits;
  out[off] = out[off]! | sb[0]!;
  out[off + 1] = out[off + 1]! | sb[1]!;
  out[off + 2] = out[off + 2]! | sb[2]!;
  out[off + 3] = out[off + 3]! | sb[3]!;
  out[off + 4] = out[off + 4]! | sb[4]!;
  out[off + 5] = out[off + 5]! | sb[5]!;
  out[off + 6] = out[off + 6]! | sb[6]!;
  out[off + 7] = out[off + 7]! | sb[7]!;
  return ex.charMask;
}

export function hasQueryFullSyllable(q: string): boolean {
  ensurePinyin();
  const syls = allSyllables!;
  const len = q.length;
  for (let i = 0; i < len; i++) {
    const c = q.charCodeAt(i);
    if (c < 97 || c > 122) continue;
    const maxL = Math.min(6, len - i);
    for (let l = 2; l <= maxL; l++) {
      if (syls.has(q.slice(i, i + l))) return true;
    }
  }
  return false;
}

export interface IuvSylGroup {
  readonly pos: number;
  readonly sylBits: Uint32Array;
  readonly leftBi: string;
  readonly rightBi: string;
}

export function computeQuerySylBloom(q: string): {
  readonly canTypo1: boolean;
  readonly exactSylBits: Uint32Array;
  readonly hasExactSyl: boolean;
  readonly iuvGroups: readonly IuvSylGroup[];
  readonly disjointIuvGroups: readonly IuvSylGroup[];
} {
  ensurePinyin();
  const syls = allSyllables!;
  const ids = sylIdMap!;
  const byFirst = sylByFirst!;
  const exactSylBits = new Uint32Array(8);
  let hasExactSyl = false;
  const len = q.length;

  for (let i = 0; i < len; i++) {
    const c = q.charCodeAt(i);
    if (c < 97 || c > 122) continue;
    const maxL = Math.min(6, len - i);
    for (let l = 1; l <= maxL; l++) {
      const sub = q.slice(i, i + l);
      const id = ids.get(sub);
      if (id !== undefined) {
        if (l >= 2) hasExactSyl = true;
        const w = (id >>> 5) & 7;
        exactSylBits[w] = exactSylBits[w]! | (1 << (id & 31));
      }
    }
  }

  let canTypo1 = false;
  if (len >= 6 && len <= 48) {
    let pure = true;
    for (let i = 0; i < len; i++) {
      const c = q.charCodeAt(i);
      if (c < 97 || c > 122) {
        pure = false;
        break;
      }
    }
    if (pure) {
      const visited = new Uint8Array((len + 1) * 4);
      function seg(qi: number, usedEdit: number, count: number): boolean {
        if (qi === len) return count >= 2;
        const cBit = count >= 2 ? 2 : count;
        const key = qi * 6 + usedEdit * 3 + cBit;
        if (visited[key] === 1) return false;
        const rem = len - qi;
        const c0 = q.charCodeAt(qi) - 97;
        const bucket = byFirst[c0]!;
        for (let i = 0; i < bucket.length; i++) {
          const s = bucket[i]!;
          const sl = s.length;
          if (sl <= rem && q.startsWith(s, qi)) {
            if (seg(qi + sl, usedEdit, count + 1)) return true;
          }
          if (usedEdit === 1 && count >= 2 && rem >= 2 && rem < sl && s.startsWith(q.slice(qi))) {
            return true;
          }
        }
        if (usedEdit === 0) {
          for (const s of syls) {
            const sl = s.length;
            const s0 = s.charCodeAt(0);
            if (s0 !== q.charCodeAt(qi) && (qi + 1 >= len || (s0 !== q.charCodeAt(qi + 1) && (sl <= 1 || s.charCodeAt(1) !== q.charCodeAt(qi + 1))))) {
              continue;
            }
            for (let d = 0; d < 3; d++) {
              const delta = d === 0 ? 0 : d === 1 ? -1 : 1;
              const subLen = sl + delta;
              if (subLen <= 0 || subLen > rem) continue;
              if (sl === 1 && delta === -1) continue;
              if (osa1Substr(s, q, qi, subLen) === 1) {
                if (seg(qi + subLen, 1, count + 1)) return true;
              }
            }
            if (sl <= rem && qi + sl < len) {
              let prefOk = true;
              for (let k = 0; k < sl - 1; k++) {
                if (s.charCodeAt(k) !== q.charCodeAt(qi + k)) {
                  prefOk = false;
                  break;
                }
              }
              if (prefOk && s.charCodeAt(sl - 1) === q.charCodeAt(qi + sl)) {
                const swFirst = q.charCodeAt(qi + sl - 1) - 97;
                const b2 = byFirst[swFirst];
                if (b2 !== undefined) {
                  for (let j = 0; j < b2.length; j++) {
                    const s2 = b2[j]!;
                    if (sl + s2.length <= rem) {
                      let ok2 = true;
                      for (let k = 1; k < s2.length; k++) {
                        if (s2.charCodeAt(k) !== q.charCodeAt(qi + sl + k)) {
                          ok2 = false;
                          break;
                        }
                      }
                      if (ok2 && seg(qi + sl + s2.length, 1, count + 2)) return true;
                    }
                  }
                }
              }
            }
          }
        }
        visited[key] = 1;
        return false;
      }
      canTypo1 = seg(0, 0, 0);
    }
  }

  const iuvGroups: IuvSylGroup[] = [];
  for (let pos = 0; pos < len; pos++) {
    const ch = q.charCodeAt(pos);
    if (ch !== 105 && ch !== 117 && ch !== 118) continue;
    const sylBits = new Uint32Array(8);
    const sMin = Math.max(0, pos - 5);
    for (let sStart = sMin; sStart <= pos; sStart++) {
      const c0 = q.charCodeAt(sStart);
      if (c0 < 97 || c0 > 122) continue;
      const bucket = byFirst[c0 - 97]!;
      const qRem = len - sStart;
      for (let bi = 0; bi < bucket.length; bi++) {
        const s = bucket[bi]!;
        const sl = s.length;
        if (sl < 2 || sStart + sl <= pos) continue;
        let matches = false;
        if (sl <= qRem) {
          if (q.startsWith(s, sStart)) matches = true;
        } else if (qRem >= 2) {
          if (s.startsWith(q.slice(sStart))) matches = true;
        }
        if (matches) {
          const id = ids.get(s)!;
          const w = (id >>> 5) & 7;
          sylBits[w] = sylBits[w]! | (1 << (id & 31));
        }
      }
    }
    const leftBi = pos > 0 ? q.slice(pos - 1, pos + 1) : "";
    const rightBi = pos + 1 < len ? q.slice(pos, pos + 2) : "";
    iuvGroups.push({ pos, sylBits, leftBi, rightBi });
  }

  const disjointIuvGroups: IuvSylGroup[] = [];
  let lastPos = -10;
  for (let i = 0; i < iuvGroups.length; i++) {
    const g = iuvGroups[i]!;
    if (g.pos - lastPos >= 11) {
      disjointIuvGroups.push(g);
      lastPos = g.pos;
    }
  }

  return { canTypo1, exactSylBits, hasExactSyl, iuvGroups, disjointIuvGroups };
}

function getFoldedInitMask(cp: number): number {
  if (cp >= CJK_START && cp <= CJK_END) return initMasks![cp - CJK_START]!;
  if (cp < 0x3400) return 0;
  const ex = extraTable!.get(cp);
  return ex !== undefined ? ex.initMask : 0;
}

function getFoldedReadings(cp: number): readonly string[] | undefined {
  if (cp >= CJK_START && cp <= CJK_END) return readingTable![cp - CJK_START];
  if (cp < 0x3400) return undefined;
  return extraTable!.get(cp)?.readings;
}

export function readingsOfCodePoint(cp: number): readonly string[] {
  ensurePinyin();
  const folded = foldHanCodePoint(cp);
  if (folded >= CJK_START && folded <= CJK_END) {
    return readingTable![folded - CJK_START] ?? EMPTY_READINGS;
  }
  if (folded < 0x3400) return EMPTY_READINGS;
  return extraTable!.get(folded)?.readings ?? EMPTY_READINGS;
}

export function readingsOf(char: string): readonly string[] {
  if (!char) return EMPTY_READINGS;
  const folded = foldText(char);
  if (!folded) return EMPTY_READINGS;
  return readingsOfCodePoint(folded.codePointAt(0)!);
}

export function hanPinyinCharMask(foldedCp: number): number {
  ensurePinyin();
  if (foldedCp >= CJK_START && foldedCp <= CJK_END) {
    return charMasks![foldedCp - CJK_START]!;
  }
  if (foldedCp < 0x3400) return 0;
  return extraTable!.get(foldedCp)?.charMask ?? 0;
}

export function hanPinyinInitMask(foldedCp: number): number {
  ensurePinyin();
  if (foldedCp >= CJK_START && foldedCp <= CJK_END) {
    return initMasks![foldedCp - CJK_START]!;
  }
  if (foldedCp < 0x3400) return 0;
  return extraTable!.get(foldedCp)?.initMask ?? 0;
}

export interface PinyinMatchResult {
  readonly score: number;
  readonly usedReading: boolean;
  readonly cpIndices: number[];
}

function isSeparatorCp(cp: number): boolean {
  return cp === 32 || cp === 45 || cp === 95 || cp === 47 || cp === 46 || cp === 58 || cp === 183;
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

  return { score, usedReading: true, cpIndices };
}

const NEG = -1e9;
let curL = 0;
let curM = 0;
let curStride = 0;
let curGen = 0;
let curQStr = "";

function solveContiguous(fi: number, qi: number): number {
  if (qi === curM) return 0;
  if (fi === curL) return NEG;
  const key = fi * curStride + qi;
  if (dpGenBuf[key] === curGen) return dpScoreBuf[key]!;

  let best = NEG;
  let bestAct = -1;
  const fcp = fCpsScratch[fi]!;
  const qcp = qCpsScratch[qi]!;

  if (qi > 0 && isSeparatorCp(fcp)) {
    const sub = solveContiguous(fi + 1, qi);
    if (sub > NEG / 2) {
      const cand = sub - 4;
      if (cand > best) {
        best = cand;
        bestAct = 0;
      }
    }
  }

  if (fcp === qcp) {
    const sub = solveContiguous(fi + 1, qi + 1);
    if (sub > NEG / 2) {
      const cand = sub + 120;
      if (cand > best) {
        best = cand;
        bestAct = 1 | (1 << 8);
      }
    }
  }

  if (qcp >= 97 && qcp <= 122) {
    const im = getFoldedInitMask(fcp);
    if ((im & (1 << (qcp - 97))) !== 0) {
      const reads = getFoldedReadings(fcp)!;
      const qOff = qOffScratch[qi]!;
      const qRem = curM - qi;
      let triedInitial = false;

      for (let r = 0; r < reads.length; r++) {
        const syl = reads[r]!;
        if (syl.charCodeAt(0) !== qcp) continue;
        const sLen = syl.length;

        if (sLen <= qRem && curQStr.startsWith(syl, qOff)) {
          const sub = solveContiguous(fi + 1, qi + sLen);
          if (sub > NEG / 2) {
            const cand = sub + 110 + sLen * 12;
            if (cand > best) {
              best = cand;
              bestAct = sLen | (1 << 7) | (1 << 8);
            }
          }
        }

        if (qRem >= 2 && qRem < sLen && syl.startsWith(curQStr.slice(qOff))) {
          const cand = 95 + qRem * 10;
          if (cand > best) {
            best = cand;
            bestAct = qRem | (1 << 7) | (1 << 8) | (1 << 9);
          }
        }

        if (!triedInitial) {
          triedInitial = true;
          const sub = solveContiguous(fi + 1, qi + 1);
          if (sub > NEG / 2) {
            const cand = sub + 82;
            if (cand > best) {
              best = cand;
              bestAct = 1 | (1 << 7);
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

function solveGapped(fi: number, qi: number, gaps: number): number {
  if (qi === curM) return 0;
  if (fi === curL) return NEG;
  const key = ((fi * curStride + qi) << 2) | gaps;
  if (dpGenBuf[key] === curGen) return dpScoreBuf[key]!;

  let best = NEG;
  let bestAct = -1;
  const fcp = fCpsScratch[fi]!;
  const qcp = qCpsScratch[qi]!;
  const isSep = isSeparatorCp(fcp);

  if (qi > 0) {
    if (isSep) {
      const sub = solveGapped(fi + 1, qi, gaps);
      if (sub > NEG / 2) {
        const cand = sub - 4;
        if (cand > best) {
          best = cand;
          bestAct = 0;
        }
      }
    } else if (gaps < 3) {
      const sub = solveGapped(fi + 1, qi, gaps + 1);
      if (sub > NEG / 2) {
        const cand = sub - 60;
        if (cand > best) {
          best = cand;
          bestAct = 0;
        }
      }
    }
  }

  if (fcp === qcp) {
    const sub = solveGapped(fi + 1, qi + 1, gaps);
    if (sub > NEG / 2) {
      const cand = sub + 120;
      if (cand > best) {
        best = cand;
        bestAct = 1 | (1 << 8);
      }
    }
  }

  if (qcp >= 97 && qcp <= 122) {
    const im = getFoldedInitMask(fcp);
    if ((im & (1 << (qcp - 97))) !== 0) {
      const reads = getFoldedReadings(fcp)!;
      const qOff = qOffScratch[qi]!;
      const qRem = curM - qi;
      let triedInitial = false;

      for (let r = 0; r < reads.length; r++) {
        const syl = reads[r]!;
        if (syl.charCodeAt(0) !== qcp) continue;
        const sLen = syl.length;

        if (sLen <= qRem && curQStr.startsWith(syl, qOff)) {
          const sub = solveGapped(fi + 1, qi + sLen, gaps);
          if (sub > NEG / 2) {
            const cand = sub + 110 + sLen * 12;
            if (cand > best) {
              best = cand;
              bestAct = sLen | (1 << 7) | (1 << 8);
            }
          }
        }

        if (qRem >= 2 && qRem < sLen && syl.startsWith(curQStr.slice(qOff))) {
          const cand = 95 + qRem * 10;
          if (cand > best) {
            best = cand;
            bestAct = qRem | (1 << 7) | (1 << 8) | (1 << 9);
          }
        }

        if (!triedInitial) {
          triedInitial = true;
          const sub = solveGapped(fi + 1, qi + 1, gaps);
          if (sub > NEG / 2) {
            const cand = sub + 82;
            if (cand > best) {
              best = cand;
              bestAct = 1 | (1 << 7);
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

function runContiguousSearch(
  L: number,
  M: number,
  qStr: string,
  startCount: number,
  allowPureInitials: boolean,
): PinyinMatchResult | null {
  const STRIDE = M + 1;
  ensureDpBuffers((L + 1) * STRIDE);
  curL = L;
  curM = M;
  curStride = STRIDE;
  curGen = nextGen();
  curQStr = qStr;

  let bestResult: PinyinMatchResult | null = null;
  let bestRank = NEG;

  for (let s = 0; s < startCount; s++) {
    const startIdx = startScratch[s]!;
    if (fNextHanDist[startIdx]! >= M) continue;
    const raw = solveContiguous(startIdx, 0);
    if (raw <= NEG / 2) continue;

    const cpIndices: number[] = [];
    let fi = startIdx;
    let qi = 0;
    let usedReading = false;
    let strongSteps = 0;
    let initialSteps = 0;
    let ok = true;

    while (qi < M && fi < L) {
      const act = dpActBuf[fi * STRIDE + qi]!;
      if (act < 0) {
        ok = false;
        break;
      }
      if (act === 0) {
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
    }

    if (!ok || qi !== M || !usedReading) continue;
    const res = scoreReconstructed(L, cpIndices, strongSteps, initialSteps, 0, allowPureInitials);
    if (res === null) continue;
    const startsAtWord = startIdx === 0 || isSeparatorCp(fCpsScratch[startIdx - 1]!);
    const rank = res.score * 1000 + raw + (startsAtWord ? 500 : 0) - startIdx;
    if (rank > bestRank) {
      bestRank = rank;
      bestResult = res;
    }
  }

  return bestResult;
}

function runGappedSearch(
  L: number,
  M: number,
  qStr: string,
  startCount: number,
): PinyinMatchResult | null {
  const STRIDE = M + 1;
  ensureDpBuffers((L + 1) * STRIDE * 4);
  curL = L;
  curM = M;
  curStride = STRIDE;
  curGen = nextGen();
  curQStr = qStr;

  let bestResult: PinyinMatchResult | null = null;
  let bestRank = NEG;

  for (let s = 0; s < startCount; s++) {
    const startIdx = startScratch[s]!;
    if (fNextHanDist[startIdx]! >= M + 3) continue;
    const raw = solveGapped(startIdx, 0, 0);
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
      const act = dpActBuf[((fi * STRIDE + qi) << 2) | gaps]!;
      if (act < 0) {
        ok = false;
        break;
      }
      if (act === 0) {
        if (!isSeparatorCp(fCpsScratch[fi]!)) gaps++;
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
    }

    if (!ok || qi !== M || !usedReading || strongSteps === 0) continue;
    const res = scoreReconstructed(L, cpIndices, strongSteps, initialSteps, gaps, false);
    if (res === null) continue;
    const startsAtWord = startIdx === 0 || isSeparatorCp(fCpsScratch[startIdx - 1]!);
    const rank = res.score * 1000 + raw + (startsAtWord ? 500 : 0) - startIdx;
    if (rank > bestRank) {
      bestRank = rank;
      bestResult = res;
    }
  }

  return bestResult;
}

export function matchPinyinMixed(
  foldedTarget: string,
  qCompact: string,
  allowPureInitials = true,
  allowGaps = true,
  queryHasFullSyl = true,
): PinyinMatchResult | null {
  ensurePinyin();
  const qLen = qCompact.length;
  const tLen = foldedTarget.length;
  if (qLen === 0 || qLen > 64 || tLen === 0) return null;

  const iMasks = initMasks!;
  const cMasks = charMasks!;
  const mLens = maxSylLens!;
  const extra = extraTable!;

  if (qLen === 1) {
    if (!allowPureInitials) return null;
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
        return { score, usedReading: true, cpIndices: [cpIdx] };
      }
      prevSep = isSeparatorCp(cp);
      cpIdx++;
    }
    return null;
  }

  let M = 0;
  let u = 0;
  let qAsciiMask = 0;
  let queryHasNonAscii = false;
  for (let i = 0; i < qLen; ) {
    const cp = qCompact.codePointAt(i)!;
    qOffScratch[M] = u;
    qCpsScratch[M] = cp;
    if (cp >= 97 && cp <= 122) qAsciiMask |= 1 << (cp - 97);
    else if (cp >= 0x80) queryHasNonAscii = true;
    M++;
    const step = cp > 0xffff ? 2 : 1;
    i += step;
    u += step;
  }
  qOffScratch[M] = u;
  if (M === 0 || M > 64) return null;

  const firstQ = qCpsScratch[0]!;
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
  if ((qAsciiMask & ~fieldAsciiOrPyMask) !== 0) return null;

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
      } else if (!isSeparatorCp(cp)) {
        dist++;
      }
      fNextHanDist[i] = dist;
    }
  } else {
    for (let s = 0; s < startCount; s++) {
      fNextHanDist[startScratch[s]!] = 0;
    }
  }

  const contiguous = runContiguousSearch(L, M, qCompact, startCount, allowPureInitials);
  if (contiguous !== null) return contiguous;
  if (!allowGaps || M < 2) return null;
  if (!queryHasFullSyl && !queryHasNonAscii) return null;
  return runGappedSearch(L, M, qCompact, startCount);
}

function osa1Substr(syl: string, q: string, qi: number, len: number): number {
  const ls = syl.length;
  if (ls === len) {
    let diffs = 0;
    let d1 = -1;
    let d2 = -1;
    for (let i = 0; i < ls; i++) {
      if (syl.charCodeAt(i) !== q.charCodeAt(qi + i)) {
        diffs++;
        if (diffs === 1) d1 = i;
        else if (diffs === 2) d2 = i;
        else return 2;
      }
    }
    if (diffs === 0) return 0;
    if (diffs === 1) return 1;
    if (
      diffs === 2 &&
      d2 === d1 + 1 &&
      syl.charCodeAt(d1) === q.charCodeAt(qi + d2) &&
      syl.charCodeAt(d2) === q.charCodeAt(qi + d1)
    ) {
      return 1;
    }
    return 2;
  }
  if (ls === len + 1) {
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < ls && j < len) {
      if (syl.charCodeAt(i) === q.charCodeAt(qi + j)) {
        i++;
        j++;
      } else if (!skipped) {
        skipped = true;
        i++;
      } else {
        return 2;
      }
    }
    return 1;
  }
  if (len === ls + 1) {
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < ls && j < len) {
      if (syl.charCodeAt(i) === q.charCodeAt(qi + j)) {
        i++;
        j++;
      } else if (!skipped) {
        skipped = true;
        j++;
      } else {
        return 2;
      }
    }
    return 1;
  }
  return 2;
}

function solveTypo1(fi: number, qi: number, usedEdit: number): boolean {
  if (qi === curM) {
    return usedEdit === 1 && typoPathBuf.length >= 2;
  }
  if (fi >= curL) return false;
  const key = ((fi * curStride + qi) << 1) | usedEdit;
  if (dpGenBuf[key] === curGen) return false;

  const fcp = fCpsScratch[fi]!;
  if (typoPathBuf.length > 0 && isSeparatorCp(fcp)) {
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
        if (sl === 1 && delta === -1) continue;
        if (osa1Substr(syl, qCompact, qi, len) === 1) {
          typoPathBuf.push(fi);
          if (solveTypo1(fi + 1, qi + len, 1)) return true;
          typoPathBuf.pop();
        }
      }

      if (fi + 1 < curL && sl <= rem && qi + sl < curM) {
        const reads2 = getFoldedReadings(fCpsScratch[fi + 1]!);
        if (reads2 !== undefined) {
          let prefOk = true;
          for (let k = 0; k < sl - 1; k++) {
            if (syl.charCodeAt(k) !== qCompact.charCodeAt(qi + k)) {
              prefOk = false;
              break;
            }
          }
          if (prefOk && syl.charCodeAt(sl - 1) === qCompact.charCodeAt(qi + sl)) {
            const swappedFirst = qCompact.charCodeAt(qi + sl - 1);
            for (let r2 = 0; r2 < reads2.length; r2++) {
              const syl2 = reads2[r2]!;
              if (syl2.charCodeAt(0) === swappedFirst && sl + syl2.length <= rem) {
                let s2Ok = true;
                for (let k = 1; k < syl2.length; k++) {
                  if (syl2.charCodeAt(k) !== qCompact.charCodeAt(qi + sl + k)) {
                    s2Ok = false;
                    break;
                  }
                }
                if (s2Ok) {
                  typoPathBuf.push(fi, fi + 1);
                  if (solveTypo1(fi + 2, qi + sl + syl2.length, 1)) return true;
                  typoPathBuf.pop();
                  typoPathBuf.pop();
                }
              }
            }
          }
        }
      }
    }
  }

  dpGenBuf[key] = curGen;
  return false;
}

export function matchPinyinTypo1(
  foldedTarget: string,
  qCompact: string,
  allowTwoCharMatch = true,
): PinyinMatchResult | null {
  ensurePinyin();
  const M = qCompact.length;
  const tLen = foldedTarget.length;
  if (M < 6 || M > 48 || tLen < 2) return null;

  let qAsciiMask = 0;
  for (let i = 0; i < M; i++) {
    const c = qCompact.charCodeAt(i);
    if (c < 97 || c > 122) return null;
    qAsciiMask |= 1 << (c - 97);
  }

  ensureTargetScratch(tLen);
  const iMasks = initMasks!;
  const sMasks = secondMasks!;
  const cMasks = charMasks!;
  const extra = extraTable!;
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

  const STRIDE = M + 1;
  ensureDpBuffers((L + 1) * STRIDE * 2);
  curL = L;
  curM = M;
  curStride = STRIDE;
  curGen = nextGen();
  curQStr = qCompact;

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
    const startsAtWord = firstIdx === 0 || isSeparatorCp(fCpsScratch[firstIdx - 1]!);
    const endsAtWord = lastIdx === L - 1 || isSeparatorCp(fCpsScratch[lastIdx + 1]!);

    if (typoPathBuf.length === 2) {
      if (!allowTwoCharMatch) continue;
      if (!startsAtWord) continue;
      if (firstIdx > 0 && !endsAtWord) continue;
    }

    const coverage = typoPathBuf.length / Math.max(1, L);
    let score = (startsAtWord ? 585 : 545) + Math.round(coverage * 40);
    if (firstIdx === 0 && lastIdx === L - 1) score += 20;
    return { score, usedReading: true, cpIndices: typoPathBuf.slice() };
  }

  return null;
}
