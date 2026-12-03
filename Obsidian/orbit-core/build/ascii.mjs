import vm from "node:vm";
import { scanJavaScript } from "./comments.mjs";

export const ASCII_MAX_CODE_POINT = 0x7f;
export const BMP_MAX_CODE_POINT = 0xffff;

const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;
const BACKSLASH = 0x5c;
const LEAD_SURROGATE_FIRST = 0xd800;
const LEAD_SURROGATE_LAST = 0xdbff;
const TRAIL_SURROGATE_FIRST = 0xdc00;
const TRAIL_SURROGATE_LAST = 0xdfff;
const SUPPLEMENTARY_PLANE_FIRST = 0x10000;
const SURROGATE_PAYLOAD_BITS = 10;
const SURROGATE_PAYLOAD_MASK = 0x3ff;
const CODE_UNIT_HEX_DIGITS = 4;
const NON_ASCII = /[^\u0000-\u007f]/;
const NON_ASCII_CODE_UNITS = /[^\u0000-\u007f]/g;
const LINE_BREAK_CHARACTER = /[\n\r\u2028\u2029]/;
const HEX_DIGITS = /^[0-9a-fA-F]+$/;
const UNICODE_SETS_FLAGS = /[uv]/;
const POSITION_KEYS = new Set(["start", "end", "loc", "range"]);
const PUNCTUATORS_BEFORE_TAG = new Set([")", "]", "}", "?."]);
const RESERVED_WORDS_BEFORE_EXPRESSION = new Set([
  "return", "throw", "case", "default", "typeof", "void", "delete", "in", "instanceof", "new", "do", "else", "extends", "export",
]);
const BUNDLED_MODULE_PREFIX = "(function (require, module, exports) {\n\"use strict\";\n((module, exports) => {\n";
const BUNDLED_MODULE_SUFFIX = "\n});\n})";

const STRING_READING = Object.freeze({ codeUnits: true, braceEscapes: true, lineContinuations: true, pairsEscapes: false });
const REGEXP_READING = Object.freeze({ codeUnits: true, braceEscapes: false, lineContinuations: false, pairsEscapes: false });
const UNICODE_REGEXP_READING = Object.freeze({ codeUnits: false, braceEscapes: true, lineContinuations: false, pairsEscapes: true });

export const isAscii = text => !NON_ASCII.test(text);
const isLeadSurrogate = unit => unit >= LEAD_SURROGATE_FIRST && unit <= LEAD_SURROGATE_LAST;
const isTrailSurrogate = unit => unit >= TRAIL_SURROGATE_FIRST && unit <= TRAIL_SURROGATE_LAST;
const isLineTerminatorCode = code => code === 0x0a || code === 0x0d || code === LINE_SEPARATOR || code === PARAGRAPH_SEPARATOR;
const characterLength = codePoint => (codePoint > BMP_MAX_CODE_POINT ? 2 : 1);
const hexOf = (value, digits) => value.toString(16).padStart(digits, "0");
const unitEscape = unit => `\\u${hexOf(unit, CODE_UNIT_HEX_DIGITS)}`;

function surrogatesOf(codePoint) {
  const offset = codePoint - SUPPLEMENTARY_PLANE_FIRST;
  return [LEAD_SURROGATE_FIRST + (offset >> SURROGATE_PAYLOAD_BITS), TRAIL_SURROGATE_FIRST + (offset & SURROGATE_PAYLOAD_MASK)];
}

function codeUnitEscapes(codePoint) {
  return codePoint > BMP_MAX_CODE_POINT ? surrogatesOf(codePoint).map(unitEscape).join("") : unitEscape(codePoint);
}

function codePointEscape(codePoint) {
  return codePoint > BMP_MAX_CODE_POINT ? `\\u{${codePoint.toString(16)}}` : unitEscape(codePoint);
}

export function asciiJson(json) {
  const text = String(json);
  return isAscii(text) ? text : text.replace(NON_ASCII_CODE_UNITS, character => unitEscape(character.charCodeAt(0)));
}

function escapedLiteralBody(body, escapeOf, dropsEscapedLineSeparators) {
  let escaped = "";
  let index = 0;
  while (index < body.length) {
    const unit = body.charCodeAt(index);
    if (unit === BACKSLASH && index + 1 < body.length) {
      const next = body.codePointAt(index + 1);
      if (dropsEscapedLineSeparators && (next === LINE_SEPARATOR || next === PARAGRAPH_SEPARATOR)) {
        index += 2;
      } else if (next > ASCII_MAX_CODE_POINT) {
        escaped += escapeOf(next);
        index += 1 + characterLength(next);
      } else {
        escaped += body.slice(index, index + 2);
        index += 2;
      }
      continue;
    }
    if (unit > ASCII_MAX_CODE_POINT) {
      const codePoint = body.codePointAt(index);
      escaped += escapeOf(codePoint);
      index += characterLength(codePoint);
      continue;
    }
    escaped += body[index];
    index++;
  }
  return escaped;
}

