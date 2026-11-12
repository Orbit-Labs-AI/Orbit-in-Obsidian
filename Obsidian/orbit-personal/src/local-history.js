"use strict";
// Orbit Personal: this device's change log of the vault, which the activity view reads through the methods of the
// upstream Git reader (orbit-collab-core/git-history.js: head, exists, markdownLog, changes, commitBefore, blobs).
//
// A personal vault is no Git repository, so nothing records which file changed when. This module does, from what
// Obsidian reports while it runs and from a comparison with the vault's last known state when it starts:
//   - a change made in Obsidian on this device belongs to the account ("me"): an edit of a note the person typed in
//     within the last 30 seconds, a note that opens right after it was created, a file added, renamed or deleted
//     within 3 seconds of the person's own input while a window of Obsidian has the focus, and a save that follows the
//     person's click (a task ticked in Board, a review step) or their own file operation (the links Obsidian rewrites
//     in other notes after a rename) within a second or two;
//   - every other change belongs to OUTSIDE, a fixed name that is no account: an agent or another program that writes
//     files, Obsidian Sync bringing another device's work, and whatever changed while Obsidian was closed.
// That split is a best guess from timing, not a record of authorship.
//
// The log holds paths, times and the kind of change (added, modified, renamed, deleted), never text, and it stays on
// the device: log.jsonl and snapshot.json in <config>/plugins/orbit-notify/activity/<device>/. Obsidian Sync does not
// carry that folder; a tool that syncs the whole vault folder does, and then each device still writes only its own
// files, named by an ID kept in Obsidian's local storage. Changes inside the suite's own store and of the files Orbit
// keeps in the task folder are not logged. One entry is one batch of changes by one side:
//   {"id":"<40 hex>","at":<ms>,"by":"me"|"outside","changes":[["A"|"M"|"D"|"R","<path>","<old path of R>"],…]}
// The view sees each entry as a commit, so its rules for rows apply unchanged: one row per page and side for all its
// edits in the range, and one folding row for five or more files changed in one batch.
const fs = require("node:fs");
const paths = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const { inStore } = require("@upstream/orbit-collab-core/store-layout");
const { isPersonalTaskPath } = require("@upstream/orbit-collab-core/personal-tasks");

const OUTSIDE = "outside";
// The log's fixed start: the head of an empty log, and a base that every log holds.
const GENESIS = createHash("sha1").update("orbit-personal change log").digest("hex");
const DAY = 86400000, KEEP_DAYS = 120;
// A batch is written after this long without a change, and at the latest this long after its first change.
const QUIET_MS = 60000, MAX_WAIT_MS = 10 * 60000;
// How long after typing in a note its saves count as the person's, how long after any input a file operation does, how
// long a new note has to open, how long after a click a save of any note counts as the person's, and how long after
// the person's own file operation the saves that follow it do.
const TYPED_MS = 30000, INPUT_MS = 3000, OPENED_MS = 5000, CLICK_MS = 1500, FOLLOW_MS = 2000;
const DEVICE_KEY = "orbit-personal-history-device";
const SIDES = ["me", OUTSIDE];
const isMarkdown = path => /\.md$/i.test(path);
// Files that Orbit keeps by itself in the task folder ("<name> (@me)"): the task list and its period pages, the personal
// board and the folder's marker. Their changes are Orbit's bookkeeping, not activity.
const OWN_FILE = /(?:^|\/)[^/]+ \(@[a-z0-9-]+\)\/(?:(?:[^/]+\/)?orbit-member-folder\.json|个人看板\.md)$/i;
const ownFile = path => isPersonalTaskPath(path) || OWN_FILE.test(path);
const validChange = change => Array.isArray(change) && "AMDR".includes(change[0]) && change[0].length === 1 && typeof change[1] === "string" && Boolean(change[1])
  && (change[0] !== "R" || (typeof change[2] === "string" && Boolean(change[2])));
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
const validEntry = entry => entry && /^[0-9a-f]{40}$/.test(entry.id) && Number.isSafeInteger(entry.at) && entry.at > 0 && SIDES.includes(entry.by)
  && Array.isArray(entry.changes) && entry.changes.length > 0 && entry.changes.every(validChange);

