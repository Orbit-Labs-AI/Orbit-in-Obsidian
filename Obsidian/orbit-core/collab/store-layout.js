"use strict";

const { monthOf: baseMonthOf, monthFolder } = require("../storage/store-layout");

const LEGACY_ROOT = "Agent/collaboration";
const CANONICAL_ROOT = "collaboration";
const ROOT = "Collaboration";
const LAYOUTS = Object.freeze([1, 2]);
const lowerRoot = CANONICAL_ROOT;

const STATE_KEY = Symbol.for("orbit.storeLayout.v1");
const STATE = (globalThis[STATE_KEY] ||= { rootName: ROOT, active: 1 });

function syncShared(app) {
  const shared = app?.orbit?.shared;
  if (!shared) return;
  shared.storeLayout = { rootName: STATE.rootName, active: STATE.active };
}

function resolveStoreRoot(names) {
  const list = Array.isArray(names) ? names.filter(n => typeof n === "string") : [];
  return list.find(n => n === ROOT) || list.find(n => n === CANONICAL_ROOT) || list.find(n => n.toLowerCase() === lowerRoot) || ROOT;
}

function setStoreRoot(name) {
  if (typeof name !== "string" || name.toLowerCase() !== lowerRoot) throw new Error(`Invalid Orbit store root ${name}.`);
  const changed = name !== STATE.rootName;
  STATE.rootName = name;
  return changed;
}

const storeRootName = () => STATE.rootName;

function childNames(app) {
  try {
    const children = app?.vault?.getRoot?.()?.children;
    if (!Array.isArray(children)) return [];
    return children.filter(c => c && (Array.isArray(c.children) || (typeof c.name === "string" && !c.extension))).map(c => c.name).filter(n => typeof n === "string");
  } catch { return []; }
}

function followRoot(app) {
  const names = childNames(app);
  const changed = names.length ? setStoreRoot(resolveStoreRoot(names)) : false;
  syncShared(app);
  return changed;
}

const markerPath = () => `${STATE.rootName}/store.json`;

const PLACES = Object.freeze({
  readme: ["README.md", "README.md"],
  scope: ["settings.json", "team/scope.json"],
  team: ["team.json", "team/team.json"],
  members: ["members.json", "team/members.json"],
  memberFolders: ["member-folders", "team/folders"],
  tasks: ["tasks", "records/tasks"],
  tasksDb: ["tasks-db", "records/tasks-db"],
  tasksBase: ["tasks.base", "records/tasks.base"],
  decisions: ["decisions", "records/decisions"],
  canvases: ["canvases", "records/canvases"],
  releases: ["releases", "records/releases"],
  publications: ["publications", "records/publications"],
  notices: ["notices", "records/notices"],
  noticeAddresses: ["notice-addresses", "records/notice-addresses"],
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
  lifecycle: ["lifecycle", "log/lifecycle"],
  staging: ["staging", "log/staging"],
});

const GROUPS = Object.freeze(["team", "records", "log", "state", "reports"]);
const MONTHLY = Object.freeze(["events", "history", "admin", "documents", "lifecycle", "notices", "noticeAddresses", "tasksDb"]);

function within(path, folder) {
  if (typeof path !== "string" || typeof folder !== "string") return false;
  if (path === folder || path.startsWith(`${folder}/`)) return true;
  const cut = folder.indexOf("/"), top = cut < 0 ? folder : folder.slice(0, cut);
  if (top.toLowerCase() !== lowerRoot || path.slice(0, top.length).toLowerCase() !== lowerRoot) return false;
  const rest = path.slice(top.length), wanted = folder.slice(top.length);
  return rest === wanted || rest.startsWith(`${wanted}/`);
}

function canonicalPath(path) {
  if (typeof path !== "string" || path.slice(0, lowerRoot.length).toLowerCase() !== lowerRoot
    || (path.length > lowerRoot.length && path[lowerRoot.length] !== "/")) return path;
  return `${CANONICAL_ROOT}${path.slice(lowerRoot.length)}`;
}

function spelledLike(path, built) {
  if (typeof path !== "string" || typeof built !== "string") return built;
  const top = path.split("/")[0];
  return top.toLowerCase() === lowerRoot && built.slice(0, lowerRoot.length).toLowerCase() === lowerRoot
    ? `${top}${built.slice(lowerRoot.length)}` : built;
}

function rootOf(layout) {
  if (!LAYOUTS.includes(layout)) throw new Error(`Unknown Orbit store layout ${layout}.`);
  return layout === 2 ? STATE.rootName : LEGACY_ROOT;
}

function storePath(layout, key) {
  const entry = PLACES[key];
  if (!entry) throw new Error(`Unknown Orbit store place ${key}.`);
  return `${rootOf(layout)}/${entry[layout - 1]}`;
}

