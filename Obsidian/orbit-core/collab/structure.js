"use strict";

const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)/;
const QUOTE = /^ {0,3}>/;
const CALLOUT = /^ {0,3}>[ \t]*\[!([^\]\s]+)\]/;
const MATH = /^[ \t]*\$\$/;
const DELIMITER = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const FOOTNOTE = /^\[\^[^\]\s]+\]:/;
const EMBED = /^[ \t]*!\[\[[^\]\n]+\]\][ \t]*$|^[ \t]*!\[[^\]\n]*\]\([^)\n]*\)[ \t]*$/;
const COMMENT = /^[ \t]*%%/;
const HTML = /^ {0,3}<(?:[a-zA-Z][a-zA-Z0-9-]*|!--)/;
const KINDS = Object.freeze(["frontmatter", "heading", "paragraph", "list", "item", "code", "math", "table", "callout", "quote", "embed", "rule", "footnote", "html", "comment"]);
const SIGNATURE_SIZE = 16, EDGE = 32, MAX_HEADINGS = 6, MAX_TITLE = 120, CACHE_MAX = 4;
const CJK = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}";
const TOKEN = new RegExp(`[${CJK}]+|[\\p{L}\\p{N}_]+`, "gu"), CJK_RUN = new RegExp(`^[${CJK}]`, "u");
const SEEDS = Object.freeze(Array.from({ length: SIGNATURE_SIZE }, (_, index) => (Math.imul(index + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0));
const cache = new Map();

const indentOf = line => { let width = 0; for (const char of line) { if (char === " ") width += 1; else if (char === "\t") width += 4 - (width % 4); else break; } return width; };
const blank = line => line.trim() === "";
const squash = text => text.replace(/\s+/g, " ").trim();
const headingTitle = rest => squash(rest.replace(/[ \t]+#+[ \t]*$/, "").replace(/^#+$/, "")).slice(0, MAX_TITLE);

function linesOf(text) {
  const lines = [], starts = [];
  let at = 0;
  for (;;) {
    const end = text.indexOf("\n", at);
    starts.push(at);
    if (end === -1) { lines.push(text.slice(at)); break; }
    lines.push(text.slice(at, end)); at = end + 1;
  }
  return { lines, starts };
}

function startsBlock(line) {
  return FENCE.test(line) || HEADING.test(line) || QUOTE.test(line) || MATH.test(line) || RULE.test(line) || ITEM.test(line) || EMBED.test(line) || COMMENT.test(line) || FOOTNOTE.test(line) || HTML.test(line);
}

function closingFence(line, marker) {
  const match = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line);
  return Boolean(match) && match[1][0] === marker[0] && match[1].length >= marker.length;
}

function parseRange(src, first, last) {
  const { lines } = src, out = [];
  let index = first;
  const make = (kind, start, end, extra = {}) => ({ kind, line: start, endLine: end, ...extra });
  while (index <= last) {
    const line = lines[index];
    if (blank(line)) { index++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      let end = index + 1;
      while (end <= last && !closingFence(lines[end], fence[2])) end++;
      const info = squash(fence[3]).split(" ")[0].slice(0, 40);
      out.push(make("code", index, Math.min(end, last), { info })); index = Math.min(end, last) + 1; continue;
    }
    if (MATH.test(line)) {
      const single = /^[ \t]*\$\$.*\S.*\$\$[ \t]*$/.test(line) && line.trim().length > 4;
      let end = index;
      if (!single) { end = index + 1; while (end <= last && !/\$\$[ \t]*$/.test(lines[end])) end++; }
      out.push(make("math", index, Math.min(end, last))); index = Math.min(end, last) + 1; continue;
    }
    if (COMMENT.test(line)) {
      let end = index;
      if (!/%%.*%%/.test(line.trim().slice(2)) && !(line.trim().length > 2 && line.trim().endsWith("%%"))) { end = index + 1; while (end <= last && !/%%/.test(lines[end])) end++; }
      out.push(make("comment", index, Math.min(end, last))); index = Math.min(end, last) + 1; continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { out.push(make("heading", index, index, { level: heading[1].length, title: headingTitle(heading[2]) })); index++; continue; }
    if (RULE.test(line) && !ITEM.test(line)) { out.push(make("rule", index, index)); index++; continue; }
    if (QUOTE.test(line)) {
      let end = index;
      while (end + 1 <= last && QUOTE.test(lines[end + 1])) end++;
      const callout = CALLOUT.exec(line);
      out.push(make(callout ? "callout" : "quote", index, end, callout ? { info: callout[1].toLowerCase().slice(0, 40) } : {})); index = end + 1; continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const listIndent = indentOf(item[1]), items = [];
      let end = index, current = null;
      for (let at = index; at <= last; at++) {
        const text = lines[at], marker = ITEM.exec(text);
        if (marker && indentOf(marker[1]) <= listIndent + 1 && at !== index && indentOf(marker[1]) >= listIndent - 1) { current.endLine = end; current = { line: at, endLine: at }; items.push(current); end = at; continue; }
        if (at === index) { current = { line: at, endLine: at }; items.push(current); continue; }
        if (blank(text)) {
          let next = at + 1;
          while (next <= last && blank(lines[next])) next++;
          if (next > last) break;
          const following = ITEM.exec(lines[next]);
          if (indentOf(lines[next]) > listIndent || (following && indentOf(following[1]) >= listIndent - 1 && indentOf(following[1]) <= listIndent + 1)) { at = next - 1; continue; }
          break;
        }
        if (indentOf(text) > listIndent || (!startsBlock(text) && !blank(lines[at - 1]))) { end = at; continue; }
        break;
      }
      current.endLine = end;
      const listBlock = make("list", index, end, { ordered: /\d/.test(item[2]), children: [] });
      for (const entry of items) {
        const itemBlock = make("item", entry.line, Math.min(entry.endLine, end), { children: [] });
        if (itemBlock.endLine > itemBlock.line) itemBlock.children = parseRange(src, itemBlock.line + 1, itemBlock.endLine);
        listBlock.children.push(itemBlock);
      }
      out.push(listBlock); index = end + 1; continue;
    }
    if (EMBED.test(line)) { out.push(make("embed", index, index)); index++; continue; }
    if (FOOTNOTE.test(line.trimStart())) {
      let end = index;
      while (end + 1 <= last && !blank(lines[end + 1]) && !FOOTNOTE.test(lines[end + 1].trimStart())) end++;
      out.push(make("footnote", index, end)); index = end + 1; continue;
    }
    if (line.includes("|") && index + 1 <= last && DELIMITER.test(lines[index + 1]) && lines[index + 1].includes("-")) {
      let end = index + 1;
      while (end + 1 <= last && !blank(lines[end + 1]) && lines[end + 1].includes("|")) end++;
      out.push(make("table", index, end)); index = end + 1; continue;
    }
    if (HTML.test(line)) {
      let end = index;
      while (end + 1 <= last && !blank(lines[end + 1])) end++;
      out.push(make("html", index, end)); index = end + 1; continue;
    }
    let end = index;
    while (end + 1 <= last && !blank(lines[end + 1]) && !startsBlock(lines[end + 1]) && !SETEXT.test(lines[end + 1])) end++;
    if (end + 1 <= last && SETEXT.test(lines[end + 1]) && !blank(lines[end])) {
      const underline = SETEXT.exec(lines[end + 1])[1];
      out.push(make("heading", index, end + 1, { level: underline[0] === "=" ? 1 : 2, title: headingTitle(lines.slice(index, end + 1).join(" ")), setext: true })); index = end + 2; continue;
    }
    out.push(make("paragraph", index, end)); index = end + 1;
  }
  return out;
}

function frontMatterEnd(lines) {
  if (lines[0] !== "---") return -1;
  for (let index = 1; index < lines.length; index++) if (lines[index] === "---" || lines[index] === "...") return index;
  return -1;
}

function finish(src, block, parent, headings) {
  block.from = src.starts[block.line];
  block.to = src.starts[block.endLine] + src.lines[block.endLine].length;
  block.parent = parent; block.headings = headings;
  return block;
}

function buildSections(src, flat, firstLine) {
  const root = { kind: "document", line: firstLine, endLine: src.lines.length - 1, children: [], parent: null, headings: [], level: 0 };
  const stack = [root];
  for (const block of flat) {
    if (block.kind === "heading") {
      while (stack.length > 1 && stack[stack.length - 1].level >= block.level) stack.pop();
      const parent = stack[stack.length - 1];
      block.children = []; parent.children.push(block); stack.push(block);
    } else stack[stack.length - 1].children.push(block);
  }
  return root;
}

function settle(src, node, parent, headings, all) {
  const siblings = node.children || [];
  const kinds = new Map();
  siblings.forEach((child, ordinal) => {
    const sameKind = kinds.get(child.kind) || [];
    child.index = sameKind.length; child.ordinal = ordinal; sameKind.push(child); kinds.set(child.kind, sameKind);
  });
  for (const child of siblings) {
    child.count = kinds.get(child.kind).length;
    finish(src, child, node.kind === "document" ? null : node, headings);
    all.push(child);
    const inner = child.kind === "heading" ? [...headings, child.title].slice(-MAX_HEADINGS) : headings;
    if (child.children?.length) settle(src, child, child, inner, all);
    if (child.kind === "heading") {
      const lastChild = child.children.length ? child.children[child.children.length - 1] : null;
      child.sectionEndLine = lastChild ? Math.max(lastChild.sectionEndLine ?? lastChild.endLine, child.endLine) : child.endLine;
      child.sectionTo = src.starts[child.sectionEndLine] + src.lines[child.sectionEndLine].length;
    }
  }
}

function parseStructure(text, key = "") {
  const cacheKey = key || null;
  if (cacheKey && cache.has(cacheKey)) { const hit = cache.get(cacheKey); if (hit.text === text) { cache.delete(cacheKey); cache.set(cacheKey, hit); return hit.structure; } }
  const src = linesOf(text), all = [];
  const matterEnd = frontMatterEnd(src.lines);
  const flat = parseRange(src, matterEnd + 1, src.lines.length - 1);
  const root = buildSections(src, flat, matterEnd + 1);
  if (matterEnd >= 0) root.children.unshift({ kind: "frontmatter", line: 0, endLine: matterEnd, children: [] });
  settle(src, root, null, [], all);
  all.sort((a, b) => a.from - b.from || b.to - a.to);
  const structure = Object.freeze({ text, lines: src.lines, starts: src.starts, root, blocks: all });
  if (cacheKey) { cache.set(cacheKey, { text, structure }); while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value); }
  return structure;
}

const extentOf = block => ({ from: block.from, to: block.kind === "heading" ? block.sectionTo : block.to, line: block.line, endLine: block.kind === "heading" ? block.sectionEndLine : block.endLine });

function blockAt(structure, offset, { kinds = null } = {}) {
  let found = null;
  for (const block of structure.blocks) {
    if (block.from > offset) break;
    const extent = extentOf(block);
    if (offset >= extent.from && offset <= extent.to && (!kinds || kinds.includes(block.kind))) {
      if (!found || block.kind !== "heading" || found.kind === "heading") found = block;
    }
  }
  return found;
}

function headingsAt(structure, offset) {
  const block = blockAt(structure, offset);
  if (!block) return [];
  return block.kind === "heading" && offset <= block.to ? [...block.headings, block.title].slice(-MAX_HEADINGS) : block.headings;
}

function tokensOf(text) {
  const tokens = new Set();
  for (const match of text.matchAll(TOKEN)) {
    const value = match[0];
    if (CJK_RUN.test(value)) { const chars = [...value]; if (chars.length === 1) tokens.add(chars[0]); for (let index = 0; index + 1 < chars.length; index++) tokens.add(chars[index] + chars[index + 1]); }
    else tokens.add(value.toLowerCase());
  }
  return tokens;
}

function hash32(value, seed) {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < value.length; index++) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 0x01000193) >>> 0; }
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x85ebca6b) >>> 0; hash ^= hash >>> 13; hash = Math.imul(hash, 0xc2b2ae35) >>> 0; hash ^= hash >>> 16;
  return hash >>> 0;
}

