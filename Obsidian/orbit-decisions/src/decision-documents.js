"use strict";

const { reviewPagePath } = require("../../orbit-core/collab/notification-links");
const { documentStates } = require("../../orbit-core/collab/document-state");

function decisionPaths(plugin, record, review = null) {
  if (!record || typeof record.id !== "string") return [];
  const page = typeof review?.path === "string" && review.path ? review.path : reviewPagePath(record.values);
  if (page) return [page];
  try { return plugin?.homes?.ids?.().get(record.id.toLowerCase()) || []; } catch { return []; }
}

function decisionDocuments(plugin, options) {
  const states = documentStates(plugin?.app, options);
  return Object.freeze({ of: (record, review = null) => states.of(decisionPaths(plugin, record, review)), stateOf: states.stateOf });
}

module.exports = { decisionPaths, decisionDocuments };
