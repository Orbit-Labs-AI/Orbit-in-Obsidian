"use strict";
const { setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { timeOf, lastLook, markSeen, VIEW_HISTORY_LIMIT } = require("../../../../orbit-core/collab/changes");
const { renderAgentTags } = require("../../../../orbit-core/collab/agent-tags");
const { normalize } = require("../../../../orbit-core/collab/excerpt");
const { blobId } = require("../../../../orbit-core/collab/comment-origin");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { GitSource, GIT, WORKING } = require("./history-git");
const { SyncSource, SYNC, syncPlugin } = require("./history-sync");
const { RecoverySource, RECOVERY, recoveryPlugin, fitsText } = require("./history-recovery");
const { TextCache } = require("./history-cache");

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
  hue: e => SOURCES[e]?.hue ?? 0, author: (parent, { agent }) => { if (agent) renderAgentTags(parent, { agent, authors: ["agent"] }); },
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
  constructor(app, { onChange = () => {}, git = new GitSource(app), sync = new SyncSource(app), recovery = new RecoverySource(app), ownGit = true, looks = new Map() } = {}) {
    Object.assign(this, { app, onChange, git, sync, recovery, ownGit, looks, path: "", disposed: false });
    this.modified = typeof app?.vault?.on === "function" ? app.vault.on("modify", f => { if (!this.disposed && f?.path === this.path) this.onChange(); }) : null;
  }
  file(path) { return this.app?.vault?.getAbstractFileByPath?.(path) || null; }
  readFile(file) { const v = this.app.vault; return typeof v.cachedRead === "function" ? v.cachedRead(file) : v.read(file); }
  async history(path, { limit, apart = false }) {
    this.path = path;
    const file = this.file(path), opened = Boolean(this.looks) && !this.looks.has(path);
    if (opened) this.looks.set(path, lastLook(this.app, "", path));
    const [git, sync, recovery] = await Promise.all([
      this.git.history(path, limit, { file, read: item => this.readFile(item), seen: this.looks?.get(path).head || "", apart }),
      this.sync.history(path, limit, { apart }),
      this.recovery.history(path, limit, { apart }),
    ]);
    if (opened && git.head) markSeen(this.app, "", path, Date.now(), git.head);
    this.git.follow(() => { if (!this.disposed) this.onChange(); });
    const merged = [...git.changes, ...sync.changes, ...recovery.changes].sort((a, b) => timeOf(b.at) - timeOf(a.at) || ORDER.indexOf(a.editor) - ORDER.indexOf(b.editor));
    const state = { git: git.state, sync: sync.state, recovery: recovery.state, shallow: Boolean(git.shallow) };
    const full = merged.length > limit || git.full || sync.full || recovery.full, notes = merged.length ? notesOf(state) : [];
    if (full && limit >= VIEW_HISTORY_LIMIT) notes.push(t("The history shows the newest {count} versions. Older changes may be missing.", { count: limit }));
    return { changes: apart ? merged : merged.slice(0, limit), full, revision: [git.revision, sync.revision, recovery.revision].join("|"), state, notes };
  }
  async versionTexts(requests) {
    const out = new Map(), git = [];
    for (const r of requests) {
      if (!r.id) out.set(r.key, { text: "" });
      else if (r.id.startsWith("git:")) git.push(r);
      else if (r.id.startsWith("working:")) {
        const f = this.file(r.path), text = f ? await this.readFile(f) : null;
        out.set(r.key, text === null ? { missing: true } : fitsText(text) ? { text: normalize(text) } : { tooLarge: true });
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

const FOLLOW_LIMIT = 400, NEAR_HASH = 24, NEAR_TIME = 5, WALK_BATCH = 16, LIST_MS = 30000, ASK_AGAIN_MS = 300000;
function snapshotsOf(changes) {
  const ordered = (Array.isArray(changes) ? changes : []).filter(validChange).sort((a, b) => timeOf(a.at) - timeOf(b.at));
  const out = [], seen = new Set();
  const add = (id, path, at) => {
    if (!id || id.startsWith(`${WORKING}:`) || seen.has(id)) return; seen.add(id); out.push({ id, path, at }); };
  if (ordered[0]) add(ordered[0].base, ordered[0].oldPath || ordered[0].path, timeOf(ordered[0].at) - 1);
  for (const c of ordered) add(c.head, c.path, timeOf(c.at));
  return out;
}
async function bindSnapshot(snapshots, { blob, hash, at, locate }, baseId, read) {
  if (baseId) { const i = snapshots.findIndex(x => x.id === baseId); if (i !== -1) return { index: i, nearest: false }; }
  const timed = Number.isFinite(at), order = snapshots.map((_, i) => i);
  if (timed) order.sort((a, b) => Math.abs(snapshots[a].at - at) - Math.abs(snapshots[b].at - at));
  if (blob || hash) {
    const near = order.slice(0, timed ? NEAR_HASH : order.length), text = await read(near.map(i => snapshots[i]));
    const found = near.find(i => { const body = text(snapshots[i]); return typeof body === "string" && ((blob && blobId(body) === blob) || (hash && digest(body) === hash)); });
    if (found !== undefined) return { index: found, nearest: false };
  }
  if (typeof locate !== "function") return null;
  const placed = async (list, when) => {
    const text = await read(list.map(i => snapshots[i])), found = [];
    for (const index of list) {
      const body = text(snapshots[index]);
      let place = null;
      try { place = typeof body === "string" ? locate(body, when(index)) : null; } catch { place = null; }
      if (Number.isInteger(place?.from) && Number.isInteger(place.to) && place.to > place.from) found.push({ index, place });
    }
    return found;
  };
  if (timed) {
    const before = snapshots.findLastIndex(x => x.at <= at);
    const near = Array.from({ length: NEAR_TIME + 1 }, (_, step) => before + step).filter(i => i >= 0 && i < snapshots.length);
    const [best] = (await placed(near, i => (i === before ? "earlier" : "later"))).sort((x, y) => (y.place.proof || 0) - (x.place.proof || 0));
    if (best) return { ...best, nearest: true };
  }
  for (let end = snapshots.length; end > 0; end -= WALK_BATCH) {
    const batch = [];
    for (let i = end - 1; i >= Math.max(0, end - WALK_BATCH); i--) batch.push(i);
    const [found] = await placed(batch, () => "far");
    if (found) return { ...found, nearest: false };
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

function historyVersionSource(app, { open = null, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id) } = {}) {
  const lists = new Map(), texts = new TextCache(), nowhere = new Map(), started = now();
  let sharedGit = null, closed = false, asked = 0, missedAt = null, timer = null;
  const openSession = open || (() => new HistorySession(app, { git: (sharedGit ||= new GitSource(app)), ownGit: false, looks: null }));
  const keyOf = item => `${item.path || ""}\0${item.id}`;
  const askAgain = () => { asked++; missedAt = null; };
  const missed = () => {
    missedAt ??= now();
    if (timer === null) { timer = setTimer(() => { askAgain(); app.workspace?.trigger?.("orbit-history-source:changed"); }, LIST_MS); timer?.unref?.(); }
    return null;
  };
  const listOf = async (session, path) => {
    const known = lists.get(path);
    if (known && now() - known.at < LIST_MS) return known.snapshots;
    const snapshots = snapshotsOf((await session.history(path, { limit: FOLLOW_LIMIT, apart: true }))?.changes);
    lists.set(path, { at: now(), snapshots });
    while (lists.size > 64) lists.delete(lists.keys().next().value);
    return snapshots;
  };
  const reader = session => async list => {
    const local = new Map(list.map(item => [keyOf(item), texts.get(keyOf(item))])), wanted = list.filter(item => !local.get(keyOf(item)));
    const found = wanted.length ? await session.versionTexts(wanted.map(item => ({ key: keyOf(item), id: item.id, path: item.path }))) : new Map();
    for (const item of wanted) {
      const k = keyOf(item), entry = found.get(k);
      local.set(k, entry);
      if (typeof entry?.text === "string" || entry?.tooLarge) texts.set(k, entry);
    }
    return item => local.get(keyOf(item))?.text;
  };
  const version = (item, text) => ({ id: item.id, at: item.at, blob: blobId(text), text });
  const pageOf = async (later, limit, read) => {
    const { versions, more } = await readablePage(later, 0, Math.max(0, limit), read);
    return { versions: versions.map(v => version(v, v.text)), more, total: later.length };
  };
  const versionsOf = async (session, path, probe, { baseId, after, limit }) => {
    const snapshots = await listOf(session, path), read = reader(session);
    const kept = baseId && after ? snapshots.findIndex(x => x.id === after) : -1;
    if (kept !== -1) {
      const start = snapshots[kept], text = (await read([start]))(start);
      return typeof text === "string" ? { base: { id: baseId, at: null, nearest: false }, start: version(start, text), ...await pageOf(snapshots.slice(kept + 1), limit, read) } : null;
    }
    const question = `${path}\0${probe.binding}\0${baseId}`, state = `${snapshots.length}|${snapshots.at(-1)?.id}`;
    if (!snapshots.length || (probe.binding && nowhere.get(question) === state)) return null;
    let complete = true;
    const bound = await bindSnapshot(snapshots, probe, baseId, async list => {
      const text = await read(list);
      complete &&= list.every(item => typeof text(item) === "string");
      return text;
    });
    if (!bound) {
      if (complete && nowhere.set(question, state).size > 128) nowhere.delete(nowhere.keys().next().value);
      return null;
    }
    const first = snapshots[bound.index], text = (await read([first]))(first);
    if (typeof text !== "string") return null;
    const base = { ...version(first, text), nearest: bound.nearest, ...(bound.place ? { from: bound.place.from, to: bound.place.to } : {}) };
    return { base, start: null, ...await pageOf(snapshots.slice(bound.index + 1), limit, read) };
  };
  return Object.freeze({
    kind: "personal",
    revision() {
      if (missedAt !== null && now() - missedAt >= ASK_AGAIN_MS) askAgain();
      return [started, asked, syncPlugin(app).state, recoveryPlugin(app).state].join("|");
    },
    dispose() {
      closed = true;
      if (timer !== null) clearTimer(timer);
      try { sharedGit?.dispose(); } catch {}
      sharedGit = null; lists.clear(); texts.clear(); nowhere.clear();
    },
    async versions(path, { blob = "", hash = "", at = null, locate = null, binding = "" } = {}, { base: baseId = "", after = "", limit = Infinity } = {}) {
      if (closed || typeof path !== "string" || !path || (!blob && !hash && typeof locate !== "function")) return null;
      const session = openSession();
      try { return await versionsOf(session, path, { blob, hash, at, locate, binding }, { baseId, after, limit }) || missed(); }
      catch (error) { missed(); throw error; }
      finally { session.dispose(); }
    },
  });
}
module.exports = {
  historyCapability, HistorySession, historyVersionSource, snapshotsOf, sourceLanes, validChange, reasonsOf, notesOf, renderEmpty, SOURCES };
