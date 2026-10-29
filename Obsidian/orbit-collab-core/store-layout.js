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
//                       (document lifecycle records, from Orbit Collab 0.1.0; layout 1: documents/)
//     state/            what devices and accounts know: accounts/<login>/, devices/, anchors/, index/, conflicts/
//     reports/          agent run reports
//
// A vault uses layout 2 once collaboration/store.json exists. The maintainer's device writes it last, after it moved the
// store (store.migrate), so every build reads the layout from the vault itself and every device agrees after one pull.
// Builds before 0.0.6 know only layout 1, so the move waits until every member runs a build that reads layout 2.
// In layout 2 the journal events and the history observations sit in one folder per month: the UTC month of the record's
// own time (`at`), so every device files a record in the same folder.
// Pure path helpers with no Obsidian imports: Orbit Sync's engine, the agent bridge and Node tests use them as well.

const LEGACY_ROOT = "Agent/collaboration", ROOT = "collaboration", MARKER = `${ROOT}/store.json`, LAYOUTS = Object.freeze([1, 2]);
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
});
// The group folders of layout 2, each with its README, in the order the store's README lists them.
const GROUPS = Object.freeze(["team", "records", "log", "state", "reports"]);
// Places whose records layout 2 files by month (admin receipts by the time of the event they name, document lifecycle
// records by the time of the commit they describe).
const MONTHLY = Object.freeze(["events", "history", "admin", "documents"]);
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

const within = (path, folder) => typeof path === "string" && (path === folder || path.startsWith(`${folder}/`));
function rootOf(layout) {
  if (!LAYOUTS.includes(layout)) throw new Error(`Unknown Orbit store layout ${layout}.`);
  return layout === 2 ? ROOT : LEGACY_ROOT;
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
    const file = app?.vault?.getAbstractFileByPath?.(MARKER);
    return file && file.extension === "json" ? 2 : 1;
  } catch { return 1; }
}
// The same from the adapter (asynchronous; for code that runs before the vault index, and for Node adapters).
async function layoutAt(adapter) {
  try { return (await adapter.exists(MARKER)) ? 2 : 1; } catch { return 1; }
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
  if (!place.key) return `${ROOT}/${place.rest}`;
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
  if (typeof path !== "string" || !path.startsWith(`${base}/`)) return "";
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
  setLayout(await layoutAt(app?.vault?.adapter));
  return active;
}
function watchLayout(plugin, onSwitch = null) {
  const app = plugin.app;
  let checking = Promise.resolve();
  const check = () => (checking = checking.then(async () => {
    if (!setLayout(await layoutAt(app?.vault?.adapter))) return;
    try { await onSwitch?.(active); } catch (error) { console.error("Orbit: switching the store layout", error); }
  }));
  plugin.layoutCheck = check;
  if (typeof plugin.registerEvent === "function" && typeof app?.vault?.on === "function") for (const name of ["create", "delete", "rename"]) {
    plugin.registerEvent(app.vault.on(name, (file, old) => { if (file?.path === MARKER || old === MARKER) void check(); }));
  }
  return check;
}
async function followLayout(plugin, onSwitch = null) {
  watchLayout(plugin, onSwitch);
  return initLayout(plugin.app);
}

module.exports = { LEGACY_ROOT, ROOT, MARKER, LAYOUTS, PLACES, GROUPS, MONTHLY, rootOf, storePath, storePaths, monthOf, recordPath, monthFolder,
  layoutOf, layoutAt, inStore, inLayout, placeOf, migratedPath, currentLayout, setLayout, storeRoot, place, recordAt, recordName, recordFile, initLayout, watchLayout, followLayout };
