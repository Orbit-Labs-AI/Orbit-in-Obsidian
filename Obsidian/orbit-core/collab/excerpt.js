"use strict";

const TAB = 4, MAX_CHARS = 4000;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])(?=\s|$)/;
const FENCE = /^(\s*(?:>\s*)*)(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;
const QUOTE = /^\s{0,3}>/;
const DELIMITER_ROW = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const ORBIT_MARKERS = /<!--\s*orbit-[\s\S]*?-->/g, ORBIT_BLOCK_ID = /\s+\^orbit-[A-Za-z0-9-]+\s*$/;
const CALLOUT_HEAD = /^\s{0,3}>\s*\[![^\]\s]+\]/;
const NOTE_MODEL_CACHE_ENTRIES = 4;
const NOTE_MODEL_CACHE_MAX_CHARS = 2 * 1024 * 1024;

const normalize = text => String(text ?? "").replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
const lineStarts = text => { const starts = [0]; for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1); return starts; };
function lineAt(starts, offset) {
  let low = 0, high = starts.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= offset) low = middle; else high = middle - 1; }
  return low;
}
function columns(line) {
  let width = 0;
  for (const char of line) { if (char === " ") width++; else if (char === "\t") width += TAB - (width % TAB); else break; }
  return width;
}
function dedentLine(line, count) {
  let width = 0, index = 0;
  while (index < line.length && width < count) {
    const char = line[index];
    if (char === " ") width++; else if (char === "\t") width += TAB - (width % TAB); else break;
    index++;
  }
  return " ".repeat(Math.max(0, width - count)) + line.slice(index);
}
const blank = line => !line.trim();
const mathOpens = line => /^\s*(?:>\s*)*\$\$/.test(line);
const DISPLAY_MATH_DELIMITER = /(?<!\\)\$\$/;
const mathClosedOnLine = line => DISPLAY_MATH_DELIMITER.test(line.replace(/^\s*(?:>\s*)*\$\$/, ""));
const tableStart = (lines, i) => lines[i].includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && DELIMITER_ROW.test(lines[i + 1]);
const blockStart = (lines, i) => HEADING.test(lines[i]) || QUOTE.test(lines[i]) || FENCE.test(lines[i]) || mathOpens(lines[i]) || LIST.test(lines[i]) || tableStart(lines, i);

function parseBlocks(lines) {
  const result = [], n = lines.length;
  let i = 0, lastItemIndent = -1;
  const push = (type, start, end, extra = {}) => { result.push(Object.freeze({ type, start, end, ...extra })); i = end + 1; };
  if (lines[0] === "---") {
    let j = 1; while (j < n && lines[j] !== "---" && lines[j] !== "...") j++;
    if (j < n) push("frontmatter", 0, j);
  }
  while (i < n) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[2], close = new RegExp(`^\\s*(?:>\\s*)*${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`);
      let j = i + 1; while (j < n && !close.test(lines[j])) j++;
      push("code", i, Math.min(j, n - 1)); continue;
    }
    if (mathOpens(line)) {
      if (mathClosedOnLine(line)) { push("math", i, i); continue; }
      let j = i + 1; while (j < n && !DISPLAY_MATH_DELIMITER.test(lines[j])) j++;
      push("math", i, Math.min(j, n - 1)); continue;
    }
    if (/^\s*<!--/.test(line) && !/-->/.test(line)) { let j = i + 1; while (j < n && !/-->/.test(lines[j])) j++; push("html", i, Math.min(j, n - 1)); continue; }
    if (/^\s*%%/.test(line) && (line.match(/%%/g) || []).length % 2 === 1) { let j = i + 1; while (j < n && !/%%/.test(lines[j])) j++; push("comment", i, Math.min(j, n - 1)); continue; }
    if (QUOTE.test(line)) { let j = i; while (j + 1 < n && QUOTE.test(lines[j + 1])) j++; lastItemIndent = -1; push("quote", i, j); continue; }
    if (HEADING.test(line)) { lastItemIndent = -1; push("heading", i, i); continue; }
    if (tableStart(lines, i)) { let j = i + 1; while (j + 1 < n && !blank(lines[j + 1]) && lines[j + 1].includes("|")) j++; lastItemIndent = -1; push("table", i, j); continue; }
    const item = LIST.exec(line);
    if (item) {
      const indent = columns(item[1]);
      let j = i;
      while (j + 1 < n && !blank(lines[j + 1]) && !blockStart(lines, j + 1)) j++;
      lastItemIndent = indent; push("item", i, j, { indent }); continue;
    }
    const indent = columns(line);
    if (lastItemIndent >= 0 && indent > lastItemIndent) {
      let j = i; while (j + 1 < n && !blank(lines[j + 1]) && !blockStart(lines, j + 1)) j++;
      push("continuation", i, j, { indent: lastItemIndent }); continue;
    }
    if (indent >= TAB) { let j = i; while (j + 1 < n && (blank(lines[j + 1]) ? j + 2 < n && columns(lines[j + 2]) >= TAB : columns(lines[j + 1]) >= TAB)) j++; push("indented", i, j); continue; }
    lastItemIndent = -1;
    let j = i; while (j + 1 < n && !blank(lines[j + 1]) && !blockStart(lines, j + 1)) j++;
    push("paragraph", i, j);
  }
  return Object.freeze(result);
}

