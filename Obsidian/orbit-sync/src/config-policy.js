"use strict";

const { within: inFolder } = require("../../orbit-collab-core/vault-paths");
const { trustedGit } = require("../../orbit-core/node/git-binary");

const SCHEMA = 1, SHARED_ROOT = "tools/obsidian", SYNC_FILE = `${SHARED_ROOT}/sync.json`, SHARED_PLUGINS = `${SHARED_ROOT}/plugins`;
const MANAGED_FILES = Object.freeze({ [`${SHARED_ROOT}/sync.json`]: "sync", [`${SHARED_ROOT}/layout.json`]: "layout", [`${SHARED_ROOT}/protection.json`]: "protection", [`${SHARED_ROOT}/access.json`]: "access" });
const DEFAULT_MAINTAINERS = Object.freeze([]);
const CONFIG_FILES = Object.freeze(["app.json", "appearance.json", "community-plugins.json", "core-plugins.json", "types.json"]);
const PLUGIN_BUILD = Object.freeze(["main.js", "manifest.json", "styles.css"]), THEME_FILES = Object.freeze(["theme.css", "manifest.json"]);
const POLICIES = Object.freeze(["shared", "keys", "local"]);
const UNSAFE = new Set(["__proto__", "prototype", "constructor"]);
const BLOCKED_KEYS = new Set(["gitpath", "commitmessagescript", "scriptfolderpath", "storescriptfilesasjavascript"]);
const EXEC_KEY = /^(?:gitpath|commitmessagescript|scriptfolderpath|storescriptfilesasjavascript|(?:shell|custom|hook|commit)?command|scriptpath|execpath|executablepath)$/i;
const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passphrase|credential|cookie|session)/i;
const DEVICE_PATH = /^(?:\/(?:Users|home|private|var|tmp|opt|Volumes)\/|[A-Za-z]:[\\/]|\\\\|~\/)/;
const GITIGNORE_BEGIN = "# BEGIN Orbit Sync: shared Obsidian files (written by Orbit Sync on maintainer devices; edit outside this block)";
const GITIGNORE_END = "# END Orbit Sync";

const samePath = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && inFolder(a, b);
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isGitattributes = p => typeof p === "string" && /(?:^|\/)\.gitattributes$/i.test(p);
const isBlockedKey = p => typeof p === "string" && Boolean(p) && p.split(".").some(s => { const l = s.toLowerCase(); return BLOCKED_KEYS.has(l) || EXEC_KEY.test(l); });
const hasBlockedDefault = (v, d = 0) => d <= 8 && Boolean(v) && typeof v === "object" && (Array.isArray(v) ? v.some(x => hasBlockedDefault(x, d + 1)) : Object.entries(v).some(([k, x]) => isBlockedKey(k) || hasBlockedDefault(x, d + 1)));
const validPath = p => typeof p === "string" && p.length > 0 && p.length <= 200 && p.split(".").every(s => s && !UNSAFE.has(s));
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const writable = p => { const parts = p.split("."); return parts.some(s => UNSAFE.has(s)) ? null : parts; };

function classify(path, configDir = ".obsidian") {
  if (typeof path !== "string" || !path) return null;
  if (isGitattributes(path)) return { kind: "managed", file: "gitattributes" };
  for (const [f, file] of Object.entries(MANAGED_FILES)) if (samePath(path, f)) return { kind: "managed", file };
  if (path.length > SHARED_PLUGINS.length + 1 && inFolder(path, SHARED_PLUGINS)) {
    const n = path.slice(SHARED_PLUGINS.length + 1);
    return /^[^/]+\.json$/.test(n) && PLUGIN_ID.test(n.slice(0, -5)) ? { kind: "managed", file: "plugin", id: n.slice(0, -5) } : null;
  }
  if (!path.startsWith(`${configDir}/`)) return null;
  const parts = path.slice(configDir.length + 1).split("/");
  if (parts.length === 1) return CONFIG_FILES.includes(parts[0]) ? { kind: "config", name: parts[0] } : null;
  if (parts[0] === "plugins" && parts.length === 3 && PLUGIN_ID.test(parts[1]) && PLUGIN_BUILD.includes(parts[2])) return { kind: "build", id: parts[1], name: parts[2] };
  if (parts[0] === "themes" && parts.length === 3 && !parts[1].startsWith(".") && THEME_FILES.includes(parts[2])) return { kind: "theme", name: parts[1] };
  if (parts[0] === "snippets" && parts.length === 2 && !parts[1].startsWith(".") && parts[1].endsWith(".css")) return { kind: "snippet", name: parts[1].slice(0, -4) };
  return null;
}

