"use strict";

const { frontmatterLastLine } = require("../markdown/frontmatter");
const { KINDS, SIGNATURE_SIZE, MAX_HEADINGS, MAX_TITLE } = require("./comment-records");

const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)/;
const QUOTE = /^ {0,3}>/;
const CALLOUT = /^ {0,3}>[ \t]*\[!([^\]\s]+)\]/;
const MATH = /^[ \t]*\$\$/;
const FOOTNOTE = /^\[\^[^\]\s]+\]:/;
const DELIMITER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const EMBED = /^[ \t]*!\[\[[^\]\n]+\]\][ \t]*$|^[ \t]*!\[[^\]\n]*\]\([^)\n]*\)[ \t]*$/;
const COMMENT = /^[ \t]*%%/;
const HTML = /^ {0,3}<(?:[a-zA-Z][a-zA-Z0-9-]*|!--)/;
const EDGE = 32, CACHE_MAX = 32;
const fpCache = new WeakMap();
function fastKey(text) {
  let h = 0x811c9dc5;
  const len = text.length, step = len > 512 ? Math.max(1, (len / 256) | 0) : 1;
  for (let i = 0; i < len; i += step) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${len}:${h}:${text.slice(0, 16)}:${text.slice(-16)}`;
}
const CJK = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}";
const TOKEN = new RegExp(`[${CJK}]+|[\\p{L}\\p{N}_]+`, "gu");
const CJK_RUN = new RegExp(`^[${CJK}]`, "u");
const SEEDS = Object.freeze(
  Array.from({ length: SIGNATURE_SIZE }, (_, i) => (Math.imul(i + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0),
);
const cache = new Map();

function indentOf(line) {
  let w = 0;
  for (const c of line) {
    if (c === " ") w++;
    else if (c === "\t") w += 4 - (w % 4);
    else break;
  }
  return w;
}
const blank = l => l.length === 0 || ((l.charCodeAt(0) <= 32) && l.trim() === "");
const squash = s => s.replace(/\s+/g, " ").trim();
const headingTitle = r => squash(r.replace(/[ \t]+#+[ \t]*$/, "").replace(/^#+$/, "")).slice(0, MAX_TITLE);
const BLOCK_CHAR = new Set(["`", "~", "#", ">", "$", "-", "*", "_", "+", "!", "%", "[", "<", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
function firstNonSpace(l) {
  for (let i = 0; i < l.length; i++) {
    const c = l.charCodeAt(i);
    if (c !== 32 && c !== 9) return l[i];
  }
  return "";
}
const startsBlock = l => {
  const ch = firstNonSpace(l);
  if (!ch || !BLOCK_CHAR.has(ch)) return false;
  return FENCE.test(l) || HEADING.test(l) || QUOTE.test(l) || MATH.test(l)
    || RULE.test(l) || ITEM.test(l) || EMBED.test(l) || COMMENT.test(l) || FOOTNOTE.test(l) || HTML.test(l);
};
const closingFence = (l, m) => {
  const h = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(l);
  return Boolean(h) && h[1][0] === m[0] && h[1].length >= m.length;
};
const isProse = kind => kind === "paragraph" || kind === "item" || kind === "quote";
const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const endOf = (src, line) => src.starts[line] + src.lines[line].length;
const extentOf = b => ({
  from: b.from, to: b.kind === "heading" ? b.sectionTo : b.to,
  line: b.line, endLine: b.kind === "heading" ? b.sectionEndLine : b.endLine,
});
const nearestOf = (list, ord) => list.reduce(
  (a, b) => (Math.abs(b.ordinal - ord) < Math.abs(a.ordinal - ord) ? b : a),
);

function linesOf(text) {
  const lines = text.split("\n"), starts = new Int32Array(lines.length);
  for (let i = 1, at = lines[0].length + 1; i < lines.length; i++) {
    starts[i] = at;
    at += lines[i].length + 1;
  }
  return { lines, starts };
}

function parseRange(src, first, last) {
  const { lines } = src, out = [];
  const make = (kind, line, endLine, extra = {}) => ({ kind, line, endLine, children: [], ...extra });
  const scan = (from, pred) => { let e = from; while (e + 1 <= last && pred(lines[e + 1])) e++; return e; };
  const scanUntil = (from, pred) => { let e = from; while (e <= last && !pred(lines[e])) e++; return Math.min(e, last); };

  for (let i = first; i <= last;) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    const ch = firstNonSpace(line);
    if (BLOCK_CHAR.has(ch)) {
      if (ch === "`" || ch === "~") {
        const fence = FENCE.exec(line);
        if (fence) {
          const e = scanUntil(i + 1, l => closingFence(l, fence[2]));
          out.push(make("code", i, e, { info: squash(fence[3]).split(" ")[0].slice(0, 40) }));
          i = e + 1;
          continue;
        }
      }
      if (ch === "$" && MATH.test(line)) {
        const inline = /^[ \t]*\$\$.*\S.*\$\$[ \t]*$/.test(line) && line.trim().length > 4;
        const e = inline ? i : scanUntil(i + 1, l => /\$\$[ \t]*$/.test(l));
        out.push(make("math", i, e));
        i = e + 1;
        continue;
      }
      if (ch === "%" && COMMENT.test(line)) {
        const trimmed = line.trim();
        const inline = /%%.*%%/.test(trimmed.slice(2)) || (trimmed.length > 2 && trimmed.endsWith("%%"));
        const e = inline ? i : scanUntil(i + 1, l => /%%/.test(l));
        out.push(make("comment", i, e));
        i = e + 1;
        continue;
      }
      if (ch === "#") {
        const h = HEADING.exec(line);
        if (h) { out.push(make("heading", i, i, { level: h[1].length, title: headingTitle(h[2]) })); i++; continue; }
      }
      if ((ch === "-" || ch === "*" || ch === "_") && RULE.test(line) && !ITEM.test(line)) { out.push(make("rule", i, i)); i++; continue; }
      if (ch === ">" && QUOTE.test(line)) {
        const e = scan(i, l => QUOTE.test(l)), c = CALLOUT.exec(line);
        out.push(make(c ? "callout" : "quote", i, e, c ? { info: c[1].toLowerCase().slice(0, 40) } : {}));
        i = e + 1;
        continue;
      }
      const item = (ch === "-" || ch === "*" || ch === "+" || (ch >= "0" && ch <= "9")) ? ITEM.exec(line) : null;
      if (item) {
        const li = indentOf(item[1]), items = [];
        const sibling = m => Boolean(m) && indentOf(m[1]) <= li + 1 && indentOf(m[1]) >= li - 1;
        let e = i, cur = null;
        for (let at = i; at <= last; at++) {
          const tx = lines[at], m = ITEM.exec(tx);
          if (at === i) { items.push((cur = { line: at, endLine: at })); continue; }
          if (sibling(m)) { cur.endLine = e; items.push((cur = { line: at, endLine: at })); e = at; continue; }
          if (blank(tx)) {
            let n = at + 1;
            while (n <= last && blank(lines[n])) n++;
            if (n <= last && (indentOf(lines[n]) > li || sibling(ITEM.exec(lines[n])))) { at = n - 1; continue; }
            break;
          }
          if (indentOf(tx) > li || (!startsBlock(tx) && !blank(lines[at - 1]))) { e = at; continue; }
          break;
        }
        cur.endLine = e;
        const children = items.map(en => {
          const ib = make("item", en.line, Math.min(en.endLine, e));
          if (ib.endLine > ib.line) ib.children = parseRange(src, ib.line + 1, ib.endLine);
          return ib;
        });
        out.push(make("list", i, e, { ordered: /\d/.test(item[2]), children }));
        i = e + 1;
        continue;
      }
      if (ch === "!" && EMBED.test(line)) { out.push(make("embed", i, i)); i++; continue; }
      if (ch === "[" && FOOTNOTE.test(line.trimStart())) {
        const e = scan(i, l => !blank(l) && !FOOTNOTE.test(l.trimStart()));
        out.push(make("footnote", i, e));
        i = e + 1;
        continue;
      }
      if (ch === "<" && HTML.test(line)) {
        const e = scan(i, l => !blank(l));
        out.push(make("html", i, e));
        i = e + 1;
        continue;
      }
    }
    if (line.includes("|") && i + 1 <= last && DELIMITER.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const e = scan(i + 1, l => !blank(l) && l.includes("|"));
      out.push(make("table", i, e));
      i = e + 1;
      continue;
    }
    const e = scan(i, l => !blank(l) && !startsBlock(l) && !SETEXT.test(l));
    if (e + 1 <= last && SETEXT.test(lines[e + 1]) && !blank(lines[e])) {
      const level = SETEXT.exec(lines[e + 1])[1][0] === "=" ? 1 : 2;
      out.push(make("heading", i, e + 1, { level, title: headingTitle(lines.slice(i, e + 1).join(" ")), setext: true }));
      i = e + 2;
      continue;
    }
    out.push(make("paragraph", i, e));
    i = e + 1;
  }
  return out;
}

