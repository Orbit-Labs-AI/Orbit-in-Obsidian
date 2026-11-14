"use strict";
// Folder owners and edit permissions (Orbit Collab 0.1.0): the rules of `<Tools>/obsidian/access.json`, which only the
// maintainers change, and one answer to "may this member edit here". Pure functions, no Obsidian imports: Identity loads
// the file and serves the answers as `api.access`; Orbit Split View asks them before it creates, moves, renames or
// deletes; from 0.1.0-dev.6 Orbit Sync asks them before it commits a member's change (orbit-sync/src/engine-access.js).
// A collaboration guard, not access control: every member's device holds the whole vault.
//
//   { "schema": 1, "enforce": false,
//     "rules": { "产品与研发/Orbit/": { "owners": ["yhyfhgs"], "editors": ["alphainfix"], "duty": "Orbit 产品文档" } } }
//
// A rule key is a vault folder ending in "/" or one file, compared by whole segments with ASCII letters in either case.
// `owners` are the people in charge (they may edit); `editors` who else may edit (["*"]: every member; [] owners only;
// absent: the nearest ancestor rule's, and with none every member); `duty` what the owners are responsible for there.
// `enforce: false` only shows who is in charge; `true` makes the interface refuse and Orbit Sync hold a refused change.

const SCHEMA = 1, MAX_RULES = 200, MAX_BYTES = 65536, MAX_DUTY = 200, MAX_PATH = 512;
const ACTIONS = Object.freeze(["edit", "create", "rename", "move", "delete", "manage"]);
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const STORE_ROOTS = ["collaboration", "agent/collaboration", ".orbit-collab"];
// ASCII letters and NFC Unicode equivalence without regard to case; other characters compare canonically.
const fold = text => String(text).normalize("NFC").replace(/[A-Z]/g, char => char.toLowerCase());
const loginOf = value => typeof value === "string" ? fold(value.trim().replace(/^@/, "")) : "";

// A valid rule key, or "" (`privateFolder`: the vault's private top-level folder, never a rule's place; `folder`:
// optional boolean to require/strip trailing "/" cleanly).
function ruleKey(value, privateFolder = "", { folder } = {}) {
  if (typeof value !== "string" || !value || value.length > MAX_PATH || value !== value.trim() || value.startsWith("/") || /[\\\u0000-\u001f]/.test(value)) return "";
  let normalized = value.normalize("NFC");
  if (folder === true) normalized = `${normalized.replace(/\/+$/, "")}/`;
  else if (folder === false) normalized = normalized.replace(/\/+$/, "");
  const parts = normalized.replace(/\/$/, "").split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith(".") || part !== part.trim())) return "";
  const folded = fold(normalized.replace(/\/$/, ""));
  if (STORE_ROOTS.some(root => folded === root || folded.startsWith(`${root}/`))) return "";
  if (privateFolder && fold(parts[0]) === fold(privateFolder)) return "";
  return normalized;
}
function loginList(value, { star = false } = {}) {
  if (!Array.isArray(value) || value.length > 100) return null;
  if (star && value.length === 1 && value[0] === "*") return ["*"];
  const logins = value.map(loginOf);
  return logins.every(login => LOGIN.test(login)) ? [...new Set(logins)].sort() : null;
}
// One rule in its canonical shape, or null.
function ruleOf(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(key => !["owners", "editors", "duty"].includes(key))) return null;
  const owners = raw.owners === undefined ? [] : loginList(raw.owners);
  const editors = raw.editors === undefined ? undefined : loginList(raw.editors, { star: true });
  const duty = raw.duty === undefined ? "" : typeof raw.duty === "string" && raw.duty.length <= MAX_DUTY ? raw.duty.trim() : null;
  if (!owners || editors === null || duty === null) return null;
  return { owners, ...(editors ? { editors } : {}), ...(duty ? { duty } : {}) };
}

