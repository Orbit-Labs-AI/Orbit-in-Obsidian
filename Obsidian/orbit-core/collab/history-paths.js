"use strict";

function followPath(api, path, since = null) {
  try {
    const next = api?.moves?.resolve?.(path, { since });
    return typeof next === "string" && next ? next : path;
  } catch { return path; }
}

function reviewRoots(api, comments, path) {
  const roots = new Map(), paths = new Map();
  for (const record of comments) {
    const anchor = record.values?.anchor?.path;
    if (!anchor || record.values.documentId !== record.id) continue;
    if (!paths.has(anchor)) paths.set(anchor, followPath(api, anchor));
    if (paths.get(anchor) === path) roots.set(record.id, record);
  }
  return roots;
}

module.exports = { followPath, reviewRoots };
