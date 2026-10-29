"use strict";
// Document properties (front matter): one model for the whole suite, the same one that TeamHub's
// materials/document-metadata.md describes for people and agents. ORDER is the canonical order; keys that it does not
// list keep their relative order after it. TYPES are the Obsidian property types (`.obsidian/types.json` stores them under
// lowercase keys). LEGACY_KEYS are keys that older builds and workflows wrote and that the model replaces; migrate()
// folds them into the canonical keys. Pure functions only: callers decide when to write. `editor-width` (a note's own
// text width, 0–100, read by Identity's text width) sits last, where older builds already keep unlisted keys.

const ORDER = Object.freeze([
  "added", "updated",
  "Author", "Agent",
  "origin", "status",
  "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision",
  "orbit_kind", "orbit_owner", "orbit_member", "orbit_folder_token",
  "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_status", "orbit_priority", "orbit_due", "orbit_decision",
  "orbit_document_id",
  "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites",
  "workspace",
  "aliases", "tags", "cssclasses",
  "sources",
  "editor-width",
]);
const TYPES = Object.freeze({
  added: "date", updated: "date", author: "multitext", agent: "multitext", origin: "text", status: "text",
  orbit_reviewers: "multitext", orbit_review: "text", orbit_review_round: "number", orbit_review_decision: "text",
  orbit_kind: "text", orbit_owner: "text", orbit_member: "text", orbit_folder_token: "text",
  orbit_permission: "text", orbit_editors: "multitext", orbit_assignees: "multitext", orbit_status: "text", orbit_priority: "text",
  orbit_due: "date", orbit_decision: "text", orbit_document_id: "text",
  orbit_notify_round: "number", orbit_notify_senders: "multitext", orbit_notify_rewrites: "checkbox", workspace: "text",
  aliases: "aliases", tags: "tags", cssclasses: "multitext", sources: "multitext",
  "editor-width": "number",
});
// Keys whose lists merge as sets across devices (Orbit Sync's front matter merge): a value one side added stays, a value
// one side removed goes. `updated` merges to the later date. Every other key merges as a whole value.
const SET_KEYS = Object.freeze(["Author", "Agent", "orbit_reviewers", "orbit_assignees", "orbit_editors", "orbit_notify_senders", "aliases", "tags", "cssclasses", "sources"]);
const LATEST_KEYS = Object.freeze(["updated"]);
// The fields each kind of document carries. `required` are written when a note of that kind is created or normalized;
// `optional` may appear. Agent files take only dates (memory facts add `sources`).
const KINDS = Object.freeze({
  human: { required: ["added", "updated", "Author"], optional: ["orbit_owner", "Agent", "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_status", "orbit_priority", "orbit_due", "orbit_decision", "orbit_document_id", "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites", "workspace", "aliases", "tags", "cssclasses", "created", "editor-width"] },
  "agent-page": { required: ["added", "updated", "Author", "Agent", "origin", "orbit_reviewers"], optional: ["status", "orbit_review", "orbit_review_round", "orbit_review_decision", "orbit_owner", "orbit_document_id", "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites", "workspace", "aliases", "tags", "cssclasses", "sources", "editor-width"] },
  "member-board": { required: ["added", "updated", "Author", "orbit_kind", "orbit_owner", "orbit_member"], optional: ["orbit_folder_token"] },
  "agent-file": { required: ["added", "updated"], optional: ["sources", "status", "workspace", "name", "description"] },
});
// Keys that the model replaces. Attribution variants fold into Author / Agent; the review trail of older agent workflows
// (reviewed_by, reviewed_at, review_basis) is the review decision now; `status: approved` is dropped because an approved
// page carries no status (other values, such as review or draft, stay).
const LEGACY_KEYS = Object.freeze(["orbit_author", "author", "authors", "agent", "agents", "reviewed_by", "reviewed_at", "review_basis"]);
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const has = (object, key) => object != null && Object.prototype.hasOwnProperty.call(object, key);
const listOf = value => Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
function login(value) {
  if (typeof value !== "string") return null;
  const id = value.trim().replace(/^@/, "").toLowerCase();
  return LOGIN.test(id) ? id : null;
}
// The canonical position of a key: its index in ORDER, or after every listed key (stable for unlisted keys).
const rank = key => { const index = ORDER.indexOf(key); return index === -1 ? ORDER.length : index; };
// A new object with the same entries in canonical order. Unlisted keys keep their relative order after the listed ones.
function ordered(frontmatter) {
  const keys = Object.keys(frontmatter || {});
  const sorted = keys.map((key, index) => ({ key, index })).sort((a, b) => rank(a.key) - rank(b.key) || a.index - b.index).map(item => item.key);
  const result = {};
  for (const key of sorted) result[key] = frontmatter[key];
  return result;
}
// Reorders the object that Obsidian's processFrontMatter passes in place (it serializes in insertion order). Returns true
// when the order changed.
function reorder(frontmatter) {
  if (!frontmatter || typeof frontmatter !== "object") return false;
  const before = Object.keys(frontmatter), next = ordered(frontmatter), after = Object.keys(next);
  if (before.every((key, index) => key === after[index])) return false;
  for (const key of before) delete frontmatter[key];
  for (const key of after) frontmatter[key] = next[key];
  return true;
}
// The kind of a note from its path and front matter. `section` is Split Explorer's section of the note ("human",
// "agent" or null when unknown); a note in the Agent section is an agent file unless it is a member board page.
function kindOf(frontmatter = {}, { section = null } = {}) {
  if (["personal-tasks", "personal-board"].includes(frontmatter?.orbit_kind)) return "member-board";
  if (section === "agent") return "agent-file";
  if (frontmatter?.origin === "agent") return "agent-page";
  return "human";
}
// Folds legacy keys into the model. Returns { frontmatter, changes, kept }: `changes` names each key that was added,
// changed or removed, `kept` the legacy keys left in place because their values are not valid logins. The input is not
// modified. Never guesses: valid legacy values join the canonical list (deduplicated, the canonical list's order first),
// invalid ones keep every legacy key in place. Agent files carry no people: their legacy attribution and empty
// contributor lists go.
function migrate(frontmatter = {}, { kind = kindOf(frontmatter) } = {}) {
  const fm = { ...(frontmatter || {}) }, changes = [], kept = [];
  const drop = key => { if (has(fm, key)) { delete fm[key]; changes.push(key); } };
  const fold = (target, sources, valid) => {
    const present = sources.filter(key => has(fm, key));
    if (!present.length) return;
    const values = present.flatMap(key => listOf(fm[key]));
    if (values.some(value => !valid(value))) { kept.push(...present); return; }
    const existing = has(fm, target) ? listOf(fm[target]) : null;
    const merged = [...new Set([...(existing || []), ...values.map(value => target === "Author" ? login(value) : String(value).trim())])];
    if (!existing || merged.length !== existing.length) { fm[target] = merged; changes.push(target); }
    for (const key of present) drop(key);
  };
  if (kind === "agent-file") {
    for (const key of ["orbit_author", "author", "authors"]) drop(key);
    for (const key of ["Author", "orbit_owner"]) if (has(fm, key) && !listOf(fm[key]).length) drop(key);
  } else {
    // Legacy scalar ownership survives as orbit_owner when nothing else names an owner.
    if (has(fm, "orbit_author") && !has(fm, "Author") && !has(fm, "orbit_owner") && login(fm.orbit_author)) { fm.orbit_owner = login(fm.orbit_author); changes.push("orbit_owner"); }
    fold("Author", ["orbit_author", "author", "authors"], value => Boolean(login(value)));
  }
  fold("Agent", ["agent", "agents"], value => typeof value === "string" && Boolean(value.trim()));
  for (const key of ["reviewed_by", "reviewed_at", "review_basis"]) drop(key);
  // Member board pages are Orbit-managed Board data: older builds marked some `origin: agent`, which they never carry.
  if (kind === "member-board") drop("origin");
  if (has(fm, "status") && fm.status === "approved" && kind !== "agent-file") drop("status");
  // People tags (`people/<login>`) were written by early builds; Orbit never adds them now.
  if (has(fm, "tags")) {
    const tags = listOf(fm.tags), rest = tags.filter(tag => !(typeof tag === "string" && /^#?people\//.test(tag.trim())));
    if (rest.length !== tags.length) { if (rest.length) fm.tags = rest; else delete fm.tags; changes.push("tags"); }
  }
  return { frontmatter: fm, changes: [...new Set(changes)], kept: [...new Set(kept)] };
}
// The required keys a note of `kind` lacks.
function missing(frontmatter = {}, kind = kindOf(frontmatter)) { return (KINDS[kind]?.required || []).filter(key => !has(frontmatter, key)); }

module.exports = { ORDER, TYPES, SET_KEYS, LATEST_KEYS, KINDS, LEGACY_KEYS, ordered, reorder, kindOf, migrate, missing, login };
