"use strict";

const { windowTiming } = require("../runtime/frame");
const { windowOf } = require("../runtime/visibility");
let _uStore = null;
const atomicWriteFile = (adapter, filePath, text, opts) => (_uStore ||= require("./unified-store")).atomicWriteFile(adapter, filePath, text, opts);

const VIEW_SNAPSHOT_MAX_BYTES = 262144;
const FILE_SNAPSHOT_MAX_BYTES = 4194304;
const SNAPSHOT_IDLE_TIMEOUT_MS = 2000;
const SNAPSHOT_FORMAT = 1;
const VIEW_SNAPSHOT_KEY_PREFIX = "orbit-view-snapshot";
const FILE_SNAPSHOT_FOLDER = "snapshots";
const SAFE_FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SNAP_KEY = Symbol.for("orbit.viewSnapshot.v1");
const storeHost = (globalThis[SNAP_KEY] ||= { byApp: new WeakMap(), detached: new Map() });

function storedRecord(app, id) {
  let records = app && typeof app === "object" ? storeHost.byApp.get(app) : storeHost.detached;
  if (!records) { records = new Map(); storeHost.byApp.set(app, records); }
  let rec = records.get(id);
  if (!rec) { rec = { knownSig: undefined, chain: Promise.resolve() }; records.set(id, rec); }
  return rec;
}

function reportSnapshot(app, level, event, data, failure) {
  if (!app || typeof app !== "object") return;
  try {
    const { sinkOf, errorFields } = require("../runtime/diagnostics");
    sinkOf(app).push({ plugin: data?.plugin || "orbit", level, event, data: level === "error" ? { ...data, error: errorFields(failure) } : data });
  } catch {}
}

function utf8Bytes(text) {
  if (typeof Buffer !== "undefined" && typeof Buffer.byteLength === "function") return Buffer.byteLength(text, "utf8");
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const u = text.charCodeAt(i);
    if (u < 0x80) bytes += 1;
    else if (u < 0x800) bytes += 2;
    else if (u >= 0xd800 && u <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i += 1; }
    else bytes += 3;
  }
  return bytes;
}

