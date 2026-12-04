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

const ROOT = "Orbit", LAYOUT = 1, MIGRATED_SCHEMA = 2;
const STORE_MARKER = Object.freeze({ schema: 1, store: "orbit-personal", layout: LAYOUT });
const PLACES = Object.freeze({
  root: ROOT,
  marker: `${ROOT}/store.json`,
  readme: `${ROOT}/README.md`,
  tasks: `${ROOT}/任务.md`,
  projects: `${ROOT}/projects.json`,
  canvases: `${ROOT}/画布`,
  data: `${ROOT}/data`,
  scope: `${ROOT}/data/scope.json`,
  docMeta: `${ROOT}/data/doc-meta.json`,
  attachments: `${ROOT}/data/attachments.json`,
  tasksDb: `${ROOT}/data/tasks`,
  choices: `${ROOT}/data/choices`,
  publications: `${ROOT}/data/publications`,
  history: `${ROOT}/data/history`,
  explorer: `${ROOT}/data/explorer`,
  state: `${ROOT}/data/state`,
  comments: `${ROOT}/data/comments`,
});
const FOLDERS = Object.freeze(["root", "canvases", "data", "tasksDb", "choices", "publications", "history", "explorer", "state", "comments"]);
const MONTHLY = Object.freeze(["tasksDb", "history", "explorer", "comments"]);
const has = (object, key) => typeof key === "string" && Object.prototype.hasOwnProperty.call(object, key);

function place(key) {
  if (!has(PLACES, key)) throw new Error(`Unknown Orbit store place ${key}.`);
  return PLACES[key];
}
const storeRootName = () => ROOT;
const storeRoot = () => ROOT;
const markerPath = () => PLACES.marker;
const markerText = (extra = null) => `${JSON.stringify(extra && typeof extra === "object" ? { ...STORE_MARKER, ...extra } : STORE_MARKER, null, 2)}\n`;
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
function stateFile(name, device, extension = "json") { return stateFileIn(PLACES.state, name, device, extension); }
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

async function ensureFolder(vault, folder) {
  const parts = String(folder || "").split("/").filter(Boolean);
  let cur = "";
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    if (vault?.getAbstractFileByPath?.(cur)) continue;
    try {
      if (typeof vault?.adapter?.exists === "function" && await vault.adapter.exists(cur)) continue;
      if (typeof vault?.createFolder === "function") await vault.createFolder(cur);
      else if (typeof vault?.adapter?.mkdir === "function") await vault.adapter.mkdir(cur);
    } catch (error) {
      const msg = String(error?.message || error || "");
      if (!/already exists|EEXIST/i.test(msg)) throw error;
    }
  }
}

module.exports = {
  ROOT, LAYOUT, MIGRATED_SCHEMA, STORE_MARKER, PLACES, FOLDERS, MONTHLY,
  place, storeRootName, storeRoot, markerPath, markerText, isMarker, within, inStore, inData,
  monthOf, monthFolder, monthPath, deviceFile, deviceFileOf, stateFile, stateFileOf, recordPath, recordAt, ensureFolder,
};
