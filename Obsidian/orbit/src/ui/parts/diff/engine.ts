import { diffKeys, type DiffHunk } from "../../../shared/diff.ts";

export type WordRange = readonly [start: number, end: number];
const EMOJI_PART = "\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?";
const WORD_RE = new RegExp([
  "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]\\p{M}*",
  "(?:(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}])[\\p{L}\\p{N}_\\p{M}])+",
  "\\s+",
  `${EMOJI_PART}(?:\\u200D${EMOJI_PART})*`,
  "[^\\s\\p{L}\\p{N}_\\p{M}]\\p{M}*",
].join("|"), "gu");

export function tokenizeWords(text: string): readonly string[] {
  return text.match(WORD_RE) ?? [];
}

export function wordRanges(before: string, after: string, maxEdits = 200): { readonly removed: readonly WordRange[]; readonly added: readonly WordRange[] } {
  if (before === after) return { removed: [], added: [] };
  const left = tokenizeWords(before), right = tokenizeWords(after);
  const offsets = (list: readonly string[]) => {
    const out = new Int32Array(list.length + 1);
    for (let i = 0; i < list.length; i += 1) out[i + 1] = out[i]! + list[i]!.length;
    return out;
  };
  const sa = offsets(left), sb = offsets(right);
  const removed: WordRange[] = [], added: WordRange[] = [];
  const push = (target: WordRange[], starts: Int32Array, toks: readonly string[], from: number, to: number) => {
    while (from < to && !toks[from]!.trim()) from += 1;
    while (to > from && !toks[to - 1]!.trim()) to -= 1;
    if (to > from) target.push([starts[from]!, starts[to]!]);
  };
  for (const h of diffKeys(left, right, maxEdits)) {
    push(removed, sa, left, h.a0, h.a1);
    push(added, sb, right, h.b0, h.b1);
  }
  return { removed, added };
}

const lines = (text: string) => text.match(/[^\r\n]*(?:\r\n?|\n|$)/g)!.slice(0, -1);

export function computeDiff(before: string, after: string) {
  const identical = before === after;
  const beforeLines = lines(before), afterLines = identical ? beforeLines : lines(after);
  const hunks = identical ? [] : diffKeys(beforeLines, afterLines);
  let additions = 0, deletions = 0;
  for (const { a0, a1, b0, b1 } of hunks) {
    additions += b1 - b0;
    deletions += a1 - a0;
  }
  return { identical, beforeLines, afterLines, hunks, additions, deletions };
}

type Row =
  | { kind: "folded"; key: string; count: number }
  | { kind: "line"; key: string; a: number; b: number; change?: DiffHunk };

export function rowsOf(diff: ReturnType<typeof computeDiff>, open: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  let a = 0, b = 0;
  const context = (to: number, tail: number) => {
    const start = a + (a ? 3 : 0), end = to - tail;
    while (a < to) {
      if (a === start && end - start > 4) {
        const key = "gap:" + a;
        rows.push({ kind: "folded", key, count: end - start });
        if (!open.has(key)) { b += end - a; a = end; continue; }
      }
      rows.push({ kind: "line", key: "same:" + a, a: a++, b: b++ });
    }
  };
  for (const change of diff.hunks) {
    const { a0, a1, b0, b1 } = change;
    context(a0, 3);
    for (let i = 0; i < Math.max(a1 - a0, b1 - b0); i++) {
      rows.push({ kind: "line", key: "edit:" + a0 + ":" + i, a: a0 + i < a1 ? a0 + i : -1, b: b0 + i < b1 ? b0 + i : -1, change });
    }
    a = a1;
    b = b1;
  }
  if (!diff.identical) context(diff.beforeLines.length, 0);
  return rows;
}
