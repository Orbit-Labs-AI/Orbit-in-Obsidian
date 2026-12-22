"use strict";

const { LOGIN_RE: LOGIN } = require("../runtime/login");
const { EDIT_REFUSAL_REASONS, editRefusal } = require("./edit-refusal");

const SCHEMA = 1, MAX_RULES = 200, MAX_BYTES = 65536, MAX_DUTY = 200, MAX_PATH = 512, FOLD_LRU_MAX = 1024;
const ACTIONS = Object.freeze(["edit", "create", "rename", "move", "delete", "manage"]);
const ACTION_SET = new Set(ACTIONS);
const STORE_ROOTS = ["collaboration", "agent/collaboration", ".orbit-collab"];
const FOLD_LRU = new Map(), RULES_CACHE = new WeakMap(), PROTECTION_CACHE = new WeakMap();
let nextProtectionId = 1;
const EMPTY_EFFECTIVE = Object.freeze({ owners: Object.freeze([]), editors: null, duty: "", sources: Object.freeze({ owners: Object.freeze([]), editors: null, duty: null }) });
const EMPTY_COMPILED = Object.freeze({ hasAny: false, folderMap: new Map(), fileMap: new Map(), effectiveMemo: new Map(), canMemo: new Map() });
const EMPTY_PROTECTION = Object.freeze({ id: 0, empty: true, pathsSet: { folders: new Set(), exact: new Set(), empty: true }, staticAllowSet: { folders: new Set(), exact: new Set(), empty: true }, loginTemplates: [] });

function fold(text) {
  const s = typeof text === "string" ? text : String(text);
  let upper = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0x7f) {
      if (s.length > MAX_PATH) return s.normalize("NFC").toLowerCase();
      const hit = FOLD_LRU.get(s);
      if (hit !== undefined) return hit;
      const n = s.normalize("NFC").toLowerCase();
      if (FOLD_LRU.size >= FOLD_LRU_MAX) FOLD_LRU.delete(FOLD_LRU.keys().next().value);
      FOLD_LRU.set(s, n);
      return n;
    }
    if (c >= 0x41 && c <= 0x5a) upper = true;
  }
  return upper ? s.toLowerCase() : s;
}
const loginOf = v => (typeof v === "string" ? fold(v.trim().replace(/^@/, "")) : "");
const sameArray = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]));

function ruleKey(value, privateFolder = "", { folder } = {}) {
  if (typeof value !== "string" || !value || value.length > MAX_PATH || value !== value.trim() || value.startsWith("/") || /[\\\u0000-\u001f]/.test(value)) return "";
  let n = value.normalize("NFC");
  if (folder === true) n = `${n.replace(/\/+$/, "")}/`;
  else if (folder === false) n = n.replace(/\/+$/, "");
  const parts = n.replace(/\/$/, "").split("/");
  if (parts.some(p => !p || p === "." || p === ".." || p.startsWith(".") || p !== p.trim())) return "";
  const folded = fold(n.replace(/\/$/, ""));
  if (STORE_ROOTS.some(r => folded === r || folded.startsWith(`${r}/`)) || (privateFolder && fold(parts[0]) === fold(privateFolder))) return "";
  return n;
}
function loginList(value, { star = false } = {}) {
  if (!Array.isArray(value) || value.length > 100) return null;
  if (star && value.length === 1 && value[0] === "*") return ["*"];
  const logins = value.map(loginOf);
  return logins.every(l => LOGIN.test(l)) ? [...new Set(logins)].sort() : null;
}
function ruleOf(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k => !["owners", "editors", "duty"].includes(k))) return null;
  const owners = raw.owners === undefined ? [] : loginList(raw.owners);
  const editors = raw.editors === undefined ? undefined : loginList(raw.editors, { star: true });
  const duty = raw.duty === undefined ? "" : typeof raw.duty === "string" && raw.duty.length <= MAX_DUTY ? raw.duty.trim() : null;
  return !owners || editors === null || duty === null ? null : { owners, ...(editors ? { editors } : {}), ...(duty ? { duty } : {}) };
}

