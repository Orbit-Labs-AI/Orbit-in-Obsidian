"use strict";

const { GitHistory, gitBinary, watchHead, movesOf } = require("./git-history");
const { hiddenPath } = require("./markdown");

const SL = 1e6, STEPS = 64;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MOVES_INDEX_SAVE_COMMITS = 500;
const nfc = p => (typeof p === "string" ? p.normalize("NFC") : "");
const push = (m, k, v) => { const l = m.get(k); l ? l.push(v) : m.set(k, [v]); };
const at = (app, p) => {
  const v = app?.vault;
  if (typeof p !== "string" || !p || !v?.getAbstractFileByPath) return null;
  try { return v.getAbstractFileByPath(p) || v.getAbstractFileByPath(p.normalize("NFC")) || v.getAbstractFileByPath(p.normalize("NFD")) || null; } catch { return null; }
};
const has = (app, p) => Boolean(at(app, p));
const swapPfx = (full, from, to) => (nfc(from) === full ? to : to + full.slice(nfc(from).length));

class PathMoves {
  constructor({ app, actor = () => null, onChange = () => {}, git = null, index } = {}) {
    Object.assign(this, { app, actor, onChange, git, iOpt: index, moves: [], ks: new Set(), rds: new Set(), head: null, gc: 0, sc: 0, uns: 0, pathIndex: null, ready: false });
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
    const sk = `${m.from}\0${m.to}\0`, k = sk + (m.sha || "");
    if (this.ks.has(k)) return false;
    const h = m.sha && this.ks.has(sk) && this.moves.find(x => !x.sha && x.from === m.from && x.to === m.to && Math.abs(x.at - m.at) < 216e5);
    if (h) {
      if (Boolean(h.folder) !== Boolean(m.folder)) this.pathIndex = null;
      Object.assign(h, m, { seq: ++this.gc * SL });
      if (!this.moves.some(x => !x.sha && x.from === m.from && x.to === m.to)) this.ks.delete(sk);
      this.ks.add(k);
      return true;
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
  resetWith(ms) {
    const ss = this.moves.filter(m => !m.sha).sort((x, y) => x.seq - y.seq);
    this.moves = [];
    this.ks = new Set();
    this.gc = 0;
    this.pathIndex = null;
    let ch = false;
    for (const m of ms) ch = this.add(m) || ch;
    ss.forEach((m, i) => {
      const k = `${m.from}\0${m.to}\0`;
      if (!this.ks.has(k)) { this.ks.add(k); m.seq = this.gc * SL + i + 1; this.moves.push(m); }
    });
    return ch;
  }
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
          const cs = b === h ? [] : await this.git.changes(b, h), fm = movesOf(cs);
          if (!b) ch = this.resetWith(fm) || ch;
          else for (const m of fm) ch = this.add(m) || ch;
          this.head = h;
          this.deliv = true;
          for (const r of [...this.rds]) try { r.ingest(cs, { full: !b, base: b, head: h, git: this.git, moves: fm }); } catch {}
          ch ||= !this.ready;
          this.ready = true;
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
      return (this.iSt = fileSnapshot(this.app, { plugin: "orbit-identity", name: "moves-index", version: 1, device: deviceIdOf(this.app), maxBytes: 33554432 }));
    } catch { return (this.iSt = null); }
  }
  async restoreIndex() {
    const st = this.indexSnapshot();
    if (!st) return false;
    try {
      const m = (await st.read())?.model, ok = x => { if (!x) throw 0; };
      if (this.dead || !m || typeof m !== "object" || Array.isArray(m) || !SHA.test(m.head || "")) return false;
      const { paths, commits, moves } = m;
      ok(Array.isArray(paths) && paths.every(p => typeof p === "string") && Array.isArray(commits) && Array.isArray(moves));
      const cs = commits.map(r => {
        ok(Array.isArray(r) && r.length === 4 && SHA.test(r[0]) && typeof r[1] === "string" && typeof r[2] === "string" && Number.isFinite(r[3]));
        return { sha: r[0], login: r[1] || null, email: r[2], at: r[3] };
      });
      const get = (a, i) => { ok(Number.isInteger(i) && i >= 0 && i < a.length); return a[i]; };
      const dec = { path: i => get(paths, i), commit: i => get(cs, i) };
      const ms = moves.map(r => {
        ok(Array.isArray(r) && r.length === 4 && Number.isInteger(r[3]));
        return { ...dec.commit(r[0]), from: dec.path(r[1]), to: dec.path(r[2]), ...(r[3] & 1 ? { inferred: true } : {}), ...(r[3] & 2 ? { folder: true } : {}) };
      });
      const ps = m.readers && typeof m.readers === "object" ? m.readers : {}, aps = [];
      for (const r of this.rds) if (r.key && typeof r.restore === "function") {
        const fn = r.restore(ps[r.key], dec, { head: m.head });
        if (typeof fn !== "function") return false;
        aps.push(fn);
      }
      this.resetWith(ms);
      this.head = m.head;
      this.ready = true;
      aps.forEach(f => f());
      this.chg();
      return true;
    } catch { return false; }
  }
  saveIndex() {
    const st = this.indexSnapshot();
    if (!st || !this.head || this.dead) return false;
    try {
      const paths = [], commits = [], pm = new Map(), cm = new Map(), readers = {};
      const put = (m, a, k, v) => (m.has(k) ? m.get(k) : (m.set(k, a.length), a.push(v) - 1));
      const enc = { path: p => put(pm, paths, p, p), commit: c => put(cm, commits, c.sha, [c.sha, c.login || "", c.email || "", Number.isFinite(c.at) ? c.at : 0]) };
      const moves = this.moves.filter(m => m.sha).sort((a, b) => a.seq - b.seq)
        .map(m => [enc.commit(m), enc.path(m.from), enc.path(m.to), (m.inferred ? 1 : 0) | (m.folder ? 2 : 0)]);
      for (const r of this.rds) if (r.key && typeof r.snapshot === "function") readers[r.key] = r.snapshot(enc);
      this.sav = Promise.resolve(st.write({ head: this.head, paths, commits, moves, readers })).catch(() => {});
      this.uns = 0;
      return true;
    } catch { return false; }
  }
  clearIndex() { this.uns = 0; return Promise.resolve(this.indexSnapshot()?.clear?.()); }
  departures(p, { after = null, since = null } = {}) {
    const np = nfc(p);
    return this.candidates("from", p)
      .filter(m => (after === null || m.seq > after) && (since === null || m.at >= since))
      .sort((a, b) => (after === null ? b.seq - a.seq : a.seq - b.seq))
      .map(m => ({ ...m, target: swapPfx(np, m.from, m.to) }));
  }
  async current() {
    if (this.ready) await this.refresh();
    return this.ready && this.rdy === true;
  }
  leftFrom(p) {
    if (!this.ready) return null;
    const away = this.departures(p);
    return { gone: away.find(m => m.sha)?.sha || "", reused: away.length > 0 };
  }
  trail(p, { since = 0, gone = null, slack = 0 } = {}) {
    if (!this.ready) return [p];
    const away = this.departures(p).reverse(), known = gone ? away.findIndex(m => m.sha === gone) : -1, byTime = gone === null || (gone !== "" && known < 0);
    const from = since - since % 1000 - (byTime ? slack : 0);
    const first = away.findIndex((m, i) => (m.sha ? i > known && (m.at >= from || !(byTime || m.inferred)) : m.at > since));
    const places = new Map(), seen = new Set();
    const go = (place, list, depth) => {
      for (const m of list) {
        if (seen.has(m.seq)) continue;
        seen.add(m.seq);
        go(m.target, depth < STEPS ? this.departures(m.target, { after: m.seq }) : [], depth + 1);
      }
      if (!list[0]?.sha && !places.has(nfc(place))) places.set(nfc(place), place);
    };
    go(p, first < 0 ? [] : away.slice(first), 1);
    return [...places.values()];
  }
  resolve(p, { since = null } = {}) {
    if (typeof p !== "string" || !p) return null;
    const hit = x => { const f = at(this.app, x); return f ? f.path || x : null; };
    const top = hit(p);
    if (top) return top;
    const seen = new Set([nfc(p)]);
    const go = (c, a, d) => {
      if (d >= STEPS) return null;
      for (const m of this.departures(c, d ? { after: a } : { since })) {
        const nt = nfc(m.target);
        if (seen.has(nt)) continue;
        const h = hit(m.target);
        if (h) return h;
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
    for (let s = 0; s < STEPS && typeof c === "string" && !seen.has(nfc(c)); s++) {
      const nc = nfc(c);
      seen.add(nc);
      const m = this.candidates("to", c).filter(i => i.seq < bef).sort((a, b) => b.seq - a.seq)[0];
      if (!m) break;
      bef = m.seq;
      const from = swapPfx(nc, m.to, m.from);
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
    const w = nfc(p), ex = x[side].get(w) || [];
    const ds = x.ds.filter(m => { const f = nfc(m[side]); return w === f || w.startsWith(f + "/"); });
    return ds.length ? [...ex, ...ds].sort((a, b) => x.pos.get(a) - x.pos.get(b)) : ex;
  }
  list() { return this.moves.slice().sort((a, b) => a.seq - b.seq).map(({ seq: _s, ...m }) => m); }
  dispose() {
    if (!this.dead && this.uns > 0) this.saveIndex();
    this.dead = true;
    this.stopW?.();
    this.stopW = null;
    if (this.ref) this.app?.vault?.offref?.(this.ref);
    const st = this.iSt, p = this.sav;
    this.sav = null;
    if (st?.dispose) void (p ? p.finally(() => st.dispose()) : st.dispose());
    this.git?.dispose?.();
    this.moves = [];
    this.pathIndex = null;
    this.ks.clear();
    this.rds.clear();
  }
}

module.exports = { PathMoves, MOVES_INDEX_SAVE_COMMITS, _p: { nfc, push, at, has, SHA } };
