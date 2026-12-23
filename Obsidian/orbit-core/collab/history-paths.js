"use strict";

const { whenWritten } = require("./page-links");

function followPath(api, path, written = null) {
  let page = null, next = null;
  try { page = written && api?.documentLifecycle?.status?.(path, written); } catch {}
  if (page && page.state !== "unknown") return page.path;
  try { next = api?.moves?.resolve?.(path, written || {}); } catch {}
  return typeof next === "string" && next ? next : path;
}

function reviewRoots(api, comments, path) {
  const roots = new Map(), places = new Map();
  for (const record of comments) {
    const anchor = record.values?.anchor?.path;
    if (!anchor || record.values.documentId !== record.id) continue;
    const written = whenWritten(record, "anchor"), key = JSON.stringify([anchor, written]);
    if (!places.has(key)) places.set(key, followPath(api, anchor, written));
    if (places.get(key) === path) roots.set(record.id, record);
  }
  return roots;
}

module.exports = { followPath, reviewRoots };
