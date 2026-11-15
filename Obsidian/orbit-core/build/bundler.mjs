"use strict";

import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

const CORE_STYLE_BEGIN = "/* === orbit-core-styles:begin === */";
const CORE_STYLE_END = "/* === orbit-core-styles:end === */";

const STYLE_ORDER = Object.freeze([
  "tokens.css",
  "collab-people.css",
  "panel.css",
  "modals.css",
  "cards.css",
  "markdown.css",
  "charts.css",
  "date-picker.css",
  "pickers.css",
  "trajectory.css",
  "windowed-list.css",
  "changes.css",
  "split-explorer.css",
]);

const PATH_STYLE_MAP = new Map([
  ["orbit-core/collab/core.js", ["tokens.css", "collab-people.css"]],
  ["orbit-core/collab/core-constants.js", ["tokens.css", "collab-people.css"]],
  ["orbit-core/collab/journal.js", ["tokens.css", "collab-people.css"]],
  ["orbit-core/collab/person-style.js", ["tokens.css", "collab-people.css"]],
  ["orbit-core/collab/mentions.js", ["tokens.css", "collab-people.css"]],
  ["orbit-core/collab/properties.js", ["tokens.css", "collab-people.css"]],
  ["orbit-core/collab/ui-kit.js", ["tokens.css", "collab-people.css", "panel.css", "modals.css", "cards.css", "markdown.css"]],
  ["orbit-core/collab/pickers.js", ["tokens.css", "collab-people.css", "panel.css", "modals.css", "pickers.css"]],
  ["orbit-core/collab/trajectory.js", ["tokens.css", "collab-people.css", "panel.css", "modals.css", "trajectory.css"]],
  ["orbit-core/collab/comment-render.js", ["tokens.css", "collab-people.css", "markdown.css"]],
  ["orbit-core/collab/changes.js", ["tokens.css", "collab-people.css", "panel.css", "changes.css"]],
  ["orbit-core/stats/stats-view.js", ["tokens.css", "panel.css", "cards.css", "charts.css"]],
  ["orbit-core/stats/stats-widgets.js", ["tokens.css", "panel.css", "cards.css", "charts.css"]],
  ["orbit-core/split-explorer/explorer-core.js", ["tokens.css", "cards.css", "split-explorer.css"]],
  ["orbit-core/ui/ui-kit.js", ["tokens.css", "panel.css", "modals.css", "cards.css", "markdown.css"]],
  ["orbit-core/ui/ui-widgets.js", ["tokens.css", "panel.css", "cards.css", "charts.css"]],
  ["orbit-core/ui/ui-charts.js", ["tokens.css", "panel.css", "charts.css"]],
  ["orbit-core/ui/date-picker.js", ["tokens.css", "panel.css", "date-picker.css"]],
  ["orbit-core/ui/pickers.js", ["tokens.css", "panel.css", "modals.css", "pickers.css"]],
  ["orbit-core/ui/live-editor.js", ["tokens.css", "modals.css", "markdown.css"]],
  ["orbit-core/ui/trajectory.js", ["tokens.css", "panel.css", "modals.css", "trajectory.css"]],
  ["orbit-core/ui/windowed-list.js", ["tokens.css", "panel.css", "windowed-list.css"]],
  ["orbit-core/markdown/safe-markdown.js", ["tokens.css", "markdown.css"]],
  ["orbit-collab-core/core.js", ["tokens.css", "collab-people.css"]],
  ["orbit-collab-core/ui-kit.js", ["tokens.css", "collab-people.css", "panel.css", "modals.css", "cards.css", "markdown.css"]],
  ["orbit-collab-core/pickers.js", ["tokens.css", "collab-people.css", "panel.css", "modals.css", "pickers.css"]],
  ["orbit-collab-core/trajectory.js", ["tokens.css", "collab-people.css", "panel.css", "modals.css", "trajectory.css"]],
  ["orbit-collab-core/changes.js", ["tokens.css", "collab-people.css", "panel.css", "changes.css"]],
]);

