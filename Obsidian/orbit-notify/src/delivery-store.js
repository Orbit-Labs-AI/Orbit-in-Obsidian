"use strict";
const fs = require("fs");
const paths = require("path");
const { createHash } = require("crypto");
const { PREFERENCE_KEYS } = require("../../orbit-collab-core/notifications");

const DELIVERY_FOLDER = "delivery";
const DELIVERY_FORMAT = 1;
const DELIVERY_STATE_FILE = "state.json";
const DELIVERY_CURSORS_FILE = "cursors.json";
const DELIVERY_SCHEMA = 3;
const DEVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const UNREADABLE_STATE = "ORBIT_NOTIFY_STATE_UNREADABLE";

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const fingerprint = text => createHash("sha256").update(text).digest("hex");

function canonicalText(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalText(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

function preferencesOf(value) {
  const preferences = { schema: value?.schema };
  for (const key of PREFERENCE_KEYS) if (isObject(value) && Object.hasOwn(value, key)) preferences[key] = value[key];
  preferences.actors = {};
  return preferences;
}

function splitActors(actors) {
  const bodies = {}, cursors = {};
  for (const [login, bucket] of Object.entries(isObject(actors) ? actors : {})) {
    const { cursor = null, ...body } = isObject(bucket) ? bucket : {};
    bodies[login] = body;
    cursors[login] = cursor;
  }
  return { bodies, cursors };
}

function validStateFile(value) {
  return isObject(value) && value.format === DELIVERY_FORMAT && Number.isSafeInteger(value.seq) && value.seq >= 0
    && typeof value.moved === "string" && isObject(value.actors) && isObject(value.cursors);
}

function validCursorsFile(value) {
  return isObject(value) && value.format === DELIVERY_FORMAT && Number.isSafeInteger(value.seq) && value.seq >= 0 && isObject(value.cursors);
}

function unreadableState(file, cause) {
  return Object.assign(new Error("Notification state could not be loaded. Preserve the files in Orbit Notify's delivery folder; no receipts were reset and no banners will be sent."),
    { code: UNREADABLE_STATE, file, cause });
}

function deliveryFolder({ basePath, pluginDir, device }) {
  if (typeof basePath !== "string" || !basePath || typeof pluginDir !== "string" || !pluginDir || !DEVICE_NAME.test(device || "")) return "";
  return paths.join(basePath, ...pluginDir.split("/").filter(Boolean), DELIVERY_FOLDER, device);
}

class DeliveryStore {
  constructor({ folder = "", files = fs.promises, readData, writeData, initial, onStripFailed = () => {} }) {
    Object.assign(this, { folder, files, readData, writeData, initial, onStripFailed });
    this.mode = folder ? "device" : "data";
    this.seq = 0;
    this.moved = "";
    this.written = { bodies: null, cursors: null, preferences: null };
    this.pendingMove = false;
    this.pendingStrip = false;
    this.folderReady = false;
    this.queue = Promise.resolve();
    this.writes = 0;
    this.source = "data";
  }

  async readJson(name) {
    const file = paths.join(this.folder, name);
    let text;
    try { text = await this.files.readFile(file, "utf8"); }
    catch (error) {
      if (error?.code === "ENOENT") return { found: false };
      return { found: false, unreadable: error };
    }
    try { return { found: true, value: JSON.parse(text) }; }
    catch (error) { return { found: true, invalid: error }; }
  }

  async load() {
    const absent = { found: false };
    const [data, stored, cursorsFile] = await Promise.all([
      this.readData(),
      this.folder ? this.readJson(DELIVERY_STATE_FILE) : absent,
      this.folder ? this.readJson(DELIVERY_CURSORS_FILE) : absent,
    ]);
    const legacy = isObject(data?.actors) ? data.actors : {};
    const legacyText = Object.keys(legacy).length ? JSON.stringify(legacy) : "";
    this.written.preferences = isObject(data) ? canonicalText(preferencesOf(data)) : null;
    if (stored.unreadable || cursorsFile.unreadable) this.mode = "data";
    if (this.mode === "data") return data ?? this.initial();
    if (stored.found && (stored.invalid || !validStateFile(stored.value))) throw unreadableState(paths.join(this.folder, DELIVERY_STATE_FILE), stored.invalid);
    const legacyMark = legacyText ? fingerprint(legacyText) : "";
    if (legacyText) this.pendingStrip = true;
    if (!stored.found) {
      if (legacyText) { this.pendingMove = true; this.moved = legacyMark; }
      return data ?? this.initial();
    }
    this.source = "device";
    const file = stored.value, newerCursors = validCursorsFile(cursorsFile.value) && cursorsFile.value.seq > file.seq ? cursorsFile.value.cursors : null;
    const actors = {};
    for (const [login, body] of Object.entries(file.actors)) {
      const cursor = newerCursors && Object.hasOwn(newerCursors, login) ? newerCursors[login] : Object.hasOwn(file.cursors, login) ? file.cursors[login] : null;
      actors[login] = { ...body, cursor };
    }
    this.seq = Math.max(file.seq, validCursorsFile(cursorsFile.value) ? cursorsFile.value.seq : 0);
    this.moved = file.moved;
    const written = splitActors(actors);
    this.written.bodies = JSON.stringify(written.bodies);
    this.written.cursors = JSON.stringify(written.cursors);
    const base = isObject(data) ? data : this.initial();
    if (legacyText && legacyMark !== file.moved) {
      this.pendingMove = true;
      this.moved = legacyMark;
      return { ...base, schema: DELIVERY_SCHEMA, actors: { ...actors, ...legacy } };
    }
    return { ...base, schema: DELIVERY_SCHEMA, actors };
  }

  noteData(data) {
    if (isObject(data)) this.written.preferences = canonicalText(preferencesOf(data));
  }

  save(state) {
    const run = this.queue.then(() => this.write(state));
    this.queue = run.catch(() => {});
    return run;
  }

  async write(state) {
    if (this.mode !== "device") { await this.writeData(state); return; }
    const { bodies, cursors } = splitActors(state?.actors);
    const bodiesText = JSON.stringify(bodies), cursorsText = JSON.stringify(cursors);
    if (this.pendingMove || bodiesText !== this.written.bodies) {
      const seq = this.seq + 1;
      await this.writeFile(DELIVERY_STATE_FILE, `{"format":${DELIVERY_FORMAT},"seq":${seq},"moved":${JSON.stringify(this.moved)},"actors":${bodiesText},"cursors":${cursorsText}}\n`);
      Object.assign(this, { seq, pendingMove: false });
      Object.assign(this.written, { bodies: bodiesText, cursors: cursorsText });
    } else if (cursorsText !== this.written.cursors) {
      const seq = this.seq + 1;
      await this.writeFile(DELIVERY_CURSORS_FILE, `{"format":${DELIVERY_FORMAT},"seq":${seq},"cursors":${cursorsText}}\n`);
      this.seq = seq;
      this.written.cursors = cursorsText;
    }
    const preferences = preferencesOf(state), preferencesText = canonicalText(preferences);
    const changed = preferencesText !== this.written.preferences;
    if (!changed && !this.pendingStrip) return;
    try { await this.writeData(preferences); }
    catch (error) {
      if (changed) throw error;
      this.onStripFailed(error);
      return;
    }
    this.written.preferences = preferencesText;
    this.pendingStrip = false;
  }

  async writeFile(name, text) {
    const target = paths.join(this.folder, name), temporary = `${target}.tmp`;
    if (!this.folderReady) { await this.files.mkdir(this.folder, { recursive: true }); this.folderReady = true; }
    this.writes++;
    await this.files.writeFile(temporary, text, "utf8");
    try { await this.files.rename(temporary, target); }
    catch (error) {
      await Promise.resolve(this.files.rm(temporary, { force: true })).catch(() => {});
      throw error;
    }
  }
}

module.exports = {
  DeliveryStore,
  deliveryFolder,
  preferencesOf,
  canonicalText,
  DELIVERY_FOLDER,
  DELIVERY_FORMAT,
  DELIVERY_STATE_FILE,
  DELIVERY_CURSORS_FILE,
  UNREADABLE_STATE,
};
