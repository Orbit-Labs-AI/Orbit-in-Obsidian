"use strict";
// Orbit Notify's change log: what changed in the vault, recorded on this device for the activity view. A personal vault
// keeps no such record, so the log is made from what Obsidian reports while it runs and from a comparison with the
// vault's last known state when it starts:
//   - notes and other files added, edited, renamed or moved, and deleted;
//   - tasks of the task list created and completed (the record service's tasks against the ones known before);
//   - pages that started to wait for review, were approved, or got a request for changes (their review properties).
// Each change has a source. "local": made in Obsidian on this device by the person: an edit of a note they typed in
// within the last 30 seconds, a note that opens right after it was created, a file added, renamed or deleted within 3
// seconds of their own input while a window of Obsidian has the focus, and a save that follows their click (a task ticked
// in Board, a review step) or their own file operation (the links Obsidian rewrites after a rename) within a second or
// two. A task or review change takes the source of the write that caused it. "outside": every other change: an agent or
// another program that writes files, a sync tool bringing another device's work, and what changed while Obsidian was
// closed. That split is a best guess from timing.
//
// The log holds paths, task IDs, times and kinds of change, never text, and stays on this device: log.jsonl and
// snapshot.json in <config>/plugins/orbit-notify/activity/<device>/, each device writing only its own folder (named by an
// ID kept in Obsidian's local storage). One entry is one batch of changes from one source, kept 120 days:
//   {"id":"<40 hex>","at":<ms>,"source":"local"|"outside","changes":[["A"|"M"|"D","<path>"],["R","<path>","<old path>"],
//     ["T","<task id>","created"|"completed"],["V","<path>","requested"|"approved"|"changes"]]}
// The snapshot keeps each watched file as [modification time, size] and a note whose words the statistics counted
// (change-stats.js) as [modification time, size, words], the count of that version; a reader of the two-number form
// takes the first two. Listeners (`listen`) hear of every entry once it is written; the statistics count from them.
//
// Files that Orbit keeps by itself are no changes of the vault and stay out of the watched set: Orbit's store (Orbit/),
// the task list and its quarter pages, and what Orbit Personal 0.0.1 left: its store, a folder at the vault root named
// "Collaboration" (in any letter case) while its store.json says that 0.0.1 set it up ("movedBy": "me"), and its own
// files in the task folder "<name> (@me)". The snapshot names the folders that were left out when it was written
// (`excluded`; a snapshot of 0.0.1 names none and is read with that version's rules). A file that joins or leaves the
// watched set only because the folders left out changed (an update, the old store emptied by the first start) joins or
// leaves quietly: it was not added or deleted. A file moved between the watched set and a folder left out is a move.
const fs = require("node:fs");
const paths = require("node:path");
const { createHash } = require("node:crypto");
const { inStore, within, storeRoot } = require("../../../core/store-layout");
const { isPersonalTaskPath } = require("../../../core/personal-tasks");
const { reviewState } = require("../../../core/review-state");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { localDevice, pluginFolder } = require("./common");

