"use strict";
// Where the suite keeps its records (Orbit Collab 0.0.6). Layout 1 keeps every record flat in Agent/collaboration/, as
// every build before 0.0.6 does. Layout 2 is the store at the vault root, collaboration/, grouped by what the records are:
//
//   collaboration/
//     store.json        the layout marker (below)
//     team/             team settings and people: team.json, scope.json (layout 1: settings.json), members.json, folders/
//     records/          what people open: tasks/ and tasks.base, decisions/, canvases/, releases/
//     log/              the append-only log: events/<YYYY-MM>/, history/<YYYY-MM>/, packs/events/, packs/history/,
//                       purged/, flags/, admin/<YYYY-MM>/ (admin receipts; layout 1: admin/), documents/<YYYY-MM>/
//                       (document lifecycle records, from Orbit Collab 0.1.0; layout 1: documents/), diagnostics/<YYYY-MM>/
//                       (JSONL diagnostics per device, from 0.1.0), explorer/<YYYY-MM>/ (Orbit Split View's history, JSONL
//                       per device, from 0.1.0; layout 1: explorer-history/)
//     catalog.json      a machine-readable map of the store for agents (from 0.1.0)
//     state/            what devices and accounts know: accounts/<login>/, devices/, anchors/, index/, conflicts/,
//                       boards/ (whiteboard positions, one JSONL file per device, from 0.1.0)
//     reports/          agent run reports
//
// A vault uses layout 2 once collaboration/store.json exists. The maintainer's device writes it last, after it moved the
// store (store.migrate), so every build reads the layout from the vault itself and every device agrees after one pull.
// Builds before 0.0.6 know only layout 1, so the move waits until every member runs a build that reads layout 2.
// In layout 2 the journal events and the history observations sit in one folder per month: the UTC month of the record's
// own time (`at`), so every device files a record in the same folder.
// Pure path helpers with no Obsidian imports: Orbit Sync's engine, the agent bridge and Node tests use them as well.

const LEGACY_ROOT = "Agent/collaboration", ROOT = "collaboration", LAYOUTS = Object.freeze([1, 2]);
// The store root's spelling in this vault (Orbit Collab 0.1.0). Stage 2 of TeamHub's restructure renames collaboration/ to
// Collaboration/ (a case-only rename by the maintainer's agent), and a device may keep the old spelling on disk for a while,
// so code never assumes one: the root is the vault root's child whose name is "collaboration" without regard to case
// (resolveStoreRoot), else "collaboration", which every build before 0.1.0 reads. Paths are compared with the first
// segment case-insensitive (within below); exact lookups (Obsidian's index, writes) use the resolved spelling.
// Nothing in code renames the folder, and store.json keeps its schema.
let rootName = ROOT;
const lowerRoot = ROOT.toLowerCase();
// The root spelling for a vault root's child names (plugins: vault-paths.rootNames(app); Node: fs.readdirSync(vaultRoot)).
function resolveStoreRoot(names) {
  for (const name of names || []) if (typeof name === "string" && name.toLowerCase() === lowerRoot) return name;
  return ROOT;
}
// Sets this copy's root spelling; returns whether it changed. Only case variants of "collaboration" are accepted.
function setStoreRoot(name) {
  if (typeof name !== "string" || name.toLowerCase() !== lowerRoot) throw new Error(`Invalid Orbit store root ${name}.`);
  const changed = name !== rootName; rootName = name; return changed;
}
const storeRootName = () => rootName;
// The names of an Obsidian vault root's children, without touching the disk.
const childNames = app => { try { const children = app?.vault?.getRoot?.()?.children; return Array.isArray(children) ? children.map(child => child?.name) : []; } catch { return []; } };
// Follows the vault's spelling from Obsidian's index; returns whether it changed.
function followRoot(app) { const names = childNames(app); return names.length ? setStoreRoot(resolveStoreRoot(names)) : false; }
const markerPath = () => `${rootName}/store.json`;
// Every place in the store by key: [layout 1, layout 2], relative to the layout's root. Folders have no trailing slash.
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
  // Document lifecycle records (document-lifecycle.js): deletions, restorations and moves that rename detection misses.
  documents: ["documents", "log/documents"],
  accounts: ["accounts", "state/accounts"],
  devices: ["devices", "state/devices"],
  anchors: ["anchors", "state/anchors"],
  index: ["index", "state/index"],
  conflicts: ["conflicts", "state/conflicts"],
  reports: ["reports", "reports"],
  // Diagnostics (diagnostics.js, from Orbit Collab 0.1.0): <place>/<YYYY-MM>/<login>--<device>.jsonl, one JSONL file per
  // device and month, appended by that device's Identity. Builds before 0.1.0 never read this folder.
  diagnostics: ["diagnostics", "log/diagnostics"],
  // The store catalog (store-catalog.js, from Orbit Collab 0.1.0): a machine-readable map of these places for agents,
  // written by the maintainers' devices when it differs. Builds before 0.1.0 never read it.
  catalog: ["catalog.json", "catalog.json"],
  // Places of Orbit Collab 0.1.0-dev.5. Builds before it never read or list them: they resolve places by key, so a
  // path below an unknown place is only "inside the store" to them.
  // Orbit Split View's change history: <place>/<YYYY-MM>/<device>.jsonl, one JSON Lines file per device and month,
  // appended by that device.
  explorer: ["explorer-history", "log/explorer"],
  // Whiteboard positions (Board): <place>/default/<login>--<device>.jsonl, one file per device; a device rewrites only
  // its own.
  boards: ["boards", "state/boards"],
});
// The group folders of layout 2, each with its README, in the order the store's README lists them.
const GROUPS = Object.freeze(["team", "records", "log", "state", "reports"]);
// Places whose records layout 2 files by month (admin receipts by the time of the event they name, document lifecycle
// records by the time of the commit they describe).
const MONTHLY = Object.freeze(["events", "history", "admin", "documents"]);
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

