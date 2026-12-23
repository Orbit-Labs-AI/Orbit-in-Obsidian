import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as commentTool from "../../../orbit-core/build/comments.mjs";
import { LOWER_RATCHETS_COMMAND, lowerJsonFile, lowersRatchets } from "./ratchet.mjs";
import { PLUGIN_FOLDER_NAMES } from "../../plugins.mjs";

const { scanCss, scanJavaScript } = commentTool;
const helperFolder = path.dirname(fileURLToPath(import.meta.url));

const OBSIDIAN_ROOT = path.resolve(helperFolder, "../../..");
export const ALLOWLIST_FOLDER = path.resolve(helperFolder, "../allowlists");
export const ALLOWLIST_FOLDER_REL = "orbit-collab-core/test/allowlists";

export const COLLAB_PLUGINS = PLUGIN_FOLDER_NAMES;
const CORE_ROOTS = Object.freeze(["orbit-core", "orbit-collab-core"]);
export const SOURCE_ROOTS = Object.freeze([...CORE_ROOTS, ...COLLAB_PLUGINS]);
const KIT_FOLDERS = Object.freeze(["orbit-core/ui/", "orbit-core/styles/"]);
const KIT_STYLE_FOLDER = "orbit-core/styles";
const GENERATED_STYLE_BLOCK_BEGIN = "/* === orbit-core-styles:begin === */";
const GENERATED_STYLE_BLOCK_END = "/* === orbit-core-styles:end === */";
const SKIPPED_FOLDER_NAMES = Object.freeze(["node_modules", "test", "e2e", "docs", "build", "coverage", "dist"]);

export const RULE_CHECKS = Object.freeze([
  "kit-class-scope",
  "private-control-style",
  "hand-made-button",
  "kit-control-class",
  "busy-markup",
  "kit-override-specificity",
  "view-dirty-flag",
  "store-path-literal",
  "agent-folder-literal",
  "note-text-network",
  "onload-await-before-registration",
  "view-onopen-await",
  "onload-await-mermaid",
  "layout-ready-call",
  "view-writes-data-json",
  "core-requires-suite",
  "core-layer-order",
  "import-cycle",
  "plugin-requires-plugin",
  "plugin-private-read",
  "core-names-plugin",
  "foreign-method",
  "repeated-method",
  "registry-key-owner",
  "event-without-sender",
  "module-unreached",
  "module-only-reexports",
  "module-size",
  "unbound-name",
  "installer-safety",
  "settings-sync-hook",
  "catalog-placeholders",
  "agent-operations",
  "frame-timing",
  "format-characters",
  "appended-test-code",
  "logger-dispose",
  "diagnostics-version",
  "stand-in-printing",
  "store-file-removal",
]);

export const PLUGIN_SCOPE_PREFIXES = Object.freeze({
  "orbit-identity": Object.freeze(["orbit-identity", "orbit-member", "orbit-document-priority", "orbit-text-width", "orbit-access", "orbit-guide"]),
  "orbit-board": Object.freeze(["orbit-board"]),
  "orbit-decisions": Object.freeze(["orbit-decisions"]),
  "orbit-comments": Object.freeze(["orbit-comments", "orbit-comment", "orbit-discussion"]),
  "orbit-notify": Object.freeze(["orbit-notify"]),
  "orbit-sync": Object.freeze(["orbit-sync"]),
  "orbit-projects": Object.freeze(["orbit-projects"]),
  "tweet-card": Object.freeze(["tweet-card", "link-card"]),
  "split-explorer": Object.freeze(["split-explorer"]),
  "diagrams": Object.freeze(["orbit-diagrams", "orbit-folder-map", "pele"]),
});
const KIT_OWNED_CLASS = /^(?:orbit-|split-explorer)/;

const skippedFolders = new Set(SKIPPED_FOLDER_NAMES);
const generatedMirrorPaths = new Set((commentTool.GENERATED_MIRRORS ?? []).map(mirror => mirror.path));
const textCache = new Map();
const javaScriptCache = new Map();
const cssCache = new Map();
const ruleCache = new Map();
const listingCache = new Map();
let allowlistCache = null;

const toPosix = value => value.split(path.sep).join("/");
export const absolutePath = rel => path.join(OBSIDIAN_ROOT, ...rel.split("/"));
export const rootOf = rel => rel.split("/")[0];
export const isKitPath = rel => KIT_FOLDERS.some(folder => rel.startsWith(folder));

export function listFiles(relFolder, { extensions = [".js"], skipFolders = skippedFolders } = {}) {
  const cacheKey = `${relFolder}|${extensions.join(",")}|${[...skipFolders].join(",")}`;
  if (listingCache.has(cacheKey)) return listingCache.get(cacheKey);
  const found = [];
  const visit = rel => {
    const folder = absolutePath(rel);
    if (!existsSync(folder)) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skipFolders.has(entry.name)) visit(child);
      } else if (entry.isFile() && extensions.some(extension => entry.name.endsWith(extension))) {
        found.push(child);
      }
    }
  };
  visit(relFolder);
  found.sort();
  listingCache.set(cacheKey, found);
  return found;
}

