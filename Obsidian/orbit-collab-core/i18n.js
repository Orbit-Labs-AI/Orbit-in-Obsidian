"use strict";

const coreI18n = require("../orbit-core/runtime/i18n");

const legacyCatalogs = [
  require("../orbit-core/locales/collab/ui-dialogs"),
  require("../orbit-core/locales/collab/common"),
  require("../orbit-core/locales/collab/board"),
  require("../orbit-core/locales/collab/identity"),
  require("../orbit-core/locales/collab/decisions"),
  require("../orbit-core/locales/collab/comments"),
  require("../orbit-core/locales/collab/discussion"),
  require("../orbit-core/locales/collab/store"),
  require("../orbit-core/locales/collab/board-tasks"),
  require("../orbit-core/locales/collab/board-panels"),
  require("../orbit-core/locales/collab/board-posts"),
  require("../orbit-core/locales/collab/reviews"),
  require("../orbit-core/locales/collab/notify"),
  require("../orbit-core/locales/collab/sync"),
  require("../orbit-core/locales/collab/sync-config"),
  require("../orbit-core/locales/collab/storage"),
  require("../orbit-core/locales/collab/board-links"),
  require("../orbit-core/locales/collab/notify-sections"),
  require("../orbit-core/locales/collab/changes"),
  require("../orbit-core/locales/collab/properties"),
  require("../orbit-core/locales/collab/projects"),
  require("../orbit-core/locales/collab/ui-widgets"),
  require("../orbit-core/locales/collab/stats"),
];

coreI18n.registerCatalogs(legacyCatalogs);

module.exports = {
  t: coreI18n.t,
  language: coreI18n.language,
  configureI18n: coreI18n.configureI18n,
  registerCatalogs: coreI18n.registerCatalogs,
  hasTranslation: coreI18n.hasTranslation,
};
