import { diffKeys } from "../../shared/diff.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { Passage } from "../../ui/index.ts";
import type { Notes } from "../../ui/host.ts";

export interface TextSpan {
  readonly from: number;
  readonly to: number;
}

export interface RestorePassage {
  readonly now: TextSpan;
  readonly then: TextSpan;
}

export function restorePassage(passage: Passage, beforeStart: number, afterStart: number): RestorePassage {
  const now = afterStart + passage.after.from;
  const then = beforeStart + passage.before.from;
  return {
    now: { from: now, to: now + passage.after.text.length },
    then: { from: then, to: then + passage.before.text.length },
  };
}

export type ChangeLocation =
  | { readonly is: "here"; readonly span: TextSpan; readonly exact: boolean }
  | {
    readonly is: "gone";
    readonly reason: "deleted-in-version" | "removed" | "replaced";
    readonly words: readonly [zh: string, en: string];
    readonly restore: RestorePassage;
  };

export type HighlightResult =
  | { readonly highlighted: true; readonly span: TextSpan; readonly exact: boolean }
  | {
    readonly highlighted: false;
    readonly reason: "deleted-in-version" | "removed" | "replaced";
    readonly words: readonly [zh: string, en: string];
    readonly restore: RestorePassage;
  };

const REASONS = {
  "deleted-in-version": [
    "这处修改是删除内容，当前笔记中已没有对应原文，可以直接恢复被删段落。",
    "This change deleted text, so there is no current passage to mark. You can bring back what was removed.",
  ],
  removed: [
    "这段文字已在后续修改中被删去，无法在当前笔记中标出，可以从这里恢复。",
    "This passage was removed in a later edit and is no longer in the note. You can bring it back from here.",
  ],
  replaced: [
    "这段文字已在后续修改中被改写，无法在当前笔记中精确标出，可以从这里恢复旧版文字。",
    "This passage was rewritten in a later edit and no longer stands in the note. You can bring back the earlier wording.",
  ],
} as const;

function splitLines(text: string): string[] {
  if (!text) return [];
  return text.match(/[^\r\n]*(?:\r\n?|\n|$)/g)!.slice(0, -1);
}

function lineOffsets(lines: readonly string[]): Int32Array {
  const out = new Int32Array(lines.length + 1);
  for (let i = 0; i < lines.length; i += 1) out[i + 1] = out[i]! + lines[i]!.length;
  return out;
}

function lineIndexAt(offsets: Int32Array, pos: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function mapLineRange(
  sourceLines: readonly string[],
  targetLines: readonly string[],
  startLine: number,
  endLine: number,
): { readonly fromLine: number; readonly toLine: number; readonly preserved: number; readonly total: number } {
  const hunks = diffKeys(sourceLines, targetLines);
  let targetStart = 0;
  let targetEnd = 0;
  let preserved = 0;
  let a = 0;
  let b = 0;
  const total = Math.max(0, endLine - startLine);

  const mapPoint = (line: number): number => {
    let curA = 0;
    let curB = 0;
    for (const h of hunks) {
      if (line <= h.a0) return curB + (line - curA);
      if (line < h.a1) return h.b0;
      curA = h.a1;
      curB = h.b1;
    }
    return curB + (line - curA);
  };

  const mapEndPoint = (line: number): number => {
    let curA = 0;
    let curB = 0;
    for (const h of hunks) {
      if (line <= h.a0) return curB + (line - curA);
      if (line <= h.a1) return h.b1;
      curA = h.a1;
      curB = h.b1;
    }
    return curB + (line - curA);
  };

  targetStart = mapPoint(startLine);
  targetEnd = Math.max(targetStart, mapEndPoint(endLine));

  for (const h of hunks) {
    const sameStart = Math.max(a, startLine);
    const sameEnd = Math.min(h.a0, endLine);
    if (sameEnd > sameStart) preserved += sameEnd - sameStart;
    a = h.a1;
    b = h.b1;
  }
  const tailStart = Math.max(a, startLine);
  const tailEnd = Math.min(sourceLines.length, endLine);
  if (tailEnd > tailStart) preserved += tailEnd - tailStart;

  return { fromLine: targetStart, toLine: targetEnd, preserved, total };
}

export function diffPassages(beforeRaw: string, afterRaw: string): readonly Passage[] {
  const before = new FileText(beforeRaw).text;
  const after = new FileText(afterRaw).text;
  if (before === after) return [];
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);
  const a = lineOffsets(beforeLines);
  const b = lineOffsets(afterLines);
  return diffKeys(beforeLines, afterLines).map(({ a0, a1, b0, b1 }) => ({
    before: { from: a[a0]!, text: before.slice(a[a0], a[a1]) },
    after: { from: b[b0]!, text: after.slice(b[b0], b[b1]) },
  }));
}

