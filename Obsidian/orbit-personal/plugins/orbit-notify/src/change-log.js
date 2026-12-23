"use strict";

const fsp = require("node:fs/promises");
const paths = require("node:path");
const { digest, safePath } = require("../../../../orbit-core/markdown/markdown");
const { countWords, visibleText, hiddenLines, lineDelta, termCounts, dayTerms, pathKey, dayKey, addDays } = require("../../../../orbit-core/stats/stats");
const { yieldTurn } = require("../../../../orbit-core/runtime/schedule");
const { inStore, storeRoot } = require("../../../core/store-layout");
const { isPersonalTaskPath } = require("../../../core/personal-tasks");
const { reviewState, isUnreadable } = require("../../../core/review-state");
const { UnreadNotes } = require("../../../core/unread-notes");
const { onQuit } = require("../../../../orbit-core/runtime/quit");
const { readDeviceFile, readDeviceJson, writeDeviceFile } = require("./device-file");
const { t } = require("./todos");

const LOCAL = "local", OUTSIDE = "outside", SOURCES = Object.freeze([LOCAL, OUTSIDE]);
const STEP = { pending: "requested", revised: "requested", approved: "approved", "changes-requested": "changes" };
const DAY_KEY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const TYPED_MS = 30000, OPENED_MS = 5000, INPUT_MS = 3000, FOLLOW_MS = 2000, CLICK_MS = 1500;
const DAY_MS = 86400000, KEEP_MS = 120 * DAY_MS, AWAY_MS = 31 * DAY_MS, SKEW_MS = 3600000;
const isMd = p => /\.md$/i.test(String(p || "")), skey = s => `${s[0]}:${s[1]}`;
const clk = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
const isPlain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const emptyDay = day => ({ day, local: {}, outside: {}, pages: {}, terms: [], hours: new Array(24).fill(0), files: 0, tasks: {}, reviews: {} });
function normalizeDay(day, raw) {
  const base = emptyDay(day);
  if (!isPlain(raw)) return base;
  const pages = {};
  if (isPlain(raw.pages)) {
    for (const [p, a] of Object.entries(raw.pages)) {
      if (Array.isArray(a) && a.length === 5) {
        pages[p] = a.map(n => (Number.isFinite(n) ? n : 0));
      }
    }
  }
  const hours = Array.isArray(raw.hours) && raw.hours.length === 24
    ? raw.hours.map(n => (Number.isFinite(n) ? n : 0))
    : base.hours;
  return {
    ...base,
    ...(raw.estimated === true ? { estimated: true } : {}),
    local: isPlain(raw.local) ? { ...raw.local } : {},
    outside: isPlain(raw.outside) ? { ...raw.outside } : {},
    pages,
    terms: Array.isArray(raw.terms) ? raw.terms : [],
    hours,
    files: Number.isFinite(raw.files) && raw.files >= 0 ? raw.files : 0,
    tasks: isPlain(raw.tasks) ? { ...raw.tasks } : {},
    reviews: isPlain(raw.reviews) ? { ...raw.reviews } : {},
  };
}
const touch = (d, p, fl) => { const r = (d.pages[p] ||= [0, 0, 0, 0, 0]); r[4] |= fl; return r; };
const noteName = p => String(p).split("/").at(-1).replace(/\.md$/i, "");
const keysOf = term => String(term?.[3] || "").split(" ").filter(Boolean);
const DAY_TERMS = 400, NOTE_TERMS = 40, TERM_PAGES = 12;
const RECENT_NOTES = 64, RECENT_CHARS = 262144, PAIRED_LINES = 256;
const bodyOf = s => String(s).replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "");
const noteWords = s => countWords(visibleText(bodyOf(s)));
const noteLines = s => hiddenLines(bodyOf(s).split(/\r\n|\n|\r/)).map(line => line.trim()).filter(Boolean);
function sharedEnds(a, b) {
  const most = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < most && a[start] === b[start]) start++;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return start + end;
}
function changedWords(before, after) {
  const left = new Map(), added = [], from = [], to = [], alone = [];
  for (const line of before) left.set(line, (left.get(line) || 0) + 1);
  for (const line of after) { const n = left.get(line); if (n) left.set(line, n - 1); else added.push(line); }
  const removed = before.filter(line => { const n = left.get(line); if (n) left.set(line, n - 1); return Boolean(n); });
  const free = new Set(added.keys()), pairs = removed.length <= PAIRED_LINES && added.length <= PAIRED_LINES;
  for (const line of removed) {
    let best = -1, most = 0;
    if (pairs) for (const i of free) { const same = sharedEnds(line, added[i]); if (same > most) { most = same; best = i; } }
    if (best < 0) { alone.push(line); continue; }
    free.delete(best); from.push(line); to.push(added[best]);
  }
  return lineDelta([...from, ...alone], [...to, ...[...free].map(i => added[i])]);
}
const readJson = f => readDeviceJson(f).catch(() => null);