function settle(src, node, headings, all) {
  const siblings = node.children || [], kinds = new Map();
  siblings.forEach((ch, ord) => {
    const sk = kinds.get(ch.kind) || [];
    ch.index = sk.length;
    ch.ordinal = ord;
    sk.push(ch);
    kinds.set(ch.kind, sk);
  });
  for (const ch of siblings) {
    ch.count = kinds.get(ch.kind).length;
    ch.from = src.starts[ch.line];
    ch.to = endOf(src, ch.endLine);
    ch.parent = node.kind === "document" ? null : node;
    ch.headings = headings;
    all.push(ch);
    const inner = ch.kind === "heading" ? [...headings, ch.title].slice(-MAX_HEADINGS) : headings;
    if (ch.children?.length) settle(src, ch, inner, all);
    if (ch.kind === "heading") {
      const last = ch.children.at(-1);
      ch.sectionEndLine = last ? Math.max(last.sectionEndLine ?? last.endLine, ch.endLine) : ch.endLine;
      ch.sectionTo = endOf(src, ch.sectionEndLine);
    }
  }
}

function parseStructure(text, key = "") {
  const k = key ? `k:${key}` : `h:${fastKey(text)}`;
  if (cache.has(k)) {
    const hit = cache.get(k);
    if (hit.text === text) { cache.delete(k); cache.set(k, hit); return hit.structure; }
  }
  const src = linesOf(text), all = [];
  const matterEnd = frontmatterLastLine(src.lines);
  const flat = parseRange(src, matterEnd + 1, src.lines.length - 1);
  const root = { kind: "document", line: matterEnd + 1, endLine: src.lines.length - 1, children: [], parent: null, headings: [], level: 0 };
  const stack = [root];
  for (const b of flat) {
    if (b.kind === "heading") {
      while (stack.length > 1 && stack.at(-1).level >= b.level) stack.pop();
      b.children = [];
      stack.at(-1).children.push(b);
      stack.push(b);
    } else stack.at(-1).children.push(b);
  }
  if (matterEnd >= 0) root.children.unshift({ kind: "frontmatter", line: 0, endLine: matterEnd, children: [] });
  settle(src, root, [], all);
  all.sort((a, b) => a.from - b.from || b.to - a.to);
  const structure = Object.freeze({ text, lines: src.lines, starts: src.starts, root, blocks: all });
  cache.set(k, { text, structure });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return structure;
}

