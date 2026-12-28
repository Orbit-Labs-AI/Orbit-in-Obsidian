import type { Language, Words } from "../../words.ts";
import { inLanguage } from "../../words.ts";

export type HighlightRange = { readonly start: number; readonly end: number };

export type MatchResult = {
  readonly matched: boolean;
  readonly field: "label" | "summary" | "keyword" | "symptom";
  readonly ranges: readonly HighlightRange[];
  readonly symptomText?: Words | undefined;
};

export type SearchCandidate = {
  readonly id: string;
  readonly pageId: string;
  readonly label: Words;
  readonly summary?: Words | undefined;
  readonly keywords?: readonly string[] | undefined;
  readonly symptoms?: readonly Words[] | undefined;
};

export function findHighlightRanges(text: string, query: string): readonly HighlightRange[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hay = text.toLowerCase();
  const direct = hay.indexOf(needle);
  if (direct >= 0) return [{ start: direct, end: direct + needle.length }];

  const tokens = needle.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const spans: HighlightRange[] = [];
    for (const token of tokens) {
      const at = hay.indexOf(token);
      if (at < 0) return [];
      spans.push({ start: at, end: at + token.length });
    }
    spans.sort((a, b) => a.start - b.start);
    const merged: HighlightRange[] = [];
    for (const span of spans) {
      const prev = merged.at(-1);
      if (prev && span.start <= prev.end) merged[merged.length - 1] = { start: prev.start, end: Math.max(prev.end, span.end) };
      else merged.push(span);
    }
    return merged;
  }
  return [];
}

export function matchCandidate(candidate: SearchCandidate, query: string, language: Language): MatchResult {
  const trimmed = query.trim();
  if (!trimmed) return { matched: true, field: "label", ranges: [] };
  const needle = trimmed.toLowerCase();
  const tokens = needle.split(/\s+/).filter(Boolean);

  const labelText = inLanguage(candidate.label, language);
  const labelRanges = findHighlightRanges(labelText, trimmed);
  if (labelRanges.length > 0) return { matched: true, field: "label", ranges: labelRanges };

  const otherLang: Language = language === "zh" ? "en" : "zh";
  if (findHighlightRanges(inLanguage(candidate.label, otherLang), trimmed).length > 0) {
    return { matched: true, field: "keyword", ranges: [] };
  }

  if (candidate.summary) {
    const summaryText = inLanguage(candidate.summary, language);
    const summaryRanges = findHighlightRanges(summaryText, trimmed);
    if (summaryRanges.length > 0) return { matched: true, field: "summary", ranges: summaryRanges };
    if (findHighlightRanges(inLanguage(candidate.summary, otherLang), trimmed).length > 0) {
      return { matched: true, field: "keyword", ranges: [] };
    }
  }

  if (candidate.symptoms) {
    for (const symptom of candidate.symptoms) {
      const zh = symptom[0].toLowerCase();
      const en = symptom[1].toLowerCase();
      if (zh.includes(needle) || en.includes(needle) || tokens.every(tok => zh.includes(tok) || en.includes(tok))) {
        return { matched: true, field: "symptom", ranges: [], symptomText: symptom };
      }
    }
  }

  if (candidate.keywords) {
    const joined = candidate.keywords.join(" ").toLowerCase();
    if (joined.includes(needle) || tokens.every(tok => joined.includes(tok))) {
      return { matched: true, field: "keyword", ranges: [] };
    }
  }

  return { matched: false, field: "label", ranges: [] };
}

export function splitHighlight(text: string, ranges: readonly HighlightRange[]): readonly { readonly text: string; readonly mark: boolean }[] {
  if (!ranges.length) return [{ text, mark: false }];
  const parts: { readonly text: string; readonly mark: boolean }[] = [];
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(cursor, Math.min(text.length, range.start));
    const end = Math.max(start, Math.min(text.length, range.end));
    if (start > cursor) parts.push({ text: text.slice(cursor, start), mark: false });
    if (end > start) parts.push({ text: text.slice(start, end), mark: true });
    cursor = end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), mark: false });
  return parts;
}
