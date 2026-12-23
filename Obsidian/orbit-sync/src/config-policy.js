"use strict";

const { AGENT_FOLDERS, TEAM_CONFIG, within: inFolder } = require("../../orbit-collab-core/vault-paths");
const { trustedGit } = require("../../orbit-core/node/git-binary");
const { isObj, UNSAFE } = require("./git");

const SCHEMA = 1, SHARED_ROOT = `${AGENT_FOLDERS.tools[0].toLowerCase()}/${TEAM_CONFIG}`;
const SYNC_FILE = `${SHARED_ROOT}/sync.json`, SHARED_PLUGINS = `${SHARED_ROOT}/plugins`;
const MANAGED_FILES = Object.freeze({
  sync: "sync.json", layout: "layout.json", protection: "protection.json", access: "access.json",
  projects: "projects.json", registries: "registries.json",
});
const DEFAULT_MAINTAINERS = Object.freeze([]);
const CONFIG_FILES = Object.freeze(["app.json", "appearance.json", "community-plugins.json", "core-plugins.json", "types.json"]);
const PLUGIN_BUILD = Object.freeze(["main.js", "manifest.json", "styles.css"]), THEME_FILES = Object.freeze(["theme.css", "manifest.json"]);
const POLICIES = Object.freeze(["shared", "keys", "local"]);
const EXEC_KEY = /^(?:gitpath|commitmessagescript|scriptfolderpath|storescriptfilesasjavascript|(?:shell|custom|hook|commit)?command|scriptpath|execpath|executablepath)$/i;
const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passphrase|credential|cookie|session)/i;
const DEVICE_PATH = /^(?:\/(?:Users|home|private|var|tmp|opt|Volumes)\/|[A-Za-z]:[\\/]|\\\\|~\/)/;
const GITIGNORE_BEGIN = "# BEGIN Orbit Sync: shared Obsidian files (written by Orbit Sync on maintainer devices; edit outside this block)";
const GITIGNORE_END = "# END Orbit Sync";

const samePath = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && inFolder(a, b);
const isGitattributes = p => typeof p === "string" && /(?:^|\/)\.gitattributes$/i.test(p);
const isBlockedKey = p => typeof p === "string" && Boolean(p) && p.split(".").some(s => EXEC_KEY.test(s));
const hasBlockedDefault = (v, d = 0) => d <= 8 && Boolean(v) && typeof v === "object"
  && (Array.isArray(v) ? v.some(x => hasBlockedDefault(x, d + 1)) : Object.entries(v).some(([k, x]) => isBlockedKey(k) || hasBlockedDefault(x, d + 1)));
const validPath = p => typeof p === "string" && p.length > 0 && p.length <= 200 && p.split(".").every(s => s && !UNSAFE.has(s));
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const fail = detail => ({ error: "invalid", detail });

function classify(path, configDir = ".obsidian") {
  if (typeof path !== "string" || !path) return null;
  if (isGitattributes(path)) return { kind: "managed", file: "gitattributes" };
  for (const [file, name] of Object.entries(MANAGED_FILES)) if (samePath(path, `${SHARED_ROOT}/${name}`)) return { kind: "managed", file };
  if (path.length > SHARED_PLUGINS.length + 1 && inFolder(path, SHARED_PLUGINS)) {
    const n = path.slice(SHARED_PLUGINS.length + 1);
    return /^[^/]+\.json$/.test(n) && PLUGIN_ID.test(n.slice(0, -5)) ? { kind: "managed", file: "plugin", id: n.slice(0, -5) } : null;
  }
  if (!path.startsWith(`${configDir}/`)) return null;
  const [a, b, c, extra] = path.slice(configDir.length + 1).split("/");
  if (b === undefined) return CONFIG_FILES.includes(a) ? { kind: "config", name: a } : null;
  if (a === "plugins" && c !== undefined && extra === undefined && PLUGIN_ID.test(b) && PLUGIN_BUILD.includes(c)) return { kind: "build", id: b, name: c };
  if (a === "themes" && c !== undefined && extra === undefined && !b.startsWith(".") && THEME_FILES.includes(c)) return { kind: "theme", name: b };
  if (a === "snippets" && c === undefined && !b.startsWith(".") && b.endsWith(".css")) return { kind: "snippet", name: b.slice(0, -4) };
  return null;
}