const MODULE_STYLE_MAP = new Map([
  ["core.js", ["tokens.css", "collab-people.css"]],
  ["person-style.js", ["tokens.css", "collab-people.css"]],
  ["mentions.js", ["tokens.css", "collab-people.css"]],
  ["identity-extension.js", ["tokens.css", "collab-people.css"]],
  ["discussion.js", ["tokens.css", "collab-people.css", "panel.css", "modals.css", "markdown.css"]],
  ["ui-kit.js", ["tokens.css", "panel.css", "modals.css", "cards.css", "markdown.css"]],
  ["ui-widgets.js", ["tokens.css", "panel.css", "cards.css", "charts.css"]],
  ["ui-charts.js", ["tokens.css", "panel.css", "charts.css"]],
  ["date-picker.js", ["tokens.css", "panel.css", "date-picker.css"]],
  ["pickers.js", ["tokens.css", "panel.css", "modals.css", "pickers.css"]],
  ["live-editor.js", ["tokens.css", "modals.css", "markdown.css"]],
  ["safe-markdown.js", ["tokens.css", "markdown.css"]],
  ["comment-render.js", ["tokens.css", "collab-people.css", "markdown.css"]],
  ["trajectory.js", ["tokens.css", "panel.css", "modals.css", "trajectory.css"]],
  ["windowed-list.js", ["tokens.css", "panel.css", "windowed-list.css"]],
  ["changes.js", ["tokens.css", "collab-people.css", "panel.css", "changes.css"]],
]);

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return", "throw", "case", "default", "typeof", "void", "delete",
  "await", "yield", "in", "instanceof", "new", "of", "do", "else",
  "export", "extends",
]);

const DEFAULT_BUILTIN_SET = new Set([
  ...builtinModules,
  ...builtinModules.map(name => (name.startsWith("node:") ? name.slice(5) : `node:${name}`)),
]);

function isIdentStart(ch) {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

function canStartRegex(prevToken) {
  if (!prevToken) return true;
  if (prevToken.type === "id") return REGEX_PRECEDING_KEYWORDS.has(prevToken.value);
  if (prevToken.type === "num" || prevToken.type === "str") return false;
  if (prevToken.type === "punct") {
    return prevToken.value !== ")" && prevToken.value !== "]" && prevToken.value !== "}"
      && prevToken.value !== "++" && prevToken.value !== "--";
  }
  return true;
}

function decodeStringLiteral(raw) {
  const quote = raw[0];
  let out = "";
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i++;
    if (i >= raw.length - 1) return null;
    const esc = raw[i];
    if (esc === "\r" && raw[i + 1] === "\n") { i++; continue; }
    if (esc === "\n" || esc === "\r") continue;
    if (esc === "n") out += "\n";
    else if (esc === "r") out += "\r";
    else if (esc === "t") out += "\t";
    else if (esc === "b") out += "\b";
    else if (esc === "f") out += "\f";
    else if (esc === "v") out += "\v";
    else if (esc === "0") out += "\0";
    else if (esc === "x") {
      const hex = raw.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 2;
    } else if (esc === "u") {
      if (raw[i + 1] === "{") {
        const close = raw.indexOf("}", i + 2);
        if (close < 0) return null;
        const hex = raw.slice(i + 2, close);
        if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
        out += String.fromCodePoint(parseInt(hex, 16));
        i = close;
      } else {
        const hex = raw.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      }
    } else {
      out += esc;
    }
  }
  if (raw[raw.length - 1] !== quote) return null;
  return out;
}

