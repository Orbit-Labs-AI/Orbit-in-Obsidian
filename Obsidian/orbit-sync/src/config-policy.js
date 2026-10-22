"use strict";

// Pure rules of the shared Obsidian configuration: which repository paths are team configuration, what `sync.json`
// says, and how a plugin's shared settings merge into its device-local data.json. No Obsidian imports, so a Node script
// can check them.

const SCHEMA = 1;
const SHARED_ROOT = "tools/obsidian";
const SYNC_FILE = `${SHARED_ROOT}/sync.json`;
const SHARED_PLUGINS = `${SHARED_ROOT}/plugins`;
const DEFAULT_MAINTAINERS = Object.freeze(["yhyfhgs"]);
// Files Obsidian reads at startup that hold team configuration. bookmarks.json (personal), graph.json and
// workspace*.json (view state that changes with every click) stay on the device.
const CONFIG_FILES = Object.freeze(["app.json", "appearance.json", "core-plugins.json", "community-plugins.json", "hotkeys.json", "types.json",
  "daily-notes.json", "page-preview.json", "canvas.json", "backlink.json", "switcher.json", "note-composer.json"]);
const PLUGIN_BUILD = Object.freeze(["main.js", "manifest.json", "styles.css"]);
const THEME_FILES = Object.freeze(["theme.css", "manifest.json"]);
const POLICIES = Object.freeze(["shared", "keys", "local"]);
const UNSAFE_SEGMENT = new Set(["__proto__", "prototype", "constructor"]);
const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

// Classifies one repository-relative path. kind: "config" (an Obsidian file), "build" (a plugin's main.js, manifest.json
// or styles.css; id names the plugin folder), "theme", "snippet", "managed" (sync.json and the shared plugin settings),
// or null for everything else.
function classify(path, configDir = ".obsidian") {
  if (typeof path !== "string" || !path) return null;
  if (path === SYNC_FILE) return { kind: "managed", file: "sync" };
  if (path.startsWith(`${SHARED_PLUGINS}/`)) {
    const name = path.slice(SHARED_PLUGINS.length + 1);
    return /^[^/]+\.json$/.test(name) && PLUGIN_ID.test(name.slice(0, -5)) ? { kind: "managed", file: "plugin", id: name.slice(0, -5) } : null;
  }
  if (!path.startsWith(`${configDir}/`)) return null;
  const parts = path.slice(configDir.length + 1).split("/");
  if (parts.length === 1) return CONFIG_FILES.includes(parts[0]) ? { kind: "config", name: parts[0] } : null;
  if (parts[0] === "plugins" && parts.length === 3 && PLUGIN_ID.test(parts[1]) && PLUGIN_BUILD.includes(parts[2])) return { kind: "build", id: parts[1], name: parts[2] };
  if (parts[0] === "themes" && parts.length === 3 && !parts[1].startsWith(".") && THEME_FILES.includes(parts[2])) return { kind: "theme", name: parts[1] };
  if (parts[0] === "snippets" && parts.length === 2 && !parts[1].startsWith(".") && parts[1].endsWith(".css")) return { kind: "snippet", name: parts[1].slice(0, -4) };
  return null;
}

// sync.json → a normalized description, or { error, schema } when it cannot be used. A newer schema is not an error
// of the file: this build is too old to read it.
function parseSync(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (error) { return { error: "invalid", detail: error.message }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "invalid", detail: "not an object" };
  if (raw.schema !== SCHEMA) return Number.isInteger(raw.schema) && raw.schema > SCHEMA ? { error: "newer", schema: raw.schema } : { error: "invalid", detail: "schema" };
  const maintainers = raw.maintainers === undefined ? [...DEFAULT_MAINTAINERS]
    : Array.isArray(raw.maintainers) && raw.maintainers.every(login => typeof login === "string" && /^[a-z0-9-]{1,39}$/i.test(login)) ? raw.maintainers.map(login => login.toLowerCase()) : null;
  if (!maintainers) return { error: "invalid", detail: "maintainers" };
  const plugins = {};
  for (const [id, entry] of Object.entries(raw.plugins || {})) {
    if (!PLUGIN_ID.test(id) || !entry || typeof entry !== "object") return { error: "invalid", detail: `plugins.${id}` };
    const policy = entry.policy;
    if (!POLICIES.includes(policy)) return { error: "invalid", detail: `plugins.${id}.policy` };
    const keys = policy === "keys" ? entry.keys : undefined, local = entry.local || [];
    if (policy === "keys" && (!Array.isArray(keys) || !keys.every(validPath))) return { error: "invalid", detail: `plugins.${id}.keys` };
    if (!Array.isArray(local) || !local.every(validPath)) return { error: "invalid", detail: `plugins.${id}.local` };
    const defaults = entry.defaults === undefined ? {} : entry.defaults;
    if (!defaults || typeof defaults !== "object" || Array.isArray(defaults) || Object.keys(defaults).some(key => UNSAFE_SEGMENT.has(key))) return { error: "invalid", detail: `plugins.${id}.defaults` };
    plugins[id] = Object.freeze({ policy, keys: keys ? [...keys] : undefined, local: [...local], defaults });
  }
  const startup = Array.isArray(raw.startup) ? raw.startup.filter(validStartup) : [];
  return { schema: SCHEMA, maintainers, plugins, startup };
}

