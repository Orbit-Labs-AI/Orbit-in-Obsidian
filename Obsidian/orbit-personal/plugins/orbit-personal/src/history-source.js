"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { timeOf } = require("../../../../orbit-core/collab/changes");
const { normalize } = require("../../../../orbit-core/collab/excerpt");
const { blobId } = require("../../../../orbit-core/collab/comment-origin");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { GitSource, GIT, WORKING } = require("./history-git");
const { SyncSource, SYNC } = require("./history-sync");
const { RecoverySource, RECOVERY } = require("./history-recovery");

const ID = /^(?:git|sync|recovery|working):[^\s]{1,240}$/;
const SOURCES = Object.freeze({
  [GIT]: Object.freeze({ name: () => "Git", icon: "git-commit-horizontal", hue: 25 }),
  [WORKING]: Object.freeze({ name: () => t("Not committed"), icon: "pencil-line", hue: 140 }),
  [SYNC]: Object.freeze({ name: () => t("Sync"), icon: "refresh-cw", hue: 265 }),
  [RECOVERY]: Object.freeze({ name: () => t("File recovery"), icon: "history", hue: 205 }),
});
const ORDER = Object.freeze([WORKING, GIT, SYNC, RECOVERY]);

function validChange(change) {
  return Boolean(change) && typeof change === "object" && typeof change.path === "string" && change.path.length > 0
    && (change.base === "" || ID.test(change.base || "")) && ID.test(change.head || "");
}

function sourceBadge(parent, editor, options = {}) {
  const source = SOURCES[editor], badge = options.onClick
    ? kit.button(parent, { label: source ? source.name() : editor, variant: "quiet", onClick: event => { event.preventDefault(); event.stopPropagation(); options.onClick(editor); } })
    : kit.el(parent, "span", "");
  badge.replaceChildren();
  badge.classList.add("orbit-person", "orbit-history-source");
  badge.dataset.source = editor;
  if (source) { badge.style.setProperty("--orbit-person-hue", String(source.hue)); setIcon(badge, source.icon); badge.querySelector("svg")?.setAttribute("aria-hidden", "true"); }
  if (!options.onClick) badge.setAttribute("aria-hidden", "true");
  return badge;
}

function sourceLanes() {
  return Object.freeze({
    title: () => t("Sources"),
    name: editor => SOURCES[editor]?.name() || editor,
    only: name => t("Only changes from {name}", { name }),
    render: (parent, editor, options = {}) => sourceBadge(parent, editor, options),
    none: () => ({ icon: "filter", text: t("No changes from the chosen sources here.") }),
    hue: editor => SOURCES[editor]?.hue ?? 0,
    author: () => {},
  });
}

const GIT_REASONS = Object.freeze({
  "no-desktop": () => t("Git: the history of a Git repository needs Obsidian on a computer."),
  "no-git": () => t("Git: Git is not installed on this computer."),
  "no-repository": () => t("Git: this vault is not in a Git repository. Commit the vault with Git to keep every version of your notes."),
  "no-commits": () => t("Git: the repository has no commits yet."),
  ignored: () => t("Git: Git ignores this note, so it keeps no version of it."),
  untracked: () => t("Git: no commit holds this note yet."),
  failed: () => t("Git: Git could not read this note's history."),
});
const SYNC_REASONS = Object.freeze({
  absent: () => t("Obsidian Sync: turn on Sync for this vault to keep the versions of every note."),
  "not-connected": () => t("Obsidian Sync: Sync is on, but this vault is not connected to a remote vault."),
  unsupported: () => t("Sync's version history is not available in this version of Obsidian."),
  failed: () => t("Obsidian Sync: Sync's version history could not be read. Check the connection and open the history again."),
});
const RECOVERY_REASONS = Object.freeze({
  absent: () => t("File recovery: turn on File recovery in Obsidian's core plugins to keep snapshots of your notes on this device."),
  unavailable: () => t("File recovery: its snapshots cannot be read on this device."),
  unsupported: () => t("File recovery's snapshots are not available in this version of Obsidian."),
  failed: () => t("File recovery: its snapshots could not be read."),
});

