"use strict";
const fs = require("fs");
const paths = require("path");
const { createHash } = require("crypto");
const { PREFERENCE_KEYS } = require("../../orbit-collab-core/notifications");

const DELIVERY_FOLDER = "delivery", DELIVERY_FORMAT = 1, DELIVERY_STATE_FILE = "state.json", DELIVERY_CURSORS_FILE = "cursors.json";
const DELIVERY_SCHEMA = 3, DEVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, UNREADABLE_STATE = "ORBIT_NOTIFY_STATE_UNREADABLE";
const isObject = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const fingerprint = text => createHash("sha256").update(text).digest("hex");
const canonicalText = v => (Array.isArray(v) ? `[${v.map(canonicalText).join(",")}]` : isObject(v) ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonicalText(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));

function preferencesOf(value) {
  const out = { schema: value?.schema };
  for (const key of PREFERENCE_KEYS) if (isObject(value) && Object.hasOwn(value, key)) out[key] = value[key];
  out.actors = {};
  return out;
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

const validMeta = v => isObject(v) && v.format === DELIVERY_FORMAT && Number.isSafeInteger(v.seq) && v.seq >= 0 && isObject(v.cursors);
const validStateFile = v => validMeta(v) && typeof v.moved === "string" && isObject(v.actors);
const unreadableState = (file, cause) => Object.assign(new Error("Notification state could not be loaded. Preserve the files in Orbit Notify's delivery folder; no receipts were reset and no banners will be sent."), { code: UNREADABLE_STATE, file, cause });
const deliveryFolder = ({ basePath, pluginDir, device }) => (typeof basePath === "string" && basePath && typeof pluginDir === "string" && pluginDir && DEVICE_NAME.test(device || "") ? paths.join(basePath, ...pluginDir.split("/").filter(Boolean), DELIVERY_FOLDER, device) : "");

class DeliveryStore {
  constructor({ folder = "", files = fs.promises, readData, writeData, initial, onStripFailed = () => {} }) {
    Object.assign(this, {
      folder, files, readData, writeData, initial, onStripFailed,
      mode: folder ? "device" : "data", seq: 0, moved: "",
      written: { bodies: null, cursors: null, preferences: null },
      pendingMove: false, pendingStrip: false, folderReady: false, queue: Promise.resolve(), writes: 0, source: "data",
    });
  }

  async readJson(name) {
    let text;
    try { text = await this.files.readFile(paths.join(this.folder, name), "utf8"); }
    catch (error) { return error?.code === "ENOENT" ? { found: false } : { found: false, unreadable: error }; }
    try { return { found: true, value: JSON.parse(text) }; }
    catch (error) { return { found: true, invalid: error }; }
  }

  async load() {
    const absent = { found: false };
    const [data, stored, cursorsFile] = await Promise.all([this.readData(), this.folder ? this.readJson(DELIVERY_STATE_FILE) : absent, this.folder ? this.readJson(DELIVERY_CURSORS_FILE) : absent]);
    const legacy = isObject(data?.actors) ? data.actors : {}, legacyText = Object.keys(legacy).length ? JSON.stringify(legacy) : "";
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
    const file = stored.value, validCursors = validMeta(cursorsFile.value), newerCursors = validCursors && cursorsFile.value.seq > file.seq ? cursorsFile.value.cursors : null;
    const actors = {};
    for (const [login, body] of Object.entries(file.actors)) {
      const cursor = newerCursors && Object.hasOwn(newerCursors, login) ? newerCursors[login] : Object.hasOwn(file.cursors, login) ? file.cursors[login] : null;
      actors[login] = { ...body, cursor };
    }
    this.seq = Math.max(file.seq, validCursors ? cursorsFile.value.seq : 0);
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

  noteData(data) { if (isObject(data)) this.written.preferences = canonicalText(preferencesOf(data)); }

  save(state) {
    const run = this.queue.then(() => this.write(state));
    this.queue = run.catch(() => {});
    return run;
  }

  async write(state) {
    if (this.mode !== "device") { await this.writeData(state); return; }
    const { bodies, cursors } = splitActors(state?.actors), bodiesText = JSON.stringify(bodies), cursorsText = JSON.stringify(cursors);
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
    const preferences = preferencesOf(state), preferencesText = canonicalText(preferences), changed = preferencesText !== this.written.preferences;
    if (!changed && !this.pendingStrip) return;
    try { await this.writeData(preferences); }
    catch (error) { if (changed) throw error; this.onStripFailed(error); return; }
    this.written.preferences = preferencesText;
    this.pendingStrip = false;
  }

  async writeFile(name, text) {
    const target = paths.join(this.folder, name), temporary = `${target}.tmp`;
    if (!this.folderReady) { await this.files.mkdir(this.folder, { recursive: true }); this.folderReady = true; }
    this.writes++;
    await this.files.writeFile(temporary, text, "utf8");
    try { await this.files.rename(temporary, target); }
    catch (error) { await Promise.resolve(this.files.rm(temporary, { force: true })).catch(() => {}); throw error; }
  }
}

module.exports = { DeliveryStore, deliveryFolder, DELIVERY_STATE_FILE, DELIVERY_CURSORS_FILE, UNREADABLE_STATE };