function validStartup(s) {
  if (!s || typeof s !== "object" || !["right", "left", "tab"].includes(s.place || "tab")) return false;
  if (s.view !== undefined) return typeof s.view === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(s.view) && (s.state === undefined || (s.state && typeof s.state === "object"));
  return typeof s.file === "string" && s.file.length <= 500 && !s.file.startsWith("/") && !s.file.split("/").includes("..");
}

function parseSync(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { return fail(e.message); }
  if (!isObj(raw)) return fail("not an object");
  if (raw.schema !== SCHEMA) return Number.isInteger(raw.schema) && raw.schema > SCHEMA ? { error: "newer", schema: raw.schema } : fail("schema");
  const maintainers = raw.maintainers === undefined ? [...DEFAULT_MAINTAINERS]
    : Array.isArray(raw.maintainers) && raw.maintainers.every(l => typeof l === "string" && /^[a-z0-9-]{1,39}$/i.test(l))
      ? raw.maintainers.map(l => l.toLowerCase()) : null;
  if (!maintainers) return fail("maintainers");
  const plugins = {};
  for (const [id, e] of Object.entries(raw.plugins || {})) {
    if (!PLUGIN_ID.test(id) || !e || typeof e !== "object") return fail(`plugins.${id}`);
    const pol = e.policy, keys = pol === "keys" ? e.keys : undefined, local = e.local || [], defaults = e.defaults === undefined ? {} : e.defaults;
    if (!POLICIES.includes(pol)) return fail(`plugins.${id}.policy`);
    if (pol === "keys" && (!Array.isArray(keys) || !keys.every(validPath) || keys.some(isBlockedKey))) return fail(`plugins.${id}.keys`);
    if (!Array.isArray(local) || !local.every(validPath)) return fail(`plugins.${id}.local`);
    if (!isObj(defaults) || Object.keys(defaults).some(k => UNSAFE.has(k)) || hasBlockedDefault(defaults)) return fail(`plugins.${id}.defaults`);
    plugins[id] = Object.freeze({ policy: pol, keys: keys ? [...keys] : undefined, local: [...local], defaults });
  }
  return { schema: SCHEMA, maintainers, plugins, startup: Array.isArray(raw.startup) ? raw.startup.filter(validStartup) : [] };
}

const policyOf = (sync, id) => sync?.plugins?.[id] || { policy: "local", local: [], defaults: {} };
const getPath = (o, p) => p.split(".").reduce((v, k) => (v && typeof v === "object" && Object.hasOwn(v, k) ? v[k] : undefined), o);
function setPath(o, p, v) {
  const parts = p.split(".");
  if (parts.some(s => UNSAFE.has(s))) return;
  const tgt = parts.slice(0, -1).reduce((n, k) => (isObj(n[k]) ? n[k] : (n[k] = {})), o);
  tgt[parts.at(-1)] = v;
}
function deletePath(o, p) {
  const parts = p.split("."), parents = [];
  for (const k of parts) {
    if (!o || typeof o !== "object" || !Object.hasOwn(o, k)) return;
    parents.push([o, k]);
    o = o[k];
  }
  for (const [parent, k] of parents.reverse()) {
    delete parent[k];
    if (!isObj(parent) || Object.keys(parent).length) break;
  }
}

function stripBlocked(v) {
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => !UNSAFE.has(k) && !isBlockedKey(k)).map(([k, x]) => [k, stripBlocked(x)]));
}

function project(data, entry) {
  if (!isObj(data) || entry.policy === "local") return {};
  const out = entry.policy === "shared" ? stripBlocked(clone(data)) : {};
  if (entry.policy === "keys") for (const p of entry.keys) {
    const v = getPath(data, p);
    if (v !== undefined && !isBlockedKey(p)) setPath(out, p, stripBlocked(clone(v)));
  }
  for (const p of entry.local) { delete out[p]; deletePath(out, p); }
  return out;
}