const noteModels = new Map();
let noteModelChars = 0;
function noteModel(text) {
  const key = String(text ?? "");
  const cached = noteModels.get(key);
  if (cached) {
    noteModels.delete(key);
    noteModels.set(key, cached);
    return cached;
  }
  const source = normalize(key);
  const model = { source, lines: source.split("\n"), starts: null, blocks: null };
  if (key.length > NOTE_MODEL_CACHE_MAX_CHARS) return model;
  noteModels.set(key, model);
  noteModelChars += key.length;
  for (const [oldest] of noteModels) {
    if (noteModels.size <= NOTE_MODEL_CACHE_ENTRIES && noteModelChars <= NOTE_MODEL_CACHE_MAX_CHARS) break;
    noteModels.delete(oldest);
    noteModelChars -= oldest.length;
  }
  return model;
}
const startsOf = model => (model.starts ??= lineStarts(model.source));
const blocksOf = model => (model.blocks ??= parseBlocks(model.lines));
function blocks(text) {
  return blocksOf(noteModel(text));
}

function widenModelLines(model, start, end = start) {
  const list = blocksOf(model), from = Math.min(start, end), to = Math.max(start, end), hit = list.filter(block => block.end >= from && block.start <= to);
  if (!hit.length) return null;
  return { start: Math.min(...hit.map(block => block.start)), end: Math.max(...hit.map(block => block.end)), types: [...new Set(hit.map(block => block.type))] };
}
function widenLines(text, start, end = start) {
  return widenModelLines(noteModel(text), start, end);
}

function displayLines(lines, types = []) {
  if (types.includes("frontmatter")) return "```yaml\n" + lines.filter(line => !/^(?:---|\.\.\.)$/.test(line)).join("\n") + "\n```";
  let out = lines.map(line => line.replace(ORBIT_MARKERS, "").replace(ORBIT_BLOCK_ID, ""));
  if (out.filter(line => !blank(line)).every(line => QUOTE.test(line))) {
    out = out.map(line => line.replace(/^\s{0,3}>\s?/, ""));
    out = out.map(line => line.replace(/^\[!([\w-]+)\][+-]?\s*(.*)$/, (match, kind, title) => `**${(title || kind).trim()}**`));
  }
  const indent = Math.min(...out.filter(line => !blank(line)).map(columns));
  if (Number.isFinite(indent) && indent > 0) out = out.map(line => dedentLine(line, indent));
  return balance(out.join("\n").replace(/\s+$/, ""));
}
function balance(markdown) {
  let open = null, math = 0;
  for (const line of markdown.split("\n")) {
    const fence = FENCE.exec(line);
    if (open) { if (fence && fence[2][0] === open[0] && fence[2].length >= open.length && !line.slice(fence[0].length).trim()) open = null; continue; }
    if (fence) { open = fence[2]; continue; }
    math += (line.replace(/\\\$/g, "").match(/\$\$/g) || []).length;
  }
  if (open) return `${markdown}\n${open}`;
  return math % 2 ? `${markdown}\n$$` : markdown;
}
function cap(markdown, maxChars) {
  if (markdown.length <= maxChars) return markdown;
  const cut = markdown.lastIndexOf("\n", maxChars);
  return `${balance(markdown.slice(0, cut > maxChars / 2 ? cut : maxChars).replace(/\s+$/, ""))}\n\n…`;
}

function excerptLines(text, start, end = start, { maxChars = MAX_CHARS } = {}) {
  const model = noteModel(text), lines = model.lines;
  if (!Number.isInteger(start) || start < 0 || start >= lines.length) return null;
  const span = widenModelLines(model, start, Math.min(Math.max(end, start), lines.length - 1));
  if (!span) return null;
  const markdown = cap(displayLines(lines.slice(span.start, span.end + 1), span.types), maxChars);
  const starts = startsOf(model), from = starts[span.start];
  return markdown.trim() ? { markdown, start: span.start, end: span.end, from, to: from + lines.slice(span.start, span.end + 1).join("\n").length, types: span.types } : null;
}

