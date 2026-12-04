"use strict";

const { stableId, archivedPath, hiddenPath, safePath } = require("./markdown");
const { validLogin } = require("../orbit-core/runtime/login");
const { place, recordAt, currentLayout, monthFolder, inStore } = require("./store-layout");
const { movesOf } = require("./git-history");

const SCHEMA = 1, KEYS = ["schema", "id", "event", "path", "to", "documentId", "at", "by", "commit"], REC = ["deleted", "restored", "moved"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/, EV = ["created", "moved", "archived", "deleted", "restored"];
const SINCE = Date.parse("2026-10-28T00:00:00.000Z");
const nfc = p => (typeof p === "string" ? p.normalize("NFC") : "");
const push = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const has = (app, p) => {
  const v = app?.vault;
  if (typeof p !== "string" || !p || !v?.getAbstractFileByPath) return false;
  try { return Boolean(v.getAbstractFileByPath(p) || v.getAbstractFileByPath(p.normalize("NFC")) || v.getAbstractFileByPath(p.normalize("NFD"))); } catch { return false; }
};
const page = p => typeof p === "string" && /\.md$/i.test(p) && !hiddenPath(p) && !inStore(p);
const recordId = (c, e, p) => stableId(JSON.stringify([c, e, p]));
const recordText = r => JSON.stringify(Object.fromEntries(KEYS.map(k => [k, r[k]])), null, 2) + "\n";

function validRecord(v, n = "") {
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).sort().join() !== [...KEYS].sort().join()) throw new Error("unexpected keys");
  const ok = v.schema === SCHEMA && REC.includes(v.event) && safePath(v.path) && /\.md$/i.test(v.path)
    && (v.event === "moved" ? safePath(v.to) && v.to !== v.path : !v.to)
    && (!v.documentId || UUID.test(v.documentId)) && typeof v.at === "string" && ISO.test(v.at) && Number.isFinite(Date.parse(v.at))
    && (!v.by || validLogin(v.by)) && SHA.test(v.commit || "") && v.id === recordId(v.commit, v.event, v.path) && (!n || n === v.id + ".json");
  if (!ok) throw new Error("invalid");
  return v;
}

function documentIdOf(s) {
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(s || ""));
  const m = fm && /^orbit_document_id:[ \t]*["']?([0-9a-f-]{36})["']?[ \t]*$/m.exec(fm[1]);
  return m && UUID.test(m[1]) ? m[1] : "";
}

function eventsOf(cs, moves, { before = new Map(), archived = p => archivedPath(p) } = {}) {
  const events = [], last = new Map([...before].map(([k, v]) => [nfc(k), v])), idx = new Map(cs.map((c, i) => [c.sha, i]));
  const pend = new Map(), arr = new Map();
  for (const m of moves) if (m.inferred) { push(pend, nfc(m.from), idx.get(m.sha) ?? -1); arr.set(m.sha + "\0" + nfc(m.to), m); }
  const put = (c, event, path, ex) => { const it = { event, path, to: "", at: c.at, by: c.login || "", commit: c.sha, ...ex }; events.push(it); last.set(nfc(path), it); };
  const mv = (a, b) => (archived(b) && !archived(a) ? "archived" : "moved");
  cs.forEach((c, pos) => {
    for (const { status: st, path: p, oldPath: o, oldBlob: ob, newBlob: nb } of c.changes) {
      if (st === "R") {
        if (!page(o) && !page(p)) continue;
        put(c, mv(o, p), o, { to: p, blob: ob });
        const nk = nfc(p);
        if (!last.has(nk) || ["deleted", "moved", "archived"].includes(last.get(nk).event)) last.set(nk, { event: "arrived" });
      } else if (st === "D") {
        if (!page(o)) continue;
        const l = pend.get(nfc(o)) || [], h = l.findIndex(a => a >= pos);
        if (h >= 0) l.splice(h, 1); else put(c, "deleted", o, { blob: ob });
      } else if (st === "A") {
        const m = arr.get(c.sha + "\0" + nfc(p));
        if (m && page(m.from)) put(c, mv(m.from, p), m.from, { to: p, blob: nb, inferred: true });
        else if (page(p)) put(c, last.get(nfc(p))?.event === "deleted" ? "restored" : "created", p, { blob: nb });
      }
    }
  });
  return { events, last };
}

