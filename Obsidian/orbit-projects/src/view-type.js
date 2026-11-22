"use strict";

const VIEW_TYPE = "orbit-projects";
const VIEW_ICON = "folder-git-2";
const RIBBON_TITLE = "Orbit Projects";
const VIEW_PREFS_STORAGE_PREFIX = "orbit-projects-view:";
const VIEW_PREFS_VERSION = 1;

const viewPrefsKey = actor => `${VIEW_PREFS_STORAGE_PREFIX}${String(actor || "").toLowerCase() || "local"}`;

function storedViewProject(app, actor) {
  try {
    const stored = JSON.parse(app?.loadLocalStorage?.(viewPrefsKey(actor)) || "null");
    return stored?.v === VIEW_PREFS_VERSION && typeof stored.project === "string" ? stored.project : "";
  } catch {
    return "";
  }
}

module.exports = { VIEW_TYPE, VIEW_ICON, RIBBON_TITLE, VIEW_PREFS_STORAGE_PREFIX, VIEW_PREFS_VERSION, viewPrefsKey, storedViewProject };
