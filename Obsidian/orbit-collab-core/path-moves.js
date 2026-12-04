"use strict";
const { GitHistory, gitBinary, watchHead, movesOf } = require("./git-history");
const { hiddenPath } = require("./markdown");

const MAX_STEPS = 64;
const SESSION_SLOTS = 1e6;
const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const nfc = path => (typeof path === "string" ? path.normalize("NFC") : path);
const spellings = path => [...new Set([path, path.normalize("NFC"), path.normalize("NFD")])];
const TEMPORARY = /\.tmp$/i;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MOVES_INDEX_PLUGIN = "orbit-identity";
const MOVES_INDEX_NAME = "moves-index";
const MOVES_INDEX_VERSION = 1;
const MOVES_INDEX_MAX_BYTES = 33554432;
const MOVES_INDEX_SAVE_COMMITS = 500;
const MOVE_INFERRED = 1;
const MOVE_FOLDER = 2;

function indexEncoder() {
  const paths = [], commits = [], pathIndex = new Map(), commitIndex = new Map();
  return {
    path(path) {
      let index = pathIndex.get(path);
      if (index === undefined) { index = paths.length; paths.push(path); pathIndex.set(path, index); }
      return index;
    },
    commit({ sha, login, email, at }) {
      let index = commitIndex.get(sha);
      if (index === undefined) { index = commits.length; commits.push([sha, login || "", email || "", Number.isFinite(at) ? at : 0]); commitIndex.set(sha, index); }
      return index;
    },
    tables: () => ({ paths, commits }),
  };
}

function indexDecoder({ paths, commits }) {
  if (!Array.isArray(paths) || !paths.every(path => typeof path === "string") || !Array.isArray(commits)) return null;
  const decoded = [];
  for (const row of commits) {
    if (!Array.isArray(row) || row.length !== 4 || !SHA.test(row[0]) || typeof row[1] !== "string" || typeof row[2] !== "string" || !Number.isFinite(row[3])) return null;
    decoded.push({ sha: row[0], login: row[1] || null, email: row[2], at: row[3] });
  }
  const valid = (list, index) => Number.isInteger(index) && index >= 0 && index < list.length;
  return {
    path(index) { if (!valid(paths, index)) throw new RangeError("Unknown path in the moves index."); return paths[index]; },
    commit(index) { if (!valid(decoded, index)) throw new RangeError("Unknown commit in the moves index."); return decoded[index]; },
  };
}

function decodedMoves(rows, decoder) {
  return rows.map(row => {
    if (!Array.isArray(row) || row.length !== 4 || !Number.isInteger(row[3])) throw new TypeError("Invalid move in the moves index.");
    const commit = decoder.commit(row[0]), move = { sha: commit.sha, login: commit.login, email: commit.email, at: commit.at, from: decoder.path(row[1]), to: decoder.path(row[2]) };
    if (row[3] & MOVE_INFERRED) move.inferred = true;
    if (row[3] & MOVE_FOLDER) move.folder = true;
    return move;
  });
}

function readerOf(reader) {
  if (typeof reader === "function") return { ingest: reader };
  return reader && typeof reader.ingest === "function" ? reader : null;
}

