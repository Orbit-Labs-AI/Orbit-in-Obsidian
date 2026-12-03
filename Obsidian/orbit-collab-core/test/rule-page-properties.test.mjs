import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ORDER, TYPES } = require("../properties.js");

const PAGE_PROPERTIES = ["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"];
const ALLOWED = Object.freeze([
  "added", "updated", "created", "Author", "Owner", "Agent", "Reviewer", "Types",
  "origin", "status", "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision",
  "orbit_kind", "orbit_owner", "orbit_member", "orbit_folder_token",
  "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_status", "orbit_priority", "orbit_due", "orbit_decision",
  "orbit_document_id", "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites",
  "workspace", "aliases", "tags", "cssclasses", "sources", "editor-width", "orbit_related", "orbit_published",
]);

test("No plugin adds a page property: the property model names only the listed keys, and this list only shrinks", () => {
  assert.deepEqual(ORDER.filter(key => !ALLOWED.includes(key)), [], "a new page property needs the approval of yhyfhgs; keep plugin state in the plugin, not in the page");
  const lower = new Set(ALLOWED.map(key => key.toLowerCase()));
  assert.deepEqual(Object.keys(TYPES).filter(key => !lower.has(key)), [], "a property type exists only for a listed key");
});

test("A page's own properties come first, in the order people read them", () => {
  assert.deepEqual(ORDER.filter(key => PAGE_PROPERTIES.includes(key)), PAGE_PROPERTIES);
  assert.deepEqual(ORDER.slice(0, 8), ["added", "updated", "created", "Author", "Owner", "Agent", "Reviewer", "Types"]);
});
