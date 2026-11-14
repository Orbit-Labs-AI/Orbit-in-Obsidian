"use strict";

// Editing sessions on both ends (orbit-collab-core/editing.js), without Obsidian imports so a Node script can check them.
// Sender: EditingTracker follows typing per note and heading and names the live sessions in each commit's trailers.
// Receiver: PresenceBoard reads the commits a cycle brought in and knows who is editing which note right now, and which
// notes other members changed in the last minutes (those notes fetch faster while they are in front).
const { SESSION_IDLE_MS, PRESENCE_MS, newSessionId, parseTrailers } = require("../../orbit-collab-core/editing");

// A note another member changed this recently stays "hot" while it is open in front.
const HOT_WINDOW_MS = 5 * 60000;
// Ended sessions wait this long for the commit that carries their last edits, then they are forgotten.
const ENDED_KEEP_MS = 10 * 60000;

class EditingTracker {
  constructor({ newId = newSessionId } = {}) { this.newId = newId; this.live = new Map(); this.ended = []; }
  // Typing in `section` of `path`: continues the live session there, or starts a new one (other section, idle too long).
  edit(path, section, now) {
    if (typeof path !== "string" || !path) return null;
    const current = this.live.get(path);
    if (current && current.section === section && now - current.typed < SESSION_IDLE_MS) { current.typed = now; return current.session; }
    if (current) this.end(path, now);
    const session = { session: this.newId(), path, section: section || "", typed: now };
    this.live.set(path, session);
    return session.session;
  }
  // The cursor of the note in front: leaving the session's section ends it.
  cursor(path, section, now) { const current = this.live.get(path); if (current && current.section !== (section || "")) this.end(path, now); }
  end(path, now) {
    const current = this.live.get(path);
    if (!current) return;
    this.live.delete(path);
    this.ended.push({ ...current, endedAt: now });
  }
  // Notes no longer open in any editor end their sessions.
  keepOpen(paths, now) { for (const path of [...this.live.keys()]) if (!paths.has(path)) this.end(path, now); }
  rename(from, to) {
    const current = this.live.get(from);
    if (current) { this.live.delete(from); current.path = to; this.live.set(to, current); }
    for (const item of this.ended) if (item.path === from) item.path = to;
  }
  expire(now) {
    for (const [path, current] of [...this.live]) if (now - current.typed >= SESSION_IDLE_MS) this.end(path, now);
    this.ended = this.ended.filter(item => now - item.endedAt < ENDED_KEEP_MS);
  }
  // The sessions to name in a commit of `paths`: live ones and ended ones whose last edits this commit carries, the
  // session typed most recently first for each path.
  sessionsFor(paths, now) {
    this.expire(now);
    const wanted = new Set(paths || []), out = [];
    for (const item of [...this.live.values(), ...this.ended]) if (wanted.has(item.path)) out.push(item);
    return out.sort((a, b) => b.typed - a.typed).map(({ session, path, section }) => ({ session, path, section }));
  }
  // After a commit: ended sessions of committed paths are done.
  committed(paths) { const done = new Set(paths || []); this.ended = this.ended.filter(item => !done.has(item.path)); }
  // Session IDs this device started (live and ended), so its own commits never show as presence.
  ownSessions() {
    this.mine ||= new Set();
    for (const item of [...this.live.values(), ...this.ended]) {
      this.mine.delete(item.session);
      this.mine.add(item.session);
    }
    if (this.mine.size > 2048) {
      const active = new Set([...this.live.values(), ...this.ended].map(item => item.session));
      for (const id of this.mine) {
        if (this.mine.size <= 2048) break;
        if (!active.has(id)) this.mine.delete(id);
      }
    }
    return this.mine;
  }
}

// `git log -z` output for parseLog: one record per commit, then the paths it changed, each ended by NUL (never quoted).
const LOG_ARGS = ["log", "-z", "--no-merges", "-n", "300", "--format=%x1e%H%x1f%ae%x1f%an%x1f%ct%x1f%B%x1f", "--name-only"];
function parseLog(text) {
  const commits = [];
  for (const record of String(text || "").split("\x1e")) {
    if (!record.trim()) continue;
    const fields = record.split("\x1f");
    if (fields.length < 6) continue;
    const [sha, email, name, time, body] = fields;
    const paths = fields.slice(5).join("\x1f").split("\0").map(item => item.replace(/^\n/, "")).filter(Boolean);
    commits.push({ sha, email, name, at: (Number(time) || 0) * 1000, sessions: parseTrailers(body), paths });
  }
  return commits.reverse(); // Oldest first.
}

class PresenceBoard {
  constructor() { this.editing = new Map(); this.touched = new Map(); }
  // commits: parseLog output (commits another device pushed); login(commit) names the author; self: this account's
  // login, whose other devices count too (flagged `self`); own: session IDs this device started (never shown).
  ingest(commits, { login, self = "", now, own = null }) {
    const me = String(self || "").toLowerCase();
    let changed = false;
    for (const commit of commits || []) {
      const who = login(commit);
      if (!who || commit.sessions.some(item => own?.has?.(item.session))) continue;
      // Presence and "hot" count from the commit's own time, so a commit pulled late (after sleep) is no news.
      const fresh = now - commit.at <= PRESENCE_MS, first = new Map();
      for (const item of commit.sessions) if (!first.has(item.path)) first.set(item.path, item);
      for (const path of new Set([...commit.paths, ...first.keys()])) {
        const people = this.editing.get(path) || new Map(), item = first.get(path);
        if (item && fresh) people.set(who, { login: who, self: String(who).toLowerCase() === me, section: item.section, session: item.session, at: commit.at });
        else people.delete(who); // A commit without a session for this note: that member's editing there ended.
        if (people.size) this.editing.set(path, people); else this.editing.delete(path);
        if (now - commit.at <= HOT_WINDOW_MS) this.touched.set(path, { login: who, at: commit.at });
        changed = true;
      }
    }
    return changed;
  }
  rename(from, to) {
    for (const map of [this.editing, this.touched]) if (map.has(from)) { map.set(to, map.get(from)); map.delete(from); }
  }
  // How many notes someone is editing now; expired entries are dropped on the way (callers skip work at 0).
  size(now = Date.now()) {
    for (const [path, people] of this.editing) {
      for (const [who, item] of people) if (now - item.at > PRESENCE_MS) people.delete(who);
      if (!people.size) this.editing.delete(path);
    }
    return this.editing.size;
  }
  // [{ login, section, at }] of members editing `path` now, the most recent first.
  list(path, now) {
    const people = this.editing.get(path);
    if (!people) return [];
    for (const [who, item] of [...people]) if (now - item.at > PRESENCE_MS) people.delete(who);
    if (!people.size) { this.editing.delete(path); return []; }
    return [...people.values()].sort((a, b) => b.at - a.at).map(({ login, self, section, at }) => ({ login, section, at, ...(self ? { self: true } : {}) }));
  }
  // Whether another member changed or is editing `path` recently enough to fetch faster.
  hot(path, now) {
    if (!path) return false;
    const touched = this.touched.get(path);
    if (touched && now - touched.at <= HOT_WINDOW_MS) return true;
    return this.list(path, now).length > 0;
  }
}

module.exports = { EditingTracker, PresenceBoard, parseLog, LOG_ARGS, HOT_WINDOW_MS };
