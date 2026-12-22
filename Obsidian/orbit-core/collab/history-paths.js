"use strict";

const { whenWritten } = require("./page-links");

function followPath(api, path, written = null) {
  try {
    const next = api?.moves?.resolve?.(path, written || {});
    return typeof next === "string" && next ? next : path;
  } catch { return path; }
}

function placeOf(api, path, written) {
  let page = null;
  try { page = written && api?.documentLifecycle?.status?.(path, written); } catch {}
  return page && page.state !== "unknown" ? page.path : followPath(api, path, written);
}

function reviewRoots(api, comments, path) {
  const roots = new Map(), places = new Map();
  for (const record of comments) {
    const anchor = record.values?.anchor?.path;
    if (!anchor || record.values.documentId !== record.id) continue;
    const written = whenWritten(record, "anchor"), key = JSON.stringify([anchor, written]);
    if (!places.has(key)) places.set(key, placeOf(api, anchor, written));
    if (places.get(key) === path) roots.set(record.id, record);
  }
  return roots;
}

module.exports = { followPath, reviewRoots };