function signatureOf(text) {
  const tokens = tokensOf(text);
  if (!tokens.size) return [];
  const signature = SEEDS.map(() => 0xffffffff);
  for (const token of tokens) SEEDS.forEach((seed, index) => { const value = hash32(token, seed); if (value < signature[index]) signature[index] = value; });
  return signature;
}

function similarity(a, b) {
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let same = 0;
  for (let index = 0; index < a.length; index++) if (a[index] === b[index]) same++;
  return same / a.length;
}

function blockText(structure, block) {
  const extent = extentOf(block);
  return structure.text.slice(extent.from, extent.to);
}

function fingerprint(text) {
  const flat = squash(text);
  return { head: [...flat].slice(0, EDGE).join(""), tail: [...flat].slice(-EDGE).join(""), size: text.length, lines: text.split("\n").length, signature: signatureOf(text) };
}

function structureAnchor(structure, block) {
  const print = fingerprint(blockText(structure, block));
  return { kind: block.kind, headings: [...block.headings], index: block.index, count: block.count, ordinal: block.ordinal, level: block.level || 0, info: block.info || "", ...print };
}

const sameList = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);

function candidatesFor(anchor, structure) {
  const found = [];
  for (const block of structure.blocks) {
    if (block.kind !== anchor.kind) continue;
    if (anchor.kind === "heading" && block.level !== anchor.level && block.title !== anchor.head) continue;
    const print = fingerprint(blockText(structure, block));
    const sim = similarity(anchor.signature, print.signature);
    const head = print.head === anchor.head, tail = print.tail === anchor.tail;
    const samePath = sameList(block.headings, anchor.headings), nearPath = !samePath && block.headings.length > 0 && block.headings[block.headings.length - 1] === anchor.headings[anchor.headings.length - 1];
    const sameIndex = samePath && block.index === anchor.index, sameCount = samePath && block.count === anchor.count, sameInfo = (block.info || "") === anchor.info && (block.level || 0) === anchor.level;
    const exact = sim === 1 && head && tail && print.size === anchor.size;
    const content = exact || sim >= 0.5 || (head && tail && sim >= 0.25) || (anchor.kind === "heading" && block.title && block.title === anchor.head);
    const positional = sameIndex && sameCount && sameInfo;
    if (!content && !positional) continue;
    const score = sim * 10 + (head ? 3 : 0) + (tail ? 3 : 0) + (samePath ? 2 : nearPath ? 1 : 0) + (sameIndex ? 2 : 0) + (sameInfo ? 1 : 0) + (exact ? 5 : 0);
    found.push({ block, score, exact, moved: !samePath, by: content ? "content" : "position" });
  }
  return found.sort((a, b) => b.score - a.score || a.block.from - b.block.from);
}

