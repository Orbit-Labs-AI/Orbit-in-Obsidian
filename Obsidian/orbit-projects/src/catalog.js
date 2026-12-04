"use strict";

const { configureI18n, languageResolver, registerCatalogs } = require("../../orbit-core/runtime/i18n");

const LANGUAGE_PREFERRED_BY = "orbit-identity";
const EXTRA_ZH = Object.freeze({
  "Merge pull request": "\u5408\u5e76\u62c9\u53d6\u8bf7\u6c42",
  "Commits": "\u63d0\u4ea4",
  "Apply": "\u5e94\u7528",
  "This conversation is locked.": "\u6b64\u5bf9\u8bdd\u5df2\u9501\u5b9a\u3002",
  "{count} large or binary files omitted from inline diff; open on GitHub to view full diff.": "{count} \u4e2a\u5927\u6587\u4ef6\u6216\u4e8c\u8fdb\u5236\u6587\u4ef6\u672a\u5728\u6b64\u5c55\u5f00\uff0c\u8bf7\u5728 GitHub \u4e0a\u67e5\u770b\u5b8c\u6574\u5dee\u5f02\u3002",
  "Outdated": "\u5df2\u8fc7\u65f6",
  "Resolved": "\u5df2\u89e3\u51b3",
  "Reopen": "\u91cd\u65b0\u6253\u5f00",
  "Resolve": "\u89e3\u51b3",
});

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
  () => EXTRA_ZH,
]);

const ensureCatalogs = () => registerCatalogs(PROJECTS_CATALOGS);
const resolveLanguage = app => languageResolver(app, { preferredBy: LANGUAGE_PREFERRED_BY })();
const initI18n = app => { const resolve = languageResolver(app, { preferredBy: LANGUAGE_PREFERRED_BY }); resolve(); configureI18n(resolve); };

ensureCatalogs();

module.exports = { LANGUAGE_PREFERRED_BY, PROJECTS_CATALOGS, ensureCatalogs, resolveLanguage, initI18n };
