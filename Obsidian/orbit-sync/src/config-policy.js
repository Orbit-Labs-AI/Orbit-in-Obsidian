"use strict";

// Pure rules of the shared Obsidian configuration: which repository paths are team configuration, what `sync.json`
// says, and how a plugin's shared settings merge into its device-local data.json. No Obsidian imports, so a Node script
// can check them.

const nodePath = require("node:path");
let nodeFs = null;
try { nodeFs = require("node:fs"); } catch { nodeFs = null; }
const { within: inFolder } = require("../../orbit-collab-core/vault-paths");

const SCHEMA = 1;
// The team configuration folder. TeamHub renamed tools/ to Tools/ (Orbit Collab 0.1.0); a device may keep either spelling on
// disk while Git has the other, so every comparison below ignores the case of the first segment (vault-paths.within) and
// code that runs Git or writes a file spells the folder as the vault does (ConfigSync.teamPath).
const SHARED_ROOT = "tools/obsidian";
const SYNC_FILE = `${SHARED_ROOT}/sync.json`;
const SHARED_PLUGINS = `${SHARED_ROOT}/plugins`;
// The team layout (the maintainer's sidebars, layout-sync.js).
const LAYOUT_FILE = `${SHARED_ROOT}/layout.json`;
// Protected paths on members' devices (protection.js); old builds never read it.
const PROTECTION_FILE = `${SHARED_ROOT}/protection.json`;
// The folder owners and edit rules (orbit-collab-core/access.js, Identity writes it). From 0.1.0-dev.6 it is managed like
// protection.json: only the version a maintainer committed counts, and a maintainer's device puts a member's commit of
// it back, so a member's change never becomes the rules on any device (engine-access.js reads it on every commit).
const ACCESS_FILE = `${SHARED_ROOT}/access.json`;
// Whether two vault paths name the same file, with the first segment compared without regard to case.
const samePath = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && inFolder(a, b);
const DEFAULT_MAINTAINERS = Object.freeze(["yhyfhgs"]);
// The Obsidian files the team shares as they are (decision D-20261022-5), one list for every rule: classify() calls
// only these team configuration, and the managed .gitignore block names only these. hotkeys.json, backlink.json,
// switcher.json, page-preview.json, daily-notes.json, canvas.json, note-composer.json and bookmarks.json are personal,
// graph.json and workspace*.json are view state: like every other file of the configuration folder they never leave
// the device (filterPaths holds them), on a maintainer's device too.
const CONFIG_FILES = Object.freeze(["app.json", "appearance.json", "community-plugins.json", "core-plugins.json", "types.json"]);
const PLUGIN_BUILD = Object.freeze(["main.js", "manifest.json", "styles.css"]);
const THEME_FILES = Object.freeze(["theme.css", "manifest.json"]);
const POLICIES = Object.freeze(["shared", "keys", "local"]);
const UNSAFE_SEGMENT = new Set(["__proto__", "prototype", "constructor"]);
const BLOCKED_SYNC_KEYS = new Set(["gitpath", "commitmessagescript", "scriptfolderpath", "storescriptfilesasjavascript"]);
const EXECUTABLE_KEY_RE = /^(?:gitpath|commitmessagescript|scriptfolderpath|storescriptfilesasjavascript|(?:shell|custom|hook|commit)?command|scriptpath|execpath|executablepath)$/i;
const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

function isBlockedKey(path) {
  if (typeof path !== "string" || !path) return false;
  return path.split(".").some(part => {
    const lower = part.toLowerCase();
    return BLOCKED_SYNC_KEYS.has(lower) || EXECUTABLE_KEY_RE.test(lower);
  });
}

