"use strict";

const props = require("./properties");
const { documentOwner, documentLogins } = require("./document-metadata");
const MAX_LINE = 4096;
const OWNER_KEYS = ["Owner", "orbit_owner", "Author", "orbit_author"], POLICY_KEYS = [...OWNER_KEYS, "orbit_permission", "orbit_editors", "orbit_assignees"], UNCLEAR = Symbol("unclear");

function policyFields(lines) {
  const said = lines.filter(line => !/^[ \t]*(?:#|$)/.test(line)), raw = said.join("\n").trim(), entries = [], fm = {};
  if (raw.startsWith("{")) { try { return JSON.parse(raw); } catch { return null; } }
  for (const line of said) {
    if (/^(?:[ \t]|-(?:[ \t]|$))/.test(line)) { if (!entries.length) return null; entries.at(-1).more.push(line); continue; }
    const colon = line.search(/:(?:[ \t]|$)/);
    if (colon < 1 || /^[?&*!|>,[\]{}]/.test(line)) return null;
    entries.push({ key: line.slice(0, colon).trim().replace(/^(["'])(.*)\1$/, "$2"), inline: line.slice(colon + 1).trim().replace(/^#.*/, ""), more: [] });
  }
  for (const key of POLICY_KEYS) {
    const read = entries.filter(entry => entry.key === key).map(({ inline, more }) => ([inline, ...more].some(l => l.length > MAX_LINE) ? {} : props.readValue(inline, more))), [first] = read;
    if (first) fm[key] = Object.hasOwn(first, "value") && read.every(({ value }) => JSON.stringify(value) === JSON.stringify(first.value)) ? first.value : UNCLEAR;
  }
  return fm;
}

function notePolicy(v, plain = null) {
  const block = v && props.span(v), fm = block && policyFields(block.lines);
  if (!block && v !== null && !/^---[ \t]*\r?\n/.test(v)) return plain;
  if (!fm) return null;
  const named = OWNER_KEYS.find(key => Object.hasOwn(fm, key)), permission = fm.orbit_permission;
  return {
    owner: named !== "Author" && fm[named] === UNCLEAR ? null : documentOwner(fm) || "",
    permission: permission === UNCLEAR ? "owner" : typeof permission === "string" && permission ? permission : "team",
    editors: documentLogins(fm.orbit_editors),
    assignees: documentLogins(fm.orbit_assignees),
  };
}

function policyProperties(text) {
  const policy = notePolicy(text);
  if (policy?.owner == null) return null;
  return { Owner: policy.owner, orbit_permission: policy.permission, orbit_editors: policy.editors, orbit_assignees: policy.assignees };
}

module.exports = { MAX_LINE, notePolicy, policyProperties };