function parseAccess(text, { privateFolder = "" } = {}) {
  const none = errors => ({ enforce: false, rules: {}, errors });
  if (typeof text !== "string" || !text.trim()) return none([]);
  if (text.length > MAX_BYTES) return none([{ path: "", reason: "size" }]);
  let raw; try { raw = JSON.parse(text); } catch { return none([{ path: "", reason: "json" }]); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.schema !== SCHEMA) return none([{ path: "", reason: "schema" }]);
  if (raw.enforce !== undefined && typeof raw.enforce !== "boolean") return none([{ path: "", reason: "enforce" }]);
  if (raw.rules !== undefined && (!raw.rules || typeof raw.rules !== "object" || Array.isArray(raw.rules))) return none([{ path: "", reason: "rules" }]);
  const entries = Object.entries(raw.rules || {});
  if (entries.length > MAX_RULES) return none([{ path: "", reason: "count" }]);
  const rules = {}, errors = [], seen = new Set();
  for (const [key, value] of entries) {
    const p = ruleKey(key, privateFolder), r = p ? ruleOf(value) : null;
    if (!p || !r || seen.has(fold(p))) { errors.push({ path: key, reason: !p ? "path" : !r ? "rule" : "duplicate" }); continue; }
    seen.add(fold(p)); rules[p] = r;
  }
  return { enforce: raw.enforce === true, rules, errors };
}
function serializeAccess({ enforce = false, rules = {} } = {}) {
  const sorted = {};
  for (const k of Object.keys(rules).sort()) { const r = ruleOf(rules[k]); if (!ruleKey(k) || !r) throw new Error(`Invalid access rule: ${k}`); sorted[k] = r; }
  return `${JSON.stringify({ schema: SCHEMA, enforce: enforce === true, rules: sorted }, null, 2)}\n`;
}
function covers(key, path) { const k = fold(key), p = fold(path); return k.endsWith("/") ? p.startsWith(k) || p === k.slice(0, -1) : p === k; }

function compileRules(rules, revision) {
  if (!rules || typeof rules !== "object") return EMPTY_COMPILED;
  const cached = RULES_CACHE.get(rules);
  if (cached) {
    if (revision !== undefined && cached.revision === revision) return cached;
    if (revision === undefined) {
      const keys = Object.keys(rules);
      const same = keys.length === cached.keys.length && keys.every((k, i) => {
        const r = rules[k], s = cached.snapshots[i];
        return k === cached.keys[i] && r === s.ref && r?.duty === s.duty
          && sameArray(r?.owners, s.owners) && sameArray(r?.editors, s.editors);
      });
      if (same) return cached;
    }
  }
  const keys = Object.keys(rules), folderMap = new Map(), fileMap = new Map();
  const snapshots = keys.map((key, i) => {
    const r = rules[key];
    if (r && typeof r === "object") {
      const f = fold(key), m = f.endsWith("/") ? folderMap : fileMap;
      if (!m.has(f)) m.set(f, []);
      m.get(f).push([key, r, i]);
    }
    return { ref: r, owners: Array.isArray(r?.owners) ? r.owners.slice() : r?.owners, editors: Array.isArray(r?.editors) ? r.editors.slice() : r?.editors, duty: r?.duty };
  });
  const compiled = { hasAny: folderMap.size > 0 || fileMap.size > 0, revision, keys, snapshots, folderMap, fileMap, effectiveMemo: new Map(), canMemo: new Map() };
  RULES_CACHE.set(rules, compiled);
  return compiled;
}

function buildEffective(rows) {
  if (!rows.length) return EMPTY_EFFECTIVE;
  if (rows.length > 1) rows.sort((a, b) => a[0].length - b[0].length || a[2] - b[2]);
  const owners = [], ownerSources = [];
  let editors = null, duty = "", editorSource = null, dutySource = null;
  for (const [key, r] of rows) {
    if (r.owners?.length) { ownerSources.push(key); for (const l of r.owners) if (!owners.includes(l)) owners.push(l); }
    if (Array.isArray(r.editors)) { editors = r.editors.slice(); editorSource = key; }
    if (r.duty) { duty = r.duty; dutySource = key; }
  }
  return { owners, editors, duty, sources: { owners: ownerSources, editors: editorSource, duty: dutySource } };
}
function collectPrefixRows(folderMap, src, extraFolder, extraFile) {
  const rows = [];
  for (let pos = 0, idx; (idx = src.indexOf("/", pos)) >= 0; pos = idx + 1) { const b = folderMap.get(src.slice(0, idx + 1)); if (b) rows.push(...b); }
  if (extraFolder) rows.push(...extraFolder);
  if (extraFile) rows.push(...extraFile);
  return rows;
}
function effectiveInternal(compiled, foldedPath) {
  if (!compiled.hasAny) return EMPTY_EFFECTIVE;
  const sf = compiled.fileMap.size ? compiled.fileMap.get(foldedPath) : undefined;
  const sd = !foldedPath.endsWith("/") && compiled.folderMap.size ? compiled.folderMap.get(`${foldedPath}/`) : undefined;
  if (!sf && !sd) {
    const last = foldedPath.lastIndexOf("/"), dir = last >= 0 ? foldedPath.slice(0, last + 1) : "";
    const cached = compiled.effectiveMemo.get(dir);
    if (cached) return cached;
    const computed = buildEffective(collectPrefixRows(compiled.folderMap, dir, null, null));
    if (compiled.effectiveMemo.size >= 2048) compiled.effectiveMemo.clear();
    compiled.effectiveMemo.set(dir, computed);
    return computed;
  }
  return buildEffective(collectPrefixRows(compiled.folderMap, foldedPath, sd, sf));
}
function effective(rules, path, revision) {
  const f = effectiveInternal(compileRules(rules, revision), fold(path));
  return { owners: f.owners.slice(), editors: f.editors ? f.editors.slice() : null, duty: f.duty, sources: { owners: f.sources.owners.slice(), editors: f.sources.editors, duty: f.sources.duty } };
}
const restricts = (rules, path, revision) => { const { editors } = effectiveInternal(compileRules(rules, revision), fold(path)); return editors !== null && !editors.includes("*"); };