function validStartup(s) {
  if (!s || typeof s !== "object" || !["right", "left", "tab"].includes(s.place || "tab")) return false;
  if (s.view !== undefined) return typeof s.view === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(s.view) && (s.state === undefined || (s.state && typeof s.state === "object"));
  return typeof s.file === "string" && s.file.length <= 500 && !s.file.startsWith("/") && !s.file.split("/").includes("..");
}

function parseSync(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { return { error: "invalid", detail: e.message }; }
  if (!isObj(raw)) return { error: "invalid", detail: "not an object" };
  if (raw.schema !== SCHEMA) return Number.isInteger(raw.schema) && raw.schema > SCHEMA ? { error: "newer", schema: raw.schema } : { error: "invalid", detail: "schema" };
  const maintainers = raw.maintainers === undefined ? [...DEFAULT_MAINTAINERS]
    : Array.isArray(raw.maintainers) && raw.maintainers.every(l => typeof l === "string" && /^[a-z0-9-]{1,39}$/i.test(l)) ? raw.maintainers.map(l => l.toLowerCase()) : null;
  if (!maintainers) return { error: "invalid", detail: "maintainers" };
  const plugins = {};
  for (const [id, e] of Object.entries(raw.plugins || {})) {
    if (!PLUGIN_ID.test(id) || !e || typeof e !== "object") return { error: "invalid", detail: `plugins.${id}` };
    const pol = e.policy, keys = pol === "keys" ? e.keys : undefined, local = e.local || [], defaults = e.defaults === undefined ? {} : e.defaults;
    if (!POLICIES.includes(pol)) return { error: "invalid", detail: `plugins.${id}.policy` };
    if (pol === "keys" && (!Array.isArray(keys) || !keys.every(validPath) || keys.some(isBlockedKey))) return { error: "invalid", detail: `plugins.${id}.keys` };
    if (!Array.isArray(local) || !local.every(validPath)) return { error: "invalid", detail: `plugins.${id}.local` };
    if (!isObj(defaults) || Object.keys(defaults).some(k => UNSAFE.has(k)) || hasBlockedDefault(defaults)) return { error: "invalid", detail: `plugins.${id}.defaults` };
    plugins[id] = Object.freeze({ policy: pol, keys: keys ? [...keys] : undefined, local: [...local], defaults });
  }
  return { schema: SCHEMA, maintainers, plugins, startup: Array.isArray(raw.startup) ? raw.startup.filter(validStartup) : [] };
}

const policyOf = (sync, id) => sync?.plugins?.[id] || { policy: "local", local: [], defaults: {} };
const getPath = (o, p) => p.split(".").reduce((v, k) => (v && typeof v === "object" && Object.hasOwn(v, k) ? v[k] : undefined), o);
function setPath(o, p, v) {
  const parts = writable(p);
  if (!parts) return;
  const tgt = parts.slice(0, -1).reduce((n, k) => (isObj(n[k]) ? n[k] : (n[k] = {})), o);
  tgt[parts.at(-1)] = v;
}
function deletePath(o, p) {
  const parts = writable(p);
  if (!parts) return;
  const tgt = parts.slice(0, -1).reduce((n, k) => (n && typeof n === "object" ? n[k] : undefined), o);
  if (tgt && typeof tgt === "object") delete tgt[parts.at(-1)];
}

function stripBlocked(v) {
  if (!isObj(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (!UNSAFE.has(k) && !isBlockedKey(k)) out[k] = stripBlocked(x);
  return out;
}

function project(data, entry) {
  const out = {};
  if (!isObj(data) || entry.policy === "local") return out;
  const roots = (entry.policy === "keys" ? entry.keys : Object.keys(data).filter(k => !UNSAFE.has(k))).filter(p => !isBlockedKey(p));
  for (const p of roots) { const v = getPath(data, p); if (v !== undefined) setPath(out, p, stripBlocked(clone(v))); }
  for (const p of entry.local) deletePath(out, p);
  return out;
}

function merge(local, shared, entry) {
  const base = isObj(local) ? clone(local) : {};
  const finish = () => { for (const [k, v] of Object.entries(entry.defaults || {})) if (!isBlockedKey(k) && !Object.hasOwn(base, k)) base[k] = stripBlocked(clone(v)); return base; };
  if (entry.policy === "local") return finish();
  const vals = project(shared, entry), roots = entry.policy === "keys" ? entry.keys.filter(p => getPath(vals, p) !== undefined) : Object.keys(vals);
  for (const root of roots) {
    const next = clone(getPath(vals, root));
    for (const p of entry.local.filter(p => p.startsWith(`${root}.`))) {
      const inner = p.slice(root.length + 1), kept = getPath(local, p);
      if (isObj(next)) { if (kept === undefined) deletePath(next, inner); else setPath(next, inner, clone(kept)); }
    }
    setPath(base, root, next);
  }
  return finish();
}

function threeWay(base, local, remote, preferLocal) {
  if (!preferLocal || !base) return clone(remote);
  const out = {};
  for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    const v = same(local[k], base?.[k]) ? remote[k] : local[k];
    if (v !== undefined) out[k] = clone(v);
  }
  return out;
}

const stable = v => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : isObj(v) ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));
const same = (a, b) => stable(a) === stable(b);
const formatJson = (v, nl = true) => `${JSON.stringify(v, null, 2)}${nl ? "\n" : ""}`;
const secretVal = x => (typeof x === "string" ? x !== "" && !/^\d+(?:\.\d+)?$/.test(x) : x !== null && typeof x === "object" ? JSON.stringify(x) !== "{}" && JSON.stringify(x) !== "[]" : false);

