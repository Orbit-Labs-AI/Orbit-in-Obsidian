import type { Place } from "../../contracts/search.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { nameOf } from "../../shared/markdown/place.ts";
import { FileText, splitsCharacter, type RawOffset } from "../../shared/markdown/text.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";
import { hash, isUnit, unitsOf } from "../../shared/markdown/units.ts";
import type { Fit, PlacesOf, Sheet, Span } from "../../shared/search/types.ts";

const MAX_EXCERPT = 400;
const MAX_MARKS = 40;
const MAX_TITLE = 300;
const MAX_UNDER = 6;
const CELL_SEP = " · ";

function isRawOffset(value: unknown): value is RawOffset {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function textOffset(fileText: FileText, at: number): number {
  const raw: unknown = at;
  if (!isRawOffset(raw)) throw new RangeError(`Offset ${at} is not a raw file offset.`);
  return fileText.toText(raw);
}

interface MappedSegment {
  readonly srcFrom: number;
  readonly srcTo: number;
  readonly plainFrom: number;
  readonly plainTo: number;
}

interface PlainBlock {
  readonly plain: string;
  readonly segments: readonly MappedSegment[];
}

function mergeSpans(spans: readonly Span[], limit: number, maxMarks = MAX_MARKS): Span[] {
  if (!spans.length) return [];
  const clipped: Span[] = [];
  for (const span of spans) {
    const from = Math.max(0, Math.min(limit, span.from));
    const to = Math.max(0, Math.min(limit, span.to));
    if (to > from) clipped.push({ from, to });
  }
  if (!clipped.length) return [];
  clipped.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: Span[] = [clipped[0]!];
  for (let i = 1; i < clipped.length; i++) {
    const prev = merged[merged.length - 1]!;
    const cur = clipped[i]!;
    if (cur.from <= prev.to) {
      merged[merged.length - 1] = { from: prev.from, to: Math.max(prev.to, cur.to) };
    } else {
      if (merged.length >= maxMarks) break;
      merged.push(cur);
    }
  }
  return merged;
}

function windowPlain(plain: string, marks: readonly Span[]): { readonly excerpt: string; readonly marks: readonly Span[]; readonly coveredUntil: number } {
  const trimmedStart = plain.length - plain.trimStart().length;
  const trimmed = plain.trim();
  const shifted = marks.map(m => ({ from: m.from - trimmedStart, to: m.to - trimmedStart }));
  if (trimmed.length <= MAX_EXCERPT) {
    return { excerpt: trimmed, marks: mergeSpans(shifted, trimmed.length), coveredUntil: plain.length };
  }

  const normalized = mergeSpans(shifted, trimmed.length, trimmed.length);
  const anchor = normalized[0] ?? { from: 0, to: 0 };
  let start = Math.max(0, anchor.from - Math.floor(MAX_EXCERPT / 3));
  const hasLead = start > 0;
  if (hasLead) {
    const space = trimmed.indexOf(" ", start);
    if (space > start && space - start <= 20 && space < anchor.from) start = space + 1;
    while (start < anchor.from && splitsCharacter(trimmed, start)) start++;
    while (start > 0 && splitsCharacter(trimmed, start)) start--;
  }

  const leadWidth = hasLead ? 1 : 0;
  let end = Math.min(trimmed.length, start + MAX_EXCERPT - leadWidth);
  const hasTrail = end < trimmed.length;
  if (hasTrail) {
    end = Math.min(trimmed.length, start + MAX_EXCERPT - leadWidth - 1);
    const space = trimmed.lastIndexOf(" ", end);
    if (space > start && end - space <= 20 && space >= Math.min(anchor.to, end)) end = space;
    while (end > start && splitsCharacter(trimmed, end)) end--;
  }
  if (!hasTrail && end - start > MAX_EXCERPT - leadWidth) {
    end = start + MAX_EXCERPT - leadWidth;
    while (end > start && splitsCharacter(trimmed, end)) end--;
  }

  const body = trimmed.slice(start, end);
  const excerpt = (hasLead ? "…" : "") + body + (hasTrail ? "…" : "");
  const offset = leadWidth - start;
  const maxEnd = leadWidth + body.length;
  const out: Span[] = [];
  for (const m of normalized) {
    const from = Math.max(leadWidth, Math.min(maxEnd, m.from + offset));
    const to = Math.max(leadWidth, Math.min(maxEnd, m.to + offset));
    if (to > from) {
      out.push({ from, to });
      if (out.length >= MAX_MARKS) break;
    }
  }
  return { excerpt, marks: out, coveredUntil: trimmedStart + end };
}

function buildPlain(text: string, pieces: readonly ({ readonly src: Span } | { readonly sep: string })[]): PlainBlock {
  let plain = "";
  const segments: MappedSegment[] = [];
  let lastSrcTo = -1;

  for (const piece of pieces) {
    if ("sep" in piece) {
      if (plain.length > 0 && !plain.endsWith(piece.sep)) plain += piece.sep;
      lastSrcTo = -1;
      continue;
    }
    const { from, to } = piece.src;
    if (to <= from) continue;
    if (lastSrcTo >= 0 && from > lastSrcTo) {
      const gap = text.slice(lastSrcTo, from);
      if (gap.includes("\n") && plain.length > 0 && !plain.endsWith(" ")) plain += " ";
    }
    const plainFrom = plain.length;
    const chunk = text.slice(from, to).replace(/[\n\t]/g, " ");
    plain += chunk;
    segments.push({ srcFrom: from, srcTo: to, plainFrom, plainTo: plain.length });
    lastSrcTo = to;
  }
  return { plain, segments };
}

function plainOfUnit(tree: MarkdownTree, unit: Block): PlainBlock {
  const { text } = tree;
  const loc = tree.locate(unit);
  const pieces: ({ readonly src: Span } | { readonly sep: string })[] = [];

  if (unit.kind === "row") {
    for (const cell of unit.children) {
      const shown = tree.shown(cell);
      const trimmed: Span[] = [];
      for (const s of shown) trimmed.push({ from: s.from, to: s.to });
      while (trimmed.length) {
        const first = trimmed[0]!;
        let from = first.from;
        while (from < first.to && /[ \t]/.test(text[from]!)) from++;
        if (from < first.to) { trimmed[0] = { from, to: first.to }; break; }
        trimmed.shift();
      }
      while (trimmed.length) {
        const last = trimmed[trimmed.length - 1]!;
        let to = last.to;
        while (to > last.from && /[ \t]/.test(text[to - 1]!)) to--;
        if (to > last.from) { trimmed[trimmed.length - 1] = { from: last.from, to }; break; }
        trimmed.pop();
      }
      if (!trimmed.length) continue;
      if (pieces.length) pieces.push({ sep: CELL_SEP });
      for (const s of trimmed) pieces.push({ src: s });
    }
  } else if (unit.kind === "item" || unit.kind === "footnote") {
    const lead = unit.children[0];
    if (lead?.kind === "paragraph") {
      for (const s of tree.shown(lead)) pieces.push({ src: s });
    } else {
      pieces.push({ src: { from: loc.own.from, to: loc.own.to } });
    }
  } else if (unit.kind === "code") {
    if (unit.fence) {
      const nl = text.indexOf("\n", loc.from);
      const start = nl >= 0 && nl < loc.to ? nl + 1 : loc.from;
      let end = loc.to;
      if (unit.closed) {
        const lastNl = text.lastIndexOf("\n", loc.to - 1);
        if (lastNl >= start) end = lastNl;
      }
      if (end > start) pieces.push({ src: { from: start, to: end } });
      else pieces.push({ src: { from: loc.from, to: loc.to } });
    } else {
      for (const s of tree.shown(unit)) pieces.push({ src: s });
    }
  } else if (unit.kind === "properties" && tree.properties) {
    pieces.push({ src: { from: tree.properties.body.from, to: tree.properties.body.to } });
  } else {
    const shown = tree.shown(unit);
    if (shown.length) {
      for (const s of shown) pieces.push({ src: s });
    } else {
      pieces.push({ src: { from: loc.own.from, to: loc.own.to } });
    }
  }

  return buildPlain(text, pieces);
}

function inlineHolders(unit: Block): readonly Block[] {
  if (unit.kind === "row") return unit.children;
  if ((unit.kind === "item" || unit.kind === "footnote") && unit.children[0]?.kind === "paragraph") {
    return [unit.children[0]];
  }
  if (unit.kind === "paragraph" || unit.kind === "heading" || unit.kind === "callout") return [unit];
  return [];
}

function mapSpanToPlain(span: Span, segments: readonly MappedSegment[]): Span | null {
  let plainFrom = Infinity;
  let plainTo = -1;
  for (const seg of segments) {
    if (seg.srcTo <= span.from) continue;
    if (seg.srcFrom >= span.to) break;
    const from = seg.plainFrom + Math.max(span.from, seg.srcFrom) - seg.srcFrom;
    const to = seg.plainFrom + Math.min(span.to, seg.srcTo) - seg.srcFrom;
    if (from < plainFrom) plainFrom = from;
    if (to > plainTo) plainTo = to;
  }
  return plainTo > plainFrom ? { from: plainFrom, to: plainTo } : null;
}

function mapUnitSpans(tree: MarkdownTree, unit: Block, plainBlock: PlainBlock, spans: readonly Span[]): { readonly plain: string; readonly marks: Span[] } {
  const marks: Span[] = [];
  const holders = inlineHolders(unit);

  for (const span of spans) {
    const direct = mapSpanToPlain(span, plainBlock.segments);
    if (direct) {
      marks.push(direct);
      continue;
    }
    let resolved: Span | null = null;
    for (const holder of holders) {
      for (const token of tree.inline(holder)) {
        if (token.to <= span.from) continue;
        if (token.from >= span.to) break;
        const mapped = mapSpanToPlain({ from: token.from, to: token.to }, plainBlock.segments);
        if (mapped) {
          resolved = mapped;
          break;
        }
      }
      if (resolved) break;
    }
    if (resolved) marks.push(resolved);
  }

  if (marks.length > 0 || !spans.length) return { plain: plainBlock.plain, marks };

  const loc = tree.locate(unit);
  const raw = buildPlain(tree.text, [{ src: { from: loc.own.from, to: loc.own.to } }]);
  const rawMarks: Span[] = [];
  for (const span of spans) {
    const mapped = mapSpanToPlain(span, raw.segments);
    if (mapped) rawMarks.push(mapped);
  }
  return { plain: raw.plain, marks: rawMarks };
}

function placeKindOf(unit: Block): Place["in"] {
  if (unit.kind === "heading") return "heading";
  if (unit.kind === "row") return "table";
  return "text";
}

function buildUnderMap(tree: MarkdownTree): Map<Block, readonly string[]> {
  const under = new Map<Block, readonly string[]>();
  const stack: { readonly level: number; readonly title: string }[] = [];
  for (const block of tree.blocks()) {
    if (block.kind === "heading") {
      while (stack.length && stack[stack.length - 1]!.level >= block.level) stack.pop();
      under.set(block, stack.slice(0, MAX_UNDER).map(h => h.title));
      const cleanTitle = tree.plainText(block).replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
      if (cleanTitle) stack.push({ level: block.level, title: cleanTitle });
    } else if (isUnit(tree, block)) {
      under.set(block, stack.slice(0, MAX_UNDER).map(h => h.title));
    }
  }
  return under;
}

interface UnitEntry {
  readonly block: Block;
  readonly from: number;
  readonly to: number;
}

function unitForSpan(entries: readonly UnitEntry[], span: Span): Block | null {
  let containing: Block | null = null;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.from <= span.from && span.from < entry.to) containing = entry.block;
    else if (entry.from > span.from) break;
  }
  if (containing) return containing;

  let overlapping: Block | null = null;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.to > span.from && entry.from < span.to) overlapping = entry.block;
    else if (entry.from >= span.to) break;
  }
  if (overlapping) return overlapping;

  let preceding: Block | null = null;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.from <= span.from) preceding = entry.block;
    else break;
  }
  return preceding ?? entries[0]?.block ?? null;
}

