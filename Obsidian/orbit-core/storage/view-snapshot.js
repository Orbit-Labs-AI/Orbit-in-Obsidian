"use strict";

const { windowTiming } = require("../runtime/frame");
const { windowOf } = require("../runtime/visibility");

const VIEW_SNAPSHOT_MAX_BYTES = 262144;
const FILE_SNAPSHOT_MAX_BYTES = 4194304;
const SNAPSHOT_IDLE_TIMEOUT_MS = 2000;
const SNAPSHOT_FORMAT = 1;
const VIEW_SNAPSHOT_KEY_PREFIX = "orbit-view-snapshot";
const FILE_SNAPSHOT_FOLDER = "snapshots";
const SAFE_FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const storedByApp = new WeakMap();
const storedWithoutApp = new Map();

function storedRecord(app, id) {
  let records = app && typeof app === "object" ? storedByApp.get(app) : storedWithoutApp;
  if (!records) {
    records = new Map();
    storedByApp.set(app, records);
  }
  let record = records.get(id);
  if (!record) {
    record = { knownSig: undefined, chain: Promise.resolve() };
    records.set(id, record);
  }
  return record;
}

function reportSnapshot(app, level, event, data, failure) {
  if (!app || typeof app !== "object") return;
  try {
    const { sinkOf, errorFields } = require("../runtime/diagnostics");
    const fields = level === "error" ? { ...data, error: errorFields(failure) } : data;
    sinkOf(app).push({ plugin: data?.plugin || "orbit", level, event, data: fields });
  } catch { return; }
}

function utf8Bytes(text) {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; index += 1; }
      else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

