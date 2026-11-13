"use strict";

// Local collaboration guards, not authentication or a repository ACL.
// One model for documents (orbit_permission/orbit_editors/orbit_priority), tasks and decisions.
const PERMISSIONS = Object.freeze(["team", "participants", "owner"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
// The team's admins (its maintainers) may edit every item. One resolver per bundle, registered by the plugin early in
// onload; without one nobody is admin. It must be cheap and never throw; a throw counts as "not admin".
let adminResolver = null;
function configurePermissions({ isAdmin } = {}) { adminResolver = typeof isAdmin === "function" ? isAdmin : null; }
function isAdmin(login) {
  if (!adminResolver || typeof login !== "string" || !login) return false;
  try { return adminResolver(login) === true; } catch { return false; }
}
function normalizePriority(value) { return PRIORITIES.includes(value) ? value : "none"; }
// `admin: false` asks for the member's own rights: background work (reconciling, projecting) never acts on an admin's
// rights alone, so an admin's device writes into others' protected items only when the admin asks it to.
function canEdit(record, actor, { admin = true } = {}) {
  if (!actor || !record || Object.keys(record.conflicts || {}).length) return false;
  const value = record.values || record;
  if (value.owner === actor || (admin && isAdmin(actor))) return true;
  const mode = value.permission || "team";
  if (mode === "team") return true;
  if (mode !== "participants") return false;
  return [...(record.assignees || []), value.assignee, ...(value.eligible || []), ...(value.editors || [])].includes(actor);
}
// Permission and editor policy changes stay with the owner (and the team's admins).
function canChangePolicy(record, actor) { return canEdit(record, actor) && ((record.values || record).owner === actor || isAdmin(actor)); }
function assertCanEdit(record, actor, patch = {}) {
  if (!canEdit(record, actor)) throw new Error("You do not have permission to edit this item.");
  const value = record.values || record;
  if (["permission", "editors"].some(field => Object.prototype.hasOwnProperty.call(patch, field)) && value.owner !== actor && !isAdmin(actor)) {
    throw new Error("Only the owner can change permissions.");
  }
}
module.exports = { PERMISSIONS, PRIORITIES, normalizePriority, canEdit, canChangePolicy, assertCanEdit, configurePermissions, isAdmin };
