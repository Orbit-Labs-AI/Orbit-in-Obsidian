"use strict";

// The admin role (Orbit Identity API from 0.0.9: the team's maintainers; older Identity builds name none). An admin may
// do every owner step on another member's decision. The journal writes those changes in the owner's name with an admin
// receipt naming the admin, a form every build since 0.0.3 reads, so nothing waits for members' builds (`ready` is true
// for every admin; `waiting` stays for callers of 0.0.9). Archive, unarchive and delete are separate records that every
// build reads. Ballots stay the voter's own, and a tie stays the tie-breaker's. Never throws.
function adminAccess(api, actor) {
  let admin = false;
  try { admin = Boolean(actor) && typeof api?.isAdmin === "function" && api.isAdmin(actor) === true; } catch { admin = false; }
  return { admin, ready: admin, waiting: [] };
}
// The owner, or an admin on another member's decision.
function manages(api, decision, actor) {
  return Boolean(actor) && Boolean(decision) && (decision.values?.owner === actor || adminAccess(api, actor).admin);
}
module.exports = { adminAccess, manages };