const own = (o, k) => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined);
const fields = (a, b) => new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);

function applyShared(target, previous, next) {
  for (const k of fields(previous, next)) {
    const old = own(previous, k), value = own(next, k), current = own(target, k);
    const shareable = current === undefined || same(current, old) ? { [k]: current } : scrub({ [k]: current }).value;
    if (!Object.hasOwn(shareable, k) && !(isObj(current) && isObj(old))) continue;
    const mixed = shareable[k] !== current;
    if (isObj(value) || (value === undefined && isObj(old) && isObj(current))) {
      const child = isObj(current) ? current : {};
      applyShared(child, isObj(old) ? old : {}, value);
      if (value !== undefined || Object.keys(child).length) { target[k] = child; continue; }
    } else if (mixed && Array.isArray(current) && (value === undefined || Array.isArray(value))) {
      const list = keepOwnEntries(current, value || []);
      if (value !== undefined || list.length) { target[k] = list; continue; }
    } else if (value !== undefined) { target[k] = value; continue; }
    else if (mixed) continue;
    delete target[k];
  }
}

const nameOf = v => (isObj(v) ? v.id ?? v.name : undefined);
const alike = (a, b) => (isObj(a) ? isObj(b) : Array.isArray(a) && Array.isArray(b)) && Object.keys(a).some(k => Object.hasOwn(b, k) && same(a[k], b[k]));

function onDevice(entry, value) {
  if (!entry.mixed) return value;
  const kept = { entry: clone(entry.mine) };
  applyShared(kept, { entry: entry.shared }, { entry: value });
  return kept.entry;
}
const fits = (entry, value) => same(onDevice(entry, value), entry.mine);
const sameName = (entry, value) => nameOf(value) !== undefined && nameOf(value) === nameOf(entry.shared);

function pairEntries(listed, team) {
  const pairs = new Map(), free = new Set(team.keys()), equal = new Map(), inPlace = listed.length === team.length;
  const pair = (e, i) => { if (free.delete(i)) { e.at = i; pairs.set(i, e); } };
  const open = () => listed.filter(e => e.mixed && e.at < 0);
  if (inPlace) listed.forEach((e, i) => { if (fits(e, team[i])) pair(e, i); });
  for (const i of free) {
    const key = stable(team[i]);
    if (equal.has(key)) equal.get(key).push(i); else equal.set(key, [i]);
  }
  for (const e of listed) if (e.at < 0) pair(e, equal.get(stable(e.shared))?.shift());
  for (const test of [sameName, fits]) for (const e of open()) pair(e, team.findIndex((x, i) => free.has(i) && test(e, x)));
  if (inPlace) for (const e of open()) {
    const i = listed.indexOf(e);
    if (nameOf(e.shared) === undefined && nameOf(team[i]) === undefined && alike(e.shared, team[i])) pair(e, i);
  }
  return pairs;
}

const entriesOf = list => list.map(mine => {
  const { value, removed } = scrub([mine]);
  return { mine, shared: value[0], alone: !value.length, mixed: removed.length > 0, at: -1 };
});

function keepOwnEntries(here, team) {
  const entries = entriesOf(here), pairs = pairEntries(entries.filter(e => !e.alone), team), slots = Array.from({ length: team.length + 1 }, () => []);
  let slot = 0;
  for (const e of entries) {
    if (e.alone) slots[slot].push(e.mine);
    else slot = e.at >= 0 ? e.at + 1 : slot || team.length;
  }
  return [...slots[0], ...team.flatMap((x, i) => [pairs.has(i) ? onDevice(pairs.get(i), x) : x, ...slots[i + 1]])];
}

function keepTeamFields(here, team) {
  if (Array.isArray(here) && Array.isArray(team)) {
    const entries = entriesOf(here);
    if (!entries.some(e => e.mixed)) return here;
    pairEntries(entries.filter(e => !e.alone), team);
    return entries.map(e => (e.mixed && e.at >= 0 ? keepTeamFields(e.mine, team[e.at]) : e.mine));
  }
  if (!isObj(here) || !isObj(team)) return here;
  return Object.fromEntries(Object.entries(here).map(([k, x]) => {
    if (!Object.hasOwn(team, k)) return [k, x];
    return [k, Object.hasOwn(scrub({ [k]: x }).value, k) ? keepTeamFields(x, team[k]) : team[k]];
  }));
}

