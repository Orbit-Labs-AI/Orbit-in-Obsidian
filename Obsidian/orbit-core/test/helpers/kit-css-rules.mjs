import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanCss } from "../../build/comments.mjs";

export const ORBIT_CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const OBSIDIAN_ROOT = path.resolve(ORBIT_CORE_ROOT, "..");
export const KIT_STYLES_ROOT = path.join(ORBIT_CORE_ROOT, "styles");
export const CORE_BLOCK_BEGIN = "/* === orbit-core-styles:begin === */";
export const CORE_BLOCK_END = "/* === orbit-core-styles:end === */";
export const STALE_BRANCH_FOLDERS = Object.freeze(["orbit-personal"]);

export const MOTION_PROPERTIES = Object.freeze(["transform", "opacity", "color", "background-color", "border-color", "box-shadow", "outline-color", "fill", "stroke"]);
export const LONG_KEYFRAMES = Object.freeze(["orbit-ui-spin", "orbit-ui-progress", "orbit-ui-pulse", "orbit-board-flash", "orbit-comment-flash", "orbit-comment-flash-line", "orbit-reveal-fade", "orbit-change-fade", "orbit-change-word"]);
export const MOTION_TOKEN_MS = Object.freeze({ "--orbit-ui-feedback": 80, "--orbit-ui-fast": 100, "--orbit-ui-slow": 100 });
export const LONG_MOTION_TOKEN_MS = Object.freeze({ "--orbit-ui-pulse": 1200 });
export const DELAY_TOKENS = Object.freeze(["--orbit-ui-busy-delay", "--orbit-ui-progress-delay", "--orbit-ui-reveal-delay", "--orbit-ui-feedback", "--orbit-ui-fast", "--orbit-ui-slow"]);
export const EASING_TOKENS = Object.freeze(["--orbit-ui-ease", "--orbit-ui-ease-exit"]);
export const MOTION_LIMIT_MS = 100;
export const FOCUS_TOKENS = Object.freeze(["--orbit-ui-focus-color", "--orbit-ui-focus-ring", "--orbit-ui-focus-ring-inset"]);
export const THEME_SELECTORS = Object.freeze(["body", ".theme-dark", ":root"]);

const EASING_KEYWORDS = new Set(["ease", "linear", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end"]);
const ANIMATION_KEYWORDS = new Set(["infinite", "normal", "reverse", "alternate", "alternate-reverse", "none", "forwards", "backwards", "both", "running", "paused", "auto"]);
const BLOCK_AT_RULES = /^@(media|supports|container|layer|starting-style|scope|document)\b/i;
const LEGACY_PSEUDO_ELEMENTS = new Set(["before", "after", "first-line", "first-letter"]);

export function blankComments(source) {
  const text = String(source);
  const { comments } = scanCss(text);
  let out = "";
  let cursor = 0;
  for (const { start, end } of comments) {
    out += text.slice(cursor, start) + text.slice(start, end).replace(/[^\n]/g, " ");
    cursor = end;
  }
  return out + text.slice(cursor);
}

export function withoutCoreBlock(source) {
  const text = String(source);
  const begin = text.indexOf(CORE_BLOCK_BEGIN);
  if (begin < 0) return text;
  const end = text.indexOf(CORE_BLOCK_END, begin);
  const stop = end < 0 ? text.length : end + CORE_BLOCK_END.length;
  return text.slice(0, begin) + text.slice(begin, stop).replace(/[^\n]/g, " ") + text.slice(stop);
}

export function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (character === "\\") index++;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") quote = character;
    else if (character === "(" || character === "[") depth++;
    else if (character === ")" || character === "]") depth--;
    else if (depth === 0 && (separator === " " ? /\s/.test(character) : character === separator)) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

function lineAt(text, index) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor++) if (text[cursor] === "\n") line++;
  return line;
}

function nestSelector(selector, parents) {
  if (!parents) return selector;
  const parent = parents.length === 1 ? parents[0] : `:is(${parents.join(", ")})`;
  return selector.includes("&") ? selector.replace(/&/g, parent) : `${parent} ${selector}`;
}

