"use strict";

const { LOGIN_RE: LOGIN } = require("../runtime/login");

const EDIT_REFUSAL_REASONS = Object.freeze(["loading", "unknown", "protected", "manage", "document", "folder"]);
const ALWAYS_ENFORCED_REASONS = Object.freeze(["protected", "manage"]);
const WAITING_REASONS = Object.freeze(["loading", "unknown"]);

function verdictOwners(verdict) {
  return Array.isArray(verdict.owners) ? [...new Set(verdict.owners.filter(login => typeof login === "string" && LOGIN.test(login)))] : [];
}

function editRefusal(verdict, { managed = false } = {}) {
  const answered = verdict !== null && typeof verdict === "object" && typeof verdict.then !== "function" && typeof verdict.ok === "boolean";
  if (!answered) return managed === true ? { reason: "loading", owners: [], pending: true } : null;
  if (verdict.ok) return null;
  const reason = EDIT_REFUSAL_REASONS.includes(verdict.reason) ? verdict.reason : "folder";
  const enforced = verdict.enforced !== false || ALWAYS_ENFORCED_REASONS.includes(reason) || reason === "loading";
  if (!enforced) return null;
  return { reason, owners: verdictOwners(verdict), pending: WAITING_REASONS.includes(reason) };
}

module.exports = { EDIT_REFUSAL_REASONS, editRefusal };
