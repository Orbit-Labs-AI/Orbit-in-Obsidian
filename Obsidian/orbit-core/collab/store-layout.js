"use strict";

/**
 * Collab store layout paths (layout 1 `Agent/collaboration`, layout 2 `Collaboration/`).
 * Incorporates `V3-32` fixes: exact-first root resolution, TFolder filtering in `childNames`,
 * adapter verification in `layoutAt`, and canonical `"Collaboration"` default root spelling.
 */

const { monthOf: baseMonthOf, monthFolder } = require("../storage/store-layout");

const LEGACY_ROOT = "Agent/collaboration";
const CANONICAL_ROOT = "collaboration";
const ROOT = "Collaboration";
const LAYOUTS = Object.freeze([1, 2]);
const lowerRoot = CANONICAL_ROOT;

let rootName = ROOT;

function resolveStoreRoot(names) {
  const list = Array.isArray(names) ? names.filter(name => typeof name === "string") : [];
  const exact = list.find(name => name === ROOT) || list.find(name => name === CANONICAL_ROOT);
  if (exact) return exact;
  for (const name of list) {
    if (name.toLowerCase() === lowerRoot) return name;
  }
  return ROOT;
}

function setStoreRoot(name) {
  if (typeof name !== "string" || name.toLowerCase() !== lowerRoot) {
    throw new Error(`Invalid Orbit store root ${name}.`);
  }
  const changed = name !== rootName;
  rootName = name;
  return changed;
}

const storeRootName = () => rootName;

const childNames = (app) => {
  try {
    const children = app?.vault?.getRoot?.()?.children;
    if (!Array.isArray(children)) return [];
    return children
      .filter(child => child && (Array.isArray(child.children) || typeof child.name === "string" && !child.extension))
      .map(child => child.name)
      .filter(name => typeof name === "string");
  } catch {
    return [];
  }
};

function followRoot(app) {
  const names = childNames(app);
  return names.length ? setStoreRoot(resolveStoreRoot(names)) : false;
}

const markerPath = () => `${rootName}/store.json`;

const PLACES = Object.freeze({
  readme: ["README.md", "README.md"],
  scope: ["settings.json", "team/scope.json"],
  team: ["team.json", "team/team.json"],
  members: ["members.json", "team/members.json"],
  memberFolders: ["member-folders", "team/folders"],
  tasks: ["tasks", "records/tasks"],
  tasksBase: ["tasks.base", "records/tasks.base"],
  decisions: ["decisions", "records/decisions"],
  canvases: ["canvases", "records/canvases"],
  releases: ["releases", "records/releases"],
  events: ["events", "log/events"],
  history: ["history", "log/history"],
  packs: ["packs", "log/packs/events"],
  historyPacks: ["history/packs", "log/packs/history"],
  purged: ["purged", "log/purged"],
  flags: ["flags", "log/flags"],
  admin: ["admin", "log/admin"],
  documents: ["documents", "log/documents"],
  accounts: ["accounts", "state/accounts"],
  devices: ["devices", "state/devices"],
  anchors: ["anchors", "state/anchors"],
  index: ["index", "state/index"],
  conflicts: ["conflicts", "state/conflicts"],
  reports: ["reports", "reports"],
  diagnostics: ["diagnostics", "log/diagnostics"],
  catalog: ["catalog.json", "catalog.json"],
  explorer: ["explorer-history", "log/explorer"],
  boards: ["boards", "state/boards"],
});

const GROUPS = Object.freeze(["team", "records", "log", "state", "reports"]);
const MONTHLY = Object.freeze(["events", "history", "admin", "documents"]);

function within(path, folder) {
  if (typeof path !== "string" || typeof folder !== "string") return false;
  if (path === folder || path.startsWith(`${folder}/`)) return true;
  const cut = folder.indexOf("/");
  const top = cut < 0 ? folder : folder.slice(0, cut);
  if (top.toLowerCase() !== lowerRoot || path.slice(0, top.length).toLowerCase() !== lowerRoot) return false;
  const rest = path.slice(top.length);
  const wanted = folder.slice(top.length);
  return rest === wanted || rest.startsWith(`${wanted}/`);
}

