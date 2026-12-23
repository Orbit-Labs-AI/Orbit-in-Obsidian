"use strict";
const fs = require("fs");
const paths = require("path");
const { createHash } = require("crypto");
const { PREFERENCE_KEYS } = require("../../orbit-collab-core/notifications");

const DEVICE_UNREADABLE = "Notification state could not be loaded. Preserve the files in Orbit Notify's delivery folder; no receipts were reset and no banners will be sent.";
const STATE_UNREADABLE = "Notification state could not be loaded. Preserve data.json; no receipts were reset and no banners will be sent.";
const DELIVERY_STATE_FILE = "state.json", DELIVERY_CURSORS_FILE = "cursors.json";
const UNREADABLE_STATE = "ORBIT_NOTIFY_STATE_UNREADABLE", DEVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const canon = v => (Array.isArray(v) ? `[${v.map(canon).join(",")}]` : isObj(v) ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));
const prefsOf = v => ({ schema: v?.schema, ...(isObj(v) ? Object.fromEntries(PREFERENCE_KEYS.filter(k => Object.hasOwn(v, k)).map(k => [k, v[k]])) : {}), actors: {} });
const splitActors = actors => {
  const bodies = {}, cursors = {}, coverage = Object.create(null);
  for (const [login, bucket] of Object.entries(isObj(actors) ? actors : {})) {
    const { cursor = null, ...body } = isObj(bucket) ? bucket : {};
    if (Array.isArray(body.inbox)) body.inbox = body.inbox.map(row => {
      if (!row?.parts && !row?.mentionChange && !row?.editHeads) return row;
      const { parts, mentionChange, editHeads, ...legacy } = row;
      (coverage[login] ||= {})[row.id] = { parts, mentionChange, editHeads };
      return legacy;
    });
    bodies[login] = body;
    cursors[login] = cursor;
  }
  return { bodies, cursors, coverage };
};
const validMeta = v => isObj(v) && v.format === 1 && Number.isSafeInteger(v.seq) && v.seq >= 0 && isObj(v.cursors);
const deliveryFolder = ({ basePath, pluginDir, device }) => (
  typeof basePath === "string" && basePath && typeof pluginDir === "string" && pluginDir && DEVICE_NAME.test(device || "")
    ? paths.join(basePath, ...pluginDir.split("/").filter(Boolean), "delivery", device) : ""
);