class LocalHistory {
  // app: Obsidian's app. folder: the absolute folder of the two files. actor(): the account's login now.
  constructor({ app, folder, actor, clock = Date.now, logger = null }) {
    Object.assign(this, { app, folder, actor, clock, logger });
    this.entries = []; this.positions = new Map(); this.snapshot = new Map();
    this.pending = { me: new Map(), [OUTSIDE]: new Map() };
    this.typed = new Map(); this.fresh = new Map(); this.lastInput = 0; this.lastPointer = 0; this.lastOwn = 0; this.snapshotAt = 0;
    this.quiet = null; this.deadline = null; this.started = false; this.disposed = false; this.ready = null; this.failure = null;
  }
  get logFile() { return paths.join(this.folder, "log.jsonl"); }
  get snapshotFile() { return paths.join(this.folder, "snapshot.json"); }

  // Reads the two files, logs what changed since the snapshot and starts to listen, once Obsidian's file index is
  // complete (layout ready): before that, files not yet indexed would count as deleted. `plugin` registers the
  // listeners, so they go when the plugin unloads. Resolves when the log can be read.
  start(plugin) {
    return (this.ready ||= new Promise(resolve => this.app.workspace.onLayoutReady(() => {
      try { if (!this.disposed) this.begin(plugin); }
      catch (error) { this.failure = error; this.logger?.warn?.("personal.history", { error: error?.name || "Error" }); }
      resolve();
    })));
  }
  begin(plugin) {
    this.started = true;
    fs.mkdirSync(this.folder, { recursive: true });
    this.load();
    this.reconcile();
    const { vault, workspace } = this.app;
    plugin.registerEvent(vault.on("create", file => this.guard(() => this.onCreate(file))));
    plugin.registerEvent(vault.on("modify", file => this.guard(() => this.onModify(file))));
    plugin.registerEvent(vault.on("delete", file => this.guard(() => this.onDelete(file))));
    plugin.registerEvent(vault.on("rename", (file, oldPath) => this.guard(() => this.onRename(file, oldPath))));
    plugin.registerEvent(workspace.on("editor-change", (editor, info) => { const path = info?.file?.path; if (path) this.typed.set(path, this.clock()); }));
    plugin.registerEvent(workspace.on("file-open", file => this.guard(() => this.onOpen(file))));
    // The person's input, in the main window and in every pop-out window (each has a document of its own).
    const listen = doc => {
      if (!doc) return;
      for (const name of ["keydown", "pointerdown", "drop", "paste"]) {
        plugin.registerDomEvent(doc, name, () => { this.lastInput = this.clock(); if (name === "pointerdown" || name === "drop") this.lastPointer = this.lastInput; }, { capture: true, passive: true });
      }
    };
    listen(document);
    plugin.registerEvent(workspace.on("window-open", (opened, popout) => this.guard(() => listen(popout?.document || opened?.doc))));
    // Obsidian quits without unloading its plugins: the open batches are written when it says so, and when the window goes.
    plugin.registerEvent(workspace.on("quit", () => this.guard(() => this.flush())));
    plugin.registerDomEvent(window, "beforeunload", () => this.guard(() => this.flush()));
    plugin.register(() => this.dispose());
  }
  // The reader's methods wait for the start and pass on its failure.
  async opened() {
    await this.ready;
    if (this.failure) throw this.failure;
    if (!this.started || this.disposed) throw new Error("The change log is closed.");
  }
  // A listener must never break Obsidian's own handling of the event.
  guard(work) { try { if (!this.disposed) work(); } catch (error) { this.logger?.warn?.("personal.history", { error: error?.name || "Error" }); } }