class ChangeLog {
  constructor({ app, folder, records = () => null, clock = Date.now }) {
    Object.assign(this, {
      app, folder, records, clock, entries: [], files: new Map(), words: new Map(), ls: new Set(),
      pend: [], buf: [], loaded: 0, wt: Promise.resolve(), typed: new Map(), inputAt: 0, clickAt: 0, ownAt: 0, made: new Set(),
    });
    this.unread = new UnreadNotes(app, files => files.forEach(file => this.knowReview(file)));
  }

  fp(n) { return paths.join(this.folder, n); }
  shown(p) { return typeof p === "string" && safePath(p, "",
    { excluded: false }) && !this.app?.metadataCache?.isUserIgnored?.(p) && !inStore(p) && !isPersonalTaskPath(p, this.app);
  }
  tracks(f) { return Boolean(f?.stat && typeof f.path === "string" && !inStore(f.path) && !isPersonalTaskPath(f.path, this.app)); }
  stampOf(f) { return [Number(f.stat?.mtime) || 0, Number(f.stat?.size) || 0]; }
  within(at, ms) { const gone = this.clock() - at; return at > 0 && gone >= 0 && gone < ms; }
  acting() { return this.within(this.inputAt, INPUT_MS); }
  srcOfWrite(p) {
    return this.within(this.typed.get(p), TYPED_MS) || (this.acting() && this.app.workspace.getActiveFile?.()?.path === p)
      || this.within(this.clickAt, CLICK_MS) || this.within(this.ownAt, FOLLOW_MS)
      || this.records()?.properties?.isYours?.(p) ? LOCAL : OUTSIDE;
  }
  srcOfFile() {
    if (!this.acting()) return OUTSIDE;
    this.ownAt = this.clock();
    return LOCAL;
  }
  onOpen(f) {
    const made = f && this.pend.findLast(([, ch]) => ch[0] === "A" && ch[1] === f.path);
    if (!made || !this.within(made[2], OPENED_MS)) return;
    made[0] = LOCAL;
    this.ownAt = this.clock();
  }
  watchInput(plugin) {
    const { workspace: ws } = this.app, seen = new Set();
    const watch = doc => {
      if (!doc || seen.has(doc)) return;
      seen.add(doc);
      for (const name of ["keydown", "pointerdown", "click", "drop", "paste"]) plugin.registerDomEvent(doc, name, () => {
        this.inputAt = this.clock();
        if (["pointerdown", "click", "drop"].includes(name)) this.clickAt = this.inputAt;
      }, { capture: true, passive: true });
    };
    watch(ws.containerEl?.ownerDocument);
    ws.iterateAllLeaves?.(leaf => watch(leaf.view?.containerEl?.ownerDocument));
    plugin.registerEvent(ws.on("window-open", (_opened, win) => watch(win?.document)));
  }
  listen(fn) { this.ls.add(fn); return () => this.ls.delete(fn); }

