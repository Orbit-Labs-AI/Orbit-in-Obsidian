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
//
// The language gates set aside the masked spans and the names that are certainly
// not prose, then translate unless what is left is entirely in the source's other
// language: a prompt is skipped only when no Chinese prose remains, an answer only
// when no English prose remains. Uncertain text counts as prose, so a doubtful
// case costs one translation rather than a missed one.
export const LITERAL_RULES_VERSION = "literal-whitelist-v5";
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
// Spans that read as kept text inside a translation: quoted, backticked or path-like.
const QUOTED = /“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」|『[^』\n]*』|《[^》\n]*》|"[^"\n]*"|`[^`\n]*`/gu;
// A file extension at the end of a token, optionally :line:col. Strictly, an
// extension is all lower or all upper case: 环境.Thanks is a sentence running into
// the next one, not a file.
const FILE_END = /\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?)?$/u;
const STRICT_FILE_END = /\.(?:[a-z][a-z0-9]{0,9}|[A-Z][A-Z0-9]{0,9})(?::\d+(?::\d+)?)?$/u;
// Scheme names are short; the bound keeps these tests linear on long tokens.
const SCHEME_START = /^(?:[a-z][a-z\d+.-]{0,31}:\/\/|www\.)/iu;
const SCHEME_INSIDE = /[a-z][a-z\d+.-]{0,31}:\/\/|www\./iu;