function fallbackFor(anchor, structure) {
  for (let depth = anchor.headings.length; depth > 0; depth--) {
    const path = anchor.headings.slice(0, depth);
    const section = structure.blocks.find(block => block.kind === "heading" && block.title === path[path.length - 1] && sameList(block.headings, path.slice(0, -1).slice(-MAX_HEADINGS)));
    if (section) {
      const neighbours = section.children || [];
      const nearest = depth === anchor.headings.length && neighbours.length ? neighbours.reduce((best, child) => Math.abs(child.ordinal - anchor.ordinal) < Math.abs(best.ordinal - anchor.ordinal) ? child : best) : null;
      if (nearest) return { level: "structure", kind: nearest.kind, ...extentOf(nearest) };
      return { level: "section", kind: "heading", ...extentOf(section) };
    }
  }
  if (!anchor.headings.length) {
    const top = structure.root.children.filter(block => block.kind !== "frontmatter");
    if (top.length) { const nearest = top.reduce((best, child) => Math.abs(child.ordinal - anchor.ordinal) < Math.abs(best.ordinal - anchor.ordinal) ? child : best); return { level: "structure", kind: nearest.kind, ...extentOf(nearest) }; }
  }
  return { level: "document", kind: "document", from: 0, to: 0, line: 0, endLine: 0 };
}

function resolveStructure(anchor, text, { structure = null, key = "" } = {}) {
  const parsed = structure || parseStructure(text, key);
  const candidates = candidatesFor(anchor, parsed);
  const best = candidates[0];
  if (!best) return { status: "detached", fallback: fallbackFor(anchor, parsed) };
  const runner = candidates[1];
  if (runner && best.score - runner.score < 1.5) return { status: "ambiguous", candidates: candidates.slice(0, 5).map(item => ({ kind: item.block.kind, ...extentOf(item.block) })), fallback: fallbackFor(anchor, parsed) };
  return { status: "attached", kind: best.block.kind, exact: best.exact, moved: best.moved, by: best.by, ...extentOf(best.block) };
}

module.exports = { KINDS, MAX_HEADINGS, MAX_TITLE, SIGNATURE_SIZE, parseStructure, blockAt, headingsAt, extentOf, blockText, fingerprint, signatureOf, similarity, structureAnchor, resolveStructure, fallbackFor };