function merge(local, shared, entry, previous) {
  const base = isObj(local) ? clone(local) : {};
  applyShared(base, project(previous, entry), project(shared, entry));
  for (const [k, v] of Object.entries(entry.defaults || {})) if (!isBlockedKey(k) && !Object.hasOwn(base, k)) base[k] = stripBlocked(clone(v));
  return base;
}

function changedHere(k, here, before) {
  if (here === undefined || here === before) return here !== before;
  const shareable = scrub({ [k]: here }).value, kept = { [k]: clone(here) };
  if (!Object.hasOwn(shareable, k)) return false;
  applyShared(kept, shareable, before === undefined ? {} : { [k]: before });
  return !same(kept, { [k]: here });
}

function threeWay(base, local, remote) {
  if (!base) return clone(remote);
  const out = {};
  for (const k of fields(local, remote)) {
    const before = own(base, k), here = own(local, k), there = own(remote, k);
    if (isObj(here) && isObj(there) && (before === undefined || isObj(before))) out[k] = threeWay(before || {}, here, there);
    else {
      const v = changedHere(k, here, before) ? keepTeamFields(here, there) : there;
      if (v !== undefined) out[k] = clone(v);
    }
  }
  return out;
}

const stable = v => (
  Array.isArray(v) ? `[${v.map(stable).join(",")}]`
    : isObj(v) ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v ?? null)
);
const same = (a, b) => stable(a) === stable(b);
const formatJson = (v, nl = true) => `${JSON.stringify(v, null, 2)}${nl ? "\n" : ""}`;
const secretVal = x => (
  typeof x === "string" ? x !== "" && !/^\d+(?:\.\d+)?$/.test(x)
    : x !== null && typeof x === "object" && JSON.stringify(x) !== "{}" && JSON.stringify(x) !== "[]"
);

function scrub(proj) {
  const removed = [];
  const walk = (v, pre) => {
    if (Array.isArray(v)) {
      const out = [];
      v.forEach((x, i) => {
        const p = `${pre}[${i}]`;
        if (typeof x === "string" && DEVICE_PATH.test(x)) removed.push(p);
        else out.push(walk(x, p));
      });
      return out;
    }
    if (!isObj(v)) return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const p = pre ? `${pre}.${k}` : k;
      if (isBlockedKey(k) || (SECRET_KEY.test(k) && secretVal(x)) || (typeof x === "string" && DEVICE_PATH.test(x))) removed.push(p);
      else out[k] = walk(x, p);
    }
    return out;
  };
  const value = walk(proj, "");
  return { value: removed.length ? value : proj, removed };
}

function filterPaths(entries, { configDir = ".obsidian", maintainer, enabled = null, untracked = null, self = "orbit-sync", hold = null } = {}) {
  const stage = [], revert = [], held = [];
  for (const e of entries || []) {
    const p = typeof e === "string" ? e : e?.path;
    if (typeof p !== "string") continue;
    if (hold?.has?.(p)) { held.push(p); continue; }
    const obj = typeof e === "object" && e, st = obj ? String(e.status ?? `${e.x ?? ""}${e.y ?? ""}`) : "";
    const isUntracked = st === "??" || (obj && e.untracked === true) || Boolean(untracked?.has?.(p));
    const kind = classify(p, configDir);
    if (!kind) { (p.startsWith(`${configDir}/`) ? held : stage).push(p); continue; }
    if (maintainer) {
      const del = obj && (e.x === "D" || e.y === "D" || /D/.test(st));
      (kind.kind === "build" && kind.id !== self && enabled && !enabled.has(kind.id) && !(del && !isUntracked) ? held : stage).push(p);
    } else if (kind.kind === "config" && kind.name === "types.json") stage.push(p);
    else if (isUntracked && kind.file !== "gitattributes") held.push(p);
    else revert.push(p);
  }
  return { stage, revert, held };
}

