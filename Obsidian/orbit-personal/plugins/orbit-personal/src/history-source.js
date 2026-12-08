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
const validChange = c => Boolean(c) && typeof c === "object" && typeof c.path === "string" && c.path.length > 0 && (c.base === "" || ID.test(c.base
  || "")) && ID.test(c.head || "");

function sourceBadge(parent, editor, options = {}) {
  const source = SOURCES[editor], badge = options.onClick
    ? kit.button(parent, { label: source ? source.name() : editor, variant: "quiet", onClick: e => { e.preventDefault(); e.stopPropagation(); options.onClick(editor); } })
    : kit.el(parent, "span", "");
  badge.replaceChildren();
  badge.classList.add("orbit-person", "orbit-history-source");
  badge.dataset.source = editor;
  if (source) {
    badge.style.setProperty("--orbit-person-hue", String(source.hue));
    setIcon(badge, source.icon);
    badge.querySelector("svg")?.setAttribute("aria-hidden", "true");
    }
  if (!options.onClick) badge.setAttribute("aria-hidden", "true");
  return badge;
}
const sourceLanes = () => Object.freeze({
  title: () => t("Sources"), name: e => SOURCES[e]?.name() || e, only: name => t("Only changes from {name}", { name }),
  render: (parent, e, opts = {}) => sourceBadge(parent, e, opts), none: () => ({ icon: "filter", text: t("No changes from the chosen sources here.") }),
  hue: e => SOURCES[e]?.hue ?? 0, author: () => {},
});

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
  return [GIT_REASONS[state?.git]?.(), SYNC_REASONS[state?.sync]?.(), RECOVERY_REASONS[state?.recovery]?.()].filter(Boolean);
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
  for (const r of reasons) kit.el(list, "li", "orbit-history-reason", r);
}

class HistorySession {
  constructor(app, { onChange = () => {}, git = new GitSource(app), sync = new SyncSource(app), recovery = new RecoverySource(app), ownGit = true } = {}) {
    Object.assign(this, { app, onChange, git, sync, recovery, ownGit, path: "", disposed: false });
    this.modified = typeof app?.vault?.on === "function" ? app.vault.on("modify", f => { if (!this.disposed && f?.path === this.path) this.onChange(); }) : null;
  }
  file(path) { return this.app?.vault?.getAbstractFileByPath?.(path) || null; }
  readFile(file) { const v = this.app.vault; return typeof v.cachedRead === "function" ? v.cachedRead(file) : v.read(file); }
  async history(path, { limit }) {
    this.path = path;
    const file = this.file(path);
    const [git, sync, recovery] = await Promise.all([
      this.git.history(path, limit, { file, read: item => this.readFile(item) }),
      this.sync.history(path, limit),
      this.recovery.history(path, limit),
    ]);
    this.git.follow(() => { if (!this.disposed) this.onChange(); });
    const merged = [...git.changes, ...sync.changes, ...recovery.changes].sort((a, b) => timeOf(b.at) - timeOf(a.at) || ORDER.indexOf(a.editor) - ORDER.indexOf(b.editor));
    const state = { git: git.state, sync: sync.state, recovery: recovery.state, shallow: Boolean(git.shallow) };
    return { changes: merged.slice(0, limit), full: merged.length > limit || git.full || sync.full || recovery.full,
      revision: [git.revision, sync.revision, recovery.revision].join("|"), state, notes: merged.length ? notesOf(state) : [] };
  }
  async versionTexts(requests) {
    const out = new Map(), git = [];
    for (const r of requests) {
      if (!r.id) out.set(r.key, { text: "" });
      else if (r.id.startsWith("git:")) git.push(r);
      else if (r.id.startsWith("working:")) {
        const f = this.file(r.path);
        out.set(r.key, f ? { text: normalize(await this.readFile(f)) } : { missing: true });
        }
      else if (r.id.startsWith("sync:")) out.set(r.key, await this.sync.text(r.id));
      else if (r.id.startsWith("recovery:")) out.set(r.key, await this.recovery.text(r.id));
      else out.set(r.key, { missing: true });
    }
    for (const [k, v] of await this.git.texts(git)) out.set(k, v);
    return out;
  }
  sides(c) {
    const oldPath = typeof c.oldPath === "string" && c.oldPath ? c.oldPath : c.path;
    return [{ key: `b\0${c.base}\0${oldPath}`, id: c.base, path: oldPath }, { key: `h\0${c.head}\0${c.path}`, id: c.head, path: c.path }];
  }
  async texts(changes) {
    const reqs = new Map();
    for (const c of changes) for (const s of this.sides(c)) reqs.set(s.key, s);
    const found = await this.versionTexts([...reqs.values()]), out = new Map();
    for (const c of changes) {
      const [b, h] = this.sides(c).map(s => found.get(s.key));
      if (typeof b?.text === "string" && typeof h?.text === "string") out.set(c, { before: b.text, after: h.text });
    }
    return out;
  }
  async read(change) {
    if (!validChange(change)) throw new Error(t("This change is unavailable."));
    const [b, h] = this.sides(change), found = await this.versionTexts([b, h]);
    const before = found.get(b.key), after = found.get(h.key);
    if (before?.tooLarge || after?.tooLarge) throw new Error(t("This note is over 1 MiB, so its changes are not shown."));
    if (typeof before?.text !== "string" || typeof after?.text !== "string") throw new Error(t("This change is unavailable."));
    return { before: before.text, after: after.text, oldPath: b.path };
  }
  dispose() {
    this.disposed = true;
    if (this.modified) this.app.vault.offref?.(this.modified);
    this.modified = null;
    for (const s of [this.ownGit ? this.git : null, this.sync, this.recovery]) { try { s?.dispose(); } catch {} }
  }
}

