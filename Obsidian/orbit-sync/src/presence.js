"use strict";

const { SESSION_IDLE_MS, PRESENCE_MS, newSessionId, parseTrailers } = require("../../orbit-collab-core/editing");

const HOT_WINDOW_MS = 5 * 60000, ENDED_KEEP_MS = 10 * 60000;
const LOG_ARGS = ["log", "-z", "--no-merges", "-n", "300", "--format=%x1e%H%x1f%ae%x1f%an%x1f%ct%x1f%B%x1f", "--name-only"];

class EditingTracker {
  constructor({ newId = newSessionId } = {}) {
    this.newId = newId;
    this.live = new Map();
    this.ended = [];
  }
  edit(path, section, now) {
    if (typeof path !== "string" || !path) return null;
    const cur = this.live.get(path);
    if (cur && cur.section === section && now - cur.typed < SESSION_IDLE_MS) { cur.typed = now; return cur.session; }
    if (cur) this.end(path, now);
    const s = { session: this.newId(), path, section: section || "", typed: now };
    this.live.set(path, s);
    return s.session;
  }
  cursor(path, section, now) { const cur = this.live.get(path); if (cur && cur.section !== (section || "")) this.end(path, now); }
  end(path, now) {
    const cur = this.live.get(path);
    if (!cur) return;
    this.live.delete(path);
    this.ended.push({ ...cur, endedAt: now });
  }
  keepOpen(paths, now) { for (const p of [...this.live.keys()]) if (!paths.has(p)) this.end(p, now); }
  rename(from, to) {
    const cur = this.live.get(from);
    if (cur) { this.live.delete(from); cur.path = to; this.live.set(to, cur); }
    for (const x of this.ended) if (x.path === from) x.path = to;
  }
  expire(now) {
    for (const [p, cur] of [...this.live]) if (now - cur.typed >= SESSION_IDLE_MS) this.end(p, now);
    this.ended = this.ended.filter(x => now - x.endedAt < ENDED_KEEP_MS);
  }
  sessionsFor(paths, now) {
    this.expire(now);
    const wanted = new Set(paths || []);
    return [...this.live.values(), ...this.ended]
      .filter(x => wanted.has(x.path))
      .sort((a, b) => b.typed - a.typed)
      .map(({ session, path, section }) => ({ session, path, section }));
  }
  committed(paths) { const done = new Set(paths || []); this.ended = this.ended.filter(x => !done.has(x.path)); }
  ownSessions() {
    this.mine ||= new Set();
    const all = [...this.live.values(), ...this.ended];
    for (const x of all) { this.mine.delete(x.session); this.mine.add(x.session); }
    if (this.mine.size > 2048) {
      const active = new Set(all.map(x => x.session));
      for (const id of this.mine) { if (this.mine.size <= 2048) break; if (!active.has(id)) this.mine.delete(id); }
    }
    return this.mine;
  }
}

function parseLog(text) {
  const out = [];
  for (const rec of String(text || "").split("\x1e")) {
    const f = rec.trim() ? rec.split("\x1f") : [];
    if (f.length < 6) continue;
    const [sha, email, name, time, body] = f;
    out.push({
      sha, email, name, at: (Number(time) || 0) * 1000, sessions: parseTrailers(body),
      paths: f.slice(5).join("\x1f").split("\0").map(x => x.replace(/^\n/, "")).filter(Boolean),
    });
  }
  return out.reverse();
}

class PresenceBoard {
  constructor() { this.editing = new Map(); this.touched = new Map(); }
  ingest(commits, { login, self = "", now, own = null }) {
    const me = String(self || "").toLowerCase();
    let changed = false;
    for (const [p, x] of this.touched) if (now - x.at > HOT_WINDOW_MS) this.touched.delete(p);
    for (const c of commits || []) {
      const who = login(c);
      if (!who || c.sessions.some(x => own?.has?.(x.session))) continue;
      const fresh = now - c.at <= PRESENCE_MS, first = new Map();
      for (const x of c.sessions) if (!first.has(x.path)) first.set(x.path, x);
      for (const p of new Set([...c.paths, ...first.keys()])) {
        const people = this.editing.get(p) || new Map(), x = first.get(p);
        if (x && fresh) people.set(who, { login: who, self: String(who).toLowerCase() === me, section: x.section, session: x.session, at: c.at });
        else people.delete(who);
        if (people.size) this.editing.set(p, people);
        else this.editing.delete(p);
        if (now - c.at <= HOT_WINDOW_MS) this.touched.set(p, { login: who, at: c.at });
        changed = true;
      }
    }
    return changed;
  }
  rename(from, to) {
    for (const m of [this.editing, this.touched]) if (m.has(from)) { m.set(to, m.get(from)); m.delete(from); }
  }
  prune(p, people, now) {
    for (const [who, x] of [...people]) if (now - x.at > PRESENCE_MS) people.delete(who);
    if (!people.size) this.editing.delete(p);
    return people.size;
  }
  size(now = Date.now()) { for (const [p, people] of [...this.editing]) this.prune(p, people, now); return this.editing.size; }
  list(path, now) {
    const people = this.editing.get(path);
    if (!people || !this.prune(path, people, now)) return [];
    return [...people.values()].sort((a, b) => b.at - a.at).map(({ login, self, section, at }) => ({ login, section, at, ...(self ? { self: true } : {}) }));
  }
  hot(path, now) {
    const t = path ? this.touched.get(path) : null;
    return Boolean(path) && ((t && now - t.at <= HOT_WINDOW_MS) || this.list(path, now).length > 0);
  }
}

module.exports = { EditingTracker, PresenceBoard, parseLog, LOG_ARGS, HOT_WINDOW_MS };
