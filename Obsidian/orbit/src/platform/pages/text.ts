import { ChangeSet, Text } from "@codemirror/state";

export interface TextStyle {
  readonly bom: boolean;
  readonly crlf: boolean;
}

export interface TextChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface DiffHunk {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

export const MAX_DIFF_EDITS = 1000;

export function bare(raw: string): string {
  return raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
}

export function plain(raw: string): string {
  return bare(raw).replace(/\r\n?/g, "\n");
}

export function styleOf(raw: string): TextStyle {
  return {
    bom: raw.startsWith("\uFEFF"),
    crlf: raw.includes("\r\n"),
  };
}

export function inStyle(text: string, style: TextStyle): string {
  const body = style.crlf ? text.replace(/\n/g, "\r\n") : text;
  return style.bom ? "\uFEFF" + body : body;
}

export function inFile(raw: string, text: string): string {
  return plain(raw) === text ? raw : inStyle(text, styleOf(raw));
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function boxAround(text: string, at: number): { readonly before: number; readonly after: number } {
  for (let from = Math.max(0, at - 3); from < at; from++) {
    const match = /^\[[^\]\n]\] ?/.exec(text.slice(from, from + 4));
    const box = match?.[0] ?? "";
    if (from + box.length > at) {
      return { before: at - from, after: from + box.length - at };
    }
  }
  return { before: 0, after: 0 };
}

export function smallestChange(a: string, b: string): TextChange {
  let s = 0;
  let ea = a.length;
  let eb = b.length;
  const max = Math.min(ea, eb);
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  while (ea > s && eb > s && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) {
    ea--;
    eb--;
  }
  if (s > 0 && isHighSurrogate(a.charCodeAt(s - 1)) && (isLowSurrogate(a.charCodeAt(s)) || isLowSurrogate(b.charCodeAt(s)))) {
    s--;
  }
  if (
    ea < a.length
    && isLowSurrogate(a.charCodeAt(ea))
    && ((ea > s && isHighSurrogate(a.charCodeAt(ea - 1))) || eb === s || isHighSurrogate(b.charCodeAt(eb - 1)))
  ) {
    ea++;
    eb++;
  }
  const before = Math.max(boxAround(a, s).before, boxAround(b, s).before);
  const after = Math.max(boxAround(a, ea).after, boxAround(b, eb).after);
  return { from: s - before, to: ea + after, insert: b.slice(s - before, eb + after) };
}

function findMiddleSnake(
  A: Int32Array,
  B: Int32Array,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  vf: Int32Array,
  vb: Int32Array,
  off: number,
  budget: number,
  out: Int32Array,
): boolean {
  const n = a1 - a0;
  const m = b1 - b0;
  const delta = n - m;
  const odd = (delta & 1) !== 0;
  const maxD = Math.min(Math.ceil((n + m) / 2), Math.ceil(budget / 2));
  vf[off + 1] = 0;
  vb[off + 1] = 0;
  for (let d = 0; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      const xs0 = (k === -d || (k !== d && vf[off + k - 1]! < vf[off + k + 1]!))
        ? vf[off + k + 1]!
        : vf[off + k - 1]! + 1;
      let x = xs0;
      let y = xs0 - k;
      while (x < n && y < m && A[a0 + x] === B[b0 + y]) {
        x++;
        y++;
      }
      vf[off + k] = x;
      if (odd) {
        const c = delta - k;
        if (c >= -(d - 1) && c <= d - 1 && x >= n - vb[off + c]!) {
          if (2 * d - 1 > budget) return false;
          out[0] = a0 + xs0;
          out[1] = b0 + xs0 - k;
          out[2] = a0 + x;
          out[3] = b0 + y;
          out[4] = d;
          out[5] = d - 1;
          return true;
        }
      }
    }
    if (2 * d > budget) continue;
    for (let c = -d; c <= d; c += 2) {
      const us0 = (c === -d || (c !== d && vb[off + c - 1]! < vb[off + c + 1]!))
        ? vb[off + c + 1]!
        : vb[off + c - 1]! + 1;
      let u = us0;
      let v = us0 - c;
      while (u < n && v < m && A[a1 - u - 1] === B[b1 - v - 1]) {
        u++;
        v++;
      }
      vb[off + c] = u;
      if (!odd) {
        const k = delta - c;
        if (k >= -d && k <= d && vf[off + k]! >= n - u) {
          out[0] = a0 + n - u;
          out[1] = b0 + m - v;
          out[2] = a0 + n - us0;
          out[3] = b0 + m - (us0 - c);
          out[4] = d;
          out[5] = d;
          return true;
        }
      }
    }
  }
  return false;
}

