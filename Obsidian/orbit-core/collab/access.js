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
const ACTION_SET = new Set(ACTIONS);
const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const STORE_ROOTS = ["collaboration", "agent/collaboration", ".orbit-collab"];
const FOLD_LRU_MAX = 1024;
const FOLD_LRU = new Map();
const RULES_CACHE = new WeakMap();
const PROTECTION_CACHE = new WeakMap();
let nextProtectionId = 1;
const EMPTY_EFFECTIVE = Object.freeze({
  owners: Object.freeze([]),
  editors: null,
  duty: "",
  sources: Object.freeze({ owners: Object.freeze([]), editors: null, duty: null }),
});
const EMPTY_COMPILED = Object.freeze({
  hasAny: false,
  folderMap: new Map(),
  fileMap: new Map(),
  effectiveMemo: new Map(),
  canMemo: new Map(),
});

// Unicode lowercase and NFC normalization match OS and Obsidian path comparison across scripts.
function fold(text) {
  const str = typeof text === "string" ? text : String(text);
  let needsLower = false;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code > 0x7f) {
      if (str.length <= MAX_PATH) {
        const hit = FOLD_LRU.get(str);
        if (hit !== undefined) return hit;
        const normalized = str.normalize("NFC").toLowerCase();
        if (FOLD_LRU.size >= FOLD_LRU_MAX) FOLD_LRU.delete(FOLD_LRU.keys().next().value);
        FOLD_LRU.set(str, normalized);
        return normalized;
      }
      return str.normalize("NFC").toLowerCase();
    }
    if (code >= 0x41 && code <= 0x5a) needsLower = true;
  }
  return needsLower ? str.toLowerCase() : str;
}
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

function sameArray(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function compileRules(rules, revision) {
  if (!rules || typeof rules !== "object") return EMPTY_COMPILED;
  const cached = RULES_CACHE.get(rules);
  if (cached) {
    if (revision !== undefined && cached.revision === revision) return cached;
    if (revision === undefined) {
      const keys = Object.keys(rules);
      if (keys.length === cached.keys.length) {
        let same = true;
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i], r = rules[k], snap = cached.snapshots[i];
          if (k !== cached.keys[i] || r !== snap.ref || r?.duty !== snap.duty
            || !sameArray(r?.owners, snap.owners) || !sameArray(r?.editors, snap.editors)) {
            same = false;
            break;
          }
        }
        if (same) return cached;
      }
    }
  }
  const keys = Object.keys(rules);
  if (!keys.length) {
    const empty = {
      hasAny: false,
      revision,
      keys,
      snapshots: [],
      folderMap: new Map(),
      fileMap: new Map(),
      effectiveMemo: new Map(),
      canMemo: new Map(),
    };
    RULES_CACHE.set(rules, empty);
    return empty;
  }
  const folderMap = new Map();
  const fileMap = new Map();
  const snapshots = new Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const rule = rules[key];
    snapshots[i] = {
      ref: rule,
      owners: Array.isArray(rule?.owners) ? rule.owners.slice() : rule?.owners,
      editors: Array.isArray(rule?.editors) ? rule.editors.slice() : rule?.editors,
      duty: rule?.duty,
    };
    if (!rule || typeof rule !== "object") continue;
    const folded = fold(key);
    const targetMap = folded.endsWith("/") ? folderMap : fileMap;
    let bucket = targetMap.get(folded);
    if (!bucket) {
      bucket = [];
      targetMap.set(folded, bucket);
    }
    bucket.push([key, rule, i]);
  }
  const compiled = {
    hasAny: folderMap.size > 0 || fileMap.size > 0,
    revision,
    keys,
    snapshots,
    folderMap,
    fileMap,
    effectiveMemo: new Map(),
    canMemo: new Map(),
  };
  RULES_CACHE.set(rules, compiled);
  return compiled;
}