const isGeneratedBundle = rel => /^[^/]+\/main\.js$/.test(rel);

export function sourceFiles({ roots = SOURCE_ROOTS, extensions = [".js"] } = {}) {
  return roots.flatMap(root => listFiles(root, { extensions }))
    .filter(rel => !isGeneratedBundle(rel) && !generatedMirrorPaths.has(rel));
}

function readText(rel) {
  if (!textCache.has(rel)) textCache.set(rel, readFileSync(absolutePath(rel), "utf8"));
  return textCache.get(rel);
}

function lineLocator(text) {
  const starts = [0];
  for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
  return offset => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

export const isPunct = (token, value) => token?.type === "punct" && (value === undefined || token.value === value);
export const isName = (token, value) => token?.type === "name" && (value === undefined || token.value === value);
const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Map([[")", "("], ["]", "["], ["}", "{"]]);
const opensSubstitution = token => token?.type === "template" && token.value.endsWith("${");
const closesSubstitution = token => token?.type === "template" && token.value.startsWith("}");

function pairBrackets(tokens) {
  const partner = new Int32Array(tokens.length).fill(-1);
  const enclosing = new Int32Array(tokens.length).fill(-1);
  const stack = [];
  tokens.forEach((token, index) => {
    const isOpener = (token.type === "punct" && OPENERS.has(token.value)) || (opensSubstitution(token) && !closesSubstitution(token));
    const isCloser = (token.type === "punct" && CLOSERS.has(token.value)) || closesSubstitution(token);
    if (isCloser) {
      const open = stack.pop();
      if (open !== undefined) {
        partner[open] = index;
        partner[index] = open;
      }
    }
    enclosing[index] = stack.length ? stack[stack.length - 1] : -1;
    if (isOpener || (isCloser && opensSubstitution(token))) stack.push(index);
  });
  return { partner, enclosing };
}

const CONTROL_KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "with", "return", "typeof", "void", "delete", "await", "yield", "in", "of", "new", "case"]);

function functionHeader(tokens, partner, braceIndex) {
  const previous = tokens[braceIndex - 1];
  if (isPunct(previous, "=>")) return arrowHeader(tokens, partner, braceIndex - 1);
  if (!isPunct(previous, ")")) return null;
  const open = partner[braceIndex - 1];
  if (open < 1) return null;
  const before = tokens[open - 1];
  if (isName(before, "function")) return { kind: "function", name: "", nameIndex: -1, isAsync: isName(tokens[open - 2], "async"), paramsStart: open };
  if (isPunct(before, "*") && isName(tokens[open - 2], "function")) return { kind: "function", name: "", nameIndex: -1, isAsync: isName(tokens[open - 3], "async"), paramsStart: open };
  if (isPunct(before, "]")) return { kind: "method", name: "", nameIndex: -1, isAsync: false, paramsStart: open };
  if (!isName(before)) return null;
  if (CONTROL_KEYWORDS.has(before.value)) return null;
  const nameIndex = open - 1;
  let lead = nameIndex - 1;
  if (isPunct(tokens[lead], "*")) lead -= 1;
  if (isName(tokens[lead], "function")) {
    return { kind: "function", name: before.value, nameIndex, isAsync: isName(tokens[lead - 1], "async"), paramsStart: open };
  }
  if (isPunct(tokens[lead], ".") || isPunct(tokens[lead], "?.")) return null;
  return { kind: "method", name: before.value, nameIndex, isAsync: isName(tokens[lead], "async"), paramsStart: open };
}

function arrowHeader(tokens, partner, arrowIndex) {
  const previous = tokens[arrowIndex - 1];
  const paramsStart = isPunct(previous, ")") ? partner[arrowIndex - 1] : arrowIndex - 1;
  const isAsync = isName(tokens[paramsStart - 1], "async");
  const assigner = tokens[paramsStart - (isAsync ? 2 : 1)];
  const named = tokens[paramsStart - (isAsync ? 3 : 2)];
  const name = (isPunct(assigner, "=") || isPunct(assigner, ":")) && isName(named) ? named.value : "";
  return { kind: "arrow", name, nameIndex: name ? paramsStart - (isAsync ? 3 : 2) : -1, isAsync, paramsStart };
}