export function parseCss(source, { file = "" } = {}) {
  const text = blankComments(source);
  const rules = [];
  const keyframes = [];
  let order = 0;
  let index = 0;
  const readPrelude = () => {
    const start = index;
    let depth = 0;
    let quote = "";
    while (index < text.length) {
      const character = text[index];
      if (quote) {
        if (character === "\\") index++;
        else if (character === quote) quote = "";
      } else if (character === "\"" || character === "'") quote = character;
      else if (character === "(" || character === "[") depth++;
      else if (character === ")" || character === "]") depth--;
      else if (depth === 0 && (character === "{" || character === ";" || character === "}")) break;
      index++;
    }
    return { prelude: text.slice(start, index), start };
  };
  const skipSpace = () => { while (index < text.length && /\s/.test(text[index])) index++; };
  const declarationOf = (raw, start) => {
    const colon = raw.indexOf(":");
    if (colon < 0) return null;
    let value = raw.slice(colon + 1).trim();
    const important = /!\s*important\s*$/i.test(value);
    if (important) value = value.replace(/!\s*important\s*$/i, "").trim();
    return { property: raw.slice(0, colon).trim().toLowerCase(), value, important, line: lineAt(text, start + raw.search(/\S/)) };
  };
  const readKeyframes = (name, context, line) => {
    const frames = [];
    while (index < text.length) {
      skipSpace();
      if (text[index] === "}") { index++; break; }
      const { prelude } = readPrelude();
      if (text[index] !== "{") { index++; continue; }
      index++;
      const declarations = [];
      while (index < text.length) {
        skipSpace();
        if (text[index] === "}") { index++; break; }
        const { prelude: raw, start } = readPrelude();
        if (text[index] === ";") index++;
        const declaration = declarationOf(raw, start);
        if (declaration) declarations.push(declaration);
      }
      frames.push({ selectors: splitTopLevel(prelude.trim(), ","), declarations });
    }
    keyframes.push({ name, context, line, file, frames });
  };
  const readBlock = (context, parents) => {
    const declarations = [];
    while (index < text.length) {
      skipSpace();
      if (index >= text.length) break;
      if (text[index] === "}") { index++; break; }
      const { prelude: raw, start } = readPrelude();
      const prelude = raw.trim();
      if (text[index] === ";" || text[index] === "}" || index >= text.length) {
        if (text[index] === ";") index++;
        if (parents) { const declaration = declarationOf(raw, start); if (declaration) declarations.push(declaration); }
        continue;
      }
      index++;
      const line = lineAt(text, start + raw.search(/\S/));
      const keyframesMatch = /^@(?:-webkit-)?keyframes\s+([^\s{]+)/i.exec(prelude);
      if (keyframesMatch) { readKeyframes(keyframesMatch[1], context, line); continue; }
      if (prelude.startsWith("@")) {
        if (BLOCK_AT_RULES.test(prelude)) readBlock([...context, prelude], parents);
        else { let depth = 1; while (index < text.length && depth) { if (text[index] === "{") depth++; else if (text[index] === "}") depth--; index++; } }
        continue;
      }
      const selectors = splitTopLevel(prelude, ",").map(selector => nestSelector(selector, parents));
      const rule = { file, line, order: order++, selectors, declarations: [], context };
      rules.push(rule);
      rule.declarations = readBlock(context, selectors);
    }
    return declarations;
  };
  readBlock([], null);
  return { rules, keyframes };
}

export function readCssFile(absolute, { skipCoreBlock = false } = {}) {
  const raw = fs.readFileSync(absolute, "utf8");
  return skipCoreBlock ? withoutCoreBlock(raw) : raw;
}

export function compareSpecificity(a, b) {
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

function maxSpecificity(list) {
  return splitTopLevel(list, ",").map(specificity).reduce((best, next) => (compareSpecificity(next, best) > 0 ? next : best), [0, 0, 0]);
}

export function specificity(selector) {
  let ids = 0;
  let classes = 0;
  let types = 0;
  let index = 0;
  const text = selector;
  const identEnd = from => { let end = from; while (end < text.length && /[\w-\\]/.test(text[end])) end += text[end] === "\\" ? 2 : 1; return end; };
  const groupEnd = from => { let depth = 0; for (let end = from; end < text.length; end++) { if (text[end] === "(") depth++; else if (text[end] === ")" && --depth === 0) return end; } return text.length; };
  while (index < text.length) {
    const character = text[index];
    if (character === "#") { ids++; index = identEnd(index + 1); }
    else if (character === ".") { classes++; index = identEnd(index + 1); }
    else if (character === "[") {
      classes++;
      let depth = 0;
      for (; index < text.length; index++) { if (text[index] === "[") depth++; else if (text[index] === "]" && --depth === 0) break; }
      index++;
    } else if (character === ":" && text[index + 1] === ":") {
      types++;
      index = identEnd(index + 2);
      if (text[index] === "(") index = groupEnd(index) + 1;
    } else if (character === ":") {
      const end = identEnd(index + 1);
      const name = text.slice(index + 1, end).toLowerCase();
      if (text[end] === "(") {
        const close = groupEnd(end);
        const inner = text.slice(end + 1, close);
        if (["is", "not", "has", "matches", "-webkit-any"].includes(name)) { const [a, b, c] = maxSpecificity(inner); ids += a; classes += b; types += c; }
        else if (name === "where") {}
        else if ((name === "nth-child" || name === "nth-last-child") && / of /i.test(inner)) { classes++; const [a, b, c] = maxSpecificity(inner.split(/ of /i)[1]); ids += a; classes += b; types += c; }
        else classes++;
        index = close + 1;
      } else {
        if (LEGACY_PSEUDO_ELEMENTS.has(name)) types++;
        else classes++;
        index = end;
      }
    } else if (/[a-zA-Z_]/.test(character) || character === "\\") {
      index = identEnd(index);
      types++;
    } else if (character === "*") index++;
    else index++;
  }
  return [ids, classes, types];
}

export function subjectOf(selector) {
  let depth = 0;
  let cut = 0;
  for (let index = 0; index < selector.length; index++) {
    const character = selector[index];
    if (character === "(" || character === "[") depth++;
    else if (character === ")" || character === "]") depth--;
    else if (depth === 0 && (/\s/.test(character) || character === ">" || character === "+" || character === "~")) cut = index + 1;
  }
  return selector.slice(cut).trim();
}

export function compoundsOf(subject) {
  const match = /^([^(]*?):is\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)(.*)$/.exec(subject);
  if (!match) return [subject];
  return splitTopLevel(match[2], ",").flatMap(inner => compoundsOf(`${match[1]}${subjectOf(inner)}${match[3]}`));
}

function negationsOf(compound) {
  const groups = [...compound.matchAll(/:not\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g)].map(match => match[1]);
  const simple = groups.flatMap(group => splitTopLevel(group, ",")).filter(item => !/[\s>+~]/.test(item.trim()));
  return {
    negatedClasses: simple.flatMap(item => [...item.matchAll(/\.((?:[\w-]|\\.)+)/g)].map(match => match[1])),
    negatedAttributes: simple.flatMap(item => [...item.matchAll(/\[([\w-]+)(?:([~|^$*]?=)"?([^"\]]*)"?)?\]/g)].map(match => ({ name: match[1], value: match[3] ?? null }))),
    negatedStates: simple.flatMap(item => [...item.matchAll(/:([\w-]+)/g)].map(match => match[1].toLowerCase())),
  };
}

export function describeCompound(compound) {
  const bare = compound.replace(/:(not|has|where|is)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, "");
  const pseudoElement = (/::?(before|after|placeholder|marker|selection|first-line|first-letter|backdrop|-webkit-[\w-]+)\b/i.exec(bare) || [""])[0].replace(/^:(?!:)/, "::").toLowerCase();
  const plain = bare.replace(/::?[\w-]+(\([^)]*\))?/g, "");
  return {
    tag: (/^[a-zA-Z][\w-]*/.exec(plain) || [""])[0].toLowerCase(),
    classes: [...plain.matchAll(/\.((?:[\w-]|\\.)+)/g)].map(match => match[1]),
    attributes: [...plain.matchAll(/\[([\w-]+)(?:([~|^$*]?=)"?([^"\]]*)"?)?\]/g)].map(match => ({ name: match[1], value: match[3] ?? null })),
    states: [...bare.replace(/::[\w-]+/g, "").matchAll(/:([\w-]+)/g)].map(match => match[1].toLowerCase()).filter(name => !LEGACY_PSEUDO_ELEMENTS.has(name)),
    pseudoElement,
    ...negationsOf(compound),
  };
}

export function compoundsContradict(a, b) {
  if (a.pseudoElement !== b.pseudoElement) return true;
  if (a.tag && b.tag && a.tag !== b.tag) return true;
  for (const [left, right] of [[a, b], [b, a]]) {
    if (left.classes.some(name => right.negatedClasses.includes(name))) return true;
    if (left.states.some(name => right.negatedStates.includes(name))) return true;
    for (const attribute of left.attributes) {
      if (right.attributes.some(other => other.name === attribute.name && attribute.value !== null && other.value !== null && other.value !== attribute.value)) return true;
      if (right.negatedAttributes.some(other => other.name === attribute.name && (other.value === null || other.value === attribute.value))) return true;
    }
  }
  return false;
}

export function refines(a, b) {
  return !compoundsContradict(a, b) && (a.classes.every(name => b.classes.includes(name)) || b.classes.every(name => a.classes.includes(name))) && a.classes.some(name => b.classes.includes(name));
}

const SIDES = ["top", "right", "bottom", "left"];
const LOGICAL = ["block-start", "block-end", "inline-start", "inline-end"];
const SHORTHANDS = {
  background: ["background-color", "background-image", "background-position", "background-size", "background-repeat", "background-attachment", "background-origin", "background-clip"],
  border: ["border-width", "border-style", "border-color", ...SIDES.map(side => `border-${side}`), "border-block", "border-inline"],
  "border-width": [...SIDES, ...LOGICAL].map(side => `border-${side}-width`),
  "border-style": [...SIDES, ...LOGICAL].map(side => `border-${side}-style`),
  "border-color": [...SIDES, ...LOGICAL].map(side => `border-${side}-color`),
  "border-block": ["border-block-start", "border-block-end"],
  "border-inline": ["border-inline-start", "border-inline-end"],
  ...Object.fromEntries([...SIDES, ...LOGICAL].map(side => [`border-${side}`, [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`]])),
  "border-radius": ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius", "border-start-start-radius", "border-start-end-radius", "border-end-start-radius", "border-end-end-radius"],
  font: ["font-style", "font-variant", "font-weight", "font-stretch", "font-size", "line-height", "font-family"],
  margin: [...SIDES.map(side => `margin-${side}`), "margin-block", "margin-inline"],
  "margin-block": ["margin-block-start", "margin-block-end"],
  "margin-inline": ["margin-inline-start", "margin-inline-end"],
  padding: [...SIDES.map(side => `padding-${side}`), "padding-block", "padding-inline"],
  "padding-block": ["padding-block-start", "padding-block-end"],
  "padding-inline": ["padding-inline-start", "padding-inline-end"],
  inset: [...SIDES, "inset-block", "inset-inline"],
  "inset-block": ["inset-block-start", "inset-block-end"],
  "inset-inline": ["inset-inline-start", "inset-inline-end"],
  outline: ["outline-color", "outline-style", "outline-width"],
  flex: ["flex-grow", "flex-shrink", "flex-basis"],
  gap: ["row-gap", "column-gap"],
  "grid-template": ["grid-template-rows", "grid-template-columns", "grid-template-areas"],
  overflow: ["overflow-x", "overflow-y"],
  transition: ["transition-property", "transition-duration", "transition-timing-function", "transition-delay"],
  animation: ["animation-name", "animation-duration", "animation-timing-function", "animation-delay", "animation-iteration-count", "animation-direction", "animation-fill-mode", "animation-play-state"],
  "text-decoration": ["text-decoration-line", "text-decoration-style", "text-decoration-color", "text-decoration-thickness"],
  "list-style": ["list-style-type", "list-style-position", "list-style-image"],
};

function expandProperty(property, into = new Set()) {
  into.add(property);
  for (const longhand of SHORTHANDS[property] || []) expandProperty(longhand, into);
  return into;
}

export function propertiesConflict(a, b) {
  if (a === b) return true;
  const left = expandProperty(a);
  for (const name of expandProperty(b)) if (left.has(name)) return true;
  return false;
}

export function subjectsOf(selector) {
  return compoundsOf(subjectOf(selector)).map(describeCompound);
}

export function customProperties(rule) {
  return rule.declarations.filter(item => item.property.startsWith("--"));
}

export function varNames(value) {
  return [...String(value).matchAll(/var\(\s*(--[\w-]+)/g)].map(match => match[1]);
}

function timeMs(token) {
  const match = /^(-?[\d.]+)(ms|s)$/i.exec(token);
  if (!match) return null;
  return Number(match[1]) * (match[2].toLowerCase() === "s" ? 1000 : 1);
}

function classifyMotionToken(token) {
  if (timeMs(token) !== null) return { kind: "time", ms: timeMs(token), raw: token };
  const variable = /^var\(\s*(--[\w-]+)\s*(?:,[^)]*)?\)$/.exec(token);
  if (variable) {
    const name = variable[1];
    if (EASING_TOKENS.includes(name)) return { kind: "easing", raw: token };
    if (name in MOTION_TOKEN_MS || name in LONG_MOTION_TOKEN_MS || DELAY_TOKENS.includes(name) || /delay|duration|fast|slow|feedback|pulse|time/.test(name)) return { kind: "time", variable: name, raw: token };
    return { kind: "unknown", raw: token };
  }
  if (EASING_KEYWORDS.has(token.toLowerCase()) || /^(cubic-bezier|steps|linear)\(/i.test(token)) return { kind: "easing", raw: token };
  if (/^[\d.]+$/.test(token) || ANIMATION_KEYWORDS.has(token.toLowerCase())) return { kind: "keyword", raw: token };
  return { kind: "name", raw: token };
}

export function motionItems(rule) {
  const items = [];
  const byProperty = Object.fromEntries(rule.declarations.map(item => [item.property, item]));
  for (const declaration of rule.declarations) {
    const { property, value, line } = declaration;
    if (property === "transition" || property === "animation") {
      if (/^(none|initial|unset|inherit)$/i.test(value)) continue;
      for (const item of splitTopLevel(value, ",")) {
        const tokens = splitTopLevel(item, " ").map(classifyMotionToken);
        const times = tokens.filter(token => token.kind === "time");
        const names = tokens.filter(token => token.kind === "name");
        items.push({
          kind: property,
          target: names.length ? names[0].raw : property === "transition" ? "all" : "",
          duration: times[0] || null,
          delay: times[1] || null,
          unknown: tokens.filter(token => token.kind === "unknown").map(token => token.raw),
          line,
          text: `${property}: ${value}`,
        });
      }
    }
    if (property === "transition-property" || property === "animation-name") {
      const kind = property.startsWith("transition") ? "transition" : "animation";
      const durations = splitTopLevel((byProperty[`${kind}-duration`] || { value: "" }).value, ",").map(classifyMotionToken);
      for (const [position, target] of splitTopLevel(value, ",").entries()) {
        if (/^none$/i.test(target)) continue;
        items.push({ kind, target, duration: durations.length ? durations[position % durations.length] : null, delay: null, unknown: [], line, text: `${property}: ${value}`, durationElsewhere: !durations.length });
      }
    }
    if ((property === "transition-duration" || property === "animation-duration") && !byProperty[property.replace("-duration", "-property")] && !byProperty[property.replace("-duration", "-name")]) {
      for (const token of splitTopLevel(value, ",").map(classifyMotionToken)) items.push({ kind: property.split("-")[0], target: "", duration: token, delay: null, unknown: token.kind === "unknown" ? [token.raw] : [], line, text: `${property}: ${value}`, durationOnly: true });
    }
  }
  return items;
}

export function durationMs(duration) {
  if (!duration) return 0;
  if (duration.ms !== undefined) return duration.ms;
  if (duration.variable in MOTION_TOKEN_MS) return MOTION_TOKEN_MS[duration.variable];
  if (duration.variable in LONG_MOTION_TOKEN_MS) return LONG_MOTION_TOKEN_MS[duration.variable];
  return Number.NaN;
}

export function inReducedMotion(rule) {
  return rule.context.some(prelude => /prefers-reduced-motion\s*:\s*reduce/i.test(prelude));
}

export function stylesheetFiles(directory) {
  return fs.readdirSync(directory).filter(name => name.endsWith(".css")).sort().map(name => path.join(directory, name));
}

export function pluginFolders(obsidianRoot = OBSIDIAN_ROOT) {
  return fs.readdirSync(obsidianRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !STALE_BRANCH_FOLDERS.includes(entry.name) && fs.existsSync(path.join(obsidianRoot, entry.name, "manifest.json")))
    .map(entry => entry.name)
    .sort();
}

export function pluginStylesheets(plugin, obsidianRoot = OBSIDIAN_ROOT) {
  const folder = path.join(obsidianRoot, plugin);
  const sources = path.join(folder, "styles");
  if (fs.existsSync(sources) && fs.statSync(sources).isDirectory() && stylesheetFiles(sources).length) return stylesheetFiles(sources);
  const sheet = path.join(folder, "styles.css");
  return fs.existsSync(sheet) ? [sheet] : [];
}

export function loadKitLayerFiles(orbitCoreRoot = ORBIT_CORE_ROOT) {
  const styles = path.join(orbitCoreRoot, "styles");
  const markers = Object.fromEntries(fs.readdirSync(styles).filter(name => name.endsWith(".css")).map(name => [name, `\u0000${name}\u0000`]));
  const cache = new Map();
  const load = absolute => {
    if (absolute.endsWith(".css")) return markers[path.basename(absolute)] ?? "";
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    const localRequire = specifier => {
      if (!specifier.startsWith(".")) return {};
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", "__ORBIT_SUITE_BUILD__", fs.readFileSync(absolute, "utf8"))(localRequire, module, module.exports, absolute, path.dirname(absolute), "0.0.0+0");
    return module.exports;
  };
  const kit = load(path.join(orbitCoreRoot, "ui/kit-styles.js"));
  const layers = new Map();
  for (const layer of kit.KIT_LAYER_ORDER) {
    const text = kit.kitLayerText(layer);
    layers.set(layer, [...String(text).matchAll(/\u0000([^\u0000]+)\u0000/g)].map(match => match[1]));
  }
  return layers;
}

export function loadCoreModule(relPath, { orbitCoreRoot = ORBIT_CORE_ROOT, obsidian = {} } = {}) {
  const host = { Scope: class { register() { return {}; } unregister() {} }, setIcon() {}, Platform: {}, ...obsidian };
  const cache = new Map();
  const load = absolute => {
    if (absolute.endsWith(".css")) return fs.readFileSync(absolute, "utf8");
    if (absolute.endsWith(".json")) return JSON.parse(fs.readFileSync(absolute, "utf8"));
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    const localRequire = specifier => {
      if (specifier === "obsidian") return host;
      if (!specifier.startsWith(".")) throw new Error(`${relPath} requires ${specifier}, which this loader does not provide`);
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", "__ORBIT_SUITE_BUILD__", fs.readFileSync(absolute, "utf8"))(localRequire, module, module.exports, absolute, path.dirname(absolute), "0.0.0+0");
    return module.exports;
  };
  return load(path.join(orbitCoreRoot, relPath));
}

export const ALLOWLIST_ROOT = path.join(ORBIT_CORE_ROOT, "test/allowlists");
export const KIT_OWNER = "orbit-core";
export const LAYER_FILE_OWNERS = Object.freeze({ "split-explorer.css": "split-explorer" });

export function violationKey(rule, file, selector, detail) {
  return [rule, file, selector, detail].map(part => String(part).replace(/\s+/g, " ").trim()).join(" | ");
}

export function readAllowlist(check, owner) {
  const file = path.join(ALLOWLIST_ROOT, check, `${owner}.json`);
  if (!fs.existsSync(file)) return [];
  const entries = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(entries) || entries.some(entry => typeof entry !== "string")) throw new TypeError(`${path.relative(ORBIT_CORE_ROOT, file)} must hold an array of strings`);
  return entries;
}

export function allowlistOwners(check) {
  const folder = path.join(ALLOWLIST_ROOT, check);
  return fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.endsWith(".json")).map(name => name.slice(0, -5)).sort() : [];
}

export function ownerPresent(owner, obsidianRoot = OBSIDIAN_ROOT) {
  return owner === KIT_OWNER || fs.existsSync(path.join(obsidianRoot, owner, "manifest.json"));
}

export function allowlistDrift(check, rule, foundByOwner) {
  const problems = [];
  const owners = new Set([...Object.keys(foundByOwner), ...allowlistOwners(check)]);
  for (const owner of [...owners].sort()) {
    if (!ownerPresent(owner)) continue;
    const allowed = new Set(readAllowlist(check, owner).filter(entry => entry.startsWith(`${rule} | `)));
    const found = new Set(foundByOwner[owner] || []);
    for (const key of found) if (!allowed.has(key)) problems.push(`new in ${owner}: ${key}`);
    for (const key of allowed) if (!found.has(key)) problems.push(`fixed in ${owner}, remove it from test/allowlists/${check}/${owner}.json: ${key}`);
  }
  return problems;
}
