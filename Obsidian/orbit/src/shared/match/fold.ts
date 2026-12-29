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
      if (s <= 0xfffe) {
        bmp[t - CJK_START] = s;
      } else {
        bmp[t - CJK_START] = T2S_EXTRA_SENTINEL;
        extra.set(t, s);
      }
    } else {
      extra.set(t, s);
    }
  }
  t2sBmp = bmp;
  t2sExtra = extra;
}

export function foldHanCodePoint(cp: number): number {
  ensureT2S();
  if (cp >= CJK_START && cp <= CJK_END) {
    const mapped = t2sBmp![cp - CJK_START];
    if (mapped === undefined || mapped === 0) return cp;
    return mapped === T2S_EXTRA_SENTINEL ? (t2sExtra!.get(cp) ?? cp) : mapped;
  }
  const ext = t2sExtra!.get(cp);
  return ext !== undefined ? ext : cp;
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
  if (token.length === 0) return false;
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    if (c < 97 || c > 122) return false;
  }
  return true;
}

function isAsciiPlain(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c >= 0x80 || (c >= 0x41 && c <= 0x5a)) return false;
  }
  return true;
}

function foldSingleCluster(cluster: string): string {
  const nfkc = cluster.normalize("NFKC");
  const nfkd = nfkc.normalize("NFKD");
  let out = "";
  for (let i = 0; i < nfkd.length; ) {
    const cp = nfkd.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    i += step;
    if (isCombiningMark(cp)) continue;
    if (cp >= 0x41 && cp <= 0x5a) {
      out += String.fromCharCode(cp + 32);
    } else if (cp < 0x80) {
      out += String.fromCharCode(cp);
    } else {
      const mapped = foldHanCodePoint(cp);
      if (mapped !== cp) {
        out += String.fromCodePoint(mapped);
      } else {
        out += String.fromCodePoint(cp).toLowerCase();
      }
    }
  }
  return out;
}

export function foldText(raw: string): string {
  if (!raw || isAsciiPlain(raw)) return raw;
  ensureT2S();
  let fastAsciiOrHan = true;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c < 0x80) continue;
    if (c >= CJK_START && c <= CJK_END) continue;
    fastAsciiOrHan = false;
    break;
  }
  if (fastAsciiOrHan) {
    let out = "";
    let last = 0;
    const bmp = t2sBmp!;
    const len = raw.length;
    for (let i = 0; i < len; i++) {
      const c = raw.charCodeAt(i);
      if (c >= 0x41 && c <= 0x5a) {
        if (i > last) out += raw.slice(last, i);
        out += String.fromCharCode(c + 32);
        last = i + 1;
      } else if (c >= CJK_START && c <= CJK_END) {
        const m = bmp[c - CJK_START];
        if (m !== undefined && m !== 0) {
          if (i > last) out += raw.slice(last, i);
          out += m === T2S_EXTRA_SENTINEL ? String.fromCodePoint(t2sExtra!.get(c) ?? c) : String.fromCharCode(m);
          last = i + 1;
        }
      }
    }
    if (last === 0) return raw;
    if (last < len) out += raw.slice(last);
    return out;
  }

  let out = "";
  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i)!;
    let end = i + (cp > 0xffff ? 2 : 1);
    while (end < raw.length) {
      const next = raw.codePointAt(end)!;
      if (!isCombiningMark(next)) break;
      end += next > 0xffff ? 2 : 1;
    }
    if (end - i === 1 && cp < 0x80) {
      out += cp >= 0x41 && cp <= 0x5a ? String.fromCharCode(cp + 32) : raw[i]!;
    } else if (end - i === 1 && cp >= CJK_START && cp <= CJK_END) {
      const m = t2sBmp![cp - CJK_START];
      if (m === undefined || m === 0) out += raw[i]!;
      else if (m === T2S_EXTRA_SENTINEL) out += String.fromCodePoint(t2sExtra!.get(cp) ?? cp);
      else out += String.fromCharCode(m);
    } else {
      out += foldSingleCluster(raw.slice(i, end));
    }
    i = end;
  }
  return out;
}

export function foldWithMap(raw: string): FoldedText {
  ensureT2S();
  const codes: number[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let text = "";

  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i)!;
    let end = i + (cp > 0xffff ? 2 : 1);
    while (end < raw.length) {
      const next = raw.codePointAt(end)!;
      if (!isCombiningMark(next)) break;
      end += next > 0xffff ? 2 : 1;
    }

    if (end - i === 1 && cp < 0x80) {
      const lc = cp >= 0x41 && cp <= 0x5a ? cp + 32 : cp;
      codes.push(lc);
      starts.push(i);
      ends.push(end);
      text += String.fromCharCode(lc);
    } else if (end - i === 1 && cp >= CJK_START && cp <= CJK_END) {
      const m = t2sBmp![cp - CJK_START];
      const fc = m === undefined || m === 0 ? cp : m === T2S_EXTRA_SENTINEL ? (t2sExtra!.get(cp) ?? cp) : m;
      codes.push(fc);
      starts.push(i);
      ends.push(end);
      text += fc > 0xffff ? String.fromCodePoint(fc) : String.fromCharCode(fc);
    } else {
      const piece = foldSingleCluster(raw.slice(i, end));
      for (let j = 0; j < piece.length; ) {
        const fcp = piece.codePointAt(j)!;
        codes.push(fcp);
        starts.push(i);
        ends.push(end);
        j += fcp > 0xffff ? 2 : 1;
      }
      text += piece;
    }
    i = end;
  }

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
