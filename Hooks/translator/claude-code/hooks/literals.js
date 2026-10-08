// Generated from shared/literals.mjs; run npm run sync:shared. Do not edit.
// Host-neutral literal whitelist. Keep Node/host APIs out: Claude uses a generated
// in-plugin copy because Mods cannot import files outside the plugin directory.
//
// Only spans that are certainly not prose are masked locally, and a masked span
// can never swallow prose: explicit code, math and link syntax, quoted paths, and
// ASCII URLs, emails and paths whose ends are unambiguous. Everything uncertain
// (Chinese file names in running text, JSON, HTML attributes, quoted strings) is
// left to the translator, which keeps or translates it; `strayHan` then rejects
// any Chinese prose the translator left behind.
export const LITERAL_RULES_VERSION = "literal-whitelist-v4";
const HAN = /\p{Script=Han}/u;
const LATIN = /\p{Script=Latin}/u;
// Characters an ASCII URL may contain (RFC 3986), and those of an ASCII path.
const URL_CHAR = /[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/u;
const PATH_CHAR = /[A-Za-z0-9\-._~+@%=,:\\/]/u;
// A file extension at the very end: a hard right edge even before Han prose.
const EXTENSION_END = /\.[A-Za-z][A-Za-z0-9]{0,9}$/u;
const PATH_PREFIX = /^(?:~[\\/]|\.{1,2}[\\/]|\/|[A-Za-z]:[\\/]|\\\\)/u;
// Spans that read as kept text inside a translation: quoted, backticked or path-like.
const QUOTED = /“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」|『[^』\n]*』|《[^》\n]*》|"[^"\n]*"|`[^`\n]*`/gu;
// A token reads as a literal when it starts with a URL scheme, a path prefix or a
// mention, ends in a file extension (optionally :line:col), or joins ASCII and
// Chinese segments with code punctuation: 用户表_v2, LABEL=中文, 源码/src. Chinese
// glued before a URL (看看https://…) or inside a segment (test文件夹) is prose.
function literalLike(token) {
  if (/^(?:[a-z][a-z\d+.-]*:\/\/|www\.|@)/iu.test(token) || PATH_PREFIX.test(token)) return true;
  if (/[a-z][a-z\d+.-]*:\/\/|www\./iu.test(token)) return false;
  if (/\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?)?$/u.test(token)) return true;
  const segments = token.split(/[\\/=_#]/u);
  return segments.length > 1 && segments.some((part) => /^[A-Za-z0-9.~+@%-]+$/u.test(part)) &&
    segments.every((part) => /^[A-Za-z0-9.~+@%-]*$/u.test(part) || /^[\p{Script=Han}\p{N}-]+$/u.test(part));
}
const EDGE_PUNCTUATION = /^[\s(（【[{<“‘「『《]+|[\s)）】\]}>.,;:!?，。；：！？、”’」』》]+$/gu;
// Tokens for the literal-like test: tag brackets and Chinese sentence punctuation
// split them too, so 中文正文</span> or ./报告.md，然后解释 keeps its prose visible.
const TOKEN_SPLIT = /[\s<>，。；！？]+/u;

// The end of an ASCII run that starts at `start` and may contain `allowed`;
// trailing sentence punctuation and unbalanced closing brackets are left out.
function asciiRun(text, start, allowed) {
  let end = start;
  while (end < text.length && allowed.test(text[end])) end++;
  for (;;) {
    const last = text[end - 1];
    if (/[.,;:!?'"]/u.test(last)) { end--; continue; }
    const open = { ")": "(", "]": "[" }[last];
    if (open && text.slice(start, end).split(last).length > text.slice(start, end).split(open).length) { end--; continue; }
    return end;
  }
}

// Han, or another letter, directly after an ASCII run may continue it (an IRI,
// a Chinese file name) or start prose: ambiguous unless a file extension ends it.
function clearRightEdge(text, start, end) {
  return end >= text.length || !/[\p{L}\p{N}]/u.test(text[end]) || EXTENSION_END.test(text.slice(start, end));
}

function urlEnd(text, start) {
  if (start > 0 && /[A-Za-z0-9_.+-]/u.test(text[start - 1])) return 0;
  const scheme = /^(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:)/iu.exec(text.slice(start, start + 40));
  if (!scheme) return 0;
  const end = asciiRun(text, start, URL_CHAR);
  return end > start + scheme[0].length && clearRightEdge(text, start, end) ? end : 0;
}

function emailEnd(text, start) {
  if (start > 0 && /[A-Za-z0-9._%+-]/u.test(text[start - 1])) return 0;
  const email = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/u.exec(text.slice(start, start + 320));
  return email ? start + email[0].length : 0;
}

// Explicit paths only: a bare `src/app.ts` or `README.md` is left to the translator.
function pathEnd(text, start) {
  if (start > 0 && /[A-Za-z0-9_.~\-+@%:\\/<]/u.test(text[start - 1])) return 0; // not mid-word, not </tag>
  const prefix = /^(?:~[\\/]|\.{1,2}[\\/]|\/(?=[A-Za-z0-9_.~-])|[A-Za-z]:[\\/]|\\\\(?=[A-Za-z0-9])|@(?=[A-Za-z0-9_.~-]+\/))/u.exec(text.slice(start, start + 256));
  if (!prefix) return 0;
  const end = asciiRun(text, start, PATH_CHAR);
  return end > start + prefix[0].length && clearRightEdge(text, start, end) ? end : 0;
}

function pairedEnd(text, start, open, close, markdown = false) {
  let depth = 0, quote, angle = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") { i++; continue; }
    if (quote) { if (ch === quote) quote = undefined; continue; }
    if (angle) { if (ch === ">") angle = false; continue; }
    if (markdown && ch === "<") { angle = true; continue; }
    // In link destinations Alice's is a filename, not an opening title quote.
    if ((ch === '"' || ch === "'") && (!markdown || i === start + 1 || /\s/u.test(text[i - 1]))) {
      quote = ch; continue;
    }
    if (ch === open) depth++;
    if (ch === close) { depth--; if (depth === 0) return i + 1; }
  }
  return 0;
}

// Block literals start a line: code fences and Markdown reference definitions.
function lineLiteralEnd(text, start) {
  const lineEnd = text.indexOf("\n", start);
  const end = lineEnd < 0 ? text.length : lineEnd;
  const line = text.slice(start, end);
  const fence = /^(?: {0,3}> ?)* {0,3}(`{3,}|~{3,})/u.exec(line);
  // A backtick fence's info string cannot contain backticks. In particular,
  // ```code``` is an inline span, not an unclosed fence swallowing later prose.
  if (fence && (fence[1][0] !== "`" || !line.slice(fence[0].length).includes("`"))) {
    const closing = new RegExp(`^(?: {0,3}> ?)* {0,3}${fence[1][0]}{${fence[1].length},}[ \\t\\r]*$`);
    let next = lineEnd < 0 ? text.length : lineEnd + 1;
    while (next < text.length) {
      const newline = text.indexOf("\n", next);
      const stop = newline < 0 ? text.length : newline;
      if (closing.test(text.slice(next, stop))) return stop;
      next = stop + 1;
    }
    return text.length; // Unclosed fences remain opaque, never translate code.
  }
  // A reference definition's label and destination must keep matching its uses;
  // a title after the destination is prose.
  const definition = /^ {0,3}\[(?!\^)[^\]\r\n]+\]:[ \t]*(?:<[^>\r\n]*>|[^\s"'(]+)/u.exec(line);
  return definition ? start + definition[0].length : 0;
}

function inlineLiteralEnd(text, start, references) {
  const rest = text.slice(start, start + 4), ch = text[start];
  if (ch === "`") {
    const run = /^`+/u.exec(text.slice(start))[0];
    let next = start + run.length;
    while ((next = text.indexOf(run, next)) >= 0) {
      if (text[next - 1] !== "`" && text[next + run.length] !== "`") return next + run.length;
      next += run.length;
    }
    return 0;
  }
  if (rest.startsWith("[[")) {
    const end = text.indexOf("]]", start + 2);
    if (end >= 0 && !text.slice(start, end).includes("\n")) return end + 2;
  }
  // A Markdown link or image destination (and its title) after `]`; the label stays prose.
  if (ch === "(" && text[start - 1] === "]") return pairedEnd(text, start, "(", ")", true);
  if (ch === "[") {
    const match = /^\[([^\]\r\n]*)\]/u.exec(text.slice(start, start + 512));
    if (match && (text[start - 1] === "]" || match[1].startsWith("^") ||
      (references.has(match[1].trim().toLowerCase()) && text[start + match[0].length] !== "("))) return start + match[0].length;
  }
  if (ch === "<") {
    const block = /^<(pre|code|script|style)(?=[\s/>])[^<>]*>/iu.exec(text.slice(start, start + 2048));
    if (block && !/\/\s*>$/u.test(block[0])) {
      const close = new RegExp(`</${block[1]}\\s*>`, "iu").exec(text.slice(start + block[0].length));
      return close ? start + block[0].length + close.index + close[0].length : text.length;
    }
  }
  if (ch === "$" && text[start - 1] !== "\\") {
    if (rest.startsWith("$$")) {
      const end = text.indexOf("$$", start + 2);
      if (end > start + 2) return end + 2;
    } else if (!/[\s\d$]/u.test(text[start + 1] || " ")) {
      // Inline math: one line, no space just inside either dollar, and no digit
      // after the closing one, so "$5 and $10" stays prose.
      const end = text.indexOf("$", start + 1);
      if (end > start + 1 && !/[\s\\]/u.test(text[end - 1]) && !/\d/u.test(text[end + 1] || "") &&
        !text.slice(start, end).includes("\n")) return end + 1;
    }
  }
  if (rest.startsWith("\\(") || rest.startsWith("\\[")) {
    const end = text.indexOf(rest[1] === "(" ? "\\)" : "\\]", start + 2);
    if (end >= 0) return end + 2;
  }
  // A whole quoted path, which may contain spaces and Han: the quotes are its edges.
  const closingQuote = { '"': '"', "'": "'", "“": "”", "‘": "’" }[ch];
  if (closingQuote && (start === 0 || !/[A-Za-z0-9_]/u.test(text[start - 1]))) {
    const close = text.indexOf(closingQuote, start + 1);
    const inner = close > start + 1 ? text.slice(start + 1, close) : "";
    if (inner && !inner.includes("\n") && inner.trim() === inner && (PATH_PREFIX.test(inner) || EXTENSION_END.test(inner))) return close + 1;
  }
  return urlEnd(text, start) || emailEnd(text, start) || pathEnd(text, start);
}

/** Non-overlapping spans; no placeholder is ever nested inside another one. */
export function splitLiterals(text) {
  const parts = [];
  const references = new Set([...text.matchAll(/^ {0,3}\[([^\]\r\n]+)\]:/gmu)].map((m) => m[1].trim().toLowerCase()));
  let plain = 0;
  for (let i = 0; i < text.length;) {
    const lineStart = i === 0 || text[i - 1] === "\n";
    const blockEnd = lineStart ? lineLiteralEnd(text, i) : 0;
    const end = blockEnd || inlineLiteralEnd(text, i, references);
    if (end > i) {
      if (plain < i) parts.push({ text: text.slice(plain, i), literal: false });
      const value = text.slice(i, end);
      parts.push({ text: value, literal: true, block: blockEnd > i && /^(?: {0,3}> ?)* {0,3}(?:`{3,}|~{3,})/u.test(value) });
      plain = i = end;
    } else i++;
  }
  if (plain < text.length) parts.push({ text: text.slice(plain), literal: false });
  return parts;
}