function pushHunk(out: DiffHunk[], a0: number, a1: number, b0: number, b1: number): void {
  if (a0 === a1 && b0 === b1) return;
  const last = out.at(-1);
  if (last && last.a1 === a0 && last.b1 === b0) {
    last.a1 = a1;
    last.b1 = b1;
  } else {
    out.push({ a0, a1, b0, b1 });
  }
}

function bisect(
  A: Int32Array,
  B: Int32Array,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  vf: Int32Array,
  vb: Int32Array,
  off: number,
  budget: number,
  out: DiffHunk[],
  snake: Int32Array,
  sftA: number,
  sftB: number,
): boolean {
  while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) {
    a0++;
    b0++;
  }
  while (a1 > a0 && b1 > b0 && A[a1 - 1] === B[b1 - 1]) {
    a1--;
    b1--;
  }
  const n = a1 - a0;
  const m = b1 - b0;
  if (!n && !m) return true;
  if (!n || !m) {
    if (n + m > budget) return false;
    pushHunk(out, a0 + sftA, a1 + sftA, b0 + sftB, b1 + sftB);
    return true;
  }
  if (!findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, off, budget, snake)) return false;
  const x0 = snake[0]!;
  const y0 = snake[1]!;
  const x1 = snake[2]!;
  const y1 = snake[3]!;
  const lb = snake[4]!;
  const rb = snake[5]!;
  return bisect(A, B, a0, x0, b0, y0, vf, vb, off, lb, out, snake, sftA, sftB)
    && bisect(A, B, x1, a1, y1, b1, vf, vb, off, rb, out, snake, sftA, sftB);
}

export function diffKeys(
  a: readonly string[],
  b: readonly string[],
  maxEdits = MAX_DIFF_EDITS,
): DiffHunk[] {
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (!n && !m) return [];
  const whole: DiffHunk[] = [{ a0: start, a1: endA, b0: start, b1: endB }];
  if (!n || !m || (n === 1 && m === 1) || maxEdits <= 0) return whole;
  const limit = Math.min(n + m, maxEdits);
  const off = Math.ceil(limit / 2) + 1;
  const vLen = 2 * off + 3;
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  const vf = new Int32Array(vLen);
  const vb = new Int32Array(vLen);
  const snake = new Int32Array(6);
  const ids = new Map<string, number>();
  let nextId = 0;
  const intern = (src: readonly string[], dst: Int32Array, count: number) => {
    for (let i = 0; i < count; i++) {
      const k = src[start + i]!;
      let id = ids.get(k);
      if (id === undefined) {
        id = nextId++;
        ids.set(k, id);
      }
      dst[i] = id;
    }
  };
  intern(a, A, n);
  intern(b, B, m);
  const out: DiffHunk[] = [];
  return bisect(A, B, 0, n, 0, m, vf, vb, off, limit, out, snake, start, start) ? out : whole;
}

function staysItself(line: string, change: TextChange): boolean {
  return line.startsWith("<!--")
    || (2 * (change.to - change.from) <= line.length && !line.slice(change.from, change.to).includes("^"));
}

function splitWhereUndoLands(change: TextChange, rest: string, next: string): TextChange[] {
  const { from, to, insert } = change;
  const para = insert.indexOf("\n\n");
  const at = para >= 0 ? para + 1 : (/^[\s\S]*\[[^\]\n]\] /.exec(insert)?.[0].length ?? 0);
  if (at > 0) {
    const out: TextChange[] = [{ from, to, insert: insert.slice(0, at) }];
    if (at < insert.length) out.push({ from: to, to, insert: insert.slice(at) });
    return out;
  }
  if ((insert + rest).endsWith("-->\n") && next === "\n") {
    return [{ from, to: to + rest.length, insert: insert + rest }];
  }
  return [change];
}

