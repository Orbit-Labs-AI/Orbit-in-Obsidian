"use strict";

const DEFAULT_SETTINGS = Object.freeze({ margin: true, marginAutoFold: true, marginWidth: 280, showResolved: false });
const MARGIN_WIDTH = Object.freeze({ min: 220, max: 400, step: 10 });
const SHOW_RESOLVED = "orbit-comments-show-resolved";
const showResolvedKey = (login, key = SHOW_RESOLVED) => (login ? `${key}:${login}` : key);
function settingsFrom(data) {
  const source = data && typeof data === "object" && !Array.isArray(data) ? data : {}, width = source.marginWidth;
  return {
    margin: typeof source.margin === "boolean" ? source.margin : DEFAULT_SETTINGS.margin,
    marginAutoFold: typeof source.marginAutoFold === "boolean" ? source.marginAutoFold : DEFAULT_SETTINGS.marginAutoFold,
    marginWidth: Number.isInteger(width) && width >= MARGIN_WIDTH.min && width <= MARGIN_WIDTH.max ? width : DEFAULT_SETTINGS.marginWidth,
    showResolved: typeof source.showResolved === "boolean" ? source.showResolved : DEFAULT_SETTINGS.showResolved,
  };
}
function storedValues(settings) { const { showResolved: _showResolved, ...stored } = settings; return stored; }
function storedChoice(app, key) {
  try { return app?.loadLocalStorage?.(key); } catch { return null; }
}
function deviceSettings(app, data, login = "", key = SHOW_RESOLVED) {
  const own = login ? storedChoice(app, showResolvedKey(login, key)) : null, stored = typeof own === "boolean" ? own : storedChoice(app, key);
  return { showResolved: typeof stored === "boolean" ? stored : settingsFrom(data).showResolved };
}
function saveDeviceSettings(app, settings, login = "", key = SHOW_RESOLVED) {
  const showResolved = Boolean(settings?.showResolved);
  try { app?.saveLocalStorage?.(showResolvedKey(login, key), showResolved); } catch { return { showResolved }; }
  return { showResolved };
}
module.exports = { DEFAULT_SETTINGS, MARGIN_WIDTH, settingsFrom, storedValues, deviceSettings, saveDeviceSettings };