function inlineSpans(line) {
  const spans = [], patterns = [/(`+)[\s\S]*?\1/g, /\$\$[\s\S]*?\$\$|(?<![\\$])\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d)/g, /!?\[\[[^\]]*\]\]/g, /!?\[[^\]]*\]\([^)]*\)/g, /==[^=\n]+==/g,
    /(?<![*\\])\*\*(?![\s*])[^\n]*?[^\s\\*]\*\*(?!\*)/g, /(?<![_\w\\])__(?![\s_])[^\n]*?[^\s\\_]__(?![_\w])/g, /(?<![~\\])~~(?!\s)[^~\n]*?[^\s\\~]~~/g,
    /(?<![*\\])\*(?![\s*])[^*\n]*?[^\s\\*]\*(?!\*)/g, /(?<![_\w\\])_(?![\s_])[^_\n]*?[^\s\\_]_(?![_\w])/g];
  for (const pattern of patterns) for (const match of line.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  return spans;
}
function quoteMarkdown(text, from, to, { maxChars = MAX_CHARS } = {}) {
  const model = noteModel(text), source = model.source, lines = model.lines, starts = startsOf(model);
  from = Math.max(0, Math.min(from, source.length)); to = Math.max(from, Math.min(to, source.length));
  const first = lineAt(starts, from), last = lineAt(starts, Math.max(from, to - 1));
  const grow = (line, offset, side) => {
    const base = starts[line], column = offset - base;
    let grown = column;
    for (const [start, end] of inlineSpans(lines[line])) if (start < column && column < end) grown = side < 0 ? Math.min(grown, start) : Math.max(grown, end);
    return base + grown;
  };
  let start = grow(first, from, -1), end = grow(last, to, 1);
  const parsed = blocksOf(model), owner = parsed.find(block => block.start <= first && block.end >= last && ["code", "math"].includes(block.type));
  const tableAt = line => parsed.find(block => block.type === "table" && block.start <= line && block.end >= line) || null;
  const quoteAt = line => parsed.find(block => block.type === "quote" && block.start <= line && block.end >= line) || null;
  const head = [], startTable = tableAt(first), endTable = tableAt(last);
  if (startTable) {
    start = starts[first <= startTable.start + 1 ? startTable.start : first];
    if (first > startTable.start + 1) head.push(lines[startTable.start], lines[startTable.start + 1]);
  }
  if (endTable) end = starts[last] + lines[last].length;
  const startQuote = !startTable && !owner ? quoteAt(first) : null;
  if (startQuote) {
    const lead = lines[first].slice(0, start - starts[first]);
    if (/^\s{0,3}(?:>\s?)*$/.test(lead)) start = starts[first];
    if (first > startQuote.start && CALLOUT_HEAD.test(lines[startQuote.start])) head.push(lines[startQuote.start]);
  }
  let body = source.slice(start, end).replace(ORBIT_MARKERS, "").split("\n").map(line => line.replace(ORBIT_BLOCK_ID, ""));
  if (owner?.type === "code" && owner.start < first && owner.end > last) {
    const fence = FENCE.exec(lines[owner.start]), info = lines[owner.start].slice(fence[0].length).trim();
    return cap(`${fence[2]}${info}\n${body.join("\n")}\n${fence[2]}`, maxChars);
  }
  if (owner?.type === "math" && owner.start < first && owner.end > last) return cap(`$$\n${body.join("\n").trim()}\n$$`, maxChars);
  if (startQuote) {
    const quoted = [...head, ...body.map((line, index) => index === 0 && !QUOTE.test(line) ? `> ${line.replace(/^\s+/, "")}` : line)];
    return cap(balance(quoted.join("\n").replace(/\s+$/, "")), maxChars);
  }
  if (head.length) body = [...head, ...body];
  let rest = body.slice(1);
  if (rest.length) {
    if (rest.filter(line => !blank(line)).every(line => QUOTE.test(line))) rest = rest.map(line => line.replace(/^\s{0,3}>\s?/, ""));
    const indent = Math.min(...rest.filter(line => !blank(line)).map(columns));
    if (Number.isFinite(indent) && indent > 0) rest = rest.map(line => dedentLine(line, indent));
  }
  body = [startTable ? body[0] : body[0].replace(/^\s{0,3}>\s?/, "").replace(/^\s+/, ""), ...rest];
  return cap(balance(body.join("\n").replace(/\s+$/, "")), maxChars);
}

module.exports = { NOTE_MODEL_CACHE_ENTRIES, NOTE_MODEL_CACHE_MAX_CHARS, normalize, lineStarts, lineAt, blocks, widenLines, excerptLines, quoteMarkdown, displayLines, noteModel, widenModelLines, startsOf, blocksOf };