function compileProtectionSet(entries) {
  const folders = new Set(), exact = new Set();
  for (const e of entries) { const t = fold(e); if (t.endsWith("/")) { folders.add(t); exact.add(t.slice(0, -1)); } else exact.add(t); }
  return { folders, exact, empty: !folders.size && !exact.size };
}
function matchesProtectionSet(set, val) {
  if (set.empty) return false;
  if (set.exact.has(val)) return true;
  if (!set.folders.size) return false;
  for (let pos = 0, idx; (idx = val.indexOf("/", pos)) >= 0; pos = idx + 1) if (set.folders.has(val.slice(0, idx + 1))) return true;
  return false;
}
function compileProtection(protection) {
  if (!protection || typeof protection !== "object") return EMPTY_PROTECTION;
  const rawPaths = Array.isArray(protection.paths) ? protection.paths : [], rawAllow = Array.isArray(protection.allow) ? protection.allow : [];
  const cached = PROTECTION_CACHE.get(protection);
  if (cached && sameArray(rawPaths, cached.rawPaths) && sameArray(rawAllow, cached.rawAllow)) return cached;
  const cleanAllow = rawAllow.filter(e => typeof e === "string" && e);
  const pathsSet = compileProtectionSet(rawPaths.filter(e => typeof e === "string" && e));
  const compiled = {
    id: nextProtectionId++, empty: pathsSet.empty, rawPaths: rawPaths.slice(), rawAllow: rawAllow.slice(), pathsSet,
    staticAllowSet: compileProtectionSet(cleanAllow.filter(e => !e.includes("{login}"))),
    loginTemplates: cleanAllow.filter(e => e.includes("{login}")), actorAllowSets: new Map(),
  };
  PROTECTION_CACHE.set(protection, compiled);
  return compiled;
}
function actorAllowSet(prot, actor) {
  if (!actor || !prot.loginTemplates.length) return EMPTY_PROTECTION.staticAllowSet;
  let actorSet = prot.actorAllowSets.get(actor);
  if (!actorSet) {
    actorSet = compileProtectionSet(prot.loginTemplates.map(e => e.replace(/\{login\}/g, actor)));
    if (prot.actorAllowSets.size >= 128) prot.actorAllowSets.clear();
    prot.actorAllowSets.set(actor, actorSet);
  }
  return actorSet;
}
function protectedForCompiled(prot, actor, foldedVal) {
  return !prot.empty && matchesProtectionSet(prot.pathsSet, foldedVal) && !matchesProtectionSet(prot.staticAllowSet, foldedVal)
    && !matchesProtectionSet(actorAllowSet(prot, actor), foldedVal);
}
function protectionPatterns(protection, actor) {
  const prot = compileProtection(protection);
  const names = set => [...set.exact, ...set.folders];
  return { paths: names(prot.pathsSet), allow: [...names(prot.staticAllowSet), ...names(actorAllowSet(prot, actor))] };
}
const protectedFor = (protection, actor, path) => protectedForCompiled(compileProtection(protection), actor, fold(path));

const isVaultPath = p => typeof p === "string" && !/^[a-z]:\/|^\/|\/\/|(?:^|\/)\.\.?(?:\/|$)|[\\\0]/i.test(p);
const pathOnWindows = p => p.replace(/(?<![. ])[. ]+(?=\/|$)/g, "");
function validAccessPath(p) {
  return isVaultPath(p) && p !== "" && pathOnWindows(p) === p && !/^[a-z]:|[\u0000-\u001f\u007f]/i.test(p);
}

