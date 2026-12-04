"use strict";
const github = require("../github");
const core = require("../../../orbit-core/projects/engine");

module.exports = {
  LEGACY_CACHE_FILE: core.LEGACY_CACHE_FILE,
  LEGACY_IMPORT_STORAGE_KEY: core.LEGACY_IMPORT_STORAGE_KEY,
  LEGACY_CACHE_MAX_BYTES: core.LEGACY_CACHE_MAX_BYTES,
  legacyCacheModel: text => core.legacyCacheModel(text, github),
  readLegacyCache: (app, pluginDir) => core.readLegacyCache(app, pluginDir, github),
};
