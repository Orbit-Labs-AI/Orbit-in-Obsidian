"use strict";

const frontmatterMod = () => require("../markdown/frontmatter");

const TAB = 4, MAX_CHARS = 4000, NOTE_MODEL_CACHE_ENTRIES = 4, NOTE_MODEL_CACHE_MAX_CHARS = 2 * 1024 * 1024;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])(?=\s|$)/, FENCE = /^(\s*(?:>\s*)*)(`{3,}|~{3,})/, HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;
const QUOTE = /^\s{0,3}>/, DELIM = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const ORBIT_MARKERS = /<!--\s*orbit-[\s\S]*?-->/g, ORBIT_BLOCK_ID = /\s+\^orbit-[A-Za-z0-9-]+\s*$/, CALLOUT_HEAD = /^\s{0,3}>\s*\[![^\]\s]+\]/;
const DISPLAY_MATH = /(?<!\\)\$\$/;

const normalize = text => String(text ?? "").replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
const lineStarts = text => { const s = [0]; for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) s.push(i + 1); return s; };
function lineAt(starts, offset) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1; }
  return lo;
}
function columns(line) { let w = 0; for (const c of line) { if (c === " ") w++; else if (c === "\t") w += TAB - (w % TAB); else break; } return w; }
function dedentLine(line, count) {
  let w = 0, i = 0;
  while (i < line.length && w < count) { const c = line[i]; if (c === " ") w++; else if (c === "\t") w += TAB - (w % TAB); else break; i++; }
  return " ".repeat(Math.max(0, w - count)) + line.slice(i);
}
const blank = line => !line.trim();
const mathOpens = line => /^\s*(?:>\s*)*\$\$/.test(line);
const mathClosedOnLine = line => DISPLAY_MATH.test(line.replace(/^\s*(?:>\s*)*\$\$/, ""));
const tableStart = (lines, i) => lines[i].includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && DELIM.test(lines[i + 1]);
const blockStart = (lines, i) => HEADING.test(lines[i]) || QUOTE.test(lines[i]) || FENCE.test(lines[i]) || mathOpens(lines[i]) || LIST.test(lines[i]) || tableStart(lines, i);

function parseBlocks(lines) {
  const out = [], n = lines.length;
  let i = 0, itemIndent = -1;
  const matterEnd = frontmatterMod().frontmatterLastLine(lines), push = (type, start, end, extra) => { out.push(Object.freeze(extra ? { type, start, end, ...extra } : { type, start, end })); i = end + 1; };
  const scanText = from => { let j = from; while (j + 1 < n && !blank(lines[j + 1]) && !blockStart(lines, j + 1)) j++; return j; };
  if (matterEnd > 0) push("frontmatter", 0, matterEnd);
  while (i < n) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const m = fence[2], close = new RegExp(`^\\s*(?:>\\s*)*${m[0]}{${m.length},}\\s*$`);
      let j = i + 1; while (j < n && !close.test(lines[j])) j++;
      push("code", i, Math.min(j, n - 1)); continue;
    }
    if (mathOpens(line)) {
      if (mathClosedOnLine(line)) { push("math", i, i); continue; }
      let j = i + 1; while (j < n && !DISPLAY_MATH.test(lines[j])) j++;
      push("math", i, Math.min(j, n - 1)); continue;
    }
    if (/^\s*<!--/.test(line) && !line.includes("-->")) { let j = i + 1; while (j < n && !lines[j].includes("-->")) j++; push("html", i, Math.min(j, n - 1)); continue; }
    if (/^\s*%%/.test(line) && (line.match(/%%/g) || []).length % 2 === 1) { let j = i + 1; while (j < n && !lines[j].includes("%%")) j++; push("comment", i, Math.min(j, n - 1)); continue; }
    if (QUOTE.test(line)) { let j = i; while (j + 1 < n && QUOTE.test(lines[j + 1])) j++; itemIndent = -1; push("quote", i, j); continue; }
    if (HEADING.test(line)) { itemIndent = -1; push("heading", i, i); continue; }
    if (tableStart(lines, i)) { let j = i + 1; while (j + 1 < n && !blank(lines[j + 1]) && lines[j + 1].includes("|")) j++; itemIndent = -1; push("table", i, j); continue; }
    const item = LIST.exec(line);
    if (item) { itemIndent = columns(item[1]); push("item", i, scanText(i), { indent: itemIndent }); continue; }
    const ind = columns(line);
    if (itemIndent >= 0 && ind > itemIndent) { push("continuation", i, scanText(i), { indent: itemIndent }); continue; }
    if (ind >= TAB) { let j = i; while (j + 1 < n && (blank(lines[j + 1]) ? j + 2 < n && columns(lines[j + 2]) >= TAB : columns(lines[j + 1]) >= TAB)) j++; push("indented", i, j); continue; }
    itemIndent = -1; push("paragraph", i, scanText(i));
  }
  return Object.freeze(out);
}

const noteModels = new Map();
let noteModelChars = 0;
function noteModel(text) {
  const key = String(text ?? ""), hit = noteModels.get(key);
  if (hit) { noteModels.delete(key); noteModels.set(key, hit); return hit; }
  const source = normalize(key), model = { source, lines: source.split("\n"), starts: null, blocks: null };
  if (key.length > NOTE_MODEL_CACHE_MAX_CHARS) return model;
  noteModels.set(key, model); noteModelChars += key.length;
  for (const [oldest] of noteModels) {
    if (noteModels.size <= NOTE_MODEL_CACHE_ENTRIES && noteModelChars <= NOTE_MODEL_CACHE_MAX_CHARS) break;
    noteModels.delete(oldest); noteModelChars -= oldest.length;
  }
  return model;
}
const startsOf = m => (m.starts ??= lineStarts(m.source));
const blocksOf = m => (m.blocks ??= parseBlocks(m.lines));
const blocks = text => blocksOf(noteModel(text));

function widenModelLines(model, start, end = start) {
  const from = Math.min(start, end), to = Math.max(start, end), hit = blocksOf(model).filter(b => b.end >= from && b.start <= to);
  return hit.length ? { start: hit[0].start, end: hit[hit.length - 1].end, types: [...new Set(hit.map(b => b.type))] } : null;
}
const widenLines = (text, start, end = start) => widenModelLines(noteModel(text), start, end);

function balance(md) {
  let open = null, math = 0;
  for (const line of md.split("\n")) {
    const f = FENCE.exec(line);
    if (open) { if (f && f[2][0] === open[0] && f[2].length >= open.length && !line.slice(f[0].length).trim()) open = null; continue; }
    if (f) { open = f[2]; continue; }
    math += (line.replace(/\\\$/g, "").match(/\$\$/g) || []).length;
  }
  return open ? `${md}\n${open}` : math % 2 ? `${md}\n$$` : md;
}
function cap(md, maxChars) {
  if (md.length <= maxChars) return md;
  const cut = md.lastIndexOf("\n", maxChars);
  return `${balance(md.slice(0, cut > maxChars / 2 ? cut : maxChars).replace(/\s+$/, ""))}\n\n…`;
}
function dedent(lines) {
  const ind = Math.min(...lines.filter(l => !blank(l)).map(columns));
  return Number.isFinite(ind) && ind > 0 ? lines.map(l => dedentLine(l, ind)) : lines;
}
function displayLines(lines, types = []) {
  if (types.includes("frontmatter")) return "```yaml\n" + lines.filter(l => !frontmatterMod().closesFrontmatter(l)).join("\n") + "\n```";
  let out = lines.map(l => l.replace(ORBIT_MARKERS, "").replace(ORBIT_BLOCK_ID, ""));
  if (out.filter(l => !blank(l)).every(l => QUOTE.test(l))) {
    out = out.map(l => l.replace(/^\s{0,3}>\s?/, "").replace(/^\[!([\w-]+)\][+-]?\s*(.*)$/, (_, k, t) => `**${(t || k).trim()}**`));
  }
  return balance(dedent(out).join("\n").replace(/\s+$/, ""));
}

function excerptLines(text, start, end = start, { maxChars = MAX_CHARS } = {}) {
  const model = noteModel(text), lines = model.lines;
  if (!Number.isInteger(start) || start < 0 || start >= lines.length) return null;
  const span = widenModelLines(model, start, Math.min(Math.max(end, start), lines.length - 1));
  if (!span) return null;
  const slice = lines.slice(span.start, span.end + 1), markdown = cap(displayLines(slice, span.types), maxChars), from = startsOf(model)[span.start];
  return markdown.trim() ? { markdown, start: span.start, end: span.end, from, to: from + slice.join("\n").length, types: span.types } : null;
}

function inlineSpans(line) {
  const spans = [], n = line.length, ws = c => !c || /\s/.test(c), word = c => /[\w]/.test(c || "");
  for (let i = 0; i < n; i++) {
    const ch = line[i];
    if (ch === "\\") { i++; continue; }
    if (ch === "`") {
      let r = 1; while (line[i + r] === "`") r++;
      for (let j = i + r; j <= n - r; j++) if (line[j] === "`") {
        let m = 0; while (line[j + m] === "`") m++;
        if (m === r) { spans.push([i, j + m]); i = j + m - 1; break; }
        j += m - 1;
      }
      continue;
    }
    if (ch === "$") {
      if (line[i + 1] === "$") {
        const k = line.indexOf("$$", i + 2);
        if (k > i + 1) { spans.push([i, k + 2]); i = k + 1; }
      } else if (line[i - 1] !== "$" && !ws(line[i + 1])) {
        for (let j = i + 1; j < n; j++) { if (line[j] === "\\") j++; else if (line[j] === "$" && !ws(line[j - 1]) && !/\d/.test(line[j + 1] || "")) { spans.push([i, j + 1]); i = j; break; } }
      }
      continue;
    }
    if (ch === "[" || (ch === "!" && line[i + 1] === "[")) {
      const s = ch === "!" ? i + 1 : i;
      if (line[s + 1] === "[") {
        const k = line.indexOf("]]", s + 2);
        if (k !== -1 && line.indexOf("]", s + 2) === k) { spans.push([i, k + 2]); i = k + 1; continue; }
      } else {
        const k = line.indexOf("]", s + 1);
        if (k !== -1 && line[k + 1] === "(") { const p = line.indexOf(")", k + 2); if (p !== -1) { spans.push([i, p + 1]); i = p; continue; } }
      }
    }
    if ((ch === "=" || ch === "~" || ch === "*" || ch === "_") && line[i + 1] === ch) {
      if ((ch === "*" || ch === "_") && (line[i - 1] === ch || ws(line[i + 2]) || line[i + 2] === ch || (ch === "_" && word(line[i - 1])))) continue;
      if (ch === "~" && ws(line[i + 2])) continue;
      const tok = ch + ch;
      let k = line.indexOf(tok, i + 2);
      while (k !== -1 && (line[k - 1] === "\\" || (ch !== "=" && (ws(line[k - 1]) || line[k - 1] === ch)) || (ch === "*" && line[k + 2] === "*") || (ch === "_" && word(line[k + 2])))) k = line.indexOf(tok, k + 1);
      if (k !== -1) { spans.push([i, k + 2]); continue; }
    }
    if ((ch === "*" || ch === "_") && line[i + 1] !== ch && line[i - 1] !== ch && !ws(line[i + 1]) && !(ch === "_" && word(line[i - 1]))) {
      let k = line.indexOf(ch, i + 1);
      while (k !== -1 && (line[k - 1] === "\\" || ws(line[k - 1]) || line[k + 1] === ch || (ch === "_" && word(line[k + 1])))) k = line.indexOf(ch, k + 1);
      if (k !== -1) spans.push([i, k + 1]);
    }
  }
  return spans;
}