function reasonsOf(state) {
  const out = [];
  const add = (table, key) => { const text = key && table[key]?.(); if (text) out.push(text); };
  add(GIT_REASONS, state?.git); add(SYNC_REASONS, state?.sync); add(RECOVERY_REASONS, state?.recovery);
  return out;
}

function notesOf(state) {
  const notes = [];
  if (state?.shallow) notes.push(t("Git: this repository is a shallow clone, so its history of this note may stop early."));
  if (state?.git === "failed") notes.push(GIT_REASONS.failed());
  if (state?.sync === "partial" || state?.sync === "failed") notes.push(SYNC_REASONS.failed());
  if (state?.sync === "unsupported") notes.push(SYNC_REASONS.unsupported());
  if (state?.recovery === "ok") notes.push(t("File recovery keeps the snapshots of this device for a few days only."));
  if (state?.recovery === "unsupported") notes.push(RECOVERY_REASONS.unsupported());
  return notes;
}

function renderEmpty(host, state) {
  const reasons = reasonsOf(state);
  const box = kit.empty(host, { icon: "history", text: reasons.length ? t("A note gets its history from one of these:") : t("No changes to this note yet.") });
  if (!reasons.length || !box) return;
  const list = kit.el(box, "ul", "orbit-history-reasons");
  list.setAttribute("aria-label", t("A note gets its history from one of these:"));
  for (const reason of reasons) kit.el(list, "li", "orbit-history-reason", reason);
}

class HistorySession {
  constructor(app, { onChange = () => {}, git = new GitSource(app), sync = new SyncSource(app), recovery = new RecoverySource(app) } = {}) {
    this.app = app; this.onChange = onChange; this.git = git; this.sync = sync; this.recovery = recovery; this.path = ""; this.disposed = false;
    this.modified = typeof app?.vault?.on === "function" ? app.vault.on("modify", file => { if (!this.disposed && file?.path === this.path) this.onChange(); }) : null;
  }
  file(path) { return this.app?.vault?.getAbstractFileByPath?.(path) || null; }
  readFile(file) { const vault = this.app.vault; return typeof vault.cachedRead === "function" ? vault.cachedRead(file) : vault.read(file); }
  async history(path, { limit }) {
    this.path = path;
    this.git.follow(() => { if (!this.disposed) this.onChange(); });
    const file = this.file(path);
    const [git, sync, recovery] = await Promise.all([
      this.git.history(path, limit, { file, read: item => this.readFile(item) }),
      this.sync.history(path, limit),
      this.recovery.history(path, limit),
    ]);
    const merged = [...git.changes, ...sync.changes, ...recovery.changes]
      .sort((a, b) => timeOf(b.at) - timeOf(a.at) || ORDER.indexOf(a.editor) - ORDER.indexOf(b.editor));
    const state = { git: git.state, sync: sync.state, recovery: recovery.state, shallow: Boolean(git.shallow) };
    return {
      changes: merged.slice(0, limit), full: merged.length > limit || git.full || sync.full || recovery.full,
      revision: [git.revision, sync.revision, recovery.revision].join("|"), state, notes: merged.length ? notesOf(state) : [],
    };
  }
  async versionTexts(requests) {
    const out = new Map(), git = [];
    for (const request of requests) {
      if (!request.id) { out.set(request.key, { text: "" }); continue; }
      if (request.id.startsWith("git:")) { git.push(request); continue; }
      if (request.id.startsWith("working:")) { const file = this.file(request.path); out.set(request.key, file ? { text: normalize(await this.readFile(file)) } : { missing: true }); continue; }
      if (request.id.startsWith("sync:")) { out.set(request.key, await this.sync.text(request.id)); continue; }
      if (request.id.startsWith("recovery:")) { out.set(request.key, await this.recovery.text(request.id)); continue; }
      out.set(request.key, { missing: true });
    }
    for (const [key, value] of await this.git.texts(git)) out.set(key, value);
    return out;
  }
  sides(change) {
    const oldPath = typeof change.oldPath === "string" && change.oldPath ? change.oldPath : change.path;
    return [{ key: `b\0${change.base}\0${oldPath}`, id: change.base, path: oldPath }, { key: `h\0${change.head}\0${change.path}`, id: change.head, path: change.path }];
  }
  async texts(changes) {
    const requests = new Map();
    for (const change of changes) for (const side of this.sides(change)) requests.set(side.key, side);
    const found = await this.versionTexts([...requests.values()]), out = new Map();
    for (const change of changes) {
      const [base, head] = this.sides(change).map(side => found.get(side.key));
      if (typeof base?.text === "string" && typeof head?.text === "string") out.set(change, { before: base.text, after: head.text });
    }
    return out;
  }
  async read(change) {
    if (!validChange(change)) throw new Error(t("This change is unavailable."));
    const [base, head] = this.sides(change), found = await this.versionTexts([base, head]);
    const before = found.get(base.key), after = found.get(head.key);
    if (before?.tooLarge || after?.tooLarge) throw new Error(t("This note is over 1 MiB, so its changes are not shown."));
    if (typeof before?.text !== "string" || typeof after?.text !== "string") throw new Error(t("This change is unavailable."));
    return { before: before.text, after: after.text, oldPath: base.path };
  }
  dispose() {
    this.disposed = true;
    if (this.modified) this.app.vault.offref?.(this.modified);
    this.modified = null;
    for (const source of [this.git, this.sync, this.recovery]) { try { source.dispose(); } catch {} }
  }
}