class DeliveryStore {
  constructor({ folder = "", files = fs.promises, readData, writeData, initial, onStripFailed = () => {}, onEmptyState = () => {} }) {
    Object.assign(this, {
      folder, files, readData, writeData, initial, onStripFailed, onEmptyState,
      mode: folder ? "device" : "data", seq: 0, moved: "",
      written: { bodies: null, cursors: null, preferences: null },
      pendingMove: false, pendingStrip: false, folderReady: false, queue: Promise.resolve(), writes: 0, source: "data",
    });
  }
  async readJson(name) {
    let text;
    try { text = await this.files.readFile(paths.join(this.folder, name), "utf8"); }
    catch (e) { return e?.code === "ENOENT" ? { found: false } : { found: false, unreadable: e }; }
    if (!text.replace(/\0+/g, "").trim()) return { found: false, empty: true };
    try { return { found: true, value: JSON.parse(text) }; }
    catch (e) { return { found: true, invalid: e }; }
  }
  async load() {
    const { retryUnreadable } = require("../../orbit-core/runtime/plugin-data");
    const read = name => this.folder ? retryUnreadable(() => this.readJson(name), file => file.unreadable || file.invalid) : { found: false };
    const [data, stored, curs] = await Promise.all([this.readData(), read(DELIVERY_STATE_FILE), read(DELIVERY_CURSORS_FILE)]);
    const legacy = isObj(data?.actors) ? data.actors : {}, legacyText = Object.keys(legacy).length ? JSON.stringify(legacy) : "";
    this.noteData(data);
    if (this.mode === "data") {
      if (this.unreadable) throw new Error(STATE_UNREADABLE);
      return data ?? this.initial();
    }
    const invalid = stored.found && !(validMeta(stored.value) && typeof stored.value.moved === "string" && isObj(stored.value.actors));
    if (stored.unreadable || invalid || curs.unreadable) {
      const name = stored.unreadable || invalid ? DELIVERY_STATE_FILE : DELIVERY_CURSORS_FILE;
      this.blocked = Object.assign(new Error(DEVICE_UNREADABLE), {
        code: UNREADABLE_STATE, file: paths.join(this.folder, name), cause: stored.unreadable || stored.invalid || curs.unreadable,
      });
      throw this.blocked;
    }
    this.blocked = null;
    const mark = legacyText ? createHash("sha256").update(legacyText).digest("hex") : "";
    if (legacyText) this.pendingStrip = true;
    if (!stored.found) {
      if (stored.empty) this.onEmptyState(DELIVERY_STATE_FILE);
      if (validMeta(curs.value)) this.seq = curs.value.seq;
      if (legacyText) { this.pendingMove = true; this.moved = mark; }
      return data ?? this.initial();
    }
    this.source = "device";
    const file = stored.value, okCurs = validMeta(curs.value), newer = okCurs && curs.value.seq > file.seq ? curs.value.cursors : null;
    const actors = Object.fromEntries(Object.entries(file.actors).map(([login, body]) => [
      login, { ...body, cursor: newer && Object.hasOwn(newer, login) ? newer[login] : Object.hasOwn(file.cursors, login) ? file.cursors[login] : null },
    ]));
    this.seq = Math.max(file.seq, okCurs ? curs.value.seq : 0);
    this.moved = file.moved;
    const split = splitActors(actors);
    this.written.bodies = JSON.stringify([split.bodies, file.coverage || {}]);
    this.written.cursors = JSON.stringify(split.cursors);
    for (const [login, body] of Object.entries(actors)) {
      if (!Array.isArray(body.inbox)) continue;
      for (const row of body.inbox) {
        const info = file.coverage?.[login]?.[row?.id];
        if (info?.parts) row.parts = info.parts;
        if (info?.mentionChange) row.mentionChange = info.mentionChange;
        if (info?.editHeads) row.editHeads = info.editHeads;
      }
    }
    const base = isObj(data) ? data : this.initial();
    if (legacyText && mark !== file.moved) {
      this.pendingMove = true;
      this.moved = mark;
      return { ...base, schema: 3, actors: { ...actors, ...legacy } };
    }
    return { ...base, schema: 3, actors };
  }
  noteData(data) {
    if (data === undefined) this.unreadable = true;
    if (isObj(data)) {
      this.unreadable = false;
      this.written.preferences = canon(prefsOf(data));
    }
  }
  save(state, change) {
    const run = this.queue.then(() => this.write(state, change));
    this.queue = run.catch(() => {});
    return run;
  }
  async write(state, change) {
    if (this.blocked) throw this.blocked;
    const { bodies, cursors, coverage } = splitActors(state?.actors);
    if (this.mode !== "device") {
      if (this.unreadable && !change?.settings) throw new Error(STATE_UNREADABLE);
      for (const [login, body] of Object.entries(bodies)) body.cursor = cursors[login];
      await this.writeData({ ...state, actors: bodies });
      this.unreadable = false;
      return;
    }
    const bText = JSON.stringify([bodies, coverage]), cText = JSON.stringify(cursors);
    if (this.pendingMove || bText !== this.written.bodies) {
      const seq = this.seq + 1;
      await this.writeFile(DELIVERY_STATE_FILE, `${JSON.stringify({ format: 1, seq, moved: this.moved, actors: bodies, coverage, cursors })}\n`);
      Object.assign(this, { seq, pendingMove: false });
      Object.assign(this.written, { bodies: bText, cursors: cText });
    } else if (cText !== this.written.cursors) {
      const seq = this.seq + 1;
      await this.writeFile(DELIVERY_CURSORS_FILE, `{"format":1,"seq":${seq},"cursors":${cText}}\n`);
      this.seq = seq;
      this.written.cursors = cText;
    }
    if (this.unreadable && !change?.settings) return;
    const prefs = prefsOf(state), pText = canon(prefs), changed = pText !== this.written.preferences;
    if (!changed && !this.pendingStrip) return;
    try { await this.writeData(prefs); }
    catch (e) { if (changed) throw e; this.onStripFailed(e); return; }
    this.unreadable = false;
    this.written.preferences = pText;
    this.pendingStrip = false;
  }
  async writeFile(name, text) {
    const target = paths.join(this.folder, name), tmp = `${target}.tmp`;
    if (!this.folderReady) { await this.files.mkdir(this.folder, { recursive: true }); this.folderReady = true; }
    this.writes++;
    await this.files.writeFile(tmp, text, { encoding: "utf8", flush: true });
    try { await this.files.rename(tmp, target); }
    catch (e) { await Promise.resolve(this.files.rm(tmp, { force: true })).catch(() => {}); throw e; }
  }
}

module.exports = { DeliveryStore, deliveryFolder, DELIVERY_STATE_FILE, DELIVERY_CURSORS_FILE, UNREADABLE_STATE, STATE_UNREADABLE, DEVICE_UNREADABLE };
