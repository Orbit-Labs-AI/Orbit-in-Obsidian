"use strict";

const { errorFields } = require("./error-fields");

const POST_PROCESSOR_FAILED_EVENT = "markdown.post-processor-failed";
const POST_PROCESSOR_REPORT_INTERVAL_MS = 60000;
const POST_PROCESSOR_MESSAGES_KEPT = 50;
const reports = new WeakMap();

const steadyNow = () => (typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now());

function deliver(app, plugin, error, data) {
  try {
    if (typeof app?.orbitDiagnostics?.push === "function") {
      app.orbitDiagnostics.push({ plugin, level: "error", event: POST_PROCESSOR_FAILED_EVENT, data });
      return;
    }
  } catch {}
  globalThis.console?.error?.(error);
}

function report(app, plugin, error, at) {
  const fields = errorFields(error), holder = app && typeof app === "object" ? app : globalThis, key = `${plugin}\u0000${fields.message}`;
  let known = reports.get(holder);
  if (!known) reports.set(holder, (known = new Map()));
  const last = known.get(key);
  if (last && at - last.at < POST_PROCESSOR_REPORT_INTERVAL_MS) { last.suppressed += 1; return; }
  known.delete(key);
  known.set(key, { at, suppressed: 0 });
  while (known.size > POST_PROCESSOR_MESSAGES_KEPT) known.delete(known.keys().next().value);
  deliver(app, plugin, error, last?.suppressed ? { suppressed: last.suppressed, error: fields } : { error: fields });
}

function guardedPostProcessor(app, plugin, fn, { now = steadyNow } = {}) {
  if (typeof plugin !== "string" || !plugin) throw new TypeError("guardedPostProcessor needs the plugin's ID.");
  if (typeof fn !== "function") throw new TypeError("guardedPostProcessor needs a post-processor function.");
  const failed = error => { report(app, plugin, error, now()); };
  return function guarded(...args) {
    let result;
    try { result = fn.apply(this, args); } catch (error) { failed(error); return undefined; }
    return typeof result?.then === "function" ? Promise.resolve(result).catch(failed) : result;
  };
}

module.exports = { POST_PROCESSOR_FAILED_EVENT, POST_PROCESSOR_REPORT_INTERVAL_MS, POST_PROCESSOR_MESSAGES_KEPT, guardedPostProcessor };