export function expressionEnd(tokens, partner, from) {
  let index = from;
  while (index < tokens.length) {
    const token = tokens[index];
    if ((token.type === "punct" && OPENERS.has(token.value)) || opensSubstitution(token)) {
      if (partner[index] < 0) return tokens.length - 1;
      index = partner[index];
      while (opensSubstitution(tokens[index]) && partner[index] > index) index = partner[index];
      index += 1;
      continue;
    }
    if (token.type === "punct" && (token.value === "," || token.value === ";" || CLOSERS.has(token.value))) return index - 1;
    if (closesSubstitution(token)) return index - 1;
    index += 1;
  }
  return tokens.length - 1;
}

function findFunctions(tokens, partner) {
  const functions = [];
  tokens.forEach((token, index) => {
    if (isPunct(token, "{")) {
      const header = functionHeader(tokens, partner, index);
      if (header) functions.push({ ...header, bodyStart: index, bodyEnd: partner[index] < 0 ? tokens.length - 1 : partner[index], expression: false });
    } else if (isPunct(token, "=>") && !isPunct(tokens[index + 1], "{")) {
      const header = arrowHeader(tokens, partner, index);
      functions.push({ ...header, bodyStart: index + 1, bodyEnd: expressionEnd(tokens, partner, index + 1), expression: true });
    }
  });
  functions.sort((left, right) => left.bodyStart - right.bodyStart || right.bodyEnd - left.bodyEnd);
  return functions;
}

function ownerTable(length, functions) {
  const owner = new Int32Array(length).fill(-1);
  const stack = [];
  let next = 0;
  for (let index = 0; index < length; index += 1) {
    while (stack.length && functions[stack[stack.length - 1]].bodyEnd < index) stack.pop();
    while (next < functions.length && functions[next].bodyStart <= index) {
      while (stack.length && functions[stack[stack.length - 1]].bodyEnd < functions[next].bodyStart) stack.pop();
      stack.push(next);
      next += 1;
    }
    owner[index] = stack.length ? stack[stack.length - 1] : -1;
  }
  return owner;
}

function findClasses(tokens, partner, enclosing, functions) {
  const classes = [];
  tokens.forEach((token, index) => {
    if (!isName(token, "class") || isPunct(tokens[index - 1], ".") || isPunct(tokens[index - 1], "?.")) return;
    let cursor = index + 1;
    let name = "";
    if (isName(tokens[cursor]) && tokens[cursor].value !== "extends") {
      name = tokens[cursor].value;
      cursor += 1;
    } else if (isPunct(tokens[index - 1], "=") && isName(tokens[index - 2])) {
      name = tokens[index - 2].value;
    }
    let superName = "";
    if (isName(tokens[cursor], "extends")) {
      cursor += 1;
      while (cursor < tokens.length && !isPunct(tokens[cursor], "{")) {
        if (isName(tokens[cursor])) superName = tokens[cursor].value;
        if ((isPunct(tokens[cursor], "(") || isPunct(tokens[cursor], "[")) && partner[cursor] > cursor) cursor = partner[cursor];
        cursor += 1;
      }
    }
    if (!isPunct(tokens[cursor], "{")) return;
    const bodyStart = cursor;
    const bodyEnd = partner[cursor] < 0 ? tokens.length - 1 : partner[cursor];
    const methods = new Map();
    for (const fn of functions) {
      if (fn.bodyStart <= bodyStart || fn.bodyEnd > bodyEnd || fn.nameIndex < 0 || !fn.name) continue;
      if (enclosing[fn.nameIndex] !== bodyStart) continue;
      if (!methods.has(fn.name)) methods.set(fn.name, []);
      methods.get(fn.name).push(fn);
    }
    classes.push({ name, superName, keywordIndex: index, bodyStart, bodyEnd, methods });
  });
  return classes;
}

function decodeLiteral(raw) {
  const quote = raw[0];
  if ((quote !== "\"" && quote !== "'") || raw.length < 2 || raw[raw.length - 1] !== quote) return null;
  const body = raw.slice(1, -1);
  let out = "";
  for (let index = 0; index < body.length; index += 1) {
    const character = body[index];
    if (character !== "\\") {
      out += character;
      continue;
    }
    const next = body[index + 1];
    index += 1;
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "t") out += "\t";
    else if (next === "r") out += "\r";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "v") out += "\v";
    else if (next === "0" && !/[0-9]/.test(body[index + 1] ?? "")) out += "\0";
    else if (next === "x") {
      out += String.fromCharCode(parseInt(body.slice(index + 1, index + 3), 16));
      index += 2;
    } else if (next === "u" && body[index + 1] === "{") {
      const close = body.indexOf("}", index);
      out += String.fromCodePoint(parseInt(body.slice(index + 2, close), 16));
      index = close;
    } else if (next === "u") {
      out += String.fromCharCode(parseInt(body.slice(index + 1, index + 5), 16));
      index += 4;
    } else if (next === "\r" && body[index + 1] === "\n") index += 1;
    else if (next === "\n" || next === "\r" || next === "\u2028" || next === "\u2029") continue;
    else out += next;
  }
  return out;
}

