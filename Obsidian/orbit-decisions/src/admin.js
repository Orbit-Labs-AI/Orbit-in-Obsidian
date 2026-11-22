"use strict";

function adminAccess(api, actor) {
  let admin = false;
  try { admin = Boolean(actor) && typeof api?.isAdmin === "function" && api.isAdmin(actor) === true; } catch { admin = false; }
  return { admin, ready: admin, waiting: [] };
}
function manages(api, decision, actor) {
  return Boolean(actor) && Boolean(decision) && (decision.values?.owner === actor || adminAccess(api, actor).admin);
}
module.exports = { adminAccess, manages };