// Whether `path` is `folder` or inside it. A layout 2 store path compares its first segment without regard to case, so
// collaboration/x and Collaboration/x are the same place; everything else compares exactly.
function within(path, folder) {
  if (typeof path !== "string" || typeof folder !== "string") return false;
  if (path === folder || path.startsWith(`${folder}/`)) return true;
  const cut = folder.indexOf("/"), top = cut < 0 ? folder : folder.slice(0, cut);
  if (top.toLowerCase() !== lowerRoot || path.slice(0, top.length).toLowerCase() !== lowerRoot) return false;
  const rest = path.slice(top.length), wanted = folder.slice(top.length);
  return rest === wanted || rest.startsWith(`${wanted}/`);
}
// The same path with a layout 2 store root spelled the canonical way ("collaboration"), for comparisons with fixed patterns.
function canonicalPath(path) {
  if (typeof path !== "string" || path.slice(0, lowerRoot.length).toLowerCase() !== lowerRoot || (path.length > lowerRoot.length && path[lowerRoot.length] !== "/")) return path;
  return `${ROOT}${path.slice(lowerRoot.length)}`;
}
// `built` (a store path) with the root segment spelled like `path`'s, so a path read from Git compares with one built here.
function spelledLike(path, built) {
  if (typeof path !== "string" || typeof built !== "string") return built;
  const top = path.split("/")[0];
  return top.toLowerCase() === lowerRoot && built.slice(0, lowerRoot.length).toLowerCase() === lowerRoot ? `${top}${built.slice(lowerRoot.length)}` : built;
}
function rootOf(layout) {
  if (!LAYOUTS.includes(layout)) throw new Error(`Unknown Orbit store layout ${layout}.`);
  return layout === 2 ? rootName : LEGACY_ROOT;
}
// The full vault path of a place in a layout.
function storePath(layout, key) {
  const place = PLACES[key];
  if (!place) throw new Error(`Unknown Orbit store place ${key}.`);
  return `${rootOf(layout)}/${place[layout - 1]}`;
}
// Every place of a layout as { key: path }.
function storePaths(layout) { return Object.freeze(Object.fromEntries(Object.keys(PLACES).map(key => [key, storePath(layout, key)]))); }
// The UTC month (YYYY-MM) of an ISO time, or "" when the time is not one.
function monthOf(at) {
  const time = typeof at === "string" ? Date.parse(at) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 7) : "";
}
// Where a record file goes: `<place>/<id>.json`, and in layout 2 `<place>/<YYYY-MM>/<id>.json` for monthly places.
// A record without a valid time cannot be filed by month and fails.
function recordPath(layout, key, id, at, extension = "json") {
  const base = storePath(layout, key);
  if (layout !== 2 || !MONTHLY.includes(key)) return `${base}/${id}.${extension}`;
  const month = monthOf(at);
  if (!month) throw new Error(`A ${key} record needs a valid time to be filed by month.`);
  return `${base}/${month}/${id}.${extension}`;
}
// Whether a folder name is a month folder of a monthly place.
const monthFolder = name => MONTH.test(String(name || ""));
// The layout a vault uses, from Obsidian's vault index (synchronous; plugins call it after the vault loaded).
function layoutOf(app) {
  try {
    followRoot(app);
    const file = app?.vault?.getAbstractFileByPath?.(markerPath());
    return file && file.extension === "json" ? 2 : 1;
  } catch { return 1; }
}
// The same from the adapter (asynchronous; for code that runs before the vault index, and for Node adapters).
// `names` (the vault root's children) sets the root spelling first; without them the adapter lists the vault root.
async function layoutAt(adapter, names = null) {
  try {
    let list = names;
    if (!list && typeof adapter?.list === "function") { try { const listing = await adapter.list(""); list = [...(listing?.folders || []), ...(listing?.files || [])].map(path => String(path).split("/").filter(Boolean).at(-1)); } catch { list = null; } }
    if (list && list.length) setStoreRoot(resolveStoreRoot(list));
    return (await adapter.exists(markerPath())) ? 2 : 1;
  } catch { return 1; }
}
// Whether a path lies inside the store, in either layout (both may exist while a vault moves).
function inStore(path) { return within(path, LEGACY_ROOT) || within(path, ROOT); }
// Whether a path lies inside the store of one layout.
function inLayout(path, layout) { return within(path, rootOf(layout)); }
// Which place a path belongs to: { layout, key, rest } with `rest` the path below the place (month folder included),
// or null outside the store. Longer places win, so history/packs is not history.
function placeOf(path) {
  if (typeof path !== "string") return null;
  for (const layout of [2, 1]) {
    const root = rootOf(layout);
    if (!within(path, root)) continue;
    const relative = path === root ? "" : path.slice(root.length + 1);
    let best = null;
    for (const [key, place] of Object.entries(PLACES)) {
      const folder = place[layout - 1];
      if (!within(relative, folder) || (best && best.folder.length >= folder.length)) continue;
      best = { key, folder };
    }
    if (best) return { layout, key: best.key, rest: relative === best.folder ? "" : relative.slice(best.folder.length + 1) };
    return { layout, key: "", rest: relative };
  }
  return null;
}
// The layout 2 path of a layout 1 file, for the move. `at` is the record's own time; monthly records (events and
// history observations) need it, every other file keeps its name below its new place. Files outside the known places
// keep their path below the new root. Returns "" for paths outside the legacy store.
function migratedPath(legacyPath, at = "") {
  const place = placeOf(legacyPath);
  if (!place || place.layout !== 1) return "";
  if (!place.key) return `${rootOf(2)}/${place.rest}`;
  const base = storePath(2, place.key);
  if (!place.rest) return base;
  if (MONTHLY.includes(place.key) && /^[^/]+\.json$/.test(place.rest) && place.rest !== "README.json") {
    const month = monthOf(at);
    if (!month) throw new Error(`${legacyPath} has no valid time, so it cannot be filed by month.`);
    return `${base}/${month}/${place.rest}`;
  }
  return `${base}/${place.rest}`;
}