function historyCapability({ threads = null, reveal = null } = {}) {
  return Object.freeze({
    open: async (app, { onChange } = {}) => new HistorySession(app, { onChange }),
    valid: validChange,
    lanes: sourceLanes(),
    threads: async (app, path) => (typeof threads === "function" ? threads(path) : []),
    reveal: (app, request) => (typeof reveal === "function" ? reveal(request) : null),
    empty: renderEmpty,
    failed: () => t("The history of this note could not be read."),
  });
}

const FOLLOW_LIMIT = 400, NEAR_HASH = 24, NEAR_TIME = 5, WALK_BATCH = 16, LIST_MS = 30000, TEXTS_MAX = 256;

function snapshotsOf(changes) {
  const ordered = (Array.isArray(changes) ? changes : []).filter(validChange).sort((a, b) => timeOf(a.at) - timeOf(b.at));
  const out = [], seen = new Set();
  const add = (id, path, at) => { if (!id || id.startsWith(`${WORKING}:`) || seen.has(id)) return; seen.add(id); out.push({ id, path, at }); };
  const first = ordered[0];
  if (first) add(first.base, typeof first.oldPath === "string" && first.oldPath ? first.oldPath : first.path, timeOf(first.at) - 1);
  for (const change of ordered) add(change.head, change.path, timeOf(change.at));
  return out;
}

