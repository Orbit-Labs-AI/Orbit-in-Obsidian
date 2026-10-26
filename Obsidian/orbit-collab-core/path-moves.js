"use strict";
// Where documents went. Moves come from Git (renames in the vault's history, found by rename detection) and from this
// session's vault "rename" events, which arrive before Orbit Sync commits them. resolve(path) follows a path that no
// longer exists to where its document lives now, so task links, comment anchors, decision links and review pages follow
// renames without rewriting their records; history(path) lists the moves that led to a document, for item histories.
// Everything here is derived and read-only: nothing is written to the vault.
const { GitHistory, gitBinary, watchHead } = require("./git-history");
const { hiddenPath } = require("./markdown");

const MAX_STEPS = 64;
const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);

class PathMoves {
  // options: { app, actor: () => login | null, onChange: () => void, git (a GitHistory, for tests) }
  constructor({ app, actor = () => null, onChange = () => {}, git = null } = {}) {
    this.app = app; this.actor = actor; this.onChange = onChange; this.git = git;
    this.moves = []; this.keys = new Set(); this.head = null; this.disposed = false; this.running = null; this.again = false;
  }
  async start() {
    const root = this.app?.vault?.adapter?.getBasePath?.();
    if (!this.git && typeof root === "string" && root) this.git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
    // Session renames (folders included): what the member just did, before any commit names it.
    if (typeof this.app?.vault?.on === "function") {
      this.ref = this.app.vault.on("rename", (file, oldPath) => this.noteRename(oldPath, file?.path, Array.isArray(file?.children)));
    }
    if (root && this.git) this.stopWatch = watchHead({ root, onChange: () => this.refresh() });
    await this.refresh();
  }
  // Adds one move. Session moves carry no commit; the commit that later records the same move does not add it again.
  add(move) {
    const key = `${move.from}\0${move.to}\0${move.sha || ""}`, sessionKey = `${move.from}\0${move.to}\0`;
    if (this.keys.has(key) || (move.sha && this.keys.has(sessionKey) && this.moves.some(item => !item.sha && item.from === move.from && item.to === move.to && Math.abs(item.at - move.at) < 6 * 3600000))) return false;
    this.keys.add(key); this.moves.push(move); return true;
  }
  noteRename(from, to, folder = false) {
    if (this.disposed || typeof from !== "string" || typeof to !== "string" || !from || !to || from === to || (hiddenPath(from) && hiddenPath(to))) return;
    if (this.add({ sha: null, login: this.actor?.() || null, email: "", at: Date.now(), from, to, folder })) this.changed();
  }
  changed() { try { this.onChange(); } catch { /* A listener never breaks the index. */ } }
  // Reads new commits since the last head (all history the first time, or after history was rewritten).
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
          if (!base) { this.moves = this.moves.filter(move => !move.sha); this.keys = new Set(this.moves.map(move => `${move.from}\0${move.to}\0`)); }
          for (const move of await this.git.renames(base, head)) added = this.add(move) || added;
          this.head = head;
        } catch { break; /* Moves stay as they were; the next head change retries. */ }
      } while (this.again && !this.disposed);
      if (added && !this.disposed) this.changed();
      return added;
    })().finally(() => { this.running = null; });
    return this.running;
  }
  exists(path) { return Boolean(this.app?.vault?.getAbstractFileByPath?.(path)); }
  // The moves that took the document at `path` away, each with the path it went to: after `since` (ms) when given, the
  // earliest first (a reference written then follows the next move), else the latest first (the path's most recent
  // document). A folder move carries every path below it.
  departures(path, since = null) {
    return this.moves.filter(move => move.from === path || (move.folder && within(path, move.from)))
      .filter(move => since === null || move.at >= since).sort((a, b) => since === null ? b.at - a.at : a.at - b.at)
      .map(move => ({ ...move, target: move.from === path ? move.to : `${move.to}${path.slice(move.from.length)}` }));
  }
  // Where the document that was at `path` lives now: `path` itself while it exists, else the end of its chain of moves
  // that exists, else null. options: { since } (ms) skips moves before that time, for references written later.
  // Every departure is tried: a file renamed and then moved with its folder leaves two moves out of its first path (the
  // folder's names a path where it never was), and only one chain reaches it.
  resolve(path, { since = null } = {}) {
    if (typeof path !== "string" || !path) return null;
    if (this.exists(path)) return path;
    const seen = new Set([path]);
    const follow = (current, after, depth) => {
      if (depth >= MAX_STEPS) return null;
      for (const move of this.departures(current, after)) {
        if (seen.has(move.target)) continue;
        if (this.exists(move.target)) return move.target;
        seen.add(move.target);
        const found = follow(move.target, move.at, depth + 1);
        if (found) return found;
      }
      return null;
    };
    return follow(path, since, 0);
  }
  // The moves that brought a document to `path`, oldest first: [{ from, to, at, login, sha }] (sha null for this session).
  history(path) {
    const chain = [], seen = new Set();
    let current = path;
    for (let step = 0; step < MAX_STEPS && typeof current === "string" && !seen.has(current); step++) {
      seen.add(current);
      const move = this.moves.filter(item => item.to === current || (item.folder && within(current, item.to))).sort((a, b) => b.at - a.at)[0];
      if (!move) break;
      const from = move.to === current ? move.from : `${move.from}${current.slice(move.to.length)}`;
      chain.unshift({ from, to: current, at: move.at, login: move.login || null, sha: move.sha || null });
      current = from;
    }
    return chain;
  }
  // Every known move, oldest first (copies).
  list() { return this.moves.slice().sort((a, b) => a.at - b.at).map(move => ({ ...move })); }
  dispose() {
    this.disposed = true; this.stopWatch?.(); this.stopWatch = null;
    if (this.ref) this.app?.vault?.offref?.(this.ref);
    this.git?.dispose?.(); this.moves = []; this.keys.clear();
  }
}

module.exports = { PathMoves };