function scrub(proj) {
  const removed = [];
  const walk = (v, pre) => {
    if (Array.isArray(v)) {
      const out = [];
      v.forEach((x, i) => { const p = `${pre}[${i}]`; if (typeof x === "string" && DEVICE_PATH.test(x)) removed.push(p); else out.push(walk(x, p)); });
      return out;
    }
    if (isObj(v)) {
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        const p = pre ? `${pre}.${k}` : k;
        if (isBlockedKey(k) || (SECRET_KEY.test(k) && secretVal(x)) || (typeof x === "string" && DEVICE_PATH.test(x))) { removed.push(p); continue; }
        out[k] = walk(x, p);
      }
      return out;
    }
    return v;
  };
  const value = walk(proj, "");
  return { value: removed.length ? value : proj, removed };
}

function filterPaths(entries, { configDir = ".obsidian", maintainer, enabled = null, untracked = null, self = "orbit-sync", holdRevert = null, hold = null } = {}) {
  const stage = [], revert = [], held = [];
  for (const e of entries || []) {
    const p = typeof e === "string" ? e : e?.path;
    if (typeof p !== "string") continue;
    if (hold?.has?.(p)) { held.push(p); continue; }
    const st = typeof e === "object" && e ? String(e.status ?? `${e.x ?? ""}${e.y ?? ""}`) : "";
    const isUntracked = st === "??" || (typeof e === "object" && e?.untracked === true) || Boolean(untracked?.has?.(p));
    const kind = classify(p, configDir);
    if (!kind) { (p.startsWith(`${configDir}/`) ? held : stage).push(p); continue; }
    if (maintainer) {
      const del = typeof e === "object" && e && (e.x === "D" || e.y === "D" || /D/.test(st));
      (kind.kind === "build" && kind.id !== self && enabled && !enabled.has(kind.id) && !(del && !isUntracked) ? held : stage).push(p);
    } else if (kind.kind === "config" && kind.name === "types.json") stage.push(p);
    else if (holdRevert?.has?.(p) || (isUntracked && kind.file !== "gitattributes")) held.push(p);
    else revert.push(p);
  }
  return { stage, revert, held };
}