export function proseText(text) {
  return splitLiterals(text).filter((part) => !part.literal).map((part) => part.text).join(" ");
}

// What reads as prose: the text outside the whitelist, quoted spans and
// literal-like tokens. With `kept`, a quoted or literal-like span only counts as
// kept when that exact text occurs in `kept` (the source), so Chinese a translator
// invented is still prose. Placeholders (`__PT_…__`) are ignored.
function residual(text, kept) {
  const keep = (value) => kept === undefined || kept.includes(value);
  let rest = kept === undefined ? proseText(text) : text;
  // Checked against a source: its whitelisted literals, restored verbatim, are kept too.
  if (kept !== undefined) for (const part of splitLiterals(kept)) if (part.literal) rest = rest.split(part.text).join(" ");
  rest = rest.replace(/__PT_[a-f0-9]+_\d+__/gu, " ");
  // A quoted Chinese string (no ASCII letters) is a literal; a quoted English
  // sentence that names a Chinese file is still checked word by word.
  rest = rest.replace(QUOTED, (span) => HAN.test(span) && !/[A-Za-z]/u.test(span) && keep(span.slice(1, -1)) ? " " : span);
  return rest.split(TOKEN_SPLIT).filter((token) => {
    const bare = token.replace(EDGE_PUNCTUATION, "");
    return !(HAN.test(bare) && literalLike(bare) && keep(bare));
  }).join(" ");
}

