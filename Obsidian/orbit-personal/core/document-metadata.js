"use strict";

// Keep this module independent of core/markdown: both consume these helpers.
const { normalizePriority } = require("./permissions");
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const has = (fm, key) => fm != null && Object.prototype.hasOwnProperty.call(fm, key);
function normalizedLogin(value) {
  if (typeof value !== "string") return null;
  const login = value.trim().replace(/^@/, "").toLowerCase();
  return LOGIN.test(login) ? login : null;
}
function authorValues(fm) {
  // Presence, not truthiness, is authoritative. Author: [] deliberately has no authors.
  const value = has(fm, "Author") ? fm.Author : typeof fm?.orbit_author === "string" ? fm.orbit_author : [];
  return Array.isArray(value) ? value : [value];
}
function documentAuthors(fm = {}) {
  return [...new Set(authorValues(fm).map(normalizedLogin).filter(Boolean))];
}
function canonicalAuthors(fm = {}) {
  // Writers must not silently discard malformed contributors while appending.
  if (!has(fm, "Author") && has(fm, "orbit_author") && typeof fm.orbit_author !== "string") {
    throw new Error("Legacy orbit_author must be a single GitHub login; review it before changing contributors.");
  }
  const values = authorValues(fm);
  if (values.some(value => !normalizedLogin(value))) throw new Error("Author must contain GitHub logins, or an explicit empty list.");
  return [...new Set(values.map(normalizedLogin))];
}
function documentOwner(fm = {}) {
  // Invalid explicit ownership fails closed; contributors never grant ownership.
  if (has(fm, "orbit_owner")) return normalizedLogin(fm.orbit_owner);
  if (has(fm, "Author")) return null;
  return normalizedLogin(fm?.orbit_author);
}
function documentLogins(value) {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return [...new Set(values.map(normalizedLogin).filter(Boolean))];
}
function documentPriority(fm = {}) { return normalizePriority(fm?.orbit_priority); }
// Shared document policy record for canEdit/assertCanEdit. Absent orbit_permission means team, as for tasks;
// contributor (Author) edits pass "owner" as the stricter fallback.
function documentPolicy(fm = {}, fallback = "team") {
  fm = fm || {};
  return { values: { owner: documentOwner(fm) || "", permission: fm.orbit_permission || fallback, editors: documentLogins(fm.orbit_editors), priority: documentPriority(fm) },
    assignees: documentLogins(fm.orbit_assignees) };
}

module.exports = { documentAuthors, documentOwner, canonicalAuthors, documentLogins, documentPriority, documentPolicy };
