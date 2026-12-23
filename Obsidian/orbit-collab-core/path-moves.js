"use strict";

const gitHistory = require("./git-history"), { GitHistory, gitBinary, watchHead } = gitHistory;
const { archivedPath, hiddenPath } = require("./markdown");
const { changeBus } = require("../orbit-core/runtime/change-bus");
const { OwnPlaces } = require("../orbit-core/collab/own-places");
const { storeRetry } = require("../orbit-core/storage/store-retry");
const { PageStays, SHA, inOrder, namesIn, nfc, stepOf } = require("./page-stays");

const MOVES_INDEX_SAVE_COMMITS = 500, LANDING_MS = 6e5;
const UNREAD = Object.freeze({ names: null });
const at = (app, p) => {
  const v = app?.vault;
  if (typeof p !== "string" || !p || !v?.getAbstractFileByPath) return null;
  try { return v.getAbstractFileByPath(p) || v.getAbstractFileByPath(p.normalize("NFC")) || v.getAbstractFileByPath(p.normalize("NFD")) || null; } catch { return null; }
};
const has = (app, p) => Boolean(at(app, p));
const hasRepository = async git => await gitHistory.headSignature(git.root) !== "none";
const moveOf = ({ from, to, by, pasted }) => ({ sha: by.sha, login: by.login, email: by.email, at: by.at, from, to, ...(pasted ? { inferred: true } : {}) });