/** Han literal-like tokens standing alone in the prose, such as " 中文说明.md ". */
export function hanLiterals(text) {
  return proseText(text).split(/\s+/u).map((token) => token.replace(EDGE_PUNCTUATION, ""))
    .filter((token) => HAN.test(token) && literalLike(token) && !/[，。；！？]/u.test(token));
}

/** The Chinese prose snippets in `text`; see `residual` for `kept`. */
export function strayHan(text, { kept } = {}) {
  if (!HAN.test(text)) return [];
  return [...new Set((residual(text, kept).match(/\p{Script=Han}[\p{Script=Han}\p{N}\s，、·]*/gu) || []).map((run) => run.trim()))];
}

export function needsTranslation(text, { output = false } = {}) {
  // These raw negative checks are safe and avoid scanning irrelevant text.
  if (!(output ? LATIN : HAN).test(text)) return false;
  const rest = residual(text);
  // An English prompt that only quotes or names Chinese literals stays as typed;
  // Chinese prose, or a prompt with no English words at all, is translated.
  if (!output) {
    if (HAN.test(rest)) return true;
    const words = proseText(text).split(TOKEN_SPLIT).filter((token) => !literalLike(token.replace(EDGE_PUNCTUATION, "")));
    return HAN.test(proseText(text)) && !LATIN.test(words.join(" "));
  }
  // An English answer that names a Chinese file or quotes a Chinese string is
  // still English; Chinese prose anywhere means it needs no translation.
  return LATIN.test(rest) && !HAN.test(rest);
}