function validPath(path) {
  return typeof path === "string" && path.length > 0 && path.length <= 200 && path.split(".").every(part => part && !UNSAFE_SEGMENT.has(part));
}
function validStartup(step) {
  if (!step || typeof step !== "object") return false;
  if (!["right", "left", "tab"].includes(step.place || "tab")) return false;
  if (step.view !== undefined) return typeof step.view === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(step.view) && (step.state === undefined || (step.state && typeof step.state === "object"));
  return typeof step.file === "string" && step.file.length <= 500 && !step.file.startsWith("/") && !step.file.split("/").includes("..");
}

const policyOf = (sync, id) => sync?.plugins?.[id] || { policy: "local", local: [], defaults: {} };
const split = path => path.split(".");
function getPath(object, path) {
  let value = object;
  for (const part of split(path)) { if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, part)) return undefined; value = value[part]; }
  return value;
}
function setPath(object, path, value) {
  const parts = split(path); let target = object;
  for (const part of parts.slice(0, -1)) {
    if (!target[part] || typeof target[part] !== "object" || Array.isArray(target[part])) target[part] = {};
    target = target[part];
  }
  target[parts.at(-1)] = value;
}
function deletePath(object, path) {
  const parts = split(path); let target = object;
  for (const part of parts.slice(0, -1)) { if (!target || typeof target !== "object") return; target = target[part]; }
  if (target && typeof target === "object") delete target[parts.at(-1)];
}
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

// The shared part of a plugin's settings: every key (policy "shared") or the listed paths ("keys"), minus "local" paths.
function project(data, entry) {
  const out = {};
  if (!data || typeof data !== "object" || Array.isArray(data) || entry.policy === "local") return out;
  const roots = entry.policy === "keys" ? entry.keys : Object.keys(data).filter(key => !UNSAFE_SEGMENT.has(key));
  for (const path of roots) { const value = getPath(data, path); if (value !== undefined) setPath(out, path, clone(value)); }
  for (const path of entry.local) deletePath(out, path);
  return out;
}

// Local data.json with the shared values applied: shared paths take the shared value, local paths inside them keep this
// device's value, every other key stays. Missing keys listed in `defaults` are filled in.
function merge(local, shared, entry) {
  const base = local && typeof local === "object" && !Array.isArray(local) ? clone(local) : {};
  if (entry.policy === "local") return applyDefaults(base, entry);
  const values = project(shared, entry);
  const roots = entry.policy === "keys" ? entry.keys.filter(path => getPath(values, path) !== undefined) : Object.keys(values);
  for (const root of roots) {
    const next = clone(getPath(values, root));
    for (const path of entry.local.filter(path => path.startsWith(`${root}.`))) {
      const inner = path.slice(root.length + 1), kept = getPath(local, path);
      if (next && typeof next === "object" && !Array.isArray(next)) { if (kept === undefined) deletePath(next, inner); else setPath(next, inner, clone(kept)); }
    }
    setPath(base, root, next);
  }
  return applyDefaults(base, entry);
}
function applyDefaults(base, entry) {
  for (const [key, value] of Object.entries(entry.defaults || {})) if (!Object.prototype.hasOwnProperty.call(base, key)) base[key] = clone(value);
  return base;
}