  start(plugin) {
    return (this.ready ||= new Promise(r => this.app.workspace.onLayoutReady(() => {
      void this.begin(plugin).catch(e => { this.failure = e; }).finally(r);
    })));
  }

  async begin(plugin) {
    if (this.disposed || !plugin?.active) return;
    await fsp.mkdir(this.folder, { recursive: true });
    if (this.disposed || !plugin?.active) return;
    await this.load();
    if (this.disposed || !plugin?.active) return;
    this.started = true;
    this.reconcile();
    if (this.disposed || !plugin?.active) return;
    const { vault, workspace: ws, metadataCache: mc } = this.app;
    const on = (src, ev, fn) => plugin.registerEvent(
      src.on(ev, (...a) => {
        if (!this.disposed && plugin?.active) {
          try { fn(...a); } catch {}
        }
      }),
    );
    for (const ev of ["create", "modify", "delete", "rename"]) {
      on(vault, ev, (f, old) => this.onVault(ev, f, old));
    }
    on(mc, "changed", (f, text, c) => { if (!isUnreadable(text, c?.frontmatter)) this.onProps(f, c); });
    for (const n of ["orbit-workspace:changed", "orbit-personal:changed"]) {
      on(ws, n, () => this.onTasks());
    }
    on(ws, "editor-change", (_editor, info) => { if (info?.file?.path) this.typed.set(info.file.path, this.clock()); });
    on(ws, "file-open", f => this.onOpen(f));
    this.watchInput(plugin);
    plugin.register(onQuit(this.app, () => { this.closing = true; return this.disposed ? null : this.flush(); }));
    if (typeof window !== "undefined") plugin.registerDomEvent(window, "pagehide", () => { this.closing = true; if (!this.disposed) void this.flush(); });
    this.reviews = new Map();
    const notes = vault.getMarkdownFiles().filter(f => this.tracks(f));
    for (const f of notes) this.knowReview(f);
    this.unread.watch(notes);
    this.onTasks();
  }

  knowReview(f, properties = this.app.metadataCache.getFileCache(f)?.frontmatter) {
    const st = reviewState(properties)?.state || "";
    st ? this.reviews.set(f.path, st) : this.reviews.delete(f.path);
    return st;
  }

  async opened() {
    await this.ready;
    if (this.failure) throw this.failure;
    if (!this.started || this.disposed) throw new Error(t("The change log is closed."));
  }

  async load() {
    const raw = await readDeviceFile(this.fp("log.jsonl"));
    this.cutOff = Boolean(raw) && !raw.endsWith("\n");
    for (const line of raw.split("\n")) if (line.trim()) try {
      const v = JSON.parse(line), src = SOURCES.includes(v.source) ? v.source : v.by === "me" ? LOCAL : OUTSIDE;
      if (v?.id && v.at > 0 && v.changes?.length) this.entries.push({ id: v.id, at: v.at, source: src, changes: v.changes });
    } catch {}
    await this.forgetOld();
    this.loaded = this.entries.length;
    const fs = (await readJson(this.fp("snapshot.json")))?.files;
    if (!fs || typeof fs !== "object") return;
    for (const [p, s] of Object.entries(fs)) if (Array.isArray(s) && Number.isFinite(s[0]) && Number.isFinite(s[1])) {
      this.files.set(p, [s[0], s[1]]);
      if (Number.isSafeInteger(s[2]) && s[2] >= 0) this.words.set(p, s[2]);
    }
    this.hadSnap = true;
  }

  async forgetOld() {
    const last = this.entries.at(-1)?.at;
    if (!last) return;
    const oldest = Math.min(this.clock(), last + AWAY_MS) - KEEP_MS, kept = this.entries.filter(e => e.at >= oldest);
    if (kept.length === this.entries.length) return;
    this.entries = kept;
    try { await writeDeviceFile(this.fp("log.jsonl"), kept.map(e => `${JSON.stringify(e)}\n`).join("")); this.cutOff = false; } catch {}
  }