function hasBlockedDefault(value, depth = 0) {
  if (depth > 8 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(item => hasBlockedDefault(item, depth + 1));
  return Object.entries(value).some(([key, item]) => isBlockedKey(key) || hasBlockedDefault(item, depth + 1));
}

// Classifies one repository-relative path. kind: "config" (an Obsidian file), "build" (a plugin's main.js, manifest.json
// or styles.css; id names the plugin folder), "theme", "snippet", "managed" (sync.json and the shared plugin settings),
// or null for everything else.
function classify(path, configDir = ".obsidian") {
  if (typeof path !== "string" || !path) return null;
  if (samePath(path, SYNC_FILE)) return { kind: "managed", file: "sync" };
  if (samePath(path, LAYOUT_FILE)) return { kind: "managed", file: "layout" };
  if (samePath(path, PROTECTION_FILE)) return { kind: "managed", file: "protection" };
  if (samePath(path, ACCESS_FILE)) return { kind: "managed", file: "access" };
  if (path.length > SHARED_PLUGINS.length + 1 && inFolder(path, SHARED_PLUGINS)) {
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
    if (policy === "keys" && (!Array.isArray(keys) || !keys.every(validPath) || keys.some(isBlockedKey))) return { error: "invalid", detail: `plugins.${id}.keys` };
    if (!Array.isArray(local) || !local.every(validPath)) return { error: "invalid", detail: `plugins.${id}.local` };
    const defaults = entry.defaults === undefined ? {} : entry.defaults;
    if (!defaults || typeof defaults !== "object" || Array.isArray(defaults) || Object.keys(defaults).some(key => UNSAFE_SEGMENT.has(key)) || hasBlockedDefault(defaults)) return { error: "invalid", detail: `plugins.${id}.defaults` };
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

function stripBlocked(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (UNSAFE_SEGMENT.has(key) || isBlockedKey(key)) continue;
    out[key] = stripBlocked(item);
  }
  return out;
}

// The shared part of a plugin's settings: every key (policy "shared") or the listed paths ("keys"), minus "local" paths
// and built-in executable script/command keys that never sync.
function project(data, entry) {
  const out = {};
  if (!data || typeof data !== "object" || Array.isArray(data) || entry.policy === "local") return out;
  const roots = (entry.policy === "keys" ? entry.keys : Object.keys(data).filter(key => !UNSAFE_SEGMENT.has(key)))
    .filter(path => !isBlockedKey(path));
  for (const path of roots) {
    const value = getPath(data, path);
    if (value !== undefined) setPath(out, path, stripBlocked(clone(value)));
  }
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
  for (const [key, value] of Object.entries(entry.defaults || {})) {
    if (!isBlockedKey(key) && !Object.prototype.hasOwnProperty.call(base, key)) base[key] = stripBlocked(clone(value));
  }
  return base;
}

// Three-way choice per top-level key of the shared projection: what this device changed since the last agreed state
// wins on a maintainer's device; remote changes win otherwise. Without an agreed state (a second maintainer device, lost
// state) the shared file wins: only later changes on this device are captured.
function threeWay(base, local, remote, preferLocal) {
  if (!preferLocal || !base) return clone(remote);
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

// Values that must never reach the shared repository: device paths, secrets and tokens. Numbers and booleans are never
// secrets.
const SECRET_KEY = /(?:api[-_]?key|token|secret|password|passphrase|credential|cookie|session)/i;
const DEVICE_PATH = /^(?:\/(?:Users|home|private|var|tmp|opt|Volumes)\/|[A-Za-z]:[\\/]|\\\\|~\/)/;
const secretValue = item => typeof item === "string" ? item !== "" && !/^\d+(?:\.\d+)?$/.test(item) : item !== null && typeof item === "object" ? JSON.stringify(item) !== "{}" && JSON.stringify(item) !== "[]" : false;
// The projection without unsafe values: only the offending leaf (object key or array item) is left out.
function scrub(projection) {
  const removed = [];
  const walk = (value, prefix) => {
    if (Array.isArray(value)) {
      const out = [];
      value.forEach((item, index) => { const path = `${prefix}[${index}]`; if (typeof item === "string" && DEVICE_PATH.test(item)) removed.push(path); else out.push(walk(item, path)); });
      return out;
    }
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, item] of Object.entries(value)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (isBlockedKey(key) || (SECRET_KEY.test(key) && secretValue(item)) || (typeof item === "string" && DEVICE_PATH.test(item))) { removed.push(path); continue; }
        out[key] = walk(item, path);
      }
      return out;
    }
    return value;
  };
  const value = walk(projection, "");
  return { value: removed.length ? value : projection, removed };
}

