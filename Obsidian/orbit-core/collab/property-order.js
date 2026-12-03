"use strict";

const ORDER = Object.freeze([
  "added", "updated", "created",
  "Author", "Owner", "Agent", "Reviewer", "Types",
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
  "orbit_related", "orbit_published",
]);

module.exports = { ORDER };