const LOCAL = "local", OUTSIDE = "outside", SOURCES = Object.freeze([LOCAL, OUTSIDE]);
// Each entry's ID chains to the one before it, starting here.
const START = createHash("sha1").update("orbit-personal change log").digest("hex");
const DAY = 86400000, KEEP_DAYS = 120;
// A batch is written after this long without a change, and at the latest this long after its first change.
const QUIET_MS = 60000, MAX_WAIT_MS = 10 * 60000;
// How long after typing in a note its saves count as the person's, how long after any input a file operation does, how
// long a new note has to open, how long after a click a save of any note counts as the person's, and how long after the
// person's own file operation the saves that follow it do.
const TYPED_MS = 30000, INPUT_MS = 3000, OPENED_MS = 5000, CLICK_MS = 1500, FOLLOW_MS = 2000;
// A task change takes the source of the task list's last write within TASK_MS. A verdict (approved, changes requested)
// changes only properties: its own write, when it came within STEP_MS before it, is no edit of the page.
const TASK_MS = 60000, STEP_MS = 2000;
// Review properties are compared once Obsidian has read every page; at the latest after this long.
const RESOLVE_WAIT_MS = 15000;
// The watched set is drawn again this long after the marker of 0.0.1's store changed (several changes join).
const REWATCH_MS = 2000;
// Orbit Personal 0.0.1: its store's folder at the vault root (compared without regard to case), the marker in it and
// the name that marks it as that version's, at most this large.
const LEGACY_STORE = "collaboration", LEGACY_MARKER = "store.json", LEGACY_BY = "me", MARKER_BYTES = 262144;
// 0.0.1's own files in its task folders "<name> (@login)": the task list and its quarter pages, the folder's marker and
// the board's link page, matched as 0.0.1 matched them.
const LEGACY_OWN = Object.freeze([
  /^(?:[^/]+\/)*[^/]+ \(@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\)\/(?:任务与待办|已完成任务 \d{4} Q[1-4])\.md$/i,
  /(?:^|\/)[^/]+ \(@[a-z0-9-]+\)\/(?:(?:[^/]+\/)?orbit-member-folder\.json|个人看板\.md)$/i,
]);
const legacyOwn = path => LEGACY_OWN.some(pattern => pattern.test(path));
// 0.0.1's own files wherever the person keeps them, as its migration finds them (Orbit Personal's migrate.js): the file
// that marks a folder as its own, by name, and the notes that it wrote, by their properties.
const LEGACY_BINDING = "orbit-member-folder.json", LEGACY_KINDS = Object.freeze(["personal-tasks", "personal-board"]);
// What 0.0.1 left out of its log: any folder at the vault root named "collaboration" (in any letter case, marker or
// not), the store of the suite's first layout (Agent/collaboration/, exactly) and its own files.
const excludedIn001 = path => path.split("/")[0].toLowerCase() === LEGACY_STORE || within(path, "Agent/collaboration") || legacyOwn(path);
// Whether a path is 0.0.1's store folder at the vault root, or its marker.
const legacyPlace = path => {
  if (typeof path !== "string") return false;
  const parts = path.split("/");
  return parts[0].toLowerCase() === LEGACY_STORE && (parts.length === 1 || (parts.length === 2 && parts[1] === LEGACY_MARKER));
};
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index]);
// A review state as the step that led to it.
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
// An entry as read from the log, or null. Entries of the first version named their source `by` ("me" or "outside").
function entryOf(value) {
  if (!value || typeof value !== "object" || !/^[0-9a-f]{40}$/.test(value.id) || !Number.isSafeInteger(value.at) || value.at <= 0) return null;
  const source = SOURCES.includes(value.source) ? value.source : value.by === "me" ? LOCAL : value.by === OUTSIDE ? OUTSIDE : "";
  if (!source || !Array.isArray(value.changes) || !value.changes.length || !value.changes.every(validChange)) return null;
  return { id: value.id, at: value.at, source, changes: value.changes };
}
// A file that another program moves arrives as a deletion and an addition (Obsidian's watcher pairs nothing): one of
// each in a batch, with the same modification time and size and some content, are one rename.
function paired(changes) {
  const stamped = change => Array.isArray(change.stamp) && change.stamp[1] > 0;
  const gone = changes.filter(change => change.status === "D" && stamped(change)), used = new Set(), out = [];
  for (const change of changes) {
    const from = change.status === "A" && stamped(change)
      ? gone.find(item => !used.has(item) && item.path !== change.path && item.stamp[0] === change.stamp[0] && item.stamp[1] === change.stamp[1]) : null;
    if (from) { used.add(from); out.push({ status: "R", path: change.path, oldPath: from.path, at: Math.max(change.at, from.at) }); }
    else out.push(change);
  }
  return out.filter(change => !used.has(change));
}
const sameMap = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