function signatureOf(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length}:${hash.toString(16).padStart(8, "0")}`;
}

function versionText(version) {
  if (version === undefined || version === null || version === "") throw new TypeError("A snapshot needs the version of its model.");
  return String(version);
}

function envelopeText({ version, account, device, at, sig }, modelText) {
  const deviceField = device === undefined ? "" : `,"device":${JSON.stringify(device)}`;
  return `{"v":${SNAPSHOT_FORMAT},"version":${JSON.stringify(version)},"account":${JSON.stringify(account)}${deviceField},"at":${JSON.stringify(at)},"sig":${JSON.stringify(sig)},"model":${modelText}}`;
}

function readEnvelope(envelope, version, account, device) {
  if (!envelope || typeof envelope !== "object") return null;
  if (envelope.v !== SNAPSHOT_FORMAT || String(envelope.version) !== version) return null;
  if ((typeof envelope.account === "string" ? envelope.account : "") !== account) return null;
  if (device !== undefined && envelope.device !== device) return null;
  if (!Number.isFinite(envelope.at) || !Object.prototype.hasOwnProperty.call(envelope, "model")) return null;
  return envelope;
}

function serializedModel(app, model, data) {
  try {
    const text = JSON.stringify(model);
    return typeof text === "string" ? text : null;
  } catch (error) {
    reportSnapshot(app, "error", "snapshot.serialize-failed", data, error);
    return null;
  }
}

function snapshotWriter(app, { maxBytes, describe, store, stored }) {
  const timing = windowTiming(windowOf(app));
  const state = { pending: false, model: undefined, at: 0, cancelIdle: null, disposed: false, warnedTooLarge: false };

  function flushPending() {
    state.cancelIdle?.();
    state.cancelIdle = null;
    if (!state.pending) return null;
    const model = state.model;
    const at = state.at;
    state.pending = false;
    state.model = undefined;
    const modelText = serializedModel(app, model, describe());
    if (modelText === null) return null;
    const sig = signatureOf(modelText);
    if (sig === stored.knownSig) return null;
    const text = envelopeText({ ...describe(), at, sig }, modelText);
    const bytes = utf8Bytes(text);
    if (bytes > maxBytes) {
      if (!state.warnedTooLarge) reportSnapshot(app, "warn", "snapshot.too-large", { ...describe(), bytes, maxBytes });
      state.warnedTooLarge = true;
      return null;
    }
    const previousSig = stored.knownSig;
    stored.knownSig = sig;
    return store({ model, at, sig, text, previousSig });
  }

  return {
    state,
    flushPending,
    write(model) {
      if (state.disposed) return;
      if (model === undefined) throw new TypeError("A snapshot model must be JSON data.");
      state.pending = true;
      state.model = model;
      state.at = timing.wallNow();
      if (!state.cancelIdle) state.cancelIdle = timing.whenIdle(flushPending, SNAPSHOT_IDLE_TIMEOUT_MS);
    },
    pendingSnapshot() {
      return state.pending ? { model: state.model, at: state.at } : null;
    },
    dropPending() {
      state.cancelIdle?.();
      state.cancelIdle = null;
      state.pending = false;
      state.model = undefined;
    },
  };
}

function viewSnapshot(app, { plugin, view, account = "", version, maxBytes = VIEW_SNAPSHOT_MAX_BYTES } = {}) {
  if (typeof plugin !== "string" || !plugin) throw new TypeError("viewSnapshot needs the plugin id.");
  if (typeof view !== "string" || !view) throw new TypeError("viewSnapshot needs the view name.");
  const versionKey = versionText(version);
  const accountKey = typeof account === "string" ? account : "";
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : VIEW_SNAPSHOT_MAX_BYTES;
  const key = [VIEW_SNAPSHOT_KEY_PREFIX, plugin, view, ...(accountKey ? [accountKey] : [])].map(encodeURIComponent).join(":");
  const describe = () => ({ plugin, view, version: versionKey, account: accountKey });
  const stored = storedRecord(app, `view:${key}`);
  const writer = snapshotWriter(app, {
    maxBytes: limit,
    describe,
    stored,
    store({ model, at, sig, previousSig }) {
      try {
        if (typeof app?.saveLocalStorage !== "function") throw new Error("Local storage is unavailable.");
        app.saveLocalStorage(key, { v: SNAPSHOT_FORMAT, version: versionKey, account: accountKey, at, sig, model });
      } catch (error) {
        stored.knownSig = previousSig;
        reportSnapshot(app, "error", "snapshot.write-failed", describe(), error);
      }
      return null;
    },
  });

  return {
    key,
    read() {
      const pending = writer.pendingSnapshot();
      if (pending) return pending;
      let envelope = null;
      try { envelope = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(key) : null; }
      catch { return null; }
      const valid = readEnvelope(envelope, versionKey, accountKey);
      if (!valid) return null;
      stored.knownSig = typeof valid.sig === "string" ? valid.sig : undefined;
      return { model: valid.model, at: valid.at };
    },
    write(model) { writer.write(model); },
    clear() {
      writer.dropPending();
      stored.knownSig = null;
      try { app?.saveLocalStorage?.(key, null); } catch (error) { reportSnapshot(app, "error", "snapshot.clear-failed", describe(), error); }
    },
    flush() { writer.flushPending(); },
    dispose() {
      if (writer.state.disposed) return;
      writer.flushPending();
      writer.state.disposed = true;
    },
  };
}

function fileSnapshot(app, { plugin, name, version, account = "", device, maxBytes = FILE_SNAPSHOT_MAX_BYTES } = {}) {
  if (typeof plugin !== "string" || !SAFE_FILE_SEGMENT.test(plugin)) throw new TypeError("fileSnapshot needs the plugin id.");
  if (typeof name !== "string" || !SAFE_FILE_SEGMENT.test(name)) throw new TypeError("fileSnapshot needs a file name of letters, digits, dots, dashes or underscores.");
  if (typeof device !== "string" || !SAFE_FILE_SEGMENT.test(device)) throw new TypeError("fileSnapshot needs this device's id, of letters, digits, dots, dashes or underscores.");
  const versionKey = versionText(version);
  const accountKey = typeof account === "string" ? account : "";
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : FILE_SNAPSHOT_MAX_BYTES;
  const configDir = typeof app?.vault?.configDir === "string" && app.vault.configDir ? app.vault.configDir : ".obsidian";
  const folder = `${configDir}/plugins/${plugin}/${FILE_SNAPSHOT_FOLDER}`;
  const path = `${folder}/${name}.${device}.json`;
  const adapter = () => app?.vault?.adapter || null;
  const describe = () => ({ plugin, name, version: versionKey, account: accountKey, device });
  const stored = storedRecord(app, `file:${path}`);
  const queue = step => {
    stored.chain = stored.chain.then(step).catch(error => reportSnapshot(app, "error", "snapshot.write-failed", describe(), error));
    return stored.chain;
  };
  const writer = snapshotWriter(app, {
    maxBytes: limit,
    describe,
    stored,
    store({ text }) {
      return queue(async () => {
        try {
          const files = adapter();
          if (!files || typeof files.write !== "function") throw new Error("The vault adapter cannot write files.");
          if (typeof files.exists === "function" && typeof files.mkdir === "function" && !(await files.exists(folder))) await files.mkdir(folder);
          await files.write(path, text);
        } catch (error) {
          stored.knownSig = undefined;
          throw error;
        }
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
      let envelope = null;
      try {
        if (typeof files.exists === "function" && !(await files.exists(path))) {
          if (!writer.state.pending) stored.knownSig = null;
          return null;
        }
        envelope = JSON.parse(await files.read(path));
      } catch { return null; }
      const valid = readEnvelope(envelope, versionKey, accountKey, device);
      if (!valid) return null;
      if (!writer.state.pending) stored.knownSig = typeof valid.sig === "string" ? valid.sig : undefined;
      return { model: valid.model, at: valid.at };
    },
    write(model) { writer.write(model); },
    clear() {
      writer.dropPending();
      stored.knownSig = null;
      return queue(async () => {
        const files = adapter();
        if (!files || typeof files.remove !== "function") return;
        if (typeof files.exists === "function" && !(await files.exists(path))) return;
        await files.remove(path);
      });
    },
    flush() {
      writer.flushPending();
      return stored.chain;
    },
    dispose() {
      if (!writer.state.disposed) {
        writer.flushPending();
        writer.state.disposed = true;
      }
      return stored.chain;
    },
  };
}

module.exports = {
  VIEW_SNAPSHOT_MAX_BYTES,
  FILE_SNAPSHOT_MAX_BYTES,
  SNAPSHOT_IDLE_TIMEOUT_MS,
  SNAPSHOT_FORMAT,
  VIEW_SNAPSHOT_KEY_PREFIX,
  FILE_SNAPSHOT_FOLDER,
  viewSnapshot,
  fileSnapshot,
};
