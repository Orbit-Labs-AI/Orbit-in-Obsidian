import { blockKinds, type Fit, type Sheet, type Span } from "../../shared/search/types.ts";

const TIER_NAME = 3_000_000;
const TIER_HEADING = 2_000_000;
const TIER_TEXT = 1_000_000;
const KIND_HEADING = blockKinds.indexOf("heading");
const MAX_PROX_SPANS = 256;

function blockIndexOf(sheet: Sheet, offset: number): number {
  const { from } = sheet.blocks;
  let lo = 0;
  let hi = from.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (from[mid]! <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function coveredChars(spans: readonly Span[], maxLen: number): number {
  if (!spans.length || maxLen <= 0) return 0;
  const sorted = spans.length === 1 ? spans : spans.slice().sort((a, b) => a.from - b.from || a.to - b.to);
  let total = 0;
  let curFrom = -1;
  let curTo = -1;
  for (const span of sorted) {
    const from = Math.max(0, Math.min(maxLen, span.from));
    const to = Math.max(from, Math.min(maxLen, span.to));
    if (to <= from) continue;
    if (from > curTo) {
      if (curTo > curFrom) total += curTo - curFrom;
      curFrom = from;
      curTo = to;
    } else if (to > curTo) {
      curTo = to;
    }
  }
  if (curTo > curFrom) total += curTo - curFrom;
  return total;
}

function bodyMetrics(sheet: Sheet, spans: readonly Span[]): number {
  const { text } = sheet;
  const terms = new Set<string>();
  let ordered = spans;
  for (let i = 1; i < spans.length; i++) {
    if (spans[i]!.from < spans[i - 1]!.from) {
      ordered = spans.slice().sort((a, b) => a.from - b.from || a.to - b.to);
      break;
    }
  }
  const capped = ordered.length > MAX_PROX_SPANS ? ordered.slice(0, MAX_PROX_SPANS) : ordered;
  const labels: string[] = [];

  for (const span of capped) {
    const label = text.slice(span.from, span.to).normalize("NFC").toLowerCase();
    labels.push(label);
    if (terms.size < 20) terms.add(label);
  }
  for (let i = capped.length; i < spans.length && terms.size < 20; i++) {
    const span = spans[i]!;
    terms.add(text.slice(span.from, span.to).normalize("NFC").toLowerCase());
  }

  const distinct = Math.min(20, terms.size);
  let proximity = 0;

  if (capped.length >= 2) {
    let minGap = Infinity;
    let sameBlock = false;
    const wantDistinct = distinct >= 2;

    for (let i = 0; i < capped.length - 1; i++) {
      const a = capped[i]!;
      const labelA = labels[i]!;
      for (let j = i + 1; j < capped.length; j++) {
        const b = capped[j]!;
        if (wantDistinct && labels[j] === labelA) continue;
        const gap = Math.max(0, b.from - a.to);
        if (gap < minGap) {
          minGap = gap;
          const bi = blockIndexOf(sheet, a.from);
          sameBlock = bi >= 0 && bi === blockIndexOf(sheet, b.from);
        } else if (gap === minGap && !sameBlock) {
          const bi = blockIndexOf(sheet, a.from);
          if (bi >= 0 && bi === blockIndexOf(sheet, b.from)) sameBlock = true;
        }
        break;
      }
    }

    if (Number.isFinite(minGap)) {
      proximity = Math.round(50_000 / (1 + minGap / 20)) + (sameBlock ? 10_000 : 0);
    }
  }

  const countBonus = Math.min(30_000, Math.round(Math.log2(1 + spans.length) * 4_000));
  return distinct * 35_000 + proximity + countBonus;
}

/** What is found by its words stands first, and among those the nearer in meaning goes ahead a little; what only means the same comes after them, the nearest first. */
export const withNearness = (score: number, nearness: number): number => Math.round(score > 0 ? score + nearness * 100_000 : nearness * 900_000);

export function scoreOf(sheet: Sheet, fit: Fit): number {
  const hasTitle = fit.title.length > 0;
  let headingSpans: Span[] | null = null;

  if (fit.text.length > 0 && sheet.blocks.from.length > 0) {
    for (const span of fit.text) {
      const idx = blockIndexOf(sheet, span.from);
      if (idx >= 0 && sheet.blocks.kind[idx] === KIND_HEADING) {
        if (!headingSpans) headingSpans = [];
        headingSpans.push(span);
      }
    }
  }

  if (hasTitle) {
    const titleLen = Math.max(1, sheet.title.length);
    const covered = coveredChars(fit.title, sheet.title.length);
    const exactBonus = covered === sheet.title.length && fit.title.length === 1 ? 300_000 : 0;
    const prefixBonus = fit.title[0]!.from === 0 ? 80_000 : 0;
    const coverageBonus = Math.round((covered / titleLen) * 150_000);
    const bodyBonus = headingSpans ? 40_000 : fit.text.length > 0 ? 20_000 : 0;
    const extra = fit.text.length > 0 ? Math.round(bodyMetrics(sheet, fit.text) / 5) : 0;
    return TIER_NAME + exactBonus + prefixBonus + coverageBonus + bodyBonus + Math.min(200_000, extra);
  }

  if (headingSpans) {
    return TIER_HEADING + bodyMetrics(sheet, headingSpans);
  }

  if (fit.text.length > 0) {
    return TIER_TEXT + bodyMetrics(sheet, fit.text);
  }

  return 0;
}
