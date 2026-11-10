"use strict";

// The GitHub login of a commit author, the one rule for the engine (conflict records, presence) and the settings sync
// (who may change team configuration). A GitHub noreply address carries the login; any other address is mapped through
// Identity's members by name or by the part before the @, without regard to case.
//   loginOf(email, name, members)                   → the member's ID in the members file's spelling (sample-reviewer), else
//                                                     the login, name or address part as written, else "unknown".
//   loginOf(email, name, members, { strict: true }) → lowercase, for trust decisions: a noreply login as it is (a member's
//                                                     label never renames it), a mapped member's ID, else "".
const NOREPLY = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i;
function loginOf(email, name, members = [], { strict = false } = {}) {
  const match = NOREPLY.exec(String(email || "").trim());
  if (strict && match) return match[1].toLowerCase();
  const keys = match ? [match[1]] : [String(name || "").trim(), String(email || "").split("@")[0]];
  const member = members.find(item => [item.id, item.label].some(value => value && keys.some(key => key && String(value).toLowerCase() === key.toLowerCase())));
  if (strict) return member ? String(member.id).toLowerCase() : "";
  return member ? String(member.id) : keys.find(Boolean) || "unknown";
}

module.exports = { loginOf, NOREPLY };