  writeDisk(snap = false) {
    let lines = this.buf.splice(0);
    if (snap) this.dirty = false;
    if (!lines.length && !snap) return this.wt;
    const body = snap ? JSON.stringify({ at: this.clock(), excluded: [storeRoot()], files: Object.fromEntries([...this.files].map(([p, s]) => [p,
      this.words.has(p) ? [...s, this.words.get(p)] : s])) }) : "";
    return (this.wt = this.wt.then(async () => {
      await fsp.mkdir(this.folder, { recursive: true });
      if (lines.length) await fsp.appendFile(this.fp("log.jsonl"), (this.cutOff ? "\n" : "") + lines.join(""), "utf8");
      if (lines.length) this.cutOff = false;
      lines = [];
      if (body) await writeDeviceFile(this.fp("snapshot.json"), body);
    }).catch(() => {
      this.buf = [...lines, ...this.buf];
      this.dirty = true;
      this.later();
    }));
  }
  later() { if (!this.disposed) this.qt ||= setTimeout(() => { if (!this.disposed) void this.flush(); }, 60000); }

  moveWords(fr, to) {
    if (this.words.has(fr) && fr !== to) {
      const w = this.words.get(fr);
      this.words.delete(fr);
      if (to) this.words.set(to, w);
      this.dirty = true;
    } }
  push(src, ch, at = this.clock()) {
    if (this.disposed) return;
    this.pend.push([src, ch, at]);
    if (this.closing) void this.flush();
    else this.later();
  }

  reconcile() {
    const now = new Map(), pres = new Set();
    for (const f of this.app.vault.getFiles()) { pres.add(f.path); if (this.tracks(f)) now.set(f.path, this.stampOf(f)); }
    if (!this.hadSnap) { this.files = now; void this.writeDisk(true); return; }
    const add = [], out = [], bk = new Map();
    for (const [p, s] of now) {
      const prev = this.files.get(p);
      if (!prev) add.push([p, s]);
      else if (prev[0] !== s[0] || prev[1] !== s[1]) out.push(["M", p]);
      }
    for (const [p, s] of this.files) if (!now.has(p) && !pres.has(p)) s[1] > 0 ? (bk.get(skey(s)) || bk.set(skey(s), []).get(skey(s))).push(p) : out.push(["D", p]);
    for (const [p, s] of add) {
      const fr = s[1] > 0 ? bk.get(skey(s))?.pop() : "";
      if (fr) { out.push(["R", p, fr]); this.moveWords(fr, p); } else out.push(["A", p]);
    }
    for (const ls of bk.values()) for (const p of ls) out.push(["D", p]);
    this.files = now;
    if (out.length) { this.append(OUTSIDE, this.clock(), out); void this.writeDisk(true); }
  }

  onVault(ev, f, old) {
    const p = f?.path; if (!p) return;
    const now = this.clock();
    if (ev === "delete") { this.reviews?.delete(p); if (this.files.delete(p)) this.push(this.srcOfFile(), ["D", p], now); return; }
    if (!f.stat) return;
    if (ev === "rename" && typeof old === "string") {
      const kn = this.files.delete(old), tr = this.tracks(f);
      this.moveWords(old, tr ? p : ""); if (tr) this.files.set(p, this.stampOf(f));
      if (this.reviews?.has(old)) { this.reviews.set(p, this.reviews.get(old)); this.reviews.delete(old); }
      if (this.made.delete(old)) this.made.add(p);
      if (this.typed.has(old)) { this.typed.set(p, this.typed.get(old)); this.typed.delete(old); }
      if (kn || tr) this.push(this.srcOfFile(), ["R", p, old], now);
      return;
    }
    if (!this.tracks(f)) return;
    const s = this.stampOf(f), prev = this.files.get(p);
    if (ev === "modify" && prev && prev[0] === s[0] && prev[1] === s[1]) return;
    this.files.set(p, s);
    if (ev === "create" && isMd(p)) this.made.add(p);
    if (ev === "create") this.push(isMd(p) ? OUTSIDE : this.srcOfFile(), ["A", p], now);
    else this.push(this.srcOfWrite(p), ["M", p], now);
  }

