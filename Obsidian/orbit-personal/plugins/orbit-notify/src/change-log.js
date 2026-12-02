"use strict";
const fs = require("node:fs");
const paths = require("node:path");
const { createHash } = require("node:crypto");
const { inStore, within, storeRoot } = require("../../../core/store-layout");
const { isPersonalTaskPath } = require("../../../core/personal-tasks");
const { reviewState } = require("../../../core/review-state");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { localDevice, pluginFolder } = require("./common");

const LOCAL = "local", OUTSIDE = "outside", SOURCES = Object.freeze([LOCAL, OUTSIDE]);
const START = createHash("sha1").update("orbit-personal change log").digest("hex");
const DAY = 86400000, KEEP_DAYS = 120;
const QUIET_MS = 60000, MAX_WAIT_MS = 10 * 60000;
const TYPED_MS = 30000, INPUT_MS = 3000, OPENED_MS = 5000, CLICK_MS = 1500, FOLLOW_MS = 2000;
const TASK_MS = 60000, STEP_MS = 2000;
const RESOLVE_WAIT_MS = 15000;
const REWATCH_MS = 2000;
const LEGACY_STORE = "collaboration", LEGACY_MARKER = "store.json", LEGACY_BY = "me", MARKER_BYTES = 262144;
const LEGACY_OWN = Object.freeze([
  /^(?:[^/]+\/)*[^/]+ \(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\)\/(?:任务与待办|已完成任务 \d{4} Q[1-4])\.md$/i,
  /(?:^|\/)[^/]+ \(@[a-z0-9-]+\)\/(?:(?:[^/]+\/)?orbit-member-folder\.json|个人看板\.md)$/i,
]);
const legacyOwn = path => LEGACY_OWN.some(pattern => pattern.test(path));
const LEGACY_BINDING = "orbit-member-folder.json", LEGACY_KINDS = Object.freeze(["personal-tasks", "personal-board"]);
const excludedIn001 = path => path.split("/")[0].toLowerCase() === LEGACY_STORE || within(path, "Agent/collaboration") || legacyOwn(path);
const legacyPlace = path => {
  if (typeof path !== "string") return false;
  const parts = path.split("/");
  return parts[0].toLowerCase() === LEGACY_STORE && (parts.length === 1 || (parts.length === 2 && parts[1] === LEGACY_MARKER));
};
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index]);
const STEP = Object.freeze({ pending: "requested", revised: "requested", approved: "approved", "changes-requested": "changes" });
const TASK_STEPS = Object.freeze(["created", "completed"]), REVIEW_STEPS = Object.freeze(["requested", "approved", "changes"]);
const isMarkdown = path => /\.md$/i.test(path);
const path$ = value => typeof value === "string" && value.length > 0;

function validChange(change) {
  if (!Array.isArray(change) || !path$(change[1])) return false;
  switch (change[0]) {
    case "A": case "M": case "D": return change.length === 2;
    case "R": return change.length === 3 && path$(change[2]);
    case "T": return change.length === 3 && TASK_STEPS.includes(change[2]);
    case "V": return change.length === 3 && REVIEW_STEPS.includes(change[2]);
    default: return false;
  }
}
function entryOf(value) {
  if (!value || typeof value !== "object" || !/^[0-9a-f]{40}$/.test(value.id) || !Number.isSafeInteger(value.at) || value.at <= 0) return null;
  const source = SOURCES.includes(value.source) ? value.source : value.by === "me" ? LOCAL : value.by === OUTSIDE ? OUTSIDE : "";
  if (!source || !Array.isArray(value.changes) || !value.changes.length || !value.changes.every(validChange)) return null;
  return { id: value.id, at: value.at, source, changes: value.changes };
}
const stampKey = stamp => `${stamp[0]}:${stamp[1]}`;
function paired(changes) {
  const stamped = change => Array.isArray(change.stamp) && change.stamp[1] > 0;
  const goneByStamp = new Map(), used = new Set(), out = [];
  for (const change of changes) {
    if (change.status !== "D" || !stamped(change)) continue;
    const key = stampKey(change.stamp), bucket = goneByStamp.get(key);
    if (bucket) bucket.items.push(change); else goneByStamp.set(key, { items: [change], first: 0 });
  }
  const takeGone = change => {
    const bucket = goneByStamp.get(stampKey(change.stamp));
    if (!bucket) return null;
    while (bucket.first < bucket.items.length && used.has(bucket.items[bucket.first])) bucket.first++;
    for (let index = bucket.first; index < bucket.items.length; index++) {
      const item = bucket.items[index];
      if (!used.has(item) && item.path !== change.path) return item;
    }
    return null;
  };
  for (const change of changes) {
    const from = change.status === "A" && stamped(change) ? takeGone(change) : null;
    if (from) { used.add(from); out.push({ status: "R", path: change.path, oldPath: from.path, at: Math.max(change.at, from.at) }); }
    else out.push(change);
  }
  return out.filter(change => !used.has(change));
}
const sameMap = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

