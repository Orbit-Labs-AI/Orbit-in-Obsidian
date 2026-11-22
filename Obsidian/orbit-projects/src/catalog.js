"use strict";

const { configureI18n, languageResolver, registerCatalogs } = require("../../orbit-core/runtime/i18n");

const LANGUAGE_PREFERRED_BY = "orbit-identity";
const PROJECTS_CATALOGS = Object.freeze([
  () => require("../../orbit-core/locales/collab/projects"),
  () => require("../../orbit-core/locales/collab/projects-views"),
  () => require("../../orbit-core/locales/collab/common"),
  () => require("../../orbit-core/locales/collab/reviews"),
  () => require("../../orbit-core/locales/shared/ui-widgets"),
  () => require("../../orbit-core/locales/shared/ui-dialogs"),
  () => require("../../orbit-core/locales/shared/loading"),
  () => require("../../orbit-core/locales/shared/controls"),
  () => require("../../orbit-core/locales/shared/structures"),
  () => require("../../orbit-core/locales/shared/overlay"),
  () => require("../../orbit-core/locales/shared/keyed-list"),
  () => require("../../orbit-core/locales/shared/timeline"),
  () => require("../../orbit-core/locales/shared/diff-view"),
]);

function ensureCatalogs() {
  registerCatalogs(PROJECTS_CATALOGS);
}

function resolveLanguage(app) {
  return languageResolver(app, { preferredBy: LANGUAGE_PREFERRED_BY })();
}

function initI18n(app) {
  const resolve = languageResolver(app, { preferredBy: LANGUAGE_PREFERRED_BY });
  resolve();
  configureI18n(resolve);
}

ensureCatalogs();

module.exports = {
  LANGUAGE_PREFERRED_BY,
  PROJECTS_CATALOGS,
  ensureCatalogs,
  resolveLanguage,
  initI18n,
};
