import { T2S_SIMP, T2S_TRAD } from "./t2s-data.ts";
import type { FoldedText, MatchRange } from "./types.ts";

export const CJK_START = 0x4e00;
export const CJK_END = 0x9fff;
export const CJK_LEN = CJK_END - CJK_START + 1;
const T2S_EXTRA_SENTINEL = 0xffff;

let t2sBmp: Uint16Array | null = null;
let t2sExtra: Map<number, number> | null = null;

function ensureT2S(): void {
  if (t2sBmp !== null) return;
  const bmp = new Uint16Array(CJK_LEN);
  const extra = new Map<number, number>();
  const tradCps = Array.from(T2S_TRAD);
  const simpCps = Array.from(T2S_SIMP);
  const count = Math.min(tradCps.length, simpCps.length);
  for (let i = 0; i < count; i++) {
    const t = tradCps[i]!.codePointAt(0)!;
    const s = simpCps[i]!.codePointAt(0)!;
    if (t >= CJK_START && t <= CJK_END) {
      if (s < T2S_EXTRA_SENTINEL) {
        bmp[t - CJK_START] = s;
        continue;
      }
      bmp[t - CJK_START] = T2S_EXTRA_SENTINEL;
    }
    extra.set(t, s);
  }
  t2sBmp = bmp;
  t2sExtra = extra;
}

export function foldHanCodePoint(cp: number): number {
  ensureT2S();
  if (cp >= CJK_START && cp <= CJK_END) {
    const mapped = t2sBmp![cp - CJK_START];
    if (mapped !== T2S_EXTRA_SENTINEL) return mapped || cp;
  }
  return t2sExtra!.get(cp) ?? cp;
}

export function isHanCodePoint(cp: number): boolean {
  return (
    (cp >= CJK_START && cp <= CJK_END) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ebef)
  );
}

function isCombiningMark(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  );
}

export function isPureLowerAscii(token: string): boolean {
  return /^[a-z]+$/.test(token);
}

function foldSingleCluster(cluster: string): string {
  let out = "";
  for (const character of cluster.normalize("NFKC").normalize("NFKD")) {
    const cp = character.codePointAt(0)!;
    if (isCombiningMark(cp)) continue;
    const mapped = cp < 0x80 ? cp : foldHanCodePoint(cp);
    out += mapped === cp ? character.toLowerCase() : String.fromCodePoint(mapped);
  }
  return out;
}

function foldPlainCode(cp: number): number {
  if (cp < 0x80) return cp >= 0x41 && cp <= 0x5a ? cp + 32 : cp;
  return foldHanCodePoint(cp);
}

interface Offsets {
  codes: number[];
  starts: number[];
  ends: number[];
}

function foldClusters(raw: string, offsets?: Offsets): string {
  let text = "";
  for (let i = 0; i < raw.length;) {
    const cp = raw.codePointAt(i)!;
    let end = i + (cp > 0xffff ? 2 : 1);
    while (end < raw.length && isCombiningMark(raw.codePointAt(end)!)) end++;
    const piece = end === i + 1 && (cp < 0x80 || cp >= CJK_START && cp <= CJK_END)
      ? String.fromCodePoint(foldPlainCode(cp))
      : foldSingleCluster(raw.slice(i, end));
    text += piece;
    if (offsets) for (const character of piece) {
      offsets.codes.push(character.codePointAt(0)!);
      offsets.starts.push(i);
      offsets.ends.push(end);
    }
    i = end;
  }
  return text;
}

export function foldText(raw: string): string {
  if (!raw || !/[A-Z\u0080-\uffff]/.test(raw)) return raw;
  if (/[^\x00-\x7f\u4e00-\u9fff]/.test(raw)) return foldClusters(raw);
  let text = "", last = 0;
  for (let i = 0; i < raw.length; i++) {
    const cp = raw.charCodeAt(i);
    const folded = foldPlainCode(cp);
    if (folded === cp) continue;
    text += raw.slice(last, i) + String.fromCodePoint(folded);
    last = i + 1;
  }
  return text + raw.slice(last);
}

export function foldWithMap(raw: string): FoldedText {
  const codes: number[] = [], starts: number[] = [], ends: number[] = [];
  const text = foldClusters(raw, { codes, starts, ends });
  return {
    text,
    codes: Uint32Array.from(codes),
    rawStart: Int32Array.from(starts),
    rawEnd: Int32Array.from(ends),
  };
}

export function mapCpIndicesToRanges(folded: FoldedText, cpIndices: readonly number[]): MatchRange[] {
  if (cpIndices.length === 0) return [];
  const raw: MatchRange[] = [];
  for (let i = 0; i < cpIndices.length; i++) {
    const idx = cpIndices[i]!;
    if (idx < 0 || idx >= folded.rawStart.length) continue;
    const start = folded.rawStart[idx]!;
    const end = folded.rawEnd[idx]!;
    if (start < end) raw.push({ start, end });
  }
  return mergeRanges(raw);
}

export function mapUtf16SpanToRanges(folded: FoldedText, utf16Start: number, utf16End: number): MatchRange[] {
  if (utf16Start >= utf16End) return [];
  const out: MatchRange[] = [];
  let pos = 0;
  for (let i = 0; i < folded.codes.length; i++) {
    const step = folded.codes[i]! > 0xffff ? 2 : 1;
    const nextPos = pos + step;
    if (nextPos > utf16Start && pos < utf16End) {
      const s = folded.rawStart[i]!;
      const e = folded.rawEnd[i]!;
      if (s < e) out.push({ start: s, end: e });
    }
    pos = nextPos;
    if (pos >= utf16End) break;
  }
  return mergeRanges(out);
}

export function mergeRanges(ranges: readonly MatchRange[]): MatchRange[] {
  if (ranges.length <= 1) return ranges.slice();
  const sorted = ranges.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: MatchRange[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (cur.start <= last.end) {
      if (cur.end > last.end) {
        merged[merged.length - 1] = { start: last.start, end: cur.end };
      }
    } else {
      merged.push(cur);
    }
  }
  return merged;
}