export function minimalChanges(a: string, b: string): TextChange[] {
  if (a === b) return [];
  const al = a.match(/[^\n]*\n|[^\n]+/g) ?? [];
  const bl = b.match(/[^\n]*\n|[^\n]+/g) ?? [];
  const starts = new Array<number>(al.length + 1);
  starts[0] = 0;
  for (let i = 0; i < al.length; i++) starts[i + 1] = starts[i]! + al[i]!.length;
  const changes: TextChange[] = [];
  for (const { a0, a1, b0, b1 } of diffKeys(al, bl)) {
    const f = starts[a0]!;
    const end = starts[a1]!;
    const next = al[a1] ?? "";
    if (b0 === b1 && f > 0 && next.trim()) {
      changes.push({ from: f - 1, to: end - 1, insert: "" });
      continue;
    }
    if (a1 - a0 === b1 - b0) {
      const lines = al.slice(a0, a1).map((line, i) => smallestChange(line, bl[b0 + i]!));
      if (lines.every((change, i) => staysItself(al[a0 + i]!, change))) {
        for (let i = 0; i < lines.length; i++) {
          const item = lines[i]!;
          const from = starts[a0 + i]! + item.from;
          const to = starts[a0 + i]! + item.to;
          if (to > from || item.insert) changes.push({ from, to, insert: item.insert });
        }
        continue;
      }
    }
    const sm = smallestChange(a.slice(f, end), bl.slice(b0, b1).join(""));
    const change: TextChange = { from: f + sm.from, to: f + sm.to, insert: sm.insert };
    if (a.slice(change.from, change.to).includes("\n")) {
      changes.push(...splitWhereUndoLands(change, a.slice(change.to, end), next));
    } else {
      changes.push(change);
    }
  }
  return changes.length ? changes : [smallestChange(a, b)];
}

export function patchRaw(raw: string, nextPlain: string): string {
  const basePlain = plain(raw);
  if (basePlain === nextPlain) return raw;
  const style = styleOf(raw);
  const pos = new Int32Array(basePlain.length + 1);
  let r = style.bom ? 1 : 0;
  pos[0] = r;
  for (let i = 0; i < basePlain.length; i++) {
    if (raw.charCodeAt(r) === 13 && raw.charCodeAt(r + 1) === 10) r += 2;
    else r += 1;
    pos[i + 1] = r;
  }
  const changes = minimalChanges(basePlain, nextPlain);
  let out = "";
  let cursor = 0;
  for (const change of changes) {
    const rawFrom = pos[change.from]!;
    const rawTo = pos[change.to]!;
    out += raw.slice(cursor, rawFrom);
    out += style.crlf ? change.insert.replace(/\n/g, "\r\n") : change.insert;
    cursor = rawTo;
  }
  out += raw.slice(cursor);
  return plain(out) === nextPlain ? out : inStyle(nextPlain, style);
}

export function takeBack(before: string, own: string, now: string): string {
  if (now === own) return before;
  const typed = ChangeSet.of(minimalChanges(own, now), own.length);
  const back = ChangeSet.of(minimalChanges(own, before), own.length).map(typed);
  return back.apply(Text.of(now.split("\n"))).toString();
}

export function cursorBehindSplit(
  state: unknown,
  changes: readonly TextChange[],
): { readonly selection: { readonly anchor: number } } | Record<string, never> {
  const selection = (state as { selection?: { ranges?: readonly { from: number; to: number }[] } } | null)?.selection;
  const ranges = selection?.ranges ?? [];
  const first = ranges[0];
  if (ranges.length !== 1 || !first) return {};
  const split = changes.findIndex(
    (change, i) => change.from < first.from && change.to === first.to && changes[i + 1]?.from === first.to,
  );
  if (split < 0) return {};
  const anchor = changes
    .slice(0, split + 2)
    .reduce((at, change) => at + change.insert.length - (change.to - change.from), first.to);
  return { selection: { anchor } };
}