// access.json text → { enforce, rules, errors }. Never throws: an invalid file restricts nothing (no rules, enforce
// false) and says why in `errors`; one invalid rule is skipped and named there.
function parseAccess(text, { privateFolder = "" } = {}) {
  const none = errors => ({ enforce: false, rules: {}, errors });
  if (typeof text !== "string" || !text.trim()) return none([]);
  if (text.length > MAX_BYTES) return none([{ path: "", reason: "size" }]);
  let raw;
  try { raw = JSON.parse(text); } catch { return none([{ path: "", reason: "json" }]); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.schema !== SCHEMA) return none([{ path: "", reason: "schema" }]);
  if (raw.enforce !== undefined && typeof raw.enforce !== "boolean") return none([{ path: "", reason: "enforce" }]);
  if (raw.rules !== undefined && (!raw.rules || typeof raw.rules !== "object" || Array.isArray(raw.rules))) return none([{ path: "", reason: "rules" }]);
  const entries = Object.entries(raw.rules || {});
  if (entries.length > MAX_RULES) return none([{ path: "", reason: "count" }]);
  const rules = {}, errors = [], seen = new Set();
  for (const [key, value] of entries) {
    const path = ruleKey(key, privateFolder), rule = path ? ruleOf(value) : null;
    if (!path || !rule || seen.has(fold(path))) { errors.push({ path: key, reason: !path ? "path" : !rule ? "rule" : "duplicate" }); continue; }
    seen.add(fold(path)); rules[path] = rule;
  }
  return { enforce: raw.enforce === true, rules, errors };
}
// The canonical text: sorted rule keys, keys inside a rule in the order owners, editors, duty, logins sorted.
function serializeAccess({ enforce = false, rules = {} } = {}) {
  const sorted = {};
  for (const key of Object.keys(rules).sort()) {
    const rule = ruleOf(rules[key]);
    if (!ruleKey(key) || !rule) throw new Error(`Invalid access rule: ${key}`);
    sorted[key] = rule;
  }
  return `${JSON.stringify({ schema: SCHEMA, enforce: enforce === true, rules: sorted }, null, 2)}\n`;
}

// Whether rule key `key` covers `path`: a folder key ("X/") covers the folder itself, given as "X" or "X/" (Orbit Split
// View passes the folder a new item goes into without the slash), and everything below it; a file key covers itself.
function covers(key, path) {
  const k = fold(key), p = fold(path);
  return k.endsWith("/") ? p.startsWith(k) || p === k.slice(0, -1) : p === k;
}
// The rules on a path's chain, outermost first: [[key, rule]].
function chain(rules, path) {
  return Object.entries(rules || {}).filter(([key]) => covers(key, path)).sort((a, b) => a[0].length - b[0].length);
}
// What applies at `path`: owners (the union along the chain), editors (the nearest rule's that has the key; null for
// every member), duty (the nearest one), and the rule keys each comes from.
function effective(rules, path) {
  const rows = chain(rules, path), owners = [], ownerSources = [];
  let editors = null, duty = "", editorSource = null, dutySource = null;
  for (const [key, rule] of rows) {
    if (rule.owners?.length) { ownerSources.push(key); for (const login of rule.owners) if (!owners.includes(login)) owners.push(login); }
    if (Array.isArray(rule.editors)) { editors = [...rule.editors]; editorSource = key; }
    if (rule.duty) { duty = rule.duty; dutySource = key; }
  }
  return { owners, editors, duty, sources: { owners: ownerSources, editors: editorSource, duty: dutySource } };
}

// Whether the rules keep some members from editing at `path`: the nearest rule that names editors does not let every
// member in. Orbit Sync asks this while it does not know the device's account yet, and holds a change there until it
// does (orbit-sync/src/engine-access.js); with no such rule every member may edit, as without rules.
function restricts(rules, path) {
  const { editors } = effective(rules, path);
  return editors !== null && !editors.includes("*");
}