function canonicalPath(path) {
  if (typeof path !== "string" || path.slice(0, lowerRoot.length).toLowerCase() !== lowerRoot
    || (path.length > lowerRoot.length && path[lowerRoot.length] !== "/")) {
    return path;
  }
  return `${CANONICAL_ROOT}${path.slice(lowerRoot.length)}`;
}

function spelledLike(path, built) {
  if (typeof path !== "string" || typeof built !== "string") return built;
  const top = path.split("/")[0];
  return top.toLowerCase() === lowerRoot && built.slice(0, lowerRoot.length).toLowerCase() === lowerRoot
    ? `${top}${built.slice(lowerRoot.length)}`
    : built;
}

function rootOf(layout) {
  if (!LAYOUTS.includes(layout)) throw new Error(`Unknown Orbit store layout ${layout}.`);
  return layout === 2 ? rootName : LEGACY_ROOT;
}

function storePath(layout, key) {
  const entry = PLACES[key];
  if (!entry) throw new Error(`Unknown Orbit store place ${key}.`);
  return `${rootOf(layout)}/${entry[layout - 1]}`;
}

function storePaths(layout) {
  return Object.freeze(Object.fromEntries(Object.keys(PLACES).map(key => [key, storePath(layout, key)])));
}

function monthOf(at) {
  return typeof at === "string" ? baseMonthOf(at) : "";
}

function recordPath(layout, key, id, at, extension = "json") {
  const base = storePath(layout, key);
  if (layout !== 2 || !MONTHLY.includes(key)) return `${base}/${id}.${extension}`;
  const month = monthOf(at);
  if (!month) throw new Error(`A ${key} record needs a valid time to be filed by month.`);
  return `${base}/${month}/${id}.${extension}`;
}

function layoutOf(app) {
  try {
    followRoot(app);
    const file = app?.vault?.getAbstractFileByPath?.(markerPath());
    return file && file.extension === "json" ? 2 : 1;
  } catch {
    return 1;
  }
}

async function layoutAt(adapter, names = null) {
  try {
    const folders = new Set(Array.isArray(names) ? names.filter(n => typeof n === "string") : []);
    if (typeof adapter?.list === "function") {
      try {
        const listing = await adapter.list("");
        for (const entry of listing?.folders || []) {
          const seg = String(entry).split("/").filter(Boolean).at(-1);
          if (seg) folders.add(seg);
        }
      } catch { /* Ignore listing errors and probe candidates directly. */ }
    }
    const candidates = [];
    for (const candidate of folders) {
      if (candidate.toLowerCase() === lowerRoot) candidates.push(candidate);
    }
    candidates.sort((a, b) => (a === ROOT ? -1 : b === ROOT ? 1 : a.localeCompare(b)));
    for (const candidate of candidates) {
      if (await adapter.exists(`${candidate}/store.json`)) {
        setStoreRoot(candidate);
        return 2;
      }
    }
    for (const fallback of [ROOT, CANONICAL_ROOT]) {
      if (!candidates.includes(fallback) && await adapter.exists(`${fallback}/store.json`)) {
        setStoreRoot(fallback);
        return 2;
      }
    }
    if (candidates.length) setStoreRoot(resolveStoreRoot(candidates));
    return (await adapter.exists(markerPath())) ? 2 : 1;
  } catch {
    return 1;
  }
}

function inStore(path) { return within(path, LEGACY_ROOT) || within(path, CANONICAL_ROOT); }
function inLayout(path, layout) { return within(path, rootOf(layout)); }

function placeOf(path) {
  if (typeof path !== "string") return null;
  for (const layout of [2, 1]) {
    const root = rootOf(layout);
    if (!within(path, root)) continue;
    const relative = path === root ? "" : path.slice(root.length + 1);
    let best = null;
    for (const [key, entry] of Object.entries(PLACES)) {
      const folder = entry[layout - 1];
      if (!within(relative, folder) || (best && best.folder.length >= folder.length)) continue;
      best = { key, folder };
    }
    if (best) return { layout, key: best.key, rest: relative === best.folder ? "" : relative.slice(best.folder.length + 1) };
    return { layout, key: "", rest: relative };
  }
  return null;
}