function buildEffectiveFromRows(rows) {
  if (!rows.length) return EMPTY_EFFECTIVE;
  if (rows.length > 1) rows.sort((a, b) => a[0].length - b[0].length || a[2] - b[2]);
  const owners = [], ownerSources = [];
  let editors = null, duty = "", editorSource = null, dutySource = null;
  for (let i = 0; i < rows.length; i++) {
    const [key, rule] = rows[i];
    if (rule.owners?.length) {
      ownerSources.push(key);
      for (let j = 0; j < rule.owners.length; j++) {
        const login = rule.owners[j];
        if (!owners.includes(login)) owners.push(login);
      }
    }
    if (Array.isArray(rule.editors)) { editors = rule.editors.slice(); editorSource = key; }
    if (rule.duty) { duty = rule.duty; dutySource = key; }
  }
  return { owners, editors, duty, sources: { owners: ownerSources, editors: editorSource, duty: dutySource } };
}

function collectPrefixRows(folderMap, prefixSource, extraFolder, extraFile) {
  const rows = [];
  let pos = 0;
  while (pos < prefixSource.length) {
    const idx = prefixSource.indexOf("/", pos);
    if (idx < 0) break;
    const bucket = folderMap.get(prefixSource.slice(0, idx + 1));
    if (bucket) for (let i = 0; i < bucket.length; i++) rows.push(bucket[i]);
    pos = idx + 1;
  }
  if (extraFolder) for (let i = 0; i < extraFolder.length; i++) rows.push(extraFolder[i]);
  if (extraFile) for (let i = 0; i < extraFile.length; i++) rows.push(extraFile[i]);
  return rows;
}

function effectiveInternal(compiled, foldedPath) {
  if (!compiled.hasAny) return EMPTY_EFFECTIVE;
  const specificFile = compiled.fileMap.size ? compiled.fileMap.get(foldedPath) : undefined;
  const specificFolder = !foldedPath.endsWith("/") && compiled.folderMap.size
    ? compiled.folderMap.get(`${foldedPath}/`)
    : undefined;
  if (!specificFile && !specificFolder) {
    const lastSlash = foldedPath.lastIndexOf("/");
    const dirPrefix = lastSlash >= 0 ? foldedPath.slice(0, lastSlash + 1) : "";
    const cached = compiled.effectiveMemo.get(dirPrefix);
    if (cached) return cached;
    const computed = buildEffectiveFromRows(collectPrefixRows(compiled.folderMap, dirPrefix, null, null));
    if (compiled.effectiveMemo.size >= 2048) compiled.effectiveMemo.clear();
    compiled.effectiveMemo.set(dirPrefix, computed);
    return computed;
  }
  return buildEffectiveFromRows(collectPrefixRows(compiled.folderMap, foldedPath, specificFolder, specificFile));
}

// What applies at `path`: owners (the union along the chain), editors (the nearest rule's that has the key; null for
// every member), duty (the nearest one), and the rule keys each comes from.
function effective(rules, path, revision) {
  const found = effectiveInternal(compileRules(rules, revision), fold(path));
  return {
    owners: found.owners.slice(),
    editors: found.editors ? found.editors.slice() : null,
    duty: found.duty,
    sources: {
      owners: found.sources.owners.slice(),
      editors: found.sources.editors,
      duty: found.sources.duty,
    },
  };
}

// Whether the rules keep some members from editing at `path`: the nearest rule that names editors does not let every
// member in. Orbit Sync asks this while it does not know the device's account yet, and holds a change there until it
// does (orbit-sync/src/engine-access.js); with no such rule every member may edit, as without rules.
function restricts(rules, path, revision) {
  const { editors } = effectiveInternal(compileRules(rules, revision), fold(path));
  return editors !== null && !editors.includes("*");
}

