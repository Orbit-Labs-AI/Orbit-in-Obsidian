"use strict";
const { GitHistory, gitBinary, watchHead, movesOf } = require("./git-history");
const { hiddenPath } = require("./markdown");

const MAX_STEPS = 64;
const SESSION_SLOTS = 1e6;
const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const TEMPORARY = /\.tmp$/i;

class PathMoves {
  constructor({ app, actor = () => null, onChange = () => {}, git = null } = {}) {
    this.app = app; this.actor = actor; this.onChange = onChange; this.git = git;
    this.moves = []; this.keys = new Set(); this.head = null; this.disposed = false; this.running = null; this.again = false;
    this.gitCount = 0; this.sessionCount = 0;
    this.readers = new Set();
  }
  watch(reader) { this.readers.add(reader); return () => this.readers.delete(reader); }
  async start() {
    const root = this.app?.vault?.adapter?.getBasePath?.();
    if (!this.git && typeof root === "string" && root) this.git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
    if (typeof this.app?.vault?.on === "function") {
      this.ref = this.app.vault.on("rename", (file, oldPath) => this.noteRename(oldPath, file?.path, Array.isArray(file?.children)));
    }
    if (root && this.git) this.stopWatch = watchHead({ root, onChange: () => this.refresh() });
    await this.refresh();
  }
  add(move) {
    const key = `${move.from}\0${move.to}\0${move.sha || ""}`, sessionKey = `${move.from}\0${move.to}\0`;
    if (this.keys.has(key) || (move.sha && this.keys.has(sessionKey) && this.moves.some(item => !item.sha && item.from === move.from && item.to === move.to && Math.abs(item.at - move.at) < 6 * 3600000))) return false;
    move.seq = move.sha ? ++this.gitCount * SESSION_SLOTS : this.gitCount * SESSION_SLOTS + (++this.sessionCount % SESSION_SLOTS || 1);
    this.keys.add(key); this.moves.push(move); return true;
  }
  noteRename(from, to, folder = false) {
    if (this.disposed || typeof from !== "string" || typeof to !== "string" || !from || !to || from === to || (hiddenPath(from) && hiddenPath(to)) || TEMPORARY.test(from)) return;
    if (this.add({ sha: null, login: this.actor?.() || null, email: "", at: Date.now(), from, to, folder })) this.changed();
  }
  changed() { try { this.onChange(); } catch {} }
  refresh() {
    if (this.disposed || !this.git) return Promise.resolve(false);
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      let added = false;
      do {
        this.again = false;
        try {
          if (!(await this.git.available())) break;
          const head = await this.git.head();
          if (!head || head === this.head) continue;
          const base = this.head && await this.git.isAncestor(this.head, head) ? this.head : null;
          const session = base ? null : this.moves.filter(move => !move.sha).sort((a, b) => a.seq - b.seq);
          if (!base) { this.moves = [...session]; this.keys = new Set(this.moves.map(move => `${move.from}\0${move.to}\0`)); this.gitCount = 0; }
          const commits = typeof this.git.changes === "function" ? await this.git.changes(base, head) : null;
          for (const move of commits ? movesOf(commits) : await this.git.renames(base, head)) added = this.add(move) || added;
          if (session) session.forEach((move, index) => { move.seq = this.gitCount * SESSION_SLOTS + index + 1; });
          this.head = head;
          if (commits) for (const reader of [...this.readers]) { try { reader(commits, { full: !base, base, head, git: this.git }); } catch {} }
        } catch { break; }
      } while (this.again && !this.disposed);
      if (added && !this.disposed) this.changed();
      return added;
    })().finally(() => { this.running = null; });
    return this.running;
  }
  exists(path) { return Boolean(this.app?.vault?.getAbstractFileByPath?.(path)); }
  departures(path, { after = null, since = null } = {}) {
    return this.candidates("from", path)
      .filter(move => (after === null || move.seq > after) && (since === null || move.at >= since)).sort((a, b) => after === null ? b.seq - a.seq : a.seq - b.seq)
      .map(move => ({ ...move, target: move.from === path ? move.to : `${move.to}${path.slice(move.from.length)}` }));
  }
  resolve(path, { since = null } = {}) {
    if (typeof path !== "string" || !path) return null;
    if (this.exists(path)) return path;
    const seen = new Set([path]);
    const follow = (current, after, depth) => {
      if (depth >= MAX_STEPS) return null;
      for (const move of this.departures(current, depth ? { after } : { since })) {
        if (seen.has(move.target)) continue;
        if (this.exists(move.target)) return move.target;
        seen.add(move.target);
        const found = follow(move.target, move.seq, depth + 1);
        if (found) return found;
      }
      return null;
    };
    return follow(path, null, 0);
  }
  history(path) {
    const chain = [], seen = new Set();
    let current = path, before = Infinity;
    for (let step = 0; step < MAX_STEPS && typeof current === "string" && !seen.has(current); step++) {
      seen.add(current);
      const move = this.candidates("to", current).filter(item => item.seq < before).sort((a, b) => b.seq - a.seq)[0];
      if (!move) break;
      before = move.seq;
      const from = move.to === current ? move.from : `${move.from}${current.slice(move.to.length)}`;
      chain.unshift({ from, to: current, at: move.at, login: move.login || null, sha: move.sha || null });
      current = from;
    }
    return chain;
  }
  candidates(side, path) {
    const moves = this.moves;
    if (this.index?.moves !== moves || this.index.length !== moves.length) {
      const index = { moves, length: moves.length, from: new Map(), to: new Map(), folders: [], position: new Map() };
      moves.forEach((move, position) => {
        index.position.set(move, position);
        if (move.folder) { index.folders.push(move); return; }
        for (const key of ["from", "to"]) { const list = index[key].get(move[key]); if (list) list.push(move); else index[key].set(move[key], [move]); }
      });
      this.index = index;
    }
    const { position } = this.index, exact = (this.index[side].get(path) || []).filter(move => move[side] === path);
    const folders = this.index.folders.filter(move => move[side] === path || within(path, move[side]));
    return folders.length ? [...exact, ...folders].sort((a, b) => position.get(a) - position.get(b)) : exact;
  }
  list() { return this.moves.slice().sort((a, b) => a.seq - b.seq).map(({ seq, ...move }) => move); }
  dispose() {
    this.disposed = true; this.stopWatch?.(); this.stopWatch = null;
    if (this.ref) this.app?.vault?.offref?.(this.ref);
    this.git?.dispose?.(); this.moves = []; this.index = null; this.keys.clear(); this.readers.clear();
  }
}

module.exports = { PathMoves };