function escapedName(name) {
  let escaped = "";
  for (const character of name) {
    const codePoint = character.codePointAt(0);
    escaped += codePoint > ASCII_MAX_CODE_POINT ? codePointEscape(codePoint) : character;
  }
  return escaped;
}

function asciiGap(gap) {
  if (isAscii(gap)) return gap;
  let replaced = "";
  for (const character of gap) {
    const codePoint = character.codePointAt(0);
    if (codePoint <= ASCII_MAX_CODE_POINT) replaced += character;
    else replaced += codePoint === LINE_SEPARATOR || codePoint === PARAGRAPH_SEPARATOR ? "\n" : " ";
  }
  return replaced;
}

function mayBeTagged(previous) {
  if (previous === undefined) return false;
  if (previous.type === "punct") return PUNCTUATORS_BEFORE_TAG.has(previous.value);
  if (previous.type === "template") return !previous.value.endsWith("${");
  if (previous.type === "name") return !RESERVED_WORDS_BEFORE_EXPRESSION.has(previous.value);
  return true;
}

function templateParts(token, previous, openTemplates) {
  const opens = token.value.startsWith("`");
  const continues = token.value.endsWith("${");
  const untagged = opens ? !mayBeTagged(previous) : openTemplates[openTemplates.length - 1];
  if (opens && continues) openTemplates.push(untagged);
  if (!opens && !continues) openTemplates.pop();
  const closeLength = continues ? 2 : 1;
  return {
    untagged: untagged === true,
    open: token.value.slice(0, 1),
    body: token.value.slice(1, token.value.length - closeLength),
    close: token.value.slice(token.value.length - closeLength),
  };
}

function regExpParts(value) {
  const close = value.lastIndexOf("/");
  const flags = value.slice(close + 1);
  return { body: value.slice(1, close), flags, unicodeSets: UNICODE_SETS_FLAGS.test(flags) };
}

function asciiToken(token, previous, openTemplates) {
  if (token.type === "template") {
    const parts = templateParts(token, previous, openTemplates);
    if (!parts.untagged || isAscii(token.value)) return { text: token.value, kept: !parts.untagged };
    return { text: `${parts.open}${escapedLiteralBody(parts.body, codePointEscape, true)}${parts.close}`, kept: false };
  }
  if (isAscii(token.value)) return { text: token.value, kept: false };
  if (token.type === "string") {
    return { text: `${token.value[0]}${escapedLiteralBody(token.value.slice(1, -1), codePointEscape, true)}${token.value[token.value.length - 1]}`, kept: false };
  }
  if (token.type === "regex") {
    const { body, flags, unicodeSets } = regExpParts(token.value);
    return { text: `/${escapedLiteralBody(body, unicodeSets ? codePointEscape : codeUnitEscapes, false)}/${flags}`, kept: false };
  }
  if (token.type === "name") return { text: escapedName(token.value), kept: false };
  return { text: token.value, kept: false };
}

export function asciiJavaScript(source) {
  const text = String(source);
  if (isAscii(text)) return text;
  const { comments, tokens } = scanJavaScript(text);
  const pieces = [];
  const openTemplates = [];
  let cursor = 0;
  let commentIndex = 0;
  const appendEscaped = (piece, origin) => {
    if (!isAscii(piece)) throw new Error(`The ASCII escape left a non-ASCII character in ${origin} at offset ${cursor}`);
    pieces.push(piece);
  };
  const appendGapUntil = end => {
    while (commentIndex < comments.length && comments[commentIndex].start < end) {
      const comment = comments[commentIndex++];
      appendEscaped(asciiGap(text.slice(cursor, comment.start)), "whitespace");
      pieces.push(text.slice(comment.start, comment.end));
      cursor = comment.end;
    }
    appendEscaped(asciiGap(text.slice(cursor, end)), "whitespace");
    cursor = end;
  };
  tokens.forEach((token, index) => {
    appendGapUntil(token.start);
    const { text: escaped, kept } = asciiToken(token, tokens[index - 1], openTemplates);
    if (kept) pieces.push(escaped);
    else appendEscaped(escaped, `a ${token.type} token`);
    cursor = token.end;
  });
  appendGapUntil(text.length);
  return pieces.join("");
}