class ChangeLog {
  // app: Obsidian's app. folder: the absolute folder of the log's two files. root: the vault's folder on disk (where the
  // marker of 0.0.1's store is read). records(): the record service's API or null.
  constructor({ app, folder, root = "", records = () => null, clock = Date.now, logger = null }) {
    Object.assign(this, { app, folder, root, records, clock, logger });
    this.entries = [];
    // The vault as last known: files with [modification time, size]; tasks with whether they are done; the review state
    // of pages under review. Tasks and reviews are null until first known. `before` holds the folders that the snapshot
    // read at the start had left out (null for a snapshot of 0.0.1); `legacy` the root folders of 0.0.1's store now.
    // `tasksAt`: since when the task list is known, so a task that comes in with an earlier time was not created now.
    this.files = new Map(); this.tasks = null; this.reviews = null; this.snapshotAt = 0; this.hadSnapshot = false; this.dirty = false;
    this.before = null; this.legacy = []; this.tasksAt = 0; this.rewatchTimer = null;
    // Word counts of notes: path → [modification time, size, words] of the version counted. A count stays after its note
    // was deleted until the statistics took it (setWords with no stamp); the snapshot writes only the counts of files it
    // holds whose version is the one counted. `loaded`: how many entries came from the file (the rest are this session's).
    this.words = new Map(); this.wordsChanged = false; this.filesVersion = 0; this.listeners = new Set(); this.loaded = 0;
    // The open batches per source: file changes by path, and task and review changes.
    this.pending = { [LOCAL]: new Map(), [OUTSIDE]: new Map() }; this.events = { [LOCAL]: [], [OUTSIDE]: [] };
    this.typed = new Map(); this.fresh = new Map(); this.lastInput = 0; this.lastPointer = 0; this.lastOwn = 0; this.taskWrite = null;
    this.tasksSeen = false; this.reviewsSeen = false;
    this.quiet = null; this.deadline = null; this.started = false; this.disposed = false; this.ready = null; this.failure = null;
    // Whether the window is going (pagehide came): changes are written at once then.
    this.closing = false;
  }
  get logFile() { return paths.join(this.folder, "log.jsonl"); }
  get snapshotFile() { return paths.join(this.folder, "snapshot.json"); }