export function literalText(token) {
  if (token?.type === "string") return decodeLiteral(token.value);
  if (token?.type === "template") {
    const end = token.value.endsWith("${") ? token.value.length - 2 : token.value.length - 1;
    return token.value.slice(1, Math.max(1, end));
  }
  return null;
}

function buildJavaScriptModel(rel, text) {
  const { tokens, comments } = scanJavaScript(text);
  const { partner, enclosing } = pairBrackets(tokens);
  const functions = findFunctions(tokens, partner);
  const owner = ownerTable(tokens.length, functions);
  const classes = findClasses(tokens, partner, enclosing, functions);
  const lineAt = lineLocator(text);
  return {
    rel,
    text,
    tokens,
    comments,
    partner,
    enclosing,
    functions,
    owner,
    classes,
    lineOf: index => lineAt(tokens[Math.max(0, Math.min(index, tokens.length - 1))]?.start ?? 0),
    lineAt,
    functionOf: index => (owner[index] >= 0 ? functions[owner[index]] : null),
  };
}

export function javaScriptOf(rel, text) {
  if (text !== undefined) return buildJavaScriptModel(rel, String(text));
  if (!javaScriptCache.has(rel)) javaScriptCache.set(rel, buildJavaScriptModel(rel, readText(rel)));
  return javaScriptCache.get(rel);
}

export function placeOf(model, index) {
  let fn = model.functionOf(index);
  while (fn) {
    if (fn.name) {
      const cls = model.classes.find(candidate => candidate.methods.get(fn.name)?.includes(fn));
      return cls ? `${cls.name || "class"}.${fn.name}` : fn.name;
    }
    fn = model.functionOf(fn.paramsStart - 1);
  }
  return "(module)";
}

export function isMemberName(model, index) {
  return isPunct(model.tokens[index - 1], ".") || isPunct(model.tokens[index - 1], "?.");
}

export function callArguments(model, openIndex) {
  const { tokens, partner } = model;
  const close = partner[openIndex];
  if (close < 0) return [];
  const args = [];
  let start = openIndex + 1;
  let index = start;
  while (index < close) {
    const token = tokens[index];
    if (((token.type === "punct" && OPENERS.has(token.value)) || opensSubstitution(token)) && partner[index] > index) {
      index = partner[index];
      while (opensSubstitution(tokens[index]) && partner[index] > index) index = partner[index];
      index += 1;
      continue;
    }
    if (isPunct(token, ",")) {
      if (index > start) args.push({ start, end: index - 1 });
      start = index + 1;
    }
    index += 1;
  }
  if (close > start) args.push({ start, end: close - 1 });
  return args;
}

export function requiresOf(model) {
  const { tokens } = model;
  const found = [];
  const add = (stringIndex, index) => {
    const specifier = literalText(tokens[stringIndex]);
    if (specifier !== null) found.push({ specifier, index, line: model.lineOf(index) });
  };
  tokens.forEach((token, index) => {
    if (!isName(token) || isMemberName(model, index)) return;
    const callsWithLiteral = isPunct(tokens[index + 1], "(") && tokens[index + 2]?.type === "string" && isPunct(tokens[index + 3], ")");
    if ((token.value === "require" || token.value === "import") && callsWithLiteral) add(index + 2, index);
    else if (token.value === "import" && tokens[index + 1]?.type === "string") add(index + 1, index);
    else if (token.value === "from" && tokens[index + 1]?.type === "string") add(index + 1, index);
  });
  return found;
}

export function resolveSpecifier(fromRel, specifier) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../") && specifier !== "." && specifier !== "..") return null;
  const raw = path.resolve(path.dirname(absolutePath(fromRel)), specifier);
  const candidates = path.extname(raw)
    ? [raw]
    : [raw, `${raw}.js`, `${raw}.json`, `${raw}.mjs`, `${raw}.cjs`, path.join(raw, "index.js"), path.join(raw, "index.json")];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return toPosix(path.relative(OBSIDIAN_ROOT, candidate));
    } catch {
      continue;
    }
  }
  return toPosix(path.relative(OBSIDIAN_ROOT, raw));
}

export function classIndex(entries) {
  const byName = new Map();
  for (const entry of entries) {
    const model = typeof entry === "string" ? javaScriptOf(entry) : entry;
    for (const cls of model.classes) {
      if (!cls.name) continue;
      if (!byName.has(cls.name)) byName.set(cls.name, []);
      byName.get(cls.name).push({ rel: model.rel, cls, model });
    }
  }
  const inherits = (cls, bases, seen = new Set()) => {
    if (bases.has(cls.superName)) return true;
    if (!cls.superName || seen.has(cls.superName)) return false;
    seen.add(cls.superName);
    return (byName.get(cls.superName) ?? []).some(entry => inherits(entry.cls, bases, seen));
  };
  return { byName, inherits };
}