  onTasks() {
    const api = this.records(); if (!api?.ready?.()) return;
    let ls; try { ls = api.list("task"); } catch { return; }
    const now = new Map(), bef = this.tasks;
    for (const r of ls || []) if (r?.nativeKind === "task" && r.id) now.set(r.id, r.values?.status === "done" ? 1 : 0);
    this.tasks = now;
    const src = this.acting() || this.within(this.ownAt, FOLLOW_MS) ? LOCAL : OUTSIDE;
    if (bef) for (const [id, dn] of now) {
      const w = bef.get(id);
      if (w === undefined) this.push(src, ["T", id, "created"]);
      else if (!w && dn) this.push(src, ["T", id, "completed"]);
      }
  }

  onProps(f, c) {
    if (!this.reviews || !this.tracks(f) || !isMd(f.path)) return;
    const b = this.reviews.get(f.path) || "", st = this.knowReview(f, c?.frontmatter), step = STEP[st];
    const isFirstLook = this.unread.delete(f) || (this.made.delete(f.path) && step !== "requested");
    if (st === b || isFirstLook) return;
    if (step && !(step === "requested" && STEP[b] === "requested")) this.push(this.srcOfWrite(f.path), ["V", f.path, step]);
  }

  flush() {
    clearTimeout(this.qt);
    this.qt = null;
    const all = this.pend.splice(0), runs = [], joinable = new Map();
    for (const [src, change, at] of all) {
      const places = "ADR".includes(change[0]), last = runs.at(-1);
      let run = places ? (last?.src === src ? last : null) : joinable.get(src);
      if (!run) runs.push(run = { src, at, changes: [] });
      if (places) joinable.clear();
      joinable.set(src, run);
      run.at = Math.max(run.at, at);
      run.changes.push(change);
    }
    for (const run of runs) this.append(run.src, run.at, run.changes);
    return this.writeDisk(all.length > 0 || this.dirty);
  }

  append(source, at, changes) {
    const prev = this.entries.at(-1);
    const now = Math.floor(this.clock());
    const raw = Number.isFinite(at) ? Math.floor(at) : now;
    const after = prev && prev.at < now + SKEW_MS ? prev.at + 1 : 1;
    const body = { at: Math.max(raw, after), source, changes };
    const entry = {
      id: digest(`${prev?.id || ""}\n${JSON.stringify(body)}`).slice(0, 40),
      ...body,
    };
    this.entries.push(entry);
    this.buf.push(`${JSON.stringify(entry)}\n`);
    for (const fn of this.ls) try { fn(entry); } catch {}
  }

  dispose() {
    if (this.disposed) return this.wt;
    const p = this.started ? this.flush() : this.writeDisk();
    this.disposed = true; this.unread.stop(); this.ls.clear(); clearTimeout(this.qt); return p;
  }

  async read({ since = 0, limit = 2000 } = {}) {
    await this.opened(); await this.flush();
    const ls = this.entries.filter(e => e.at >= since), n = Number.isSafeInteger(limit) && limit > 0 ? limit : 2000;
    return { entries: ls.slice(-n), more: ls.length > n };
  }
}

const UNREAD = "The saved statistics cannot be read right now, so nothing is written over them. Restart Obsidian to try again.";
const LATER = "These statistics were written by a later version of Orbit in Obsidian Personal; this version leaves them as they are.";

class ChangeStats {
  constructor(log) {
    Object.assign(this, { log, file: paths.join(log.folder, "stats", "days.json"), days: new Map(), texts: new Map(), q: [], idle: [], ls: new Set(), cur: -1, ii: 0,
      revision: 0, wt: Promise.resolve() });
  }
  counted(p) { return isMd(p) && !/\.excalidraw\.md$/i.test(p || "") && this.log.shown(p); }
  day(k) { return this.days.get(k) || this.days.set(k, emptyDay(k)).get(k); }

