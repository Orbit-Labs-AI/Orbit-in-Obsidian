"use strict";

const base = require("../orbit-core/collab/document-metadata");

const has = (fm, key) => fm != null && Object.prototype.hasOwnProperty.call(fm, key);
const META_CACHE = new WeakMap();

function sameVal(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function getMetaEntry(fm) {
  if (!fm || typeof fm !== "object") return null;
  const hasAuthor = has(fm, "Author");
  const hasOwner = has(fm, "orbit_owner");
  let entry = META_CACHE.get(fm);
  if (entry
    && entry.hasAuthor === hasAuthor
    && entry.hasOwner === hasOwner
    && sameVal(entry.rawAuthor, fm.Author)
    && entry.rawLegacyAuthor === fm.orbit_author
    && entry.rawOwner === fm.orbit_owner
    && entry.rawPriority === fm.orbit_priority
    && entry.rawPermission === fm.orbit_permission
    && sameVal(entry.rawEditors, fm.orbit_editors)
    && sameVal(entry.rawAssignees, fm.orbit_assignees)) {
    return entry;
  }
  entry = {
    hasAuthor,
    hasOwner,
    rawAuthor: Array.isArray(fm.Author) ? fm.Author.slice() : fm.Author,
    rawLegacyAuthor: fm.orbit_author,
    rawOwner: fm.orbit_owner,
    rawPriority: fm.orbit_priority,
    rawPermission: fm.orbit_permission,
    rawEditors: Array.isArray(fm.orbit_editors) ? fm.orbit_editors.slice() : fm.orbit_editors,
    rawAssignees: Array.isArray(fm.orbit_assignees) ? fm.orbit_assignees.slice() : fm.orbit_assignees,
    authors: base.documentAuthors(fm),
    owner: base.documentOwner(fm),
    priority: base.documentPriority(fm),
    editors: base.documentLogins(fm.orbit_editors),
    assignees: base.documentLogins(fm.orbit_assignees),
  };
  META_CACHE.set(fm, entry);
  return entry;
}

function documentAuthors(fm = {}) {
  const entry = getMetaEntry(fm);
  return entry ? entry.authors.slice() : base.documentAuthors(fm);
}

function documentOwner(fm = {}) {
  const entry = getMetaEntry(fm);
  return entry ? entry.owner : base.documentOwner(fm);
}

function documentPriority(fm = {}) {
  const entry = getMetaEntry(fm);
  return entry ? entry.priority : base.documentPriority(fm);
}

function documentPolicy(fm = {}, fallback = "team") {
  const entry = getMetaEntry(fm);
  if (!entry) return base.documentPolicy(fm, fallback);
  return {
    values: {
      owner: entry.owner || "",
      permission: entry.rawPermission || fallback,
      editors: entry.editors.slice(),
      priority: entry.priority,
    },
    assignees: entry.assignees.slice(),
  };
}

module.exports = {
  documentAuthors,
  documentOwner,
  canonicalAuthors: base.canonicalAuthors,
  documentLogins: base.documentLogins,
  documentPriority,
  documentPolicy,
};
