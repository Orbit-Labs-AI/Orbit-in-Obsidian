"use strict";

import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

import { asciiJavaScript, asciiJson, isAscii, proveShippedJavaScript } from "./ascii.mjs";
import { generatedMirrorText, loadAcorn, proveCss, scanCss, scanJavaScript, stripComments } from "./comments.mjs";
import { GENERATED_MIRRORS, PLUGIN_STYLESHEET_FILE, pluginOutputs } from "./outputs.mjs";

export const KIT_STYLES_PATH = "orbit-core/styles";
export const KIT_BLOCK_MARKER = "orbit-core-styles:";
export const KIT_RULES_SHOWN_COUNT = 3;
export const KIT_RULE_EXCERPT_CHARS = 120;
export const JSON_MODULE_INDENT_SPACES = 2;
export const BUILD_LABEL = /^\d{4}\.\d{2}\.\d{2}(?:-[0-9A-Za-z.-]+)?$/;
const BUNDLE_OPEN = "const __orbitModules = {\n";
const BUNDLE_CLOSE = "\n};\nconst __orbitCache = new Map();\nfunction __orbitUse(id) {\n";
const BUILTINS = new Set([...builtinModules, ...builtinModules.map(n => (n.startsWith("node:") ? n.slice(5) : `node:${n}`))]);
const ESC_MAP = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0" };

const normalizeEol = text => text.replaceAll("\r\n", "\n");
const readText = async file => normalizeEol(await readFile(file, "utf8"));
const shippedModules = new Map();
const shippedStyleModules = new Map();
let acornParser;
const acornOnce = () => (acornParser === undefined ? (acornParser = loadAcorn()) : acornParser);

function decodeStringLiteral(raw) {
  if (raw.length < 2 || raw[0] !== raw.at(-1)) return null;
  let bad = false;
  const out = raw.slice(1, -1).replace(/\\(?:\r\n|[\r\n]|x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|([\s\S])|$)/g, (m, x, ub, u4, ch) => {
    if (m === "\\\r\n" || m === "\\\n" || m === "\\\r") return "";
    if (x) return String.fromCharCode(parseInt(x, 16));
    if (ub) return String.fromCodePoint(parseInt(ub, 16));
    if (u4) return String.fromCharCode(parseInt(u4, 16));
    if (ch === undefined || ch === "x" || ch === "u") { bad = true; return ""; }
    return ESC_MAP[ch] ?? ch;
  });
  return bad ? null : out;
}

const isWholeTemplate = t => t?.type === "template" && t.value.length >= 2 && t.value[0] === "`" && t.value.at(-1) === "`";

export function lexicalScanRequires(source) {
  if (!String(source).includes("require")) return [];
  const { tokens } = scanJavaScript(source), out = [];
  for (let i = 0; i < tokens.length - 3; i++) {
    const id = tokens[i], prev = tokens[i - 1], open = tokens[i + 1], arg = tokens[i + 2], close = tokens[i + 3];
    if (id.type !== "name" || id.value !== "require") continue;
    if (prev && ((prev.type === "punct" && (prev.value === "." || prev.value === "?.")) || (prev.type === "name" && (prev.value === "function" || prev.value === "class")))) continue;
    if (open?.value !== "(" || arg?.type !== "string" || close?.value !== ")") continue;
    const specifier = decodeStringLiteral(arg.value);
    if (specifier !== null) out.push({ start: id.start, end: close.end, specifier, isRelative: /^\.\.?(\/|$)/.test(specifier) });
  }
  return out;
}

export function findDynamicRequires(source) {
  const text = String(source);
  if (!text.includes("require")) return [];
  const { tokens } = scanJavaScript(text), out = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    const id = tokens[i], prev = tokens[i - 1], open = tokens[i + 1], arg = tokens[i + 2], close = tokens[i + 3];
    if (id.type !== "name" || id.value !== "require") continue;
    if (prev && ((prev.type === "punct" && (prev.value === "." || prev.value === "?.")) || (prev.type === "name" && (prev.value === "function" || prev.value === "class")))) continue;
    if (open?.value !== "(") continue;
    if (arg?.type === "string" && close?.value === ")" && decodeStringLiteral(arg.value) !== null) continue;
    const line = text.slice(0, id.start).split("\n").length;
    const excerpt = text.slice(id.start, Math.min(text.length, (close?.end ?? open.end) + 24)).replace(/\s+/g, " ").trim();
    out.push({ start: id.start, line, excerpt });
  }
  return out;
}