function buildCssModel(rel, text) {
  const { tokens, comments } = scanCss(text);
  const begin = comments.find(comment => text.slice(comment.start, comment.end) === GENERATED_STYLE_BLOCK_BEGIN);
  const end = comments.find(comment => text.slice(comment.start, comment.end) === GENERATED_STYLE_BLOCK_END);
  const generated = begin && end && end.start > begin.end ? { start: begin.end, end: end.start } : null;
  const ownTokens = generated ? tokens.filter(token => token.start < generated.start || token.start >= generated.end) : tokens;
  return { rel, text, tokens: ownTokens, comments, generated, lineAt: lineLocator(text) };
}

export function cssOf(rel, text) {
  if (text !== undefined) return buildCssModel(rel, String(text));
  if (!cssCache.has(rel)) cssCache.set(rel, buildCssModel(rel, readText(rel)));
  return cssCache.get(rel);
}

export function kitStylesheets() {
  return listFiles(KIT_STYLE_FOLDER, { extensions: [".css"] });
}

export function pluginStylesheets(plugin) {
  const parts = listFiles(`${plugin}/styles`, { extensions: [".css"] });
  if (parts.length) return parts;
  return existsSync(absolutePath(`${plugin}/styles.css`)) ? [`${plugin}/styles.css`] : [];
}

