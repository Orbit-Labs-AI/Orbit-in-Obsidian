"use strict";

const { stableId, archivedPath, hiddenPath, safePath } = require("./markdown");
const { validLogin } = require("../orbit-core/runtime/login");
const { isUuid } = require("../orbit-core/runtime/ids");
const { place, recordAt, currentLayout, monthFolder, inStore } = require("./store-layout");
const { _p: { has } } = require("./path-moves");
const { SHA, inOrder, nfc, once, stepOf } = require("./page-stays");

const KEYS = ["schema", "id", "event", "path", "to", "documentId", "at", "by", "commit"];
const KEY_SIG = "at,by,commit,documentId,event,id,path,schema,to";
const REC = ["deleted", "restored", "moved"];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const SINCE = Date.parse("2026-10-28T00:00:00.000Z");
const isPage = p => typeof p === "string" && /\.md$/i.test(p) && !hiddenPath(p) && !inStore(p);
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

class DocumentLifecycle {
  constructor({ app, moves = null, tracked = () => true, documents = () => new Map(), canWrite = () => false, ensureFolder = null, onChange = () => {}, onNotice = () => {} } = {}) {
    Object.assign(this, {
      app, moves, tracked, docsOf: documents, canWrite, ensureFolder, onChange, onNotice,
      records: new Map(), files: new Map(), problems: new Map(), wr: new Set(), st: new Map(), bids: new Map(), trk: new Map(), sig: "", added: new Map(),
    });
    this.unw = moves?.watch?.({ key: "lifecycle", ingest: info => this.ingest(info), snapshot: () => [...this.bids], restore: part => this.rest(part) }) || null;
  }
  get read() { return this.moves?.ready === true; }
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
        if (!ps.some(isPage)) return;
        this.kIdx = null;
        if (n !== "modify") { clearTimeout(this.cTm); this.cTm = setTimeout(() => { this.cache = this.kIdx = null; this.chg(); }, 500); }
      }));
    }
    if (typeof this.app?.workspace?.on === "function") this.sRef = this.app.workspace.on("orbit-reviews:changed", () => this.trk.clear());
    await this.loadRecords();
    void this.persist();
  }
  retry() { if (this.blk && !this.busy) void this.persist(); }
  layoutSwitched() {
    for (const m of [this.records, this.files, this.problems, this.wr, this.st]) m.clear();
    this.lines = null;
    this.sched(0);
  }
  ingest({ head = null, git = null } = {}) {
    if (this.dead) return;
    Object.assign(this, { git: git || this.git, head, cache: null, kIdx: null });
    void this.after();
  }
  rest(part) {
    for (const [blob, id] of Array.isArray(part) ? part : []) if (SHA.test(blob) && (id === "" || isUuid(id))) this.bids.set(blob, id);
  }
  passages(p) {
    if (!this.read) return this.recorded().get(nfc(p)) || [];
    let found = [];
    const add = (event, path, to, step, extra) => found.push({ event, path, to, at: step.at, by: step.login || "", commit: step.sha, step, ...extra });
    const moved = (from, exit, comes) => (isPage(from) || isPage(exit.to.path)) && add(archivedPath(exit.to.path, this.app) && !archivedPath(from, this.app) ? "archived" : "moved", from, exit.to.path, stepOf(exit), { exit, comes });
    for (const stay of this.moves.pages.at(p)) {
      const into = stay.prev.flatMap(before => before.left.filter(exit => exit.to === stay && exit.by.sha && nfc(before.path) !== nfc(p)).map(exit => [before.path, exit]));
      for (const [from, exit] of into) moved(from, exit, true);
      if (!into.length && stay.seen && stay.came.sha && isPage(p)) add("created", stay.path, "", stay.came, { comes: true });
      for (const exit of stay.left) if (exit.by.sha) {
        if (exit.to && nfc(exit.to.path) !== nfc(p)) moved(stay.path, exit, false);
        else if (isPage(p)) add("deleted", stay.path, "", exit.by, { blob: exit.blob, exit });
      }
    }
    found = once(found, e => [e.event, e.path, e.to, e.commit].join("\0")).sort((a, b) => inOrder(a.step, b.step) || Boolean(a.comes) - Boolean(b.comes));
    found.forEach((e, i) => { if (e.event === "created" && found[i - 1]?.event === "deleted") e.event = "restored"; });
    return found;
  }
  deletions() {
    if (!this.read) return [];
    return this.moves.pages.all.flatMap(({ path, left }) => (isPage(path) ? left.filter(exit => !exit.to && exit.by.sha).map(({ by, blob }) => ({ path, blob, at: by.at, by: by.login || "", commit: by.sha })) : []));
  }
  async after() {
    try {
      if (!this.git) return;
      this.up = typeof this.git.upstream === "function" ? await this.git.upstream() : null;
      const w = [...new Set(this.deletions().filter(e => SHA.test(e.blob) && !this.bids.has(e.blob) && this.isTrk(e.path)).map(e => e.blob))];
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
  sched(d = 1500) {
    if (this.dead) return;
    clearTimeout(this.rTm);
    this.rTm = setTimeout(() => { void this.loadRecords().then(() => { if (!this.read) this.chg(); }).catch(() => {}); }, d);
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
    this.lines = null;
    if (res) try { this.onNotice([...this.problems].map(([path, reason]) => ({ path, reason }))); } catch {}
  }
  recorded() { return (this.lines ||= this.linesOf([...this.records.values()])); }
  linesOf(l) {
    const mv = new Set(l.filter(r => r.event === "moved").map(r => r.commit + "\0" + r.path)), byPath = new Map();
    const put = (path, e) => { const list = byPath.get(nfc(path)); if (list) list.push(e); else byPath.set(nfc(path), [e]); };
    for (const r of l.filter(x => !(x.event === "deleted" && mv.has(x.commit + "\0" + x.path))).sort((a, b) => (Date.parse(a.at) - Date.parse(b.at)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const e = { event: r.event === "moved" && archivedPath(r.to, this.app) ? "archived" : r.event, path: r.path, to: r.to, at: Date.parse(r.at), by: r.by, commit: r.commit, documentId: r.documentId, exit: r };
      put(r.path, { ...e, comes: r.event === "restored" });
      if (r.to) put(r.to, { ...e, comes: true });
    }
    return byPath;
  }
  async persist() {
    if (this.dead || !this.on) return;
    if (this.busy) { this.ag = true; return; }
    this.busy = true;
    try {
      do {
        this.ag = this.blk = false;
        if (!this.read || !this.up || !this.git) break;
        const ad = this.app.vault.adapter;
        for (const e of this.deletions()) {
          if (this.dead) break;
          if (!(e.at >= SINCE) || (SHA.test(e.blob) && !this.bids.has(e.blob))) continue;
          const id = recordId(e.commit, "moved", e.path), docId = this.bids.get(e.blob) || "";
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
          this.lines = null;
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
    const ends = way.ends.filter(({ path }) => isPage(path));
    for (const { path, came } of ends) if (path !== p && archivedPath(path, this.app)) return { event: "archived", to: path, at: came.at, by: came.login, commit: came.sha };
    const [last] = ends.filter(end => end.exit?.by.sha).sort((a, b) => inOrder(a.exit.by, b.exit.by)).slice(-1);
    return last ? { event: "deleted", path: last.path, blob: last.exit.blob, at: last.exit.by.at, by: last.exit.by.login, commit: last.exit.by.sha } : null;
  }
  recordedEnd(p) {
    const lines = this.recorded(), seen = new Set();
    let c = p, from = null;
    for (let i = 0; i < 64; i++) {
      const line = lines.get(nfc(c)) || [], e = line.slice(line.findIndex(x => x.exit === from) + 1).findLast(x => !x.comes || x.event === "restored");
      if (e?.event !== "moved" || seen.has(nfc(e.to)) || has(this.app, e.to)) return e || null;
      seen.add(nfc(c));
      c = e.to;
      from = e.exit;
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
      const way = this.moves?.way?.(fr) || null, res = way?.at;
      if (res && res !== fr) {
        let s = null;
        try { s = this.moves.history?.(res)?.at(-1) || null; } catch {}
        return mk(mvSt(res), res, s ? { at: s.at, by: s.login || "", commit: s.sha || null } : null);
      }
      const f = this.read ? this.endOf(way, fr) : this.recordedEnd(fr);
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
  wasDeleted(p, since) { return this.passages(p).some(e => e.event === "deleted" && e.at >= since); }
  async textOf(blob) { return (await this.git.blobs([blob])).get(blob)?.text ?? null; }
  async returned(p, { since = 0, until = Infinity, isOwn = null } = {}) {
    const line = this.passages(p), all = line.filter(e => e.event === "deleted" && e.at >= since && e.at <= until);
    if (!all.length || !this.git || !this.head) return false;
    const blobAt = async commit => {
      const spec = `${commit}:${p}`, found = (await this.git.blobs([spec], { check: true })).get(spec);
      return found?.present ? found.id || spec : "";
    };
    try {
      let first = isOwn ? null : all.at(-1);
      if (isOwn) for (const e of all) if (await isOwn(e)) { first = e; break; }
      if (!first) return false;
      let { blob } = first, gone = true;
      for (const e of line.slice(line.indexOf(first) + 1)) {
        gone = e.event === "deleted";
        if (gone) blob = e.blob;
        else if (!["created", "restored"].includes(e.event) || await blobAt(e.commit) !== blob) return false;
      }
      return !gone || Boolean(await blobAt(this.head));
    } catch { return false; }
  }
  history(p) {
    try {
      if (typeof p !== "string" || !p) return [];
      const st = this.status(p), o = [], seen = new Set();
      let c = ["moved", "archived", "deleted"].includes(st.state) ? st.path : p, line = this.passages(c);
      for (let i = 0; i < 64 && line.length && !seen.has(nfc(c)); i++) {
        seen.add(nfc(c));
        const start = line.findLastIndex(e => e.comes && e.to), into = line[start];
        o.push(...line.slice(start + 1).reverse());
        if (!into) break;
        o.push(into);
        c = into.path;
        const before = this.passages(c);
        line = before.slice(0, before.findIndex(e => e.exit === into.exit));
      }
      return o.reverse().map(e => ({
        event: e.event, path: e.path, ...(e.to ? { to: e.to } : {}),
        at: Number.isFinite(e.at) ? e.at : null, by: e.by || null, commit: e.commit || null,
      }));
    } catch { return []; }
  }
  deletionsAt(p, since = 0) {
    return this.passages(p).filter(e => e.event === "deleted" && !e.exit?.to && e.at >= since).map(({ at, commit }) => ({ at, commit }));
  }
  deletedPaths() {
    try {
      if (!this.cache) {
        const names = new Set(), seen = new Set(), go = stay => {
          if (seen.has(stay)) return;
          seen.add(stay);
          if (isPage(stay.path)) names.add(nfc(stay.path));
          stay.prev.forEach(go);
        };
        if (this.read) this.moves.pages.all.filter(stay => stay.left.some(exit => !exit.to && exit.by.sha)).forEach(go);
        else for (const p of this.recorded().keys()) names.add(p);
        this.cache = new Set([...names].filter(p => !has(this.app, p) && this.status(p).state === "deleted"));
      }
      return [...this.cache];
    } catch { return []; }
  }
  chg() {
    if (this.dead) return;
    this.cache = this.kIdx = null;
    const pages = this.moves?.pages, s = JSON.stringify([this.deletedPaths().sort(), pages?.left, pages?.changes, this.records.size, this.bids.size]);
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
    this.cache = this.kIdx = null;
    for (const m of [this.records, this.files, this.problems, this.wr, this.bids, this.trk, this.st]) m.clear();
  }
}

module.exports = { DocumentLifecycle, recordId, recordText, documentIdOf };
