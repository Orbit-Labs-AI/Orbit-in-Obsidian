import vm from "node:vm";
import { scanJavaScript } from "./comments.mjs";

export const ASCII_MAX_CODE_POINT = 0x7f;
export const BMP_MAX_CODE_POINT = 0xffff;

const NON_ASCII = /[^\u0000-\u007f]/;
const NON_ASCII_G = /[^\u0000-\u007f]/g;
const LINE_BREAK_CH = /[\n\r\u2028\u2029]/;
const HEX = /^[0-9a-fA-F]+$/;
const UNICODE_FLAGS = /[uv]/;
const POS_KEYS = new Set(["start", "end", "loc", "range"]);
const TAG_PUNCTS = new Set([")", "]", "}", "?."]);
const EXPR_WORDS = new Set(["return", "throw", "case", "default", "typeof", "void", "delete", "in", "instanceof", "new", "do", "else", "extends", "export"]);
const WRAP_PRE = "(function (require, module, exports) {\n\"use strict\";\n((module, exports) => {\n";
const WRAP_SUF = "\n});\n})";

const STR_READ = Object.freeze({ codeUnits: true, braceEscapes: true, lineContinuations: true, pairsEscapes: false });
const RE_READ = Object.freeze({ codeUnits: true, braceEscapes: false, lineContinuations: false, pairsEscapes: false });
const URE_READ = Object.freeze({ codeUnits: false, braceEscapes: true, lineContinuations: false, pairsEscapes: true });

export const isAscii = text => !NON_ASCII.test(text);
const isLineCode = c => c === 0x0a || c === 0x0d || c === 0x2028 || c === 0x2029;
const cpLen = cp => (cp > BMP_MAX_CODE_POINT ? 2 : 1);
const unitEsc = u => `\\u${u.toString(16).padStart(4, "0")}`;
const surrogatesOf = cp => { const o = cp - 0x10000; return [0xd800 + (o >> 10), 0xdc00 + (o & 0x3ff)]; };
const codeUnitEsc = cp => (cp > BMP_MAX_CODE_POINT ? surrogatesOf(cp).map(unitEsc).join("") : unitEsc(cp));
const codePointEsc = cp => (cp > BMP_MAX_CODE_POINT ? `\\u{${cp.toString(16)}}` : unitEsc(cp));

export function asciiJson(json) {
  const text = String(json);
  return isAscii(text) ? text : text.replace(NON_ASCII_G, ch => unitEsc(ch.charCodeAt(0)));
}

function escapeBody(body, escFn, dropLineSeps) {
  let out = "", i = 0;
  while (i < body.length) {
    const u = body.charCodeAt(i);
    if (u === 0x5c && i + 1 < body.length) {
      const next = body.codePointAt(i + 1);
      if (dropLineSeps && (next === 0x2028 || next === 0x2029)) i += 2;
      else if (next > ASCII_MAX_CODE_POINT) { out += escFn(next); i += 1 + cpLen(next); }
      else { out += body.slice(i, i + 2); i += 2; }
    } else if (u > ASCII_MAX_CODE_POINT) {
      const cp = body.codePointAt(i);
      out += escFn(cp);
      i += cpLen(cp);
    } else {
      out += body[i++];
    }
  }
  return out;
}

const escapeName = name => [...name].map(ch => { const cp = ch.codePointAt(0); return cp > ASCII_MAX_CODE_POINT ? codePointEsc(cp) : ch; }).join("");
const asciiGap = gap => (isAscii(gap) ? gap : [...gap].map(ch => { const cp = ch.codePointAt(0); return cp <= ASCII_MAX_CODE_POINT ? ch : cp === 0x2028 || cp === 0x2029 ? "\n" : " "; }).join(""));

function mayBeTagged(prev) {
  if (!prev) return false;
  if (prev.type === "punct") return TAG_PUNCTS.has(prev.value);
  if (prev.type === "template") return !prev.value.endsWith("${");
  if (prev.type === "name") return !EXPR_WORDS.has(prev.value);
  return true;
}

function templateParts(tok, prev, open) {
  const opens = tok.value.startsWith("`"), cont = tok.value.endsWith("${");
  const untagged = opens ? !mayBeTagged(prev) : open[open.length - 1];
  if (opens && cont) open.push(untagged);
  if (!opens && !cont) open.pop();
  const cLen = cont ? 2 : 1;
  return { untagged: untagged === true, open: tok.value[0], body: tok.value.slice(1, -cLen), close: tok.value.slice(-cLen) };
}

function regExpParts(val) {
  const close = val.lastIndexOf("/"), flags = val.slice(close + 1);
  return { body: val.slice(1, close), flags, unicodeSets: UNICODE_FLAGS.test(flags) };
}