const monthOf = at => (typeof at === "string" ? baseMonthOf(at) : "");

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
  } catch { return 1; }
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
      } catch {}
    }
    const candidates = [...folders].filter(c => c.toLowerCase() === lowerRoot)
      .sort((a, b) => (a === ROOT ? -1 : b === ROOT ? 1 : a.localeCompare(b)));
    for (const c of candidates) {
      if (await adapter.exists(`${c}/store.json`)) { setStoreRoot(c); return 2; }
    }
    for (const fallback of [ROOT, CANONICAL_ROOT]) {
      if (!candidates.includes(fallback) && await adapter.exists(`${fallback}/store.json`)) { setStoreRoot(fallback); return 2; }
    }
    if (candidates.length) setStoreRoot(resolveStoreRoot(candidates));
    return (await adapter.exists(markerPath())) ? 2 : 1;
  } catch { return 1; }
}

const inStore = path => within(path, LEGACY_ROOT) || within(path, CANONICAL_ROOT);
const inLayout = (path, layout) => within(path, rootOf(layout));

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

const currentLayout = () => STATE.active;
function setLayout(layout) {
  rootOf(layout);
  const changed = layout !== STATE.active;
  STATE.active = layout;
  return changed;
}
const storeRoot = () => rootOf(STATE.active);
const place = key => storePath(STATE.active, key);
const recordAt = (key, id, at, extension) => recordPath(STATE.active, key, id, at, extension);

function recordName(key, path) {
  const base = place(key);
  if (typeof path !== "string" || path === base || !within(path, base)) return "";
  const parts = path.slice(base.length + 1).split("/");
  if (parts.length === 1) return STATE.active === 2 && MONTHLY.includes(key) ? "" : parts[0];
  return parts.length === 2 && STATE.active === 2 && MONTHLY.includes(key) && monthFolder(parts[0]) ? parts[1] : "";
}

function recordFile(app, key, id, extension = "json") {
  try {
    const vault = app.vault, base = place(key);
    if (STATE.active !== 2 || !MONTHLY.includes(key)) return vault.getAbstractFileByPath(`${base}/${id}.${extension}`) || null;
    for (const folder of vault.getAbstractFileByPath(base)?.children || []) {
      if (!Array.isArray(folder.children) || !monthFolder(folder.name)) continue;
      const file = vault.getAbstractFileByPath(`${folder.path}/${id}.${extension}`);
      if (file) return file;
    }
  } catch {}
  return null;
}

function watchLayout(plugin, onSwitch = null) {
  const app = plugin.app;
  let checking = Promise.resolve(), disposed = false;
  const check = () => (checking = checking.then(async () => {
    if (disposed) return STATE.active;
    const before = STATE.rootName, names = childNames(app);
    const next = await layoutAt(app?.vault?.adapter, names.length ? names : null);
    if (disposed) return STATE.active;
    const layoutChanged = setLayout(next);
    syncShared(app);
    if (!layoutChanged && before === STATE.rootName) return STATE.active;
    try { await onSwitch?.(STATE.active); } catch (error) { console.error("Orbit: switching the store layout", error); }
    return STATE.active;
  }));
  plugin.layoutCheck = check;
  const relevant = p => typeof p === "string" && (p.toLowerCase() === `${lowerRoot}/store.json` || p.toLowerCase() === lowerRoot);
  const refs = [];
  if (typeof app?.vault?.on === "function") {
    for (const name of ["create", "delete", "rename"]) {
      const ref = app.vault.on(name, (file, old) => { if (!disposed && (relevant(file?.path) || relevant(old))) void check(); });
      if (typeof plugin.registerEvent === "function") plugin.registerEvent(ref);
      else refs.push(ref);
    }
  }
  const cleanup = () => {
    disposed = true;
    if (plugin.layoutCheck === check) plugin.layoutCheck = null;
    for (const ref of refs) try { app.vault.offref?.(ref); } catch {}
    refs.length = 0;
  };
  if (typeof plugin.register === "function") plugin.register(cleanup);
  check.dispose = cleanup;
  return check;
}

async function initLayout(app) {
  setLayout(layoutOf(app));
  const names = childNames(app);
  setLayout(await layoutAt(app?.vault?.adapter, names.length ? names : null));
  syncShared(app);
  return STATE.active;
}

async function followLayout(plugin, onSwitch = null) {
  const check = watchLayout(plugin, onSwitch);
  setLayout(layoutOf(plugin.app));
  syncShared(plugin.app);
  const ready = check();
  plugin.layoutReady = () => ready;
  STATE.ready = ready;
  return STATE.active;
}

const layoutReady = () => STATE.ready || Promise.resolve(STATE.active);

module.exports = {
  LEGACY_ROOT, ROOT, LAYOUTS, resolveStoreRoot, setStoreRoot, storeRootName, followRoot, markerPath, canonicalPath,
  spelledLike, within, PLACES, GROUPS, MONTHLY, rootOf, storePath, monthOf, recordPath, monthFolder, layoutOf, layoutAt,
  inStore, inLayout, placeOf, migratedPath, currentLayout, setLayout, storeRoot, place, recordAt, recordName, recordFile,
  watchLayout, initLayout, followLayout, layoutReady,
};
Object.defineProperty(module.exports, "MARKER", { get: markerPath, enumerable: true });