export function extractTranslationKeys(source) {
  const { tokens } = scanJavaScript(String(source ?? "")), keys = new Set();
  for (let i = 0; i < tokens.length - 3; i++) {
    const id = tokens[i], prev = tokens[i - 1], open = tokens[i + 1], arg = tokens[i + 2], sep = tokens[i + 3];
    if (id.type !== "name" || id.value !== "t") continue;
    if (prev?.type === "name" && ["function", "class", "const", "let", "var"].includes(prev.value)) continue;
    if (prev?.type === "punct" && (prev.value === "." || prev.value === "?.") && !(tokens[i - 2]?.type === "name" && tokens[i - 2].value === "i18n")) continue;
    if (open?.value !== "(" || (arg?.type !== "string" && !isWholeTemplate(arg)) || (sep?.value !== ")" && sep?.value !== ",")) continue;
    const key = decodeStringLiteral(arg.value);
    if (key) keys.add(key);
  }
  return [...keys];
}

const insideRoot = (rootDir, target) => {
  const rel = path.relative(rootDir, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};
const isFile = async c => { try { return (await stat(c)).isFile(); } catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return false; throw e; } };

export async function resolveModulePath(importerFile, specifier, { rootDirs, fallbackResolve } = {}) {
  const raw = path.resolve(path.dirname(importerFile), specifier);
  const candidates = path.extname(raw) ? [raw] : [raw, `${raw}.js`, `${raw}.json`, path.join(raw, "index.js"), path.join(raw, "index.json")];
  let resolved = null;
  for (const c of candidates) if (await isFile(c)) { resolved = c; break; }
  if (!resolved && typeof fallbackResolve === "function") resolved = await fallbackResolve(specifier, importerFile);
  if (!resolved) throw Object.assign(new Error(`Cannot resolve module ${JSON.stringify(specifier)} from ${importerFile}`), { code: "MODULE_NOT_FOUND" });
  const canonical = await realpath(resolved);
  if (rootDirs?.length && !rootDirs.some(r => insideRoot(r, canonical))) throw new Error(`Bundled module ${canonical} escaped allowed source roots`);
  return canonical;
}

export function isAllowedExternal(specifier, { allowedExternals = [], forbidNodeBuiltins = false, forbidChildProcess = false } = {}) {
  if (forbidChildProcess && (specifier === "child_process" || specifier === "node:child_process")) return false;
  if (allowedExternals.some(r => (typeof r === "string" ? specifier === r : r instanceof RegExp && r.test(specifier)))) return true;
  return !forbidNodeBuiltins && BUILTINS.has(specifier);
}

export function computeSuiteBuild({ suiteVersion, suiteDate, build = "", now = new Date() } = {}) {
  const v = suiteVersion || "0.0.0";
  if (typeof build === "string" && BUILD_LABEL.test(build)) return `${v}+${build}`;
  return `${v}+${(suiteDate || now.toISOString().slice(0, 10)).replace(/-/g, ".")}`;
}

export async function readBuildLabel(sourceFile, name = "BUILD") {
  const { tokens } = scanJavaScript(await readText(sourceFile));
  for (let i = 0; i + 3 < tokens.length; i++) {
    const [kw, id, eq, lit] = tokens.slice(i, i + 4);
    if (kw.type !== "name" || kw.value !== "const" || id.value !== name || eq.value !== "=") continue;
    const label = lit.type === "string" ? decodeStringLiteral(lit.value) : "";
    if (BUILD_LABEL.test(label)) return label;
    break;
  }
  throw new Error(`${sourceFile} holds no const ${name} = "<label>" with a build label.`);
}

const cssTokText = toks => toks.map(t => (t.type === "whitespace" ? " " : t.value)).join("").replace(/\s+/g, " ").trim();