class PathMoves {
  constructor({ app, actor = () => null, onChange = () => {}, git = null, index } = {}) {
    this.app = app; this.actor = actor; this.onChange = onChange; this.git = git;
    this.moves = []; this.keys = new Set(); this.head = null; this.disposed = false; this.running = null; this.again = false;
    this.gitCount = 0; this.sessionCount = 0;
    this.readers = new Set();
    this.indexOption = index; this.indexStore = undefined; this.unsavedCommits = 0; this.delivered = false; this.gitReady = false;
  }
  watch(reader) {
    const entry = readerOf(reader);
    if (!entry) return () => {};
    this.readers.add(entry);
    return () => this.readers.delete(entry);
  }
  async start() {
    const root = this.app?.vault?.adapter?.getBasePath?.();
    if (!this.git && typeof root === "string" && root) this.git = new GitHistory({ root, gitPath: await gitBinary(this.app), remember: true });
    if (typeof this.app?.vault?.on === "function") {
      this.ref = this.app.vault.on("rename", (file, oldPath) => this.noteRename(oldPath, file?.path, Array.isArray(file?.children)));
    }
    await this.restoreIndex();
    if (this.disposed) return;
    if (root && this.git) this.stopWatch = watchHead({ root, app: this.app, onChange: () => this.refresh() });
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
  async gitAvailable() {
    if (!this.gitReady) this.gitReady = await this.git.available();
    return this.gitReady;
  }
  refresh() {
    if (this.disposed || !this.git) return Promise.resolve(false);
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      let added = false;
      do {
        this.again = false;
        try {
          if (!(await this.gitAvailable())) break;
          const head = await this.git.head();
          if (!head || (head === this.head && this.delivered)) continue;
          const base = this.head && (this.head === head || await this.git.isAncestor(this.head, head)) ? this.head : null;
          const session = base ? null : this.moves.filter(move => !move.sha).sort((a, b) => a.seq - b.seq);
          if (!base) { this.moves = [...session]; this.keys = new Set(this.moves.map(move => `${move.from}\0${move.to}\0`)); this.gitCount = 0; }
          const commits = base === head ? [] : await this.git.changes(base, head);
          const found = movesOf(commits);
          for (const move of found) added = this.add(move) || added;
          if (session) session.forEach((move, index) => { move.seq = this.gitCount * SESSION_SLOTS + index + 1; });
          this.head = head; this.delivered = true;
          for (const reader of [...this.readers]) { try { reader.ingest(commits, { full: !base, base, head, git: this.git, moves: found }); } catch {} }
          this.noteRead(!base, commits.length);
        } catch { this.gitReady = false; break; }
      } while (this.again && !this.disposed);
      if (added && !this.disposed) this.changed();
      return added;
    })().finally(() => { this.running = null; });
    return this.running;
  }
  indexSnapshot() {
    if (this.indexStore !== undefined) return this.indexStore;
    if (this.indexOption !== undefined) return (this.indexStore = this.indexOption);
    try {
      const { fileSnapshot } = require("../orbit-core/storage/view-snapshot"), { deviceIdOf } = require("./account-state");
      this.indexStore = fileSnapshot(this.app, { plugin: MOVES_INDEX_PLUGIN, name: MOVES_INDEX_NAME, version: MOVES_INDEX_VERSION, device: deviceIdOf(this.app), maxBytes: MOVES_INDEX_MAX_BYTES });
    } catch { this.indexStore = null; }
    return this.indexStore;
  }
  async restoreIndex() {
    const store = this.indexSnapshot();
    if (!store) return false;
    let saved = null;
    try { saved = await store.read(); } catch { saved = null; }
    const model = saved?.model;
    if (this.disposed || !model || typeof model !== "object" || !SHA.test(model.head || "") || !Array.isArray(model.moves)) return false;
    try {
      const decoder = indexDecoder(model);
      if (!decoder) return false;
      const moves = decodedMoves(model.moves, decoder);
      const parts = model.readers && typeof model.readers === "object" ? model.readers : {};
      const appliers = [];
      for (const reader of this.readers) {
        if (!reader.key || typeof reader.restore !== "function") continue;
        const apply = reader.restore(parts[reader.key], decoder, { head: model.head });
        if (typeof apply !== "function") return false;
        appliers.push(apply);
      }
      const session = this.moves.filter(move => !move.sha);
      this.moves = []; this.keys = new Set(); this.gitCount = 0; this.pathIndex = null;
      for (const move of moves) this.add(move);
      for (const move of session) { this.keys.add(`${move.from}\0${move.to}\0`); this.moves.push(move); }
      session.forEach((move, index) => { move.seq = this.gitCount * SESSION_SLOTS + index + 1; });
      this.head = model.head;
      for (const apply of appliers) apply();
      this.changed();
      return true;
    } catch { return false; }
  }
  noteRead(full, commits) {
    this.unsavedCommits += commits;
    if (full || this.unsavedCommits >= MOVES_INDEX_SAVE_COMMITS) this.saveIndex();
  }
  saveIndex() {
    const store = this.indexSnapshot();
    if (!store || !this.head || this.disposed) return false;
    try {
      const encoder = indexEncoder();
      const moves = this.moves.filter(move => move.sha).sort((a, b) => a.seq - b.seq)
        .map(move => [encoder.commit(move), encoder.path(move.from), encoder.path(move.to), (move.inferred ? MOVE_INFERRED : 0) | (move.folder ? MOVE_FOLDER : 0)]);
      const readers = {};
      for (const reader of this.readers) if (reader.key && typeof reader.snapshot === "function") readers[reader.key] = reader.snapshot(encoder);
      store.write({ head: this.head, ...encoder.tables(), moves, readers });
      this.unsavedCommits = 0;
      return true;
    } catch { return false; }
  }
  clearIndex() {
    this.unsavedCommits = 0;
    return Promise.resolve(this.indexSnapshot()?.clear?.());
  }
  fileAt(path) {
    if (typeof path !== "string" || !path) return null;
    for (const spelled of spellings(path)) {
      const file = this.app?.vault?.getAbstractFileByPath?.(spelled);
      if (file) return file;
    }
    return null;
  }
  exists(path) { return Boolean(this.fileAt(path)); }
  spelled(path) { const file = this.fileAt(path); return typeof file?.path === "string" ? file.path : path; }
  departures(path, { after = null, since = null } = {}) {
    return this.candidates("from", path)
      .filter(move => (after === null || move.seq > after) && (since === null || move.at >= since)).sort((a, b) => after === null ? b.seq - a.seq : a.seq - b.seq)
      .map(move => ({ ...move, target: nfc(move.from) === nfc(path) ? move.to : `${move.to}${nfc(path).slice(nfc(move.from).length)}` }));
  }
  resolve(path, { since = null } = {}) {
    if (typeof path !== "string" || !path) return null;
    if (this.exists(path)) return this.spelled(path);
    const seen = new Set([nfc(path)]);
    const follow = (current, after, depth) => {
      if (depth >= MAX_STEPS) return null;
      for (const move of this.departures(current, depth ? { after } : { since })) {
        if (seen.has(nfc(move.target))) continue;
        if (this.exists(move.target)) return this.spelled(move.target);
        seen.add(nfc(move.target));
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
      const from = nfc(move.to) === nfc(current) ? move.from : `${move.from}${nfc(current).slice(nfc(move.to).length)}`;
      chain.unshift({ from, to: current, at: move.at, login: move.login || null, sha: move.sha || null });
      current = from;
    }
    return chain;
  }
  candidates(side, path) {
    const moves = this.moves;
    if (this.pathIndex?.moves !== moves || this.pathIndex.length > moves.length) {
      this.pathIndex = { moves, length: 0, from: new Map(), to: new Map(), folders: [], position: new Map() };
    }
    const index = this.pathIndex;
    for (; index.length < moves.length; index.length++) {
      const move = moves[index.length];
      index.position.set(move, index.length);
      if (move.folder) { index.folders.push(move); continue; }
      for (const key of ["from", "to"]) { const name = nfc(move[key]), list = index[key].get(name); if (list) list.push(move); else index[key].set(name, [move]); }
    }
    const wanted = nfc(path), { position } = index, exact = index[side].get(wanted) || [];
    const folders = index.folders.filter(move => nfc(move[side]) === wanted || within(wanted, nfc(move[side])));
    return folders.length ? [...exact, ...folders].sort((a, b) => position.get(a) - position.get(b)) : exact;
  }
  list() { return this.moves.slice().sort((a, b) => a.seq - b.seq).map(({ seq: _seq, ...move }) => move); }
  dispose() {
    if (!this.disposed && this.unsavedCommits > 0) this.saveIndex();
    this.disposed = true; this.stopWatch?.(); this.stopWatch = null;
    if (this.ref) this.app?.vault?.offref?.(this.ref);
    void this.indexStore?.dispose?.();
    this.git?.dispose?.(); this.moves = []; this.pathIndex = null; this.keys.clear(); this.readers.clear();
  }
}

module.exports = { PathMoves, MOVES_INDEX_VERSION, MOVES_INDEX_SAVE_COMMITS, MOVES_INDEX_MAX_BYTES };