function compareVersions(a, b) {
  const pa = String(a || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0);
  const pb = String(b || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

const ignoreName = n => String(n).replace(/[\\*?[\]!#]/g, c => `\\${c}`).replace(/ +$/, m => "\\ ".repeat(m.length));
const safeName = n => typeof n === "string" && n && !n.startsWith(".") && !/[/\n]/.test(n);

function gitignoreBlock({ configDir = ".obsidian", plugins = [], theme = "", snippets = [] }) {
  const d = configDir, ls = [GITIGNORE_BEGIN, `${d}/*`, ...[...CONFIG_FILES].sort().map(n => `!${d}/${n}`)];
  const ids = [...new Set(plugins)].filter(id => typeof id === "string" && PLUGIN_ID.test(id)).sort();
  if (ids.length) ls.push(`!${d}/plugins/`, `${d}/plugins/*`);
  for (const id of ids) ls.push(`!${d}/plugins/${id}/`, `${d}/plugins/${id}/*`, ...PLUGIN_BUILD.map(f => `!${d}/plugins/${id}/${f}`));
  if (safeName(theme)) {
    const n = ignoreName(theme);
    ls.push(`!${d}/themes/`, `${d}/themes/*`, `${d}/themes/*/*`, `!${d}/themes/${n}/`, `${d}/themes/${n}/*`, ...THEME_FILES.map(f => `!${d}/themes/${n}/${f}`));
  }
  const names = [...new Set(snippets)].filter(safeName).sort();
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
    for (let m = splitGitignore(after, configDir); m.block; m = splitGitignore(after, configDir)) {
      after = m.before.replace(/\n+$/, "\n") + m.after.replace(/^\n/, "");
    }
    return `${p.before}${block}${after}`;
  }
  const base = p.before.replace(/\n*$/, "");
  return `${base}${base ? "\n\n" : ""}${block}\n`;
}

function resolveStartup(steps, values) {
  const deep = v => (
    typeof v === "string" ? v.replace(/\{(login|alias)\}/g, (_, k) => values[k] ?? "\u0000")
      : Array.isArray(v) ? v.map(deep)
        : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v
  );
  return steps.map(deep).filter(s => !JSON.stringify(s).includes("\\u0000"));
}

const snippetsOf = v => (Array.isArray(v?.enabledCssSnippets) ? v.enabledCssSnippets.filter(n => typeof n === "string") : []);
const appKey = k => !UNSAFE.has(k) && k !== "enabledCssSnippets";

function normalizeAppearance(v) {
  if (!isObj(v)) return null;
  const names = l => (Array.isArray(l) ? [...new Set(l.filter(n => typeof n === "string" && n))] : []);
  const set = isObj(v.set) ? Object.fromEntries(Object.entries(v.set).filter(([k]) => appKey(k)).map(([k, x]) => [k, clone(x)])) : {};
  const out = { added: names(v.added), removed: names(v.removed), set, unset: names(v.unset).filter(k => appKey(k) && !(k in set)) };
  return out.added.length || out.removed.length || Object.keys(out.set).length || out.unset.length ? out : null;
}

function appearanceOverrides(mine, team) {
  if (!isObj(mine) || !isObj(team)) return null;
  const on = snippetsOf(mine), teamOn = snippetsOf(team), set = {}, unset = [];
  for (const k of new Set([...Object.keys(mine), ...Object.keys(team)])) {
    if (!appKey(k)) continue;
    if (Object.hasOwn(mine, k)) { if (!same(mine[k], team[k])) set[k] = clone(mine[k]); }
    else unset.push(k);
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

module.exports = {
  appearanceOverrides, normalizeAppearance, applyAppearance, SYNC_FILE, samePath,
  DEFAULT_MAINTAINERS, PLUGIN_BUILD, trustedGit, isGitattributes, gitignoreBlock,
  splitGitignore, withGitignoreBlock, classify, parseSync, policyOf, project, merge,
  threeWay, stable, same, formatJson, scrub, filterPaths, compareVersions, resolveStartup,
};
