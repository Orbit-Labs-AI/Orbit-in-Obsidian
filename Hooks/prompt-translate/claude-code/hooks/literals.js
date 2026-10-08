// Generated from shared/literals.mjs; run npm run sync:literals. Do not edit.
// Host-neutral literal scanner. Keep Node/host APIs out: Claude uses a generated
// in-plugin copy because Mods cannot import files outside the plugin directory.
export const LITERAL_RULES_VERSION = "literal-protection-v3";
const HAN = /\p{Script=Han}/u;
const LATIN = /\p{Script=Latin}/u;
const TOKEN_BREAK = /[\s<>"'`，。！？；：、「」『』,;]/u;
const BOUNDARY = /[\s([{<>"'`=:，。！？；：、（）【】「」『』]/u;

// Only trim punctuation outside the resource, never balanced URL/path brackets.
function resourceToken(text, start) {
  let end = start;
  const brackets = [], pairs = { "(": ")", "[": "]", "{": "}", "（": "）", "【": "】" };
  while (end < text.length && !TOKEN_BREAK.test(text[end])) {
    const ch = text[end];
    if (pairs[ch]) {
      if (end === start) break; // Surrounding Markdown/prose is not part of a URL.
      if (!brackets.length && !/[\\/.@:]/u.test(text.slice(start, end))) {
        const close = text.indexOf(pairs[ch], end + 1);
        // A bracket can be part of a basename (Report(final).md), not an
        // arbitrary prose wrapper whose contents happen to contain a URL.
        if (close < 0 || !/^(?:\.[a-z][a-z\d]*|[\\/])/iu.test(text.slice(close + 1))) break;
      }
      brackets.push(pairs[ch]);
    } else if (")]}）】".includes(ch)) {
      if (brackets.at(-1) !== ch) break;
      brackets.pop();
    }
    end++;
  }
  let value = text.slice(start, end).replace(/[.!?:]+$/u, "");
  for (;;) {
    const close = value.at(-1), open = { ")": "(", "]": "[", "}": "{" }[close];
    if (!open || value.split(close).length <= value.split(open).length) break;
    value = value.slice(0, -1).replace(/[.!?:]+$/u, "");
  }
  return value;
}

function isResource(value) {
  if (!value || /[\r\n]/u.test(value)) return false;
  if (/^(?:[a-z][a-z\d+.-]*:\/\/|mailto:|www\.)/iu.test(value)) return true;
  if (/^[^\s@]+@[^\s@]+\.[\p{L}]{2,}$/u.test(value)) return true;
  if (/^(?:@|~\/|\.{1,2}[\\/]|\/|[a-z]:[\\/]|\\\\)\S/iu.test(value)) return true;
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/u.test(value)) return true;
  if (/^\.[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(value)) return true;
  if (/\.[a-z][a-z\d]{0,15}(?::\d+(?::\d+)?)?$/iu.test(value)) return true;
  // A bare Han/Han phrase is ambiguous prose, not reliably a directory. Use
  // backticks for those; ASCII path segments or an explicit prefix disambiguate.
  return !/\s/u.test(value) && /[\\/]/u.test(value) && /[a-z\d_.-]/iu.test(value);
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
  // Reference identifiers, destinations and titles must continue matching uses.
  if (/^ {0,3}\[(?!\^)[^\]\r\n]+\]:[ \t]*\S/u.test(line)) {
    // A reference title may occupy the next line, but not after an existing title.
    if (lineEnd >= 0 && /^ {0,3}\[[^\]]+\]:[ \t]*(?:<[^>\r\n]*>|\S+)[ \t]*\r?$/u.test(line)) {
      const title = /^[ \t]*(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\((?:\\.|[^)\\\r\n])*\))[ \t]*\r?(?=\n|$)/u.exec(text.slice(lineEnd + 1));
      if (title) return lineEnd + 1 + title[0].length;
    }
    return end;
  }
  // Indented code is recognized only at a paragraph boundary (not list prose).
  const before = text.slice(0, start);
  if (/^(?: {4}|\t)[ \t]*\S/u.test(line) && (start === 0 || /\n[ \t]*\r?\n$/u.test(before))) {
    let next = lineEnd < 0 ? text.length : lineEnd + 1, stop = end;
    while (next < text.length) {
      const newline = text.indexOf("\n", next), last = newline < 0 ? text.length : newline;
      if (!/^(?: {4}|\t)/u.test(text.slice(next, last))) break;
      stop = last; next = last + 1;
    }
    return stop;
  }
  return 0;
}

function inlineLiteralEnd(text, start, references) {
  const rest = text.slice(start), ch = text[start];
  if (ch === "`") {
    const run = /^`+/u.exec(rest)[0];
    let next = start + run.length;
    while ((next = text.indexOf(run, next)) >= 0) {
      if (text[next - 1] !== "`" && text[next + run.length] !== "`") return next + run.length;
      next += run.length;
    }
  }
  if (rest.startsWith("[[")) {
    const end = text.indexOf("]]", start + 2);
    if (end >= 0 && !text.slice(start, end).includes("\n")) return end + 2;
  }
  if (ch === "(") {
    // Keep the destination/title opaque; the Markdown link label stays prose.
    if (text[start - 1] === "]") return pairedEnd(text, start, "(", ")", true);
  }
  if (ch === "[") {
    const match = /^\[([^\]\r\n]*)\]/u.exec(rest);
    if (match && (text[start - 1] === "]" || match[1].startsWith("^") ||
      (references.has(match[1].trim().toLowerCase()) && text[start + match[0].length] !== "("))) return start + match[0].length;
  }
  if (rest.startsWith("<!--")) {
    const end = text.indexOf("-->", start + 4);
    return end < 0 ? text.length : end + 3;
  }
  if (ch === "<") {
    const tag = /^(?:<\/?[a-z][\w:-]*(?:\s+(?:[^"'<>]|"[^"]*"|'[^']*')*)?\s*\/?>|<[^<>\s]+>)/iu.exec(rest);
    if (tag) {
      const block = /^<(pre|code|script|style)(?=[\s/>])/iu.exec(tag[0]);
      if (block && !/\/\s*>$/u.test(tag[0])) {
        const close = new RegExp(`</${block[1]}\\s*>`, "iu").exec(rest.slice(tag[0].length));
        return close ? start + tag[0].length + close.index + close[0].length : text.length;
      }
      return start + tag[0].length;
    }
  }
  if (ch === "{" || ch === "[") {
    const end = pairedEnd(text, start, ch, ch === "{" ? "}" : "]");
    if (end) {
      try { JSON.parse(text.slice(start, end)); return end; } catch { /* Not JSON: keep prose. */ }
    }
  }
  if (ch === "$" && text[start - 1] !== "\\") {
    const delimiter = rest.startsWith("$$") ? "$$" : "$";
    if (delimiter === "$$" || !/[\s\d]/u.test(text[start + 1] || " ")) {
      const end = text.indexOf(delimiter, start + delimiter.length);
      if (end > start + delimiter.length && (delimiter === "$$" || !text.slice(start, end).includes("\n"))) return end + delimiter.length;
    }
  }
  if (rest.startsWith("\\(") || rest.startsWith("\\[")) {
    const end = text.indexOf(rest[1] === "(" ? "\\)" : "\\]", start + 2);
    if (end >= 0) return end + 2;
  }
  const closingQuote = { '"': '"', "'": "'", "“": "”", "‘": "’" }[ch];
  if (closingQuote) {
    let end = start + 1;
    while (end < text.length && text[end] !== "\n") {
      if (text[end] === "\\" && closingQuote !== "”" && closingQuote !== "’") { end += 2; continue; }
      if (text[end] === closingQuote) break;
      end++;
    }
    if (text[end] === closingQuote && isResource(text.slice(start + 1, end))) return end + 1;
  }
  if ((start === 0 || BOUNDARY.test(text[start - 1])) && /^[\p{L}\p{N}_.~@/\\-]/u.test(rest)) {
    const assignment = /^(?:--[\w-]+|[a-z_][\w.-]*)=/iu.exec(rest);
    if (assignment) {
      const valueStart = start + assignment[0].length;
      const quoted = /^(?:"(?:\\.|[^"\\])*"|'[^']*')/u.exec(text.slice(valueStart));
      const value = quoted?.[0] || resourceToken(text, valueStart);
      if (value) return valueStart + value.length;
    }
    const token = resourceToken(text, start);
    if (isResource(token)) return start + token.length;
  }
  return 0;
}

/** Non-overlapping spans; no placeholder is ever nested inside another one. */
export function splitLiterals(text) {
  const parts = [];
  const references = new Set([...text.matchAll(/^ {0,3}\[([^\]\r\n]+)\]:/gmu)].map((m) => m[1].trim().toLowerCase()));
  let plain = 0;
  for (let i = 0; i < text.length;) {
    const end = (i === 0 || text[i - 1] === "\n" ? lineLiteralEnd(text, i) : 0) || inlineLiteralEnd(text, i, references);
    if (end > i) {
      if (plain < i) parts.push({ text: text.slice(plain, i), literal: false });
      parts.push({ text: text.slice(i, end), literal: true });
      plain = i = end;
    } else i++;
  }
  if (plain < text.length) parts.push({ text: text.slice(plain), literal: false });
  return parts;
}

export function proseText(text) {
  return splitLiterals(text).filter((part) => !part.literal).map((part) => part.text).join(" ");
}

export function needsTranslation(text, { output = false } = {}) {
  // These raw negative checks are safe and avoid scanning irrelevant text.
  if (!(output ? LATIN : HAN).test(text)) return false;
  const prose = proseText(text);
  return output ? !HAN.test(prose) && LATIN.test(prose) : HAN.test(prose);
}
