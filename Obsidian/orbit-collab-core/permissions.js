"use strict";

// Local collaboration guards, not authentication or a repository ACL.
// One model for documents (orbit_permission/orbit_editors/orbit_priority), tasks and decisions.
const PERMISSIONS = Object.freeze(["team", "participants", "owner"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
function normalizePriority(value) { return PRIORITIES.includes(value) ? value : "none"; }
function canEdit(record, actor) {
  if (!actor || !record || Object.keys(record.conflicts || {}).length) return false;
  const value = record.values || record;
  if (value.owner === actor) return true;
  const mode = value.permission || "team";
  if (mode === "team") return true;
  if (mode !== "participants") return false;
  return [...(record.assignees || []), value.assignee, ...(value.eligible || []), ...(value.editors || [])].includes(actor);
}
// Permission and editor policy changes stay owner-only.
function canChangePolicy(record, actor) { return canEdit(record, actor) && (record.values || record).owner === actor; }
function assertCanEdit(record, actor, patch = {}) {
  if (!canEdit(record, actor)) throw new Error("You do not have permission to edit this item.");
  const value = record.values || record;
  if (["permission", "editors"].some(field => Object.prototype.hasOwnProperty.call(patch, field)) && value.owner !== actor) {
    throw new Error("Only the owner can change permissions.");
  }
}
module.exports = { PERMISSIONS, PRIORITIES, normalizePriority, canEdit, canChangePolicy, assertCanEdit };
