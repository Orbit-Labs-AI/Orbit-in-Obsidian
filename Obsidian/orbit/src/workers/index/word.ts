import type { limits, Place } from "../../contracts/search.ts";
import { hash } from "../../shared/markdown/units.ts";
import { blockKinds, type Fit, type Sheet, type Span, type WordPart } from "../../shared/search/types.ts";

const TEXT = blockKinds.indexOf("text");

export function wordsSheet(path: string, text: string, parts: readonly WordPart[]): Sheet {
  const slash = path.lastIndexOf("/");
  const title = slash < 0 ? path : path.slice(slash + 1);
  const from: number[] = [], to: number[] = [], kind: number[] = [], level: number[] = [];
  let start = 0;
  for (let at = 0; at <= text.length; at++) {
    if (at < text.length && text[at] !== "\n") continue;
    let a = start, b = at;
    while (a < b && /\s/.test(text[a]!)) a++;
    while (b > a && /\s/.test(text[b - 1]!)) b--;
    if (b > a) {
      from.push(a);
      to.push(b);
      kind.push(TEXT);
      level.push(0);
    }
    start = at + 1;
  }
  return {
    title, path, aliases: [], text, blocks: {
      from: Uint32Array.from(from), to: Uint32Array.from(to), kind: Uint8Array.from(kind), level: Uint8Array.from(level),
    },
    tags: [], properties: {}, links: [], parts,
  };
}

function clip(spans: readonly Span[], length: number): Span[] {
  const out: Span[] = [];
  for (const span of spans) {
    const from = Math.max(0, Math.min(length, span.from));
    const to = Math.max(from, Math.min(length, span.to));
    if (to >= from) out.push({ from, to });
  }
  out.sort((a, b) => a.from - b.from || a.to - b.to);
  return out;
}

function windowOf(text: string, spans: readonly Span[], bounds: typeof limits): { readonly excerpt: string; readonly marks: readonly Span[] } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const lead = text.length - text.trimStart().length;
  const marks = clip(spans.map(span => ({ from: span.from - lead, to: span.to - lead })), trimmed.length);
  if (!marks.length) return null;
  let start = 0, end = trimmed.length;
  if (trimmed.length > bounds.excerpt) {
    start = Math.max(0, marks[0]!.from - Math.floor(bounds.excerpt / 3));
    if (start > 0 && /[\udc00-\udfff]/.test(trimmed[start]!)) start--;
    const room = bounds.excerpt - (start ? 1 : 0);
    if (end > start + room) {
      end = start + room - 1;
      if (/[\udc00-\udfff]/.test(trimmed[end]!)) end--;
    }
  }
  const body = trimmed.slice(start, end);
  const excerpt = (start > 0 ? "…" : "") + body + (end < trimmed.length ? "…" : "");
  const offset = (start > 0 ? 1 : 0) - start;
  const shown: Span[] = [];
  for (const mark of marks) {
    const from = Math.max(start, mark.from) + offset;
    const to = Math.min(end, mark.to) + offset;
    if (to > from) shown.push({ from, to });
    if (shown.length >= bounds.marks) break;
  }
  return { excerpt, marks: shown };
}

function partAt(parts: readonly WordPart[], at: number, length: number) {
  let lo = 0, hi = parts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (parts[mid]!.from <= at) lo = mid + 1;
    else hi = mid;
  }
  const index = Math.max(0, lo - 1);
  const part = parts[index] ?? { from: 0, at: "text", page: null };
  const end = index + 1 < parts.length ? parts[index + 1]!.from : length;
  return { index, part, end: Math.max(part.from, end) };
}

export const wordsPlaces = (sheet: Sheet, fit: Fit, most: number, bounds: typeof limits) => {
  const version = hash(sheet.text, 10);
  const places: Place[] = [];
  if (most <= 0) return { version, places };
  if (fit.title.length) {
    const name = windowOf(sheet.title, fit.title, bounds);
    if (name) places.push({ at: null, in: "name", under: [], excerpt: name.excerpt, marks: name.marks });
    if (places.length >= most) return { version, places };
  }
  if (!fit.text.length || !sheet.text.length) return { version, places };
  const parts = sheet.parts?.length ? sheet.parts : [{ from: 0, at: "text", page: null }];
  const spans = [...fit.text].sort((a, b) => a.from - b.from || a.to - b.to);
  const grouped = new Map<number, Span[]>();
  for (const span of spans) {
    const { index, end } = partAt(parts, span.from, sheet.text.length);
    if (span.from >= end) continue;
    let bucket = grouped.get(index);
    if (!bucket) { bucket = []; grouped.set(index, bucket); }
    bucket.push(span);
  }
  for (const [index, bucket] of [...grouped.entries()].sort((a, b) => a[0] - b[0])) {
    if (places.length >= most) break;
    const part = parts[index]!;
    const end = index + 1 < parts.length ? parts[index + 1]!.from : sheet.text.length;
    const piece = sheet.text.slice(part.from, end);
    const shown = windowOf(piece, bucket.map(span => ({ from: span.from - part.from, to: span.to - part.from })), bounds);
    if (shown) places.push({ at: part.at, in: "text", under: [], excerpt: shown.excerpt, marks: shown.marks });
  }
  return { version, places };
};