class DocumentLifecycle {
  constructor({ app, moves = null, tracked = () => true, documents = () => new Map(), canWrite = () => false, ensureFolder = null, onChange = () => {}, onNotice = () => {} } = {}) {
    Object.assign(this, { app, moves, tracked, docsOf: documents, canWrite, ensureFolder, onChange, onNotice });
    Object.assign(this, { evs: [], last: new Map(), byP: new Map(), arr: new Map(), gR: false, seq: 0, records: new Map(), files: new Map(), problems: new Map() });
    Object.assign(this, { wr: new Set(), st: new Map(), up: null, git: null, bids: new Map(), sig: "", cache: null, dead: false, on: false, dels: [], fc: 0 });
    Object.assign(this, { trk: new Map(), busy: false, ag: false, kIdx: null });
    this.unw = moves?.watch?.({ key: "lifecycle", ingest: (c, i) => this.ingest(c, i), snapshot: e => this.snap(e), restore: (p, d) => this.rest(p, d) }) || null;
  }
  async start() {
    if (this.on || this.dead) return;
    this.on = true;
    const v = this.app?.vault;
    if (typeof v?.on === "function") {
      this.refs = ["create", "delete", "rename", "modify"].map(n => v.on(n, (f, o) => {
        if (this.dead) return;
        const ps = [f?.path, n === "rename" ? o : null];
        if (Array.isArray(f?.children) || ps.includes(place("scope"))) this.trk.clear();
        if (ps.some(x => typeof x === "string" && x.startsWith(place("documents") + "/"))) { this.sched(); return; }
        if (ps.some(page)) {
          this.kIdx = null;
          if (n !== "modify") { clearTimeout(this.cTm); this.cTm = setTimeout(() => { this.cache = null; this.kIdx = null; this.chg(); }, 500); }
        }
      }));
    }
    if (typeof this.app?.workspace?.on === "function") this.sRef = this.app.workspace.on("orbit-reviews:changed", () => this.trk.clear());
    await this.loadRecords();
    void this.persist();
  }
  retry() { if (this.blk && !this.busy) void this.persist(); }
  layoutSwitched() { [this.records, this.files, this.problems, this.wr, this.st].forEach(m => m.clear()); this.sched(0); }
  ingest(cs, { full = false, head = null, git = null, moves = null } = {}) {
    if (this.dead) return;
    if (git) this.git = git;
    const rb = full || !this.gR;
    if (full) { this.evs = []; this.last = new Map(); this.seq = 0; }
    const { events, last } = eventsOf(cs, Array.isArray(moves) ? moves : movesOf(cs), { before: this.last, archived: p => archivedPath(p, this.app) });
    for (const e of events) { e.seq = ++this.seq; this.evs.push(e); }
    this.last = last; this.gR = true; this.head = head;
    if (rb) this.reindex(); else this.idxEv(events);
    void this.after();
  }
  reindex() { this.byP = new Map(); this.arr = new Map(); this.dels = []; this.fc = 0; this.idxEv(this.gR ? this.evs : this.recEvs()); }
  idxEv(ev) {
    for (const e of ev) {
      push(this.byP, nfc(e.path), e);
      if (e.to) push(this.arr, nfc(e.to), e);
      if (e.event !== "created") this.fc++;
      if (e.event === "deleted") this.dels.push(e);
    }
    this.cache = null;
    this.kIdx = null;
  }
  async after() {
    try {
      if (!this.git) return;
      this.up = typeof this.git.upstream === "function" ? await this.git.upstream() : null;
      const w = [...new Set(this.dels.filter(e => SHA.test(e.blob || "") && !this.bids.has(e.blob) && this.isTrk(e.path)).map(e => e.blob))];
      for (let i = 0; i < w.length && !this.dead; i += 200) {
        const s = w.slice(i, i + 200), r = await this.git.blobs(s, { maxBytes: 65536 });
        for (const b of s) this.bids.set(b, documentIdOf(r.get(b)?.text || ""));
      }
      if (w.length) { this.cache = null; this.kIdx = null; this.moves?.saveIndex?.(); }
    } catch {}
    this.chg();
    void this.persist();
  }
  isTrk(p) {
    const now = Date.now(), m = this.trk.get(p);
    if (m && now - m.at < 6e5) return m.v;
    if (this.trk.size > 1e4) this.trk.clear();
    let v = false;
    try { v = Boolean(this.tracked(p)); } catch {}
    this.trk.set(p, { v, at: now });
    return v;
  }
  snap(enc) {
    if (!this.gR) return null;
    const pos = new Map(this.evs.map((e, i) => [e, i]));
    return {
      events: this.evs.map(e => [
        enc.commit({ sha: e.commit, login: e.by, email: "", at: e.at }), EV.indexOf(e.event),
        enc.path(e.path), e.to ? enc.path(e.to) : -1, e.event === "deleted" && SHA.test(e.blob || "") ? e.blob : "", e.inferred ? 1 : 0,
      ]),
      last: [...this.last].map(([p, e]) => [enc.path(p), pos.has(e) ? pos.get(e) : -1]),
      blobs: [...this.bids],
    };
  }
  rest(part, dec) {
    if (!part || typeof part !== "object" || !Array.isArray(part.events) || !Array.isArray(part.last) || !Array.isArray(part.blobs)) return null;
    const row = (r, n) => { if (!Array.isArray(r) || r.length !== n) throw 0; return r; };
    const evs = part.events.map((r, i) => {
      row(r, 6);
      if (!EV[r[1]] || typeof r[4] !== "string" || (r[4] && !SHA.test(r[4])) || !Number.isInteger(r[5])) throw 0;
      const c = dec.commit(r[0]);
      return {
        event: EV[r[1]], path: dec.path(r[2]), to: r[3] === -1 ? "" : dec.path(r[3]), at: c.at, by: c.login || "", commit: c.sha,
        seq: i + 1, ...(r[4] ? { blob: r[4] } : {}), ...(r[5] & 1 ? { inferred: true } : {}),
      };
    });
    const last = new Map(part.last.map(r => {
      row(r, 2);
      if (!Number.isInteger(r[1]) || r[1] < -1 || r[1] >= evs.length) throw 0;
      return [nfc(dec.path(r[0])), r[1] === -1 ? { event: "arrived" } : evs[r[1]]];
    }));
    const bids = new Map(part.blobs.map(r => {
      row(r, 2);
      if (!SHA.test(r[0]) || (r[1] !== "" && !UUID.test(r[1]))) throw 0;
      return [r[0], r[1]];
    }));
    return () => { if (!this.dead) { Object.assign(this, { evs, last, seq: evs.length, bids, gR: true }); this.reindex(); } };
  }
  sched(d = 1500) {
    if (this.dead) return;
    clearTimeout(this.rTm);
    this.rTm = setTimeout(() => {
      void this.loadRecords().then(() => { if (!this.gR) { this.reindex(); this.chg(); } }).catch(() => {});
    }, d);
  }
  async loadRecords() {
    const { _ } = require("./lifecycle-ops"), root = place("documents");
    const res = await _.load(this.app, {
      root, dirs: fs => (currentLayout() === 2 ? fs.filter(f => monthFolder(_.base(f))) : [root]),
      files: this.files, records: this.records, problems: this.problems, stamps: this.st, dead: () => this.dead,
      read: async (f, ad) => {
        try {
          const st = Number.isFinite(f.size) ? { size: f.size } : await ad.stat?.(f.path);
          if (st?.size > 8192) throw new Error("too large");
          const s = await ad.read(f.path);
          if (s.length > 8192) throw new Error("too large");
          const r = validRecord(JSON.parse(s), _.base(f.path));
          if (currentLayout() === 2 && recordAt("documents", r.id, r.at) !== f.path) throw new Error("wrong month");
          this.files.set(f.path, r.id); this.records.set(r.id, r); this.wr.add(r.id); this.problems.delete(f.path);
          const sm = f.stamp || _.statK(st);
          if (sm) this.st.set(f.path, sm);
        } catch (e) { this.problems.set(f.path, _.err(e)); this.st.delete(f.path); }
      },
    });
    if (res) try { this.onNotice([...this.problems].map(([path, reason]) => ({ path, reason }))); } catch {}
  }
  recEvs() {
    const l = [...this.records.values()], mv = new Set(l.filter(r => r.event === "moved").map(r => r.commit + "\0" + r.path));
    return l.filter(r => !(r.event === "deleted" && mv.has(r.commit + "\0" + r.path)))
      .sort((a, b) => (Date.parse(a.at) - Date.parse(b.at)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((r, i) => ({
        event: r.event === "moved" && archivedPath(r.to, this.app) ? "archived" : r.event,
        path: r.path, to: r.to, at: Date.parse(r.at), by: r.by, commit: r.commit, documentId: r.documentId, seq: i + 1,
      }));
  }
  async persist() {
    if (this.dead || !this.on) return;
    if (this.busy) { this.ag = true; return; }
    this.busy = true;
    try {
      do {
        this.ag = false; this.blk = false;
        if (!this.gR || !this.up || !this.git) break;
        const ad = this.app.vault.adapter;
        for (const e of this.dels) {
          if (this.dead) break;
          if (!(e.at >= SINCE) || (SHA.test(e.blob || "") && !this.bids.has(e.blob))) continue;
          const id = recordId(e.commit, "moved", e.path), docId = e.documentId || this.bids.get(e.blob) || "";
          if (this.wr.has(id)) continue;
          const lv = this.liveId(docId, e.path);
          if (!lv || !this.isTrk(e.path)) continue;
          let anc = false;
          try { anc = Boolean(await this.git.isAncestor(e.commit, this.up)); } catch {}
          if (!anc) continue;
          if (!this.canWrite()) { this.blk = true; break; }
          const r = { schema: SCHEMA, id, event: "moved", path: e.path, to: lv, documentId: docId, at: new Date(e.at).toISOString(), by: validLogin(e.by) ? e.by : "", commit: e.commit };
          try { validRecord(r); } catch { this.wr.add(id); continue; }
          const p = recordAt("documents", id, r.at);
          if (await ad.exists(p)) { this.wr.add(id); continue; }
          await this.ensureFolder?.(p.slice(0, p.lastIndexOf("/")));
          if (this.dead || !this.canWrite()) { this.blk = true; break; }
          if (!await ad.exists(p)) await ad.write(p, recordText(r));
          this.wr.add(id); this.records.set(id, r); this.files.set(p, id);
        }
      } while (this.ag && !this.dead && !this.blk);
    } catch { this.blk = true; } finally { this.busy = false; }
  }
  buildKIdx(ds) {
    const m = new Map();
    for (const [p, d] of ds || []) if (d?.documentKey) m.set(d.documentKey, m.has(d.documentKey) ? null : p);
    return (this.kIdx = { s: ds, n: ds?.size, m });
  }
  liveId(k, exc = "") {
    if (!k) return "";
    try {
      const ds = this.docsOf();
      if (!ds?.size) return "";
      let ix = this.kIdx?.s === ds && this.kIdx.n === ds.size ? this.kIdx : this.buildKIdx(ds);
      let p = ix.m.get(k);
      if (p && ds.get?.(p)?.documentKey !== k) p = this.buildKIdx(ds).m.get(k);
      return p && p !== exc && has(this.app, p) && !archivedPath(p, this.app) ? p : "";
    } catch { return ""; }
  }
  lat(p, a = 0) { const l = this.byP.get(nfc(p)) || []; for (let i = l.length - 1; i >= 0; i--) if (l[i].seq > a) return l[i]; return null; }
  status(p) {
    const fr = typeof p === "string" ? p : "", app = this.app;
    const mk = (state, path, e = null) => ({ state, path, from: fr, at: Number.isFinite(e?.at) ? e.at : null, by: e?.by || null, commit: e?.commit || null });
    const mvSt = x => (archivedPath(x, app) ? "archived" : "moved");
    try {
      if (!fr || this.dead) return mk("unknown", fr);
      if (has(app, fr)) return mk("live", fr);
      const inOf = t => (this.arr.get(nfc(t)) || []).at(-1) || null;
      let res = null;
      try { res = this.moves?.resolve?.(fr) ?? null; } catch {}
      if (res && res !== fr) {
        let s = null;
        try { s = this.moves.history?.(res)?.at(-1) || null; } catch {}
        return mk(mvSt(res), res, s ? { at: s.at, by: s.login || "", commit: s.sha || null } : inOf(res));
      }
      let c = fr, a = 0, f = null;
      const seen = new Set();
      for (let i = 0; i < 64; i++) {
        const e = this.lat(c, a);
        if (!e) { f = i ? { event: "arrived", path: c } : null; break; }
        if (e.event !== "moved" || seen.has(nfc(e.to))) { f = e; break; }
        seen.add(nfc(c)); c = e.to; a = e.seq;
        if (has(app, c)) { f = { event: "arrived", path: c, via: e }; break; }
      }
      if (!f) return mk("unknown", fr);
      if (f.event === "arrived") return has(app, f.path) ? mk(mvSt(f.path), f.path, f.via || inOf(f.path)) : mk("unknown", fr);
      if (f.event === "archived") return mk("archived", f.to, f);
      if (f.event === "deleted") {
        const l = this.liveId(f.documentId || this.bids.get(f.blob) || "", f.path);
        return l ? mk("moved", l, f) : this.isTrk(f.path) ? mk("deleted", f.path, f) : mk("unknown", fr);
      }
      return mk("unknown", fr);
    } catch { return mk("unknown", fr); }
  }
  history(p) {
    try {
      if (typeof p !== "string" || !p) return [];
      const st = this.status(p), o = [], seen = new Set();
      let c = ["moved", "archived", "deleted"].includes(st.state) ? st.path : p, bef = Infinity;
      for (let i = 0; i < 64 && !seen.has(nfc(c)); i++) {
        const nc = nfc(c);
        seen.add(nc);
        const into = (this.arr.get(nc) || []).filter(e => e.seq < bef).at(-1) || null;
        o.push(...(this.byP.get(nc) || []).filter(e => e.seq < bef && e.seq > (into?.seq ?? 0)).reverse());
        if (!into) break;
        o.push(into); bef = into.seq; c = into.path;
      }
      return o.reverse().map(e => ({
        event: e.event, path: e.path, ...(e.to ? { to: e.to } : {}),
        at: Number.isFinite(e.at) ? e.at : null, by: e.by || null, commit: e.commit || null,
      }));
    } catch { return []; }
  }
  deletedPaths() {
    try {
      if (!this.cache) {
        const del = new Set(), q = [];
        const add = p => { if (!del.has(p) && !has(this.app, p) && this.status(p).state === "deleted") { del.add(p); q.push(p); } };
        for (const [p, l] of this.byP) if (l.at(-1)?.event === "deleted") add(p);
        for (let i = 0; i < q.length && i < 1e5; i++) for (const m of this.arr.get(nfc(q[i])) || []) if (this.lat(m.path)?.seq === m.seq) add(m.path);
        this.cache = { deleted: del };
      }
      return [...this.cache.deleted];
    } catch { return []; }
  }
  chg() {
    if (this.dead) return;
    this.cache = null;
    this.kIdx = null;
    const s = JSON.stringify([this.deletedPaths().sort(), this.fc, this.records.size, this.bids.size]);
    if (s !== this.sig) { this.sig = s; try { this.onChange(); } catch {} }
  }
  listDeletedRecordPaths() { return [...this.files].filter(([, id]) => this.records.get(id)?.event === "deleted").map(([p]) => p).sort(); }
  dispose() {
    this.dead = true; clearTimeout(this.rTm); clearTimeout(this.cTm); this.unw?.();
    (this.refs || []).forEach(r => this.app?.vault?.offref?.(r));
    if (this.sRef) this.app?.workspace?.offref?.(this.sRef);
    this.evs = []; this.dels = []; this.cache = null; this.kIdx = null;
    [this.last, this.byP, this.arr, this.records, this.files, this.problems, this.wr, this.bids, this.trk, this.st].forEach(m => m.clear());
  }
}

module.exports = { DocumentLifecycle, eventsOf, recordId, recordText, validRecord, documentIdOf, SCHEMA };
