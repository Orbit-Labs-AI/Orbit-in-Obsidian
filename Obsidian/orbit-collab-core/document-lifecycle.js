"use strict";

const { stableId, archivedPath, hiddenPath, safePath } = require("./markdown");
const { validLogin } = require("../orbit-core/runtime/login");
const { isUuid } = require("../orbit-core/runtime/ids");
const { place, recordAt, currentLayout, monthFolder, inStore } = require("./store-layout");
const { movesOf } = require("./git-history");
const { _p: { nfc, push, has, SHA } } = require("./path-moves");

const KEYS = ["schema", "id", "event", "path", "to", "documentId", "at", "by", "commit"];
const KEY_SIG = "at,by,commit,documentId,event,id,path,schema,to";
const REC = ["deleted", "restored", "moved"];
const EV = ["created", "moved", "archived", "deleted", "restored"];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const SINCE = Date.parse("2026-10-28T00:00:00.000Z");
const page = p => typeof p === "string" && /\.md$/i.test(p) && !hiddenPath(p) && !inStore(p);
const recordId = (c, e, p) => stableId(JSON.stringify([c, e, p]));
const recordText = r => JSON.stringify(Object.fromEntries(KEYS.map(k => [k, r[k]])), null, 2) + "\n";

function validRecord(v, n = "") {
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).sort().join() !== KEY_SIG) throw new Error("unexpected keys");
  const ok = v.schema === 1 && REC.includes(v.event) && safePath(v.path) && /\.md$/i.test(v.path)
    && (v.event === "moved" ? safePath(v.to) && v.to !== v.path : !v.to)
    && (!v.documentId || isUuid(v.documentId)) && typeof v.at === "string" && ISO.test(v.at) && Number.isFinite(Date.parse(v.at))
    && (!v.by || validLogin(v.by)) && SHA.test(v.commit || "") && v.id === recordId(v.commit, v.event, v.path) && (!n || n === v.id + ".json");
  if (!ok) throw new Error("invalid");
  return v;
}

function documentIdOf(s) {
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(s || ""));
  const m = fm && /^orbit_document_id:[ \t]*["']?([0-9a-f-]{36})["']?[ \t]*$/mi.exec(fm[1]);
  return m && isUuid(m[1].toLowerCase()) ? m[1].toLowerCase() : "";
}

function eventsOf(cs, moves, { before = new Map(), archived = p => archivedPath(p) } = {}) {
  const events = [], last = new Map([...before].map(([k, v]) => [nfc(k), v]));
  const cuts = new Set(), arr = new Map();
  for (const m of moves) if (m.inferred) { cuts.add((m.left?.sha || m.sha) + "\0" + nfc(m.from)); arr.set(m.sha + "\0" + nfc(m.to), m); }
  const put = (c, event, path, ex) => { const it = { event, path, to: "", at: c.at, by: c.login || "", commit: c.sha, ...ex }; events.push(it); last.set(nfc(path), it); };
  const mv = (a, b) => (archived(b) && !archived(a) ? "archived" : "moved");
  const arrive = k => { if (!last.has(k) || ["deleted", "moved", "archived"].includes(last.get(k).event)) last.set(k, { event: "arrived" }); };
  cs.forEach(c => {
    for (const { status: st, path: p, oldPath: o, oldBlob: ob, newBlob: nb } of c.changes) {
      if (st === "R" && (page(o) || page(p))) {
        put(c, mv(o, p), o, { to: p, blob: ob });
        arrive(nfc(p));
      } else if (st === "D" && page(o)) {
        if (!cuts.has(c.sha + "\0" + nfc(o))) put(c, "deleted", o, { blob: ob });
      } else if (st === "A") {
        const m = arr.get(c.sha + "\0" + nfc(p));
        if (m && page(m.from)) { put(c, mv(m.from, p), m.from, { to: p, blob: nb, inferred: true }); arrive(nfc(p)); }
        else if (page(p)) put(c, last.get(nfc(p))?.event === "deleted" ? "restored" : "created", p, { blob: nb });
      }
    }
  });
  return { events, last };
}