function compareVersions(a, b) {
  const pa = String(a || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0), pb = String(b || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

const ignoreName = n => String(n).replace(/[\\*?[\]!#]/g, c => `\\${c}`).replace(/ +$/, m => "\\ ".repeat(m.length));
function gitignoreBlock({ configDir = ".obsidian", plugins = [], theme = "", snippets = [] }) {
  const d = configDir, ls = [GITIGNORE_BEGIN, `${d}/*`, ...[...CONFIG_FILES].sort().map(n => `!${d}/${n}`)];
  const ids = [...new Set(plugins)].filter(id => typeof id === "string" && PLUGIN_ID.test(id)).sort();
  if (ids.length) ls.push(`!${d}/plugins/`, `${d}/plugins/*`);
  for (const id of ids) ls.push(`!${d}/plugins/${id}/`, `${d}/plugins/${id}/*`, ...PLUGIN_BUILD.map(f => `!${d}/plugins/${id}/${f}`));
  if (typeof theme === "string" && theme && !theme.startsWith(".") && !/[/\n]/.test(theme)) {
    const n = ignoreName(theme);
    ls.push(`!${d}/themes/`, `${d}/themes/*`, `${d}/themes/*/*`, `!${d}/themes/${n}/`, `${d}/themes/${n}/*`, ...THEME_FILES.map(f => `!${d}/themes/${n}/${f}`));
  }
  const names = [...new Set(snippets)].filter(n => typeof n === "string" && n && !n.startsWith(".") && !/[/\n]/.test(n)).sort();
  if (names.length) ls.push(`!${d}/snippets/`, `${d}/snippets/*`, ...names.map(n => `!${d}/snippets/${ignoreName(n)}.css`));
  ls.push(GITIGNORE_END);
  return ls.join("\n");
}

function splitGitignore(text, configDir = ".obsidian") {
  const v = String(text || ""), start = v.indexOf(GITIGNORE_BEGIN);
  if (start < 0) return { before: v, block: "", after: "" };
  const endAt = v.indexOf(GITIGNORE_END, start), nextBegin = v.indexOf(GITIGNORE_BEGIN, start + GITIGNORE_BEGIN.length);
  if (endAt >= 0 && (nextBegin < 0 || endAt < nextBegin)) {
    const end = endAt + GITIGNORE_END.length;
    return { before: v.slice(0, start), block: v.slice(start, end), after: v.slice(end) };
  }
  let end = v.indexOf("\n", start);
  end = end < 0 ? v.length : end;
  for (;;) {
    const next = v.indexOf("\n", end + 1), line = v.slice(end + 1, next < 0 ? v.length : next);
    if (end >= v.length || !(line.startsWith(`${configDir}/`) || line.startsWith(`!${configDir}/`))) break;
    end = next < 0 ? v.length : next;
  }
  return { before: v.slice(0, start), block: v.slice(start, end), after: v.slice(end) };
}

function withGitignoreBlock(text, block, configDir = ".obsidian") {
  const p = splitGitignore(text, configDir);
  if (p.block) {
    let after = p.after;
    for (let m = splitGitignore(after, configDir); m.block; m = splitGitignore(after, configDir)) after = m.before.replace(/\n+$/, "\n") + m.after.replace(/^\n/, "");
    return `${p.before}${block}${after}`;
  }
  const base = p.before.replace(/\n*$/, "");
  return `${base}${base ? "\n\n" : ""}${block}\n`;
}

function resolveStartup(steps, values) {
  const deep = v => (typeof v === "string" ? v.replace(/\{(login|alias)\}/g, (_, k) => values[k] ?? "\u0000")
    : Array.isArray(v) ? v.map(deep) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);
  return steps.map(deep).filter(s => !JSON.stringify(s).includes("\\u0000"));
}

const snippetsOf = v => (Array.isArray(v?.enabledCssSnippets) ? v.enabledCssSnippets.filter(n => typeof n === "string") : []);
function normalizeAppearance(v) {
  if (!isObj(v)) return null;
  const names = l => (Array.isArray(l) ? [...new Set(l.filter(n => typeof n === "string" && n))] : []);
  const set = isObj(v.set) ? Object.fromEntries(Object.entries(v.set).filter(([k]) => !UNSAFE.has(k) && k !== "enabledCssSnippets").map(([k, x]) => [k, clone(x)])) : {};
  const out = { added: names(v.added), removed: names(v.removed), set, unset: names(v.unset).filter(k => !UNSAFE.has(k) && k !== "enabledCssSnippets" && !(k in set)) };
  return out.added.length || out.removed.length || Object.keys(out.set).length || out.unset.length ? out : null;
}
function appearanceOverrides(mine, team) {
  if (!isObj(mine) || !isObj(team)) return null;
  const on = snippetsOf(mine), teamOn = snippetsOf(team), set = {}, unset = [];
  for (const k of new Set([...Object.keys(mine), ...Object.keys(team)])) {
    if (k === "enabledCssSnippets" || UNSAFE.has(k)) continue;
    if (Object.hasOwn(mine, k)) { if (!same(mine[k], team[k])) set[k] = clone(mine[k]); } else unset.push(k);
  }
  return normalizeAppearance({ added: on.filter(n => !teamOn.includes(n)), removed: teamOn.filter(n => !on.includes(n)), set, unset });
}
function applyAppearance(team, overrides) {
  const out = isObj(team) ? clone(team) : {}, v = normalizeAppearance(overrides);
  if (!v) return out;
  for (const k of v.unset) delete out[k];
  for (const [k, x] of Object.entries(v.set)) out[k] = clone(x);
  if (v.added.length || v.removed.length) {
    const teamOn = snippetsOf(team);
    out.enabledCssSnippets = [...teamOn.filter(n => !v.removed.includes(n)), ...v.added.filter(n => !teamOn.includes(n))];
  }
  return out;
}

module.exports = { appearanceOverrides, normalizeAppearance, applyAppearance, SYNC_FILE, samePath, DEFAULT_MAINTAINERS, PLUGIN_BUILD, trustedGit, isGitattributes, gitignoreBlock, splitGitignore, withGitignoreBlock, classify, parseSync, policyOf, project, merge, threeWay, stable, same, formatJson, scrub, filterPaths, compareVersions, resolveStartup };