export function cssRuleTexts(css) {
  const { tokens } = scanCss(String(css)), rules = [], root = { context: "", prelude: "", declarations: [] }, blocks = [root];
  let pending = [];
  for (const t of tokens) {
    const b = blocks.at(-1);
    if (t.type === "delim" && t.value === "{") {
      blocks.push({ context: b === root ? "" : `${b.context}${b.prelude} > `, prelude: cssTokText(pending), declarations: [] });
      pending = [];
    } else if (t.type === "delim" && t.value === "}" && b !== root) {
      const d = cssTokText(pending);
      if (d) b.declarations.push(d);
      pending = [];
      blocks.pop();
      if (b.declarations.length) rules.push(`${b.context}${b.prelude}{${b.declarations.join(";")}}`);
    } else if (t.type === "delim" && t.value === ";") {
      const d = cssTokText(pending);
      if (d && b !== root) b.declarations.push(d);
      pending = [];
    } else pending.push(t);
  }
  return rules;
}

export async function readKitStyleRules(stylesRoot) {
  const rules = new Map();
  let files;
  try { files = (await readdir(stylesRoot)).filter(f => f.endsWith(".css")).sort(); }
  catch (e) { if (e.code === "ENOENT") return rules; throw e; }
  for (const f of files) for (const r of cssRuleTexts(await readText(path.join(stylesRoot, f)))) if (!rules.has(r)) rules.set(r, f);
  return rules;
}

export function kitRulesInStylesheet(css, kitRules) {
  const text = String(css), found = text.includes(KIT_BLOCK_MARKER) ? [{ layer: null, rule: KIT_BLOCK_MARKER }] : [];
  for (const rule of cssRuleTexts(text)) if (kitRules.has(rule)) found.push({ layer: kitRules.get(rule), rule });
  return found;
}

function assertOwnRulesOnly(relPath, css, kitRules) {
  const found = kitRulesInStylesheet(css, kitRules);
  if (!found.length) return;
  const shown = found.slice(0, KIT_RULES_SHOWN_COUNT)
    .map(({ layer, rule }) => (layer ? `${layer}: ${rule.slice(0, KIT_RULE_EXCERPT_CHARS)}` : `the core block marker ${rule}`));
  throw new Error(
    `Plugin stylesheet carries kit rules: ${relPath} holds ${found.length} rule(s) of ${KIT_STYLES_PATH} (${shown.join(" | ")}). `
      + "A plugin stylesheet holds its own rules only; orbit-core/ui/kit-styles.js injects the kit.",
  );
}

const assertNotBanned = (text, key, pat) => {
  if (pat && pat.test(text)) throw new Error(`Bundle failed banned-content check: matched ${JSON.stringify(text.match(pat)?.[0] || "")} in ${key}`);
};

function asciiLiteral(value, key, indent = 0) {
  const lit = asciiJson(JSON.stringify(value, null, indent));
  if (JSON.stringify(JSON.parse(lit)) !== JSON.stringify(value)) throw new Error(`Bundled module ${key} changed its value when escaped to ASCII`);
  return lit;
}

function shippedModule(raw, key, bannedPattern) {
  let shipped = shippedModules.get(raw);
  if (!shipped) {
    const stripped = stripComments(raw, { language: "javascript" }), code = asciiJavaScript(stripped);
    if (code !== raw) {
      const proof = proveShippedJavaScript(raw, code, { acorn: acornOnce() });
      if (!proof.ok) {
        throw new Error(`Bundled module ${key} would change meaning when its comments are stripped and its text is escaped to ASCII (${proof.checks.join(", ")}): ${proof.problems.join("; ")}`);
      }
    }
    shipped = { stripped, code, requires: lexicalScanRequires(code), dynamicRequires: findDynamicRequires(code) };
    shippedModules.set(raw, shipped);
  }
  if (shipped.dynamicRequires.length) {
    const bad = shipped.dynamicRequires[0];
    throw new Error(`Dynamic require(...) is not supported in bundled module ${key}:${bad.line} (${bad.excerpt}); use a static string literal.`);
  }
  assertNotBanned(shipped.stripped, key, bannedPattern);
  return shipped;
}