// Three-way choice per top-level key of the shared projection: what this device changed since the last agreed state
// wins on a maintainer's device; remote changes win otherwise.
function threeWay(base, local, remote, preferLocal) {
  if (!preferLocal) return clone(remote);
  const out = {};
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    const value = same(local[key], base?.[key]) ? remote[key] : local[key];
    if (value !== undefined) out[key] = clone(value);
  }
  return out;
}

// Canonical JSON: sorted keys, for comparisons that ignore key order.
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}
const same = (a, b) => stable(a) === stable(b);
// JSON with two-space indent and LF. Obsidian writes its own files without a final newline; files in the repository's
// folders end with one.
const formatJson = (value, newline = true) => `${JSON.stringify(value, null, 2)}${newline ? "\n" : ""}`;

// Values that must never reach the shared repository: device paths, secrets and tokens. Returns the offending paths.
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passphrase|credential|cookie|session)/i;
const DEVICE_PATH = /^(?:\/(?:Users|home|private|var|tmp|opt|Volumes)\/|[A-Za-z]:[\\/]|\\\\|~\/)/;
function unsafePaths(value, prefix = "") {
  const found = [];
  if (Array.isArray(value)) value.forEach((item, index) => found.push(...unsafePaths(item, `${prefix}[${index}]`)));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (SECRET_KEY.test(key) && item !== "" && item !== null && item !== false && !(typeof item === "number")) found.push(path);
      else found.push(...unsafePaths(item, path));
    }
  } else if (typeof value === "string" && DEVICE_PATH.test(value)) found.push(prefix);
  return found;
}
// The projection without unsafe values (their keys are left out, never written).
function scrub(projection) {
  const bad = unsafePaths(projection);
  if (!bad.length) return { value: projection, removed: [] };
  const value = clone(projection);
  for (const path of bad) {
    const top = path.split(/[.[]/)[0];
    delete value[top];
  }
  return { value, removed: [...new Set(bad.map(path => path.split(/[.[]/)[0]))] };
}

// Splits the engine's changed paths for commit. entries: strings or { path, status } (porcelain XY; "??" untracked).
// untracked: optional Set of untracked paths when entries are plain strings. A path whose tracked state is unknown
// counts as tracked.
function filterPaths(entries, { configDir = ".obsidian", maintainer, enabled = null, untracked = null } = {}) {
  const stage = [], revert = [], held = [];
  for (const entry of entries || []) {
    const path = typeof entry === "string" ? entry : entry?.path;
    if (typeof path !== "string") continue;
    const status = typeof entry === "object" ? String(entry.status ?? (entry.untracked ? "??" : "")) : "";
    const isUntracked = status === "??" || entry?.untracked === true || !!untracked?.has?.(path);
    const kind = classify(path, configDir);
    if (!kind) {
      // Other files inside the configuration folder (data.json, workspace.json, caches) never leave the device.
      if (path.startsWith(`${configDir}/`)) held.push(path); else stage.push(path);
      continue;
    }
    if (maintainer) {
      // A maintainer shares new plugin builds only for plugins in the shared enabled list.
      if (kind.kind === "build" && isUntracked && enabled && !enabled.has(kind.id)) held.push(path); else stage.push(path);
    } else if (isUntracked) held.push(path);
    else revert.push(path);
  }
  return { stage, revert, held };
}

function compareVersions(a, b) {
  const pa = String(a || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0), pb = String(b || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

// Startup steps with {login} and {alias} resolved; steps that need an unknown value are dropped.
function resolveStartup(steps, values) {
  const fill = text => text.replace(/\{(login|alias)\}/g, (match, key) => values[key] ?? "\u0000");
  const deep = value => typeof value === "string" ? fill(value) : Array.isArray(value) ? value.map(deep)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item)])) : value;
  return steps.map(step => deep(step)).filter(step => !JSON.stringify(step).includes("\\u0000"));
}

module.exports = {
  SCHEMA, SYNC_FILE, SHARED_PLUGINS, DEFAULT_MAINTAINERS, CONFIG_FILES, PLUGIN_BUILD,
  classify, parseSync, policyOf, project, merge, threeWay, stable, same, formatJson, unsafePaths, scrub, filterPaths,
  compareVersions, resolveStartup, clone,
};