  start() {
    return (this.starting ||= (async () => {
      await this.log.ready;
      if (this.disposed || !this.log.started || this.log.failure) return;
      const parsed = await readDeviceJson(this.file).catch(() => { this.sealed = UNREAD; return null; });
      if (this.disposed || !this.log.started || this.log.failure) return;
      if (parsed?.version > 2) this.sealed = LATER;
      if (parsed?.version === 2 && isPlain(parsed.days)) {
        for (const [k, v] of Object.entries(parsed.days)) {
          if (DAY_KEY.test(k) && isPlain(v)) {
            this.days.set(k, normalizeDay(k, v));
          }
        }
      }
      const past = this.log.entries.slice(0, this.log.loaded), counted = past.findIndex(e => e.id === parsed?.last) + 1, known = new Set(this.days.keys());
      for (const e of past.slice(counted)) if (counted || !known.has(dayKey(e.at))) this.count(e, true);
      this.cur = this.log.loaded;
      this.off = this.log.listen(() => { if (!this.disposed) this.log.closing ? void this.finish() : this.catchUp(); });
      this.idle = [...this.log.files.keys()].filter(p => this.counted(p));
      this.catchUp();
      void Promise.resolve(this.running).then(() => { for (const p of this.openNotes()) void this.remember(p); });
    })());
  }

  openNotes() { return new Set((this.log.app.workspace.getLeavesOfType?.("markdown") || []).map(leaf => leaf.view?.file?.path).filter(Boolean)); }
  keepText(path, text) {
    this.texts.delete(path);
    if (text.length > RECENT_CHARS) return;
    this.texts.set(path, noteLines(text));
    if (this.texts.size <= RECENT_NOTES) return;
    const open = this.openNotes();
    for (const p of this.texts.keys()) if (this.texts.size > RECENT_NOTES && p !== path && !open.has(p)) this.texts.delete(p);
  }
  async remember(path) {
    const waits = () => this.disposed || this.texts.has(path) || this.reading === path || this.q.some(x => x[1] === path) || this.log.pend.some(x => x[1][1] === path);
    const file = this.log.app.vault.getAbstractFileByPath(path), stamp = this.log.files.get(path);
    if (!stamp || !this.counted(path) || !file?.stat || file.stat.size > 1048576 || waits()) return;
    const text = await this.log.app.vault.cachedRead(file).catch(() => null);
    if (text !== null && this.log.files.get(path) === stamp && !waits()) this.keepText(path, text);
  }

  catchUp() {
    if (this.cur < 0 || this.disposed) return;
    while (this.cur < this.log.entries.length) this.count(this.log.entries[this.cur++]);
    if (this.sealed) this.q = [];
    if (!this.running) this.running = this.drain().catch(() => {}).finally(() => { this.running = null; this.bump(); });
  }

  count(entry, hist = false) {
    const loc = entry.source === LOCAL, key = dayKey(entry.at), hr = new Date(entry.at).getHours(), bit = loc ? 4 : 8;
    let d = null;
    const rec = () => (d ||= this.day(key)), side = () => rec()[loc ? "local" : "outside"];
    for (const [c, p, ex] of entry.changes || []) {
      if ((c === "T" && (ex === "created" || ex === "completed")) || (c === "V" && ["requested", "approved", "changes"].includes(ex))) {
        inc(rec()[c === "T" ? "tasks" : "reviews"], ex); inc(side(), "steps");
      } else if (c === "R") {
        if (this.texts.has(ex) && ex !== p) { this.texts.set(p, this.texts.get(ex)); this.texts.delete(ex); }
        const cur = this.days.get(key);
        if (cur?.pages[ex] && p && ex !== p) { this.movePage(cur, ex, p); d = cur; }
        if (!hist && (isMd(p) || isMd(ex))) this.q.push([c, p, key, entry.source]);
      } else if (!isMd(p)) { if (c === "A" && this.log.shown(p)) rec().files++; }
      else if (!this.counted(p)) { if (c === "D" && !hist) this.q.push([c, p, key, entry.source]); }
      else {
        inc(side(), "changes"); rec().hours[hr]++;
        if (c === "A") { inc(side(), "created"); touch(rec(), p, bit | 1); }
        else if (c === "D") { inc(side(), "deleted"); touch(rec(), p, bit | 2); }
        else if (hist) touch(rec(), p, bit);
        if (!hist) this.q.push([c, p, key, entry.source]);
      }
    }
    if (d) this.mark();
  }