function uniqueOffset(haystack: string, needle: string): number {
  if (!needle) return -1;
  const first = haystack.indexOf(needle);
  if (first < 0) return -1;
  return haystack.indexOf(needle, first + 1) < 0 ? first : -1;
}

export function locateChangeInNow(
  beforeRaw: string,
  afterRaw: string,
  nowRaw: string,
  passage: Passage,
): ChangeLocation {
  const beforeText = new FileText(beforeRaw).text;
  const afterText = new FileText(afterRaw).text;
  const nowText = new FileText(nowRaw).text;
  const afterLines = splitLines(afterText);
  const nowLines = splitLines(nowText);
  const afterStarts = lineOffsets(afterLines);
  const nowStarts = lineOffsets(nowLines);

  if (!passage.after.text.length) {
    const anchorLine = afterLines.length ? lineIndexAt(afterStarts, Math.min(passage.after.from, afterText.length)) : 0;
    const mapped = mapLineRange(afterLines, nowLines, anchorLine, anchorLine);
    const at = nowStarts[Math.min(mapped.fromLine, nowLines.length)] ?? nowText.length;
    const thenFrom = Math.max(0, Math.min(passage.before.from, beforeText.length));
    const thenTo = Math.max(thenFrom, Math.min(passage.before.from + passage.before.text.length, beforeText.length));
    return {
      is: "gone",
      reason: "deleted-in-version",
      words: REASONS["deleted-in-version"],
      restore: { now: { from: at, to: at }, then: { from: thenFrom, to: thenTo } },
    };
  }

  const from = Math.max(0, Math.min(passage.after.from, afterText.length));
  const to = Math.max(from, Math.min(passage.after.from + passage.after.text.length, afterText.length));
  const needle = afterText.slice(from, to);

  if (afterText === nowText) {
    return { is: "here", span: { from, to }, exact: true };
  }

  const startLine = afterLines.length ? lineIndexAt(afterStarts, from) : 0;
  const endLine = afterLines.length
    ? lineIndexAt(afterStarts, Math.max(from, to - 1)) + 1
    : 0;
  const mapped = mapLineRange(afterLines, nowLines, startLine, endLine);
  const regionFrom = nowStarts[Math.min(mapped.fromLine, nowLines.length)] ?? nowText.length;
  const regionTo = nowStarts[Math.min(mapped.toLine, nowLines.length)] ?? nowText.length;
  const regionText = nowText.slice(regionFrom, regionTo);

  if (mapped.total > 0 && mapped.preserved === mapped.total) {
    const offsetInLine = from - afterStarts[startLine]!;
    const mappedFrom = Math.min(nowText.length, regionFrom + offsetInLine);
    const mappedTo = Math.min(nowText.length, mappedFrom + needle.length);
    if (nowText.slice(mappedFrom, mappedTo) === needle) {
      return { is: "here", span: { from: mappedFrom, to: mappedTo }, exact: true };
    }
  }

  const insideRegion = regionText.indexOf(needle);
  if (insideRegion >= 0) {
    return {
      is: "here",
      span: { from: regionFrom + insideRegion, to: regionFrom + insideRegion + needle.length },
      exact: true,
    };
  }

  const trimmed = needle.trim();
  if (trimmed.length >= 4) {
    const trimmedInRegion = regionText.indexOf(trimmed);
    if (trimmedInRegion >= 0) {
      return {
        is: "here",
        span: { from: regionFrom + trimmedInRegion, to: regionFrom + trimmedInRegion + trimmed.length },
        exact: true,
      };
    }
    const whole = uniqueOffset(nowText, needle);
    if (whole >= 0) return { is: "here", span: { from: whole, to: whole + needle.length }, exact: true };
    const wholeTrimmed = uniqueOffset(nowText, trimmed);
    if (wholeTrimmed >= 0) return { is: "here", span: { from: wholeTrimmed, to: wholeTrimmed + trimmed.length }, exact: true };
  }

  if (mapped.preserved > 0 && regionTo > regionFrom) {
    return { is: "here", span: { from: regionFrom, to: regionTo }, exact: false };
  }

  const reason = regionTo > regionFrom ? "replaced" : "removed";
  return {
    is: "gone",
    reason,
    words: REASONS[reason],
    restore: {
      now: { from: regionFrom, to: regionTo },
      then: { from, to },
    },
  };
}

export async function highlightChange(
  notes: Pick<Notes, "show">,
  path: string,
  nowRaw: string,
  location: ChangeLocation,
): Promise<HighlightResult> {
  if (location.is === "gone") {
    return {
      highlighted: false,
      reason: location.reason,
      words: location.words,
      restore: location.restore,
    };
  }
  const normalizedNow = new FileText(nowRaw).text;
  await notes.show(path, { span: location.span }, { current: text => new FileText(text).text === normalizedNow });
  return { highlighted: true, span: location.span, exact: location.exact };
}
