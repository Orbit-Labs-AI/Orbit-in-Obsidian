import { diffKeys, plain } from "./text.ts";

export interface Clash {
  readonly kind: "text" | "frontmatter";
  readonly base: string;
  readonly ours: string;
  readonly theirs: string;
  readonly from: number;
  readonly to: number;
}

export interface JoinResult {
  readonly text: string;
  readonly clean: boolean;
  readonly clashes: readonly Clash[];
}

function joinResult(text: string, clashes: readonly Clash[] = []): JoinResult {
  return { text, clean: !clashes.length, clashes };
}

function placed(clashes: readonly Clash[], at: number, kind?: Clash["kind"]): Clash[] {
  return clashes.map(clash => ({ ...clash, ...(kind ? { kind } : {}), from: at + clash.from, to: at + clash.to }));
}

export type JoinFn = (path: string, base: string, ours: string, theirs: string) => JoinResult;

const LIST_KEYS = new Set([
  "tags", "tag", "aliases", "alias", "cssclasses", "cssclass",
  "author", "agent", "reviewer", "types",
  "orbit_reviewers", "orbit_assignees", "orbit_editors", "orbit_notify_senders", "sources", "orbit_related",
]);
const DATE_KEY = /^(updated|modified|last_?modified|lastmod|date_?modified|date_?updated|updated_?at|modified_?at|mtime)$/i;
const KEY_LINE = /^(?:"([^"]+)"|'([^']+)'|([^\s#:'"\-[{][^:]*?|-[^\s:][^:]*?))[ \t]*:(?=[ \t\r\n]|$)/;
const FRONTMATTER = /^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n|$)/;
const TASK_BOX = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])\s+\[).\](.+)/u;
const BLOCK_ID = /(?:^|\s)\^([A-Za-z0-9-]+)[ \t]*\n?$/;
const TOKEN_RE = /[ \t]+|\r?\n|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}_'-]+|[^\s]/gu;