// protection.json's paths and allow entries (Orbit Sync's format): a folder entry ends in "/", `{login}` in an allow
// entry is the actor. ASCII case and NFC Unicode differences are folded consistently.
function protectedFor(protection, actor, path) {
  const list = key => Array.isArray(protection?.[key]) ? protection[key].filter(entry => typeof entry === "string" && entry) : [];
  const hit = entry => { const text = fold(entry), value = fold(path); return text.endsWith("/") ? value.startsWith(text) || value === text.slice(0, -1) : value === text; };
  return list("paths").some(hit) && !list("allow").filter(entry => actor || !entry.includes("{login}")).map(entry => entry.replace(/\{login\}/g, actor)).some(hit);
}

// May `actor` do `action` at `path`? `context` = { rules, enforce, protection, admins, loading, managed };
// `options` = { doc, to }: `doc` is the source note's own policy, `to` is checked only against target folder/protection
// rules (never inheriting `doc` privileges from the source note).
// → { ok, reason, owners, enforced }: reason "loading", "unknown", "protected", "document", "folder" or "manage".
function can(context, actor, action, path, { doc = null, to = null } = {}) {
  const admins = Array.isArray(context?.admins) ? context.admins : [], enforce = context?.enforce === true;
  if (context?.loading === true) return { ok: false, reason: "loading", owners: [...admins], enforced: true };
  const yes = { ok: true, reason: "", owners: [], enforced: enforce };
  const protectedTarget = [path, to].some(target => typeof target === "string" && target && protectedFor(context?.protection, "", target));
  const enforcedUnknown = enforce || context?.managed === true || action === "manage" || protectedTarget;
  if (!actor || !LOGIN.test(actor)) return { ok: false, reason: "unknown", owners: [...admins], enforced: enforcedUnknown };
  if (admins.includes(actor)) return yes;
  if (action === "manage") return { ok: false, reason: "manage", owners: [...admins], enforced: true };
  if (!ACTIONS.includes(action)) throw new TypeError(`Unknown access action: ${action}`);
  const one = (target, docForTarget) => {
    if (typeof target !== "string" || !target) return yes;
    if (protectedFor(context?.protection, actor, target)) return { ok: false, reason: "protected", owners: [...admins], enforced: true };
    const found = effective(context?.rules, target);
    if (found.owners.includes(actor)) return yes;
    if (docForTarget && (docForTarget.permission === "owner" || docForTarget.permission === "participants")) {
      const allowed = docForTarget.permission === "owner" ? [docForTarget.owner] : [docForTarget.owner, ...(docForTarget.editors || []), ...(docForTarget.assignees || [])];
      if (!allowed.includes(actor)) return { ok: false, reason: "document", owners: docForTarget.owner ? [docForTarget.owner] : [...admins], enforced: enforce };
    }
    // A document can add people (on its own path, never transferred to a move/rename destination).
    if (docForTarget && (docForTarget.owner === actor || (docForTarget.editors || []).includes(actor))) return yes;
    if (found.editors === null || found.editors.includes("*") || found.editors.includes(actor)) return yes;
    return { ok: false, reason: "folder", owners: found.owners.length ? found.owners : [...admins], enforced: enforce };
  };
  const first = one(path, doc);
  return first.ok && to ? one(to, null) : first;
}

// A rule key after a rename of `from` to `to` (folder paths end in "/"), or null when the rename does not touch it.
function renamedKey(key, from, to) {
  const nk = String(key).normalize("NFC"), nf = String(from).normalize("NFC"), nt = String(to).normalize("NFC");
  const k = fold(nk), f = fold(nf);
  if (k === f) return nt;
  if (f.endsWith("/") && k.startsWith(f)) return nt + nk.slice(nf.length);
  return null;
}

module.exports = { SCHEMA, ACTIONS, parseAccess, serializeAccess, effective, can, restricts, ruleKey, ruleOf, renamedKey, covers };
