"use strict";

// The first catalog that has a key wins; each key lives in exactly one catalog.
const personal = require("./locales/personal");
const catalogs = [personal.zh, require("./locales/ui-dialogs"), require("./locales/common"), require("./locales/board"), require("./locales/identity"), require("./locales/decisions"), require("./locales/comments"),
  require("./locales/discussion"), require("./locales/store"), require("./locales/board-tasks"), require("./locales/board-panels"), require("./locales/board-posts"), require("./locales/reviews"),
  require("./locales/notify"), require("./locales/sync"), require("./locales/sync-config"), require("./locales/storage"), require("./locales/board-links"),
  require("./locales/notify-sections"), require("./locales/changes"), require("./locales/properties"), require("./locales/projects")];
let localeProvider = () => "zh-CN";
function configureI18n(provider) { localeProvider = provider; }
function language() { return localeProvider() === "en" ? "en" : "zh-CN"; }
function t(source, values = {}) {
  let result = source == null ? "" : String(source);
  if (language() !== "en") {
    for (const catalog of catalogs) if (Object.prototype.hasOwnProperty.call(catalog, result)) { result = catalog[result]; break; }
  } else if (Object.prototype.hasOwnProperty.call(personal.en, result)) result = personal.en[result];
  return result.replace(/\{(\w+)\}/g, (match, key) => Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
}
module.exports = { t, language, configureI18n };