function quoteMarkdown(text, from, to, { maxChars = MAX_CHARS } = {}) {
  const model = noteModel(text), source = model.source, lines = model.lines, starts = startsOf(model);
  from = Math.max(0, Math.min(from, source.length)); to = Math.max(from, Math.min(to, source.length));
  const first = lineAt(starts, from), last = lineAt(starts, Math.max(from, to - 1));
  const grow = (line, off, side) => {
    const base = starts[line], col = off - base;
    let g = col;
    for (const [s, e] of inlineSpans(lines[line])) if (s < col && col < e) g = side < 0 ? Math.min(g, s) : Math.max(g, e);
    return base + g;
  };
  let start = grow(first, from, -1), end = grow(last, to, 1);
  const parsed = blocksOf(model), owner = parsed.find(b => b.start <= first && b.end >= last && (b.type === "code" || b.type === "math"));
  const findKind = (type, line) => parsed.find(b => b.type === type && b.start <= line && b.end >= line) || null;
  const head = [], startTable = findKind("table", first), endTable = findKind("table", last);
  if (startTable) {
    start = starts[first <= startTable.start + 1 ? startTable.start : first];
    if (first > startTable.start + 1) head.push(lines[startTable.start], lines[startTable.start + 1]);
  }
  if (endTable) end = starts[last] + lines[last].length;
  const startQuote = !startTable && !owner ? findKind("quote", first) : null;
  if (startQuote) {
    if (/^\s{0,3}(?:>\s?)*$/.test(lines[first].slice(0, start - starts[first]))) start = starts[first];
    if (first > startQuote.start && CALLOUT_HEAD.test(lines[startQuote.start])) head.push(lines[startQuote.start]);
  }
  let body = source.slice(start, end).replace(ORBIT_MARKERS, "").split("\n").map(l => l.replace(ORBIT_BLOCK_ID, ""));
  if (owner && (owner.start < first || owner.end > last)) {
    if (owner.type === "code") {
      const f = FENCE.exec(lines[owner.start]), info = lines[owner.start].slice(f[0].length).trim();
      const hasOpen = first === owner.start && FENCE.test(body[0]), hasClose = last === owner.end && body.length > (hasOpen ? 1 : 0) && FENCE.test(body[body.length - 1]);
      return cap(`${hasOpen ? "" : `${f[2]}${info}\n`}${body.join("\n")}${hasClose ? "" : `\n${f[2]}`}`, maxChars);
    }
    const hasOpen = first === owner.start && mathOpens(body[0]), hasClose = last === owner.end && (body.length > 1 || mathClosedOnLine(body[0])) && DISPLAY_MATH.test(body[body.length - 1]);
    return cap(`${hasOpen ? "" : "$$\n"}${hasOpen || hasClose ? body.join("\n") : body.join("\n").trim()}${hasClose ? "" : "\n$$"}`, maxChars);
  }
  if (startQuote) {
    const quoted = [...head, ...body.map((l, idx) => idx === 0 && !QUOTE.test(l) ? `> ${l.replace(/^\s+/, "")}` : l)];
    return cap(balance(quoted.join("\n").replace(/\s+$/, "")), maxChars);
  }
  if (head.length) body = [...head, ...body];
  let rest = body.slice(1);
  if (rest.length) {
    if (rest.filter(l => !blank(l)).every(l => QUOTE.test(l))) rest = rest.map(l => l.replace(/^\s{0,3}>\s?/, ""));
    rest = dedent(rest);
  }
  body = [startTable ? body[0] : body[0].replace(/^\s{0,3}>\s?/, "").replace(/^\s+/, ""), ...rest];
  return cap(balance(body.join("\n").replace(/\s+$/, "")), maxChars);
}

module.exports = { NOTE_MODEL_CACHE_ENTRIES, NOTE_MODEL_CACHE_MAX_CHARS, normalize, lineStarts, lineAt, blocks, widenLines, excerptLines, quoteMarkdown, displayLines, noteModel, widenModelLines, startsOf, blocksOf };
