"use strict";

const PERMISSIONS = Object.freeze(["team", "participants", "owner"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
const NOT_LOADED = "Document permissions are still loading. Wait a moment and try again.";
let adminResolver = null;
function configurePermissions({ isAdmin } = {}) { adminResolver = typeof isAdmin === "function" ? isAdmin : null; }
function isAdmin(login) {
  if (!adminResolver || typeof login !== "string" || !login) return false;
  try { return adminResolver(login) === true; } catch { return false; }
}
function normalizePriority(value) { return PRIORITIES.includes(value) ? value : "none"; }
function canEdit(record, actor, { admin = true } = {}) {
  if (!actor || !record || Object.keys(record.conflicts || {}).length) return false;
  const value = record.values || record;
  if (value.owner === actor || (admin && isAdmin(actor))) return true;
  const mode = value.permission || "team";
  if (mode === "team") return true;
  if (mode !== "participants") return false;
  return [...(record.assignees || []), value.assignee, ...(value.eligible || []), ...(value.editors || [])].includes(actor);
}
function canChangePolicy(record, actor) { return canEdit(record, actor) && ((record.values || record).owner === actor || isAdmin(actor)); }
function assertCanEdit(record, actor, patch = {}) {
  if (!canEdit(record, actor)) throw record?.state === "loading" ? Object.assign(new Error(NOT_LOADED), { code: "NOT_READY" }) : new Error("You do not have permission to edit this item.");
  const value = record.values || record;
  if (["permission", "editors"].some(field => Object.prototype.hasOwnProperty.call(patch, field)) && value.owner !== actor && !isAdmin(actor)) {
    throw new Error("Only the owner can change permissions.");
  }
}
module.exports = { PERMISSIONS, PRIORITIES, NOT_LOADED, normalizePriority, canEdit, canChangePolicy, assertCanEdit, configurePermissions, isAdmin };