function compileProtectionSet(entries) {
  const folders = new Set();
  const exact = new Set();
  for (let i = 0; i < entries.length; i++) {
    const text = fold(entries[i]);
    if (text.endsWith("/")) {
      folders.add(text);
      exact.add(text.slice(0, -1));
    } else {
      exact.add(text);
    }
  }
  return { folders, exact, empty: folders.size === 0 && exact.size === 0 };
}

function matchesProtectionSet(set, foldedValue) {
  if (set.empty) return false;
  if (set.exact.has(foldedValue)) return true;
  if (!set.folders.size) return false;
  let pos = 0;
  while (pos < foldedValue.length) {
    const idx = foldedValue.indexOf("/", pos);
    if (idx < 0) break;
    if (set.folders.has(foldedValue.slice(0, idx + 1))) return true;
    pos = idx + 1;
  }
  return false;
}

const EMPTY_PROTECTION = Object.freeze({
  id: 0,
  empty: true,
  pathsSet: { folders: new Set(), exact: new Set(), empty: true },
  staticAllowSet: { folders: new Set(), exact: new Set(), empty: true },
  loginTemplates: [],
});

function compileProtection(protection) {
  if (!protection || typeof protection !== "object") return EMPTY_PROTECTION;
  const rawPaths = Array.isArray(protection.paths) ? protection.paths : [];
  const rawAllow = Array.isArray(protection.allow) ? protection.allow : [];
  const cached = PROTECTION_CACHE.get(protection);
  if (cached && sameArray(rawPaths, cached.rawPaths) && sameArray(rawAllow, cached.rawAllow)) return cached;
  const cleanPaths = rawPaths.filter(entry => typeof entry === "string" && entry);
  const cleanAllow = rawAllow.filter(entry => typeof entry === "string" && entry);
  const staticAllow = [];
  const loginTemplates = [];
  for (let i = 0; i < cleanAllow.length; i++) {
    if (cleanAllow[i].includes("{login}")) loginTemplates.push(cleanAllow[i]);
    else staticAllow.push(cleanAllow[i]);
  }
  const pathsSet = compileProtectionSet(cleanPaths);
  const compiled = {
    id: nextProtectionId++,
    empty: pathsSet.empty,
    rawPaths: rawPaths.slice(),
    rawAllow: rawAllow.slice(),
    pathsSet,
    staticAllowSet: compileProtectionSet(staticAllow),
    loginTemplates,
    actorAllowSets: new Map(),
  };
  PROTECTION_CACHE.set(protection, compiled);
  return compiled;
}

// protection.json's paths and allow entries (Orbit Sync's format): a folder entry ends in "/", `{login}` in an allow
// entry is the actor. ASCII case and NFC Unicode differences are folded consistently.
function protectedForCompiled(prot, actor, foldedValue) {
  if (prot.empty || !matchesProtectionSet(prot.pathsSet, foldedValue)) return false;
  if (matchesProtectionSet(prot.staticAllowSet, foldedValue)) return false;
  if (!actor || !prot.loginTemplates.length) return true;
  let actorSet = prot.actorAllowSets.get(actor);
  if (!actorSet) {
    actorSet = compileProtectionSet(prot.loginTemplates.map(entry => entry.replace(/\{login\}/g, actor)));
    if (prot.actorAllowSets.size >= 128) prot.actorAllowSets.clear();
    prot.actorAllowSets.set(actor, actorSet);
  }
  return !matchesProtectionSet(actorSet, foldedValue);
}

function protectedFor(protection, actor, path) {
  return protectedForCompiled(compileProtection(protection), actor, fold(path));
}

