"use strict";

const SOURCES = Symbol.for("orbit.history-sources.v1");

function sourcesOf(app) {
  if (!app || typeof app !== "object") return null;
  if (!Array.isArray(app[SOURCES])) {
    try { Object.defineProperty(app, SOURCES, { value: [], configurable: true }); } catch { return null; }
  }
  return app[SOURCES];
}

function registerHistorySource(app, source) {
  if (!source || typeof source.versions !== "function") throw new TypeError("A history source gives versions(path, basis).");
  const list = sourcesOf(app);
  if (!list) return () => {};
  list.push(source);
  return () => { const at = list.indexOf(source); if (at !== -1) list.splice(at, 1); };
}

function historySource(app) {
  const list = app && typeof app === "object" && Array.isArray(app[SOURCES]) ? app[SOURCES] : null;
  return list && list.length ? list[list.length - 1] : null;
}

module.exports = { registerHistorySource, historySource };