  movePage(d, from, to) {
    const old = d.pages[from], row = touch(d, to, old[4]), was = pathKey(from), now = pathKey(to);
    for (let i = 0; i < 4; i++) row[i] += old[i];
    delete d.pages[from];
    d.terms = d.terms.map(term => {
      const keys = keysOf(term);
      if (!keys.includes(was)) return term;
      const moved = [...new Set(keys.map(k => (k === was ? now : k)))];
      return [term[0], moved.length, term[2], moved.join(" ")];
    });
  }

  addTerms(d, path, text) {
    const rest = new Map(d.terms.map(term => [term[0], term])), fresh = [];
    for (const [word, , named, key] of dayTerms([[path, termCounts(text.slice(0, 16384))]], { max: NOTE_TERMS, nameOf: noteName })) {
      const old = rest.get(word), keys = [...new Set([...keysOf(old), key])].slice(0, TERM_PAGES);
      rest.delete(word);
      fresh.push([word, keys.length, named || old?.[2] ? 1 : 0, keys.join(" ")]);
    }
    d.terms = [...fresh, ...rest.values()].sort((a, b) => b[1] - a[1] || b[2] - a[2]).slice(0, DAY_TERMS);
  }

  async drain() {
    await yieldTurn();
    for (let t0 = clk(); !this.disposed;) {
      if (this.q.length) { const next = this.q.shift(); this.reading = next[1]; await this.step(...next); this.reading = ""; }
      else if (this.ii < this.idle.length) await this.step("I", this.idle[this.ii++]);
      else { if (!this.done) { this.done = true; if (this.log.dirty) void this.log.writeDisk(true); this.bump(true); } return; }
      if (clk() - t0 > 8) { await yieldTurn(); t0 = clk(); }
    }
  }

  async step(code, path, day, source) {
    const loc = source === LOCAL, bit = loc ? 4 : 8, col = loc ? 0 : 2, ws = this.log.words;
    if (code === "D") {
      const w = ws.get(path) || 0;
      if (w && this.counted(path)) { touch(this.day(day), path, bit | 2)[col + 1] += w; this.mark(); }
      this.texts.delete(path);
      if (ws.delete(path)) this.log.dirty = true;
      return;
    }
    if (!this.counted(path) || (code === "I" && ws.has(path))) return;
    const f = this.log.app.vault.getAbstractFileByPath(path), text = f?.stat?.size <= 1048576 ? await this.log.app.vault.cachedRead(f).catch(() => null) : null;
    if (text === null || this.disposed) return;
    const bef = code === "A" ? 0 : ws.get(path), total = noteWords(text);
    ws.set(path, total); this.log.dirty = true;
    if (code === "I") return;
    const known = code === "A" ? null : this.texts.get(path), net = bef === undefined ? 0 : total - bef;
    const change = known ? changedWords(known, noteLines(text)) : { added: Math.max(0, net), removed: Math.max(0, -net), text: code === "A" ? text : "" };
    this.keepText(path, text);
    if (!change.added && !change.removed && code !== "M") return;
    const d = this.day(day), row = touch(d, path, bit);
    row[col] += change.added; row[col + 1] += change.removed;
    if (change.text.trim()) this.addTerms(d, path, change.text);
    this.mark();
  }