// May `actor` do `action` at `path`? `context` = { rules, enforce, protection, admins, loading, managed, rulesRevision };
// `options` = { doc, to }: `doc` is the source note's own policy, `to` is checked only against target folder/protection
// rules (never inheriting `doc` privileges from the source note).
// → { ok, reason, owners, enforced }: reason "loading", "unknown", "protected", "document", "folder" or "manage".
function can(context, actor, action, path, { doc = null, to = null } = {}) {
  const admins = Array.isArray(context?.admins) ? context.admins : [], enforce = context?.enforce === true;
  if (context?.loading === true) return { ok: false, reason: "loading", owners: admins.slice(), enforced: true };
  const prot = compileProtection(context?.protection);
  if (!actor || !LOGIN.test(actor)) {
    const protectedTarget = (typeof path === "string" && path && protectedForCompiled(prot, "", fold(path)))
      || (typeof to === "string" && to && protectedForCompiled(prot, "", fold(to)));
    const enforcedUnknown = enforce || context?.managed === true || action === "manage" || Boolean(protectedTarget);
    return { ok: false, reason: "unknown", owners: admins.slice(), enforced: enforcedUnknown };
  }
  const yes = { ok: true, reason: "", owners: [], enforced: enforce };
  if (admins.includes(actor)) return yes;
  if (action === "manage") return { ok: false, reason: "manage", owners: admins.slice(), enforced: true };
  if (!ACTION_SET.has(action)) throw new TypeError(`Unknown access action: ${action}`);

  const compiled = compileRules(context?.rules, context?.rulesRevision);
  if (!doc && !to && typeof path === "string" && path) {
    const foldedPath = fold(path);
    const adminsKey = admins.length === 1 ? admins[0] : admins.join(",");
    const memoKey = `${actor}\0${action}\0${enforce ? 1 : 0}\0${prot.id}\0${adminsKey}\0${foldedPath}`;
    const memoHit = compiled.canMemo.get(memoKey);
    if (memoHit) {
      return {
        ok: memoHit.ok,
        reason: memoHit.reason,
        owners: memoHit.owners.length ? memoHit.owners.slice() : [],
        enforced: memoHit.enforced,
      };
    }
    let verdict;
    if (protectedForCompiled(prot, actor, foldedPath)) {
      verdict = { ok: false, reason: "protected", owners: admins.slice(), enforced: true };
    } else {
      const found = effectiveInternal(compiled, foldedPath);
      if (found.owners.includes(actor) || found.editors === null || found.editors.includes("*") || found.editors.includes(actor)) {
        verdict = yes;
      } else {
        verdict = { ok: false, reason: "folder", owners: found.owners.length ? found.owners.slice() : admins.slice(), enforced: enforce };
      }
    }
    if (compiled.canMemo.size >= 4096) compiled.canMemo.clear();
    compiled.canMemo.set(memoKey, verdict);
    return {
      ok: verdict.ok,
      reason: verdict.reason,
      owners: verdict.owners.length ? verdict.owners.slice() : [],
      enforced: verdict.enforced,
    };
  }

  const one = (target, docForTarget) => {
    if (typeof target !== "string" || !target) return yes;
    const foldedTarget = fold(target);
    if (protectedForCompiled(prot, actor, foldedTarget)) return { ok: false, reason: "protected", owners: admins.slice(), enforced: true };
    const found = effectiveInternal(compiled, foldedTarget);
    if (found.owners.includes(actor)) return yes;
    if (docForTarget && (docForTarget.permission === "owner" || docForTarget.permission === "participants")) {
      const allowed = docForTarget.permission === "owner" ? [docForTarget.owner] : [docForTarget.owner, ...(docForTarget.editors || []), ...(docForTarget.assignees || [])];
      if (!allowed.includes(actor)) return { ok: false, reason: "document", owners: docForTarget.owner ? [docForTarget.owner] : admins.slice(), enforced: enforce };
    }
    // A document can add people (on its own path, never transferred to a move/rename destination).
    if (docForTarget && (docForTarget.owner === actor || (docForTarget.editors || []).includes(actor))) return yes;
    if (found.editors === null || found.editors.includes("*") || found.editors.includes(actor)) return yes;
    return { ok: false, reason: "folder", owners: found.owners.length ? found.owners.slice() : admins.slice(), enforced: enforce };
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