function signatureOf(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length}:${h.toString(16).padStart(8, "0")}`;
}

function versionText(v) {
  if (v === undefined || v === null || v === "") throw new TypeError("A snapshot needs the version of its model.");
  return String(v);
}

function readEnvelope(env, version, account, device) {
  if (!env || typeof env !== "object" || env.v !== SNAPSHOT_FORMAT || String(env.version) !== version) return null;
  if ((typeof env.account === "string" ? env.account : "") !== account) return null;
  if (device !== undefined && env.device !== device) return null;
  return Number.isFinite(env.at) && Object.prototype.hasOwnProperty.call(env, "model") ? env : null;
}

function snapshotWriter(app, { maxBytes, describe, store, stored }) {
  const timing = windowTiming(windowOf(app));
  const state = { pending: false, model: undefined, at: 0, cancelIdle: null, disposed: false, warnedTooLarge: false };

  function flushPending() {
    state.cancelIdle?.(); state.cancelIdle = null;
    if (!state.pending) return null;
    const model = state.model, at = state.at;
    state.pending = false; state.model = undefined;
    let modelText = null;
    try { const s = JSON.stringify(model); modelText = typeof s === "string" ? s : null; }
    catch (error) { reportSnapshot(app, "error", "snapshot.serialize-failed", describe(), error); return null; }
    if (modelText === null) return null;
    const sig = signatureOf(modelText);
    if (sig === stored.knownSig) return null;
    const info = describe(), devField = info.device === undefined ? "" : `,"device":${JSON.stringify(info.device)}`;
    const text = `{"v":${SNAPSHOT_FORMAT},"version":${JSON.stringify(info.version)},"account":${JSON.stringify(info.account)}${devField},"at":${JSON.stringify(at)},"sig":${JSON.stringify(sig)},"model":${modelText}}`;
    const bytes = utf8Bytes(text);
    if (bytes > maxBytes) {
      if (!state.warnedTooLarge) reportSnapshot(app, "warn", "snapshot.too-large", { ...info, bytes, maxBytes });
      state.warnedTooLarge = true;
      return null;
    }
    const previousSig = stored.knownSig;
    stored.knownSig = sig;
    return store({ model, at, sig, text, previousSig });
  }

  return {
    state, flushPending,
    write(model) {
      if (state.disposed) return;
      if (model === undefined) throw new TypeError("A snapshot model must be JSON data.");
      state.pending = true; state.model = model; state.at = timing.wallNow();
      if (!state.cancelIdle) state.cancelIdle = timing.whenIdle(flushPending, SNAPSHOT_IDLE_TIMEOUT_MS);
    },
    pendingSnapshot: () => (state.pending ? { model: state.model, at: state.at } : null),
    dropPending() { state.cancelIdle?.(); state.cancelIdle = null; state.pending = false; state.model = undefined; },
  };
}

function viewSnapshot(app, { plugin, view, account = "", version, maxBytes = VIEW_SNAPSHOT_MAX_BYTES } = {}) {
  if (typeof plugin !== "string" || !plugin) throw new TypeError("viewSnapshot needs the plugin id.");
  if (typeof view !== "string" || !view) throw new TypeError("viewSnapshot needs the view name.");
  const versionKey = versionText(version), accountKey = typeof account === "string" ? account : "";
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : VIEW_SNAPSHOT_MAX_BYTES;
  const key = [VIEW_SNAPSHOT_KEY_PREFIX, plugin, view, ...(accountKey ? [accountKey] : [])].map(encodeURIComponent).join(":");
  const describe = () => ({ plugin, view, version: versionKey, account: accountKey });
  const stored = storedRecord(app, `view:${key}`);
  const writer = snapshotWriter(app, {
    maxBytes: limit, describe, stored,
    store({ model, at, sig, previousSig }) {
      try {
        if (typeof app?.saveLocalStorage !== "function") throw new Error("Local storage is unavailable.");
        app.saveLocalStorage(key, { v: SNAPSHOT_FORMAT, version: versionKey, account: accountKey, at, sig, model });
      } catch (error) { stored.knownSig = previousSig; reportSnapshot(app, "error", "snapshot.write-failed", describe(), error); }
      return null;
    },
  });
  return {
    key,
    read() {
      const pending = writer.pendingSnapshot();
      if (pending) return pending;
      let env = null;
      try { env = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(key) : null; } catch { return null; }
      const valid = readEnvelope(env, versionKey, accountKey);
      if (!valid) return null;
      stored.knownSig = typeof valid.sig === "string" ? valid.sig : undefined;
      return { model: valid.model, at: valid.at };
    },
    write: model => writer.write(model),
    clear() {
      writer.dropPending(); stored.knownSig = null;
      try { app?.saveLocalStorage?.(key, null); } catch (error) { reportSnapshot(app, "error", "snapshot.clear-failed", describe(), error); }
    },
    flush: () => writer.flushPending(),
    dispose() { if (writer.state.disposed) return; writer.flushPending(); writer.state.disposed = true; },
  };
}

function fileSnapshot(app, { plugin, name, version, account = "", device, maxBytes = FILE_SNAPSHOT_MAX_BYTES } = {}) {
  if (typeof plugin !== "string" || !SAFE_FILE_SEGMENT.test(plugin)) throw new TypeError("fileSnapshot needs the plugin id.");
  if (typeof name !== "string" || !SAFE_FILE_SEGMENT.test(name)) throw new TypeError("fileSnapshot needs a file name of letters, digits, dots, dashes or underscores.");
  if (typeof device !== "string" || !SAFE_FILE_SEGMENT.test(device)) throw new TypeError("fileSnapshot needs this device's id, of letters, digits, dots, dashes or underscores.");
  const versionKey = versionText(version), accountKey = typeof account === "string" ? account : "";
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : FILE_SNAPSHOT_MAX_BYTES;
  const configDir = typeof app?.vault?.configDir === "string" && app.vault.configDir ? app.vault.configDir : ".obsidian";
  const folder = `${configDir}/plugins/${plugin}/${FILE_SNAPSHOT_FOLDER}`, path = `${folder}/${name}.${device}.json`;
  const adapter = () => app?.vault?.adapter || null;
  const describe = () => ({ plugin, name, version: versionKey, account: accountKey, device });
  const stored = storedRecord(app, `file:${path}`);
  const queue = step => (stored.chain = stored.chain.then(step).catch(error => reportSnapshot(app, "error", "snapshot.write-failed", describe(), error)));
  const writer = snapshotWriter(app, {
    maxBytes: limit, describe, stored,
    store({ text }) {
      return queue(async () => {
        try {
          const files = adapter();
          if (!files || typeof files.write !== "function") throw new Error("The vault adapter cannot write files.");
          await atomicWriteFile(files, path, text);
        } catch (error) { stored.knownSig = undefined; throw error; }
      });
    },
  });
  return {
    path,
    async read() {
      const pending = writer.pendingSnapshot();
      if (pending) return pending;
      await stored.chain;
      const files = adapter();
      if (!files || typeof files.read !== "function") return null;
      let env = null;
      try {
        if (typeof files.exists === "function" && !(await files.exists(path))) { if (!writer.state.pending) stored.knownSig = null; return null; }
        env = JSON.parse(await files.read(path));
      } catch { return null; }
      const valid = readEnvelope(env, versionKey, accountKey, device);
      if (!valid) return null;
      if (!writer.state.pending) stored.knownSig = typeof valid.sig === "string" ? valid.sig : undefined;
      return { model: valid.model, at: valid.at };
    },
    write: model => writer.write(model),
    clear() {
      writer.dropPending(); stored.knownSig = null;
      return queue(async () => {
        const files = adapter();
        if (!files?.remove || (typeof files.exists === "function" && !(await files.exists(path)))) return;
        await files.remove(path);
      });
    },
    flush() { writer.flushPending(); return stored.chain; },
    dispose() { if (!writer.state.disposed) { writer.flushPending(); writer.state.disposed = true; } return stored.chain; },
  };
}

module.exports = { VIEW_SNAPSHOT_MAX_BYTES, FILE_SNAPSHOT_MAX_BYTES, SNAPSHOT_IDLE_TIMEOUT_MS, SNAPSHOT_FORMAT, VIEW_SNAPSHOT_KEY_PREFIX, FILE_SNAPSHOT_FOLDER, viewSnapshot, fileSnapshot };