const tokenText = tokens => tokens.map(token => (token.type === "whitespace" ? " " : token.value)).join("").replace(/\s+/g, " ").trim();

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote) {
      current += character;
      if (character === "\\") {
        current += text[index + 1] ?? "";
        index += 1;
      } else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") quote = character;
    else if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") depth -= 1;
    if (character === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  parts.push(current);
  return parts.map(part => part.trim()).filter(Boolean);
}

function parseDeclaration(tokens, line) {
  const colon = tokens.findIndex(token => token.type === "delim" && token.value === ":");
  if (colon < 0) return null;
  const property = tokenText(tokens.slice(0, colon)).toLowerCase();
  if (!/^-?[a-z][a-z0-9-]*$/.test(property) && !property.startsWith("--")) return null;
  let value = tokenText(tokens.slice(colon + 1));
  const important = /!\s*important\s*$/i.test(value);
  if (important) value = value.replace(/!\s*important\s*$/i, "").trim();
  return { property, value, important, line };
}

const KEYFRAME_AT_RULES = new Set(["keyframes", "-webkit-keyframes", "-moz-keyframes"]);
const GROUP_AT_RULES = new Set(["media", "supports", "container", "layer", "document", "scope", "starting-style"]);

export function cssRules(rel, text) {
  if (text === undefined && ruleCache.has(rel)) return ruleCache.get(rel);
  const sheet = cssOf(rel, text);
  const rules = [];
  const stack = [];
  let parts = [];
  const firstSignificant = list => list.find(token => token.type !== "whitespace");
  const top = () => stack[stack.length - 1];
  const conditions = () => stack.filter(entry => entry.kind === "group").map(entry => entry.prelude);
  const finishDeclaration = () => {
    const rule = top();
    if (rule?.kind === "rule" && parts.some(token => token.type !== "whitespace")) {
      const first = firstSignificant(parts);
      const declaration = parseDeclaration(parts, sheet.lineAt(first.start));
      if (declaration) rule.declarations.push(declaration);
    }
    parts = [];
  };
  for (const token of sheet.tokens) {
    if (token.type === "delim" && token.value === "{") {
      const first = firstSignificant(parts);
      const prelude = tokenText(parts);
      const parent = top();
      if (parent?.kind === "keyframes" || parent?.kind === "frame" || parent?.kind === "descriptors") {
        stack.push({ kind: "frame" });
      } else if (prelude.startsWith("@")) {
        const name = prelude.slice(1).split(/[\s(]/)[0].toLowerCase();
        if (KEYFRAME_AT_RULES.has(name)) stack.push({ kind: "keyframes", prelude });
        else if (GROUP_AT_RULES.has(name)) stack.push({ kind: "group", prelude });
        else stack.push({ kind: "descriptors", prelude });
      } else {
        const parentSelectors = parent?.kind === "rule" ? parent.selectors : null;
        const own = splitTopLevel(prelude, ",");
        const selectors = parentSelectors
          ? parentSelectors.flatMap(outer => own.map(inner => (inner.includes("&") ? inner.replaceAll("&", outer) : `${outer} ${inner}`)))
          : own;
        stack.push({ kind: "rule", selectors, declarations: [], line: first ? sheet.lineAt(first.start) : 1, conditions: conditions() });
      }
      parts = [];
      continue;
    }
    if (token.type === "delim" && token.value === ";") {
      finishDeclaration();
      continue;
    }
    if (token.type === "delim" && token.value === "}") {
      finishDeclaration();
      const closed = stack.pop();
      if (closed?.kind === "rule") {
        for (const selector of closed.selectors) {
          rules.push({ file: rel, line: closed.line, selector, declarations: closed.declarations, conditions: closed.conditions });
        }
      }
      continue;
    }
    parts.push(token);
  }
  if (text === undefined) ruleCache.set(rel, rules);
  return rules;
}

const LEGACY_PSEUDO_ELEMENTS = new Set(["before", "after", "first-line", "first-letter"]);
const MATCHING_PSEUDO_CLASSES = new Set(["is", "matches", "-webkit-any", "-moz-any"]);
const NTH_PSEUDO_CLASSES = new Set(["nth-child", "nth-last-child"]);

function readBalanced(text, index) {
  let depth = 0;
  let quote = "";
  for (let cursor = index; cursor < text.length; cursor += 1) {
    const character = text[cursor];
    if (quote) {
      if (character === "\\") cursor += 1;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") quote = character;
    else if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") {
      depth -= 1;
      if (depth === 0) return cursor;
    }
  }
  return text.length - 1;
}

const addSpecificity = (left, right) => [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
export const compareSpecificity = (left, right) => left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
const maxSpecificity = list => list.reduce((best, item) => (compareSpecificity(item, best) > 0 ? item : best), [0, 0, 0]);
const IDENTIFIER = /^-?(?:[_a-zA-Z\u0080-\uffff]|\\.)(?:[-\w\u0080-\uffff]|\\.)*/;

function parseCompound(text) {
  const compound = {
    element: "",
    ids: [],
    classes: [],
    attributes: [],
    pseudoClasses: [],
    pseudoElement: "",
    elementClasses: [],
    contextClasses: [],
    negatedClasses: [],
    specificity: [0, 0, 0],
  };
  const add = weight => {
    compound.specificity = addSpecificity(compound.specificity, weight);
  };
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    if (character === "*") {
      index += 1;
    } else if (character === "#" || character === ".") {
      const match = IDENTIFIER.exec(text.slice(index + 1));
      const name = match ? match[0].replace(/\\(.)/g, "$1") : "";
      if (character === "#") {
        compound.ids.push(name);
        add([1, 0, 0]);
      } else {
        compound.classes.push(name);
        compound.elementClasses.push(name);
        add([0, 1, 0]);
      }
      index += 1 + (match ? match[0].length : 0);
    } else if (character === "[") {
      const close = readBalanced(text, index);
      compound.attributes.push(text.slice(index + 1, close));
      add([0, 1, 0]);
      index = close + 1;
    } else if (character === ":") {
      const doubled = text[index + 1] === ":";
      const start = index + (doubled ? 2 : 1);
      const match = /^-?[a-zA-Z][\w-]*/.exec(text.slice(start));
      const name = match ? match[0].toLowerCase() : "";
      index = start + name.length;
      let argument = null;
      if (text[index] === "(") {
        const close = readBalanced(text, index);
        argument = text.slice(index + 1, close);
        index = close + 1;
      }
      if (doubled || LEGACY_PSEUDO_ELEMENTS.has(name)) {
        compound.pseudoElement = name;
        add([0, 0, 1]);
        continue;
      }
      compound.pseudoClasses.push({ name, argument });
      const inner = argument === null ? [] : splitTopLevel(argument, ",").map(parseSelector);
      if (name === "where") {
        inner.forEach(selector => compound.elementClasses.push(...selector.subject.elementClasses));
        inner.forEach(selector => compound.contextClasses.push(...selector.allPositiveClasses));
      } else if (MATCHING_PSEUDO_CLASSES.has(name) && argument !== null) {
        inner.forEach(selector => compound.elementClasses.push(...selector.subject.elementClasses));
        inner.forEach(selector => compound.contextClasses.push(...selector.allPositiveClasses));
        add(maxSpecificity(inner.map(selector => selector.specificity)));
      } else if (name === "not" && argument !== null) {
        inner.forEach(selector => compound.negatedClasses.push(...selector.allPositiveClasses));
        add(maxSpecificity(inner.map(selector => selector.specificity)));
      } else if (name === "has" && argument !== null) {
        const relative = splitTopLevel(argument, ",").map(part => parseSelector(part.replace(/^[>+~]\s*/, "")));
        relative.forEach(selector => compound.contextClasses.push(...selector.allPositiveClasses));
        add(maxSpecificity(relative.map(selector => selector.specificity)));
      } else if (NTH_PSEUDO_CLASSES.has(name) && argument && /\sof\s/.test(argument)) {
        const of = splitTopLevel(argument.slice(argument.search(/\sof\s/) + 4), ",").map(parseSelector);
        add(addSpecificity([0, 1, 0], maxSpecificity(of.map(selector => selector.specificity))));
      } else {
        add([0, 1, 0]);
      }
    } else {
      const match = /^-?[a-zA-Z][\w-]*/.exec(text.slice(index));
      if (match) {
        compound.element = match[0].toLowerCase();
        add([0, 0, 1]);
        index += match[0].length;
      } else {
        index += 1;
      }
    }
  }
  return compound;
}

const selectorCache = new Map();

export function parseSelector(text) {
  const source = String(text).trim();
  if (selectorCache.has(source)) return selectorCache.get(source);
  const compounds = [];
  let current = "";
  let combinator = "";
  let depth = 0;
  let quote = "";
  const flush = () => {
    if (current.trim()) compounds.push({ combinator: compounds.length ? combinator || " " : "", ...parseCompound(current.trim()) });
    current = "";
    combinator = "";
  };
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      current += character;
      if (character === "\\") {
        current += source[index + 1] ?? "";
        index += 1;
      } else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") quote = character;
    if (character === "(" || character === "[") depth += 1;
    if (character === ")" || character === "]") depth -= 1;
    if (depth === 0 && (character === ">" || character === "+" || character === "~")) {
      flush();
      combinator = character;
      continue;
    }
    if (depth === 0 && /\s/.test(character)) {
      if (current.trim()) {
        flush();
        combinator = " ";
      }
      continue;
    }
    if (character === "\\") {
      current += character + (source[index + 1] ?? "");
      index += 1;
      continue;
    }
    current += character;
  }
  flush();
  const subject = compounds[compounds.length - 1] ?? parseCompound("");
  const parsed = {
    text: source,
    compounds,
    subject,
    specificity: compounds.reduce((sum, compound) => addSpecificity(sum, compound.specificity), [0, 0, 0]),
    allPositiveClasses: compounds.flatMap(compound => [...compound.elementClasses, ...compound.contextClasses]),
  };
  selectorCache.set(source, parsed);
  return parsed;
}

export function readAllowlists() {
  if (allowlistCache) return allowlistCache;
  const files = new Map();
  if (existsSync(ALLOWLIST_FOLDER)) {
    for (const name of readdirSync(ALLOWLIST_FOLDER).filter(entry => entry.endsWith(".json")).sort()) {
      files.set(name.slice(0, -".json".length), JSON.parse(readFileSync(path.join(ALLOWLIST_FOLDER, name), "utf8")));
    }
  }
  allowlistCache = files;
  return files;
}

export function allowlistProblems() {
  const problems = [];
  for (const [root, sections] of readAllowlists()) {
    if (!SOURCE_ROOTS.includes(root)) problems.push(`${ALLOWLIST_FOLDER_REL}/${root}.json names no source root of the suite`);
    if (!sections || typeof sections !== "object" || Array.isArray(sections)) {
      problems.push(`${ALLOWLIST_FOLDER_REL}/${root}.json must hold an object of checks`);
      continue;
    }
    for (const [check, files] of Object.entries(sections)) {
      if (!RULE_CHECKS.includes(check)) problems.push(`${ALLOWLIST_FOLDER_REL}/${root}.json: unknown check "${check}"`);
      if (!files || typeof files !== "object" || Array.isArray(files)) {
        problems.push(`${ALLOWLIST_FOLDER_REL}/${root}.json: check "${check}" must map files to their sites`);
        continue;
      }
      if (!Object.keys(files).length) problems.push(`${ALLOWLIST_FOLDER_REL}/${root}.json: check "${check}" lists no site; remove the section`);
      for (const [file, sites] of Object.entries(files)) {
        if (rootOf(file) !== root) problems.push(`${ALLOWLIST_FOLDER_REL}/${root}.json: "${file}" belongs in ${rootOf(file)}.json`);
        if (!Array.isArray(sites) || !sites.length || sites.some(site => typeof site !== "string" || !site)) {
          problems.push(`${ALLOWLIST_FOLDER_REL}/${root}.json: "${check}" / "${file}" must list one non-empty string per site`);
        }
      }
    }
  }
  return problems;
}

function allowedSites(check) {
  if (!RULE_CHECKS.includes(check)) throw new Error(`Unknown rule check ${check}`);
  const sites = [];
  for (const [, sections] of readAllowlists()) {
    for (const [file, keys] of Object.entries(sections?.[check] ?? {})) {
      for (const key of Array.isArray(keys) ? keys : []) sites.push({ file, key });
    }
  }
  return sites;
}

const siteId = site => `${site.file}\u0000${site.key}`;

export function compareSites(allowedList, sites) {
  const allowed = new Map();
  for (const site of allowedList) allowed.set(siteId(site), (allowed.get(siteId(site)) ?? 0) + 1);
  const found = new Map();
  for (const site of sites) {
    if (!found.has(siteId(site))) found.set(siteId(site), []);
    found.get(siteId(site)).push(site);
  }
  const fresh = [];
  const gone = [];
  for (const [id, list] of found) {
    const budget = allowed.get(id) ?? 0;
    if (list.length > budget) fresh.push(...list.slice(budget));
  }
  for (const [id, budget] of allowed) {
    const count = found.get(id)?.length ?? 0;
    const [file, key] = id.split("\u0000");
    for (let extra = count; extra < budget; extra += 1) gone.push({ file, key });
  }
  const order = (left, right) => left.file.localeCompare(right.file) || (left.line ?? 0) - (right.line ?? 0) || left.key.localeCompare(right.key);
  return { fresh: fresh.sort(order), gone: gone.sort(order) };
}

function countsByRoot(sites) {
  const counts = new Map();
  for (const site of sites) counts.set(rootOf(site.file), (counts.get(rootOf(site.file)) ?? 0) + 1);
  return [...counts].sort((left, right) => left[0].localeCompare(right[0]));
}

function ruleReport(rule, check, { fresh, gone }) {
  const lines = [rule];
  if (fresh.length) {
    lines.push(`New sites of check "${check}" (${fresh.length}); fix them, the allow-list only shrinks:`);
    for (const site of fresh) lines.push(`  Obsidian/${site.file}:${site.line}  ${site.key}${site.note ? `  (${site.note})` : ""}`);
  }
  if (gone.length) {
    lines.push(`Allow-list entries of check "${check}" whose site is gone (${gone.length}); remove each from the "${check}" section of ${ALLOWLIST_FOLDER_REL}/<root>.json, or let ${LOWER_RATCHETS_COMMAND} remove them:`);
    for (const site of gone) lines.push(`  ${ALLOWLIST_FOLDER_REL}/${rootOf(site.file)}.json  "${site.file}": "${site.key}"`);
  }
  return lines.join("\n");
}

export function withoutSites(sections, check, gone) {
  const next = structuredClone(sections ?? {});
  for (const { file, key } of gone) {
    const sites = next[check]?.[file];
    const index = Array.isArray(sites) ? sites.indexOf(key) : -1;
    if (index < 0) continue;
    sites.splice(index, 1);
    if (!sites.length) delete next[check][file];
    if (!Object.keys(next[check]).length) delete next[check];
  }
  return Object.keys(next).length ? next : null;
}

export function removeAllowedSites(check, gone, { folder = ALLOWLIST_FOLDER } = {}) {
  const byRoot = new Map();
  for (const site of gone) {
    const root = rootOf(site.file);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(site);
  }
  for (const [root, sites] of byRoot) {
    lowerJsonFile(path.join(folder, `${root}.json`), sections => withoutSites(sections, check, sites), { format: canonicalAllowlist });
  }
  allowlistCache = null;
}

export function checkSites(t, { check, rule, sites }) {
  let comparison = compareSites(allowedSites(check), sites);
  if (comparison.gone.length && lowersRatchets()) {
    removeAllowedSites(check, comparison.gone);
    t?.diagnostic?.(`Lowered the allow-lists: removed ${comparison.gone.length} gone site(s) of check "${check}"`);
    comparison = { fresh: comparison.fresh, gone: [] };
  }
  const counts = countsByRoot(sites);
  t?.diagnostic?.(`${check}: ${sites.length} allowed site(s)${counts.length ? ` (${counts.map(([root, count]) => `${root} ${count}`).join(", ")})` : ""}`);
  return { ...comparison, ok: !comparison.fresh.length && !comparison.gone.length, message: ruleReport(rule, check, comparison) };
}

let kitClassCache = null;

export function kitClasses() {
  if (kitClassCache) return kitClassCache;
  const classes = new Set();
  for (const rel of kitStylesheets()) {
    for (const rule of cssRules(rel)) {
      for (const name of parseSelector(rule.selector).subject.elementClasses) if (KIT_OWNED_CLASS.test(name)) classes.add(name);
    }
  }
  kitClassCache = classes;
  return classes;
}

const hasScopePrefix = (name, prefixes) => prefixes.some(prefix => name === prefix || name.startsWith(`${prefix}-`) || name.startsWith(`${prefix}__`));

export function ownClass(plugin, name, kit = kitClasses()) {
  return !kit.has(name) && hasScopePrefix(name, PLUGIN_SCOPE_PREFIXES[plugin] ?? []);
}

export function foreignClass(plugin, name) {
  return Object.entries(PLUGIN_SCOPE_PREFIXES).some(([other, prefixes]) => other !== plugin && hasScopePrefix(name, prefixes));
}

export function canonicalAllowlist(sections) {
  const ordered = {};
  for (const check of Object.keys(sections).sort()) {
    const files = {};
    for (const file of Object.keys(sections[check]).sort()) files[file] = [...sections[check][file]].sort();
    ordered[check] = files;
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}
