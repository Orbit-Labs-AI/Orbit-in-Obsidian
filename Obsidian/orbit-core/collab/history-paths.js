"use strict";

const { anchoredSince } = require("./page-links");

function followPath(api, path, since = null) {
  try {
    const next = api?.moves?.resolve?.(path, { since });
    return typeof next === "string" && next ? next : path;
  } catch { return path; }
}

function placeSince(api, path, since) {
  let page = null;
  try { page = since === null ? null : api?.documentLifecycle?.status?.(path, { since }); } catch {}
  return page && page.state !== "unknown" ? page.path : followPath(api, path, since);
}

function reviewRoots(api, comments, path) {
  const roots = new Map(), places = new Map();
  for (const record of comments) {
    const anchor = record.values?.anchor?.path;
    if (!anchor || record.values.documentId !== record.id) continue;
    const since = anchoredSince(record), key = `${since}:${anchor}`;
    if (!places.has(key)) places.set(key, placeSince(api, anchor, since));
    if (places.get(key) === path) roots.set(record.id, record);
  }
  return roots;
}

module.exports = { followPath, reviewRoots };
