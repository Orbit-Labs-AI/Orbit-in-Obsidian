"use strict";

const {
  MONTH,
  withinFolder,
  monthOf,
  monthFolder,
  validDeviceId,
  stateFileIn,
  parseStateFile,
} = require("../../orbit-core/storage/store-layout");

const ROOT = "Orbit", LAYOUT = 1;
const STORE_MARKER = Object.freeze({ schema: 1, store: "orbit-personal", layout: LAYOUT });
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
  comments: `${ROOT}/data/comments`,
});
const FOLDERS = Object.freeze(["root", "canvases", "data", "history", "explorer", "state", "comments"]);
const MONTHLY = Object.freeze(["history", "explorer", "comments"]);
const has = (object, key) => typeof key === "string" && Object.prototype.hasOwnProperty.call(object, key);

function place(key) {
  if (!has(PLACES, key)) throw new Error(`Unknown Orbit store place ${key}.`);
  return PLACES[key];
}
const storeRootName = () => ROOT;
const storeRoot = () => ROOT;
const markerPath = () => PLACES.marker;
const markerText = () => `${JSON.stringify(STORE_MARKER, null, 2)}\n`;
const isMarker = value => Boolean(value) && typeof value === "object" && value.schema === STORE_MARKER.schema && value.store === STORE_MARKER.store && value.layout === STORE_MARKER.layout;

const within = withinFolder;
const inStore = path => within(path, ROOT);
const inData = path => within(path, PLACES.data);

function monthPath(key, at) {
  if (!MONTHLY.includes(key)) throw new Error(`Orbit store place ${key} is not filed by month.`);
  const month = monthOf(at);
  if (!month) throw new Error(`A ${key} file needs a valid time to be filed by month.`);
  return `${PLACES[key]}/${month}`;
}
function deviceFile(key, device, at) {
  if (!validDeviceId(device)) throw new Error(`Invalid device ID ${device}.`);
  return `${monthPath(key, at)}/${device}.jsonl`;
}
function deviceFileOf(key, path) {
  if (!MONTHLY.includes(key) || typeof path !== "string" || !path.startsWith(`${PLACES[key]}/`)) return null;
  const parts = path.slice(PLACES[key].length + 1).split("/");
  if (parts.length !== 2 || !MONTH.test(parts[0]) || !parts[1].endsWith(".jsonl")) return null;
  const device = parts[1].slice(0, -".jsonl".length);
  return validDeviceId(device) ? { month: parts[0], device } : null;
}
function stateFile(name, device, extension = "json") {
  return stateFileIn(PLACES.state, name, device, extension);
}
function stateFileOf(path) {
  if (typeof path !== "string" || !path.startsWith(`${PLACES.state}/`)) return null;
  const parsed = parseStateFile(path.slice(PLACES.state.length + 1));
  return parsed ? { name: parsed.name, device: parsed.device, extension: parsed.extension } : null;
}
function recordPath(layout, key, id, at, extension = "json") {
  if (layout !== LAYOUT) throw new Error(`Unknown Orbit store layout ${layout}.`);
  if (!FOLDERS.includes(key)) throw new Error(`Orbit store place ${key} is not a folder.`);
  return `${MONTHLY.includes(key) ? monthPath(key, at) : PLACES[key]}/${id}.${extension}`;
}
const recordAt = (key, id, at, extension) => recordPath(LAYOUT, key, id, at, extension);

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