function tokenizeJavaScript(source) {
  const tokens = [];
  const stack = [];
  let i = 0;
  const n = source.length;
  let prevToken = null;

  const pushToken = (type, value, start, end) => {
    const token = { type, value, start, end };
    tokens.push(token);
    prevToken = token;
    return token;
  };

  while (i < n) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\v" || ch === "\f") {
      i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i += 2;
      while (i < n && source[i] !== "\n" && source[i] !== "\r") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const start = i++;
      while (i < n) {
        if (source[i] === "\\") {
          i += source[i + 1] === "\r" && source[i + 2] === "\n" ? 3 : 2;
          continue;
        }
        if (source[i] === ch) { i++; break; }
        if (source[i] === "\n" || source[i] === "\r") break;
        i++;
      }
      pushToken("str", source.slice(start, i), start, i);
      continue;
    }
    if (ch === "`") {
      const start = i++;
      // Enter template scanning mode via inline loop pushing/popping brace scopes on stack.
      const scanTemplate = (tplStart) => {
        while (i < n) {
          const tc = source[i];
          if (tc === "\\") {
            i += 2;
            continue;
          }
          if (tc === "`") {
            i++;
            pushToken("str", source.slice(tplStart, i), tplStart, i);
            return;
          }
          if (tc === "$" && source[i + 1] === "{") {
            i += 2;
            prevToken = pushToken("punct", "${", i - 2, i);
            stack.push({ kind: "template", braceDepth: 0, tplStart });
            return;
          }
          i++;
        }
        pushToken("str", source.slice(tplStart, i), tplStart, i);
      };
      scanTemplate(start);
      continue;
    }
    if (ch === "/" && canStartRegex(prevToken)) {
      const start = i++;
      let inClass = false;
      while (i < n) {
        const rc = source[i];
        if (rc === "\\") { i += 2; continue; }
        if (rc === "[") { inClass = true; i++; continue; }
        if (rc === "]") { inClass = false; i++; continue; }
        if (rc === "\n" || rc === "\r") break;
        if (rc === "/" && !inClass) {
          i++;
          while (i < n && isIdentPart(source[i])) i++;
          break;
        }
        i++;
      }
      pushToken("regex", source.slice(start, i), start, i);
      continue;
    }
    if (ch === "{" || ch === "}") {
      if (ch === "{") {
        if (stack.length) stack[stack.length - 1].braceDepth++;
        pushToken("punct", "{", i, i + 1);
        i++;
        continue;
      }
      const top = stack[stack.length - 1];
      if (top && top.braceDepth === 0) {
        pushToken("punct", "}", i, i + 1);
        i++;
        const tplStart = top.tplStart;
        stack.pop();
        while (i < n) {
          const tc = source[i];
          if (tc === "\\") { i += 2; continue; }
          if (tc === "`") { i++; pushToken("str", source.slice(tplStart, i), tplStart, i); break; }
          if (tc === "$" && source[i + 1] === "{") {
            i += 2;
            pushToken("punct", "${", i - 2, i);
            stack.push({ kind: "template", braceDepth: 0, tplStart });
            break;
          }
          i++;
        }
        continue;
      }
      if (top) top.braceDepth--;
      pushToken("punct", "}", i, i + 1);
      i++;
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i++;
      while (i < n && isIdentPart(source[i])) i++;
      pushToken("id", source.slice(start, i), start, i);
      continue;
    }
    if (isDigit(ch) || (ch === "." && isDigit(source[i + 1] || ""))) {
      const start = i++;
      while (i < n && (isIdentPart(source[i]) || source[i] === "." || ((source[i] === "+" || source[i] === "-") && (source[i - 1] === "e" || source[i - 1] === "E")))) i++;
      pushToken("num", source.slice(start, i), start, i);
      continue;
    }
    // Multi-character operators relevant to spread (`...require(...)`), property access (`?.`), and regex lookbehind (`++`, `--`).
    const three = source.slice(i, i + 3);
    if (three === "..." || three === "===" || three === "!==") {
      pushToken("punct", three, i, i + 3);
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (two === "?." && !isDigit(source[i + 2] || "")) {
      pushToken("punct", "?.", i, i + 2);
      i += 2;
      continue;
    }
    if (two === "++" || two === "--" || two === "=>" || two === "==" || two === "!=" || two === "<=" || two === ">=" || two === "&&" || two === "||" || two === "??") {
      pushToken("punct", two, i, i + 2);
      i += 2;
      continue;
    }
    pushToken("punct", ch, i, i + 1);
    i++;
  }
  return tokens;
}

/**
 * Lexically scans CommonJS source and extracts real `require("...")` call sites.
 * Skips comments, string literals, template literals (while scanning inside `${...}`),
 * regex literals, and property accesses (`obj.require(...)`, `obj?.require(...)`).
 */
export function lexicalScanRequires(source) {
  const tokens = tokenizeJavaScript(source);
  const requires = [];
  for (let idx = 0; idx < tokens.length - 3; idx++) {
    const idTok = tokens[idx];
    if (idTok.type !== "id" || idTok.value !== "require") continue;
    const prev = idx > 0 ? tokens[idx - 1] : null;
    if (prev && ((prev.type === "punct" && (prev.value === "." || prev.value === "?."))
      || (prev.type === "id" && (prev.value === "function" || prev.value === "class")))) {
      continue;
    }
    const open = tokens[idx + 1];
    const arg = tokens[idx + 2];
    const close = tokens[idx + 3];
    if (open?.type !== "punct" || open.value !== "(") continue;
    if (arg?.type !== "str" || (arg.value[0] !== "'" && arg.value[0] !== '"')) continue;
    if (close?.type !== "punct" || close.value !== ")") continue;
    const specifier = decodeStringLiteral(arg.value);
    if (specifier === null) continue;
    requires.push({
      start: idTok.start,
      end: close.end,
      specifier,
      isRelative: specifier.startsWith("./") || specifier.startsWith("../") || specifier === "." || specifier === "..",
    });
  }
  return requires;
}

/**
 * Lexically extracts literal `t("...")` and `i18n.t("...")` translation keys from JavaScript source,
 * skipping comments, strings, regexes, declarations, and unrelated method calls.
 */