function shippedStyleModule(raw, key, bannedPattern) {
  let shipped = shippedStyleModules.get(raw);
  if (!shipped) {
    const stripped = stripComments(raw, { language: "css" }), proof = proveCss(raw, stripped);
    if (!proof.ok) throw new Error(`Bundled stylesheet ${key} would change when its comments are stripped: ${proof.problems.join("; ")}`);
    shipped = { stripped, code: `module.exports = ${asciiLiteral(stripped, key)};` };
    shippedStyleModules.set(raw, shipped);
  }
  assertNotBanned(shipped.stripped, key, bannedPattern);
  return shipped.code;
}

export async function bundleCommonJs({
  entryFile, sourceRoot, allowedRoots = [sourceRoot], fallbackResolve = null,
  allowedExternals = ["obsidian", "electron", /^@codemirror\//, /^@lezer\//],
  forbidNodeBuiltins = false, forbidChildProcess = false, license = "",
  banner = "// Generated by orbit-core/build/bundler.mjs. Do not edit this generated bundle.",
  suiteBuild = "", validateSyntax = true, bannedPattern = null,
}) {
  const realRoot = await realpath(sourceRoot), realAllowed = await Promise.all(allowedRoots.map(d => realpath(d)));
  const modules = new Map(), realToKey = new Map(), modId = k => asciiJson(JSON.stringify(k));

  async function collect(rawFile) {
    const canonical = await realpath(rawFile);
    if (realToKey.has(canonical)) return realToKey.get(canonical);
    if (!realAllowed.some(r => insideRoot(r, canonical))) throw new Error(`Bundled module ${canonical} escaped allowed source roots`);
    const key = path.relative(realRoot, canonical).split(path.sep).join("/");
    if (key.startsWith("../")) throw new Error(`Bundle path escaped source root: ${key}`);
    realToKey.set(canonical, key);
    if (modules.has(key)) return key;
    modules.set(key, "");

    const raw = await readText(canonical), ext = path.extname(canonical);
    if (ext === ".json") {
      let parsed;
      try { parsed = JSON.parse(raw); } catch (e) { throw new Error(`Invalid JSON module ${key}: ${e.message}`); }
      assertNotBanned(raw, key, bannedPattern);
      modules.set(key, `module.exports = ${asciiLiteral(parsed, key, JSON_MODULE_INDENT_SPACES)};`);
      return key;
    }
    if (ext === ".css") { modules.set(key, shippedStyleModule(raw, key, bannedPattern)); return key; }

    const shipped = shippedModule(raw, key, bannedPattern);
    let code = shipped.code;
    for (const ref of [...shipped.requires].reverse()) {
      if (!ref.isRelative) {
        if (!isAllowedExternal(ref.specifier, { allowedExternals, forbidNodeBuiltins, forbidChildProcess })) {
          throw new Error(`Disallowed external require ${JSON.stringify(ref.specifier)} in ${key}`);
        }
        continue;
      }
      const depKey = await collect(await resolveModulePath(canonical, ref.specifier, { rootDirs: realAllowed, fallbackResolve }));
      code = `${code.slice(0, ref.start)}__orbitUse(${modId(depKey)})${code.slice(ref.end)}`;
    }
    modules.set(key, code);
    return key;
  }

  const entryKey = await collect(entryFile);
  const defs = [...modules].map(([id, code]) => `${modId(id)}: (module, exports) => {\n${code}\n}`).join(",\n");
  const lic = license.trim() ? `/*\n${normalizeEol(license.trim())}\n*/\n` : "";
  const buildConst = suiteBuild ? `const __ORBIT_SUITE_BUILD__ = ${asciiJson(JSON.stringify(suiteBuild))};\n` : "";
  const footer = [
    "  if (__orbitCache.has(id)) return __orbitCache.get(id).exports;",
    "  const instance = { exports: {} };",
    "  __orbitCache.set(id, instance);",
    "  try { __orbitModules[id](instance, instance.exports); }",
    "  catch (error) { __orbitCache.delete(id); throw error; }",
    "  return instance.exports;",
    "}",
    `module.exports = __orbitUse(${modId(entryKey)});\n`,
  ].join("\n");
  const bundle = `${normalizeEol(banner)}\n${lic}"use strict";\n${buildConst}${BUNDLE_OPEN}${defs}${BUNDLE_CLOSE}${footer}`;

  if (bannedPattern && bannedPattern.test(bundle)) throw new Error(`Bundle failed banned-content check: matched ${JSON.stringify(bundle.match(bannedPattern)?.[0] || "")}`);
  if (forbidChildProcess && bundle.includes("child_process")) throw new Error("Bundle must not reference child_process");
  if (validateSyntax) new vm.Script(bundle, { filename: `${entryKey} (bundle)` });
  return { entryKey, bundle, modules: [...modules.keys()], hash: createHash("sha256").update(bundle).digest("hex") };
}

async function safeWriteFile(file, content) {
  try { if ((await lstat(file)).isSymbolicLink()) throw new Error(`Refusing symlink ${file}`); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  await writeFile(file, content);
}

const readIfPresent = file => readText(file).catch(e => { if (e.code === "ENOENT") return null; throw e; });

async function composedStylesheet(obsidianRoot, output, banner, kitRules, relPath) {
  const dir = path.join(obsidianRoot, output.parts);
  const parts = (await readdir(dir)).filter(f => f.endsWith(".css")).sort();
  const raws = await Promise.all(parts.map(async f => ({ f, raw: await readText(path.join(dir, f)) })));
  if (kitRules && relPath) assertOwnRulesOnly(relPath, raws.map(r => r.raw).join("\n"), kitRules);
  const css = raws.map(({ f, raw }) => `\n/* --- styles/${f} --- */\n${stripComments(raw, { language: "css" }).trimEnd()}\n`).join("");
  return `${normalizeEol(banner)}\n${css}`;
}

export function bundleModuleIds(bundle) {
  const text = String(bundle ?? ""), open = text.indexOf(BUNDLE_OPEN), close = text.lastIndexOf(BUNDLE_CLOSE);
  if (open < 0 || close < open) throw new Error("This is not a bundle written by the Orbit bundler.");
  return Object.keys(new vm.Script(`({${text.slice(open + BUNDLE_OPEN.length, close)}\n})`, { filename: "bundle module table" }).runInNewContext({}));
}

export async function runSuiteBuild({
  obsidianRoot, repoRoot = path.resolve(obsidianRoot, ".."), sourcePlugins, mirrors = [],
  banner = "// Generated by orbit-collab-core/build.mjs. Do not edit this installed copy.",
  styleBanner = name => `/* Generated from ${name}/styles/*.css. Edit those files, not this one. */`,
  fallbackResolve, suiteBuild = "", allowedExternals = ["obsidian", "electron", /^@codemirror\//, /^@lezer\//],
  forbidNodeBuiltins = false, forbidChildProcess = false, bannedPattern = null, args = process.argv.slice(2),
}) {
  const check = args.includes("--check"), outIdx = args.indexOf("--out"), out = outIdx >= 0 ? args[outIdx + 1] : null;
  if ((outIdx >= 0 && (!out || check)) || args.some((a, i) => a !== "--check" && a !== "--out" && (outIdx < 0 || i !== outIdx + 1))) {
    throw new Error("Usage: node build.mjs [--check | --out <dir>]");
  }
  const license = (await readIfPresent(path.join(repoRoot, "LICENSE"))) || "";
  const kitRules = await readKitStyleRules(path.join(obsidianRoot, ...KIT_STYLES_PATH.split("/")));

  for (const m of mirrors) {
    if (!GENERATED_MIRRORS.includes(m)) throw new Error(`Unknown generated mirror ${JSON.stringify(m?.path)}; declare it in orbit-core/build/outputs.mjs`);
    const text = generatedMirrorText(m.source, await readText(path.join(repoRoot, m.source)));
    const target = path.join(obsidianRoot, m.path);
    if (check || out) {
      if (await readIfPresent(target) !== text) throw new Error(`Stale generated mirror: ${m.path}${out ? "; run node build.mjs first" : ""}`);
    } else {
      await safeWriteFile(target, text);
      console.log(`Built ${m.path} from ${m.source}`);
    }
  }

  const built = [];
  for (const name of sourcePlugins) {
    const outputs = pluginOutputs(obsidianRoot, name);
    if (!outputs.some(o => o.kind === "bundle")) continue;
    const result = await bundleCommonJs({
      entryFile: path.join(obsidianRoot, name, "src/plugin.js"), sourceRoot: obsidianRoot, allowedRoots: [obsidianRoot],
      fallbackResolve, allowedExternals, forbidNodeBuiltins, forbidChildProcess, license, banner, suiteBuild, validateSyntax: true, bannedPattern,
    });
    if (!isAscii(result.bundle)) throw new Error(`${name}/main.js contains non-ASCII text; the bundle was not written.`);
    const styleTarget = path.join(obsidianRoot, name, PLUGIN_STYLESHEET_FILE);
    const styleOut = outputs.find(o => o.kind === "stylesheet");
    const genCss = styleOut ? await composedStylesheet(obsidianRoot, styleOut, styleBanner(name), kitRules, `${name}/${PLUGIN_STYLESHEET_FILE}`) : null;
    const shipCss = genCss ?? await readIfPresent(styleTarget);
    if (!genCss && shipCss !== null) assertOwnRulesOnly(`${name}/${PLUGIN_STYLESHEET_FILE}`, shipCss, kitRules);

    const manifestText = await readText(path.join(obsidianRoot, name, "manifest.json"));
    const manifest = JSON.parse(manifestText);
    if (out) {
      const folder = path.resolve(out, manifest.id);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "main.js"), result.bundle);
      await writeFile(path.join(folder, "manifest.json"), manifestText);
      if (shipCss !== null) await writeFile(path.join(folder, PLUGIN_STYLESHEET_FILE), shipCss);
      console.log(`Built ${name} into ${folder}`);
      built.push({ name, id: manifest.id, hash: result.hash });
      continue;
    }
    const target = path.join(obsidianRoot, name, "main.js");
    if (check) {
      if (await readIfPresent(target) !== result.bundle) throw new Error(`Stale generated bundle: ${name}/main.js`);
      if (genCss !== null && await readIfPresent(styleTarget) !== genCss) throw new Error(`Stale generated stylesheet: ${name}/${PLUGIN_STYLESHEET_FILE}`);
    } else {
      await safeWriteFile(target, result.bundle);
      if (genCss !== null) await safeWriteFile(styleTarget, genCss);
    }
    console.log(`${check ? "Verified" : "Built"} ${name}/main.js${genCss !== null ? " and styles.css" : ""}`);
    built.push({ name, id: manifest.id, hash: result.hash });
  }
  return built;
}

function makeObsidianStub(noop) {
  const self = () => new Proxy({}, { get: (_t, p) => (p === "then" ? undefined : () => self()) });
  class Component {
    addChild(c) { return c; } removeChild(c) { return c; } register() {} registerEvent() {} registerDomEvent() {}
    registerInterval(id) { return id; } load() {} unload() {} onload() {} onunload() {}
  }
  class Plugin extends Component {
    constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; }
    addCommand() {} addSettingTab() {} addRibbonIcon() {} addStatusBarItem() { return noop; }
    registerView() {} registerEditorExtension() {} registerEditorSuggest() {}
    registerMarkdownPostProcessor() {} registerMarkdownCodeBlockProcessor() {}
    loadData() { return Promise.resolve({}); } saveData() { return Promise.resolve(); }
  }
  class Base {}
  return {
    Plugin, Component, MarkdownView: Base, Notice: Base, TFile: Base, TFolder: Base,
    AbstractInputSuggest: Base, EditorSuggest: Base, FuzzySuggestModal: Base, SuggestModal: Base,
    Modal: class { constructor(app) { this.app = app; this.modalEl = noop; this.contentEl = noop; } open() {} close() {} },
    ItemView: class extends Component { constructor(leaf) { super(); this.leaf = leaf; this.contentEl = noop; this.containerEl = noop; } },
    PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = noop; } },
    MarkdownRenderChild: class extends Component { constructor(el) { super(); this.containerEl = el; } },
    Setting: class { constructor() { return self(); } },
    Menu: class { addItem() { return this; } addSeparator() { return this; } showAtMouseEvent() {} showAtPosition() {} },
    MarkdownRenderer: { render: async () => {}, renderMarkdown: async () => {} },
    Platform: { isDesktop: true, isDesktopApp: true, isMobile: false },
    requestUrl: async () => ({ status: 200, json: {}, text: "" }),
    normalizePath: v => String(v || "").replace(/\\/g, "/").replace(/\/+/g, "/"),
    debounce: fn => { const w = (...a) => fn(...a); w.cancel = () => {}; return w; },
  };
}

