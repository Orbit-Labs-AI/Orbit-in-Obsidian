"use strict";

const coreI18n = require("../orbit-core/runtime/i18n");

const legacyCatalogs = [
  require("./locales/ui-dialogs"),
  require("./locales/common"),
  require("./locales/board"),
  require("./locales/identity"),
  require("./locales/decisions"),
  require("./locales/comments"),
  require("./locales/discussion"),
  require("./locales/store"),
  require("./locales/board-tasks"),
  require("./locales/board-panels"),
  require("./locales/board-posts"),
  require("./locales/reviews"),
  require("./locales/notify"),
  require("./locales/sync"),
  require("./locales/sync-config"),
  require("./locales/storage"),
  require("./locales/board-links"),
  require("./locales/notify-sections"),
  require("./locales/changes"),
  require("./locales/properties"),
  require("./locales/projects"),
  require("./locales/ui-widgets"),
  require("./locales/stats"),
];

coreI18n.registerCatalogs(legacyCatalogs);

module.exports = {
  t: coreI18n.t,
  language: coreI18n.language,
  configureI18n: coreI18n.configureI18n,
  registerCatalogs: coreI18n.registerCatalogs,
  hasTranslation: coreI18n.hasTranslation,
};
