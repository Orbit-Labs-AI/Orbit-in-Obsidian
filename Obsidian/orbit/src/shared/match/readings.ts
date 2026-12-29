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

export function letterBit(code: number): number {
  return code >= 97 && code <= 122 ? 1 << (code - 97) : 0;
}

function markSyllable(bits: Uint32Array, id: number, start = 0): void {
  const word = start + ((id >>> 5) & 7);
  bits[word] = bits[word]! | (1 << (id & 31));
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

  function add(syl: string, characters: string): void {
    let id = ids.get(syl);
    if (id === undefined) {
      id = ids.size;
      ids.set(syl, id);
      byFirst[syl.charCodeAt(0) - 97]?.push(syl);
      if (syl.length > 1) bySecond[syl.charCodeAt(1) - 97]?.push(syl);
    }
    const initial = letterBit(syl.charCodeAt(0)), second = letterBit(syl.charCodeAt(1));
    let mask = initial | second;
    for (let i = 2; i < syl.length; i++) mask |= letterBit(syl.charCodeAt(i));
    for (const char of characters) {
      const cp = char.codePointAt(0)!;
      let readings: string[];
      if (cp >= CJK_START && cp <= CJK_END) {
        const slot = cp - CJK_START;
        readings = table[slot] ??= [];
        iMasks[slot] = iMasks[slot]! | initial;
        sMasks[slot] = sMasks[slot]! | second;
        cMasks[slot] = cMasks[slot]! | mask;
        mLens[slot] = Math.max(mLens[slot]!, syl.length);
        markSyllable(sBits, id, slot * 8);
      } else {
        let rec = extra.get(cp);
        if (!rec) {
          rec = { readings: [], initMask: 0, charMask: 0, maxSylLen: 0, sylBits: new Uint32Array(8) };
          extra.set(cp, rec);
        }
        readings = rec.readings;
        rec.initMask |= initial;
        rec.charMask |= mask;
        rec.maxSylLen = Math.max(rec.maxSylLen, syl.length);
        markSyllable(rec.sylBits, id);
      }
      if (!readings.includes(syl)) readings.push(syl);
    }
  }

  for (const row of `${PINYIN_TABLE}|${EXTRA_NAME_READINGS}`.split("|")) {
    const colon = row.indexOf(":");
    if (colon < 0) break;
    const syl = row.slice(0, colon), characters = row.slice(colon + 1);
    add(syl, characters);
    if (UV_EQUIV.has(syl)) add(syl.includes("v") ? syl.replace("v", "u") : syl.replace("u", "v"), characters);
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
  const delta = syl.length - len;
  if (Math.abs(delta) > 1) return 2;
  let i = 0;
  while (i < syl.length && i < len && syl.charCodeAt(i) === q.charCodeAt(qi + i)) i++;
  if (i === syl.length || i === len) return delta === 0 ? 0 : 1;
  let j = i;
  if (delta === 0 && syl.charCodeAt(i) === q.charCodeAt(qi + i + 1) &&
      syl.charCodeAt(i + 1) === q.charCodeAt(qi + i)) {
    i++;
    j++;
  }
  if (delta >= 0) i++;
  if (delta <= 0) j++;
  while (i < syl.length) {
    if (syl.charCodeAt(i++) !== q.charCodeAt(qi + j++)) return 2;
  }
  return 1;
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
        if (sl <= qRem ? q.startsWith(s, sStart) : qRem >= 2 && s.startsWith(q.slice(sStart))) {
          markSyllable(sylBits, ids.get(s)!);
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
  for (let i = 0; i < 4; i++) {
    if ((qPair[i]! & ~recPair[i]!) !== 0) return false;
  }
  return true;
}

function hasValidAsciiBi(folded: string, bi: string, neighborChar: number, checkBefore: boolean): boolean {
  let pos = folded.indexOf(bi);
  const fLen = folded.length;
  while (pos >= 0) {
    if (neighborChar === 0) return true;
    if (checkBefore ? pos === 0 : pos + 2 >= fLen) return true;
    const start = checkBefore ? Math.max(0, pos - 4) : pos + 2;
    const stop = checkBefore ? pos : Math.min(fLen, start + 4);
    for (let j = start; j < stop; j++) {
      const c = folded.charCodeAt(j);
      if (c === neighborChar || c >= 0x3400) return true;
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

function sylBloomOverlaps(recBloom: Uint32Array, qBits: Uint32Array): boolean {
  for (let i = 0; i < 8; i++) {
    if ((recBloom[i]! & qBits[i]!) !== 0) return true;
  }
  return false;
}