  mark() { this.revision++; this.dirty = true; this.bump(true); }
  bump(emit = false) {
    if (emit) this.emit = true;
    if (this.tm || this.disposed || (!this.dirty && !this.log.dirty && !(this.emit && this.ls.size))) return;
    this.tm = setTimeout(() => {
      this.tm = null;
      if (this.emit) { this.emit = false; for (const fn of this.ls) try { fn(); } catch {} }
      void this.writeDays();
      if (this.log.dirty) void this.log.writeDisk(true);
    }, 2000);
  }
  writeDays() {
    if (!this.dirty) return this.wt;
    this.dirty = false;
    if (this.sealed) return this.wt;
    const today = dayKey(this.log.clock()), before = [...this.days.keys()].sort().findLast(k => k < today), away = before ? addDays(before, 31) : today;
    const cut = addDays(away < today ? away : today, -400), days = Object.fromEntries([...this.days].filter(([k]) => k >= cut).sort());
    const text = JSON.stringify({ version: 2, last: this.log.entries[this.cur - 1]?.id, days });
    return (this.wt = this.wt.then(() => writeDeviceFile(this.file, text)).catch(() => { this.dirty = true; }));
  }
  readView({ from, to } = {}) {
    const last = DAY_KEY.test(to || "") ? to : dayKey(this.log.clock()), first = DAY_KEY.test(from || "") ? from : addDays(last, -400);
    return [...this.days.keys()].filter(k => k >= first && k <= last).sort().map(k => this.days.get(k));
    }
  totals() { let notes = 0, words = 0;
  for (const p of this.log.files.keys()) if (this.counted(p)) {
    notes++;
    words += this.log.words.get(p) || 0;
  } return {
    notes, words };
    }
  coverage() {
    const a = this.log.entries.length ? dayKey(this.log.entries[0].at) : dayKey(this.log.clock()), b = [...this.days.keys()].sort()[0] || a, from = b < a ? b : a;
    return {
      from, wordsFrom: from, ready: Boolean(this.done), note: this.sealed ? t(this.sealed) : "" };
      }
  onChange(fn) { this.ls.add(fn); return () => this.ls.delete(fn); }
  async settle() {
    await this.start();
    if (this.disposed || this.cur < 0) return;
    if (this.log.started && !this.log.disposed) await this.log.flush();
    this.catchUp();
    await this.running;
    await this.writeDays();
    }
  finish(end = false) {
    if (this.disposed) return this.wt;
    if (this.cur >= 0) { if (this.log.started && !this.log.disposed) void this.log.flush(); this.catchUp(); }
    if (end) { this.disposed = true; clearTimeout(this.tm); this.off?.(); this.ls.clear(); this.q = []; }
    return end ? this.writeDays() : Promise.resolve(this.running).then(() => Promise.all([this.writeDays(), this.log.dirty ? this.log.writeDisk(true) : null]));
  }
  dispose() { return this.finish(true); }
}

function open(plugin) {
  const root = plugin.app.vault.adapter?.getBasePath?.();
  if (!root) throw new Error(t("My activity needs a vault folder on this computer."));
  const dev = String(plugin.app.loadLocalStorage?.("orbit-personal-device") || "device").replace(/[^a-zA-Z0-9_-]/g, "") || "device";
  const log = new ChangeLog({ app: plugin.app, folder: paths.join(root, plugin.app.vault.configDir, "plugins", plugin.manifest?.id || "orbit-notify",
    "activity", dev), records: () => plugin.provider() });
  plugin.register(() => { void log.dispose(); });
  void log.start(plugin);
  return log;
}

function openStats(plugin, log) {
  const s = new ChangeStats(log);
  plugin.register(onQuit(plugin.app, () => s.finish()));
  plugin.registerEvent(plugin.app.workspace.on("file-open", file => { if (file?.path) void s.remember(file.path); }));
  plugin.register(() => void s.dispose());
  return (void s.start(), s);
}

module.exports = { ChangeLog, ChangeStats, open, openStats, safePath, LOCAL, OUTSIDE, SOURCES };