// Splits the engine's changed paths for commit. entries: strings, or porcelain entries { path, x, y, untracked } /
// { path, status }. untracked: optional Set of untracked paths for plain strings; an unknown state counts as tracked.
// Members may change types.json (property types are team content); every other shared file is the maintainers'. A
// maintainer shares plugin builds only for plugins in the shared enabled list (and Orbit Sync itself).
// holdRevert: paths that keep coming back; they are held instead of being undone again. hold: paths that stay as they
// are on this device whatever its role (the build files a failed plugin update was rolled back to): never staged, never
// undone.
function filterPaths(entries, { configDir = ".obsidian", maintainer, enabled = null, untracked = null, self = "orbit-sync", holdRevert = null, hold = null } = {}) {
  const stage = [], revert = [], held = [];
  for (const entry of entries || []) {
    const path = typeof entry === "string" ? entry : entry?.path;
    if (typeof path !== "string") continue;
    if (hold?.has?.(path)) { held.push(path); continue; }
    const status = typeof entry === "object" && entry ? String(entry.status ?? `${entry.x ?? ""}${entry.y ?? ""}`) : "";
    const isUntracked = status === "??" || (typeof entry === "object" && entry?.untracked === true) || !!untracked?.has?.(path);
    const kind = classify(path, configDir);
    if (!kind) {
      // Other files inside the configuration folder (data.json, workspace.json, caches) never leave the device.
      if (path.startsWith(`${configDir}/`)) held.push(path); else stage.push(path);
      continue;
    }
    if (maintainer) {
      // Builds of plugins outside the shared list stay on the device, unless a tracked build is being deleted.
      const deleted = typeof entry === "object" && entry && (entry.x === "D" || entry.y === "D" || /D/.test(String(entry.status || "")));
      if (kind.kind === "build" && kind.id !== self && enabled && !enabled.has(kind.id) && !(deleted && !isUntracked)) held.push(path); else stage.push(path);
    } else if (kind.kind === "config" && kind.name === "types.json") stage.push(path);
    else if (isUntracked || holdRevert?.has?.(path)) held.push(path);
    else revert.push(path);
  }
  return { stage, revert, held };
}

function compareVersions(a, b) {
  const pa = String(a || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0), pb = String(b || "0").split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

// The managed block of the vault's .gitignore: it ignores the whole configuration folder (`<dir>/*`, its first rule) and
// then names the shared Obsidian files as exceptions, so a plugin, theme or snippet the maintainers turn on is shared
// without wildcards (devices on Obsidian Git commit every file that is not ignored). The block is complete on its own:
// it needs no hand-written rule above it, and everything else inside a folder it opens is ignored again. A hand-written
// exception for the configuration folder must come after the block, since the block's first rule would undo an earlier
// one. Deterministic: sorted, built from the shared lists, so two maintainer devices write the same text.
const GITIGNORE_BEGIN = "# BEGIN Orbit Sync: shared Obsidian files (written by Orbit Sync on maintainer devices; edit outside this block)";
const GITIGNORE_END = "# END Orbit Sync";
const ignoreName = name => String(name).replace(/[\\*?[\]!#]/g, char => `\\${char}`).replace(/ +$/, match => match.replace(/ /g, "\\ "));
function gitignoreBlock({ configDir = ".obsidian", plugins = [], theme = "", snippets = [] }) {
  const dir = configDir, lines = [GITIGNORE_BEGIN, `${dir}/*`];
  for (const name of [...CONFIG_FILES].sort()) lines.push(`!${dir}/${name}`);
  const ids = [...new Set(plugins)].filter(id => typeof id === "string" && PLUGIN_ID.test(id)).sort();
  // Each folder line is followed by a re-ignore of its other contents.
  if (ids.length) lines.push(`!${dir}/plugins/`, `${dir}/plugins/*`);
  for (const id of ids) lines.push(`!${dir}/plugins/${id}/`, `${dir}/plugins/${id}/*`, ...PLUGIN_BUILD.map(file => `!${dir}/plugins/${id}/${file}`));
  if (typeof theme === "string" && theme && !theme.startsWith(".") && !/[/\n]/.test(theme)) {
    const name = ignoreName(theme);
    lines.push(`!${dir}/themes/`, `${dir}/themes/*`, `${dir}/themes/*/*`, `!${dir}/themes/${name}/`, `${dir}/themes/${name}/*`, ...THEME_FILES.map(file => `!${dir}/themes/${name}/${file}`));
  }
  const names = [...new Set(snippets)].filter(name => typeof name === "string" && name && !name.startsWith(".") && !/[/\n]/.test(name)).sort();
  if (names.length) lines.push(`!${dir}/snippets/`, `${dir}/snippets/*`, ...names.map(name => `!${dir}/snippets/${ignoreName(name)}.css`));
  lines.push(GITIGNORE_END);
  return lines.join("\n");
}
// { before, block, after } of a .gitignore text; block is "" when it has none. A block whose END line is gone (a hand
// edit, a bad merge) is repaired, never doubled: it then ends after the last of the rule lines that follow its BEGIN line
// (lines for the configuration folder, as the block writes them), so hand-written lines below them stay.
function splitGitignore(text, configDir = ".obsidian") {
  const value = String(text || ""), start = value.indexOf(GITIGNORE_BEGIN);
  if (start < 0) return { before: value, block: "", after: "" };
  const endAt = value.indexOf(GITIGNORE_END, start);
  // An END line that belongs to a later BEGIN line is not this block's.
  const nextBegin = value.indexOf(GITIGNORE_BEGIN, start + GITIGNORE_BEGIN.length);
  if (endAt >= 0 && (nextBegin < 0 || endAt < nextBegin)) {
    const end = endAt + GITIGNORE_END.length;
    return { before: value.slice(0, start), block: value.slice(start, end), after: value.slice(end) };
  }
  let end = value.indexOf("\n", start);
  end = end < 0 ? value.length : end;
  for (;;) {
    const next = value.indexOf("\n", end + 1), line = value.slice(end + 1, next < 0 ? value.length : next);
    if (end >= value.length || !(line.startsWith(`${configDir}/`) || line.startsWith(`!${configDir}/`))) break;
    end = next < 0 ? value.length : next;
  }
  return { before: value.slice(0, start), block: value.slice(start, end), after: value.slice(end) };
}
// The .gitignore text with the block replaced (or appended after one blank line). The file holds one block: a second
// one further down (an earlier build appended one below a block that had lost its END line) is taken out, since its
// stale rules would win over the first block's.
function withGitignoreBlock(text, block, configDir = ".obsidian") {
  const parts = splitGitignore(text, configDir);
  if (parts.block) {
    let after = parts.after;
    for (let more = splitGitignore(after, configDir); more.block; more = splitGitignore(after, configDir)) after = more.before.replace(/\n+$/, "\n") + more.after.replace(/^\n/, "");
    return `${parts.before}${block}${after}`;
  }
  const base = parts.before.replace(/\n*$/, "");
  return `${base}${base ? "\n\n" : ""}${block}\n`;
}

// Startup steps with {login} and {alias} resolved; steps that need an unknown value are dropped.
function resolveStartup(steps, values) {
  const fill = text => text.replace(/\{(login|alias)\}/g, (match, key) => values[key] ?? "\u0000");
  const deep = value => typeof value === "string" ? fill(value) : Array.isArray(value) ? value.map(deep)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item)])) : value;
  return steps.map(step => deep(step)).filter(step => !JSON.stringify(step).includes("\\u0000"));
}

