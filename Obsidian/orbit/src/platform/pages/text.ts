import { ChangeSet, Text } from "@codemirror/state";
import { diffKeys } from "../../shared/diff.ts";

export interface TextStyle {
  readonly bom: boolean;
  readonly crlf: boolean;
}

export interface TextChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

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

export interface TextSpan {
  readonly from: number;
  readonly to: number;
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

function applied(before: string, changes: readonly TextChange[]): string {
  let out = "", at = 0;
  for (const change of changes) { out += before.slice(at, change.from) + change.insert; at = change.to; }
  return out + before.slice(at);
}

/** Pure deletions that cut across a span the person typed can keep the typed line break and take an older one; move them inside the typed span when that writes the same text. */
export function editorChanges(before: string, after: string, typed: readonly TextSpan[]): TextChange[] {
  const base = minimalChanges(before, after);
  if (!typed.length) return base;
  for (let i = 0; i < base.length; i++) {
    const edit = base[i]!;
    if (edit.insert !== "" || edit.to <= edit.from) continue;
    const len = edit.to - edit.from;
    const span = typed.find(item => edit.from < item.to && edit.to > item.from && (edit.from < item.from || edit.to > item.to));
    if (!span) continue;
    const candidates = [
      { from: span.from, to: span.to },
      { from: span.from, to: span.from + len },
      { from: span.to - len, to: span.to },
    ];
    for (const range of candidates) {
      if (range.from < span.from || range.to > span.to || range.to <= range.from) continue;
      if (i > 0 && base[i - 1]!.to > range.from) continue;
      if (i + 1 < base.length && base[i + 1]!.from < range.to) continue;
      const next = [...base];
      next[i] = { ...edit, from: range.from, to: range.to };
      if (applied(before, next) === after) { base[i] = next[i]!; break; }
    }
  }
  return base;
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