const historyCapability = ({ threads = null, reveal = null } = {}) => Object.freeze({
  open: async (app, { onChange } = {}) => new HistorySession(app, { onChange }),
  valid: validChange, lanes: sourceLanes(),
  threads: async (_app, path) => (typeof threads === "function" ? threads(path) : []),
  reveal: (_app, req) => (typeof reveal === "function" ? reveal(req) : null),
  empty: renderEmpty, failed: () => t("The history of this note could not be read."),
});

const FOLLOW_LIMIT = 400, NEAR_HASH = 24, NEAR_TIME = 5, WALK_BATCH = 16, LIST_MS = 30000, TEXTS_MAX = 256;
function snapshotsOf(changes) {
  const ordered = (Array.isArray(changes) ? changes : []).filter(validChange).sort((a, b) => timeOf(a.at) - timeOf(b.at));
  const out = [], seen = new Set();
  const add = (id, path, at) => {
    if (!id || id.startsWith(`${WORKING}:`) || seen.has(id)) return; seen.add(id); out.push({ id, path, at }); };
  if (ordered[0]) add(ordered[0].base, ordered[0].oldPath || ordered[0].path, timeOf(ordered[0].at) - 1);
  for (const c of ordered) add(c.head, c.path, timeOf(c.at));
  return out;
}
async function bindSnapshot(snapshots, { blob, hash, at, quote, locate }, baseId, read) {
  if (baseId) { const i = snapshots.findIndex(x => x.id === baseId); if (i !== -1) return { index: i, nearest: false }; }
  const timed = Number.isFinite(at), order = snapshots.map((_, i) => i);
  if (timed) order.sort((a, b) => Math.abs(snapshots[a].at - at) - Math.abs(snapshots[b].at - at));
  if (blob || hash) {
    const near = order.slice(0, timed ? NEAR_HASH : order.length), text = await read(near.map(i => snapshots[i]));
    const found = near.find(i => { const body = text(snapshots[i]); return typeof body === "string" && ((blob && blobId(body) === blob) || (hash && digest(body) === hash)); });
    if (found !== undefined) return { index: found, nearest: false };
  }
  if (timed && quote) {
    let before = -1;
    for (let i = snapshots.length - 1; i >= 0; i--) if (snapshots[i].at <= at) { before = i; break; }
    const near = Array.from({ length: NEAR_TIME + 1 }, (_, step) => before + step).filter(i => i >= 0 && i < snapshots.length), text = await read(near.map(i => snapshots[i]));
    for (const i of near) {
      const body = text(snapshots[i]), pos = typeof body === "string" ? body.indexOf(quote) : -1;
      if (pos !== -1 && body.indexOf(quote, pos + 1) === -1) return {
        index: i, nearest: true };
        }
  }
  if (typeof locate !== "function") return null;
  for (let end = snapshots.length; end > 0; end -= WALK_BATCH) {
    const batch = [];
    for (let i = end - 1; i >= Math.max(0, end - WALK_BATCH); i--) batch.push(i);
    const text = await read(batch.map(i => snapshots[i]));
    for (const i of batch) {
      const body = text(snapshots[i]);
      if (typeof body !== "string") continue;
      let place = null; try { place = locate(body); } catch { place = null; }
      if (place && Number.isInteger(place.from) && Number.isInteger(place.to) && place.to > place.from) return {
        index: i, nearest: false, place };
    }
  }
  return null;
}

