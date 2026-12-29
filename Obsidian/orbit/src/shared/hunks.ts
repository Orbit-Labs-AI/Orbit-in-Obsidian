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

/** `words` says what is compared as one piece; two texts with more than `most` pairs of pieces are compared by lines. */
export function diffHunks(before: string, after: string, { words = /\s+|[^\s]+/g, most = 200_000 }: { readonly words?: RegExp; readonly most?: number } = {}): readonly TextHunk[] {
  if (before === after) return [];
  const outer = trimSpan(before, after, 0);
  if (!outer) return [];
  const midBefore = before.slice(outer.from, outer.to);
  const midAfter = outer.insert;
  if (!midBefore.length || !midAfter.length) return [outer];

  const tryMode = (pattern: RegExp): readonly TextHunk[] | null => {
    const a = tokenize(midBefore, outer.from, pattern);
    const b = tokenize(midAfter, 0, pattern);
    if (a.length * b.length > most) return null;
    return lcsHunks(a, b, outer.from, outer.to);
  };

  if (midBefore.length + midAfter.length <= WORD_DIFF_MAX_LEN) {
    const wordResult = tryMode(words);
    if (wordResult) return wordResult;
  }
  const lineResult = tryMode(/[^\n]*\n|[^\n]+/g);
  if (lineResult) return lineResult;
  return [outer];
}
