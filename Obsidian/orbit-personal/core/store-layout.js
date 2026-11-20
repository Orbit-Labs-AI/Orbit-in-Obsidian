"use strict";
// Where Orbit keeps its files in the vault: one folder at the vault root, Orbit/. What the person opens is at its top;
// what only the plugins read is in Orbit/data/.
//
//   Orbit/
//     store.json                          the marker: {"schema": 1, "store": "orbit-personal", "layout": 1}
//     README.md                           what this folder holds (store-pages.js)
//     任务.md                              the default place of a new task list
//     画布/                                canvases exported from Board
//     data/
//       scope.json                        the folders read for checkboxes, when the person changed the default
//       history/<YYYY-MM>/<device>.jsonl  task changes, appended by that device
//       explorer/<YYYY-MM>/<device>.jsonl Split View's change history, appended by that device
//       state/<name>--<device>.json       what follows the person to their other devices
//       state/whiteboard--<device>.jsonl  whiteboard positions
//
// A device writes only files that carry its own device ID, so two devices of the person never write the same file;
// readers combine the devices' files. The month of a file is the UTC month of the time it records, so every device
// files a record in the same month folder. Delegates store-layout primitives to orbit-core/storage/store-layout.

const {
  MONTH,
  withinFolder,
  monthOf,
  monthFolder,
  validStateName,
  validDeviceId,
  stateFileIn,
  parseStateFile,
} = require("../../orbit-core/storage/store-layout");

const ROOT = "Orbit", LAYOUT = 1;
// The marker's content. Its presence at markerPath() says that Orbit/ is this store.
const STORE_MARKER = Object.freeze({ schema: 1, store: "orbit-personal", layout: LAYOUT });
// Every place by key. Folders have no trailing slash.
const PLACES = Object.freeze({
  root: ROOT,
  marker: `${ROOT}/store.json`,
  readme: `${ROOT}/README.md`,
  tasks: `${ROOT}/任务.md`,
  canvases: `${ROOT}/画布`,
  data: `${ROOT}/data`,
  scope: `${ROOT}/data/scope.json`,
  history: `${ROOT}/data/history`,
  explorer: `${ROOT}/data/explorer`,
  state: `${ROOT}/data/state`,
});
// The places that are folders, and of them the places whose files are filed by month.
const FOLDERS = Object.freeze(["root", "canvases", "data", "history", "explorer", "state"]);
const MONTHLY = Object.freeze(["history", "explorer"]);
const has = (object, key) => typeof key === "string" && Object.prototype.hasOwnProperty.call(object, key);

// The path of a place. A key that is not in PLACES throws, so a use of a place that no longer exists shows at once.
function place(key) {
  if (!has(PLACES, key)) throw new Error(`Unknown Orbit store place ${key}.`);
  return PLACES[key];
}
const storeRootName = () => ROOT;
const storeRoot = () => ROOT;
const markerPath = () => PLACES.marker;
// The marker file's text, and whether a parsed store.json is this store's marker.
const markerText = () => `${JSON.stringify(STORE_MARKER, null, 2)}\n`;
const isMarker = value => Boolean(value) && typeof value === "object" && value.schema === STORE_MARKER.schema && value.store === STORE_MARKER.store && value.layout === STORE_MARKER.layout;

const within = withinFolder;
// Whether a path is the store or inside it, and whether it is in the part that only the plugins read.
const inStore = path => within(path, ROOT);
const inData = path => within(path, PLACES.data);

// The month folder of history or explorer for a time: <place>/<YYYY-MM>.
function monthPath(key, at) {
  if (!MONTHLY.includes(key)) throw new Error(`Orbit store place ${key} is not filed by month.`);
  const month = monthOf(at);
  if (!month) throw new Error(`A ${key} file needs a valid time to be filed by month.`);
  return `${PLACES[key]}/${month}`;
}
// A device's file of history or explorer for the month of a time: <place>/<YYYY-MM>/<device>.jsonl.
function deviceFile(key, device, at) {
  if (!validDeviceId(device)) throw new Error(`Invalid device ID ${device}.`);
  return `${monthPath(key, at)}/${device}.jsonl`;
}
// What a path is as a device's file of history or explorer: { month, device }, or null when it is not one.
function deviceFileOf(key, path) {
  if (!MONTHLY.includes(key) || typeof path !== "string" || !path.startsWith(`${PLACES[key]}/`)) return null;
  const parts = path.slice(PLACES[key].length + 1).split("/");
  if (parts.length !== 2 || !MONTH.test(parts[0]) || !parts[1].endsWith(".jsonl")) return null;
  const device = parts[1].slice(0, -".jsonl".length);
  return validDeviceId(device) ? { month: parts[0], device } : null;
}
// A device's state file: <state>/<name>--<device>.<extension> (whiteboard positions use the extension "jsonl").
function stateFile(name, device, extension = "json") {
  return stateFileIn(PLACES.state, name, device, extension);
}
// What a path is as a state file: { name, device, extension }, or null when it is not one.
function stateFileOf(path) {
  if (typeof path !== "string" || !path.startsWith(`${PLACES.state}/`)) return null;
  const parsed = parseStateFile(path.slice(PLACES.state.length + 1));
  return parsed ? { name: parsed.name, device: parsed.device, extension: parsed.extension } : null;
}
// Where a file of a folder place goes: <place>/<id>.<extension>, and for history and explorer below the month folder
// of `at` (<place>/<YYYY-MM>/<id>.<extension>). `layout` must be this store's layout.
function recordPath(layout, key, id, at, extension = "json") {
  if (layout !== LAYOUT) throw new Error(`Unknown Orbit store layout ${layout}.`);
  if (!FOLDERS.includes(key)) throw new Error(`Orbit store place ${key} is not a folder.`);
  return `${MONTHLY.includes(key) ? monthPath(key, at) : PLACES[key]}/${id}.${extension}`;
}
const recordAt = (key, id, at, extension) => recordPath(LAYOUT, key, id, at, extension);

// The store has one layout. These keep the interface of plugins that ask for the layout or follow it.
const currentLayout = () => LAYOUT;
const layoutOf = () => LAYOUT;
function setLayout(layout) {
  if (layout !== LAYOUT) throw new Error(`Unknown Orbit store layout ${layout}.`);
  return false;
}
const watchLayout = () => async () => LAYOUT;
const followLayout = async () => LAYOUT;

module.exports = { ROOT, LAYOUT, STORE_MARKER, PLACES, MONTHLY, place, storeRootName, storeRoot, markerPath, markerText, isMarker, within, inStore, inData,
  monthOf, monthFolder, monthPath, deviceFile, deviceFileOf, stateFile, stateFileOf, recordPath, recordAt,
  currentLayout, layoutOf, setLayout, watchLayout, followLayout };