  // Reads the two files, logs what changed since the snapshot and starts to listen, once Obsidian's file index is
  // complete (layout ready): before that, files not yet indexed would count as deleted. `plugin` registers the
  // listeners, so they go when the plugin unloads. Resolves when the log can be read.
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
    // The review properties of the pages are compared once Obsidian has read them all.
    const reviews = () => this.guard(() => { if (!this.reviewsSeen && !this.disposed) { this.reviewsSeen = true; this.reconcileReviews(); } });
    if (metadataCache.resolved === true) reviews();
    else {
      plugin.registerEvent(metadataCache.on("resolved", reviews));
      const timer = setTimeout(reviews, RESOLVE_WAIT_MS);
      plugin.register(() => clearTimeout(timer));
    }
    // The person's input, in the main window and in every pop-out window (each has a document of its own).
    const listen = doc => {
      if (!doc) return;
      for (const name of ["keydown", "pointerdown", "drop", "paste"]) {
        plugin.registerDomEvent(doc, name, () => { this.lastInput = this.clock(); if (name === "pointerdown" || name === "drop") this.lastPointer = this.lastInput; }, { capture: true, passive: true });
      }
    };
    listen(document);
    plugin.registerEvent(workspace.on("window-open", (opened, popout) => this.guard(() => listen(popout?.document || opened?.doc))));
    // Obsidian quits without unloading its plugins: the open batches are written when it says so (its quit event) and when
    // the window goes (pagehide). From then on a change is written as soon as it comes (`closing`, see schedule()): the
    // save of an editor that a quit starts ends after the page hid. Never on beforeunload: with a listener of a plugin
    // there, Obsidian's quit that has to save an editor first closes the window but leaves Obsidian running (macOS).
    plugin.registerEvent(workspace.on("quit", () => this.guard(() => this.flush())));
    plugin.registerDomEvent(window, "pagehide", () => this.guard(() => { this.closing = true; this.flush(); }));
    plugin.register(() => this.dispose());
    this.onTasks();
  }
  // Reads wait for the start and pass on its failure.
  async opened() {
    await this.ready;
    if (this.failure) throw this.failure;
    if (!this.started || this.disposed) throw new Error(t("The change log is closed."));
  }
  // A listener must never break Obsidian's own handling of the event.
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
      // An entry stamped more than a day ahead was written while the clock was wrong: it would never leave the log.
      if (!entry || entry.at < oldest || entry.at > latest || ids.has(entry.id)) { rewrite = true; continue; }
      if (value.source !== entry.source) rewrite = true;
      ids.add(entry.id); this.entries.push(entry);
    }
    // Old, unreadable and first-version lines are written again in the current form; the entries keep their order.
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
  // The folders left out now: Orbit's store and the root folders of 0.0.1's store.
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
  // ---- Word counts and listeners, for the statistics (change-stats.js) ----------------------------------------------
  // `listener(entry)` runs after each entry is written; the returned function removes it.
  listen(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  // A note's last counted words, whatever version they belong to, or undefined.
  wordsOf(path) { return this.words.get(path)?.[2]; }
  // The words of a note's version `stamp` ([modification time, size]); without a stamp the count goes.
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
  // Whether an open batch holds a change of the path, not yet written.
  pendingPath(path) { return SOURCES.some(source => this.pending[source].has(path)); }
  // Writes counts that changed now, unless a batch is open: a snapshot must not hide the open batch's changes from the
  // next start's comparison if Obsidian stops before the batch is written. The batch's own write takes the counts along.
  saveWords() {
    if (!this.wordsChanged || !this.started || this.disposed) return;
    if (SOURCES.some(source => this.pending[source].size || this.events[source].length)) return;
    try { this.saveSnapshot(); } catch (error) { this.logger?.warn?.("notify.change-log", { error: error?.name || "Error" }); }
  }

  // The root folders that hold 0.0.1's store: named "Collaboration" in any letter case, with a store.json that says
  // "movedBy": "me". The marker is read from the disk, so the answer does not wait for Obsidian to read the file.
  legacyStores() {
    const found = [];
    for (const child of this.app.vault.getRoot?.()?.children || []) {
      if (!Array.isArray(child?.children) || typeof child.name !== "string" || child.name.toLowerCase() !== LEGACY_STORE || !this.root) continue;
      try {
        const file = paths.join(this.root, child.path, LEGACY_MARKER);
        if (fs.statSync(file).size > MARKER_BYTES) continue;
        const marker = JSON.parse(fs.readFileSync(file, "utf8"));
        if (marker && typeof marker === "object" && marker.movedBy === LEGACY_BY) found.push(child.path);
      } catch { /* No marker: the folder is the person's. */ }
    }
    return found.sort();
  }
  // The task list and its quarter pages are Orbit's own: their writes tell the source of task changes, not page edits.
  taskDocument(path) { return isPersonalTaskPath(path, this.app); }
  // A note that 0.0.1 wrote: `orbit_kind: personal-tasks` or `personal-board`, with `orbit_member: me` or
  // `orbit_owner: me` (this version writes neither kind).
  legacyNote(path) {
    if (!isMarkdown(path)) return false;
    try {
      const file = this.app.vault.getAbstractFileByPath(path), front = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : null;
      return Boolean(front) && LEGACY_KINDS.includes(front.orbit_kind) && (front.orbit_member === LEGACY_BY || front.orbit_owner === LEGACY_BY);
    } catch { return false; }
  }
  // The files that Orbit keeps by itself, outside its store.
  ownFile(path) { return legacyOwn(path) || path.split("/").at(-1) === LEGACY_BINDING || this.legacyNote(path) || this.taskDocument(path); }
  // Whether a path is left out now, and whether it was left out when the snapshot read at the start was written.
  excluded(path) { return inStore(path) || this.legacy.some(folder => within(path, folder)) || this.ownFile(path); }
  excludedBefore(path) {
    if (!this.before) return excludedIn001(path);
    return this.before.some(folder => within(path, folder)) || this.ownFile(path);
  }
  tracks(file) { return Boolean(file && file.stat && typeof file.path === "string" && !this.excluded(file.path)); }
  stampOf(file) { return [Number(file.stat?.mtime) || 0, Number(file.stat?.size) || 0]; }
  // A page's review state as Obsidian read it, or "".
  reviewOf(file) { try { return reviewState(this.app.metadataCache.getFileCache(file)?.frontmatter)?.state || ""; } catch { return ""; } }

  // What changed between the snapshot and the vault as it is now, logged as outside: one entry per day of the files'
  // modification times. A deleted file and a new one with the same time and size are one rename. The first start has no
  // snapshot and logs nothing, since every file would be new. A file that the snapshot's rules left out and that is
  // watched now, and a file that the snapshot holds and that is still in the vault but left out now, joined or left the
  // watched set because the folders left out changed: no entry.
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
    const clock = this.clock();
    for (const [path, stamp] of added) {
      const from = stamp[1] > 0 ? removed.findIndex(([, old]) => old && old[0] === stamp[0] && old[1] === stamp[1]) : -1;
      if (from >= 0) { found.push({ at: clock, change: ["R", path, removed[from][0]] }); this.moveReview(removed[from][0], path); this.moveWords(removed[from][0], path); removed[from][1] = null; }
      else found.push({ at: stamp[0], change: ["A", path] });
    }
    for (const [path, stamp] of removed) if (stamp) { found.push({ at: clock, change: ["D", path] }); this.moveReview(path, ""); }
    this.files = now; this.filesVersion++;
    if (found.length) this.appendGrouped(OUTSIDE, found);
    if (found.length || quiet) this.saveSnapshot();
  }
  // 0.0.1's store came or went (its marker or its folder changed): the watched set is drawn again, quietly. A file that
  // joins keeps its state as it is now (a page under review its review state), a file that leaves is forgotten; neither
  // is a change of the vault. A marker that appears (`now`: created, edited, renamed to its name) counts at once, so the
  // marker and its folder's files are left out from their first event; a marker that goes counts a moment later, once
  // the deletions of the rest of its folder have arrived.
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
  // Changes found at a start: they happened after the snapshot was written and before now, whatever time a file itself
  // carries (a file copied into the vault keeps the time of its last edit elsewhere). One entry per day.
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

  // Whether a window of Obsidian has the focus (the active one may be a pop-out).
  focused() { try { return (typeof activeDocument !== "undefined" ? activeDocument : document).hasFocus(); } catch { return true; } }
  recentInput(now) { return now - this.lastInput < INPUT_MS && this.focused(); }
  recentClick(now) { return now - this.lastPointer < CLICK_MS && this.focused(); }
  // The source of a write to a note: the person's when they typed in it, when it is the note in front and follows their
  // input, or when it follows their click or their own file operation. Typing alone does not make another note's save
  // theirs: an agent may write while the person types elsewhere.
  writeSource(path, now) {
    const typed = now - (this.typed.get(path) || 0) < TYPED_MS;
    const active = !typed && this.app.workspace.getActiveFile?.()?.path === path && this.recentInput(now);
    const follows = !typed && !active && (this.recentClick(now) || now - this.lastOwn < FOLLOW_MS);
    return typed || active || follows || this.pending[LOCAL].has(path) ? LOCAL : OUTSIDE;
  }
  // A write of the task list is the person's when it follows their input there or in Board (a click, Enter in a dialog).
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
    // A new note is the person's when it opens right away (onOpen); another new file when it follows their input.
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
    // A page that comes in from a folder left out brings its review state, quietly.
    if (tracked && !known && this.reviews && isMarkdown(file.path)) { const state = this.reviewOf(file); if (state) { this.reviews.set(file.path, state); this.dirty = true; } }
    if (!known && !tracked) return;
    const source = this.recentInput(now) ? LOCAL : OUTSIDE;
    if (source === LOCAL) this.lastOwn = now;
    // A move into or out of a folder left out (Orbit's store, the store of 0.0.1) is a move as well: the file is still in
    // the vault.
    this.note(source, "R", file.path, oldPath, now);
  }

  // The record service's tasks against the ones known before: a new task was created, a task that turned done was
  // completed. The first comparison of a session also finds what changed while Obsidian was closed (outside, at the
  // tasks' own times); without an earlier list it only records the tasks. A new task whose creation time is before the
  // task list was known (`tasksAt`) was not created now: the tasks that the first start carries over from 0.0.1 keep
  // their times and join quietly.
  onTasks() {
    const api = this.records();
    if (!api || typeof api.ready !== "function" || !api.ready()) return;
    // The records are read again only when the record service's revision of them rose.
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
  // The step between two review states: a page that starts to wait for review was requested (a revision asks again), and
  // the person's verdicts. A page that leaves review, or keeps waiting, took no step to show.
  stepOf(before, state) {
    const step = state === before ? "" : STEP[state] || "";
    return step === "requested" && STEP[before] === "requested" ? "" : step;
  }
  // A page's review properties changed. A watched note whose properties now make it one of Orbit's own files (Obsidian
  // read them only now, or they were changed) leaves the watched set quietly.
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
  // The review states of the vault's pages against the ones known before, once Obsidian has read every page: what
  // changed while Obsidian was closed (outside, at the page's modification time). Without an earlier list it only
  // records them; a page that the snapshot's rules left out joins with its state, quietly.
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
  // A page under review that moved (to "": went away) keeps its state under its new path.
  moveReview(from, to) {
    if (!this.reviews?.has(from)) return;
    if (to) this.reviews.set(to, this.reviews.get(from));
    this.reviews.delete(from); this.dirty = true;
  }
  // The source of the write that changed a page's properties a moment ago, else the source a write would have now.
  stepSource(path, now) {
    for (const source of SOURCES) { const change = this.pending[source].get(path); if (change && now - change.at < STEP_MS) return source; }
    return this.writeSource(path, now);
  }
  // A verdict's own write is no edit of the page: it leaves the open batch, unless the page was edited before it.
  dropStepWrite(path, now) {
    for (const source of SOURCES) {
      const change = this.pending[source].get(path);
      if (change?.status !== "M" || now - change.at >= STEP_MS) continue;
      if (change.edits > 1) change.edits--; else this.pending[source].delete(path);
    }
  }

  // Adds a file change to the source's open batch. Changes of one path in one batch fold into the one that tells the
  // result. `stamp` is the file's [modification time, size] at an addition or before a deletion (see paired()).
  note(source, status, path, oldPath, at, stamp = null) {
    const batch = this.pending[source], other = this.pending[source === LOCAL ? OUTSIDE : LOCAL];
    // The person's change of a path takes over what the other source's open batch holds for it, and the other way round.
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
      // Renamed back to the name it had when the batch began: what is left is, at most, an edit.
      else if (origin === path) batch.set(path, { status: "M", path, oldPath: "", at, edits: 1 });
      else batch.set(path, { status: "R", path, oldPath: origin, at });
    }
    this.schedule();
  }
  // Adds a task or review change to the source's open batch.
  event(source, change, at) { this.events[source].push({ change, at }); this.schedule(); }
  schedule() {
    // While the window goes no timer fires any more: a change is written at once.
    if (this.closing) { this.flush(); return; }
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.guard(() => this.flush()), QUIET_MS);
    this.deadline ||= setTimeout(() => this.guard(() => this.flush()), MAX_WAIT_MS);
  }
  // Writes the open batches as entries, the person's first, and the snapshot they lead to.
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
    // Entries keep increasing times, but never run ahead of the clock (a clock that once jumped forward would otherwise
    // stamp every later entry in the future).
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

  // The entries from `since` (ms) on, oldest first, the newest `limit` of them: { entries, more }. What waits in the open
  // batches is written first, so a read shows every change so far.
  async read({ since = 0, limit = 2000 } = {}) {
    await this.opened();
    this.flush();
    const list = this.entries.filter(entry => entry.at >= since), count = Number.isSafeInteger(limit) && limit > 0 ? limit : 2000;
    return { entries: list.slice(-count).map(entry => ({ ...entry, changes: entry.changes.map(change => [...change]) })), more: list.length > count };
  }
}

// The change log of Orbit Notify in this vault, started. Its folder carries this device's ID (common.js), as the
// delivery state's file does.
function open(plugin) {
  const root = plugin.app.vault.adapter?.getBasePath?.(), folder = pluginFolder(plugin);
  if (!root || !folder) throw new Error(t("My activity needs a vault folder on this computer."));
  const log = new ChangeLog({ app: plugin.app, folder: paths.join(folder, "activity", localDevice(plugin.app)), root, records: () => plugin.provider(), logger: plugin.logger });
  void log.start(plugin);
  return log;
}

module.exports = { ChangeLog, open, paired, legacyOwn, excludedIn001, LOCAL, OUTSIDE, SOURCES };