async function bindSnapshot(snapshots, { blob, hash, at, quote, locate }, baseId, read) {
  if (baseId) { const index = snapshots.findIndex(item => item.id === baseId); if (index !== -1) return { index, nearest: false }; }
  const timed = Number.isFinite(at), order = snapshots.map((item, index) => index);
  if (timed) order.sort((a, b) => Math.abs(snapshots[a].at - at) - Math.abs(snapshots[b].at - at));
  if (blob || hash) {
    const near = order.slice(0, timed ? NEAR_HASH : order.length), text = await read(near.map(index => snapshots[index]));
    const found = near.find(index => { const body = text(snapshots[index]); return typeof body === "string" && ((blob && blobId(body) === blob) || (hash && digest(body) === hash)); });
    if (found !== undefined) return { index: found, nearest: false };
  }
  if (timed && quote) {
    let before = -1;
    for (let index = snapshots.length - 1; index >= 0; index--) if (snapshots[index].at <= at) { before = index; break; }
    const near = Array.from({ length: NEAR_TIME + 1 }, (_, step) => before + step).filter(index => index >= 0 && index < snapshots.length), text = await read(near.map(index => snapshots[index]));
    for (const index of near) {
      const body = text(snapshots[index]), found = typeof body === "string" ? body.indexOf(quote) : -1;
      if (found !== -1 && body.indexOf(quote, found + 1) === -1) return { index, nearest: true };
    }
  }
  if (typeof locate !== "function") return null;
  for (let end = snapshots.length; end > 0; end -= WALK_BATCH) {
    const batch = [];
    for (let index = end - 1; index >= Math.max(0, end - WALK_BATCH); index--) batch.push(index);
    const text = await read(batch.map(index => snapshots[index]));
    for (const index of batch) {
      const body = text(snapshots[index]);
      if (typeof body !== "string") continue;
      let place = null;
      try { place = locate(body); } catch { place = null; }
      if (place && Number.isInteger(place.from) && Number.isInteger(place.to) && place.to > place.from) return { index, nearest: false, place };
    }
  }
  return null;
}

function historyVersionSource(app, { open = () => new HistorySession(app), now = () => Date.now() } = {}) {
  const lists = new Map(), texts = new Map();
  const listOf = async (session, path) => {
    const known = lists.get(path);
    if (known && now() - known.at < LIST_MS) return known.snapshots;
    const snapshots = snapshotsOf((await session.history(path, { limit: FOLLOW_LIMIT }))?.changes);
    lists.set(path, { at: now(), snapshots });
    while (lists.size > 64) lists.delete(lists.keys().next().value);
    return snapshots;
  };
  const reader = session => async list => {
    const wanted = list.filter(item => !texts.has(item.id));
    if (wanted.length) {
      const found = await session.versionTexts(wanted.map(item => ({ key: item.id, id: item.id, path: item.path })));
      for (const item of wanted) { const entry = found.get(item.id); texts.set(item.id, typeof entry?.text === "string" ? entry.text : null); }
      while (texts.size > TEXTS_MAX) texts.delete(texts.keys().next().value);
    }
    return item => texts.get(item.id);
  };
  return Object.freeze({
    kind: "personal",
    async versions(path, { blob = "", hash = "", at = null, quote = "", locate = null } = {}, { base: baseId = "", after = "", limit = Infinity } = {}) {
      if (typeof path !== "string" || !path || (!blob && !hash && typeof locate !== "function")) return null;
      const session = open();
      try {
        const snapshots = await listOf(session, path), read = reader(session);
        if (!snapshots.length) return null;
        const bound = await bindSnapshot(snapshots, { blob, hash, at, quote, locate }, baseId, read);
        if (!bound) return null;
        const first = snapshots[bound.index], later = snapshots.slice(bound.index + 1);
        let next = 0, start = null;
        if (after && after !== first.id) { const found = later.findIndex(item => item.id === after); if (found !== -1) { next = found + 1; start = later[found]; } }
        else if (after) start = first;
        const slice = later.slice(next, next + Math.max(0, limit)), text = await read([start || first, ...slice]);
        if (typeof text(start || first) !== "string") return null;
        const versions = slice.filter(item => typeof text(item) === "string").map(item => ({ id: item.id, at: item.at, text: text(item) }));
        const base = { id: first.id, at: first.at, nearest: bound.nearest, ...(start ? {} : { text: text(first) }), ...(bound.place ? { from: bound.place.from, to: bound.place.to } : {}) };
        return { base, start: start ? { id: start.id, at: start.at, text: text(start) } : null, versions, more: next + slice.length < later.length, total: later.length };
      } finally { session.dispose(); }
    },
  });
}

module.exports = { historyCapability, HistorySession, historyVersionSource, snapshotsOf, sourceLanes, validChange, reasonsOf, notesOf, renderEmpty, SOURCES };
