"use strict";

const { t } = require("../../orbit-collab-core/i18n");

// The admin role (Orbit Identity API from 0.0.9: the team's maintainers; older Identity builds name none). An admin may
// do every owner step on another member's decision. A write into that member's decision record is a marked admin event
// that builds before 0.0.9 reject, so it waits until every member runs 0.0.9 (Identity's adminReadiness). Archive,
// unarchive and delete are separate records that every build reads, so they need no wait. Ballots stay the voter's own,
// and a tie stays the tie-breaker's. Never throws.
const ADMIN_WAIT = "Admin changes to others' items wait until every member runs Orbit Collab 0.0.9 or later (waiting: {members}).";
const login = value => typeof value === "string" && /^[a-z0-9-]{1,39}$/.test(value);
function adminAccess(api, actor) {
  let admin = false, readiness = null;
  try { admin = Boolean(actor) && typeof api?.isAdmin === "function" && api.isAdmin(actor) === true; } catch { admin = false; }
  if (admin) { try { readiness = typeof api.adminReadiness === "function" ? api.adminReadiness() : null; } catch { readiness = null; } }
  return { admin, ready: admin && readiness?.ready === true, waiting: admin && Array.isArray(readiness?.waiting) ? readiness.waiting.filter(login) : [] };
}
// The owner, or an admin on another member's decision.
function manages(api, decision, actor) {
  return Boolean(actor) && Boolean(decision) && (decision.values?.owner === actor || adminAccess(api, actor).admin);
}
const members = waiting => waiting.length ? waiting.map(name => `@${name}`).join(", ") : "-";
// The tooltip and hint of an admin step that waits.
function adminWaitText(waiting) { return t(ADMIN_WAIT, { members: members(waiting || []) }); }
// Before an admin writes into another member's decision record: refused while a member's build would reject the event.
function assertAdminReady(api, decision, actor) {
  if (!decision || decision.values?.owner === actor) return;
  const access = adminAccess(api, actor);
  if (access.admin && !access.ready) throw Object.assign(new Error(ADMIN_WAIT), { code: "admin-wait", values: { members: members(access.waiting) } });
}
module.exports = { ADMIN_WAIT, adminAccess, manages, assertAdminReady, adminWaitText };
