"use strict";

const { SESSION_IDLE_MS, PRESENCE_MS, newSessionId, parseTrailers } = require("../../orbit-collab-core/editing");

const HOT_WINDOW_MS = 5 * 60000;
const ENDED_KEEP_MS = 10 * 60000;

class EditingTracker {
  constructor({ newId = newSessionId } = {}) { this.newId = newId; this.live = new Map(); this.ended = []; }
  edit(path, section, now) {
    if (typeof path !== "string" || !path) return null;
    const current = this.live.get(path);
    if (current && current.section === section && now - current.typed < SESSION_IDLE_MS) { current.typed = now; return current.session; }
    if (current) this.end(path, now);
    const session = { session: this.newId(), path, section: section || "", typed: now };
    this.live.set(path, session);
    return session.session;
  }
  cursor(path, section, now) { const current = this.live.get(path); if (current && current.section !== (section || "")) this.end(path, now); }
  end(path, now) {
    const current = this.live.get(path);
    if (!current) return;
    this.live.delete(path);
    this.ended.push({ ...current, endedAt: now });
  }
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
  sessionsFor(paths, now) {
    this.expire(now);
    const wanted = new Set(paths || []), out = [];
    for (const item of [...this.live.values(), ...this.ended]) if (wanted.has(item.path)) out.push(item);
    return out.sort((a, b) => b.typed - a.typed).map(({ session, path, section }) => ({ session, path, section }));
  }
  committed(paths) { const done = new Set(paths || []); this.ended = this.ended.filter(item => !done.has(item.path)); }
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
  return commits.reverse();
}

class PresenceBoard {
  constructor() { this.editing = new Map(); this.touched = new Map(); }
  ingest(commits, { login, self = "", now, own = null }) {
    const me = String(self || "").toLowerCase();
    let changed = false;
    for (const [path, item] of this.touched) if (now - item.at > HOT_WINDOW_MS) this.touched.delete(path);
    for (const commit of commits || []) {
      const who = login(commit);
      if (!who || commit.sessions.some(item => own?.has?.(item.session))) continue;
      const fresh = now - commit.at <= PRESENCE_MS, first = new Map();
      for (const item of commit.sessions) if (!first.has(item.path)) first.set(item.path, item);
      for (const path of new Set([...commit.paths, ...first.keys()])) {
        const people = this.editing.get(path) || new Map(), item = first.get(path);
        if (item && fresh) people.set(who, { login: who, self: String(who).toLowerCase() === me, section: item.section, session: item.session, at: commit.at });
        else people.delete(who);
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
  size(now = Date.now()) {
    for (const [path, people] of this.editing) {
      for (const [who, item] of people) if (now - item.at > PRESENCE_MS) people.delete(who);
      if (!people.size) this.editing.delete(path);
    }
    return this.editing.size;
  }
  list(path, now) {
    const people = this.editing.get(path);
    if (!people) return [];
    for (const [who, item] of [...people]) if (now - item.at > PRESENCE_MS) people.delete(who);
    if (!people.size) { this.editing.delete(path); return []; }
    return [...people.values()].sort((a, b) => b.at - a.at).map(({ login, self, section, at }) => ({ login, section, at, ...(self ? { self: true } : {}) }));
  }
  hot(path, now) {
    if (!path) return false;
    const touched = this.touched.get(path);
    if (touched && now - touched.at <= HOT_WINDOW_MS) return true;
    return this.list(path, now).length > 0;
  }
}

module.exports = { EditingTracker, PresenceBoard, parseLog, LOG_ARGS, HOT_WINDOW_MS };
