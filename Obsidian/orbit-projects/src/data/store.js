"use strict";
const core = require("../../../orbit-core/projects/store");
module.exports = {
  STORE_VERSION: core.SNAPSHOT_VERSION,
  MAX_ENTITIES_PER_REPO: core.MAX_ENTITIES_PER_REPO,
  MAX_DETAILS_PER_REPO: core.MAX_DETAILS_PER_REPO,
  MAX_VALIDATORS_PER_REPO: core.MAX_VALIDATORS_PER_REPO,
  MAX_CARDS: core.MAX_CARDS,
  MAX_PERSISTED_PATCH_BYTES: core.MAX_PATCH_BYTES,
  DEVICE_STORAGE_KEY: core.DEVICE_ID_KEY,
  deviceIdOf: core.deviceIdOf,
  createProjectsStore: core.createProjectsStore,
};
