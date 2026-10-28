"use strict";
// Where the suite keeps its records (Orbit Collab 0.0.6). Layout 1 keeps every record flat in Agent/collaboration/, as
// every build before 0.0.6 does. Layout 2 is the store at the vault root, collaboration/, grouped by what the records are:
//
//   collaboration/
//     store.json        the layout marker (below)
//     team/             team settings and people: team.json, scope.json (layout 1: settings.json), members.json, folders/
//     records/          what people open: tasks/ and tasks.base, decisions/, canvases/, releases/
//     log/              the append-only log: events/<YYYY-MM>/, history/<YYYY-MM>/, packs/events/, packs/history/,
//                       purged/, flags/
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
  accounts: ["accounts", "state/accounts"],
  devices: ["devices", "state/devices"],
  anchors: ["anchors", "state/anchors"],
  index: ["index", "state/index"],
  conflicts: ["conflicts", "state/conflicts"],
  reports: ["reports", "reports"],
});
// The group folders of layout 2, each with its README, in the order the store's README lists them.
const GROUPS = Object.freeze(["team", "records", "log", "state", "reports"]);
// Places whose records layout 2 files by month.
const MONTHLY = Object.freeze(["events", "history"]);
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

module.exports = { LEGACY_ROOT, ROOT, MARKER, LAYOUTS, PLACES, GROUPS, MONTHLY, rootOf, storePath, storePaths, monthOf, recordPath, monthFolder,
  layoutOf, layoutAt, inStore, inLayout, placeOf, migratedPath };