function asciiToken(tok, prev, open) {
  if (tok.type === "template") {
    const p = templateParts(tok, prev, open);
    if (!p.untagged || isAscii(tok.value)) return { text: tok.value, kept: !p.untagged };
    return { text: `${p.open}${escapeBody(p.body, codePointEsc, true)}${p.close}`, kept: false };
  }
  if (isAscii(tok.value)) return { text: tok.value, kept: false };
  if (tok.type === "string") return { text: `${tok.value[0]}${escapeBody(tok.value.slice(1, -1), codePointEsc, true)}${tok.value.at(-1)}`, kept: false };
  if (tok.type === "regex") {
    const { body, flags, unicodeSets } = regExpParts(tok.value);
    return { text: `/${escapeBody(body, unicodeSets ? codePointEsc : codeUnitEsc, false)}/${flags}`, kept: false };
  }
  return { text: tok.type === "name" ? escapeName(tok.value) : tok.value, kept: false };
}

export function asciiJavaScript(source) {
  const text = String(source);
  if (isAscii(text)) return text;
  const { comments, tokens } = scanJavaScript(text);
  const out = [], open = [];
  let cursor = 0, ci = 0;
  const push = (piece, origin) => {
    if (!isAscii(piece)) throw new Error(`The ASCII escape left a non-ASCII character in ${origin} at offset ${cursor}`);
    out.push(piece);
  };
  const gapTo = end => {
    while (ci < comments.length && comments[ci].start < end) {
      const c = comments[ci++];
      push(asciiGap(text.slice(cursor, c.start)), "whitespace");
      out.push(text.slice(c.start, c.end));
      cursor = c.end;
    }
    push(asciiGap(text.slice(cursor, end)), "whitespace");
    cursor = end;
  };
  tokens.forEach((tok, idx) => {
    gapTo(tok.start);
    const { text: esc, kept } = asciiToken(tok, tokens[idx - 1], open);
    if (kept) out.push(esc); else push(esc, `a ${tok.type} token`);
    cursor = tok.end;
  });
  gapTo(text.length);
  return out.join("");
}

function readEscape(body, i, reading) {
  if (body[i + 1] !== "u") return null;
  if (body[i + 2] === "{" && reading.braceEscapes) {
    const close = body.indexOf("}", i + 3), d = close < 0 ? "" : body.slice(i + 3, close);
    return HEX.test(d) ? { value: parseInt(d, 16), end: close + 1 } : null;
  }
  const d = body.slice(i + 2, i + 6);
  if (d.length !== 4 || !HEX.test(d)) return null;
  const v = parseInt(d, 16), end = i + 6;
  if (reading.pairsEscapes && v >= 0xd800 && v <= 0xdbff && body[end] === "\\" && body[end + 1] === "u") {
    const td = body.slice(end + 2, end + 6);
    const t = td.length === 4 && HEX.test(td) ? parseInt(td, 16) : -1;
    if (t >= 0xdc00 && t <= 0xdfff) return { value: 0x10000 + ((v - 0xd800) << 10) + (t - 0xdc00), end: end + 6 };
  }
  return { value: v, end };
}

export function literalMeaning(body, reading = STR_READ) {
  const items = [];
  let raw = "", i = 0;
  const pushVal = cp => {
    if (raw) { items.push(raw); raw = ""; }
    if (reading.codeUnits && cp > BMP_MAX_CODE_POINT) items.push(...surrogatesOf(cp));
    else items.push(cp);
  };
  while (i < body.length) {
    const u = body.charCodeAt(i);
    if (u === 0x5c && i + 1 < body.length) {
      const next = body.codePointAt(i + 1);
      if (reading.lineContinuations && isLineCode(next)) { i += body[i + 1] === "\r" && body[i + 2] === "\n" ? 3 : 2; continue; }
      const esc = readEscape(body, i, reading);
      if (esc) {
        if (esc.value > ASCII_MAX_CODE_POINT) pushVal(esc.value); else raw += body.slice(i, esc.end);
        i = esc.end;
      } else if (next > ASCII_MAX_CODE_POINT) { pushVal(next); i += 1 + cpLen(next); }
      else { raw += body.slice(i, i + 2); i += 2; }
    } else if (u > ASCII_MAX_CODE_POINT) {
      const cp = body.codePointAt(i);
      pushVal(cp);
      i += cpLen(cp);
    } else {
      raw += body[i++];
    }
  }
  if (raw) items.push(raw);
  return JSON.stringify(items);
}

export const regExpMeaning = (pattern, flags) => literalMeaning(pattern, UNICODE_FLAGS.test(flags) ? URE_READ : RE_READ);
const decodeName = name => name.replace(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})/g, (_, b, p) => String.fromCodePoint(parseInt(b ?? p, 16)));