export function extractTranslationKeys(source) {
  const tokens = tokenizeJavaScript(String(source ?? ""));
  const keys = new Set();
  for (let idx = 0; idx < tokens.length - 3; idx++) {
    const idTok = tokens[idx];
    if (idTok.type !== "id" || idTok.value !== "t") continue;
    const prev = idx > 0 ? tokens[idx - 1] : null;
    if (prev?.type === "id" && (prev.value === "function" || prev.value === "class"
      || prev.value === "const" || prev.value === "let" || prev.value === "var")) {
      continue;
    }
    if (prev?.type === "punct" && (prev.value === "." || prev.value === "?.")) {
      const obj = idx >= 2 ? tokens[idx - 2] : null;
      if (!(obj?.type === "id" && obj.value === "i18n")) continue;
    }
    const open = tokens[idx + 1];
    const arg = tokens[idx + 2];
    const sep = tokens[idx + 3];
    if (open?.type !== "punct" || open.value !== "(") continue;
    if (arg?.type !== "str") continue;
    if (sep?.type !== "punct" || (sep.value !== ")" && sep.value !== ",")) continue;
    const key = decodeStringLiteral(arg.value);
    if (typeof key === "string" && key.length > 0) keys.add(key);
  }
  return [...keys];
}

function insideRoot(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function isFile(candidate) {
  try {
    const st = await lstat(candidate);
    return st.isFile() || st.isSymbolicLink();
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function resolveModulePath(importerFile, specifier, { rootDirs, fallbackResolve } = {}) {
  const dir = path.dirname(importerFile);
  const raw = path.resolve(dir, specifier);
  const candidates = path.extname(raw)
    ? [raw]
    : [raw, `${raw}.js`, `${raw}.json`, path.join(raw, "index.js"), path.join(raw, "index.json")];
  let resolved = null;
  for (const candidate of candidates) {
    if (await isFile(candidate)) {
      resolved = candidate;
      break;
    }
  }
  if (!resolved && typeof fallbackResolve === "function") {
    resolved = await fallbackResolve(specifier, importerFile);
  }
  if (!resolved) {
    const err = new Error(`Cannot resolve module ${JSON.stringify(specifier)} from ${importerFile}`);
    err.code = "MODULE_NOT_FOUND";
    throw err;
  }
  const canonical = await realpath(resolved);
  if (rootDirs?.length && !rootDirs.some(root => insideRoot(root, canonical))) {
    throw new Error(`Bundled module ${canonical} escaped allowed source roots`);
  }
  return canonical;
}

export function isAllowedExternal(specifier, { allowedExternals = [], forbidNodeBuiltins = false, forbidChildProcess = false } = {}) {
  if (forbidChildProcess && (specifier === "child_process" || specifier === "node:child_process")) {
    return false;
  }
  for (const rule of allowedExternals) {
    if (typeof rule === "string" && specifier === rule) return true;
    if (rule instanceof RegExp && rule.test(specifier)) return true;
  }
  if (!forbidNodeBuiltins && DEFAULT_BUILTIN_SET.has(specifier)) return true;
  return false;
}

/**
 * Computes deterministic SUITE_BUILD string from suite metadata (independent of git commit SHA
 * so committed bundles remain reproducible across commits under `build.mjs --check`).
 */
export function computeSuiteBuild({ suiteVersion, suiteDate, now = new Date() } = {}) {
  const version = suiteVersion || "0.0.0";
  const datePart = (suiteDate || now.toISOString().slice(0, 10)).replace(/-/g, ".");
  return `${version}+${datePart}`;
}

export function styleLayersForModules(moduleKeys) {
  const needed = new Set();
  for (const key of moduleKeys) {
    const norm = String(key || "").replace(/\\/g, "/").replace(/^\.\//, "");
    const base = path.posix.basename(norm);
    const layers = PATH_STYLE_MAP.get(norm)
      || (norm.startsWith("orbit-core/ui/") ? MODULE_STYLE_MAP.get(base)?.filter(layer => layer !== "collab-people.css") : null)
      || MODULE_STYLE_MAP.get(base);
    if (!layers) continue;
    for (const layer of layers) needed.add(layer);
  }
  if (!needed.size) return [];
  return STYLE_ORDER.filter(layer => needed.has(layer));
}

export async function collectCoreStyles(stylesRoot, layerNames) {
  if (!layerNames.length) return "";
  const parts = [];
  for (const name of layerNames) {
    const css = await readFile(path.join(stylesRoot, name), "utf8");
    parts.push(`/* --- orbit-core/styles/${name} --- */\n${css.trimEnd()}`);
  }
  return `${CORE_STYLE_BEGIN}\n/* Generated from Obsidian/orbit-core/styles/. Do not edit this shared block here. */\n${parts.join("\n\n")}\n${CORE_STYLE_END}\n`;
}

export function stripCoreStyleBlock(css) {
  const start = css.indexOf(CORE_STYLE_BEGIN);
  if (start < 0) return css;
  const end = css.indexOf(CORE_STYLE_END, start);
  if (end < 0) return css;
  const after = end + CORE_STYLE_END.length;
  const trimmed = css.slice(0, start) + css.slice(after).replace(/^\r?\n/, "");
  return trimmed;
}

/**
 * Collects CommonJS dependency graph and rewrites relative `require(...)` calls.
 */
export async function bundleCommonJs({
  entryFile,
  sourceRoot,
  allowedRoots = [sourceRoot],
  fallbackResolve = null,
  allowedExternals = ["obsidian", "electron", /^@codemirror\//, /^@lezer\//],
  forbidNodeBuiltins = false,
  forbidChildProcess = false,
  license = "",
  banner = "// Generated by orbit-core/build/bundler.mjs. Do not edit this generated bundle.",
  suiteBuild = "",
  validateSyntax = true,
  bannedPattern = null,
}) {
  const realSourceRoot = await realpath(sourceRoot);
  const realAllowedRoots = await Promise.all(allowedRoots.map(dir => realpath(dir)));
  const modules = new Map();
  const realToKey = new Map();

  async function collect(rawFile) {
    const canonical = await realpath(rawFile);
    if (realToKey.has(canonical)) return realToKey.get(canonical);
    if (!realAllowedRoots.some(root => insideRoot(root, canonical))) {
      throw new Error(`Bundled module ${canonical} escaped allowed source roots`);
    }
    const key = path.relative(realSourceRoot, canonical).split(path.sep).join("/");
    if (key.startsWith("../")) {
      throw new Error(`Bundle path escaped source root: ${key}`);
    }
    realToKey.set(canonical, key);
    if (modules.has(key)) return key;
    modules.set(key, "");

    const raw = await readFile(canonical, "utf8");
    if (path.extname(canonical) === ".json") {
      let parsed;
      try { parsed = JSON.parse(raw); }
      catch (error) { throw new Error(`Invalid JSON module ${key}: ${error.message}`); }
      modules.set(key, `module.exports = ${JSON.stringify(parsed, null, 2)};`);
      return key;
    }

    const requires = lexicalScanRequires(raw);
    let code = raw;
    for (const ref of [...requires].reverse()) {
      if (!ref.isRelative) {
        if (!isAllowedExternal(ref.specifier, { allowedExternals, forbidNodeBuiltins, forbidChildProcess })) {
          throw new Error(`Disallowed external require ${JSON.stringify(ref.specifier)} in ${key}`);
        }
        continue;
      }
      const depFile = await resolveModulePath(canonical, ref.specifier, {
        rootDirs: realAllowedRoots,
        fallbackResolve,
      });
      const depKey = await collect(depFile);
      code = code.slice(0, ref.start) + `__orbitUse(${JSON.stringify(depKey)})` + code.slice(ref.end);
    }
    modules.set(key, code);
    return key;
  }

  const entryKey = await collect(entryFile);
  const definitions = [...modules]
    .map(([id, code]) => `${JSON.stringify(id)}: (module, exports) => {\n${code}\n}`)
    .join(",\n");
  const licenseBlock = license.trim() ? `/*\n${license.trim()}\n*/\n` : "";
  const buildConst = suiteBuild ? `const __ORBIT_SUITE_BUILD__ = ${JSON.stringify(suiteBuild)};\n` : "";
  const bundle = `${banner}\n${licenseBlock}"use strict";\n${buildConst}const __orbitModules = {\n${definitions}\n};\nconst __orbitCache = new Map();\nfunction __orbitUse(id) {\n  if (__orbitCache.has(id)) return __orbitCache.get(id).exports;\n  const instance = { exports: {} };\n  __orbitCache.set(id, instance);\n  __orbitModules[id](instance, instance.exports);\n  return instance.exports;\n}\nmodule.exports = __orbitUse(${JSON.stringify(entryKey)});\n`;

  if (bannedPattern && bannedPattern.test(bundle)) {
    const match = bundle.match(bannedPattern);
    throw new Error(`Bundle failed banned-content check: matched ${JSON.stringify(match?.[0] || "")}`);
  }
  if (forbidChildProcess && bundle.includes("child_process")) {
    throw new Error("Bundle must not reference child_process");
  }
  if (validateSyntax) {
    new vm.Script(bundle, { filename: `${entryKey} (bundle)` });
  }
  return {
    entryKey,
    bundle,
    modules: [...modules.keys()],
    hash: createHash("sha256").update(bundle).digest("hex"),
  };
}

async function exists(file) {
  try { await lstat(file); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

async function safeWriteFile(file, content) {
  try {
    if ((await lstat(file)).isSymbolicLink()) throw new Error(`Refusing symlink ${file}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await writeFile(file, content);
}

/**
 * Executes the standard suite build / check / --out workflow for plugins.
 */
export async function runSuiteBuild({
  obsidianRoot,
  repoRoot = path.resolve(obsidianRoot, ".."),
  coreStylesRoot = path.join(obsidianRoot, "orbit-core/styles"),
  sourcePlugins,
  prebuiltPlugins = [],
  banner = "// Generated by orbit-collab-core/build.mjs. Do not edit this installed copy.",
  styleBanner = name => `/* Generated from ${name}/styles/*.css. Edit those files, not this one. */`,
  fallbackResolve,
  suiteBuild = "",
  allowedExternals = ["obsidian", "electron", /^@codemirror\//, /^@lezer\//],
  forbidNodeBuiltins = false,
  forbidChildProcess = false,
  bannedPattern = null,
  args = process.argv.slice(2),
}) {
  const check = args.includes("--check");
  const outIndex = args.indexOf("--out");
  const out = outIndex >= 0 ? args[outIndex + 1] : null;
  if (outIndex >= 0 && (!out || check)) throw new Error("Usage: node build.mjs [--check | --out <dir>]");
  if (args.some((arg, index) => arg !== "--check" && arg !== "--out" && index !== outIndex + 1)) {
    throw new Error("Usage: node build.mjs [--check | --out <dir>]");
  }

  let license = "";
  try { license = await readFile(path.join(repoRoot, "LICENSE"), "utf8"); }
  catch { /* Optional in standalone test fixtures. */ }

  const built = [];
  for (const name of sourcePlugins) {
    const entryFile = path.join(obsidianRoot, name, "src/plugin.js");
    if (!(await exists(entryFile))) continue;

    const result = await bundleCommonJs({
      entryFile,
      sourceRoot: obsidianRoot,
      allowedRoots: [obsidianRoot],
      fallbackResolve,
      allowedExternals,
      forbidNodeBuiltins,
      forbidChildProcess,
      license,
      banner,
      suiteBuild,
      validateSyntax: true,
      bannedPattern,
    });

    const layers = coreStylesRoot && (await exists(coreStylesRoot))
      ? styleLayersForModules(result.modules)
      : [];
    const coreStyleHeader = layers.length ? await collectCoreStyles(coreStylesRoot, layers) : "";

    const partsFolder = path.join(obsidianRoot, name, "styles");
    let parts = null;
    try { parts = (await readdir(partsFolder)).filter(file => file.endsWith(".css")).sort(); }
    catch (error) { if (error.code !== "ENOENT") throw error; }

    const styleTarget = path.join(obsidianRoot, name, "styles.css");
    let stylesheet = null;
    if (parts) {
      const ownCss = (await Promise.all(parts.map(async file =>
        `\n/* --- styles/${file} --- */\n${(await readFile(path.join(partsFolder, file), "utf8")).trimEnd()}\n`
      ))).join("");
      stylesheet = `${coreStyleHeader}${styleBanner(name)}\n${ownCss}`;
    } else if (await exists(styleTarget)) {
      const existingCss = await readFile(styleTarget, "utf8");
      const ownCss = stripCoreStyleBlock(existingCss);
      stylesheet = coreStyleHeader ? `${coreStyleHeader}${ownCss.replace(/^\r?\n/, "")}` : ownCss;
    } else if (coreStyleHeader) {
      stylesheet = coreStyleHeader;
    }

    const manifest = JSON.parse(await readFile(path.join(obsidianRoot, name, "manifest.json"), "utf8"));
    if (out) {
      const folder = path.resolve(out, manifest.id);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "main.js"), result.bundle);
      await copyFile(path.join(obsidianRoot, name, "manifest.json"), path.join(folder, "manifest.json"));
      if (stylesheet !== null) await writeFile(path.join(folder, "styles.css"), stylesheet);
      console.log(`Built ${name} into ${folder}`);
      built.push({ name, id: manifest.id, hash: result.hash });
      continue;
    }

    const target = path.join(obsidianRoot, name, "main.js");
    if (check) {
      if (await readFile(target, "utf8") !== result.bundle) throw new Error(`Stale generated bundle: ${name}/main.js`);
      if (stylesheet !== null && await readFile(styleTarget, "utf8") !== stylesheet) {
        throw new Error(`Stale generated stylesheet: ${name}/styles.css`);
      }
    } else {
      await safeWriteFile(target, result.bundle);
      if (stylesheet !== null) await safeWriteFile(styleTarget, stylesheet);
    }
    console.log(`${check ? "Verified" : "Built"} ${name}/main.js${stylesheet !== null ? " and styles.css" : ""}`);
    built.push({ name, id: manifest.id, hash: result.hash });
  }

  for (const name of prebuiltPlugins) {
    const dir = path.join(obsidianRoot, name);
    const mainPath = path.join(dir, "main.js");
    const manifestPath = path.join(dir, "manifest.json");
    const stylesPath = path.join(dir, "styles.css");
    if (!(await exists(mainPath)) || !(await exists(manifestPath))) {
      throw new Error(`Missing prebuilt plugin files in ${name}`);
    }
    const mainSource = await readFile(mainPath, "utf8");
    new vm.Script(mainSource, { filename: `${name}/main.js` });
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (out) {
      const folder = path.resolve(out, manifest.id);
      await mkdir(folder, { recursive: true });
      await copyFile(mainPath, path.join(folder, "main.js"));
      await copyFile(manifestPath, path.join(folder, "manifest.json"));
      if (await exists(stylesPath)) await copyFile(stylesPath, path.join(folder, "styles.css"));
      console.log(`Copied ${name} into ${folder}`);
    } else {
      console.log(`${check ? "Verified" : "Checked"} ${name}/main.js`);
    }
    built.push({ name, id: manifest.id, prebuilt: true });
  }

  return built;
}

function makeNoopProxy() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(_target, prop) {
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === "prototype") return {};
      return proxy;
    },
    construct() { return proxy; },
  });
  return proxy;
}

function makeObsidianStub() {
  const noopProxy = makeNoopProxy();
  class Component {
    addChild(child) { return child; }
    removeChild(child) { return child; }
    register() {}
    registerEvent() {}
    registerDomEvent() {}
    registerInterval(id) { return id; }
    load() {}
    unload() {}
    onload() {}
    onunload() {}
  }
  class Plugin extends Component {
    constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; }
    addCommand() {}
    addSettingTab() {}
    addRibbonIcon() {}
    addStatusBarItem() { return noopProxy; }
    registerView() {}
    registerEditorExtension() {}
    registerEditorSuggest() {}
    registerMarkdownPostProcessor() {}
    registerMarkdownCodeBlockProcessor() {}
    loadData() { return Promise.resolve({}); }
    saveData() { return Promise.resolve(); }
  }
  return {
    Plugin,
    Component,
    Modal: class { constructor(app) { this.app = app; this.modalEl = noopProxy; this.contentEl = noopProxy; } open() {} close() {} },
    ItemView: class extends Component { constructor(leaf) { super(); this.leaf = leaf; this.contentEl = noopProxy; this.containerEl = noopProxy; } },
    MarkdownView: class {},
    Setting: class { setName() { return this; } setDesc() { return this; } addText() { return this; } addToggle() { return this; } addDropdown() { return this; } addButton() { return this; } addExtraButton() { return this; } },
    PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = noopProxy; } },
    Notice: class {},
    TFile: class {},
    TFolder: class {},
    AbstractInputSuggest: class {},
    EditorSuggest: class {},
    FuzzySuggestModal: class {},
    SuggestModal: class {},
    Menu: class { addItem() { return this; } addSeparator() { return this; } showAtMouseEvent() {} showAtPosition() {} },
    MarkdownRenderChild: class extends Component { constructor(el) { super(); this.containerEl = el; } },
    MarkdownRenderer: { render: async () => {}, renderMarkdown: async () => {} },
    Platform: { isDesktop: true, isDesktopApp: true, isMobile: false },
    requestUrl: async () => ({ status: 200, json: {}, text: "" }),
    normalizePath: value => String(value || "").replace(/\\/g, "/").replace(/\/+/g, "/"),
    debounce: fn => { const w = (...args) => fn(...args); w.cancel = () => {}; return w; },
  };
}

export async function evaluateBundleTranslators(bundle, { instantiate = true } = {}) {
  const nodeRequire = createRequire(import.meta.url);
  const obsidianStub = makeObsidianStub();
  const noopProxy = makeNoopProxy();
  const timers = new Set();
  const intervals = new Set();
  const mockApp = {
    vault: {
      adapter: { exists: async () => false, read: async () => "", write: async () => {}, mkdir: async () => {}, list: async () => ({ files: [], folders: [] }) },
      getConfig: () => "zh-CN",
      getName: () => "vault",
      getMarkdownFiles: () => [],
      getFiles: () => [],
      on: () => ({}),
      offref() {},
    },
    workspace: {
      on: () => ({}),
      offref() {},
      trigger() {},
      onLayoutReady() {},
      getLeavesOfType: () => [],
      getActiveViewOfType: () => null,
      registerHoverLinkSource() {},
      unregisterHoverLinkSource() {},
    },
    plugins: { plugins: {}, enabledPlugins: new Set() },
    metadataCache: { on: () => ({}), offref() {}, getFileCache: () => null },
    loadLocalStorage: () => null,
    saveLocalStorage() {},
  };

  const sandboxRequire = specifier => {
    if (specifier === "obsidian") return obsidianStub;
    if (DEFAULT_BUILTIN_SET.has(specifier)) return nodeRequire(specifier);
    return noopProxy;
  };
  const sandbox = {
    console,
    URL,
    TextEncoder,
    TextDecoder,
    Map,
    Set,
    Promise,
    window: { setTimeout: (...a) => sandbox.setTimeout(...a), clearTimeout: id => sandbox.clearTimeout(id) },
    document: noopProxy,
    navigator: { language: "zh-CN" },
    setTimeout: (fn, ms, ...args) => {
      const id = globalThis.setTimeout(() => { timers.delete(id); fn(...args); }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout: id => { timers.delete(id); globalThis.clearTimeout(id); },
    setInterval: (fn, ms, ...args) => {
      const id = globalThis.setInterval(fn, ms, ...args);
      intervals.add(id);
      return id;
    },
    clearInterval: id => { intervals.delete(id); globalThis.clearInterval(id); },
  };
  sandbox.globalThis = sandbox;

  const sandboxModule = { exports: {} };
  const runner = vm.runInNewContext(
    `(function(require, module, exports){ ${bundle}\nreturn { exports: module.exports, cache: typeof __orbitCache !== "undefined" ? __orbitCache : null }; })`,
    sandbox,
    { filename: "bundle-coverage-check.js" },
  );

  let plugin = null;
  try {
    const res = runner(sandboxRequire, sandboxModule, sandboxModule.exports);
    if (instantiate && typeof res?.exports === "function") {
      try {
        plugin = new res.exports(mockApp, { id: "orbit-plugin", version: "0.0.0" });
        await Promise.resolve(plugin?.onload?.());
      } catch { /* Catalogs registered prior to host failures remain in __orbitCache. */ }
    }
    const translators = [];
    for (const entry of res?.cache?.values?.() || []) {
      if (typeof entry?.exports?.hasTranslation === "function") {
        translators.push(entry.exports);
      }
    }
    return translators;
  } finally {
    if (plugin && typeof plugin.onunload === "function") {
      try { await Promise.resolve(plugin.onunload()); } catch { /* Ignore cleanup errors in stub host. */ }
    }
    for (const id of timers) globalThis.clearTimeout(id);
    for (const id of intervals) globalThis.clearInterval(id);
  }
}

/**
 * Verifies that every literal `t("...")` key invoked by a bundle (or `sources`) is covered
 * either by explicit `catalogs` or by catalogs registered in the bundle's `runtime/i18n` module.
 */
export async function checkBundleCatalogCoverage({
  bundle = "",
  sources = null,
  catalogs = null,
  keys = null,
  instantiate = true,
} = {}) {
  let requiredKeys;
  if (Array.isArray(keys)) {
    requiredKeys = [...new Set(keys.filter(k => typeof k === "string" && k.length > 0))];
  } else if (Array.isArray(sources)) {
    const merged = new Set();
    for (const src of sources) {
      for (const k of extractTranslationKeys(src)) merged.add(k);
    }
    requiredKeys = [...merged];
  } else {
    requiredKeys = extractTranslationKeys(bundle);
  }

  let hasKey;
  if (catalogs !== null && catalogs !== undefined) {
    const list = Array.isArray(catalogs) ? catalogs : [catalogs];
    hasKey = key => list.some(cat => Boolean(cat) && typeof cat === "object" && Object.prototype.hasOwnProperty.call(cat, key));
  } else {
    const translators = bundle ? await evaluateBundleTranslators(bundle, { instantiate }) : [];
    hasKey = key => translators.some(mod => mod.hasTranslation(key));
  }

  const covered = [];
  const missing = [];
  for (const key of requiredKeys) {
    if (hasKey(key)) covered.push(key);
    else missing.push(key);
  }
  return {
    ok: missing.length === 0,
    keys: requiredKeys,
    covered,
    missing,
  };
}
