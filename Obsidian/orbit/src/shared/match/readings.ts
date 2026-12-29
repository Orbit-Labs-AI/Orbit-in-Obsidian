import { CJK_END, CJK_LEN, CJK_START, foldHanCodePoint, foldText, isPureLowerAscii } from "./fold.ts";
import { PINYIN_TABLE } from "./pinyin-data.ts";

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

let tables: ReturnType<typeof buildPinyinTables> | undefined;

export function getPinyinTables() {
  return tables ??= buildPinyinTables();
}

function letterBit(code: number): number {
  return code >= 97 && code <= 122 ? 1 << (code - 97) : 0;
}

function registerSyllable(
  ids: Map<string, number>,
  byFirst: string[][],
  bySecond: string[][],
  syl: string,
): number {
  let id = ids.get(syl);
  if (id === undefined) {
    id = ids.size;
    ids.set(syl, id);
    const bucket = byFirst[syl.charCodeAt(0) - 97];
    if (bucket !== undefined) bucket.push(syl);
    if (syl.length > 1) bySecond[syl.charCodeAt(1) - 97]?.push(syl);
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

function buildPinyinTables() {
  const table = new Array<string[] | undefined>(CJK_LEN);
  const iMasks = new Uint32Array(CJK_LEN);
  const sMasks = new Uint32Array(CJK_LEN);
  const cMasks = new Uint32Array(CJK_LEN);
  const mLens = new Uint8Array(CJK_LEN);
  const sBits = new Uint32Array(CJK_LEN * 8);
  const extra = new Map<number, ExtraReading>();
  const ids = new Map<string, number>();
  const byFirst: string[][] = Array.from({ length: 26 }, () => []);
  const bySecond: string[][] = Array.from({ length: 26 }, () => []);

  const source = `${PINYIN_TABLE}|${EXTRA_NAME_READINGS}`;
  let pos = 0;
  const len = source.length;
  while (pos < len) {
    const colon = source.indexOf(":", pos);
    if (colon < 0) break;
    let pipe = source.indexOf("|", colon + 1);
    if (pipe < 0) pipe = len;
    const syl = source.slice(pos, colon);
    const sylId = registerSyllable(ids, byFirst, bySecond, syl);
    const alt = UV_EQUIV.has(syl)
      ? (syl.includes("v") ? syl.replace("v", "u") : syl.replace("u", "v"))
      : "";
    const altId = alt ? registerSyllable(ids, byFirst, bySecond, alt) : -1;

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

  return {
    table, initMasks: iMasks, secondMasks: sMasks, charMasks: cMasks,
    maxSylLens: mLens, charSylBits: sBits, extra, ids, byFirst, bySecond,
  };
}

export function getFoldedInitMask(cp: number): number {
  const { initMasks, extra } = getPinyinTables();
  if (cp >= CJK_START && cp <= CJK_END) return initMasks[cp - CJK_START]!;
  return cp < 0x3400 ? 0 : extra.get(cp)?.initMask ?? 0;
}

export function getFoldedReadings(cp: number): readonly string[] | undefined {
  const { table, extra } = getPinyinTables();
  if (cp >= CJK_START && cp <= CJK_END) return table[cp - CJK_START];
  return cp < 0x3400 ? undefined : extra.get(cp)?.readings;
}

export function readingsOf(char: string): readonly string[] {
  if (!char) return EMPTY_READINGS;
  const cp = foldText(char).codePointAt(0);
  return cp === undefined ? EMPTY_READINGS : getFoldedReadings(foldHanCodePoint(cp)) ?? EMPTY_READINGS;
}

export function isPinyinSeparator(cp: number): boolean {
  return cp === 32 || cp === 45 || cp === 95 || cp === 47 || cp === 46 || cp === 58 || cp === 183;
}

export function osa1Substr(syl: string, q: string, qi: number, len: number): number {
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

export function swappedInitial(syl: string, query: string, start: number): number {
  const end = start + syl.length;
  if (end >= query.length || syl.charCodeAt(syl.length - 1) !== query.charCodeAt(end)) return -1;
  for (let i = 0; i < syl.length - 1; i++) {
    if (syl.charCodeAt(i) !== query.charCodeAt(start + i)) return -1;
  }
  return query.charCodeAt(end - 1);
}

export function completesSwap(syl: string, query: string, start: number, initial: number): boolean {
  if (syl.charCodeAt(0) !== initial || start + syl.length > query.length) return false;
  for (let i = 1; i < syl.length; i++) {
    if (syl.charCodeAt(i) !== query.charCodeAt(start + i)) return false;
  }
  return true;
}

function containsSyllable(q: string, ids: ReadonlyMap<string, number>): boolean {
  const len = q.length;
  for (let i = 0; i < len; i++) {
    const c = q.charCodeAt(i);
    if (c < 97 || c > 122) continue;
    const maxL = Math.min(6, len - i);
    for (let l = 2; l <= maxL; l++) {
      if (ids.has(q.slice(i, i + l))) return true;
    }
  }
  return false;
}

interface IuvSylGroup {
  readonly pos: number;
  readonly sylBits: Uint32Array;
  readonly leftBi: string;
  readonly rightBi: string;
}

export interface ReadingPlan {
  readonly asciiMask: number;
  readonly offsets: readonly number[] | null;
  readonly canTypo1: boolean;
  readonly hasExactSyl: boolean;
  readonly iuvGroups: readonly IuvSylGroup[];
  readonly disjointIuvGroups: readonly IuvSylGroup[];
  readonly initPairBits: Uint32Array | null;
}

const NO_READINGS: ReadingPlan = {
  asciiMask: 0, offsets: null, canTypo1: false, hasExactSyl: false, iuvGroups: [], disjointIuvGroups: [], initPairBits: null,
};

export function planReadings(q: string, asciiMask: number): ReadingPlan {
  if (!asciiMask || q.length < 2 || q.length > 64) return NO_READINGS;
  const offsets: number[] | null = /[^\x00-\x7f]/.test(q) ? [] : null;
  if (offsets) {
    for (let i = 0; i < q.length; i += q.codePointAt(i)! > 0xffff ? 2 : 1) offsets.push(i);
  }
  const { ids, byFirst, bySecond } = getPinyinTables();
  const hasExactSyl = containsSyllable(q, ids);
  const len = q.length;
  let canTypo1 = false;
  if (len >= 6 && len <= 48 && isPureLowerAscii(q)) {
    const visited = new Uint8Array(len * 6);
    function edited(bucket: readonly string[], qi: number, count: number): boolean {
      const rem = len - qi;
      for (const s of bucket) {
        const sl = s.length;
        for (let delta = -1; delta <= 1; delta++) {
          const subLen = sl + delta;
          if (subLen <= 0 || subLen > rem) continue;
          if (osa1Substr(s, q, qi, subLen) === 1 && seg(qi + subLen, 1, count + 1)) return true;
        }
        const initial = swappedInitial(s, q, qi);
        if (initial < 0) continue;
        for (const s2 of byFirst[initial - 97]!) {
          if (completesSwap(s2, q, qi + sl, initial) && seg(qi + sl + s2.length, 1, count + 2)) return true;
        }
      }
      return false;
    }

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
        if (edited(bucket, qi, count)) return true;
        if (rem > 1) {
          const c1 = q.charCodeAt(qi + 1) - 97;
          if (c1 !== c0 && edited(byFirst[c1]!, qi, count)) return true;
          if (edited(bySecond[c1]!, qi, count)) return true;
        }
      }
      visited[key] = 1;
      return false;
    }
    canTypo1 = seg(0, 0, 0);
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

  return { asciiMask, offsets, canTypo1, hasExactSyl, iuvGroups, disjointIuvGroups, initPairBits: hasExactSyl ? null : buildInitPairBits(q) };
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

export function passesInitPairBloom(recPair: Uint32Array | null, qPair: Uint32Array | null): boolean {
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

export function passesIuvGroupsMixed(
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

export function passesDisjointIuvTypo1(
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

function sylBloomOverlaps(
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
