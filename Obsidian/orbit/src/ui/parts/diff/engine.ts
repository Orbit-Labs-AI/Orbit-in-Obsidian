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

const offsets = (list: readonly string[]) => {
  const out = new Int32Array(list.length + 1);
  for (let i = 0; i < list.length; i += 1) out[i + 1] = out[i]! + list[i]!.length;
  return out;
};

export function wordRanges(before: string, after: string, maxEdits = 200): { readonly removed: readonly WordRange[]; readonly added: readonly WordRange[] } {
  if (before === after) return { removed: [], added: [] };
  const left = tokenizeWords(before), right = tokenizeWords(after);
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

export type LineEnding = "windows" | "unix" | "classic" | "none";
export type LineView = { readonly text: string; readonly ending: LineEnding | null };

/** What one line shows: its text with changed spaces made visible, and an ending named only where nothing but the ending differs. */
export function lineView(raw: string | undefined, other: string | undefined): LineView {
  if (raw === undefined) return { text: "", ending: null };
  const text = raw.replace(/[\r\n]+$/, ""), ending = raw.slice(text.length);
  const peer = other?.replace(/[\r\n]+$/, "");
  const spaces = text !== peer && text.replace(/\s/g, "") === (peer ?? "").replace(/\s/g, "");
  const shown = spaces ? text.replace(/ /g, "·").replace(/\t/g, "⇥") : text;
  if (other === undefined || text !== peer) return { text: shown, ending: null };
  if (ending === other.slice(peer!.length)) return { text: shown, ending: null };
  return { text: shown, ending: ending === "\r\n" ? "windows" : ending === "\n" ? "unix" : ending === "\r" ? "classic" : "none" };
}

type Span = { readonly from: number; readonly text: string };
export type Passage = { readonly before: Span; readonly after: Span };
export type Decision = { readonly passage: Passage; readonly choice: "before" | "after" };
type Change = DiffHunk & { readonly passage: Passage };

export function computeDiff(before: string, after: string) {
  const identical = before === after;
  const beforeLines = lines(before), afterLines = identical ? beforeLines : lines(after);
  const a = offsets(beforeLines), b = identical ? a : offsets(afterLines);
  let additions = 0, deletions = 0;
  const hunks: Change[] = identical ? [] : diffKeys(beforeLines, afterLines).map(({ a0, a1, b0, b1 }) => {
    additions += b1 - b0;
    deletions += a1 - a0;
    const passage = {
      before: { from: a[a0]!, text: before.slice(a[a0], a[a1]) },
      after: { from: b[b0]!, text: after.slice(b[b0], b[b1]) },
    };
    return { a0, a1, b0, b1, passage };
  });
  const at = new Map(hunks.map(({ passage }) => [passage.before.from, passage]));
  const current = (passage: Passage) => {
    const here = at.get(passage.before.from);
    return here && here.after.from === passage.after.from && here.before.text === passage.before.text && here.after.text === passage.after.text ? here : undefined;
  };
  return { identical, beforeLines, afterLines, hunks, additions, deletions, current };
}

export function applyDecisions(before: string, after: string, decisions: readonly Decision[]): string {
  const { hunks, current } = computeDiff(before, after);
  const selected = new Map(decisions.map(({ passage, choice }) => [current(passage), choice]));
  const parts: string[] = [];
  let start = 0;
  for (const { passage } of hunks) {
    if (selected.get(passage) !== "after") continue;
    const { from, text } = passage.before;
    parts.push(before.slice(start, from), passage.after.text);
    start = from + text.length;
  }
  return parts.join("") + before.slice(start);
}

type Row =
  | { kind: "folded"; key: string; count: number }
  | { kind: "line"; key: string; a: number; b: number; change?: Change };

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
