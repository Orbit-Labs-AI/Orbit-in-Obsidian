import { ChangeSet, Text, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { EMPTY_PICKS, partitionPicks, type PickState } from "./picks.ts";
import type { Picked } from "./types.ts";

export interface TextHunk {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

interface Token {
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

const MAX_LCS_CELLS = 200_000;
const WORD_DIFF_MAX_LEN = 20_000;

function trimSpan(before: string, after: string, baseFrom: number): TextHunk | null {
  let head = 0;
  let tail = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  while (
    tail < before.length - head
    && tail < after.length - head
    && before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail++;
  }
  const from = baseFrom + head;
  const to = baseFrom + before.length - tail;
  const insert = after.slice(head, after.length - tail);
  if (from === to && insert.length === 0) return null;
  return { from, to, insert };
}

function tokenize(text: string, offset: number, pattern: RegExp): readonly Token[] {
  const tokens: Token[] = [];
  pattern.lastIndex = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const piece = match[0];
    if (!piece.length) break;
    tokens.push({ text: piece, from: offset + match.index, to: offset + match.index + piece.length });
  }
  return tokens;
}

function lcsHunks(before: readonly Token[], after: readonly Token[], beforeStart: number, beforeEnd: number): readonly TextHunk[] {
  const rows = before.length;
  const cols = after.length;
  const stride = cols + 1;
  const dp = new Int32Array((rows + 1) * stride);
  for (let i = rows - 1; i >= 0; i--) {
    const a = before[i]!.text;
    const rowOff = i * stride;
    const nextOff = (i + 1) * stride;
    for (let j = cols - 1; j >= 0; j--) {
      if (a === after[j]!.text) {
        dp[rowOff + j] = dp[nextOff + j + 1]! + 1;
      } else {
        const down = dp[nextOff + j]!;
        const right = dp[rowOff + j + 1]!;
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }

  const hunks: TextHunk[] = [];
  let i = 0;
  let j = 0;
  let pendingFrom = -1;
  let pendingTo = -1;
  let pendingBefore = "";
  let pendingAfter = "";

  const flush = (): void => {
    if (pendingFrom < 0) return;
    const hunk = trimSpan(pendingBefore, pendingAfter, pendingFrom);
    if (hunk) hunks.push(hunk);
    pendingFrom = -1;
    pendingTo = -1;
    pendingBefore = "";
    pendingAfter = "";
  };

  while (i < rows || j < cols) {
    if (i < rows && j < cols && before[i]!.text === after[j]!.text) {
      flush();
      i++;
      j++;
      continue;
    }
    const down = i < rows ? dp[(i + 1) * stride + j]! : -1;
    const right = j < cols ? dp[i * stride + j + 1]! : -1;
    if (i < rows && (j >= cols || down >= right)) {
      const tok = before[i]!;
      if (pendingFrom < 0) pendingFrom = tok.from;
      pendingTo = tok.to;
      pendingBefore += tok.text;
      i++;
    } else {
      const tok = after[j]!;
      if (pendingFrom < 0) {
        const anchor = i < rows ? before[i]!.from : beforeEnd;
        pendingFrom = anchor;
        pendingTo = anchor;
      }
      pendingAfter += tok.text;
      j++;
    }
  }
  if (pendingFrom >= 0 && pendingTo >= beforeStart) flush();
  return hunks;
}

export function diffHunks(before: string, after: string): readonly TextHunk[] {
  if (before === after) return [];
  const outer = trimSpan(before, after, 0);
  if (!outer) return [];
  const midBefore = before.slice(outer.from, outer.to);
  const midAfter = outer.insert;
  if (!midBefore.length || !midAfter.length) return [outer];

  const tryMode = (pattern: RegExp): readonly TextHunk[] | null => {
    const a = tokenize(midBefore, outer.from, pattern);
    const b = tokenize(midAfter, 0, pattern);
    if (a.length * b.length > MAX_LCS_CELLS) return null;
    return lcsHunks(a, b, outer.from, outer.to);
  };

  if (midBefore.length + midAfter.length <= WORD_DIFF_MAX_LEN) {
    const wordResult = tryMode(/\s+|[^\s]+/g);
    if (wordResult) return wordResult;
  }
  const lineResult = tryMode(/[^\n]*\n|[^\n]+/g);
  if (lineResult) return lineResult;
  return [outer];
}

export function bring(view: EditorView, text: string, spec: TransactionSpec): void {
  const hunks = diffHunks(view.state.doc.toString(), text);
  view.dispatch({ ...(hunks.length ? { changes: hunks } : {}), ...spec });
}

export function remapAllPicks(
  before: string,
  after: string,
  picks: readonly Picked[],
  forced?: ReadonlySet<string>,
): PickState {
  if (!picks.length) return EMPTY_PICKS;
  const afterDoc = Text.of(after.split("\n"));
  if (before === after) return partitionPicks(afterDoc, picks, forced);
  const hunks = diffHunks(before, after);
  if (!hunks.length) return partitionPicks(afterDoc, picks, forced);
  const changes = ChangeSet.of(hunks, before.length);
  const intact: Picked[] = [];
  for (const pick of picks) {
    const mutated = hunks.some(
      hunk =>
        (hunk.from < hunk.to && hunk.to > pick.from && hunk.from < pick.to)
        || (hunk.from === hunk.to && hunk.from > pick.from && hunk.from < pick.to),
    );
    if (mutated) continue;
    const from = changes.mapPos(pick.from, 1);
    const to = changes.mapPos(pick.to, -1);
    intact.push({ ...pick, from, to });
  }
  return partitionPicks(afterDoc, intact, forced);
}

export function remapPicks(before: string, after: string, picks: readonly Picked[]): readonly Picked[] {
  return remapAllPicks(before, after, picks).picks;
}

export function mergePicks(first: readonly Picked[], second: readonly Picked[]): readonly Picked[] {
  const seenIds = new Set<string>();
  const seenSpans = new Set<string>();
  const combined: Picked[] = [];
  for (const pick of [...first, ...second]) {
    const spanKey = `${pick.from}:${pick.to}:${pick.trigger}`;
    if (seenIds.has(pick.id) || seenSpans.has(spanKey)) continue;
    seenIds.add(pick.id);
    seenSpans.add(spanKey);
    combined.push(pick);
  }
  combined.sort((a, b) => a.from - b.from || a.to - b.to);
  return combined;
}
