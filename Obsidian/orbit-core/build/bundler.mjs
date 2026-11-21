"use strict";

import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

import { asciiJavaScript, asciiJson, proveShippedJavaScript } from "./ascii.mjs";
import { generatedMirrorText, loadAcorn, proveCss, scanCss, scanJavaScript, stripComments } from "./comments.mjs";
import { GENERATED_MIRRORS, PLUGIN_STYLESHEET_FILE, pluginOutputs } from "./outputs.mjs";

export const KIT_STYLES_PATH = "orbit-core/styles";
export const KIT_BLOCK_MARKER = "orbit-core-styles:";
export const KIT_RULES_SHOWN_COUNT = 3;
export const KIT_RULE_EXCERPT_CHARS = 120;
export const JSON_MODULE_INDENT_SPACES = 2;

const DEFAULT_BUILTIN_SET = new Set([
  ...builtinModules,
  ...builtinModules.map(name => (name.startsWith("node:") ? name.slice(5) : `node:${name}`)),
]);

const shippedModules = new Map();
const shippedStyleModules = new Map();
let acornParser;

function acornOnce() {
  if (acornParser === undefined) acornParser = loadAcorn();
  return acornParser;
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

function isWholeTemplate(token) {
  return token?.type === "template" && token.value.length >= 2 && token.value.startsWith("`") && token.value.endsWith("`");
}

export function lexicalScanRequires(source) {
  if (!String(source).includes("require")) return [];
  const { tokens } = scanJavaScript(source);
  const requires = [];
  for (let idx = 0; idx < tokens.length - 3; idx++) {
    const idTok = tokens[idx];
    if (idTok.type !== "name" || idTok.value !== "require") continue;
    const prev = idx > 0 ? tokens[idx - 1] : null;
    if (prev && ((prev.type === "punct" && (prev.value === "." || prev.value === "?."))
      || (prev.type === "name" && (prev.value === "function" || prev.value === "class")))) {
      continue;
    }
    const open = tokens[idx + 1];
    const arg = tokens[idx + 2];
    const close = tokens[idx + 3];
    if (open?.type !== "punct" || open.value !== "(") continue;
    if (arg?.type !== "string") continue;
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

export function extractTranslationKeys(source) {
  const { tokens } = scanJavaScript(String(source ?? ""));
  const keys = new Set();
  for (let idx = 0; idx < tokens.length - 3; idx++) {
    const idTok = tokens[idx];
    if (idTok.type !== "name" || idTok.value !== "t") continue;
    const prev = idx > 0 ? tokens[idx - 1] : null;
    if (prev?.type === "name" && (prev.value === "function" || prev.value === "class"
      || prev.value === "const" || prev.value === "let" || prev.value === "var")) {
      continue;
    }
    if (prev?.type === "punct" && (prev.value === "." || prev.value === "?.")) {
      const obj = idx >= 2 ? tokens[idx - 2] : null;
      if (!(obj?.type === "name" && obj.value === "i18n")) continue;
    }
    const open = tokens[idx + 1];
    const arg = tokens[idx + 2];
    const sep = tokens[idx + 3];
    if (open?.type !== "punct" || open.value !== "(") continue;
    if (arg?.type !== "string" && !isWholeTemplate(arg)) continue;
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

function cssTokenText(tokens) {
  return tokens.map(token => (token.type === "whitespace" ? " " : token.value)).join("").replace(/\s+/g, " ").trim();
}

export function cssRuleTexts(css) {
  const { tokens } = scanCss(String(css));
  const rules = [];
  const root = { context: "", prelude: "", declarations: [] };
  const blocks = [root];
  let pending = [];
  for (const token of tokens) {
    const block = blocks[blocks.length - 1];
    if (token.type === "delim" && token.value === "{") {
      blocks.push({ context: block === root ? "" : `${block.context}${block.prelude} > `, prelude: cssTokenText(pending), declarations: [] });
      pending = [];
    } else if (token.type === "delim" && token.value === "}" && block !== root) {
      const declaration = cssTokenText(pending);
      if (declaration) block.declarations.push(declaration);
      pending = [];
      blocks.pop();
      if (block.declarations.length) rules.push(`${block.context}${block.prelude}{${block.declarations.join(";")}}`);
    } else if (token.type === "delim" && token.value === ";") {
      const declaration = cssTokenText(pending);
      if (declaration && block !== root) block.declarations.push(declaration);
      pending = [];
    } else {
      pending.push(token);
    }
  }
  return rules;
}

export async function readKitStyleRules(stylesRoot) {
  const rules = new Map();
  let files;
  try { files = (await readdir(stylesRoot)).filter(file => file.endsWith(".css")).sort(); }
  catch (error) { if (error.code === "ENOENT") return rules; throw error; }
  for (const file of files) {
    for (const rule of cssRuleTexts(await readFile(path.join(stylesRoot, file), "utf8"))) {
      if (!rules.has(rule)) rules.set(rule, file);
    }
  }
  return rules;
}

export function kitRulesInStylesheet(css, kitRules) {
  const text = String(css);
  const found = text.includes(KIT_BLOCK_MARKER) ? [{ layer: null, rule: KIT_BLOCK_MARKER }] : [];
  for (const rule of cssRuleTexts(text)) {
    if (kitRules.has(rule)) found.push({ layer: kitRules.get(rule), rule });
  }
  return found;
}

function assertOwnRulesOnly(relPath, css, kitRules) {
  const found = kitRulesInStylesheet(css, kitRules);
  if (!found.length) return;
  const shown = found.slice(0, KIT_RULES_SHOWN_COUNT)
    .map(({ layer, rule }) => (layer ? `${layer}: ${rule.slice(0, KIT_RULE_EXCERPT_CHARS)}` : `the core block marker ${rule}`));
  throw new Error(`Plugin stylesheet carries kit rules: ${relPath} holds ${found.length} rule(s) of ${KIT_STYLES_PATH} (${shown.join(" | ")}). A plugin stylesheet holds its own rules only; orbit-core/ui/kit-styles.js injects the kit.`);
}

function assertNotBanned(text, key, bannedPattern) {
  if (!bannedPattern || !bannedPattern.test(text)) return;
  const match = text.match(bannedPattern);
  throw new Error(`Bundle failed banned-content check: matched ${JSON.stringify(match?.[0] || "")} in ${key}`);
}

function shippedModule(raw, key, bannedPattern) {
  let shipped = shippedModules.get(raw);
  if (shipped === undefined) {
    const stripped = stripComments(raw, { language: "javascript" });
    const code = asciiJavaScript(stripped);
    if (code !== raw) {
      const proof = proveShippedJavaScript(raw, code, { acorn: acornOnce() });
      if (!proof.ok) {
        throw new Error(`Bundled module ${key} would change meaning when its comments are stripped and its text is escaped to ASCII (${proof.checks.join(", ")}): ${proof.problems.join("; ")}`);
      }
    }
    shipped = { stripped, code, requires: lexicalScanRequires(code) };
    shippedModules.set(raw, shipped);
  }
  assertNotBanned(shipped.stripped, key, bannedPattern);
  return shipped;
}

function asciiLiteral(value, key, indentSpaces = 0) {
  const literal = asciiJson(JSON.stringify(value, null, indentSpaces));
  if (JSON.stringify(JSON.parse(literal)) !== JSON.stringify(value)) {
    throw new Error(`Bundled module ${key} changed its value when escaped to ASCII`);
  }
  return literal;
}

function shippedStyleModule(raw, key, bannedPattern) {
  let shipped = shippedStyleModules.get(raw);
  if (shipped === undefined) {
    const stripped = stripComments(raw, { language: "css" });
    const proof = proveCss(raw, stripped);
    if (!proof.ok) throw new Error(`Bundled stylesheet ${key} would change when its comments are stripped: ${proof.problems.join("; ")}`);
    shipped = { stripped, code: `module.exports = ${asciiLiteral(stripped, key)};` };
    shippedStyleModules.set(raw, shipped);
  }
  assertNotBanned(shipped.stripped, key, bannedPattern);
  return shipped.code;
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
  const moduleId = key => asciiJson(JSON.stringify(key));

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
      assertNotBanned(raw, key, bannedPattern);
      modules.set(key, `module.exports = ${asciiLiteral(parsed, key, JSON_MODULE_INDENT_SPACES)};`);
      return key;
    }
    if (path.extname(canonical) === ".css") {
      modules.set(key, shippedStyleModule(raw, key, bannedPattern));
      return key;
    }

    const shipped = shippedModule(raw, key, bannedPattern);
    let code = shipped.code;
    for (const ref of [...shipped.requires].reverse()) {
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
      code = code.slice(0, ref.start) + `__orbitUse(${moduleId(depKey)})` + code.slice(ref.end);
    }
    modules.set(key, code);
    return key;
  }

  const entryKey = await collect(entryFile);
  const definitions = [...modules]
    .map(([id, code]) => `${moduleId(id)}: (module, exports) => {\n${code}\n}`)
    .join(",\n");
  const licenseBlock = license.trim() ? `/*\n${license.trim()}\n*/\n` : "";
  const buildConst = suiteBuild ? `const __ORBIT_SUITE_BUILD__ = ${asciiJson(JSON.stringify(suiteBuild))};\n` : "";
  const bundle = `${banner}\n${licenseBlock}"use strict";\n${buildConst}const __orbitModules = {\n${definitions}\n};\nconst __orbitCache = new Map();\nfunction __orbitUse(id) {\n  if (__orbitCache.has(id)) return __orbitCache.get(id).exports;\n  const instance = { exports: {} };\n  __orbitCache.set(id, instance);\n  __orbitModules[id](instance, instance.exports);\n  return instance.exports;\n}\nmodule.exports = __orbitUse(${moduleId(entryKey)});\n`;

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

async function readTextIfPresent(file) {
  try { return await readFile(file, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

async function composedStylesheet(obsidianRoot, output, banner) {
  const partsFolder = path.join(obsidianRoot, output.parts);
  const parts = (await readdir(partsFolder)).filter(file => file.endsWith(".css")).sort();
  const ownCss = (await Promise.all(parts.map(async file =>
    `\n/* --- styles/${file} --- */\n${(await readFile(path.join(partsFolder, file), "utf8")).trimEnd()}\n`
  ))).join("");
  return `${banner}\n${ownCss}`;
}

async function buildMirror(mirror, { obsidianRoot, repoRoot, check, out }) {
  if (!GENERATED_MIRRORS.includes(mirror)) {
    throw new Error(`Unknown generated mirror ${JSON.stringify(mirror?.path)}; declare it in orbit-core/build/outputs.mjs`);
  }
  const text = generatedMirrorText(mirror.source, await readFile(path.join(repoRoot, mirror.source), "utf8"));
  const target = path.join(obsidianRoot, mirror.path);
  if (check || out) {
    if (await readTextIfPresent(target) !== text) {
      throw new Error(`Stale generated mirror: ${mirror.path}${out ? "; run node build.mjs first" : ""}`);
    }
    return;
  }
  await safeWriteFile(target, text);
  console.log(`Built ${mirror.path} from ${mirror.source}`);
}

/**
 * Executes the standard suite build / check / --out workflow for plugins.
 */
export async function runSuiteBuild({
  obsidianRoot,
  repoRoot = path.resolve(obsidianRoot, ".."),
  sourcePlugins,
  prebuiltPlugins = [],
  mirrors = [],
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

  const kitRules = await readKitStyleRules(path.join(obsidianRoot, ...KIT_STYLES_PATH.split("/")));
  for (const mirror of mirrors) await buildMirror(mirror, { obsidianRoot, repoRoot, check, out });

  const built = [];
  for (const name of sourcePlugins) {
    const outputs = pluginOutputs(obsidianRoot, name);
    if (!outputs.some(output => output.kind === "bundle")) continue;

    const result = await bundleCommonJs({
      entryFile: path.join(obsidianRoot, name, "src/plugin.js"),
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

    const styleTarget = path.join(obsidianRoot, name, PLUGIN_STYLESHEET_FILE);
    const stylesheetOutput = outputs.find(output => output.kind === "stylesheet");
    const generatedStylesheet = stylesheetOutput ? await composedStylesheet(obsidianRoot, stylesheetOutput, styleBanner(name)) : null;
    const shippedStylesheet = generatedStylesheet ?? await readTextIfPresent(styleTarget);
    if (shippedStylesheet !== null) assertOwnRulesOnly(`${name}/${PLUGIN_STYLESHEET_FILE}`, shippedStylesheet, kitRules);

    const manifest = JSON.parse(await readFile(path.join(obsidianRoot, name, "manifest.json"), "utf8"));
    if (out) {
      const folder = path.resolve(out, manifest.id);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "main.js"), result.bundle);
      await copyFile(path.join(obsidianRoot, name, "manifest.json"), path.join(folder, "manifest.json"));
      if (shippedStylesheet !== null) await writeFile(path.join(folder, PLUGIN_STYLESHEET_FILE), shippedStylesheet);
      console.log(`Built ${name} into ${folder}`);
      built.push({ name, id: manifest.id, hash: result.hash });
      continue;
    }

    const target = path.join(obsidianRoot, name, "main.js");
    if (check) {
      if (await readTextIfPresent(target) !== result.bundle) throw new Error(`Stale generated bundle: ${name}/main.js`);
      if (generatedStylesheet !== null && await readTextIfPresent(styleTarget) !== generatedStylesheet) {
        throw new Error(`Stale generated stylesheet: ${name}/${PLUGIN_STYLESHEET_FILE}`);
      }
    } else {
      await safeWriteFile(target, result.bundle);
      if (generatedStylesheet !== null) await safeWriteFile(styleTarget, generatedStylesheet);
    }
    console.log(`${check ? "Verified" : "Built"} ${name}/main.js${generatedStylesheet !== null ? " and styles.css" : ""}`);
    built.push({ name, id: manifest.id, hash: result.hash });
  }

  for (const name of prebuiltPlugins) {
    const dir = path.join(obsidianRoot, name);
    const mainPath = path.join(dir, "main.js");
    const manifestPath = path.join(dir, "manifest.json");
    const stylesPath = path.join(dir, PLUGIN_STYLESHEET_FILE);
    if (!(await exists(mainPath)) || !(await exists(manifestPath))) {
      throw new Error(`Missing prebuilt plugin files in ${name}`);
    }
    const mainSource = await readFile(mainPath, "utf8");
    new vm.Script(mainSource, { filename: `${name}/main.js` });
    const prebuiltStylesheet = await readTextIfPresent(stylesPath);
    if (prebuiltStylesheet !== null) assertOwnRulesOnly(`${name}/${PLUGIN_STYLESHEET_FILE}`, prebuiltStylesheet, kitRules);
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (out) {
      const folder = path.resolve(out, manifest.id);
      await mkdir(folder, { recursive: true });
      await copyFile(mainPath, path.join(folder, "main.js"));
      await copyFile(manifestPath, path.join(folder, "manifest.json"));
      if (prebuiltStylesheet !== null) await copyFile(stylesPath, path.join(folder, PLUGIN_STYLESHEET_FILE));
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