export const placesOf: PlacesOf = (sheet, fit, most) => {
  const needsNormalize = sheet.text.startsWith("\uFEFF") || sheet.text.includes("\r");
  const fileText = needsNormalize ? new FileText(sheet.text) : null;
  const text = fileText ? fileText.text : sheet.text;
  const version = hash(text, 10);

  if (most <= 0) return { version, places: [] };

  const places: Place[] = [];

  if (fit.title.length > 0) {
    const shown = windowPlain(sheet.title, fit.title);
    places.push({ at: null, in: "name", under: [], excerpt: shown.excerpt, marks: shown.marks });
    if (places.length >= most) return { version, places };
  }

  if (!fit.text.length || !text.length) return { version, places };

  const textSpans: Span[] = (fileText
    ? fit.text.map(s => {
        const clampedFrom = Math.max(0, Math.min(sheet.text.length, s.from));
        const clampedTo = Math.max(clampedFrom, Math.min(sheet.text.length, s.to));
        return {
          from: textOffset(fileText, clampedFrom),
          to: textOffset(fileText, clampedTo),
        };
      })
    : [...fit.text]).sort((a, b) => a.from - b.from || a.to - b.to);

  const tree = parse(text);
  const allUnits = unitsOf(tree).all;
  if (!allUnits.length) return { version, places };

  const unitEntries: UnitEntry[] = allUnits.map(unit => {
    const loc = tree.locate(unit.block);
    return { block: unit.block, from: loc.from, to: loc.to };
  });
  const underMap = buildUnderMap(tree);

  const grouped: { readonly unit: Block; readonly spans: Span[] }[] = [];
  const byUnit = new Map<Block, Span[]>();
  for (const span of textSpans) {
    const unit = unitForSpan(unitEntries, span);
    if (!unit) continue;
    let bucket = byUnit.get(unit);
    if (!bucket) {
      bucket = [];
      byUnit.set(unit, bucket);
      grouped.push({ unit, spans: bucket });
    }
    bucket.push(span);
  }

  for (const { unit, spans } of grouped) {
    if (places.length >= most) break;
    const plainBlock = plainOfUnit(tree, unit);
    const { plain, marks } = mapUnitSpans(tree, unit, plainBlock, spans);
    const merged = mergeSpans(marks, plain.length, plain.length);
    const at = nameOf(tree, unit);
    const kind = placeKindOf(unit);
    const under = underMap.get(unit) ?? [];

    if (plain.length <= MAX_EXCERPT || merged.length <= 1) {
      const shown = windowPlain(plain, merged);
      places.push({ at, in: kind, under, excerpt: shown.excerpt, marks: shown.marks });
      continue;
    }

    let idx = 0;
    while (idx < merged.length && places.length < most) {
      const shown = windowPlain(plain, merged.slice(idx));
      places.push({ at, in: kind, under, excerpt: shown.excerpt, marks: shown.marks });
      let next = idx + 1;
      while (next < merged.length && merged[next]!.to <= shown.coveredUntil) next++;
      idx = next;
    }
  }

  return { version, places };
};