function readEscapedValue(body, index, reading) {
  const marker = body[index + 1];
  if (marker === "u" && body[index + 2] === "{" && reading.braceEscapes) {
    const close = body.indexOf("}", index + 3);
    const digits = close < 0 ? "" : body.slice(index + 3, close);
    if (HEX_DIGITS.test(digits)) return { value: parseInt(digits, 16), end: close + 1 };
    return null;
  }
  if (marker === "u") {
    const digits = body.slice(index + 2, index + 2 + CODE_UNIT_HEX_DIGITS);
    if (digits.length !== CODE_UNIT_HEX_DIGITS || !HEX_DIGITS.test(digits)) return null;
    const value = parseInt(digits, 16);
    const end = index + 2 + CODE_UNIT_HEX_DIGITS;
    if (reading.pairsEscapes && isLeadSurrogate(value) && body[end] === "\\" && body[end + 1] === "u") {
      const trailDigits = body.slice(end + 2, end + 2 + CODE_UNIT_HEX_DIGITS);
      const trail = trailDigits.length === CODE_UNIT_HEX_DIGITS && HEX_DIGITS.test(trailDigits) ? parseInt(trailDigits, 16) : -1;
      if (isTrailSurrogate(trail)) {
        return { value: SUPPLEMENTARY_PLANE_FIRST + ((value - LEAD_SURROGATE_FIRST) << SURROGATE_PAYLOAD_BITS) + (trail - TRAIL_SURROGATE_FIRST), end: end + 2 + CODE_UNIT_HEX_DIGITS };
      }
    }
    return { value, end };
  }
  return null;
}

export function literalMeaning(body, reading = STRING_READING) {
  const items = [];
  let rawRun = "";
  const pushValue = codePoint => {
    if (rawRun) items.push(rawRun);
    rawRun = "";
    if (reading.codeUnits && codePoint > BMP_MAX_CODE_POINT) items.push(...surrogatesOf(codePoint));
    else items.push(codePoint);
  };
  let index = 0;
  while (index < body.length) {
    const unit = body.charCodeAt(index);
    if (unit === BACKSLASH && index + 1 < body.length) {
      const next = body.codePointAt(index + 1);
      if (reading.lineContinuations && isLineTerminatorCode(next)) {
        index += body[index + 1] === "\r" && body[index + 2] === "\n" ? 3 : 2;
        continue;
      }
      const escaped = readEscapedValue(body, index, reading);
      if (escaped && escaped.value > ASCII_MAX_CODE_POINT) {
        pushValue(escaped.value);
        index = escaped.end;
        continue;
      }
      if (escaped) {
        rawRun += body.slice(index, escaped.end);
        index = escaped.end;
        continue;
      }
      if (next > ASCII_MAX_CODE_POINT) {
        pushValue(next);
        index += 1 + characterLength(next);
        continue;
      }
      rawRun += body.slice(index, index + 2);
      index += 2;
      continue;
    }
    if (unit > ASCII_MAX_CODE_POINT) {
      const codePoint = body.codePointAt(index);
      pushValue(codePoint);
      index += characterLength(codePoint);
      continue;
    }
    rawRun += body[index];
    index++;
  }
  if (rawRun) items.push(rawRun);
  return JSON.stringify(items);
}

export function regExpMeaning(pattern, flags) {
  return literalMeaning(pattern, UNICODE_SETS_FLAGS.test(flags) ? UNICODE_REGEXP_READING : REGEXP_READING);
}

function decodedName(name) {
  return name.replace(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})/g, (_, braced, plain) => String.fromCodePoint(parseInt(braced ?? plain, 16)));
}

function tokenMeanings(text) {
  const { tokens } = scanJavaScript(text);
  const openTemplates = [];
  return tokens.map((token, index) => {
    const previous = tokens[index - 1];
    const lineBreak = previous !== undefined && LINE_BREAK_CHARACTER.test(text.slice(previous.end, token.start)) ? "\n" : "";
    if (token.type === "template") {
      const parts = templateParts(token, previous, openTemplates);
      return parts.untagged ? `${lineBreak}template:${parts.open}${literalMeaning(parts.body)}${parts.close}` : `${lineBreak}template-raw:${token.value}`;
    }
    if (token.type === "string") return `${lineBreak}string:${literalMeaning(token.value.slice(1, -1))}`;
    if (token.type === "regex") {
      const { body, flags } = regExpParts(token.value);
      return `${lineBreak}regex:${flags}:${regExpMeaning(body, flags)}`;
    }
    if (token.type === "name") return `${lineBreak}name:${decodedName(token.value)}`;
    return `${lineBreak}${token.type}:${token.value}`;
  });
}

