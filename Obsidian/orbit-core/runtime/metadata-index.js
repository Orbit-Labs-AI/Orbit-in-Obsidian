"use strict";

function isIndexComplete(app) {
  const cache = app?.metadataCache;
  try { return Boolean(cache?.initialized !== false && cache?.isCacheClean?.()); } catch { return false; }
}
function whenIndexComplete(app, work) { app?.metadataCache?.onCleanCache?.(work); }

module.exports = { isIndexComplete, whenIndexComplete };
