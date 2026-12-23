"use strict";

const WAIT_MS = 3000;

function isIndexComplete(app) {
  const cache = app?.metadataCache;
  try { return Boolean(cache?.initialized !== false && cache?.isCacheClean?.()); } catch { return false; }
}
function whenIndexComplete(app, work) { app?.metadataCache?.onCleanCache?.(work); }
async function isIndexCompleteSoon(app) {
  if (!isIndexComplete(app) && typeof app?.metadataCache?.onCleanCache === "function") {
    let timer = null;
    await new Promise(resolve => {
      timer = setTimeout(resolve, WAIT_MS);
      try { whenIndexComplete(app, resolve); } catch {}
    });
    clearTimeout(timer);
  }
  return isIndexComplete(app);
}

module.exports = { isIndexComplete, whenIndexComplete, isIndexCompleteSoon };