function blockAt(structure, offset, { kinds = null } = {}) {
  let found = null;
  for (const b of structure.blocks) {
    if (b.from > offset) break;
    const ex = extentOf(b);
    if (offset >= ex.from && offset <= ex.to && (!kinds || kinds.includes(b.kind))
      && (!found || b.kind !== "heading" || found.kind === "heading")) found = b;
  }
  return found;
}

function headingsAt(structure, offset) {
  const b = blockAt(structure, offset);
  if (!b) return [];
  return b.kind === "heading" && offset <= b.to ? [...b.headings, b.title].slice(-MAX_HEADINGS) : b.headings;
}

function hash32(v, seed) {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < v.length; i++) { h ^= v.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function signatureOf(text) {
  const tokens = new Set();
  for (const m of text.matchAll(TOKEN)) {
    const v = m[0];
    if (CJK_RUN.test(v)) {
      const cs = [...v];
      if (cs.length === 1) tokens.add(cs[0]);
      for (let i = 0; i + 1 < cs.length; i++) tokens.add(cs[i] + cs[i + 1]);
    } else tokens.add(v.toLowerCase());
  }
  if (!tokens.size) return [];
  const sig = SEEDS.map(() => 0xffffffff);
  for (const tok of tokens) SEEDS.forEach((s, i) => { const v = hash32(tok, s); if (v < sig[i]) sig[i] = v; });
  return sig;
}

function similarity(a, b) {
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let same = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
  return same / a.length;
}

const blockText = (s, b) => { const ex = extentOf(b); return s.text.slice(ex.from, ex.to); };

function fingerprint(text) {
  const flat = [...squash(text)];
  return {
    head: flat.slice(0, EDGE).join(""), tail: flat.slice(-EDGE).join(""),
    size: text.length, lines: text.split("\n").length, signature: signatureOf(text),
  };
}

function blockFingerprint(s, b) {
  let fp = fpCache.get(b);
  if (!fp) {
    fp = fingerprint(blockText(s, b));
    fpCache.set(b, fp);
  }
  return fp;
}

const structureAnchor = (s, b) => ({
  kind: b.kind, headings: [...b.headings], index: b.index, count: b.count,
  ordinal: b.ordinal, level: b.level || 0, info: b.info || "", ...blockFingerprint(s, b),
});

function fallbackFor(anchor, s) {
  for (let d = anchor.headings.length; d > 0; d--) {
    const path = anchor.headings.slice(0, d);
    const parentPath = path.slice(0, -1).slice(-MAX_HEADINGS);
    const sec = s.blocks.find(b => b.kind === "heading" && b.title === path.at(-1) && sameList(b.headings, parentPath));
    if (sec) {
      const nb = sec.children || [];
      const near = d === anchor.headings.length && nb.length ? nearestOf(nb, anchor.ordinal) : null;
      return near ? { level: "structure", kind: near.kind, ...extentOf(near) } : { level: "section", kind: "heading", ...extentOf(sec) };
    }
  }
  if (!anchor.headings.length) {
    const top = s.root.children.filter(b => b.kind !== "frontmatter");
    if (top.length) {
      const near = nearestOf(top, anchor.ordinal);
      return { level: "structure", kind: near.kind, ...extentOf(near) };
    }
  }
  return { level: "document", kind: "document", from: 0, to: 0, line: 0, endLine: 0 };
}

function resolveStructure(anchor, text, { structure = null, key = "" } = {}) {
  const s = structure || parseStructure(text, key), found = [];
  for (const b of s.blocks) {
    if (b.kind !== anchor.kind || (anchor.kind === "heading" && b.level !== anchor.level && b.title !== anchor.head)) continue;
    const p = blockFingerprint(s, b), sim = similarity(anchor.signature, p.signature);
    const head = p.head === anchor.head, tail = p.tail === anchor.tail;
    const samePath = sameList(b.headings, anchor.headings);
    const nearPath = !samePath && b.headings.length > 0 && b.headings.at(-1) === anchor.headings.at(-1);
    const sameIndex = samePath && b.index === anchor.index;
    const sameInfo = (b.info || "") === anchor.info && (b.level || 0) === anchor.level;
    const exact = sim === 1 && head && tail && p.size === anchor.size;
    const content = exact || sim >= 0.5 || (head && tail && sim >= 0.25)
      || (anchor.kind === "heading" && b.title && b.title === anchor.head);
    const positional = sameIndex && samePath && b.count === anchor.count && sameInfo;
    if (!content && !positional) continue;
    const score = sim * 10 + (head ? 3 : 0) + (tail ? 3 : 0) + (samePath ? 2 : nearPath ? 1 : 0)
      + (sameIndex ? 2 : 0) + (sameInfo ? 1 : 0) + (exact ? 5 : 0);
    found.push({ block: b, score, exact, moved: !samePath, by: content ? "content" : "position" });
  }
  found.sort((a, b) => b.score - a.score || a.block.from - b.block.from);
  const best = found[0], runner = found[1];
  if (!best) return { status: "detached", fallback: fallbackFor(anchor, s) };
  if (runner && best.score - runner.score < 1.5) {
    const candidates = found.slice(0, 5).map(i => ({ kind: i.block.kind, ...extentOf(i.block) }));
    return { status: "ambiguous", candidates, fallback: fallbackFor(anchor, s) };
  }
  return { status: "attached", kind: best.block.kind, exact: best.exact, moved: best.moved, by: best.by, ...extentOf(best.block) };
}

module.exports = {
  KINDS, MAX_HEADINGS, MAX_TITLE, SIGNATURE_SIZE, parseStructure, isProse, blockAt, headingsAt,
  extentOf, blockText, fingerprint, signatureOf, similarity, structureAnchor, resolveStructure, fallbackFor,
};