// A token reads as a literal when it starts with a URL scheme, a path prefix or a
// mention, ends in a file extension (optionally :line:col), or joins ASCII and
// Chinese segments with code punctuation: 用户表_v2, LABEL=中文, 源码/src. Chinese
// glued before a URL (看看https://…) or inside a segment (test文件夹) is prose.
//
// `strict` is for the language gates, which may set aside only what is certainly
// not prose, so anything doubtful goes to the translator:
// - no Chinese glued straight to Latin letters (…/docs然后总结, 请查看data.csv), and
//   no `：` or `、` (我觉得这里有问题：src/app.ts, 配置、README.md);
// - a link or path whose last segment is Chinese needs a file extension or a
//   closing separator (~/文档/), since prose may run into it
//   (https://example.com/文档里的第三节, D:\备份里面);
// - a mention with Chinese is a short name (@张三), not a request run into one;
// - no address with a Chinese local part (作者@example.test);
// - `_` and `=` join identifiers and settings (用户表_v2, LABEL=中文), but `/`, `\`
//   and `#` without a prefix also join prose (中文/English, API/接口/文档, 问题#3).
function literalLike(token, { strict = false } = {}) {
  if (strict && (GLUED.test(token) || /[：、]/u.test(token))) return false;
  if (token.startsWith("@") && !/[\\/]/u.test(token)) {
    return !strict || !HAN.test(token) || /^@\p{Script=Han}{1,4}$/u.test(token);
  }
  if (SCHEME_START.test(token) || PATH_PREFIX.test(token) || token.startsWith("@")) {
    if (!strict || !HAN.test(token)) return true;
    return !HAN.test(token.split(/[\\/]/u).at(-1)) || STRICT_FILE_END.test(token) || /[\\/]$/u.test(token);
  }
  if (SCHEME_INSIDE.test(token)) return false;
  if (strict && token.includes("@")) return false;
  if ((strict ? STRICT_FILE_END : FILE_END).test(token)) return true;
  const segments = token.split(/[\\/=_#]/u);
  const joined = segments.length > 1 && segments.some((part) => /^[A-Za-z0-9.~+@%-]+$/u.test(part)) &&
    segments.every((part) => /^[A-Za-z0-9.~+@%-]*$/u.test(part) || /^[\p{Script=Han}\p{N}-]+$/u.test(part));
  return joined && (!strict || /[_=]/u.test(token));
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
// name or label (Markdown, Mermaid, Downloads, Token/Tokens). This small,
// case-sensitive exception is not a rule for arbitrary Titlecase words:
// Thanks, Done and unknown names remain prose. It only classifies output,
// never masks text or changes input/cache validation. Other plain words,
// including hyphenated ones and _emphasis_, remain prose. Every test here is
// anchored or scans once, including punctuation-wrapped names.
function identifierWord(word) {
  return /^[.'’_-]*(?:Markdown|Mermaid|Downloads|Tokens?)[.'’_-]*$/u.test(word) ||
    /^-{1,2}\p{Script=Latin}/u.test(word) || /^\.\p{Script=Latin}/u.test(word) || /[\d=]/u.test(word) ||
    /[\p{L}\p{N}]_[\p{L}\p{N}]/u.test(word) || /\p{Script=Latin}\.\p{Script=Latin}/u.test(word) ||
    /\p{Ll}\p{Lu}/u.test(word) || /^[.'’_-]*\p{Lu}{2,}s?[.'’_-]*$/u.test(word);
}

// Whether a gate residual still reads as English: it has an English prose word
// (two or more Latin letters, once links and paths are set aside, that is not an
// identifier), or it has no Chinese at all but some Latin word, as in "OK".
// Identifiers alone keep only a Chinese answer Chinese. Links are stripped token by
// token; a run longer than 512 characters keeps its links, since stripping them
// could take quadratic time, and their letters then err toward translating.
function readsAsEnglish(rest) {
  const words = [];
  for (const token of rest.split(/\s+/u)) {
    if (!LATIN.test(token)) continue;
    const text = token.length > 512 ? token : token.replace(LINK_RUN, " ");
    for (const word of text.match(/[\p{Script=Latin}\p{N}_.'’=-]+/gu) || []) {
      if (/\p{Script=Latin}{2}/u.test(word)) words.push(word);
    }
  }
  return words.some((word) => !identifierWord(word)) || (words.length > 0 && !HAN.test(rest));
}
// Brackets, quotes and sentence punctuation around a token. A translator asked to
// keep a name may put it in backticks or ASCII quotes, so those come off too.
const EDGE_START = /[\s(（【[{<“‘「『《`"']/u;
const EDGE_END = /[\s)）】\]}>.,;:!?，。；：！？、”’」』》`"']/u;
// Trimmed in linear time: a regex anchored at the end would rescan a long inner
// run of these characters from every position.
function trimEdges(token) {
  let from = 0, to = token.length;
  while (from < to && EDGE_START.test(token[from])) from++;
  while (to > from && EDGE_END.test(token[to - 1])) to--;
  return token.slice(from, to);
}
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

// What reads as prose: the text outside the whitelist, minus Placeholders
// (`__PT_…__`) and literal-like tokens.
// Without `kept` this is what the language gates read: only names that are
// certainly not prose are set aside, and quoted Chinese stays prose.
// With `kept` (the source) it is the stray check on a translation, which is
// lenient: a quoted or literal-like span copied verbatim from the source is kept,
// so a translator that keeps an uncertain name never blocks the prompt, while
// Chinese the translator invented is still prose.
function residual(text, kept) {
  const gate = kept === undefined;
  const keep = (value) => gate || kept.includes(value);
  let rest = gate ? proseText(text) : text;
  // Checked against a source: its whitelisted literals, restored verbatim, are kept too.
  if (!gate) for (const part of splitLiterals(kept)) if (part.literal) rest = rest.split(part.text).join(" ");
  rest = rest.replace(/__PT_[a-f0-9]+_\d+__/gu, " ");
  // A quoted Chinese string (no ASCII letters) copied from the source is kept; a
  // quoted English sentence that names a Chinese file is still checked word by word.
  if (!gate) rest = rest.replace(QUOTED, (span) => HAN.test(span) && !/[A-Za-z]/u.test(span) && keep(span.slice(1, -1)) ? " " : span);
  return rest.split(TOKEN_SPLIT).filter((token) => {
    const bare = trimEdges(token);
    return !(HAN.test(bare) && literalLike(bare, { strict: gate }) && keep(bare));
  }).join(" ");
}

/** Han names standing alone in the prose that are certainly not prose, such as " 中文说明.md ". */
export function hanLiterals(text) {
  return proseText(text).split(/\s+/u).map(trimEdges)
    .filter((token) => HAN.test(token) && literalLike(token, { strict: true }) && !/[，。；！？]/u.test(token));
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
  // A prompt stays as typed only when it is entirely English once code, math,
  // links, paths and names are set aside. Any Chinese prose, quoted or not, is
  // translated, and so is a prompt whose Chinese is all in names when it has no
  // English words either.
  if (!output) {
    if (HAN.test(rest)) return true;
    const words = proseText(text).split(TOKEN_SPLIT).filter((token) => !literalLike(trimEdges(token), { strict: true }));
    return HAN.test(proseText(text)) && !LATIN.test(words.join(" "));
  }
  // An answer needs no translation only when it is entirely Chinese once the same
  // literals, links and identifiers are set aside: one English prose word sends it
  // to the translator, which keeps the Chinese it already has.
  return readsAsEnglish(rest);
}