async function readablePage(later, next, limit, read) {
  const versions = [];
  for (let i = next; i < later.length; i += WALK_BATCH) {
    const batch = later.slice(i, i + WALK_BATCH), textOf = await read(batch);
    for (const item of batch) {
      const text = textOf(item);
      if (typeof text !== "string") continue;
      if (versions.length >= limit) return { versions, more: true };
      versions.push({ id: item.id, at: item.at, text });
    }
  }
  return { versions, more: false };
}

function historyVersionSource(app, { open = null, now = () => Date.now() } = {}) {
  const lists = new Map(), texts = new Map();
  let sharedGit = null;
  const openSession = open || (() => new HistorySession(app, { git: (sharedGit ||= new GitSource(app)), ownGit: false }));
  const keyOf = item => `${item.path || ""}\0${item.id}`;
  const listOf = async (session, path) => {
    const known = lists.get(path);
    if (known && now() - known.at < LIST_MS) return known.snapshots;
    const snapshots = snapshotsOf((await session.history(path, { limit: FOLLOW_LIMIT }))?.changes);
    lists.set(path, { at: now(), snapshots });
    while (lists.size > 64) lists.delete(lists.keys().next().value);
    return snapshots;
  };
  const reader = session => async list => {
    const wanted = list.filter(item => !texts.has(keyOf(item)));
    if (wanted.length) {
      const found = await session.versionTexts(wanted.map(item => ({ key: keyOf(item), id: item.id, path: item.path })));
      for (const item of wanted) {
        const k = keyOf(item), entry = found.get(k);
        texts.set(k, typeof entry?.text === "string" ? entry.text : null);
      }
    }
    if (texts.size <= TEXTS_MAX) return item => texts.get(keyOf(item));
    const batch = new Map(list.map(item => [keyOf(item), texts.get(keyOf(item))]));
    while (texts.size > TEXTS_MAX) texts.delete(texts.keys().next().value);
    return item => batch.get(keyOf(item));
  };
  return Object.freeze({
    kind: "personal",
    dispose() { try { sharedGit?.dispose(); } catch {} sharedGit = null; lists.clear(); texts.clear(); },
    async versions(path, { blob = "", hash = "", at = null, quote = "", locate = null } = {}, { base: baseId = "", after = "", limit = Infinity } = {}) {
      if (typeof path !== "string" || !path || (!blob && !hash && typeof locate !== "function")) return null;
      const session = openSession();
      try {
        const snapshots = await listOf(session, path), read = reader(session);
        if (!snapshots.length) return null;
        const bound = await bindSnapshot(snapshots, { blob, hash, at, quote, locate }, baseId, read);
        if (!bound) return null;
        const first = snapshots[bound.index], later = snapshots.slice(bound.index + 1);
        let next = 0, start = null;
        if (after && after !== first.id) {
          const found = later.findIndex(x => x.id === after);
          if (found !== -1) {
            next = found + 1;
            start = later[found];
          } }
        else if (after) start = first;
        const checkpoint = start || first, text = (await read([checkpoint]))(checkpoint);
        if (typeof text !== "string") return null;
        const page = await readablePage(later, next, Math.max(0, limit), read);
        const base = {
          id: first.id, at: first.at, nearest: bound.nearest, ...(start ? {} : { text }), ...(bound.place ? { from: bound.place.from, to: bound.place.to } : {}) };
        return { base, start: start ? { id: start.id, at: start.at, text } : null, ...page, total: later.length };
      } finally { session.dispose(); }
    },
  });
}
module.exports = {
  historyCapability, HistorySession, historyVersionSource, snapshotsOf, sourceLanes, validChange, reasonsOf, notesOf, renderEmpty, SOURCES };
