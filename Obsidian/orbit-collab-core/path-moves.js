"use strict";

const { GitHistory, gitBinary, watchHead, movesOf } = require("./git-history");
const { hiddenPath } = require("./markdown");

const SL = 1e6, SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MOVES_INDEX_VERSION = 1, MOVES_INDEX_MAX_BYTES = 33554432, MOVES_INDEX_SAVE_COMMITS = 500;
const nfc = p => (typeof p === "string" ? p.normalize("NFC") : "");
const sub = (p, f) => p === f || p.startsWith(f + "/");
const push = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const at = (app, p) => {
  const v = app?.vault;
  if (typeof p !== "string" || !p || !v?.getAbstractFileByPath) return null;
  try { return v.getAbstractFileByPath(p) || v.getAbstractFileByPath(p.normalize("NFC")) || v.getAbstractFileByPath(p.normalize("NFD")) || null; } catch { return null; }
};
const has = (app, p) => Boolean(at(app, p));

const encIdx = () => {
  const paths = [], commits = [], pm = new Map(), cm = new Map();
  const put = (m, a, k, v) => { let i = m.get(k); if (i === undefined) { i = a.length; a.push(v); m.set(k, i); } return i; };
  return {
    path: p => put(pm, paths, p, p),
    commit: c => put(cm, commits, c.sha, [c.sha, c.login || "", c.email || "", Number.isFinite(c.at) ? c.at : 0]),
    tables: () => ({ paths, commits }),
  };
};

const decIdx = ({ paths, commits }) => {
  if (!Array.isArray(paths) || !paths.every(p => typeof p === "string") || !Array.isArray(commits)) return null;
  const cs = [];
  for (const r of commits) {
    if (!Array.isArray(r) || r.length !== 4 || !SHA.test(r[0]) || typeof r[1] !== "string" || typeof r[2] !== "string" || !Number.isFinite(r[3])) return null;
    cs.push({ sha: r[0], login: r[1] || null, email: r[2], at: r[3] });
  }
  const get = (a, i) => { if (!Number.isInteger(i) || i < 0 || i >= a.length) throw 0; return a[i]; };
  return { path: i => get(paths, i), commit: i => get(cs, i) };
};