// The layout this copy of the core works in. Every plugin bundles its own copy of this module and sets it from the vault
// when it loads (followLayout), so code that resolves a place at call time (place, recordAt, storeRoot) follows a switch
// without a reload. Node code (tests, the agent bridge) keeps layout 1 unless it sets another one.
let active = 1;
const currentLayout = () => active;
function setLayout(layout) { rootOf(layout); const changed = layout !== active; active = layout; return changed; }
const storeRoot = () => rootOf(active);
const place = key => storePath(active, key);
const recordAt = (key, id, at, extension) => recordPath(active, key, id, at, extension);
// Whether a path is a store record of the active layout: `<place>/<id>.<extension>`, and in layout 2 also below a month
// folder of a monthly place. Returns the file name (`<id>.<extension>`) or "".
function recordName(key, path) {
  const base = place(key);
  if (typeof path !== "string" || path === base || !within(path, base)) return "";
  const rest = path.slice(base.length + 1), parts = rest.split("/");
  if (parts.length === 1) return active === 2 && MONTHLY.includes(key) ? "" : rest;
  return parts.length === 2 && active === 2 && MONTHLY.includes(key) && monthFolder(parts[0]) ? parts[1] : "";
}
// The vault file of a record by ID in the active layout (Obsidian's index), or null. In layout 2 a monthly record may sit
// in any month folder, so the month folders are looked through when the record's time is not known.
function recordFile(app, key, id, extension = "json") {
  try {
    const vault = app.vault, base = place(key);
    if (active !== 2 || !MONTHLY.includes(key)) return vault.getAbstractFileByPath(`${base}/${id}.${extension}`) || null;
    for (const folder of vault.getAbstractFileByPath(base)?.children || []) {
      if (!Array.isArray(folder.children) || !monthFolder(folder.name)) continue;
      const file = vault.getAbstractFileByPath(`${folder.path}/${id}.${extension}`);
      if (file) return file;
    }
  } catch { /* An unloading vault has no index. */ }
  return null;
}
// Sets the layout from the vault at load and follows it afterwards: when collaboration/store.json appears or goes (the
// move on this device, or a pull), the layout changes at once and `onSwitch(layout)` refreshes what the plugin cached.
// The marker is the last file of the move, so every moved file is already there when it appears. A plugin that must not
// register vault events before the layout is ready calls initLayout in onload and watchLayout later.
async function initLayout(app) {
  // Obsidian's index answers at once when it already lists the marker; the adapter confirms it.
  setLayout(layoutOf(app));
  const names = childNames(app);
  setLayout(await layoutAt(app?.vault?.adapter, names.length ? names : null));
  return active;
}
function watchLayout(plugin, onSwitch = null) {
  const app = plugin.app;
  let checking = Promise.resolve();
  const check = () => (checking = checking.then(async () => {
    const before = rootName, names = childNames(app);
    const layoutChanged = setLayout(await layoutAt(app?.vault?.adapter, names.length ? names : null));
    if (!layoutChanged && before === rootName) return;
    try { await onSwitch?.(active); } catch (error) { console.error("Orbit: switching the store layout", error); }
  }));
  plugin.layoutCheck = check;
  // The marker appearing or going, or the store root itself renamed (a case-only rename in stage 2), checks again.
  const relevant = path => typeof path === "string" && (path.toLowerCase() === `${lowerRoot}/store.json` || path.toLowerCase() === lowerRoot);
  if (typeof plugin.registerEvent === "function" && typeof app?.vault?.on === "function") for (const name of ["create", "delete", "rename"]) {
    plugin.registerEvent(app.vault.on(name, (file, old) => { if (relevant(file?.path) || relevant(old)) void check(); }));
  }
  return check;
}
async function followLayout(plugin, onSwitch = null) {
  watchLayout(plugin, onSwitch);
  return initLayout(plugin.app);
}

module.exports = { LEGACY_ROOT, ROOT, LAYOUTS, resolveStoreRoot, setStoreRoot, storeRootName, followRoot, markerPath, canonicalPath, spelledLike, within, PLACES, GROUPS, MONTHLY, rootOf, storePath, storePaths, monthOf, recordPath, monthFolder,
  layoutOf, layoutAt, inStore, inLayout, placeOf, migratedPath, currentLayout, setLayout, storeRoot, place, recordAt, recordName, recordFile, initLayout, watchLayout, followLayout };
// The marker as this vault spells the root, read at access time (`const { MARKER } = require(...)` keeps the spelling
// it read; call markerPath() instead).
Object.defineProperty(module.exports, "MARKER", { get: markerPath, enumerable: true });