// A member's own appearance (appearance.json) against the team's: the snippets turned on (added) and off (removed),
// and every other top-level key the member set to another value (set) or removed (unset). Kept on the member's device
// only; applyAppearance() lays it over each new team version. null when the two do not differ in content.
const snippetList = value => Array.isArray(value?.enabledCssSnippets) ? value.enabledCssSnippets.filter(name => typeof name === "string") : [];
const plainObject = value => !!value && typeof value === "object" && !Array.isArray(value);
function appearanceOverrides(mine, team) {
  if (!plainObject(mine) || !plainObject(team)) return null;
  const on = snippetList(mine), teamOn = snippetList(team);
  const added = on.filter(name => !teamOn.includes(name)), removed = teamOn.filter(name => !on.includes(name)), set = {}, unset = [];
  for (const key of new Set([...Object.keys(mine), ...Object.keys(team)])) {
    if (key === "enabledCssSnippets" || UNSAFE_SEGMENT.has(key)) continue;
    if (Object.prototype.hasOwnProperty.call(mine, key)) { if (!same(mine[key], team[key])) set[key] = clone(mine[key]); }
    else unset.push(key);
  }
  return normalizeAppearance({ added, removed, set, unset });
}
// Stored overrides → a clean value, or null when malformed or empty.
function normalizeAppearance(value) {
  if (!plainObject(value)) return null;
  const names = list => Array.isArray(list) ? [...new Set(list.filter(name => typeof name === "string" && name))] : [];
  const set = plainObject(value.set) ? Object.fromEntries(Object.entries(value.set).filter(([key]) => !UNSAFE_SEGMENT.has(key) && key !== "enabledCssSnippets").map(([key, item]) => [key, clone(item)])) : {};
  const out = { added: names(value.added), removed: names(value.removed), set, unset: names(value.unset).filter(key => !UNSAFE_SEGMENT.has(key) && key !== "enabledCssSnippets" && !(key in set)) };
  return out.added.length || out.removed.length || Object.keys(out.set).length || out.unset.length ? out : null;
}
// The team's appearance with a member's overrides: snippets = the team's list minus the ones turned off, then the ones
// turned on (team order first); every other key the member set or removed follows the member.
function applyAppearance(team, overrides) {
  const out = plainObject(team) ? clone(team) : {}, value = normalizeAppearance(overrides);
  if (!value) return out;
  for (const key of value.unset) delete out[key];
  for (const [key, item] of Object.entries(value.set)) out[key] = clone(item);
  if (value.added.length || value.removed.length) {
    const teamOn = snippetList(team);
    out.enabledCssSnippets = [...teamOn.filter(name => !value.removed.includes(name)), ...value.added.filter(name => !teamOn.includes(name))];
  }
  return out;
}

