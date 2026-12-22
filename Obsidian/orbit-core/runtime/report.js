"use strict";

function reportRecord(app, record, error) {
  try {
    if (typeof app?.orbitDiagnostics?.push === "function") { app.orbitDiagnostics.push(record); return; }
  } catch {}
  globalThis.console?.error?.(error ?? record);
}

module.exports = { reportRecord };