class ChangeLog {
  constructor({ app, folder, root = "", records = () => null, clock = Date.now, logger = null }) {
    Object.assign(this, { app, folder, root, records, clock, logger });
    this.entries = [];
    this.files = new Map(); this.tasks = null; this.reviews = null; this.snapshotAt = 0; this.hadSnapshot = false; this.dirty = false;
    this.before = null; this.legacy = []; this.tasksAt = 0; this.rewatchTimer = null;
    this.words = new Map(); this.wordsChanged = false; this.filesVersion = 0; this.listeners = new Set(); this.loaded = 0;
    this.pending = { [LOCAL]: new Map(), [OUTSIDE]: new Map() }; this.events = { [LOCAL]: [], [OUTSIDE]: [] };
    this.typed = new Map(); this.fresh = new Map(); this.lastInput = 0; this.lastPointer = 0; this.lastOwn = 0; this.taskWrite = null;
    this.tasksSeen = false; this.reviewsSeen = false;
    this.quiet = null; this.deadline = null; this.started = false; this.disposed = false; this.ready = null; this.failure = null;
    this.closing = false;
  }
  get logFile() { return paths.join(this.folder, "log.jsonl"); }
  get snapshotFile() { return paths.join(this.folder, "snapshot.json"); }

  start(plugin) {
    return (this.ready ||= new Promise(resolve => this.app.workspace.onLayoutReady(() => {
      try { if (!this.disposed) this.begin(plugin); }
      catch (error) { this.failure = error; this.logger?.warn?.("notify.change-log", { error: error?.name || "Error" }); }
      resolve();
    })));
  }
  begin(plugin) {
    this.started = true;
    fs.mkdirSync(this.folder, { recursive: true });
    this.legacy = this.legacyStores();
    this.load();
    this.reconcile();
    const { vault, workspace, metadataCache } = this.app;
    plugin.registerEvent(vault.on("create", file => this.guard(() => this.onCreate(file))));
    plugin.registerEvent(vault.on("modify", file => this.guard(() => this.onModify(file))));
    plugin.registerEvent(vault.on("delete", file => this.guard(() => this.onDelete(file))));
    plugin.registerEvent(vault.on("rename", (file, oldPath) => this.guard(() => this.onRename(file, oldPath))));
    plugin.registerEvent(workspace.on("editor-change", (editor, info) => { const path = info?.file?.path; if (path) this.typed.set(path, this.clock()); }));
    plugin.registerEvent(workspace.on("file-open", file => this.guard(() => this.onOpen(file))));
    plugin.registerEvent(metadataCache.on("changed", (file, _data, cache) => this.guard(() => this.onProperties(file, cache))));
    for (const name of ["orbit-workspace:changed", "orbit-personal:changed"]) plugin.registerEvent(workspace.on(name, () => this.guard(() => this.onTasks())));
    const reviews = () => this.guard(() => { if (!this.reviewsSeen && !this.disposed) { this.reviewsSeen = true; this.reconcileReviews(); } });
    if (metadataCache.resolved === true) reviews();
    else {
      plugin.registerEvent(metadataCache.on("resolved", reviews));
      const timer = setTimeout(reviews, RESOLVE_WAIT_MS);
      plugin.register(() => clearTimeout(timer));
    }
    const listen = doc => {
      if (!doc) return;
      for (const name of ["keydown", "pointerdown", "drop", "paste"]) {
        plugin.registerDomEvent(doc, name, () => { this.lastInput = this.clock(); if (name === "pointerdown" || name === "drop") this.lastPointer = this.lastInput; }, { capture: true, passive: true });
      }
    };
    listen(document);
    plugin.registerEvent(workspace.on("window-open", (opened, popout) => this.guard(() => listen(popout?.document || opened?.doc))));
    plugin.registerEvent(workspace.on("quit", () => this.guard(() => this.flush())));
    plugin.registerDomEvent(window, "pagehide", () => this.guard(() => { this.closing = true; this.flush(); }));
    plugin.register(() => this.dispose());
    this.onTasks();
  }
  async opened() {
    await this.ready;
    if (this.failure) throw this.failure;
    if (!this.started || this.disposed) throw new Error(t("The change log is closed."));
  }
  guard(work) { try { if (!this.disposed) work(); } catch (error) { this.logger?.warn?.("notify.change-log", { error: error?.name || "Error" }); } }

