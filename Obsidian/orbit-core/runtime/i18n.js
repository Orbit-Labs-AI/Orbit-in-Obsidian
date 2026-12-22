"use strict";

const DEFAULT_LANGUAGE = "zh-CN";
const PLACEHOLDER = /\{([a-zA-Z0-9_]+)\}/;
const PLACEHOLDER_SPLIT = /\{([a-zA-Z0-9_]+)\}/g;
const TEMPLATE_CACHE_LIMIT = 2000;

const registered = [], chineseTexts = new Map(), templateParts = new Map();
let mergedCatalogs = new WeakSet(), evaluatedCount = 0, activeLanguage = DEFAULT_LANGUAGE, activeProvider = null;

function normalizeLanguage(value) {
  const tag = typeof value === "string" ? value.trim().toLowerCase() : "";
  return !tag || tag.startsWith("zh") ? "zh-CN" : "en";
}

function registerCatalogs(nextCatalogs) {
  for (const s of nextCatalogs || []) if (s && (typeof s === "object" || typeof s === "function") && !registered.includes(s)) registered.push(s);
}

function resetCatalogs(nextCatalogs = []) {
  registered.length = 0; chineseTexts.clear(); mergedCatalogs = new WeakSet(); evaluatedCount = 0;
  registerCatalogs(nextCatalogs);
}

function configureI18n(config = {}) {
  if (typeof config === "function") { activeProvider = config; return; }
  const { language: nextLanguage, catalogs: nextCatalogs } = config || {};
  if (typeof nextLanguage === "function") activeProvider = nextLanguage;
  else if (nextLanguage !== undefined) { activeProvider = null; activeLanguage = normalizeLanguage(nextLanguage); }
  if (Array.isArray(nextCatalogs)) resetCatalogs(nextCatalogs);
}

function language() {
  if (typeof activeProvider === "function") { try { return normalizeLanguage(activeProvider()); } catch { return activeLanguage; } }
  return activeLanguage;
}

function hasChineseText(template) {
  if (chineseTexts.has(template)) return true;
  while (evaluatedCount < registered.length) {
    const src = registered[evaluatedCount++];
    let cat = null;
    try { cat = typeof src === "function" ? src() : src; } catch {}
    if (!cat || typeof cat !== "object" || mergedCatalogs.has(cat)) continue;
    mergedCatalogs.add(cat);
    for (const key of Object.keys(cat)) if (!chineseTexts.has(key)) chineseTexts.set(key, cat[key]);
    if (chineseTexts.has(template)) return true;
  }
  return false;
}

function fill(text, vars) {
  if (!PLACEHOLDER.test(text)) return text;
  let parts = templateParts.get(text);
  if (!parts) {
    parts = text.split(PLACEHOLDER_SPLIT);
    if (templateParts.size >= TEMPLATE_CACHE_LIMIT) templateParts.clear();
    templateParts.set(text, parts);
  }
  let out = parts[0];
  for (let i = 1; i < parts.length; i += 2) {
    const key = parts[i];
    const val = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : undefined;
    out += (val === undefined ? `{${key}}` : String(val)) + parts[i + 1];
  }
  return out;
}

function t(template, vars) {
  const source = String(template ?? "");
  const text = language() !== "en" && hasChineseText(source) ? chineseTexts.get(source) : source;
  return vars && typeof vars === "object" ? fill(String(text), vars) : text;
}

const hasTranslation = template => hasChineseText(String(template ?? ""));

function catalogText(message) {
  if (hasTranslation(message)) return t(message);
  if (language() !== "en") for (const text of chineseTexts.values()) if (message === text) return message;
  return "";
}

function obsidianLanguageOf(app) {
  try { const tag = require("obsidian")?.getLanguage?.(); if (typeof tag === "string" && tag) return tag; } catch {}
  try { const tag = app?.vault?.getConfig?.("language"); if (typeof tag === "string" && tag) return tag; } catch {}
  try { const tag = globalThis.localStorage?.getItem?.("language"); if (typeof tag === "string" && tag) return tag; } catch {}
  return "";
}

function languageResolver(app, { preferredBy = "" } = {}) {
  let seen = null, resolved = "";
  return () => {
    let pref = "";
    if (preferredBy) {
      try {
        const owner = app?.plugins?.plugins?.[preferredBy];
        const v = typeof owner?.api?.preferences === "function" ? owner.api.preferences()?.language : owner?.settings?.language;
        if (typeof v === "string") pref = v;
      } catch {}
    }
    if (resolved && pref === seen) return resolved;
    seen = pref;
    resolved = normalizeLanguage(pref || obsidianLanguageOf(app) || DEFAULT_LANGUAGE);
    return resolved;
  };
}

module.exports = { t, language, configureI18n, registerCatalogs, resetCatalogs, hasTranslation, catalogText, languageResolver, normalizeLanguage };