function tokenMeanings(text) {
  const { tokens } = scanJavaScript(text), open = [];
  return tokens.map((tok, i) => {
    const prev = tokens[i - 1], nl = prev && LINE_BREAK_CH.test(text.slice(prev.end, tok.start)) ? "\n" : "";
    if (tok.type === "template") {
      const p = templateParts(tok, prev, open);
      return p.untagged ? `${nl}template:${p.open}${literalMeaning(p.body)}${p.close}` : `${nl}template-raw:${tok.value}`;
    }
    if (tok.type === "string") return `${nl}string:${literalMeaning(tok.value.slice(1, -1))}`;
    if (tok.type === "regex") { const { body, flags } = regExpParts(tok.value); return `${nl}regex:${flags}:${regExpMeaning(body, flags)}`; }
    return `${nl}${tok.type}:${tok.type === "name" ? decodeName(tok.value) : tok.value}`;
  });
}

function treeDiff(a, b, inTag = false, trail = "Program") {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return trail;
    for (let i = 0; i < a.length; i++) { const d = treeDiff(a[i], b[i], inTag, `${trail}[${i}]`); if (d) return d; }
    return null;
  }
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return Object.is(a, b) ? null : trail;
  if (a.type !== b.type) return `${trail}.type`;
  if (a.type === "Literal") {
    if (Boolean(a.regex) !== Boolean(b.regex)) return trail;
    if (a.regex) return a.regex.flags !== b.regex.flags ? `${trail}.regex.flags` : regExpMeaning(a.regex.pattern, a.regex.flags) === regExpMeaning(b.regex.pattern, b.regex.flags) ? null : `${trail}.regex.pattern`;
    if (typeof a.value === "string" || typeof b.value === "string") return a.value === b.value ? null : `${trail}.value`;
    if (a.raw !== b.raw || a.bigint !== b.bigint) return `${trail}.raw`;
    return Object.is(a.value, b.value) || typeof a.value === "bigint" ? null : `${trail}.value`;
  }
  if (a.type === "TemplateElement") {
    if (a.tail !== b.tail || a.value.cooked !== b.value.cooked) return `${trail}.value.cooked`;
    return inTag && a.value.raw !== b.value.raw ? `${trail}.value.raw` : null;
  }
  const ak = Object.keys(a).filter(k => !POS_KEYS.has(k)), bk = Object.keys(b).filter(k => !POS_KEYS.has(k));
  if (ak.length !== bk.length || ak.some(k => !Object.hasOwn(b, k))) return `${trail} keys`;
  for (const k of ak) {
    const childTag = (a.type === "TaggedTemplateExpression" && k === "quasi") || (a.type === "TemplateLiteral" && k === "quasis" && inTag);
    const d = treeDiff(a[k], b[k], childTag, `${trail}.${k}`);
    if (d) return d;
  }
  return null;
}

const v8Err = text => { try { new vm.Script(`${WRAP_PRE}${text}${WRAP_SUF}`, { filename: "shipped-module.js" }); return ""; } catch (e) { return String(e?.message || e); } };

export function proveShippedJavaScript(before, after, { acorn = null } = {}) {
  const problems = [], checks = [], bStr = String(before), aStr = String(after);
  let beforeTree = null;
  if (acorn) try { beforeTree = acorn.parse(`${WRAP_PRE}${bStr}${WRAP_SUF}`, { ecmaVersion: "latest", sourceType: "script" }); } catch {}
  if (beforeTree) {
    checks.push(`acorn ${acorn.version}`);
    try {
      const diff = treeDiff(beforeTree, acorn.parse(`${WRAP_PRE}${aStr}${WRAP_SUF}`, { ecmaVersion: "latest", sourceType: "script" }));
      if (diff) problems.push(`the syntax trees differ apart from raw text at ${diff}`);
    } catch (e) { problems.push(`acorn rejects the output: ${e.message}`); }
    return { ok: !problems.length, problems, checks };
  }
  checks.push("tokens");
  try {
    const l = tokenMeanings(bStr), r = tokenMeanings(aStr);
    let at = 0;
    while (at < l.length && at < r.length && l[at] === r[at]) at++;
    if (at < l.length || at < r.length) problems.push(`the tokens differ in meaning at token ${at}: ${JSON.stringify(l.slice(at, at + 2))} became ${JSON.stringify(r.slice(at, at + 2))}`);
  } catch (e) { problems.push(`the tokens cannot be compared: ${e.message}`); }
  checks.push("v8");
  const err = v8Err(aStr);
  if (err) problems.push(v8Err(bStr) ? `V8 rejects the module as written too, so nothing can be proven: ${err}` : `V8 rejects the output: ${err}`);
  return { ok: !problems.length, problems, checks };
}
