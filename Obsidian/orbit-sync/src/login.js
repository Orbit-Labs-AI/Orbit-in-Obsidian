"use strict";

const NOREPLY = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i;
function loginOf(email, name, members = [], { strict = false } = {}) {
  const m = NOREPLY.exec(String(email || "").trim());
  if (strict && m) return m[1].toLowerCase();
  const keys = m ? [m[1]] : [String(name || "").trim(), String(email || "").split("@")[0]];
  const hit = members.find(x => [x.id, x.label].some(v => v && keys.some(k => k && String(v).toLowerCase() === k.toLowerCase())));
  return strict ? (hit ? String(hit.id).toLowerCase() : "") : (hit ? String(hit.id) : keys.find(Boolean) || "unknown");
}

module.exports = { loginOf, NOREPLY };