  load() {
    let text = "";
    try { text = fs.readFileSync(this.logFile, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    const oldest = this.clock() - KEEP_DAYS * DAY, latest = this.clock() + DAY, ids = new Set();
    let rewrite = false;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let value = null;
      try { value = JSON.parse(line); } catch { value = null; }
      const entry = entryOf(value);
      if (!entry || entry.at < oldest || entry.at > latest || ids.has(entry.id)) { rewrite = true; continue; }
      if (value.source !== entry.source) rewrite = true;
      ids.add(entry.id); this.entries.push(entry);
    }
    if (rewrite) this.writeWhole(this.logFile, this.entries.map(entry => JSON.stringify(entry)).join("\n") + (this.entries.length ? "\n" : ""));
    this.loaded = this.entries.length;
    try {
      const data = JSON.parse(fs.readFileSync(this.snapshotFile, "utf8"));
      if (data && typeof data.files === "object" && data.files && !Array.isArray(data.files)) {
        for (const [path, stamp] of Object.entries(data.files)) {
          if (!Array.isArray(stamp) || !Number.isFinite(stamp[0]) || !Number.isFinite(stamp[1])) continue;
          this.files.set(path, [stamp[0], stamp[1]]);
          if (Number.isSafeInteger(stamp[2]) && stamp[2] >= 0) this.words.set(path, [stamp[0], stamp[1], stamp[2]]);
        }
        this.filesVersion++;
        this.hadSnapshot = true; this.snapshotAt = Number.isSafeInteger(data.at) ? data.at : 0;
        this.before = Array.isArray(data.excluded) ? data.excluded.filter(folder => typeof folder === "string" && folder.length > 0) : null;
        if (data.tasks && typeof data.tasks === "object" && !Array.isArray(data.tasks)) {
          this.tasks = new Map(Object.entries(data.tasks).filter(([, done]) => done === 0 || done === 1)); this.tasksAt = this.snapshotAt;
        }
        if (data.reviews && typeof data.reviews === "object" && !Array.isArray(data.reviews)) this.reviews = new Map(Object.entries(data.reviews).filter(([, state]) => Object.hasOwn(STEP, state)));
      }
    } catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  }
  writeWhole(file, text) {
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, file);
  }
  excludedFolders() { return [storeRoot(), ...this.legacy]; }
  saveSnapshot() {
    const files = {};
    for (const [path, stamp] of this.files) {
      const words = this.words.get(path);
      files[path] = words && words[0] === stamp[0] && words[1] === stamp[1] ? [stamp[0], stamp[1], words[2]] : stamp;
    }
    const data = { at: this.clock(), excluded: this.excludedFolders(), files };
    if (this.tasks) data.tasks = Object.fromEntries(this.tasks);
    if (this.reviews) data.reviews = Object.fromEntries(this.reviews);
    this.writeWhole(this.snapshotFile, JSON.stringify(data));
    this.dirty = false; this.wordsChanged = false;
  }
  listen(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  wordsOf(path) { return this.words.get(path)?.[2]; }
  setWords(path, stamp, words) {
    if (Array.isArray(stamp) && Number.isSafeInteger(words) && words >= 0) this.words.set(path, [stamp[0], stamp[1], words]);
    else if (!this.words.delete(path)) return;
    this.filesVersion++; this.wordsChanged = true; this.dirty = true;
  }
  moveWords(from, to) {
    const words = this.words.get(from);
    if (!words || from === to) return;
    this.words.delete(from);
    if (to) this.words.set(to, words);
    this.filesVersion++; this.wordsChanged = true; this.dirty = true;
  }
  pendingPath(path) { return SOURCES.some(source => this.pending[source].has(path)); }
  saveWords() {
    if (!this.wordsChanged || !this.started || this.disposed) return;
    if (SOURCES.some(source => this.pending[source].size || this.events[source].length)) return;
    try { this.saveSnapshot(); } catch (error) { this.logger?.warn?.("notify.change-log", { error: error?.name || "Error" }); }
  }

  legacyStores() {
    const found = [];
    for (const child of this.app.vault.getRoot?.()?.children || []) {
      if (!Array.isArray(child?.children) || typeof child.name !== "string" || child.name.toLowerCase() !== LEGACY_STORE || !this.root) continue;
      try {
        const file = paths.join(this.root, child.path, LEGACY_MARKER);
        if (fs.statSync(file).size > MARKER_BYTES) continue;
        const marker = JSON.parse(fs.readFileSync(file, "utf8"));
        if (marker && typeof marker === "object" && marker.movedBy === LEGACY_BY) found.push(child.path);
      } catch {}
    }
    return found.sort();
  }
  taskDocument(path) { return isPersonalTaskPath(path, this.app); }
  legacyNote(path) {
    if (!isMarkdown(path)) return false;
    try {
      const file = this.app.vault.getAbstractFileByPath(path), front = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : null;
      return Boolean(front) && LEGACY_KINDS.includes(front.orbit_kind) && (front.orbit_member === LEGACY_BY || front.orbit_owner === LEGACY_BY);
    } catch { return false; }
  }
  ownFile(path) { return legacyOwn(path) || path.split("/").at(-1) === LEGACY_BINDING || this.legacyNote(path) || this.taskDocument(path); }
  excluded(path) { return inStore(path) || this.legacy.some(folder => within(path, folder)) || this.ownFile(path); }
  excludedBefore(path) {
    if (!this.before) return excludedIn001(path);
    return this.before.some(folder => within(path, folder)) || this.ownFile(path);
  }
  tracks(file) { return Boolean(file && file.stat && typeof file.path === "string" && !this.excluded(file.path)); }
  stampOf(file) { return [Number(file.stat?.mtime) || 0, Number(file.stat?.size) || 0]; }
  reviewOf(file) { try { return reviewState(this.app.metadataCache.getFileCache(file)?.frontmatter)?.state || ""; } catch { return ""; } }

  reconcile() {
    const now = new Map(), present = new Set();
    for (const file of this.app.vault.getFiles()) { present.add(file.path); if (this.tracks(file)) now.set(file.path, this.stampOf(file)); }
    if (!this.hadSnapshot) { this.files = now; this.filesVersion++; this.saveSnapshot(); return; }
    const added = [], removed = [], found = [];
    let quiet = !sameList(this.before, this.excludedFolders());
    for (const [path, stamp] of now) {
      const before = this.files.get(path);
      if (!before) { if (this.excludedBefore(path)) quiet = true; else added.push([path, stamp]); }
      else if (before[0] !== stamp[0] || before[1] !== stamp[1]) found.push({ at: stamp[0], change: ["M", path] });
    }
    for (const [path, stamp] of this.files) {
      if (now.has(path)) continue;
      if (present.has(path)) quiet = true; else removed.push([path, stamp]);
    }
    const clock = this.clock(), removedByStamp = new Map();
    removed.forEach(([, old], index) => {
      if (!old) return;
      const key = stampKey(old), bucket = removedByStamp.get(key);
      if (bucket) bucket.indexes.push(index); else removedByStamp.set(key, { indexes: [index], first: 0 });
    });
    const nextRemoved = stamp => {
      const bucket = removedByStamp.get(stampKey(stamp));
      if (!bucket) return -1;
      while (bucket.first < bucket.indexes.length && !removed[bucket.indexes[bucket.first]][1]) bucket.first++;
      return bucket.first < bucket.indexes.length ? bucket.indexes[bucket.first++] : -1;
    };
    for (const [path, stamp] of added) {
      const from = stamp[1] > 0 ? nextRemoved(stamp) : -1;
      if (from >= 0) { found.push({ at: clock, change: ["R", path, removed[from][0]] }); this.moveReview(removed[from][0], path); this.moveWords(removed[from][0], path); removed[from][1] = null; }
      else found.push({ at: stamp[0], change: ["A", path] });
    }
    for (const [path, stamp] of removed) if (stamp) { found.push({ at: clock, change: ["D", path] }); this.moveReview(path, ""); }
    this.files = now; this.filesVersion++;
    if (found.length) this.appendGrouped(OUTSIDE, found);
    if (found.length || quiet) this.saveSnapshot();
  }
  legacyEvent(path, now = false) {
    if (!legacyPlace(path)) return;
    if (now) this.rewatch();
    this.queueRewatch();
  }
  queueRewatch() {
    clearTimeout(this.rewatchTimer);
    this.rewatchTimer = setTimeout(() => this.guard(() => this.rewatch()), REWATCH_MS);
  }
  rewatch() {
    clearTimeout(this.rewatchTimer); this.rewatchTimer = null;
    const legacy = this.legacyStores();
    if (sameList(legacy, this.legacy)) return;
    this.legacy = legacy;
    const now = new Map(), joined = [];
    for (const file of this.app.vault.getFiles()) {
      if (!this.tracks(file)) continue;
      const known = this.files.get(file.path);
      now.set(file.path, known || this.stampOf(file));
      if (!known && isMarkdown(file.path)) joined.push(file);
    }
    if (this.reviews && this.reviewsSeen) {
      for (const path of [...this.reviews.keys()]) if (!now.has(path)) this.reviews.delete(path);
      for (const file of joined) { const state = this.reviewOf(file); if (state) this.reviews.set(file.path, state); }
    }
    this.files = now; this.filesVersion++; this.dirty = true; this.schedule();
  }
  appendGrouped(source, found) {
    if (!found.length) return;
    const clock = this.clock(), earliest = Math.min(this.snapshotAt || 0, clock), days = new Map();
    for (const item of found) {
      const at = Math.min(Math.max(Number.isFinite(item.at) && item.at > 0 ? item.at : clock, earliest), clock), day = new Date(at).toDateString();
      if (!days.has(day)) days.set(day, { at: 0, changes: [] });
      const group = days.get(day); group.at = Math.max(group.at, at); group.changes.push(item.change);
    }
    for (const group of [...days.values()].sort((a, b) => a.at - b.at)) this.append(source, group.at, group.changes);
  }

  focused() { try { return (typeof activeDocument !== "undefined" ? activeDocument : document).hasFocus(); } catch { return true; } }
  recentInput(now) { return now - this.lastInput < INPUT_MS && this.focused(); }
  recentClick(now) { return now - this.lastPointer < CLICK_MS && this.focused(); }
  writeSource(path, now) {
    const typed = now - (this.typed.get(path) || 0) < TYPED_MS;
    const active = !typed && this.app.workspace.getActiveFile?.()?.path === path && this.recentInput(now);
    const follows = !typed && !active && (this.recentClick(now) || now - this.lastOwn < FOLLOW_MS);
    return typed || active || follows || this.pending[LOCAL].has(path) ? LOCAL : OUTSIDE;
  }
  taskSource(path, now) {
    return now - (this.typed.get(path) || 0) < TYPED_MS || this.recentInput(now) || this.recentClick(now) || now - this.lastOwn < FOLLOW_MS ? LOCAL : OUTSIDE;
  }
  onCreate(file) {
    this.legacyEvent(file?.path, true);
    if (!file?.stat || typeof file.path !== "string") return;
    const now = this.clock();
    if (this.taskDocument(file.path)) { this.taskWrite = { source: this.taskSource(file.path, now), at: now }; return; }
    if (!this.tracks(file)) return;
    const stamp = this.stampOf(file), mine = !isMarkdown(file.path) && this.recentInput(now);
    this.files.set(file.path, stamp); this.filesVersion++;
    if (isMarkdown(file.path)) this.fresh.set(file.path, now);
    if (mine) this.lastOwn = now;
    this.note(mine ? LOCAL : OUTSIDE, "A", file.path, "", now, stamp);
  }
  onOpen(file) {
    const path = file?.path, at = path ? this.fresh.get(path) : 0;
    if (!at) return;
    this.fresh.delete(path);
    const change = this.pending[OUTSIDE].get(path);
    if (this.clock() - at > OPENED_MS || change?.status !== "A") return;
    this.pending[OUTSIDE].delete(path); this.pending[LOCAL].set(path, change);
  }
  onModify(file) {
    this.legacyEvent(file?.path, true);
    if (!file?.stat || typeof file.path !== "string") return;
    const now = this.clock();
    if (this.taskDocument(file.path)) { this.taskWrite = { source: this.taskSource(file.path, now), at: now }; return; }
    if (!this.tracks(file)) return;
    const stamp = this.stampOf(file), before = this.files.get(file.path);
    if (before && before[0] === stamp[0] && before[1] === stamp[1]) return;
    this.files.set(file.path, stamp); this.filesVersion++;
    this.note(this.writeSource(file.path, now), "M", file.path, "", now);
  }
  onDelete(file) {
    if (!file || typeof file.path !== "string") return;
    this.legacyEvent(file.path);
    this.moveReview(file.path, "");
    if (!this.files.has(file.path)) return;
    const now = this.clock(), stamp = this.files.get(file.path), mine = this.recentInput(now);
    this.files.delete(file.path); this.filesVersion++; this.fresh.delete(file.path); this.typed.delete(file.path);
    if (mine) this.lastOwn = now;
    this.note(mine ? LOCAL : OUTSIDE, "D", file.path, "", now, stamp);
  }
  onRename(file, oldPath) {
    this.legacyEvent(oldPath); this.legacyEvent(file?.path, true);
    if (!file || !file.stat || typeof oldPath !== "string") return;
    const now = this.clock(), known = this.files.delete(oldPath), tracked = this.tracks(file);
    if (this.typed.has(oldPath)) { this.typed.set(file.path, this.typed.get(oldPath)); this.typed.delete(oldPath); }
    this.moveReview(oldPath, tracked ? file.path : ""); this.moveWords(oldPath, tracked ? file.path : "");
    if (tracked) this.files.set(file.path, this.stampOf(file));
    if (known || tracked) this.filesVersion++;
    if (tracked && !known && this.reviews && isMarkdown(file.path)) { const state = this.reviewOf(file); if (state) { this.reviews.set(file.path, state); this.dirty = true; } }
    if (!known && !tracked) return;
    const source = this.recentInput(now) ? LOCAL : OUTSIDE;
    if (source === LOCAL) this.lastOwn = now;
    this.note(source, "R", file.path, oldPath, now);
  }

  onTasks() {
    const api = this.records();
    if (!api || typeof api.ready !== "function" || !api.ready()) return;
    const workspace = api.workspace, revision = workspace?.recordsRevision;
    if (this.tasksSeen && Number.isSafeInteger(revision) && workspace === this.tasksSource && revision === this.tasksRevision) return;
    this.tasksSource = workspace; this.tasksRevision = revision;
    let list;
    try { list = api.list("task"); } catch { return; }
    const now = new Map(), values = new Map();
    for (const record of Array.isArray(list) ? list : []) {
      if (record?.nativeKind !== "task" || typeof record.id !== "string" || !record.id) continue;
      now.set(record.id, record.values?.status === "done" ? 1 : 0); values.set(record.id, record.values || {});
    }
    const before = this.tasks, first = !this.tasksSeen;
    this.tasksSeen = true;
    if (before && sameMap(before, now)) return;
    this.tasks = now; this.dirty = true;
    if (!before) { this.tasksAt = this.clock(); this.schedule(); return; }
    const found = [];
    for (const [id, done] of now) {
      const was = before.get(id);
      if (was === undefined) {
        const created = Date.parse(values.get(id).createdAt || "");
        if (!Number.isFinite(created) || created >= this.tasksAt) found.push({ at: created, change: ["T", id, "created"] });
      } else if (!was && done) found.push({ at: Date.parse(values.get(id).updatedAt || ""), change: ["T", id, "completed"] });
    }
    if (!found.length) { this.schedule(); return; }
    if (first) { this.appendGrouped(OUTSIDE, found); this.saveSnapshot(); return; }
    const clock = this.clock(), source = this.taskWrite && clock - this.taskWrite.at < TASK_MS ? this.taskWrite.source : OUTSIDE;
    for (const item of found) this.event(source, item.change, clock);
    this.schedule();
  }
  stepOf(before, state) {
    const step = state === before ? "" : STEP[state] || "";
    return step === "requested" && STEP[before] === "requested" ? "" : step;
  }
  onProperties(file, cache) {
    if (typeof file?.path === "string" && this.files.has(file.path) && !this.tracks(file)) { this.files.delete(file.path); this.moveReview(file.path, ""); this.dirty = true; return; }
    if (!this.reviews || !this.tracks(file) || !isMarkdown(file.path)) return;
    const state = reviewState(cache?.frontmatter)?.state || "", before = this.reviews.get(file.path) || "";
    if (state === before) return;
    if (state) this.reviews.set(file.path, state); else this.reviews.delete(file.path);
    this.dirty = true;
    const step = this.stepOf(before, state);
    if (!step) { this.schedule(); return; }
    const now = this.clock(), source = this.stepSource(file.path, now);
    if (step !== "requested") this.dropStepWrite(file.path, now);
    this.event(source, ["V", file.path, step], now);
  }
  reconcileReviews() {
    const now = new Map(), times = new Map();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!this.tracks(file)) continue;
      const state = this.reviewOf(file);
      if (state) { now.set(file.path, state); times.set(file.path, Number(file.stat?.mtime) || 0); }
    }
    const before = this.reviews;
    if (before && sameMap(before, now)) return;
    this.reviews = now; this.dirty = true;
    if (before) this.appendGrouped(OUTSIDE, [...now].filter(([path]) => before.has(path) || !this.excludedBefore(path))
      .map(([path, state]) => ({ path, step: this.stepOf(before.get(path) || "", state) }))
      .filter(item => item.step).map(item => ({ at: times.get(item.path), change: ["V", item.path, item.step] })));
    this.saveSnapshot();
  }
  moveReview(from, to) {
    if (!this.reviews?.has(from)) return;
    if (to) this.reviews.set(to, this.reviews.get(from));
    this.reviews.delete(from); this.dirty = true;
  }
  stepSource(path, now) {
    for (const source of SOURCES) { const change = this.pending[source].get(path); if (change && now - change.at < STEP_MS) return source; }
    return this.writeSource(path, now);
  }
  dropStepWrite(path, now) {
    for (const source of SOURCES) {
      const change = this.pending[source].get(path);
      if (change?.status !== "M" || now - change.at >= STEP_MS) continue;
      if (change.edits > 1) change.edits--; else this.pending[source].delete(path);
    }
  }

  note(source, status, path, oldPath, at, stamp = null) {
    const batch = this.pending[source], other = this.pending[source === LOCAL ? OUTSIDE : LOCAL];
    const carried = other.get(status === "R" ? oldPath : path);
    if (carried) { other.delete(carried.path); batch.set(carried.path, carried); }
    const from = status === "R" ? oldPath : path, existing = batch.get(from);
    if (status === "A") batch.set(path, existing?.status === "D" ? { status: "M", path, oldPath: "", at, edits: 1 } : { status: "A", path, oldPath: "", at, stamp });
    else if (status === "M") batch.set(path, existing ? { ...existing, at, edits: (existing.edits || 0) + 1 } : { status: "M", path, oldPath: "", at, edits: 1 });
    else if (status === "D") {
      batch.delete(path);
      if (existing?.status === "R") batch.set(existing.oldPath, { status: "D", path: existing.oldPath, oldPath: "", at });
      else if (existing?.status !== "A") batch.set(path, { status: "D", path, oldPath: "", at, stamp });
    } else {
      batch.delete(from);
      const origin = existing?.status === "R" ? existing.oldPath : oldPath;
      if (existing?.status === "A") batch.set(path, { status: "A", path, oldPath: "", at, stamp: existing.stamp });
      else if (origin === path) batch.set(path, { status: "M", path, oldPath: "", at, edits: 1 });
      else batch.set(path, { status: "R", path, oldPath: origin, at });
    }
    this.schedule();
  }
  event(source, change, at) { this.events[source].push({ change, at }); this.schedule(); }
  schedule() {
    if (this.closing) { this.flush(); return; }
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.guard(() => this.flush()), QUIET_MS);
    this.deadline ||= setTimeout(() => this.guard(() => this.flush()), MAX_WAIT_MS);
  }
  flush() {
    clearTimeout(this.quiet); clearTimeout(this.deadline); this.quiet = null; this.deadline = null;
    let wrote = false;
    for (const source of SOURCES) {
      const files = paired([...this.pending[source].values()]), events = this.events[source];
      this.pending[source].clear(); this.events[source] = [];
      if (!files.length && !events.length) continue;
      const changes = [...files.map(change => (change.status === "R" ? ["R", change.path, change.oldPath] : [change.status, change.path])), ...events.map(event => event.change)];
      try { this.append(source, Math.max(...files.map(change => change.at), ...events.map(event => event.at)), changes); wrote = true; }
      catch (error) { this.logger?.warn?.("notify.change-log", { error: error?.name || "Error" }); }
    }
    for (const [path, at] of this.fresh) if (this.clock() - at > OPENED_MS) this.fresh.delete(path);
    if (wrote || this.dirty) { try { this.saveSnapshot(); } catch (error) { this.logger?.warn?.("notify.change-log", { error: error?.name || "Error" }); } }
  }
  append(source, at, changes) {
    const previous = this.entries.at(-1), time = Math.max(Math.floor(at), Math.min((previous?.at || 0) + 1, this.clock()));
    const body = { at: time, source, changes };
    const entry = { id: createHash("sha1").update(`${previous?.id || START}\n${JSON.stringify(body)}`).digest("hex"), ...body };
    fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`);
    this.entries.push(entry);
    for (const listener of this.listeners) { try { listener(entry); } catch (error) { this.logger?.warn?.("notify.change-log", { error: error?.name || "Error" }); } }
  }
  dispose() {
    if (this.disposed) return;
    try { if (this.started) this.flush(); } finally { this.disposed = true; this.listeners.clear(); clearTimeout(this.quiet); clearTimeout(this.deadline); clearTimeout(this.rewatchTimer); }
  }

  async read({ since = 0, limit = 2000 } = {}) {
    await this.opened();
    this.flush();
    const list = this.entries.filter(entry => entry.at >= since), count = Number.isSafeInteger(limit) && limit > 0 ? limit : 2000;
    return { entries: list.slice(-count).map(entry => ({ ...entry, changes: entry.changes.map(change => [...change]) })), more: list.length > count };
  }
}

function open(plugin) {
  const root = plugin.app.vault.adapter?.getBasePath?.(), folder = pluginFolder(plugin);
  if (!root || !folder) throw new Error(t("My activity needs a vault folder on this computer."));
  const log = new ChangeLog({ app: plugin.app, folder: paths.join(folder, "activity", localDevice(plugin.app)), root, records: () => plugin.provider(), logger: plugin.logger });
  void log.start(plugin);
  return log;
}

module.exports = { ChangeLog, open, paired, legacyOwn, excludedIn001, LOCAL, OUTSIDE, SOURCES };
