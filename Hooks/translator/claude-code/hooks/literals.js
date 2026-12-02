// Generated from shared/literals.mjs; run npm run sync:shared. Do not edit.
// Host-neutral literal whitelist. Keep Node/host APIs out: Claude uses a generated
// in-plugin copy because Mods cannot import files outside the plugin directory.
//
// Identify literals before either translation: explicit code, math and links,
// quoted paths, and bounded filenames, paths, identifiers, settings and mentions.
// Uncertain glued text, JSON, HTML attributes and quoted prose stay visible to
// the translator. This is a preflight whitelist, not a review of model output.
//
// Input errs toward translating ambiguous prose. Display-only output has a
// separate, more tolerant literal pass and keeps already-Chinese sections.
// Both gates inspect exactly the spans that their translation request masks.
export const LITERAL_RULES_VERSION = "literal-whitelist-v9";
const HAN = /\p{Script=Han}/u;
const LATIN = /\p{Script=Latin}/u;
// Chinese and Latin letters touching with nothing between them, in either order.
const GLUED = /\p{Script=Han}\p{Script=Latin}|\p{Script=Latin}\p{Script=Han}/u;
// Characters an ASCII URL may contain (RFC 3986), and those of an ASCII path.
const URL_CHAR = /[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/u;
const PATH_CHAR = /[A-Za-z0-9\-._~+@%=,:\\/]/u;
// A file extension at the very end: a hard right edge even before Han prose.
const EXTENSION_END = /\.[A-Za-z][A-Za-z0-9]{0,9}$/u;
const PATH_PREFIX = /^(?:~[\\/]|\.{1,2}[\\/]|\/|[A-Za-z]:[\\/]|\\\\)/u;
// A file extension at the end of a token, optionally :line:col. An extension is
// all lower or all upper case: 环境.Thanks is a sentence running into the next
// one, not a file.
const STRICT_FILE_END = /\.(?:[a-z][a-z0-9]{0,9}|[A-Z][A-Z0-9]{0,9})(?::\d+(?::\d+)?)?$/u;
// Scheme names are short; the bound keeps these tests linear on long tokens.
const SCHEME_START = /^(?:[a-z][a-z\d+.-]{0,31}:\/\/|www\.)/iu;
const SCHEME_INSIDE = /[a-z][a-z\d+.-]{0,31}:\/\/|www\./iu;

// A token reads as a literal when it starts with a URL scheme, a path prefix or a
// mention, ends in a file extension (optionally :line:col), or joins ASCII and
// Chinese segments with code punctuation: 用户表_v2, LABEL=中文, 源码/src. Chinese
// glued before a URL (看看https://…) or inside a segment (test文件夹) is prose.
//
// Only what is certainly not prose is set aside:
// - no Chinese glued straight to Latin letters (…/docs然后总结, 请查看data.csv), and
//   no `：` or `、` (我觉得这里有问题：src/app.ts, 配置、README.md);
// - a link or path whose last segment is Chinese needs a file extension or a
//   closing separator (~/文档/), since prose may run into it
//   (https://example.com/文档里的第三节, D:\备份里面);
// - a mention with Chinese is a short name (@张三), not a request run into one;
// - no address with a Chinese local part (作者@example.test);
// - `_` and `=` join identifiers and settings (用户表_v2, LABEL=中文), but `/`, `\`
//   and `#` without a prefix also join prose (中文/English, API/接口/文档, 问题#3).
function literalLike(token) {
  if (GLUED.test(token) || /[：、]/u.test(token)) return false;
  if (token.startsWith("@") && !/[\\/]/u.test(token)) return !HAN.test(token) || /^@\p{Script=Han}{1,4}$/u.test(token);
  if (SCHEME_START.test(token) || PATH_PREFIX.test(token) || token.startsWith("@")) {
    return !HAN.test(token) || !HAN.test(token.split(/[\\/]/u).at(-1)) || STRICT_FILE_END.test(token) || /[\\/]$/u.test(token);
  }
  if (SCHEME_INSIDE.test(token) || token.includes("@")) return false;
  if (STRICT_FILE_END.test(token)) return true;
  const segments = token.split(/[\\/=_#]/u);
  return segments.length > 1 && segments.some((part) => /^[A-Za-z0-9.~+@%-]+$/u.test(part)) &&
    segments.every((part) => /^[A-Za-z0-9.~+@%-]*$/u.test(part) || /^[\p{Script=Han}\p{N}-]+$/u.test(part)) && /[_=]/u.test(token);
}

// ASCII URLs, addresses, mentions and paths may run straight into Chinese, but
// their letters are never English prose: the output gate drops them wherever they
// occur. A path needs a prefix or a file extension; a separator glued to a word
// starts a path only after Chinese and with a second separator (检查/tmp/test),
// so and/or, 前端/backend and clone/fork/download stay prose.
const LINK_RUN = new RegExp([
  String.raw`[a-z][a-z\d+.-]{0,31}:\/\/[^\s<>"'\p{Script=Han}（）【】，。；：！？、“”‘’]*`,
  String.raw`\bwww\.[^\s<>"'\p{Script=Han}（）【】，。；：！？、“”‘’]*`,
  String.raw`[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,63}`,
  String.raw`(?<![A-Za-z0-9_])[@#][A-Za-z0-9_][A-Za-z0-9_.\/-]*`,
  String.raw`(?<![\p{L}\p{N}_])(?:~|\.{1,2})?[\\/][A-Za-z0-9_.@%+~-]+(?:[\\/][A-Za-z0-9_.@%+~-]*)*`,
  String.raw`(?<=\p{Script=Han})[\\/][A-Za-z0-9_.@%+~-]+(?:[\\/][A-Za-z0-9_.@%+~-]*)+`,
  String.raw`(?<![\p{L}\p{N}_])[A-Za-z]:[\\/][A-Za-z0-9_.@%+~\\/-]*`,
  String.raw`[A-Za-z0-9_.@%+~-]+(?:[\\/][A-Za-z0-9_.@%+~-]+)*\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?)?`,
].join("|"), "giu");

// A Latin word that names something rather than saying something: an acronym
// (PR, APIs), camelCase or PascalCase (TeamHub, macOS), a flag or setting
// (--mode=production), a dotfile (.gitignore), or a word joined with digits, an
// inner underscore or an inner dot (v2, snake_case, Node.js), or an exact technical
// name or label (Markdown, Mermaid, Downloads, Token/Tokens), or a Chinese
// answer's exact OK acknowledgment (standalone OK still translates). This small,
// case-sensitive exception is not a rule for arbitrary capitalized words:
// Thanks, Done and uppercase instructions (DO NOT DELETE) remain prose. In Chinese output these spans are also masked;
// input/cache validation keeps the conservative base. Other plain words,
// including hyphenated ones and _emphasis_, remain prose. Every test here is
// anchored or scans once, including punctuation-wrapped names.
function identifierWord(word) {
  return /^[.'’_-]*(?:Markdown|Mermaid|Downloads|Tokens?|OK)[.'’_-]*$/u.test(word) ||
    /^-{1,2}\p{Script=Latin}/u.test(word) || /^\.\p{Script=Latin}/u.test(word) || /[\d=]/u.test(word) ||
    /[\p{L}\p{N}]_[\p{L}\p{N}]/u.test(word) || /\p{Script=Latin}\.\p{Script=Latin}/u.test(word) ||
    /\p{Ll}\p{Lu}/u.test(word) || /^[.'’_-]*(?:API|CLI|CPU|CSS|CSV|DNS|DOM|GPU|GUI|HTML|HTTP|HTTPS|ID|IO|IP|JSON|JWT|LLM|MCP|OS|PDF|PNG|PR|RAM|RPC|SDK|SQL|SSH|SSL|SVG|TCP|TLS|TUI|UI|URI|URL|USB|UTF|UX|XML|YAML)s?[.'’_-]*$/u.test(word);
}

const englishWords = (text) => text.match(/\p{Script=Latin}{2,}(?:['’]\p{Script=Latin}+)*/gu) || [];
const readsAsEnglish = (rest) => englishWords(rest).length > 0;

// Output can safely protect the ASCII part of a path glued to Chinese prose:
// unlike input, it never controls what a model receives. A single Titlecase name
// between Han prose in the same clause is also a label, not an English sentence.
// All these spans are actually masked, not merely deleted by a language gate.
function outputLiterals(text, contextual) {
  const spans = [];
  for (const match of text.matchAll(/\S+/gu)) {
    // Bound the legacy resource matcher; long opaque tokens stay visible.
    if (match[0].length > 512) continue;
    // Output-only hard-ended resources may touch Han prose. Preserve complete
    // multilingual paths rather than just their ASCII tail (src/中文Panel.vue).
    for (const resource of match[0].matchAll(/(?:[A-Za-z]:[\\/]|(?:~|\.{1,2})[\\/]|[\\/]{1,2}|[A-Za-z0-9_.~-]+[\\/])[\p{L}\p{N}\p{M}_.~+@%\\/-]+\.(?:[a-z][a-z0-9]{0,9}|[A-Z][A-Z0-9]{0,9})(?::\d+(?::\d+)?)?(?![A-Za-z0-9])/gu)) {
      spans.push({ start: match.index + resource.index, end: match.index + resource.index + resource[0].length });
    }
    for (const resource of match[0].matchAll(LINK_RUN)) {
      if (/^\\[^\\/.]+$/u.test(resource[0])) continue; // A lone regex escape is not a Windows path.
      spans.push({ start: match.index + resource.index, end: match.index + resource.index + resource[0].length });
    }
  }
  if (contextual) {
    for (const match of text.matchAll(/[\p{Script=Latin}\p{N}_.'’=-]+/gu)) {
      const word = match[0], start = match.index, end = start + word.length;
      const named = /^[A-Z][a-z]{1,30}$/u.test(word) &&
        /\p{Script=Han}[ \t]*$/u.test(text.slice(Math.max(0, start - 128), start)) &&
        /^[ \t]*\p{Script=Han}/u.test(text.slice(end, end + 128));
      if (LATIN.test(word) && (identifierWord(word) || named)) spans.push({ start, end });
    }
  }
  const parts = [];
  let at = 0;
  for (const { start, end } of spans.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (start < at) continue;
    if (start > at) parts.push({ text: text.slice(at, start), literal: false });
    parts.push({ text: text.slice(start, end), literal: true, block: false });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), literal: false });
  return parts;
}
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

// ASCII paths may have hard edges even inside otherwise ambiguous glued text.
// A lone separator right after Chinese may join two words (项目/Orbit, 前端/backend):
// it starts a path only when a second separator follows (在/Users/dev/a.md).
function pathEnd(text, start) {
  if (start > 0 && /[A-Za-z0-9_.~\-+@%:\\/<]/u.test(text[start - 1])) return 0; // not mid-word, not </tag>
  const prefix = /^(?:~[\\/]|\.{1,2}[\\/]|\/(?=[A-Za-z0-9_.~-])|[A-Za-z]:[\\/]|\\\\(?=[A-Za-z0-9])|@(?=[A-Za-z0-9_.~-]+\/))/u.exec(text.slice(start, start + 256));
  if (!prefix) return 0;
  const end = asciiRun(text, start, PATH_CHAR);
  if (end <= start + prefix[0].length || !clearRightEdge(text, start, end)) return 0;
  if (prefix[0] === "/" && start > 0 && HAN.test(text[start - 1]) && !/[\\/]/u.test(text.slice(start + 1, end))) return 0;
  return end;
}

// New unquoted forms need whole-token boundaries: never begin in a Han/Latin
// word or take just the filename-looking prefix of a larger, ambiguous token.
// Limit lookahead so a long near-match stays cheap, including nested brackets.
const TOKEN_LEFT = /[\s(（【[{“‘「『《"'，。；：！？、,;:!?]/u;
const TOKEN_RIGHT = /[\s)）】\]}>”’」』》"'，。；：！？、,;:!?]/u;
const BARE_RUN = /^[\p{L}\p{N}\p{M}._~+@%#=:\\/()（）【】[\]-]+/u;
// Without a script boundary, 打开中文说明.md can be a request rather than a
// filename. Common instruction leads are deliberately uncertain. Explicit code
// or a path prefix can disambiguate an actual filename with one of these leads.
const INSTRUCTION_LEAD = /^(?:请|麻烦|打开|查看|检查|阅读|修改|删除|更新|复制|移动|重命名|运行|访问|参考|比较|保留)(?=\p{Script=Han})/u;

function boundedLiteral(token) {
  // A Markdown label and destination are separate spans, not one bare path.
  if (/[：、]|\]\(/u.test(token)) return false;
  if (!/^[\p{L}\p{N}\p{M}._~+@%#=:\\/()（）【】[\]-]+$/u.test(token)) return false;
  // An apparent extension followed by Han can be an instruction between two
  // filenames (./old.ts改为new.ts). Leave that ambiguity visible, even though the
  // entire token also ends in an extension. Backticks disambiguate actual names.
  if (/\.[A-Za-z][A-Za-z0-9]{0,9}\p{Script=Han}/u.test(token)) return false;
  // Otherwise an explicit prefix and terminal extension protect mixed-script
  // segments (./src/组件Panel.vue), not bare glued requests like 请查看data.csv.
  if (STRICT_FILE_END.test(token) && (PATH_PREFIX.test(token) || SCHEME_START.test(token))) return true;
  if (GLUED.test(token)) return false;
  if (!PATH_PREFIX.test(token) && !SCHEME_START.test(token) && INSTRUCTION_LEAD.test(token)) return false;
  // Quoted values and formulas stay visible; do not mask just KEY= before a
  // quoted Chinese sentence, nor the first portion of an unwrapped expression.
  if (token.includes("=")) {
    if (!/^-{0,2}[A-Za-z_][A-Za-z\d_.-]*=[\p{L}\p{N}_.+%~@\\/-]+$/u.test(token)) return false;
    const value = token.slice(token.indexOf("=") + 1);
    return !HAN.test(value) || !/[\\/]/u.test(value) || STRICT_FILE_END.test(value) || /[\\/]$/u.test(value);
  }
  // Outer underscores may be Markdown emphasis, not identifier punctuation.
  if (!PATH_PREFIX.test(token) && !STRICT_FILE_END.test(token) && /^_|_$/u.test(token)) return false;
  if (literalLike(token)) return true;
  // Relative directories need multiple segments and a closing separator;
  // and/or, API/接口 and src/组件/按钮 remain ambiguous.
  if (/^[\p{L}\p{N}\p{M}_.~-]+(?:[\\/][\p{L}\p{N}\p{M}_.~-]+)+[\\/]$/u.test(token)) return true;
  // Syntactic identifiers only, not bare acronyms or Titlecase labels: OK is
  // still an English answer, and Markdown/Mermaid remain output-only names.
  return /^(?:[\p{L}\p{N}]+_)+[\p{L}\p{N}]+$/u.test(token) ||
    /^--?[A-Za-z][A-Za-z\d-]*$/u.test(token) ||
    /^\.[A-Za-z][A-Za-z\d_.-]*$/u.test(token) ||
    /^(?:[a-z]+|[A-Z][a-z]+)(?:[A-Z][a-z\d]*)+$/u.test(token) ||
    /^v\d+(?:\.\d+)*(?:-[A-Za-z\d.-]+)?$/u.test(token);
}

function tokenLiteralEnd(text, start) {
  if (start > 0 && !TOKEN_LEFT.test(text[start - 1])) return 0;
  if (!/[\p{L}\p{N}.~@#_\\/-]/u.test(String.fromCodePoint(text.codePointAt(start)))) return 0;
  const run = BARE_RUN.exec(text.slice(start, start + 513))?.[0];
  if (!run || run.length > 512) return 0;
  let end = start + run.length;
  while (end > start) {
    const last = text[end - 1];
    if (/[.,;:!?]/u.test(last)) { end--; continue; }
    const open = { ")": "(", "]": "[", "）": "（", "】": "【" }[last];
    const span = text.slice(start, end);
    if (open && span.split(last).length > span.split(open).length) { end--; continue; }
    break;
  }
  if (end < text.length && text[end] !== "." && !TOKEN_RIGHT.test(text[end])) return 0;
  return boundedLiteral(text.slice(start, end)) ? end : 0;
}

function quotedPath(inner) {
  if (!inner || inner.includes("\n") || inner.trim() !== inner || /[，。；！？、]/u.test(inner)) return false;
  if (PATH_PREFIX.test(inner)) return true;
  if (INSTRUCTION_LEAD.test(inner) || /^(?:please|read|open|check|inspect|rename|copy|move|see)\s/iu.test(inner)) return false;
  return STRICT_FILE_END.test(inner) && /^[\p{L}\p{N}\p{M} ._~+@%\\/()（）【】[\]-]+$/u.test(inner);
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

// A closing fence: a run of one fence character, then only spaces to the end of the line.
const CLOSING_FENCE = /^(?: {0,3}> ?)* {0,3}(`+|~+)[ \t\r]*$/u;
// The end tag of each raw block that inlineLiteralEnd recognizes. With the iu flags
// "ſ" (U+017F) matches "s", as it does when the opening tag is read.
const END_TAGS = { pre: /<\/pre\s*>/iu, code: /<\/code\s*>/iu, script: /<\/script\s*>/iu, style: /<\/style\s*>/iu };

// Block literals start a line: code fences and Markdown reference definitions.
function lineLiteralEnd(text, start) {
  const lineEnd = text.indexOf("\n", start);
  const end = lineEnd < 0 ? text.length : lineEnd;
  const line = text.slice(start, end);
  const fence = /^(?: {0,3}> ?)* {0,3}(`{3,}|~{3,})/u.exec(line);
  // A backtick fence's info string cannot contain backticks. In particular,
  // ```code``` is an inline span, not an unclosed fence swallowing later prose.
  if (fence && (fence[1][0] !== "`" || !line.slice(fence[0].length).includes("`"))) {
    // It closes with the opening character, repeated at least as many times.
    const closes = (row) => {
      const run = CLOSING_FENCE.exec(row)?.[1];
      return run !== undefined && run[0] === fence[1][0] && run.length >= fence[1].length;
    };
    let next = lineEnd < 0 ? text.length : lineEnd + 1;
    while (next < text.length) {
      const newline = text.indexOf("\n", next);
      const stop = newline < 0 ? text.length : newline;
      if (closes(text.slice(next, stop))) return stop;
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
      const close = END_TAGS[block[1].toLowerCase().replaceAll("ſ", "s")].exec(text.slice(start + block[0].length));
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
  const closingQuote = { '"': '"', "'": "'", "“": "”", "‘": "’", "「": "」", "『": "』", "《": "》" }[ch];
  if (closingQuote && (start === 0 || !/[A-Za-z0-9_]/u.test(text[start - 1]))) {
    const close = text.indexOf(closingQuote, start + 1);
    const inner = close > start + 1 ? text.slice(start + 1, close) : "";
    if (quotedPath(inner)) return close + 1;
  }
  return urlEnd(text, start) || emailEnd(text, start) || tokenLiteralEnd(text, start) || pathEnd(text, start);
}

/** Non-overlapping spans; no placeholder is ever nested inside another one. */
export function splitLiterals(text, { output = false, contextual, task = false } = {}) {
  let parts = [];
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
  if (task) parts = parts.flatMap((part) => {
    if (part.literal) return [part];
    return part.text.split(/(\{previous\})/u).filter(Boolean).map((text) => text === "{previous}"
      ? { text, literal: true, block: false } : { text, literal: false });
  });
  if (!output) return parts;
  contextual ??= parts.some((part) => !part.literal && HAN.test(part.text));
  return parts.flatMap((part) => part.literal ? [part] : outputLiterals(part.text, contextual));
}

export function proseText(text, options) {
  return splitLiterals(text, options).filter((part) => !part.literal).map((part) => part.text).join(" ");
}

// Source-only output plan. Cuts fall in prose, never inside a literal. Adjacent
// eligible units are coalesced into requests by the core, so an English paragraph
// costs one call, not one per line. Kept Chinese sections retain their exact bytes.
export function outputSegments(text, { task = false } = {}) {
  const literals = splitLiterals(text, { output: true, task }), cuts = new Set([0, text.length]);
  let offset = 0, residual = "";
  for (const part of literals) {
    residual += part.literal ? " ".repeat(part.text.length) : part.text;
    if (!part.literal) {
      for (const match of part.text.matchAll(/\r?\n|(?<=[.!?。！？])[ \t]*(?=[\p{Script=Han}A-Za-z])/gu)) {
        cuts.add(offset + match.index + match[0].length);
      }
    }
    offset += part.text.length;
  }
  const bounds = [...cuts].sort((a, b) => a - b), units = [];
  for (let i = 1; i < bounds.length; i++) {
    const start = bounds[i - 1], end = bounds[i], prose = residual.slice(start, end);
    units.push({ text: text.slice(start, end), prose, translate: readsAsEnglish(prose) });
  }
  // A brief English lead-in before an otherwise Chinese answer is not a reason
  // to translate the answer again. The bounded allowance does not exempt English
  // conclusions, substantial English sections or Chinese hidden inside literals.
  const firstHan = units.findIndex((unit) => HAN.test(unit.prose));
  if (!task && firstHan > 0) {
    const intro = units.slice(0, firstHan), body = units.slice(firstHan);
    const count = intro.reduce((sum, unit) => sum + englishWords(unit.prose).length, 0);
    if (count > 0 && count <= 12 && body.reduce((sum, unit) => sum + (unit.prose.match(/\p{Script=Han}/gu)?.length || 0), 0) >= 80 &&
        body.every((unit) => !unit.translate)) {
      for (const unit of intro) unit.translate = false;
    }
  }
  // Blank lines and literal-only units follow their neighboring prose instead
  // of becoming extra protected separators between every English paragraph.
  let previous = units.find((unit) => unit.translate || HAN.test(unit.prose))?.translate ?? false;
  for (const unit of units) {
    if (!HAN.test(unit.prose) && !readsAsEnglish(unit.prose)) unit.translate = previous;
    else previous = unit.translate;
  }
  const segments = [];
  for (const { text: source, translate } of units) {
    if (segments.at(-1)?.translate === translate) segments.at(-1).text += source;
    else segments.push({ text: source, translate });
  }
  return segments;
}

export function needsTranslation(text, { output = false, task = false } = {}) {
  if (!(output ? LATIN : HAN).test(text)) return false;
  // Input keeps the conservative scanner: quotes and uncertain glued prose are
  // never hidden merely because most of the prompt is already English.
  return output ? outputSegments(text, { task }).some((part) => part.translate) : HAN.test(proseText(text));
}