class PathMoves {
  constructor({ app, actor = () => null, onChange = () => {}, git = null, index, places = new OwnPlaces() } = {}) {
    this.isOwn = p => places.has(p);
    Object.assign(this, {
      app, actor, onChange, git, places, iOpt: index, pages: new PageStays(this.isOwn), saved: null, noted: [], rds: new Set(), uns: 0, ready: false,
      unread: null, landing: null, own: "", owed: false, turn: 0, refs: [], retry: storeRetry(() => this.refresh()),
    });
  }
  watch(reader) {
    this.rds.add(reader);
    return () => this.rds.delete(reader);
  }
  async start() {
    const r = this.app?.vault?.adapter?.getBasePath?.();
    if (!this.git && typeof r === "string" && r) this.git = new GitHistory({ root: r, gitPath: await gitBinary(this.app), remember: true });
    this.listen(this.app?.vault, { rename: (f, o) => this.noteRename(o, f?.path), create: f => this.noteCreation(f?.path) });
    this.listen(this.app?.workspace, { "orbit-sync:pulling": d => this.pullBegins(d), "orbit-sync:pulled": d => this.pullEnds(d) });
    this.stopBus = changeBus(this.app).subscribe("git.head", ({ own, after }) => { if (own) this.own = after; });
    await this.restoreIndex();
    if (this.dead) return;
    if (r && this.git) this.stopW = watchHead({ root: r, app: this.app, onChange: () => this.refresh() });
    await this.refresh();
  }
  listen(source, handlers) {
    if (typeof source?.on === "function") for (const [name, handler] of Object.entries(handlers)) this.refs.push([source, source.on(name, handler)]);
  }
  pullBegins({ target } = {}) {
    if (this.dead || !this.git) return;
    this.landing = { target: SHA.test(target || "") ? target : "", at: Date.now() };
    this.hold(UNREAD);
    void this.refresh();
  }
  pullEnds({ after, unfinished } = {}) {
    if (this.dead || !this.git) return;
    if (unfinished !== true) this.landing = null;
    if (after && !this.pages.hasRead(after)) this.hold(UNREAD);
    void this.refresh();
  }
  hold(unread) {
    if (this.unread === unread) return;
    this.unread = unread;
    this.turn++;
  }
  get isWhole() { return !this.unread && (this.ready || !(this.git || typeof this.app?.vault?.adapter?.getBasePath?.() === "string")); }
  isRead(p) {
    if (p !== undefined) return !this.isUnread(names => names.has(nfc(p)));
    if (!this.isWhole) this.owed = true;
    return this.isWhole;
  }
  note(from, to) {
    const step = { from, to, login: this.actor?.() || null, at: Date.now() };
    this.noted.push(step);
    step.stay = this.pages.note(step);
    this.turn++;
    this.chg();
  }
  noteRename(f, t) {
    if (this.dead || typeof f !== "string" || typeof t !== "string" || !f || !t || f === t || (hiddenPath(f) && hiddenPath(t)) || /\.tmp$/i.test(f)) return;
    this.note(f, t);
  }
  noteCreation(p) {
    if (this.dead || typeof p !== "string" || !p || hiddenPath(p) || !this.pages.isLeft(p)) return;
    this.note("", p);
    void this.refresh();
  }
  chg() { try { this.onChange(); } catch {} }
  refresh() {
    if (this.dead || !this.git) return Promise.resolve(false);
    if (this.run) { this.ag = true; return this.run; }
    return (this.run = (async () => {
      const wasWhole = this.isWhole;
      let ch = false, failed = false;
      do {
        this.ag = false;
        try {
          failed = !this.rdy && !(this.rdy = await hasRepository(this.git) && await this.git.available());
          if (!failed) ch = await this.catchUp() || ch;
        } catch { failed = true; this.rdy = false; }
      } while (this.ag && !failed && !this.dead);
      if (this.dead) return ch;
      if (failed && this.ready) this.hold(UNREAD);
      if (failed) this.retry.schedule(); else this.retry.reset();
      if (ch || (failed && wasWhole) || (this.owed && this.isWhole)) {
        if (this.isWhole) this.owed = false;
        this.chg();
      }
      return ch;
    })().finally(() => { this.run = null; }));
  }
  async catchUp() {
    const { landing } = this, head = await this.git.head(), isNews = !(this.ready && head === this.pages.head?.sha);
    if (!head) return false;
    if (isNews && this.ready && head !== this.own) this.hold(UNREAD);
    const unread = await this.unreadAt(head, landing), settle = () => { if (!this.ag) this.hold(unread); };
    const isNew = isNews && await this.readTo(head, settle);
    if (!isNews) settle();
    const isElsewhere = await this.learnPlaces();
    return await this.settleArrivals(head) || isElsewhere || isNew;
  }
  async learnPlaces() {
    const open = this.noted.filter(step => !step.isPlaced), own = open.filter(({ to }) => this.isOwn(to)).length;
    try { await this.places.learn(open.map(({ to }) => to)); } catch { return false; }
    open.forEach(step => { step.isPlaced = true; });
    if (open.filter(({ to }) => this.isOwn(to)).length === own) return false;
    this.turn++;
    return true;
  }
  async settleArrivals(head) {
    const { pages } = this;
    this.noted = this.noted.filter(({ from, stay }) => from || (stay && !stay.came.sha));
    const open = this.noted.filter(({ from, stay, asked }) => !from && asked !== head && pages.isOnlyNoted(stay)), specsOf = ({ to }) => [...new Set([to, nfc(to)])].map(path => `${head}:${path}`);
    if (!open.length) return false;
    const found = await this.git.blobs(open.flatMap(specsOf), { check: true }).catch(() => null);
    if (!found || pages !== this.pages) return false;
    open.forEach(step => { step.asked = head; });
    const settled = open.filter(step => specsOf(step).some(spec => found.get(spec)?.present) && pages.forget(step.stay));
    this.noted = this.noted.filter(step => !settled.includes(step));
    return settled.length > 0;
  }
  async unreadAt(head, landing) {
    if (!landing || landing.target === head || Date.now() - landing.at >= LANDING_MS || this.pages.hasRead(landing.target)) return null;
    if (!landing.target) return UNREAD;
    const names = namesIn(await this.git.changes(head, landing.target));
    return names.size ? { names } : null;
  }
  async readTo(head, settle) {
    const known = this.ready ? this.pages : this.saved, old = known?.head?.sha, base = old && (old === head || await this.git.isAncestor(old, head)) ? old : null;
    const [commits, graph] = base === head ? [[], []] : await Promise.all([this.git.changes(base, head), this.git.graph?.(base, head) ?? []]);
    if (this.dead) return false;
    const pages = base ? known : new PageStays(this.isOwn), before = pages.changes;
    pages.record(commits, { head, graph: [...graph].reverse() });
    if (pages !== this.pages) for (const step of this.noted) if (!step.from || !pages.isLeft(step.from)) step.stay = pages.note(step);
    const ch = pages !== this.pages || pages.changes !== before;
    Object.assign(this, { pages, saved: null, ready: true });
    this.turn++;
    settle();
    this.uns += commits.length;
    if (!base || this.uns >= MOVES_INDEX_SAVE_COMMITS) this.saveIndex();
    for (const r of [...this.rds]) try { r.ingest({ head, git: this.git }); } catch {}
    return ch;
  }
  indexSnapshot() {
    if (this.iSt !== undefined) return this.iSt;
    if (this.iOpt !== undefined) return (this.iSt = this.iOpt);
    try {
      const { fileSnapshot } = require("../orbit-core/storage/view-snapshot"), { deviceIdOf } = require("./account-state");
      return (this.iSt = fileSnapshot(this.app, { plugin: "orbit-identity", name: "moves-index", version: 3, device: deviceIdOf(this.app), maxBytes: 33554432 }));
    } catch { return (this.iSt = null); }
  }
  async restoreIndex() {
    try {
      const model = (await this.indexSnapshot()?.read())?.model;
      if (this.dead || !model) return;
      const pages = PageStays.from(model, this.isOwn);
      for (const r of this.rds) r.restore?.(model.readers?.[r.key]);
      this.saved = pages;
    } catch {}
  }
  saveIndex() {
    const st = this.indexSnapshot();
    if (!st || !this.ready || this.dead) return false;
    try {
      const readers = {};
      for (const r of this.rds) if (r.key && typeof r.snapshot === "function") readers[r.key] = r.snapshot();
      this.sav = Promise.resolve(st.write({ ...this.pages.snapshot(), readers })).catch(() => {});
      this.uns = 0;
      return true;
    } catch { return false; }
  }
  clearIndex() { this.uns = 0; return Promise.resolve(this.indexSnapshot()?.clear?.()); }
  async current() {
    if (this.ready) await this.refresh();
    return this.isRead();
  }
  isUnread(touches) {
    const { unread } = this, isUnread = unread ? !unread.names || touches(unread.names) : !this.isWhole;
    if (isUnread) this.owed = true;
    return isUnread;
  }
  isReused(p) { return this.isUnread(names => names.has(nfc(p))) || this.pages.departures(p).length > 0; }
  whereabouts(p, { since = null, until = null, gone = null, ahead = null, writer = "", event = "", commit = "" } = {}) {
    const file = at(this.app, p), here = file && { state: "here", at: file.path || p, ends: [] }, isDated = since !== null || gone !== null;
    if (here && !isDated) return here;
    const livesAt = ({ state, at: last, places }) => { const live = state === "split" && last ? places.filter(x => !archivedPath(x, this.app)) : []; return live.length === 1 ? live[0] : last; };
    const pages = isDated ? this.pages.pagesFor(p, { since: since ?? 0, until, gone, ahead, writer, event, commit }) : [], { touches, ...told } = this.pages.whereabouts(p, x => has(this.app, x), pages.length ? pages : undefined), found = { ...told, at: livesAt(told) }, isSeen = !this.ready && !this.unread && found.state === "moved";
    if (!isSeen && this.isUnread(touches)) return { ...found, state: "unread", at: null, last: found.at };
    if (here && (!pages.length || nfc(found.at) === nfc(p))) return here;
    return { ...found, at: found.at && (at(this.app, found.at).path || found.at) };
  }
  resolve(p, { sure = false, at: then = null, ...record } = {}) {
    if (typeof p !== "string" || !p) return null;
    if (then) return this.ready ? this.pages.placeAt(p, record, then) : null;
    const found = this.whereabouts(p, record);
    return sure && found.state === "split" ? null : found.at;
  }
  history(p) {
    return this.pages.way(p).filter(m => m.from !== m.to).map(({ from, to, by }) => ({ from, to, at: by.at, login: by.login || null, sha: by.sha || null }));
  }
  names(p, record) {
    const inGit = step => (step?.sha ? { sha: step.sha, at: step.at } : null);
    const names = this.ready ? this.pages.names(p, record).map(({ path, took, next }) => ({ path, took: inGit(took), next: inGit(next) })) : [];
    return names.length ? names : [{ path: p, took: null }];
  }
  cameBack(p) { return !this.pages.isLeft(p) && this.pages.way(p).some(({ from, to }) => nfc(from) === nfc(to) || archivedPath(from, this.app)); }
  list() { return this.pages.moves().map(moveOf); }
  departures(p, { since = null } = {}) {
    return this.pages.departures(p).filter(exit => exit.to && nfc(exit.to.path) !== nfc(p) && (since === null || stepOf(exit).at >= since)).reverse()
      .map(exit => ({ ...moveOf({ from: p, to: exit.to.path, by: stepOf(exit), pasted: exit.pasted }), target: exit.to.path }));
  }
  leftFrom(p) {
    if (!this.ready) return null;
    const steps = this.pages.departures(p).map(exit => exit.by), ahead = this.pages.aheadOf(p, this.actor?.() || "");
    return { gone: steps.filter(by => by.sha).sort(inOrder).at(-1)?.sha || "", reused: steps.length > 0, ...(ahead ? { ahead } : {}) };
  }
  trail(p, record) { return this.ready ? this.pages.placesSince(p, record) : [p]; }
  isCommitted(p) { return this.ready && this.pages.isCommitted(p); }
  livesOn(p, record) { return this.ready && this.pages.livesOn(p, record); }
  wasLastPage(from, record, now) { return this.ready && this.pages.wasLastPage(from, record, now); }
  isLater(step, record) { return this.ready ? this.pages.isLater(step, record) : null; }
  dispose() {
    if (!this.dead && this.uns > 0) this.saveIndex();
    this.dead = true;
    this.retry.reset();
    this.stopW?.();
    this.stopBus?.();
    this.stopW = this.stopBus = null;
    for (const [source, ref] of this.refs.splice(0)) source.offref?.(ref);
    const st = this.iSt, p = this.sav;
    this.sav = null;
    if (st?.dispose) void (p ? p.finally(() => st.dispose()) : st.dispose());
    this.git?.dispose?.();
    Object.assign(this, { pages: new PageStays(), saved: null, noted: [] });
    this.rds.clear();
  }
}

module.exports = { PathMoves, MOVES_INDEX_SAVE_COMMITS, _p: { at, has } };
