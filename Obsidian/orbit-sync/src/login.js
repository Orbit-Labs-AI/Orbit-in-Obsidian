"use strict";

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