function can(context, actor, action, path, { doc = null, to = null } = {}) {
  const verdict = judge(context, actor, action, path, doc, to);
  if (!verdict.ok) return verdict;
  const stored = pathOnWindows(path), storedTo = to && pathOnWindows(to);
  return stored === path && storedTo === to ? verdict : judge(context, actor, action, stored, doc, storedTo);
}

function judge(context, actor, action, path, doc, to) {
  const admins = Array.isArray(context?.admins) ? context.admins : [], enforce = context?.enforce === true;
  if (!isVaultPath(path) || (to !== null && (!to || !isVaultPath(to)))) {
    return { ok: false, reason: "unknown", owners: admins.slice(), enforced: true };
  }
  if (context?.loading === true) return { ok: false, reason: "loading", owners: admins.slice(), enforced: true };
  const prot = compileProtection(context?.protection);
  if (!actor || !LOGIN.test(actor)) {
    const protTarget = (typeof path === "string" && path && protectedForCompiled(prot, "", fold(path))) || (typeof to === "string" && to && protectedForCompiled(prot, "", fold(to)));
    return { ok: false, reason: "unknown", owners: admins.slice(), enforced: enforce || context?.managed === true || action === "manage" || Boolean(protTarget) };
  }
  const yes = { ok: true, reason: "", owners: [], enforced: enforce };
  if (admins.includes(actor)) return yes;
  if (action === "manage") return { ok: false, reason: "manage", owners: admins.slice(), enforced: true };
  if (!ACTION_SET.has(action)) throw new TypeError(`Unknown access action: ${action}`);
  const compiled = compileRules(context?.rules, context?.rulesRevision);
  const deny = (reason, owners, enforced) => ({ ok: false, reason, owners, enforced });
  const checkFolder = fp => {
    if (protectedForCompiled(prot, actor, fp)) return deny("protected", admins.slice(), true);
    const f = effectiveInternal(compiled, fp);
    if (f.owners.includes(actor) || f.editors === null || f.editors.includes("*") || f.editors.includes(actor)) return yes;
    return deny("folder", f.owners.length ? f.owners.slice() : admins.slice(), enforce);
  };
  if (!doc && !to && typeof path === "string" && path) {
    const fp = fold(path), key = `${actor}\0${action}\0${enforce ? 1 : 0}\0${prot.id}\0${admins.join(",")}\0${fp}`;
    let v = compiled.canMemo.get(key);
    if (!v) {
      v = checkFolder(fp);
      if (compiled.canMemo.size >= 4096) compiled.canMemo.clear();
      compiled.canMemo.set(key, v);
    }
    return { ok: v.ok, reason: v.reason, owners: v.owners.length ? v.owners.slice() : [], enforced: v.enforced };
  }
  const one = (target, d) => {
    if (typeof target !== "string" || !target) return yes;
    const ft = fold(target);
    if (!d) return checkFolder(ft);
    if (protectedForCompiled(prot, actor, ft)) return deny("protected", admins.slice(), true);
    const f = effectiveInternal(compiled, ft);
    if (f.owners.includes(actor)) return yes;
    if (d.permission === "owner" || d.permission === "participants") {
      const allowed = d.permission === "owner" ? [d.owner] : [d.owner, ...(d.editors || []), ...(d.assignees || [])];
      if (!allowed.includes(actor)) return deny("document", d.owner ? [d.owner] : admins.slice(), enforce);
    }
    if (d.owner === actor || (d.editors || []).includes(actor)) return yes;
    if (f.editors === null || f.editors.includes("*") || f.editors.includes(actor)) return yes;
    return deny("folder", f.owners.length ? f.owners.slice() : admins.slice(), enforce);
  };
  const first = one(path, doc);
  return first.ok && to ? one(to, null) : first;
}

function renamedKey(key, from, to) {
  const nk = String(key).normalize("NFC"), nf = String(from).normalize("NFC"), nt = String(to).normalize("NFC");
  const k = fold(nk), f = fold(nf);
  if (k === f) return nk.endsWith("/") && !nt.endsWith("/") ? `${nt}/` : nt;
  if (f.endsWith("/") && k.startsWith(f)) {
    const prefix = nt.endsWith("/") ? nt : `${nt}/`;
    return prefix + nk.split("/").slice(f.split("/").length - 1).join("/");
  }
  return null;
}

module.exports = { SCHEMA, ACTIONS, EDIT_REFUSAL_REASONS, parseAccess, serializeAccess, effective, can, validAccessPath, restricts, editRefusal, protectedFor, protectionPatterns, ruleKey, ruleOf, renamedKey, covers };