function migratedPath(legacyPath, at = "") {
  const entry = placeOf(legacyPath);
  if (!entry || entry.layout !== 1) return "";
  if (!entry.key) return `${rootOf(2)}/${entry.rest}`;
  const base = storePath(2, entry.key);
  if (!entry.rest) return base;
  if (MONTHLY.includes(entry.key) && /^[^/]+\.json$/.test(entry.rest) && entry.rest !== "README.json") {
    const month = monthOf(at);
    if (!month) throw new Error(`${legacyPath} has no valid time, so it cannot be filed by month.`);
    return `${base}/${month}/${entry.rest}`;
  }
  return `${base}/${entry.rest}`;
}

let active = 1;
const currentLayout = () => active;
function setLayout(layout) {
  rootOf(layout);
  const changed = layout !== active;
  active = layout;
  return changed;
}
const storeRoot = () => rootOf(active);
const place = key => storePath(active, key);
const recordAt = (key, id, at, extension) => recordPath(active, key, id, at, extension);

function recordName(key, path) {
  const base = place(key);
  if (typeof path !== "string" || path === base || !within(path, base)) return "";
  const rest = path.slice(base.length + 1);
  const parts = rest.split("/");
  if (parts.length === 1) return active === 2 && MONTHLY.includes(key) ? "" : rest;
  return parts.length === 2 && active === 2 && MONTHLY.includes(key) && monthFolder(parts[0]) ? parts[1] : "";
}

function recordFile(app, key, id, extension = "json") {
  try {
    const vault = app.vault;
    const base = place(key);
    if (active !== 2 || !MONTHLY.includes(key)) {
      return vault.getAbstractFileByPath(`${base}/${id}.${extension}`) || null;
    }
    for (const folder of vault.getAbstractFileByPath(base)?.children || []) {
      if (!Array.isArray(folder.children) || !monthFolder(folder.name)) continue;
      const file = vault.getAbstractFileByPath(`${folder.path}/${id}.${extension}`);
      if (file) return file;
    }
  } catch { /* An unloading vault has no index. */ }
  return null;
}

async function initLayout(app) {
  setLayout(layoutOf(app));
  const names = childNames(app);
  setLayout(await layoutAt(app?.vault?.adapter, names.length ? names : null));
  return active;
}

function watchLayout(plugin, onSwitch = null) {
  const app = plugin.app;
  let checking = Promise.resolve();
  const check = () => (checking = checking.then(async () => {
    const before = rootName;
    const names = childNames(app);
    const layoutChanged = setLayout(await layoutAt(app?.vault?.adapter, names.length ? names : null));
    if (!layoutChanged && before === rootName) return;
    try {
      await onSwitch?.(active);
    } catch (error) {
      console.error("Orbit: switching the store layout", error);
    }
  }));
  plugin.layoutCheck = check;
  const relevant = path => typeof path === "string"
    && (path.toLowerCase() === `${lowerRoot}/store.json` || path.toLowerCase() === lowerRoot);
  if (typeof plugin.registerEvent === "function" && typeof app?.vault?.on === "function") {
    for (const name of ["create", "delete", "rename"]) {
      plugin.registerEvent(app.vault.on(name, (file, old) => {
        if (relevant(file?.path) || relevant(old)) void check();
      }));
    }
  }
  return check;
}

async function followLayout(plugin, onSwitch = null) {
  watchLayout(plugin, onSwitch);
  return initLayout(plugin.app);
}

module.exports = {
  LEGACY_ROOT,
  ROOT,
  LAYOUTS,
  resolveStoreRoot,
  setStoreRoot,
  storeRootName,
  followRoot,
  markerPath,
  canonicalPath,
  spelledLike,
  within,
  PLACES,
  GROUPS,
  MONTHLY,
  rootOf,
  storePath,
  storePaths,
  monthOf,
  recordPath,
  monthFolder,
  layoutOf,
  layoutAt,
  inStore,
  inLayout,
  placeOf,
  migratedPath,
  currentLayout,
  setLayout,
  storeRoot,
  place,
  recordAt,
  recordName,
  recordFile,
  initLayout,
  watchLayout,
  followLayout,
};
Object.defineProperty(module.exports, "MARKER", { get: markerPath, enumerable: true });
