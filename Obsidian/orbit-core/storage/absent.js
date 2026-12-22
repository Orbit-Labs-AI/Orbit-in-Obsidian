"use strict";

async function isAbsent(adapter, path) {
  return !await adapter.exists(path) && !await adapter.stat?.(path);
}

async function fileText(adapter, path) {
  try { return await adapter.read(path); }
  catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR" || (!error?.code && !await adapter.exists(path))) return null;
    throw error;
  }
}

module.exports = { isAbsent, fileText };