const STANDARD_GIT_POSIX = Object.freeze([
  "/usr/bin/git",
  "/usr/local/bin/git",
  "/opt/homebrew/bin/git",
  "/opt/local/bin/git",
  "/bin/git",
  "/usr/libexec/git-core/git",
  "/Library/Developer/CommandLineTools/usr/bin/git",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
  "/home/linuxbrew/.linuxbrew/bin/git",
]);
const STANDARD_GIT_REAL_PREFIXES = Object.freeze([
  "/usr/bin/",
  "/usr/local/",
  "/usr/libexec/",
  "/opt/homebrew/",
  "/opt/local/",
  "/bin/",
  "/Library/Developer/CommandLineTools/",
  "/Applications/Xcode.app/",
  "/home/linuxbrew/.linuxbrew/",
]);

function insideFolder(folder, target) {
  const rel = nodePath.relative(nodePath.resolve(folder).toLowerCase(), nodePath.resolve(target).toLowerCase());
  return !rel || (rel !== ".." && !rel.startsWith(`..${nodePath.sep}`) && !nodePath.isAbsolute(rel));
}

function isStandardSystemGit(candidate, platform = process.platform) {
  if (platform === "win32" || /^[A-Za-z]:[\\/]/.test(candidate)) {
    const winNorm = candidate.replace(/\//g, "\\").toLowerCase();
    const sysRoot = String(process.env.SystemRoot || "C:\\Windows").replace(/\//g, "\\").toLowerCase();
    return /^c:\\program files(?: \(x86\))?\\git\\(?:cmd|bin|mingw64\\bin|usr\\bin)\\git\.exe$/i.test(winNorm)
      || winNorm === `${sysRoot}\\system32\\git.exe`;
  }
  const normalized = nodePath.posix.normalize(candidate);
  if (STANDARD_GIT_POSIX.includes(normalized)) {
    if (nodeFs?.realpathSync) {
      try {
        const real = nodeFs.realpathSync(normalized);
        return STANDARD_GIT_REAL_PREFIXES.some(prefix => real.startsWith(prefix)) && /^git(?:\.exe)?$/i.test(nodePath.basename(real));
      } catch {
        return true;
      }
    }
    return true;
  }
  return false;
}

// Rejects UNC network shares (\\server\share, //server/share), relative paths with directories, inside-vault paths,
// and arbitrary external binaries outside standard system Git installation paths.
function trustedGit(value, app) {
  if (typeof value !== "string" || !value.trim() || /[\0\r\n]/.test(value)) return null;
  const candidate = value.trim();
  if (/^(?:\\\\|\/\/)/.test(candidate) || /^\\\\\?\\UNC\\/i.test(candidate)) return null;
  if (!/^git(?:\.exe)?$/i.test(candidate.split(/[\\/]/).at(-1))) return null;
  if (/^git(?:\.exe)?$/i.test(candidate)) return candidate;
  const isWinAbs = /^[A-Za-z]:[\\/]/.test(candidate);
  if (!isWinAbs && !nodePath.isAbsolute(candidate)) return null;
  try {
    const base = app?.vault?.adapter?.getBasePath?.();
    if (typeof base === "string" && base) {
      const real = item => { try { return nodeFs?.realpathSync ? nodeFs.realpathSync(item) : item; } catch { return item; } };
      if ([candidate, real(candidate)].some(target => [base, real(base)].some(folder => insideFolder(folder, target)))) return null;
    }
  } catch { return null; }
  if (!isStandardSystemGit(candidate)) return null;
  return candidate;
}

module.exports = {
  appearanceOverrides, normalizeAppearance, applyAppearance,
  SCHEMA, SHARED_ROOT, SYNC_FILE, SHARED_PLUGINS, LAYOUT_FILE, PROTECTION_FILE, ACCESS_FILE, samePath, DEFAULT_MAINTAINERS, CONFIG_FILES, PLUGIN_BUILD,
  BLOCKED_SYNC_KEYS, isBlockedKey, trustedGit,
  gitignoreBlock, splitGitignore, withGitignoreBlock, GITIGNORE_BEGIN, GITIGNORE_END,
  classify, parseSync, policyOf, project, merge, threeWay, stable, same, formatJson, scrub, filterPaths,
  compareVersions, resolveStartup, clone,
};