class PathMoves {
  constructor({ app, actor = () => null, onChange = () => {}, git = null, index } = {}) {
    Object.assign(this, { app, actor, onChange, git, iOpt: index, iSt: undefined, moves: [], ks: new Set(), head: null, dead: false });
    Object.assign(this, { run: null, ag: false, gc: 0, sc: 0, rds: new Set(), uns: 0, deliv: false, rdy: false, pathIndex: null, sav: null });
  }
  watch(r) {
    const e = typeof r === "function" ? { ingest: r } : typeof r?.ingest === "function" ? r : null;
    if (!e) return () => {};
    this.rds.add(e);
    return () => this.rds.delete(e);
  }
  async start() {
    const r = this.app?.vault?.adapter?.getBasePath?.();
    if (!this.git && typeof r === "string" && r) this.git = new GitHistory({ root: r, gitPath: await gitBinary(this.app), remember: true });
    if (typeof this.app?.vault?.on === "function") this.ref = this.app.vault.on("rename", (f, o) => this.noteRename(o, f?.path, Array.isArray(f?.children)));
    await this.restoreIndex();
    if (this.dead) return;
    if (r && this.git) this.stopW = watchHead({ root: r, app: this.app, onChange: () => this.refresh() });
    await this.refresh();
  }
  add(m) {
    const k = `${m.from}\0${m.to}\0${m.sha || ""}`, sk = `${m.from}\0${m.to}\0`;
    if (this.ks.has(k)) return false;
    if (m.sha && this.ks.has(sk)) {
      const h = this.moves.find(x => !x.sha && x.from === m.from && x.to === m.to && Math.abs(x.at - m.at) < 216e5);
      if (h) {
        const fl = Boolean(h.folder) !== Boolean(m.folder);
        Object.assign(h, m, { seq: ++this.gc * SL });
        if (!this.moves.some(x => !x.sha && x.from === m.from && x.to === m.to)) this.ks.delete(sk);
        this.ks.add(k);
        if (fl) this.pathIndex = null;
        return true;
      }
    }
    m.seq = m.sha ? ++this.gc * SL : this.gc * SL + (++this.sc % SL || 1);
    this.ks.add(k);
    this.moves.push(m);
    return true;
  }
  noteRename(f, t, dir = false) {
    if (this.dead || typeof f !== "string" || typeof t !== "string" || !f || !t || f === t || (hiddenPath(f) && hiddenPath(t)) || /\.tmp$/i.test(f)) return;
    if (this.add({ sha: null, login: this.actor?.() || null, email: "", at: Date.now(), from: f, to: t, folder: dir })) this.chg();
  }
  chg() { try { this.onChange(); } catch {} }
  refresh() {
    if (this.dead || !this.git) return Promise.resolve(false);
    if (this.run) { this.ag = true; return this.run; }
    return (this.run = (async () => {
      let ch = false;
      do {
        this.ag = false;
        try {
          if (!this.rdy && !(this.rdy = await this.git.available())) break;
          const h = await this.git.head();
          if (!h || (h === this.head && this.deliv)) continue;
          const b = this.head && (this.head === h || await this.git.isAncestor(this.head, h)) ? this.head : null;
          const ss = b ? null : this.moves.filter(m => !m.sha).sort((x, y) => x.seq - y.seq);
          if (!b) { this.moves = [...ss]; this.ks = new Set(ss.map(m => `${m.from}\0${m.to}\0`)); this.gc = 0; this.pathIndex = null; }
          const cs = b === h ? [] : await this.git.changes(b, h, { firstParent: true, merges: true }), fm = movesOf(cs);
          for (const m of fm) ch = this.add(m) || ch;
          if (ss) ss.forEach((m, i) => { if (!m.sha) m.seq = this.gc * SL + i + 1; });
          this.head = h; this.deliv = true;
          for (const r of [...this.rds]) try { r.ingest(cs, { full: !b, base: b, head: h, git: this.git, moves: fm }); } catch {}
          this.uns += cs.length;
          if (!b || this.uns >= MOVES_INDEX_SAVE_COMMITS) this.saveIndex();
        } catch { this.rdy = false; break; }
      } while (this.ag && !this.dead);
      if (ch && !this.dead) this.chg();
      return ch;
    })().finally(() => { this.run = null; }));
  }
  indexSnapshot() {
    if (this.iSt !== undefined) return this.iSt;
    if (this.iOpt !== undefined) return (this.iSt = this.iOpt);
    try {
      const { fileSnapshot } = require("../orbit-core/storage/view-snapshot"), { deviceIdOf } = require("./account-state");
      return (this.iSt = fileSnapshot(this.app, { plugin: "orbit-identity", name: "moves-index", version: MOVES_INDEX_VERSION, device: deviceIdOf(this.app), maxBytes: MOVES_INDEX_MAX_BYTES }));
    } catch { return (this.iSt = null); }
  }
  async restoreIndex() {
    const st = this.indexSnapshot();
    if (!st) return false;
    let s = null;
    try { s = await st.read(); } catch {}
    const m = s?.model;
    if (this.dead || !m || typeof m !== "object" || Array.isArray(m) || !SHA.test(m.head || "") || !Array.isArray(m.moves)) return false;
    try {
      const dec = decIdx(m);
      if (!dec) return false;
      const ms = m.moves.map(r => {
        if (!Array.isArray(r) || r.length !== 4 || !Number.isInteger(r[3])) throw 0;
        return { ...dec.commit(r[0]), from: dec.path(r[1]), to: dec.path(r[2]), ...(r[3] & 1 ? { inferred: true } : {}), ...(r[3] & 2 ? { folder: true } : {}) };
      });
      const ps = m.readers && typeof m.readers === "object" ? m.readers : {}, aps = [];
      for (const r of this.rds) {
        if (!r.key || typeof r.restore !== "function") continue;
        const fn = r.restore(ps[r.key], dec, { head: m.head });
        if (typeof fn !== "function") return false;
        aps.push(fn);
      }
      const ss = this.moves.filter(x => !x.sha);
      this.moves = []; this.ks = new Set(); this.gc = 0; this.pathIndex = null;
      ms.forEach(x => this.add(x));
      ss.forEach((x, i) => { this.ks.add(`${x.from}\0${x.to}\0`); x.seq = this.gc * SL + i + 1; this.moves.push(x); });
      this.head = m.head; aps.forEach(f => f()); this.chg();
      return true;
    } catch { return false; }
  }
  saveIndex() {
    const st = this.indexSnapshot();
    if (!st || !this.head || this.dead) return false;
    try {
      const enc = encIdx(), readers = {};
      const moves = this.moves.filter(m => m.sha).sort((a, b) => a.seq - b.seq)
        .map(m => [enc.commit(m), enc.path(m.from), enc.path(m.to), (m.inferred ? 1 : 0) | (m.folder ? 2 : 0)]);
      for (const r of this.rds) if (r.key && typeof r.snapshot === "function") readers[r.key] = r.snapshot(enc);
      this.sav = Promise.resolve(st.write({ head: this.head, ...enc.tables(), moves, readers })).catch(() => {});
      this.uns = 0;
      return true;
    } catch { return false; }
  }
  clearIndex() { this.uns = 0; return Promise.resolve(this.indexSnapshot()?.clear?.()); }
  sp(p) { const f = at(this.app, p); return typeof f?.path === "string" ? f.path : p; }
  departures(p, { after = null, since = null } = {}) {
    const np = nfc(p);
    return this.candidates("from", p)
      .filter(m => (after === null || m.seq > after) && (since === null || m.at >= since))
      .sort((a, b) => (after === null ? b.seq - a.seq : a.seq - b.seq))
      .map(m => ({ ...m, target: nfc(m.from) === np ? m.to : m.to + np.slice(nfc(m.from).length) }));
  }
  resolve(p, { since = null } = {}) {
    if (typeof p !== "string" || !p) return null;
    if (has(this.app, p)) return this.sp(p);
    const seen = new Set([nfc(p)]);
    const go = (c, a, d) => {
      if (d >= 64) return null;
      for (const m of this.departures(c, d ? { after: a } : { since })) {
        const nt = nfc(m.target);
        if (seen.has(nt)) continue;
        if (has(this.app, m.target)) return this.sp(m.target);
        seen.add(nt);
        const f = go(m.target, m.seq, d + 1);
        if (f) return f;
      }
      return null;
    };
    return go(p, null, 0);
  }
  history(p) {
    const o = [], seen = new Set();
    let c = p, bef = Infinity;
    for (let s = 0; s < 64 && typeof c === "string" && !seen.has(nfc(c)); s++) {
      const nc = nfc(c);
      seen.add(nc);
      const m = this.candidates("to", c).filter(i => i.seq < bef).sort((a, b) => b.seq - a.seq)[0];
      if (!m) break;
      bef = m.seq;
      const from = nfc(m.to) === nc ? m.from : m.from + nc.slice(nfc(m.to).length);
      o.unshift({ from, to: c, at: m.at, login: m.login || null, sha: m.sha || null });
      c = from;
    }
    return o;
  }
  candidates(side, p) {
    const ms = this.moves;
    if (this.pathIndex?.ms !== ms || this.pathIndex.length > ms.length) {
      this.pathIndex = { ms, length: 0, from: new Map(), to: new Map(), ds: [], pos: new Map() };
    }
    const x = this.pathIndex;
    for (; x.length < ms.length; x.length++) {
      const m = ms[x.length];
      x.pos.set(m, x.length);
      if (m.folder) x.ds.push(m); else { push(x.from, nfc(m.from), m); push(x.to, nfc(m.to), m); }
    }
    const w = nfc(p), ex = x[side].get(w) || [], ds = x.ds.filter(m => sub(w, nfc(m[side])));
    return ds.length ? [...ex, ...ds].sort((a, b) => x.pos.get(a) - x.pos.get(b)) : ex;
  }
  list() { return this.moves.slice().sort((a, b) => a.seq - b.seq).map(({ seq: _s, ...m }) => m); }
  dispose() {
    if (!this.dead && this.uns > 0) this.saveIndex();
    this.dead = true; this.stopW?.(); this.stopW = null;
    if (this.ref) this.app?.vault?.offref?.(this.ref);
    const st = this.iSt, p = this.sav;
    this.sav = null;
    if (st?.dispose) void (p ? p.finally(() => st.dispose()) : st.dispose());
    this.git?.dispose?.(); this.moves = []; this.pathIndex = null; this.ks.clear(); this.rds.clear();
  }
}

module.exports = { PathMoves, MOVES_INDEX_VERSION, MOVES_INDEX_SAVE_COMMITS, MOVES_INDEX_MAX_BYTES };
