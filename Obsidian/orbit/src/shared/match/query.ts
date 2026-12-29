import { CJK_END, CJK_START, foldText, isHanCodePoint, isPureLowerAscii } from "./fold.ts";
import { getPinyinTables, isPinyinSeparator, planReadings, type ReadingPlan } from "./readings.ts";
import { buildFuzzyChunks, missingLetters, tokenEditBudget } from "./words.ts";

const DIGIT_BIT = 1 << 26;

interface Token {
  readonly text: string;
  readonly ascii: boolean;
  readonly asciiMask: number;
  readonly editBudget: number;
  readonly fuzzyChunks: readonly string[] | null;
  readonly readings: ReadingPlan;
}

export interface QueryPlan {
  readonly norm: string;
  readonly compact: string;
  readonly tokens: readonly Token[];
  readonly tokenOrder: readonly number[];
  readonly tryCompactReading: boolean;
  readonly readings: ReadingPlan;
  readonly hanMaskLo: number;
  readonly hanMaskHi: number;
  readonly hanCount: number;
  readonly hanChars: readonly string[];
  readonly asciiMask: number;
  readonly hasDigits: boolean;
  readonly editBudgetSum: number;
  readonly pinyinTypoCount: number;
}

interface TextMasks {
  readonly charMask: number;
  readonly directAsciiMask: number;
  readonly wordInitMask: number;
  readonly hanMaskLo: number;
  readonly hanMaskHi: number;
  readonly hasHan: boolean;
  readonly isoIuvMask: number;
}

function hanBitLo(cp: number): number {
  return 1 << (Math.imul(cp, 2654435761) >>> 27);
}

function hanBitHi(cp: number): number {
  return 1 << (Math.imul(cp, 2246822519) >>> 27);
}

function includeSyllables(bits: Uint32Array, source: Uint32Array, offset: number): void {
  for (let i = 0; i < 8; i++) bits[i] = bits[i]! | source[offset + i]!;
}

export function computeTextMasks(
  folded: string,
  raw: string,
  sylBloom: Uint32Array,
  initPair: Uint32Array,
): TextMasks {
  const { initMasks, charMasks, charSylBits, extra } = getPinyinTables();
  let charMask = 0;
  let directAsciiMask = 0;
  let wordInitMask = 0;
  let hanMaskLo = 0;
  let hanMaskHi = 0;
  let hasHan = false;
  let isoIuvMask = 0;

  let prevInitMask = 0;
  const len = folded.length;
  const sameLen = raw.length === len;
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
    } else {
      inWord = false;
      prevRaw = 0;
      if (isHanCodePoint(cp)) {
        hasHan = true;
        hanMaskLo |= hanBitLo(cp);
        hanMaskHi |= hanBitHi(cp);
        if (cp >= CJK_START && cp <= CJK_END) {
          const slot = cp - CJK_START;
          charMask |= charMasks[slot]!;
          curInitMask = initMasks[slot]!;
          includeSyllables(sylBloom, charSylBits, slot * 8);
          if (!curInitMask) prevInitMask = 0;
        } else {
          const reading = extra.get(cp);
          if (reading) {
            charMask |= reading.charMask;
            curInitMask = reading.initMask;
            includeSyllables(sylBloom, reading.sylBits, 0);
          }
        }
      } else if (!isPinyinSeparator(cp)) {
        prevInitMask = 0;
      }
    }

    if (curInitMask !== 0) {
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
            initPair[w] = initPair[w]! | (1 << (h & 31));
          }
        }
      }
      prevInitMask = curInitMask;
    }
    i += step;
  }

  return { charMask, directAsciiMask, wordInitMask, hanMaskLo, hanMaskHi, hasHan, isoIuvMask };
}

export function buildQueryPlan(rawQuery: string): QueryPlan {
  const folded = foldText(rawQuery).trim();
  const norm = folded.replace(/\s+/g, " ");
  const readingNorm = norm.replace(/([a-z])['’](?=[a-z])/g, "$1").replaceAll("lyu", "lv");
  const compact = readingNorm.replace(/\s+/g, "");
  const words = readingNorm ? readingNorm.split(" ") : [];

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

  let editBudgetSum = 0;
  let pinyinTypoCount = 0;
  const tokens: Token[] = [];
  for (const text of words) {
    let mask = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 97 && c <= 122) mask |= 1 << (c - 97);
    }
    const ascii = isPureLowerAscii(text);
    const editBudget = ascii ? tokenEditBudget(text) : 0;
    const fuzzyChunks = editBudget > 0 ? buildFuzzyChunks(text, editBudget) : null;
    const readings = planReadings(text, mask);
    editBudgetSum += editBudget;
    if (readings.canTypo1) pinyinTypoCount++;
    tokens.push({ text, ascii, asciiMask: mask, editBudget, fuzzyChunks, readings });
  }

  const tokenOrder = tokens.map((_, idx) => idx);
  tokenOrder.sort((a, b) => {
    const left = tokens[a]!, right = tokens[b]!;
    const looseA = left.editBudget > 0 || left.readings.canTypo1;
    const looseB = right.editBudget > 0 || right.readings.canTypo1;
    return Number(looseA) - Number(looseB) || right.text.length - left.text.length || a - b;
  });

  return {
    norm, compact, tokens, tokenOrder,
    tryCompactReading: asciiMask !== 0 && (tokens.length === 1 || hanCount > 0 ||
      (compact.length <= 16 && tokens.every(token => token.text.length <= 6))),
    readings: tokens.length === 1 ? tokens[0]!.readings : planReadings(compact, asciiMask),
    hanMaskLo, hanMaskHi, hanCount, hanChars: Array.from(hanCharSet),
    asciiMask, hasDigits, editBudgetSum, pinyinTypoCount,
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
    for (let i = 0; i < plan.tokens.length; i++) {
      const token = plan.tokens[i]!;
      const tm = token.asciiMask;
      if (tm === 0) {
        passedTokens++;
        continue;
      }
      const exactInAll = (tm & ~charMask) === 0;
      const b = token.editBudget;
      const pyTypo = hasHan && token.readings.canTypo1;
      const ok =
        exactInAll ||
        (b > 0 && missingLetters(tm, directAsciiMask) <= b) ||
        (pyTypo && missingLetters(tm, charMask) <= 1);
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
