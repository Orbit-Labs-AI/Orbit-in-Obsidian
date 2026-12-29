import type { FieldScore } from "./types.ts";

export function missingLetters(required: number, available: number): number {
  let v = required & ~available;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

export function isAsciiWordChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

export function tokenEditBudget(token: string): number {
  if (token.length < 4) return 0;
  return token.length >= 7 ? 2 : 1;
}

export function buildFuzzyChunks(token: string, budget: number): readonly string[] | null {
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

export function boundedOsa(a: string, bStr: string, maxEdits: number, bStart = 0, lb = bStr.length - bStart, skip = lb): number {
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
      const cb = bStr.charCodeAt(bStart + j - 1 + (j > skip ? 1 : 0));
      const cost = ca === cb ? 0 : 1;
      let val = osaPrev1[j]! + 1;
      const ins = osaCurr[j - 1]! + 1;
      if (ins < val) val = ins;
      const sub = osaPrev1[j - 1]! + cost;
      if (sub < val) val = sub;
      if (
        i > 1 &&
        j > 1 &&
        ca === bStr.charCodeAt(bStart + j - 2 + (j - 1 > skip ? 1 : 0)) &&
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

interface FuzzyWordHit {
  readonly edits: number;
  readonly start: number;
  readonly end: number;
  readonly exactWord: boolean;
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

function recordWord(index: number, start: number, end: number, mask: number, folded: string): void {
  ensureWordBuffers(index + 1);
  wordStartBuf[index] = start;
  wordEndBuf[index] = end;
  wordMaskBuf[index] = mask;
  wordInitCharBuf[index] = folded.charCodeAt(start);
}

export function scanAsciiWords(folded: string, raw?: string): number {
  const len = folded.length;
  const sameLen = raw !== undefined && raw.length === len;
  let count = 0;
  let i = 0;

  while (i < len) {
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
        recordWord(count++, segStart, i, mask, folded);
        segStart = i;
        mask = 0;
      }
      if (c >= 97 && c <= 122) mask |= 1 << (c - 97);
      prevRaw = curRaw;
      i++;
    }

    recordWord(count++, segStart, i, mask, folded);
  }

  return count;
}

export function matchAsciiTokenFuzzyOnWords(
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

  function consider(start: number, end: number, mask: number, exactWord: boolean, separator?: number): void {
    const length = end - start - (separator === undefined ? 0 : 1);
    const skip = separator ?? folded.length;
    if (Math.abs(tokLen - length) > maxEdits ||
        missingLetters(tokMask, mask) > maxEdits || missingLetters(mask, tokMask) > maxEdits) return;
    const edits = boundedOsa(token, folded, maxEdits, start, length, skip);
    if (edits > maxEdits || edits / Math.max(tokLen, length) > 0.29) return;
    if (tokLen === 4 && edits === 1 && tokFirst !== folded.charCodeAt(start)) {
      for (let i = 1; i < tokLen; i++) {
        if (token.charCodeAt(i) !== folded.charCodeAt(start + i + (i >= skip ? 1 : 0))) return;
      }
    }
    if (
      edits < bestEdits ||
      (edits === bestEdits && exactWord && !bestExact) ||
      (edits === bestEdits && exactWord === bestExact && start < bestStart)
    ) {
      bestEdits = edits;
      bestStart = start;
      bestEnd = end;
      bestExact = exactWord;
    }
  }

  for (let i = 0; i < wordCount; i++) {
    const ws = wordStartBuf[i]!;
    const we = wordEndBuf[i]!;
    const wLen = we - ws;
    const wm = wordMaskBuf[i]!;
    if (wLen >= 3) consider(ws, we, wm, true);
    if (wLen > tokLen && tokLen >= 4 && missingLetters(tokMask, wm) <= maxEdits) {
      let prefixMask = 0;
      for (let k = 0; k < tokLen; k++) {
        const c = folded.charCodeAt(ws + k);
        if (c >= 97 && c <= 122) prefixMask |= 1 << (c - 97);
      }
      consider(ws, ws + tokLen, prefixMask, false);
    }
    if (i + 1 < wordCount) {
      const gap = wordStartBuf[i + 1]! - we;
      if (gap <= 1) consider(ws, wordEndBuf[i + 1]!, wm | wordMaskBuf[i + 1]!, true, gap ? wLen : undefined);
    }
  }

  if (bestEdits > maxEdits) return null;
  return { edits: bestEdits, start: bestStart, end: bestEnd, exactWord: bestExact };
}

export function hasAnyFuzzyChunk(folded: string, chunks: readonly string[] | null): boolean {
  if (chunks === null) return true;
  for (let i = 0; i < chunks.length; i++) {
    if (folded.indexOf(chunks[i]!) >= 0) return true;
  }
  return false;
}

export function matchWordInitials(
  qCompact: string,
  wordCount: number,
  withSpans: boolean,
): FieldScore | null {
  const qLen = qCompact.length;
  if (qLen < 2 || qLen > wordCount) return null;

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