  load() {
    let text = "";
    try { text = fs.readFileSync(this.logFile, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    const oldest = this.clock() - KEEP_DAYS * DAY, latest = this.clock() + DAY;
    let dropped = false;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let entry = null;
      try { entry = JSON.parse(line); } catch { entry = null; }
      // An entry stamped more than a day ahead was written while the clock was wrong: it would never leave the log.
      if (!validEntry(entry) || entry.at < oldest || entry.at > latest || this.positions.has(entry.id)) { dropped = true; continue; }
      this.positions.set(entry.id, this.entries.length); this.entries.push(entry);
    }
    // Old and unreadable lines leave the file once it is read; the entries that stay keep their order.
    if (dropped) this.writeWhole(this.logFile, this.entries.map(entry => JSON.stringify(entry)).join("\n") + (this.entries.length ? "\n" : ""));
    this.hadSnapshot = false;
    try {
      const data = JSON.parse(fs.readFileSync(this.snapshotFile, "utf8"));
      if (data && typeof data.files === "object" && data.files && !Array.isArray(data.files)) {
        for (const [path, stamp] of Object.entries(data.files)) if (Array.isArray(stamp) && Number.isFinite(stamp[0]) && Number.isFinite(stamp[1])) this.snapshot.set(path, [stamp[0], stamp[1]]);
        this.hadSnapshot = true; this.snapshotAt = Number.isSafeInteger(data.at) ? data.at : 0;
      }
    } catch (error) { if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
  }
  writeWhole(file, text) {
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, file);
  }
  saveSnapshot() { this.writeWhole(this.snapshotFile, JSON.stringify({ at: this.clock(), files: Object.fromEntries(this.snapshot) })); }

  tracks(file) { return Boolean(file && file.stat && typeof file.path === "string" && !inStore(file.path) && !ownFile(file.path)); }
  stampOf(file) { return [Number(file.stat?.mtime) || 0, Number(file.stat?.size) || 0]; }

  // What changed between the snapshot and the vault as it is now, logged as OUTSIDE: one entry per day of the files'
  // modification times. A deleted file and a new one with the same time and size are one rename. The first start has no
  // snapshot and logs nothing, since every file would be new.
  reconcile() {
    const now = new Map();
    for (const file of this.app.vault.getFiles()) if (this.tracks(file)) now.set(file.path, this.stampOf(file));
    if (!this.hadSnapshot) { this.snapshot = now; this.saveSnapshot(); return; }
    const added = [], removed = [], changes = [];
    for (const [path, stamp] of now) {
      const before = this.snapshot.get(path);
      if (!before) added.push([path, stamp]);
      else if (before[0] !== stamp[0] || before[1] !== stamp[1]) changes.push({ at: stamp[0], change: ["M", path] });
    }
    for (const [path, stamp] of this.snapshot) if (!now.has(path)) removed.push([path, stamp]);
    const clock = this.clock();
    for (const [path, stamp] of added) {
      const from = stamp[1] > 0 ? removed.findIndex(([, old]) => old && old[0] === stamp[0] && old[1] === stamp[1]) : -1;
      if (from >= 0) { changes.push({ at: clock, change: ["R", path, removed[from][0]] }); removed[from][1] = null; }
      else changes.push({ at: stamp[0], change: ["A", path] });
    }
    for (const [path, stamp] of removed) if (stamp) changes.push({ at: clock, change: ["D", path] });
    this.snapshot = now;
    if (!changes.length) return;
    // A change found here happened after the snapshot was written and before now, whatever time the file itself carries
    // (a file copied into the vault keeps the time of its last edit elsewhere).
    const days = new Map(), earliest = Math.min(this.snapshotAt || 0, clock);
    for (const item of changes) {
      const at = Math.min(Math.max(item.at > 0 ? item.at : clock, earliest), clock), day = new Date(at).toDateString();
      if (!days.has(day)) days.set(day, { at: 0, changes: [] });
      const group = days.get(day); group.at = Math.max(group.at, at); group.changes.push(item.change);
    }
    for (const group of [...days.values()].sort((a, b) => a.at - b.at)) this.append(OUTSIDE, group.at, group.changes);
    this.saveSnapshot();
  }

  // Whether a window of Obsidian has the focus (the active one may be a pop-out).
  focused() { try { return (typeof activeDocument !== "undefined" ? activeDocument : document).hasFocus(); } catch { return true; } }
  recentInput(now) { return now - this.lastInput < INPUT_MS && this.focused(); }
  recentClick(now) { return now - this.lastPointer < CLICK_MS && this.focused(); }
  onCreate(file) {
    if (!this.tracks(file)) return;
    const now = this.clock();
    const stamp = this.stampOf(file), mine = !isMarkdown(file.path) && this.recentInput(now);
    this.snapshot.set(file.path, stamp);
    // A new note is the person's when it opens right away (onOpen); another new file when it follows their input.
    if (isMarkdown(file.path)) this.fresh.set(file.path, now);
    if (mine) this.lastOwn = now;
    this.note(mine ? "me" : OUTSIDE, "A", file.path, "", now, stamp);
  }
  onOpen(file) {
    const path = file?.path, at = path ? this.fresh.get(path) : 0;
    if (!at) return;
    this.fresh.delete(path);
    const change = this.pending[OUTSIDE].get(path);
    if (this.clock() - at > OPENED_MS || change?.status !== "A") return;
    this.pending[OUTSIDE].delete(path); this.pending.me.set(path, change);
  }
  onModify(file) {
    if (!this.tracks(file)) return;
    const stamp = this.stampOf(file), before = this.snapshot.get(file.path), now = this.clock();
    if (before && before[0] === stamp[0] && before[1] === stamp[1]) return;
    this.snapshot.set(file.path, stamp);
    const typed = now - (this.typed.get(file.path) || 0) < TYPED_MS;
    const active = !typed && this.app.workspace.getActiveFile?.()?.path === file.path && this.recentInput(now);
    // A save right after the person's click (a task ticked in Board, a review step) or right after their own file
    // operation (the links Obsidian rewrites in other notes after a rename) is theirs as well. Typing alone does not
    // make another note's save theirs: an agent may write while the person types elsewhere.
    const follows = !typed && !active && (this.recentClick(now) || now - this.lastOwn < FOLLOW_MS);
    this.note(typed || active || follows || this.pending.me.has(file.path) ? "me" : OUTSIDE, "M", file.path, "", now);
  }
  onDelete(file) {
    if (!file || typeof file.path !== "string" || !this.snapshot.has(file.path)) return;
    const now = this.clock(), stamp = this.snapshot.get(file.path), mine = this.recentInput(now);
    this.snapshot.delete(file.path); this.fresh.delete(file.path); this.typed.delete(file.path);
    if (mine) this.lastOwn = now;
    this.note(mine ? "me" : OUTSIDE, "D", file.path, "", now, stamp);
  }
  onRename(file, oldPath) {
    if (!file || !file.stat || typeof oldPath !== "string") return;
    const now = this.clock(), known = this.snapshot.delete(oldPath), tracked = this.tracks(file);
    if (this.typed.has(oldPath)) { this.typed.set(file.path, this.typed.get(oldPath)); this.typed.delete(oldPath); }
    if (tracked) this.snapshot.set(file.path, this.stampOf(file));
    const side = this.recentInput(now) ? "me" : OUTSIDE;
    if (side === "me") this.lastOwn = now;
    // A move out of the store is an addition, a move into it a deletion.
    if (known && tracked) this.note(side, "R", file.path, oldPath, now);
    else if (tracked) this.note(side, "A", file.path, "", now);
    else if (known) this.note(side, "D", oldPath, "", now);
  }

  // Adds a change to the side's open batch. Changes of one path in one batch fold into the one that tells the result.
  // `stamp` is the file's [modification time, size] at an addition or before a deletion (see paired()).
  note(side, status, path, oldPath, at, stamp = null) {
    const batch = this.pending[side], other = this.pending[side === "me" ? OUTSIDE : "me"];
    // The person's change of a path takes over what the other side's open batch holds for it, and the other way round.
    const carried = other.get(status === "R" ? oldPath : path);
    if (carried) { other.delete(carried.path); batch.set(carried.path, carried); }
    const from = status === "R" ? oldPath : path, existing = batch.get(from);
    if (status === "A") batch.set(path, existing?.status === "D" ? { status: "M", path, oldPath: "", at } : { status: "A", path, oldPath: "", at, stamp });
    else if (status === "M") batch.set(path, existing ? { ...existing, at } : { status: "M", path, oldPath: "", at });
    else if (status === "D") {
      batch.delete(path);
      if (existing?.status === "R") batch.set(existing.oldPath, { status: "D", path: existing.oldPath, oldPath: "", at });
      else if (existing?.status !== "A") batch.set(path, { status: "D", path, oldPath: "", at, stamp });
    } else {
      batch.delete(from);
      const origin = existing?.status === "R" ? existing.oldPath : oldPath;
      if (existing?.status === "A") batch.set(path, { status: "A", path, oldPath: "", at, stamp: existing.stamp });
      // Renamed back to the name it had when the batch began: what is left is, at most, an edit.
      else if (origin === path) batch.set(path, { status: "M", path, oldPath: "", at });
      else batch.set(path, { status: "R", path, oldPath: origin, at });
    }
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.flush(), QUIET_MS);
    this.deadline ||= setTimeout(() => this.flush(), MAX_WAIT_MS);
  }
  // Writes the open batches as entries, the person's first, and the snapshot they lead to.
  flush() {
    clearTimeout(this.quiet); clearTimeout(this.deadline); this.quiet = null; this.deadline = null;
    let wrote = false;
    for (const side of SIDES) {
      const batch = this.pending[side];
      if (!batch.size) continue;
      const changes = paired([...batch.values()]);
      batch.clear();
      try { this.append(side, Math.max(...changes.map(change => change.at)), changes.map(change => (change.status === "R" ? ["R", change.path, change.oldPath] : [change.status, change.path]))); wrote = true; }
      catch (error) { this.logger?.warn?.("personal.history", { error: error?.name || "Error" }); }
    }
    for (const [path, at] of this.fresh) if (this.clock() - at > OPENED_MS) this.fresh.delete(path);
    if (wrote) { try { this.saveSnapshot(); } catch (error) { this.logger?.warn?.("personal.history", { error: error?.name || "Error" }); } }
  }
  append(by, at, changes) {
    // Entries keep increasing times, but never run ahead of the clock (a clock that once jumped forward would otherwise
    // stamp every later entry in the future).
    const previous = this.entries.at(-1), time = Math.max(Math.floor(at), Math.min((previous?.at || 0) + 1, this.clock()));
    const body = { at: time, by, changes };
    const entry = { id: createHash("sha1").update(`${previous?.id || GENESIS}\n${JSON.stringify(body)}`).digest("hex"), ...body };
    fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`);
    this.positions.set(entry.id, this.entries.length); this.entries.push(entry);
  }
  dispose() {
    if (this.disposed) return;
    try { if (this.started) this.flush(); } finally { this.disposed = true; clearTimeout(this.quiet); clearTimeout(this.deadline); }
  }

  // --- The reader: the methods of the upstream Git reader that the activity view calls. ---
  login(by) { return by === "me" ? this.actor() || OUTSIDE : OUTSIDE; }
  // Entries after `base` up to `head`, oldest first. An unknown or missing base is the log's start.
  range(base, head) {
    const from = base && this.positions.has(base) ? this.positions.get(base) + 1 : 0;
    const to = head && this.positions.has(head) ? this.positions.get(head) + 1 : head === GENESIS ? 0 : this.entries.length;
    return this.entries.slice(from, Math.max(from, to));
  }
  commit(entry, changes) { return { sha: entry.id, email: "", login: this.login(entry.by), at: entry.at, parents: [this.entries[this.positions.get(entry.id) - 1]?.id || GENESIS], message: "", ...changes }; }
  async available() { try { await this.opened(); return true; } catch { return false; } }
  async head() { await this.opened(); this.flush(); return this.entries.at(-1)?.id || GENESIS; }
  async exists(id) { await this.opened(); return id === GENESIS || this.positions.has(id); }
  // Batches that touch notes, oldest first, the newest `max` of them: { commits, more }.
  async markdownLog({ base = null, head = null, since = 0, max = 2000 } = {}) {
    await this.opened();
    const commits = [];
    for (const entry of this.range(base, head)) {
      if (since > 0 && entry.at < since) continue;
      const touched = entry.changes.filter(([, path, oldPath]) => isMarkdown(path) || (oldPath && isMarkdown(oldPath)));
      if (touched.length) commits.push(this.commit(entry, { paths: touched.map(([status, path, oldPath]) => ({ status, path, oldPath: status === "R" ? oldPath : status === "A" ? "" : path })) }));
    }
    const count = Number.isSafeInteger(max) && max > 0 ? max : 2000;
    return { commits: commits.slice(-count), more: commits.length > count };
  }
  // Files added, deleted and renamed in each batch, oldest first, for the attachments' rows.
  async changes(base, head) {
    await this.opened();
    const commits = [];
    for (const entry of this.range(base, head)) {
      const listed = entry.changes.filter(([status]) => status !== "M");
      if (listed.length) commits.push(this.commit(entry, { changes: listed.map(([status, path, oldPath]) => ({ status, path, oldPath: status === "R" ? oldPath : status === "A" ? "" : path, oldBlob: "", newBlob: "" })) }));
    }
    return commits;
  }
  // The newest entry before a time, or null.
  async commitBefore(head, atMs) {
    await this.opened();
    let found = null;
    for (const entry of this.range(null, head)) { if (entry.at >= atMs) break; found = entry.id; }
    return found;
  }
  // The log keeps no text, so no version of a page can be read: the view then counts every edit as a change of the body.
  async blobs() { return new Map(); }
}

// This device's ID for the log's folder, kept in Obsidian's local storage for the vault (never in a synced file).
function deviceId(app) {
  if (typeof app?.loadLocalStorage !== "function" || typeof app.saveLocalStorage !== "function") return "device";
  let id = app.loadLocalStorage(DEVICE_KEY);
  if (typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id)) { id = randomBytes(8).toString("hex"); app.saveLocalStorage(DEVICE_KEY, id); }
  return id;
}
// The change log of Orbit Notify in this vault, started. `root` is the vault's folder on disk.
function open(plugin, root) {
  const history = new LocalHistory({ app: plugin.app, folder: paths.join(root, plugin.app.vault.configDir, "plugins", plugin.manifest?.id || "orbit-notify", "activity", deviceId(plugin.app)),
    actor: () => { try { return plugin.provider()?.getActor?.() || ""; } catch { return ""; } }, logger: plugin.logger });
  void history.start(plugin);
  return history;
}

module.exports = { LocalHistory, open, paired, OUTSIDE, GENESIS };