function splitLines(text: string): string[] {
  return text ? (text.match(/[^\n]*\n|[^\n]+/g) ?? []) : [];
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function settleList(base: readonly string[], ours: readonly string[], theirs: readonly string[]): readonly string[] | null {
  if (sameList(ours, base) || sameList(ours, theirs)) return theirs;
  if (sameList(theirs, base)) return ours;
  return null;
}

function alignToBase(base: readonly string[], side: readonly string[]): number[] {
  const map = new Array<number>(base.length).fill(-1);
  const hunks = diffKeys(base, side);
  let bi = 0;
  let si = 0;
  for (const h of hunks) {
    while (bi < h.a0) {
      map[bi] = si;
      bi++;
      si++;
    }
    bi = h.a1;
    si = h.b1;
  }
  while (bi < base.length) {
    map[bi] = si;
    bi++;
    si++;
  }
  return map;
}

interface SpanPiece {
  readonly firm: boolean;
  readonly at: readonly [number, number, number];
  readonly end: readonly [number, number, number];
}

function splitPieces(
  baseLen: number,
  oursLen: number,
  theirsLen: number,
  oursMap: readonly number[],
  theirsMap: readonly number[],
  firmAt: (i: number) => boolean,
): SpanPiece[] {
  const out: SpanPiece[] = [];
  let at: readonly [number, number, number] = [0, 0, 0];
  for (;;) {
    let next = at[0];
    while (next < baseLen && !firmAt(next)) next++;
    const end: readonly [number, number, number] = next < baseLen
      ? [next, oursMap[next]!, theirsMap[next]!]
      : [baseLen, oursLen, theirsLen];
    if (end[0] > at[0] || end[1] > at[1] || end[2] > at[2]) {
      out.push({ firm: false, at, end });
    }
    if (next >= baseLen) return out;
    let stop = next + 1;
    while (
      stop < baseLen
      && firmAt(stop)
      && oursMap[stop] === oursMap[stop - 1]! + 1
      && theirsMap[stop] === theirsMap[stop - 1]! + 1
    ) {
      stop++;
    }
    const len = stop - next;
    at = [end[0] + len, end[1] + len, end[2] + len];
    out.push({ firm: true, at: end, end: at });
  }
}

function borders(to: readonly number[], size: number): (readonly [number, number] | null)[] {
  const above: number[] = [0];
  const below = new Array<number>(to.length + 1).fill(size);
  for (let p = 0; p < to.length; p++) above.push(to[p]! < 0 ? above[p]! : to[p]! + 1);
  for (let p = to.length - 1; p >= 0; p--) below[p] = to[p]! < 0 ? below[p + 1]! : to[p]!;
  return above.map((low, p) => {
    const high = below[p]!;
    const stays = p === 0 || to[p - 1]! >= 0;
    const follows = p === to.length || to[p]! >= 0;
    if (stays && follows) return [low, high] as const;
    if (stays) return [low, low] as const;
    if (follows) return [high, high] as const;
    return low === high ? ([low, low] as const) : null;
  });
}

function subSections(
  oursLen: number,
  theirsLen: number,
  oursMap: readonly number[],
  theirsMap: readonly number[],
  piece: SpanPiece,
): { readonly at: readonly [number, number, number]; readonly end: readonly [number, number, number] }[] {
  const oEdge = borders(oursMap, oursLen);
  const tEdge = borders(theirsMap, theirsLen);
  const out: { readonly at: readonly [number, number, number]; readonly end: readonly [number, number, number] }[] = [];
  let at = piece.at;
  const push = (end: readonly [number, number, number]) => {
    if (end[0] > at[0] || end[1] > at[1] || end[2] > at[2]) out.push({ at, end });
    at = end;
  };
  for (let p = piece.at[0]; p <= piece.end[0]; p++) {
    const o = oEdge[p];
    const t = tEdge[p];
    if (!o || !t) continue;
    if (p > piece.at[0]) push([p, o[0], t[0]]);
    push(p < piece.end[0] || p === piece.at[0] ? [p, o[1], t[1]] : piece.end);
  }
  return out.length ? out : [{ at: piece.at, end: piece.end }];
}

function mergeLineWords(baseLine: string, oursLine: string, theirsLine: string): { readonly text: string; readonly clean: boolean } {
  const bTok = baseLine.match(TOKEN_RE) ?? [];
  const oTok = oursLine.match(TOKEN_RE) ?? [];
  const tTok = theirsLine.match(TOKEN_RE) ?? [];
  const oMap = alignToBase(bTok, oTok);
  const tMap = alignToBase(bTok, tTok);
  const pieces = splitPieces(bTok.length, oTok.length, tTok.length, oMap, tMap, i => oMap[i]! >= 0 && tMap[i]! >= 0);
  let out = "";
  let lastSide = 0;
  let sharedWords = 0;
  for (const piece of pieces) {
    const b = bTok.slice(piece.at[0], piece.end[0]);
    const o = oTok.slice(piece.at[1], piece.end[1]);
    const t = tTok.slice(piece.at[2], piece.end[2]);
    if (piece.firm) {
      out += b.join("");
      for (const tok of b) if (tok.trim()) sharedWords++;
      continue;
    }
    const kept = settleList(b, o, t);
    if (!kept) return { text: oursLine, clean: false };
    const side = sameList(o, t) ? 0 : sameList(o, b) ? 2 : 1;
    if (side && lastSide && side !== lastSide && sharedWords < 2) {
      return { text: oursLine, clean: false };
    }
    if (side) {
      lastSide = side;
      sharedWords = 0;
    }
    out += kept.join("");
  }
  return { text: out, clean: true };
}

function additionKey(line: string): string | null {
  const id = BLOCK_ID.exec(line);
  if (id) return "^" + id[1]!;
  const box = TASK_BOX.exec(line);
  if (box) return box[1]! + "]" + box[2]!;
  return null;
}

function isBlankLine(line: string): boolean {
  return !line.trim();
}

function mergeAtomic(b: readonly string[], o: readonly string[], t: readonly string[]): { readonly lines: readonly string[]; readonly clean: boolean } {
  const settled = settleList(b, o, t);
  if (settled) return { lines: settled, clean: true };
  if (b.length === 0) {
    if (o.every(isBlankLine) && ("\n" + t.join("")).includes("\n" + o.join(""))) return { lines: t, clean: true };
    if (t.every(isBlankLine) && ("\n" + o.join("")).includes("\n" + t.join(""))) return { lines: o, clean: true };
    const oKeys = new Set(o.map(additionKey).filter((k): k is string => k !== null));
    if (t.some(line => { const k = additionKey(line); return k !== null && oKeys.has(k); })) {
      return { lines: o, clean: false };
    }
    return { lines: [...t, ...o], clean: true };
  }
  if (b.length === 1 && o.length === 1 && t.length === 1) {
    const merged = mergeLineWords(b[0]!, o[0]!, t[0]!);
    return { lines: [merged.text], clean: merged.clean };
  }
  return { lines: o, clean: false };
}

function mergeBody(base: string, ours: string, theirs: string): JoinResult {
  if (ours === theirs) return joinResult(ours);
  if (ours === base) return joinResult(theirs);
  if (theirs === base) return joinResult(ours);

  const normalizeEnd = (s: string) => (s === "" || s.endsWith("\n") ? s : s + "\n");
  const bLines = splitLines(normalizeEnd(base));
  const oLines = splitLines(normalizeEnd(ours));
  const tLines = splitLines(normalizeEnd(theirs));
  const oMap = alignToBase(bLines, oLines);
  const tMap = alignToBase(bLines, tLines);
  const pieces = splitPieces(
    bLines.length,
    oLines.length,
    tLines.length,
    oMap,
    tMap,
    i => oMap[i]! >= 0 && tMap[i]! >= 0,
  );

  let joined = "";
  const clashes: Clash[] = [];
  for (const piece of pieces) {
    if (piece.firm) {
      joined += bLines.slice(piece.at[0], piece.end[0]).join("");
      continue;
    }
    const b = bLines.slice(piece.at[0], piece.end[0]);
    const o = oLines.slice(piece.at[1], piece.end[1]);
    const t = tLines.slice(piece.at[2], piece.end[2]);
    const settled = settleList(b, o, t);
    if (settled) {
      joined += settled.join("");
      continue;
    }
    const parts = subSections(oLines.length, tLines.length, oMap, tMap, piece).map(sub => {
      const sb = bLines.slice(sub.at[0], sub.end[0]);
      const so = oLines.slice(sub.at[1], sub.end[1]);
      const st = tLines.slice(sub.at[2], sub.end[2]);
      return { sb, so, st, res: mergeAtomic(sb, so, st) };
    });
    const wentHere = !o.length || !t.length;
    for (const { sb, so, st, res } of wentHere && parts.some(part => !part.res.clean) ? [{ sb: b, so: o, st: t, res: { lines: o, clean: false } }] : parts) {
      const text = res.lines.join("");
      if (!res.clean) {
        clashes.push({ kind: "text", base: sb.join(""), ours: so.join(""), theirs: st.join(""), from: joined.length, to: joined.length + text.length });
      }
      joined += text;
    }
  }

  const dropNewline = (
    (ours !== "" && !ours.endsWith("\n") && (theirs === base || !theirs.endsWith("\n")))
    || (theirs !== "" && !theirs.endsWith("\n") && ours === base)
  );
  if (dropNewline && joined.endsWith("\n")) joined = joined.slice(0, -1);
  return joinResult(joined, clashes.map(clash => ({ ...clash, from: Math.min(clash.from, joined.length), to: Math.min(clash.to, joined.length) })));
}

interface FrontMatterSplit {
  readonly yaml: string;
  readonly body: string;
  readonly hadTrailingNewline: boolean;
}

function splitFrontMatter(text: string): FrontMatterSplit | null {
  const m = FRONTMATTER.exec(text);
  if (!m) return null;
  return {
    yaml: m[1] ?? "",
    body: text.slice(m[0].length),
    hadTrailingNewline: m[0].endsWith("\n"),
  };
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.replace(/^(['"])([\s\S]*)\1$/, "$2");
}

function keyColon(block: string): number {
  const first = splitLines(block)[0] ?? "";
  const m = KEY_LINE.exec(first);
  return m ? m[0].length - 1 : first.indexOf(":");
}

function parseYamlBlocks(yaml: string): Map<string, string> | null {
  const map = new Map<string, string>();
  let currentKey: string | null = null;
  for (const line of splitLines(yaml)) {
    const m = KEY_LINE.exec(line);
    if (m) {
      const key = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (!key || map.has(key)) return null;
      map.set(key, line);
      currentKey = key;
    } else if (!line.trim() || /^[ \t]*#/.test(line)) {
      if (currentKey !== null) map.set(currentKey, map.get(currentKey)! + line);
      else map.set("\u0000preamble", (map.get("\u0000preamble") ?? "") + line);
    } else if (currentKey !== null && /^(?:[ \t]+\S|-(?:[ \t]|$))/.test(line.replace(/\n$/, ""))) {
      map.set(currentKey, map.get(currentKey)! + line);
    } else {
      return null;
    }
  }
  return map;
}

function parseListBlock(block: string): { readonly flow: boolean; readonly items: string[]; readonly indent: string; readonly scalar: boolean } | null {
  const ls = splitLines(block);
  const v = (ls[0] ?? "").slice(keyColon(block) + 1).trim();
  if (v.startsWith("[")) {
    if (!v.endsWith("]")) return null;
    const inner = v.slice(1, -1).trim();
    if (!inner) return { flow: true, items: [], indent: "  ", scalar: false };
    const items = inner.split(",").map(s => s.trim()).filter(Boolean);
    if (items.some(item => /[\[\]{}]/.test(item))) return null;
    return { flow: true, items, indent: "  ", scalar: false };
  }
  if (v && !v.startsWith("#")) {
    return v.includes(",") ? null : { flow: false, items: [v], indent: "  ", scalar: true };
  }
  const items: string[] = [];
  let indent = "  ";
  for (const line of ls.slice(1)) {
    const m = /^([ \t]*)-[ \t]+(.*?)[ \t]*\n?$/.exec(line);
    if (m) {
      indent = m[1]!;
      items.push(m[2]!);
    } else if (line.trim()) {
      return null;
    }
  }
  return { flow: false, items, indent, scalar: false };
}

function mergeListValue(base: string | undefined, ours: string, theirs: string): string | null {
  const b = base ? parseListBlock(base) : { flow: false, items: [] as string[], indent: "  ", scalar: false };
  const o = parseListBlock(ours);
  const t = parseListBlock(theirs);
  if (!b || !o || !t) return null;
  const inBase = new Set(b.items.map(unquote));
  const inTheirs = new Set(t.items.map(unquote));
  const merged = o.items.filter(item => !(inBase.has(unquote(item)) && !inTheirs.has(unquote(item))));
  const present = new Set(merged.map(unquote));
  for (const item of t.items) {
    const u = unquote(item);
    if (!inBase.has(u) && !present.has(u)) {
      merged.push(item);
      present.add(u);
    }
  }
  const head = ours.slice(0, keyColon(ours) + 1);
  const nl = ours.endsWith("\n") ? "\n" : "";
  if (!merged.length) return head + " []" + nl;
  const flow = o.flow || ((o.scalar || !o.items.length) && t.flow);
  if (flow) return head + " [" + merged.join(", ") + "]" + nl;
  return head + "\n" + merged.map(item => o.indent + "- " + item).join("\n") + nl;
}

function mergeDateValue(ours: string, theirs: string): string {
  const a = unquote(ours.slice(keyColon(ours) + 1));
  const b = unquote(theirs.slice(keyColon(theirs) + 1));
  const da = Date.parse(a);
  const db = Date.parse(b);
  return (Number.isFinite(da) && Number.isFinite(db) ? db > da : b > a) ? theirs : ours;
}

function mergeFrontMatter(baseYaml: string, oursYaml: string, theirsYaml: string): JoinResult {
  if (oursYaml === theirsYaml) return joinResult(oursYaml);
  if (oursYaml === baseYaml) return joinResult(theirsYaml);
  if (theirsYaml === baseYaml) return joinResult(oursYaml);

  const bm = parseYamlBlocks(baseYaml);
  const om = parseYamlBlocks(oursYaml);
  const tm = parseYamlBlocks(theirsYaml);
  if (!bm || !om || !tm) return mergeBody(baseYaml, oursYaml, theirsYaml);

  const keys: string[] = [];
  const seen = new Set<string>();
  for (const k of [...om.keys(), ...tm.keys()]) {
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }
  let out = "";
  const clashes: Clash[] = [];
  for (const key of keys) {
    const bv = bm.get(key);
    const ov = om.get(key);
    const tv = tm.get(key);
    const clash = () => {
      const kept = ov ?? "";
      clashes.push({ kind: "frontmatter", base: bv ?? "", ours: kept, theirs: tv ?? "", from: out.length, to: out.length + kept.length });
      out += kept;
    };
    if (ov === tv) {
      if (ov !== undefined) out += ov;
    } else if (ov === bv) {
      if (tv !== undefined) out += tv;
    } else if (tv === bv) {
      if (ov !== undefined) out += ov;
    } else if (ov !== undefined && tv !== undefined && LIST_KEYS.has(key.toLowerCase())) {
      const merged = mergeListValue(bv, ov, tv);
      if (merged !== null) {
        out += merged;
      } else {
        clash();
      }
    } else if (ov !== undefined && tv !== undefined && DATE_KEY.test(key)) {
      out += mergeDateValue(ov, tv);
    } else {
      clash();
    }
  }
  return joinResult(out, clashes);
}

export function joinPages(_path: string, baseRaw: string, oursRaw: string, theirsRaw: string): JoinResult {
  const base = plain(baseRaw);
  const ours = plain(oursRaw);
  const theirs = plain(theirsRaw);
  if (ours === theirs) return joinResult(ours);
  if (ours === base) return joinResult(theirs);
  if (theirs === base) return joinResult(ours);

  const bFm = splitFrontMatter(base);
  const oFm = splitFrontMatter(ours);
  const tFm = splitFrontMatter(theirs);
  if (bFm && oFm && tFm) {
    const yamlRes = mergeFrontMatter(bFm.yaml, oFm.yaml, tFm.yaml);
    const bodyRes = mergeBody(bFm.body, oFm.body, tFm.body);
    const close = oFm.hadTrailingNewline || tFm.hadTrailingNewline || bodyRes.text.length > 0 ? "---\n" : "---";
    const head = yamlRes.text.length > 0 ? "---\n" + yamlRes.text + close : "---\n" + close;
    return joinResult(head + bodyRes.text, [
      ...placed(yamlRes.clashes, "---\n".length, "frontmatter"),
      ...placed(bodyRes.clashes, head.length),
    ]);
  }
  if (!bFm && !oFm && !tFm) {
    return mergeBody(base, ours, theirs);
  }
  if (bFm && !oFm && tFm) {
    const bodyRes = mergeBody(bFm.body, ours, tFm.body);
    if (tFm.yaml === bFm.yaml) return bodyRes;
    return joinResult(bodyRes.text, [{ kind: "frontmatter", base: bFm.yaml, ours: "", theirs: tFm.yaml, from: 0, to: 0 }, ...bodyRes.clashes]);
  }
  if (bFm && oFm && !tFm) {
    const bodyRes = mergeBody(bFm.body, oFm.body, theirs);
    if (oFm.yaml === bFm.yaml) return bodyRes;
    const head = "---\n" + oFm.yaml + "---\n";
    return joinResult(head + bodyRes.text, [
      { kind: "frontmatter", base: bFm.yaml, ours: oFm.yaml, theirs: "", from: "---\n".length, to: "---\n".length + oFm.yaml.length },
      ...placed(bodyRes.clashes, head.length),
    ]);
  }
  return mergeBody(base, ours, theirs);
}