export async function evaluateBundleTranslators(bundle, { instantiate = true } = {}) {
  const nodeRequire = createRequire(import.meta.url);
  const noop = new Proxy(function () { return noop; }, {
    get(_t, p) { return p === Symbol.toPrimitive ? () => "" : p === "prototype" ? {} : noop; },
    construct() { return noop; },
  });
  const obsidianStub = makeObsidianStub(noop), timers = new Set(), intervals = new Set();
  const mockApp = {
    vault: {
      adapter: { exists: async () => false, read: async () => "", write: async () => {}, mkdir: async () => {}, list: async () => ({ files: [], folders: [] }) },
      getConfig: () => "zh-CN", getName: () => "vault", getMarkdownFiles: () => [], getFiles: () => [], on: () => ({}), offref() {},
    },
    workspace: { on: () => ({}), offref() {}, trigger() {}, onLayoutReady() {}, getLeavesOfType: () => [], getActiveViewOfType: () => null, registerHoverLinkSource() {}, unregisterHoverLinkSource() {} },
    plugins: { plugins: {}, enabledPlugins: new Set() },
    metadataCache: { on: () => ({}), offref() {}, getFileCache: () => null },
    loadLocalStorage: () => null, saveLocalStorage() {},
  };
  const sandbox = {
    console, URL, TextEncoder, TextDecoder, Map, Set, Promise, document: noop, navigator: { language: "zh-CN" },
    setTimeout: (fn, ms, ...a) => { const id = globalThis.setTimeout(() => { timers.delete(id); fn(...a); }, ms); timers.add(id); return id; },
    clearTimeout: id => { timers.delete(id); globalThis.clearTimeout(id); },
    setInterval: (fn, ms, ...a) => { const id = globalThis.setInterval(fn, ms, ...a); intervals.add(id); return id; },
    clearInterval: id => { intervals.delete(id); globalThis.clearInterval(id); },
  };
  sandbox.window = { setTimeout: (...a) => sandbox.setTimeout(...a), clearTimeout: id => sandbox.clearTimeout(id) };
  sandbox.globalThis = sandbox;
  const req = s => (s === "obsidian" ? obsidianStub : BUILTINS.has(s) ? nodeRequire(s) : noop);
  const mod = { exports: {} };
  const runner = vm.runInNewContext(
    `(function(require, module, exports){ ${bundle}\nreturn { exports: module.exports, cache: typeof __orbitCache !== "undefined" ? __orbitCache : null }; })`,
    sandbox, { filename: "bundle-coverage-check.js" },
  );
  let plugin = null;
  try {
    const res = runner(req, mod, mod.exports);
    if (instantiate && typeof res?.exports === "function") {
      try { plugin = new res.exports(mockApp, { id: "orbit-plugin", version: "0.0.0" }); await Promise.resolve(plugin?.onload?.()); } catch {}
    }
    return [...(res?.cache?.values?.() || [])].map(e => e?.exports).filter(e => typeof e?.hasTranslation === "function");
  } finally {
    if (typeof plugin?.onunload === "function") try { await Promise.resolve(plugin.onunload()); } catch {}
    for (const id of timers) globalThis.clearTimeout(id);
    for (const id of intervals) globalThis.clearInterval(id);
  }
}

export async function checkBundleCatalogCoverage({ bundle = "", sources = null, catalogs = null, keys = null, instantiate = true } = {}) {
  const required = Array.isArray(keys) ? [...new Set(keys.filter(k => typeof k === "string" && k))]
    : Array.isArray(sources) ? [...new Set(sources.flatMap(extractTranslationKeys))] : extractTranslationKeys(bundle);
  let hasKey;
  if (catalogs != null) {
    const list = Array.isArray(catalogs) ? catalogs : [catalogs];
    hasKey = k => list.some(c => Boolean(c) && typeof c === "object" && Object.hasOwn(c, k));
  } else {
    const translators = bundle ? await evaluateBundleTranslators(bundle, { instantiate }) : [];
    hasKey = k => translators.some(m => m.hasTranslation(k));
  }
  const covered = [], missing = [];
  for (const k of required) (hasKey(k) ? covered : missing).push(k);
  return { ok: !missing.length, keys: required, covered, missing };
}
