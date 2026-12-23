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
  "Code copied.": "\u4ee3\u7801\u5df2\u590d\u5236\u3002",
  "Label not found in this repository.": "\u6b64\u4ed3\u5e93\u4e2d\u672a\u627e\u5230\u8be5\u6807\u7b7e\u3002",
  "GitHub user not found.": "\u672a\u627e\u5230\u8be5 GitHub \u7528\u6237\u3002",
  "Merge method": "\u5408\u5e76\u65b9\u5f0f",
  "Squash and merge": "\u538b\u7f29\u5e76\u5408\u5e76",
  "Create a merge commit": "\u521b\u5efa\u5408\u5e76\u63d0\u4ea4",
  "Rebase and merge": "\u53d8\u57fa\u5e76\u5408\u5e76",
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
  () => require("../../orbit-core/locales/shared/drafts"),
]);

const ensureCatalogs = () => registerCatalogs(PROJECTS_CATALOGS);
const resolveLanguage = app => languageResolver(app, { preferredBy: LANGUAGE_PREFERRED_BY })();
const initI18n = app => { const resolve = languageResolver(app, { preferredBy: LANGUAGE_PREFERRED_BY }); resolve(); configureI18n(resolve); };

ensureCatalogs();

module.exports = { LANGUAGE_PREFERRED_BY, PROJECTS_CATALOGS, ensureCatalogs, resolveLanguage, initI18n };
