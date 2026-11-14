"use strict";

/**
 * Lightweight, zero-static-catalog translation engine (`PERF-03`).
 * Plugins register only the locale catalogs they actually use via `configureI18n` or `registerCatalogs`.
 */

const catalogs = [];
let activeLanguage = "zh-CN";
let activeProvider = null;

function normalizeLanguage(value) {
  return value === "en" ? "en" : "zh-CN";
}

function addCatalog(catalog) {
  if (!catalog || typeof catalog !== "object") return;
  if (!catalogs.includes(catalog)) catalogs.push(catalog);
}

function registerCatalogs(nextCatalogs) {
  for (const catalog of nextCatalogs || []) addCatalog(catalog);
}

function resetCatalogs(nextCatalogs = []) {
  catalogs.length = 0;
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

function lookup(template) {
  for (const catalog of catalogs) {
    if (Object.prototype.hasOwnProperty.call(catalog, template)) return catalog[template];
  }
  return template;
}

function t(template, vars) {
  const source = String(template ?? "");
  const text = language() === "en" ? source : lookup(source);
  if (!vars) return text;
  return text.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => (key in vars ? String(vars[key]) : match));
}

function hasTranslation(template) {
  const source = String(template ?? "");
  return catalogs.some(catalog => Object.prototype.hasOwnProperty.call(catalog, source));
}

module.exports = {
  t,
  language,
  configureI18n,
  registerCatalogs,
  resetCatalogs,
  hasTranslation,
};
