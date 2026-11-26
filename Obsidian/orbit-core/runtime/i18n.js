"use strict";

const DEFAULT_LANGUAGE = "zh-CN";
const PLACEHOLDER = /\{([a-zA-Z0-9_]+)\}/;
const PLACEHOLDER_SPLIT = /\{([a-zA-Z0-9_]+)\}/g;
const TEMPLATE_CACHE_LIMIT = 2000;

const registered = [];
const chineseTexts = new Map();
const templateParts = new Map();
let mergedCatalogs = new WeakSet();
let evaluatedCount = 0;
let activeLanguage = DEFAULT_LANGUAGE;
let activeProvider = null;

function normalizeLanguage(value) {
  const tag = typeof value === "string" ? value.trim().toLowerCase() : "";
  return !tag || tag.startsWith("zh") ? "zh-CN" : "en";
}

function addCatalog(source) {
  if (!source || (typeof source !== "object" && typeof source !== "function")) return;
  if (!registered.includes(source)) registered.push(source);
}

function registerCatalogs(nextCatalogs) {
  for (const catalog of nextCatalogs || []) addCatalog(catalog);
}

function resetCatalogs(nextCatalogs = []) {
  registered.length = 0;
  chineseTexts.clear();
  mergedCatalogs = new WeakSet();
  evaluatedCount = 0;
  registerCatalogs(nextCatalogs);
}

function configureI18n(config = {}) {
  if (typeof config === "function") {
    activeProvider = config;
    return;
  }
  const { language: nextLanguage, catalogs: nextCatalogs } = config || {};
  if (typeof nextLanguage === "function") {
    activeProvider = nextLanguage;
  } else if (nextLanguage !== undefined) {
    activeProvider = null;
    activeLanguage = normalizeLanguage(nextLanguage);
  }
  if (Array.isArray(nextCatalogs)) resetCatalogs(nextCatalogs);
}

function language() {
  if (typeof activeProvider === "function") {
    try {
      return normalizeLanguage(activeProvider());
    } catch {
      return activeLanguage;
    }
  }
  return activeLanguage;
}

function catalogOf(source) {
  if (typeof source !== "function") return source;
  try {
    return source();
  } catch {
    return null;
  }
}

function mergeNextCatalog() {
  const catalog = catalogOf(registered[evaluatedCount]);
  evaluatedCount += 1;
  if (!catalog || typeof catalog !== "object" || mergedCatalogs.has(catalog)) return;
  mergedCatalogs.add(catalog);
  for (const key of Object.keys(catalog)) {
    if (!chineseTexts.has(key)) chineseTexts.set(key, catalog[key]);
  }
}

function hasChineseText(template) {
  if (chineseTexts.has(template)) return true;
  while (evaluatedCount < registered.length) {
    mergeNextCatalog();
    if (chineseTexts.has(template)) return true;
  }
  return false;
}

function partsOf(text) {
  let parts = templateParts.get(text);
  if (parts) return parts;
  parts = text.split(PLACEHOLDER_SPLIT);
  if (templateParts.size >= TEMPLATE_CACHE_LIMIT) templateParts.clear();
  templateParts.set(text, parts);
  return parts;
}

function fill(text, vars) {
  if (!PLACEHOLDER.test(text)) return text;
  const parts = partsOf(text);
  let out = parts[0];
  for (let index = 1; index < parts.length; index += 2) {
    const key = parts[index];
    const value = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : undefined;
    out += value === undefined ? `{${key}}` : String(value);
    out += parts[index + 1];
  }
  return out;
}

function t(template, vars) {
  const source = String(template ?? "");
  const text = language() !== "en" && hasChineseText(source) ? chineseTexts.get(source) : source;
  if (!vars || typeof vars !== "object") return text;
  return fill(String(text), vars);
}

function hasTranslation(template) {
  return hasChineseText(String(template ?? ""));
}

function preferredLanguageOf(app, pluginId) {
  if (!pluginId) return "";
  try {
    const value = app?.plugins?.plugins?.[pluginId]?.settings?.language;
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

function obsidianLanguageOf(app) {
  try {
    const obsidian = require("obsidian");
    const tag = typeof obsidian?.getLanguage === "function" ? obsidian.getLanguage() : "";
    if (typeof tag === "string" && tag) return tag;
  } catch {}
  try {
    const tag = app?.vault?.getConfig?.("language");
    if (typeof tag === "string" && tag) return tag;
  } catch {}
  try {
    const tag = globalThis.localStorage?.getItem?.("language");
    if (typeof tag === "string" && tag) return tag;
  } catch {}
  return "";
}

function languageResolver(app, { preferredBy = "" } = {}) {
  let seenPreference = null;
  let resolved = "";
  return () => {
    const preference = preferredLanguageOf(app, preferredBy);
    if (resolved && preference === seenPreference) return resolved;
    seenPreference = preference;
    resolved = normalizeLanguage(preference || obsidianLanguageOf(app) || DEFAULT_LANGUAGE);
    return resolved;
  };
}

module.exports = {
  TEMPLATE_CACHE_LIMIT,
  t,
  language,
  configureI18n,
  registerCatalogs,
  resetCatalogs,
  hasTranslation,
  languageResolver,
  normalizeLanguage,
};