function parsedAsBundledModule(acorn, text) {
  return acorn.parse(`${BUNDLED_MODULE_PREFIX}${text}${BUNDLED_MODULE_SUFFIX}`, { ecmaVersion: "latest", sourceType: "script" });
}

function literalDifference(left, right, trail) {
  if (Boolean(left.regex) !== Boolean(right.regex)) return trail;
  if (left.regex) {
    if (left.regex.flags !== right.regex.flags) return `${trail}.regex.flags`;
    return regExpMeaning(left.regex.pattern, left.regex.flags) === regExpMeaning(right.regex.pattern, right.regex.flags) ? null : `${trail}.regex.pattern`;
  }
  if (typeof left.value === "string" || typeof right.value === "string") return left.value === right.value ? null : `${trail}.value`;
  if (left.raw !== right.raw || left.bigint !== right.bigint) return `${trail}.raw`;
  return Object.is(left.value, right.value) || typeof left.value === "bigint" ? null : `${trail}.value`;
}

function treeDifference(left, right, insideTag = false, trail = "Program") {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return trail;
    for (let index = 0; index < left.length; index++) {
      const difference = treeDifference(left[index], right[index], insideTag, `${trail}[${index}]`);
      if (difference) return difference;
    }
    return null;
  }
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return Object.is(left, right) ? null : trail;
  }
  if (left.type !== right.type) return `${trail}.type`;
  if (left.type === "Literal") return literalDifference(left, right, trail);
  if (left.type === "TemplateElement") {
    if (left.tail !== right.tail || left.value.cooked !== right.value.cooked) return `${trail}.value.cooked`;
    return insideTag && left.value.raw !== right.value.raw ? `${trail}.value.raw` : null;
  }
  const keys = Object.keys(left).filter(key => !POSITION_KEYS.has(key));
  const rightKeys = Object.keys(right).filter(key => !POSITION_KEYS.has(key));
  if (keys.length !== rightKeys.length || keys.some(key => !Object.hasOwn(right, key))) return `${trail} keys`;
  for (const key of keys) {
    const quasisOfTag = left.type === "TemplateLiteral" && key === "quasis" ? insideTag : false;
    const childInsideTag = left.type === "TaggedTemplateExpression" && key === "quasi" ? true : quasisOfTag;
    const difference = treeDifference(left[key], right[key], childInsideTag, `${trail}.${key}`);
    if (difference) return difference;
  }
  return null;
}

function firstDifference(left, right) {
  let index = 0;
  while (index < left.length && index < right.length && left[index] === right[index]) index++;
  return index;
}

function v8Refusal(text) {
  try {
    new vm.Script(`${BUNDLED_MODULE_PREFIX}${text}${BUNDLED_MODULE_SUFFIX}`, { filename: "shipped-module.js" });
    return "";
  } catch (error) {
    return String(error?.message || error);
  }
}

export function proveShippedJavaScript(before, after, { acorn = null } = {}) {
  const problems = [];
  const checks = [];
  let beforeTree = null;
  if (acorn) {
    try {
      beforeTree = parsedAsBundledModule(acorn, String(before));
    } catch {
      beforeTree = null;
    }
  }
  if (beforeTree) {
    checks.push(`acorn ${acorn.version}`);
    try {
      const difference = treeDifference(beforeTree, parsedAsBundledModule(acorn, String(after)));
      if (difference) problems.push(`the syntax trees differ apart from raw text at ${difference}`);
    } catch (error) {
      problems.push(`acorn rejects the output: ${error.message}`);
    }
    return { ok: problems.length === 0, problems, checks };
  }
  checks.push("tokens");
  try {
    const left = tokenMeanings(String(before));
    const right = tokenMeanings(String(after));
    const at = firstDifference(left, right);
    if (at < left.length || at < right.length) {
      problems.push(`the tokens differ in meaning at token ${at}: ${JSON.stringify(left.slice(at, at + 2))} became ${JSON.stringify(right.slice(at, at + 2))}`);
    }
  } catch (error) {
    problems.push(`the tokens cannot be compared: ${error.message}`);
  }
  checks.push("v8");
  const refused = v8Refusal(String(after));
  if (refused) problems.push(v8Refusal(String(before)) ? `V8 rejects the module as written too, so nothing can be proven: ${refused}` : `V8 rejects the output: ${refused}`);
  return { ok: problems.length === 0, problems, checks };
}
