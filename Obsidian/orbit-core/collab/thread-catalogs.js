"use strict";

const THREAD_CATALOGS = Object.freeze([
  () => require("../locales/shared/loading"),
  () => require("../locales/collab/board"), () => require("../locales/collab/discussion"), () => require("../locales/collab/comments"),
  () => require("../locales/collab/store"), () => require("../locales/collab/common"),
]);

module.exports = { THREAD_CATALOGS };