class DocumentLifecycle {
  constructor({ app, moves = null, tracked = () => true, documents = () => new Map(), canWrite = () => false, ensureFolder = null, onChange = () => {}, onNotice = () => {} } = {}) {
    Object.assign(this, {
      app, moves, tracked, docsOf: documents, canWrite, ensureFolder, onChange, onNotice,
      evs: [], last: new Map(), byP: new Map(), arr: new Map(), seq: 0, records: new Map(),
      files: new Map(), problems: new Map(), wr: new Set(), st: new Map(), bids: new Map(),
      dels: [], fc: 0, trk: new Map(), sig: "", added: new Map(),
    });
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
        if (ps.some(x => typeof x === "string" && x.startsWith(place("documents") + "/"))) return this.sched();
        if (!ps.some(page)) return;
        this.kIdx = null;
        if (n !== "modify") { clearTimeout(this.cTm); this.cTm = setTimeout(() => { this.cache = this.kIdx = null; this.chg(); }, 500); }
      }));
    }
    if (typeof this.app?.workspace?.on === "function") this.sRef = this.app.workspace.on("orbit-reviews:changed", () => this.trk.clear());
    await this.loadRecords();
    void this.persist();
  }
  retry() { if (this.blk && !this.busy) void this.persist(); }
  layoutSwitched() { for (const m of [this.records, this.files, this.problems, this.wr, this.st]) m.clear(); this.sched(0); }
  ingest(cs, { full = false, head = null, git = null, moves = null } = {}) {
    if (this.dead) return;
    if (git) this.git = git;
    const rb = full || !this.gR;
    const found = Array.isArray(moves) ? moves : movesOf(cs);
    if (full) { this.evs = []; this.last = new Map(); this.seq = 0; }
    if (!rb) for (const m of found) if (m.left) this.takeBack(m);
    const { events, last } = eventsOf(cs, found, { before: this.last, archived: p => archivedPath(p, this.app) });
    for (const e of events) { e.seq = ++this.seq; this.evs.push(e); }
    this.last = last;
    this.gR = true;
    this.head = head;
    rb ? this.reindex() : this.idxEv(events);
    void this.after();
  }
  takeBack({ from, left }) {
    const key = nfc(from), own = this.byP.get(key) || [], i = own.findIndex(e => e.event === "deleted" && e.commit === left.sha);
    if (i < 0) return;
    const [gone] = own.splice(i, 1);
    for (const list of [this.evs, this.dels]) list.splice(list.indexOf(gone), 1);
    this.fc--;
    if (own[i]?.event === "restored") own[i].event = "created";
    if (this.last.get(key) === gone) this.last.set(key, { event: "arrived" });
  }
  reindex() { this.byP = new Map(); this.arr = new Map(); this.dels = []; this.fc = 0; this.idxEv(this.gR ? this.evs : this.recEvs()); }
  idxEv(ev) {
    for (const e of ev) {
      push(this.byP, nfc(e.path), e);
      if (e.to) push(this.arr, nfc(e.to), e);
      if (e.event !== "created") this.fc++;
      if (e.event === "deleted") this.dels.push(e);
    }
    this.cache = this.kIdx = null;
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
      if (w.length) { this.cache = this.kIdx = null; this.moves?.saveIndex?.(); }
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
        enc.path(e.path), e.to ? enc.path(e.to) : -1, ["deleted", "restored"].includes(e.event) && SHA.test(e.blob || "") ? e.blob : "", e.inferred ? 1 : 0,
      ]),
      last: [...this.last].map(([p, e]) => [enc.path(p), pos.has(e) ? pos.get(e) : -1]),
      blobs: [...this.bids],
    };
  }
  rest(part, dec) {
    if (!part || !Array.isArray(part.events) || !Array.isArray(part.last) || !Array.isArray(part.blobs)) return null;
    const ok = x => { if (!x) throw 0; };
    const evs = part.events.map((r, i) => {
      ok(Array.isArray(r) && r.length === 6 && EV[r[1]] && typeof r[4] === "string" && (!r[4] || SHA.test(r[4])) && Number.isInteger(r[5]));
      const c = dec.commit(r[0]);
      return {
        event: EV[r[1]], path: dec.path(r[2]), to: r[3] === -1 ? "" : dec.path(r[3]), at: c.at, by: c.login || "",
        commit: c.sha, seq: i + 1, ...(r[4] ? { blob: r[4] } : {}), ...(r[5] & 1 ? { inferred: true } : {}),
      };
    });
    const last = new Map(part.last.map(r => {
      ok(Array.isArray(r) && r.length === 2 && Number.isInteger(r[1]) && r[1] >= -1 && r[1] < evs.length);
      return [nfc(dec.path(r[0])), r[1] === -1 ? { event: "arrived" } : evs[r[1]]];
    }));
    const bids = new Map(part.blobs.map(r => {
      ok(Array.isArray(r) && r.length === 2 && SHA.test(r[0]) && (r[1] === "" || isUuid(r[1])));
      return r;
    }));
    return () => { if (!this.dead) { Object.assign(this, { evs, last, seq: evs.length, bids, gR: true }); this.reindex(); } };
  }
  sched(d = 1500) {
    if (this.dead) return;
    clearTimeout(this.rTm);
    this.rTm = setTimeout(() => { void this.loadRecords().then(() => { if (!this.gR) { this.reindex(); this.chg(); } }).catch(() => {}); }, d);
  }
  async loadRecords() {
    const { _ } = require("./lifecycle-service"), root = place("documents");
    const res = await _.load(this.app, {
      root, dirs: fs => (currentLayout() === 2 ? fs.filter(f => monthFolder(_.base(f))) : [root]),
      files: this.files, records: this.records, problems: this.problems, stamps: this.st, dead: () => this.dead,
      parse: async (f, ad) => {
        const st = Number.isFinite(f.size) ? { size: f.size } : await ad.stat?.(f.path);
        if (st?.size > 8192) throw new Error("too large");
        const s = await ad.read(f.path);
        if (s.length > 8192) throw new Error("too large");
        const r = validRecord(JSON.parse(s), _.base(f.path));
        if (currentLayout() === 2 && recordAt("documents", r.id, r.at) !== f.path) throw new Error("wrong month");
        this.wr.add(r.id);
        return { id: r.id, rec: r, stamp: _.statK(st) };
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
        this.ag = this.blk = false;
        if (!this.gR || !this.up || !this.git) break;
        const ad = this.app.vault.adapter;
        for (const e of this.dels) {
          if (this.dead) break;
          if (!(e.at >= SINCE) || (SHA.test(e.blob || "") && !this.bids.has(e.blob))) continue;
          const id = recordId(e.commit, "moved", e.path), docId = e.documentId || this.bids.get(e.blob) || "";
          const lv = !this.wr.has(id) ? this.liveId(docId, e.path) : "";
          if (!lv || !this.isTrk(e.path)) continue;
          if (!await this.git.isAncestor(e.commit, this.up).catch(() => false)) continue;
          if (!this.canWrite()) { this.blk = true; break; }
          const r = { schema: 1, id, event: "moved", path: e.path, to: lv, documentId: docId, at: new Date(e.at).toISOString(), by: validLogin(e.by) ? e.by : "", commit: e.commit };
          try { validRecord(r); } catch { this.wr.add(id); continue; }
          const p = recordAt("documents", id, r.at);
          if (await ad.exists(p)) { this.wr.add(id); continue; }
          await this.ensureFolder?.(p.slice(0, p.lastIndexOf("/")));
          if (this.dead || !this.canWrite()) { this.blk = true; break; }
          if (!await ad.exists(p)) await ad.write(p, recordText(r));
          this.wr.add(id);
          this.records.set(id, r);
          this.files.set(p, id);
        }
      } while (this.ag && !this.dead && !this.blk);
    } catch { this.blk = true; } finally { this.busy = false; }
  }
  liveId(k, exc = "") {
    if (!k) return "";
    try {
      const ds = this.docsOf();
      if (!ds?.size) return "";
      const mk = () => {
        const m = new Map();
        for (const [p, d] of ds) if (d?.documentKey) m.set(d.documentKey, m.has(d.documentKey) ? null : p);
        return (this.kIdx = { s: ds, n: ds.size, m });
      };
      let p = (this.kIdx?.s === ds && this.kIdx.n === ds.size ? this.kIdx : mk()).m.get(k);
      if (p && ds.get?.(p)?.documentKey !== k) p = mk().m.get(k);
      return p && p !== exc && has(this.app, p) && !archivedPath(p, this.app) ? p : "";
    } catch { return ""; }
  }
  endOf(way, p) {
    for (const { path, sha } of way.ends) {
      const own = this.byP.get(nfc(path)) || [], came = sha ? [...own, ...(this.arr.get(nfc(path)) || [])].find(e => e.commit === sha) : null;
      if (came && path !== p && archivedPath(path, this.app)) return { ...came, event: "archived", to: path };
      const end = came ? own.find(e => e.event === "deleted" && e.seq > came.seq) : sha ? null : own.at(-1);
      if (end?.event === "deleted") return end;
    }
    return null;
  }
  lastOf(p) {
    const seen = new Set();
    let c = p, a = 0;
    for (let i = 0; i < 64; i++) {
      const e = (this.byP.get(nfc(c)) || []).findLast(x => x.seq > a);
      if (e?.event !== "moved" || seen.has(nfc(e.to)) || has(this.app, e.to)) return e || null;
      seen.add(nfc(c));
      c = e.to;
      a = e.seq;
    }
    return null;
  }
  status(p) {
    const fr = typeof p === "string" ? p : "", app = this.app;
    const mk = (state, path, e = null) => ({ state, path, from: fr, at: Number.isFinite(e?.at) ? e.at : null, by: e?.by || null, commit: e?.commit || null });
    const mvSt = x => (archivedPath(x, app) ? "archived" : "moved");
    try {
      if (!fr || this.dead) return mk("unknown", fr);
      if (has(app, fr)) return mk("live", fr);
      const inOf = t => (this.arr.get(nfc(t)) || []).at(-1) || null;
      const way = this.moves?.way?.(fr) || null, res = way?.at;
      if (res && res !== fr) {
        let s = null;
        try { s = this.moves.history?.(res)?.at(-1) || null; } catch {}
        return mk(mvSt(res), res, s ? { at: s.at, by: s.login || "", commit: s.sha || null } : inOf(res));
      }
      const f = way && this.gR ? this.endOf(way, fr) : this.lastOf(fr);
      if (f?.event === "moved" && has(app, f.to)) return mk(mvSt(f.to), f.to, f);
      if (f?.event === "archived") return mk("archived", f.to, f);
      if (f?.event === "deleted") {
        const l = this.liveId(f.documentId || this.bids.get(f.blob) || "", f.path);
        return l ? mk("moved", l, f) : this.isTrk(f.path) ? mk("deleted", f.path, f) : mk("unknown", fr);
      }
      return mk("unknown", fr);
    } catch { return mk("unknown", fr); }
  }
  async addedIn(path, since) {
    if (!this.added.has(path)) {
      const { stdout } = await this.git.run(["log", "--diff-filter=A", "--format=%H", `--since=${Math.floor(since / 1000)}`, "--", path]);
      const sha = String(stdout).trim().split("\n").at(-1);
      if (SHA.test(sha)) this.added.set(path, sha);
    }
    return this.added.get(path) || "";
  }
  wasDeleted(p, since) { return (this.byP.get(nfc(p)) || []).some(e => e.event === "deleted" && e.at >= since); }
  async textOf(blob) { return (await this.git.blobs([blob])).get(blob)?.text ?? null; }
  async returned(p, { since = 0, until = Infinity, isOwn = null } = {}) {
    const key = nfc(p), own = this.byP.get(key) || [], all = own.filter(e => e.event === "deleted" && e.at >= since && e.at <= until);
    if (!all.length || !this.git || !this.head) return false;
    const blobAt = async commit => {
      const spec = `${commit}:${p}`, found = (await this.git.blobs([spec], { check: true })).get(spec);
      return found?.present ? found.id || spec : "";
    };
    try {
      let first = isOwn ? null : all.at(-1);
      if (isOwn) for (const e of all) if (await isOwn(e)) { first = e; break; }
      if (!first || (this.arr.get(key) || []).some(e => e.seq > first.seq)) return false;
      let { blob } = first, gone = true;
      for (const e of own) if (e.seq > first.seq) {
        gone = e.event === "deleted";
        if (gone) blob = e.blob;
        else if (!["created", "restored"].includes(e.event) || (e.blob || await blobAt(e.commit)) !== blob) return false;
      }
      return !gone || Boolean(await blobAt(this.head));
    } catch { return false; }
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
        o.push(into);
        bef = into.seq;
        c = into.path;
      }
      return o.reverse().map(e => ({
        event: e.event, path: e.path, ...(e.to ? { to: e.to } : {}),
        at: Number.isFinite(e.at) ? e.at : null, by: e.by || null, commit: e.commit || null,
      }));
    } catch { return []; }
  }
  deletions(p, since = 0) {
    const own = this.byP.get(nfc(p)) || [], isPutBack = (gone, next) => next?.event === "restored" && Boolean(gone.blob) && next.blob === gone.blob;
    return own.filter((e, i) => e.event === "deleted" && e.at >= since && !isPutBack(e, own[i + 1])).map(({ at, commit }) => ({ at, commit }));
  }
  deletedPaths() {
    try {
      if (!this.cache) {
        const del = new Set(), q = [];
        const add = p => { if (!del.has(p) && !has(this.app, p) && this.status(p).state === "deleted") { del.add(p); q.push(p); } };
        for (const [p, l] of this.byP) if (l.at(-1)?.event === "deleted") add(p); else if (l.some(e => e.event === "deleted")) q.push(p);
        for (let i = 0; i < q.length && i < 1e5; i++) for (const m of this.arr.get(nfc(q[i])) || []) if (this.byP.get(nfc(m.path)).at(-1) === m) add(m.path);
        this.cache = del;
      }
      return [...this.cache];
    } catch { return []; }
  }
  chg() {
    if (this.dead) return;
    this.cache = this.kIdx = null;
    const s = JSON.stringify([this.deletedPaths().sort(), this.fc, this.records.size, this.bids.size]);
    if (s !== this.sig) { this.sig = s; try { this.onChange(); } catch {} }
  }
  listDeletedRecordPaths() { return [...this.files].filter(([, id]) => this.records.get(id)?.event === "deleted").map(([p]) => p).sort(); }
  dispose() {
    this.dead = true;
    clearTimeout(this.rTm);
    clearTimeout(this.cTm);
    this.unw?.();
    (this.refs || []).forEach(r => this.app?.vault?.offref?.(r));
    if (this.sRef) this.app?.workspace?.offref?.(this.sRef);
    this.evs = [];
    this.dels = [];
    this.cache = this.kIdx = null;
    for (const m of [this.last, this.byP, this.arr, this.records, this.files, this.problems, this.wr, this.bids, this.trk, this.st]) m.clear();
  }
}

module.exports = { DocumentLifecycle, recordId, recordText, documentIdOf };
