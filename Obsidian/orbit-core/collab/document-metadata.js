"use strict";

const { normalizePriority } = require("./permissions");
const { LOGIN_RE: LOGIN } = require("../runtime/login");
const has = (fm, key) => fm != null && Object.prototype.hasOwnProperty.call(fm, key);
function normalizedLogin(value) {
  if (typeof value !== "string") return null;
  const login = value.trim().replace(/^@/, "").toLowerCase();
  return LOGIN.test(login) ? login : null;
}
function authorValues(fm) {
  if (has(fm, "Author")) return Array.isArray(fm.Author) ? fm.Author : [fm.Author];
  return typeof fm?.orbit_author === "string" ? [fm.orbit_author] : [];
}
function documentAuthors(fm = {}) {
  return [...new Set(authorValues(fm).map(normalizedLogin).filter(Boolean))];
}
function canonicalAuthors(fm = {}) {
  if (!has(fm, "Author") && has(fm, "orbit_author") && typeof fm.orbit_author !== "string") {
    throw new Error("Legacy orbit_author must be a single GitHub login; review it before changing contributors.");
  }
  const values = authorValues(fm);
  if (values.some(value => !normalizedLogin(value))) throw new Error("Author must contain GitHub logins, or an explicit empty list.");
  return [...new Set(values.map(normalizedLogin))];
}
function documentOwner(fm = {}) {
  const key = ["Owner", "orbit_owner"].find(name => has(fm, name));
  if (key) { const owner = normalizedLogin(fm[key]); return owner === "agent" ? null : owner; }
  if (has(fm, "Author")) return null;
  return normalizedLogin(fm?.orbit_author);
}
function loginValues(value) {
  if (Array.isArray(value)) return value;
  return typeof value === "string" ? value.split(/[\s,]+/) : [];
}
function documentLogins(value) {
  return [...new Set(loginValues(value).map(normalizedLogin).filter(Boolean))];
}
function agentAuthored(fm = {}) { return fm?.origin === "agent" || documentAuthors(fm || {}).includes("agent"); }
function documentPriority(fm = {}) { return normalizePriority(fm?.orbit_priority); }
function documentPolicy(fm = {}, fallback = "team") {
  fm = fm || {};
  return { values: { owner: documentOwner(fm) || "", permission: fm.orbit_permission || fallback, editors: documentLogins(fm.orbit_editors), priority: documentPriority(fm) },
    assignees: documentLogins(fm.orbit_assignees) };
}

module.exports = { documentAuthors, documentOwner, canonicalAuthors, documentLogins, documentPriority, documentPolicy, agentAuthored };
