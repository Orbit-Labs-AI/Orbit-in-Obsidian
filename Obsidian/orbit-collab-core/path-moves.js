"use strict";

const { GitHistory, gitBinary, watchHead, trackMoves } = require("./git-history");
const { hiddenPath } = require("./markdown");

const SL = 1e6, HALF = SL / 2, TWIN_MS = 216e5, STEPS = 64;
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
const moved = m => m.from !== "" && m.from !== m.to;
const slot = index => (index + 1) * SL, indexOf = time => Math.floor(time / SL) - 1;
const timed = (step, row, index, left = index) => ({ ...step, left: slot(left), seq: slot(index) + 1 + row % (HALF - 1) });

class PathMoves {
  constructor({ app, actor = () => null, onChange = () => {}, git = null, index } = {}) {
    Object.assign(this, { app, actor, onChange, git, iOpt: index, moves: [], ks: new Set(), rds: new Set(), head: null, track: { count: 0, open: [] }, sc: 0, uns: 0, pathIndex: null, ready: false });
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
    if (typeof this.app?.vault?.on === "function") {
      this.refs = [
        this.app.vault.on("rename", (f, o) => this.noteRename(o, f?.path, Array.isArray(f?.children))),
        this.app.vault.on("create", f => { if (!Array.isArray(f?.children)) this.noteCreation(f?.path); }),
      ];
    }
    await this.restoreIndex();
    if (this.dead) return;
    if (r && this.git) this.stopW = watchHead({ root: r, app: this.app, onChange: () => this.refresh() });
    await this.refresh();
  }
  clock() {
    const left = slot(this.track.count - 1) + HALF + 2 * (this.sc++ % (HALF / 2 - 1));
    return { left, seq: left + 1 };
  }
  twin(m) { return this.moves.find(x => !x.sha !== !m.sha && x.from === m.from && x.to === m.to && Math.abs(x.at - m.at) < TWIN_MS); }
  note(from, to, folder = false) {
    const k = `${from}\0${to}\0`, now = { at: Date.now(), ...this.clock() }, again = from && this.ks.has(k) && this.moves.find(x => !x.sha && x.from === from && x.to === to);
    if (again) Object.assign(again, now);
    else { this.ks.add(k); this.moves.push({ sha: null, login: this.actor?.() || null, email: "", from, to, folder, ...now }); }
    this.chg();
  }
  noteRename(f, t, dir = false) {
    if (this.dead || typeof f !== "string" || typeof t !== "string" || !f || !t || f === t || (hiddenPath(f) && hiddenPath(t)) || /\.tmp$/i.test(f)) return;
    this.note(f, t, dir);
  }
  noteCreation(p) {
    if (this.dead || typeof p !== "string" || !p || hiddenPath(p)) return;
    const away = this.departures(p)[0];
    if (away && away.left > this.cameTo(p)) this.note("", p);
  }
  chg() { try { this.onChange(); } catch {} }
  knows(p) {
    const came = this.candidates("to", p);
    return !came.some(m => !m.sha && m.from && !m.folder) && (came.length > 0 || this.candidates("from", p).length > 0);
  }
  take(steps, track) {
    let ch = false, first = Infinity;
    for (const { reused = false, ...m } of steps) {
      const sk = `${m.from}\0${m.to}\0`, k = sk + m.sha;
      if (this.ks.has(k) || (!(moved(m) || reused || this.knows(m.to)))) continue;
      const h = this.ks.has(sk) ? this.twin(m) : null;
      this.ks.add(k);
      ch = true;
      if (!h) { this.moves.push(m); continue; }
      first = Math.min(first, h.seq);
      Object.assign(h, m);
      if (!this.moves.some(x => !x.sha && x.from === m.from && x.to === m.to)) this.ks.delete(sk);
    }
    this.track = track;
    this.renew(this.moves.filter(m => !m.sha && m.seq > first));
    return ch;
  }
  renew(steps) { for (const m of steps.sort((a, b) => a.seq - b.seq)) Object.assign(m, this.clock()); }
  resetWith(steps, track) {
    const own = this.moves.filter(m => !m.sha);
    Object.assign(this, { moves: [], ks: new Set(), pathIndex: null });
    const ch = this.take(steps, track), open = own.filter(m => !this.twin(m));
    for (const m of open) this.ks.add(`${m.from}\0${m.to}\0`);
    this.moves.push(...open);
    this.renew(open);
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
          const cs = b === h ? [] : await this.git.changes(b, h), { steps, moves: fm, state } = trackMoves(cs, b ? this.track : null);
          const at = new Map(cs.map((c, i) => [c.sha, state.count - cs.length + i]));
          const known = steps.map(({ left, ...m }, i) => timed(m, i, at.get(m.sha), left?.index));
          ch = (b ? this.take(known, state) : this.resetWith(known, state)) || ch;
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
      return (this.iSt = fileSnapshot(this.app, { plugin: "orbit-identity", name: "moves-index", version: 2, device: deviceIdOf(this.app), maxBytes: 33554432 }));
    } catch { return (this.iSt = null); }
  }
  async restoreIndex() {
    const st = this.indexSnapshot();
    if (!st) return false;
    try {
      const m = (await st.read())?.model, ok = x => { if (!x) throw 0; };
      if (this.dead || !m || typeof m !== "object" || Array.isArray(m) || !SHA.test(m.head || "")) return false;
      const { paths, commits, steps, count, open } = m, whole = v => Number.isSafeInteger(v) && v >= 0;
      ok(Array.isArray(paths) && paths.every(p => typeof p === "string") && Array.isArray(commits) && Array.isArray(steps) && whole(count) && Array.isArray(open));
      const cs = commits.map(r => {
        ok(Array.isArray(r) && r.length === 4 && SHA.test(r[0]) && typeof r[1] === "string" && typeof r[2] === "string" && Number.isFinite(r[3]));
        return { sha: r[0], login: r[1] || null, email: r[2], at: r[3] };
      });
      const get = (a, i) => { ok(Number.isInteger(i) && i >= 0 && i < a.length); return a[i]; };
      const dec = { path: i => get(paths, i), commit: i => get(cs, i) };
      const ms = steps.map((r, i) => {
        ok(Array.isArray(r) && r.length === 6 && r.slice(3).every(whole) && r[5] <= r[4] && r[4] < count);
        const step = { ...dec.commit(r[0]), from: r[1] === -1 ? "" : dec.path(r[1]), to: dec.path(r[2]), ...(r[3] & 1 ? { inferred: true } : {}), ...(r[3] & 2 ? { folder: true } : {}) };
        return timed(moved(step) ? step : { ...step, reused: true }, i, r[4], r[5]);
      });
      const track = { count, open: open.map(r => {
        ok(Array.isArray(r) && r.length === 2 && SHA.test(r[0]) && Array.isArray(r[1]));
        return [r[0], r[1].map(i => {
          ok(Array.isArray(i) && i.length === 3 && whole(i[2]) && i[2] < count);
          const { sha, login, at } = dec.commit(i[0]);
          return { path: dec.path(i[1]), login, at, index: i[2], sha };
        })];
      }) };
      const ps = m.readers && typeof m.readers === "object" ? m.readers : {}, aps = [];
      for (const r of this.rds) if (r.key && typeof r.restore === "function") {
        const fn = r.restore(ps[r.key], dec, { head: m.head });
        if (typeof fn !== "function") return false;
        aps.push(fn);
      }
      this.resetWith(ms, track);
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
      const steps = this.moves.filter(m => m.sha).sort((a, b) => a.seq - b.seq)
        .map(m => [enc.commit(m), m.from ? enc.path(m.from) : -1, enc.path(m.to), (m.inferred ? 1 : 0) | (m.folder ? 2 : 0), indexOf(m.seq), indexOf(m.left)]);
      const open = this.track.open.map(([blob, items]) => [blob, items.map(i => [enc.commit(i), enc.path(i.path), i.index])]);
      for (const r of this.rds) if (r.key && typeof r.snapshot === "function") readers[r.key] = r.snapshot(enc);
      this.sav = Promise.resolve(st.write({ head: this.head, count: this.track.count, paths, commits, steps, open, readers })).catch(() => {});
      this.uns = 0;
      return true;
    } catch { return false; }
  }
  clearIndex() { this.uns = 0; return Promise.resolve(this.indexSnapshot()?.clear?.()); }
  departures(p, { after = null, since = null, back = false } = {}) {
    const np = nfc(p);
    return this.candidates("from", p)
      .filter(m => (back || moved(m)) && (after === null || m.left > after) && (since === null || m.at >= since))
      .sort((a, b) => (after === null ? b.left - a.left : a.left - b.left))
      .map(m => ({ ...m, target: swapPfx(np, m.from, m.to) }));
  }
  arrivals(p) { return [...this.candidates("to", p)].sort((a, b) => a.seq - b.seq); }
  cameTo(p) { return this.arrivals(p).at(-1)?.seq ?? 0; }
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
  way(p, { since = null } = {}) {
    const ends = [], tried = new Set(), hit = x => { const f = at(this.app, x); return f ? f.path || x : null; };
    const go = (c, by, d) => {
      if (d >= STEPS) return null;
      const pages = this.arrivals(c), away = this.departures(c, { back: true, ...(by ? { after: by.seq } : { since }) });
      if (!by && since !== null) away.reverse();
      const from = by?.seq ?? (since === null ? pages.at(-1)?.seq ?? 0 : away[0]?.left), until = pages.find(m => m.seq > from)?.seq ?? Infinity;
      const own = away.filter(m => m.left >= from && m.left < until);
      for (const m of own) {
        const step = `${m.seq}\0${nfc(m.target)}`;
        if (tried.has(step)) continue;
        tried.add(step);
        const found = go(m.target, m, d + 1);
        if (found) return found;
      }
      const found = own.length && until < Infinity ? null : hit(c);
      if (!found && own.every(m => m.folder)) ends.push({ path: c, sha: (by || pages.at(-1))?.sha || "" });
      return found;
    };
    return { at: hit(p) || go(p, null, 0), ends };
  }
  resolve(p, options) { return typeof p === "string" && p ? this.way(p, options).at : null; }
  history(p) {
    const o = [];
    let c = p, bef = Infinity;
    for (let s = 0; s < STEPS && typeof c === "string"; s++) {
      const m = this.arrivals(c).findLast(i => i.seq < bef);
      if (!m?.from) break;
      bef = m.left;
      const from = swapPfx(nfc(c), m.to, m.from);
      if (moved(m)) o.unshift({ from, to: c, at: m.at, login: m.login || null, sha: m.sha || null });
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
      if (m.folder) { x.ds.push(m); continue; }
      if (m.from) push(x.from, nfc(m.from), m);
      push(x.to, nfc(m.to), m);
    }
    const w = nfc(p), ex = x[side].get(w) || [];
    const ds = x.ds.filter(m => { const f = nfc(m[side]); return w === f || w.startsWith(f + "/"); });
    return ds.length ? [...ex, ...ds].sort((a, b) => x.pos.get(a) - x.pos.get(b)) : ex;
  }
  list() { return this.moves.filter(moved).sort((a, b) => a.seq - b.seq).map(({ seq: _s, left: _l, ...m }) => m); }
  dispose() {
    if (!this.dead && this.uns > 0) this.saveIndex();
    this.dead = true;
    this.stopW?.();
    this.stopW = null;
    for (const ref of this.refs || []) this.app?.vault?.offref?.(ref);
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
