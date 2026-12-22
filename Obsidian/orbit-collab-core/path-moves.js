"use strict";

const { GitHistory, gitBinary, watchHead } = require("./git-history");
const { hiddenPath } = require("./markdown");
const { PageStays, nfc, stepOf } = require("./page-stays");

const MOVES_INDEX_SAVE_COMMITS = 500;
const at = (app, p) => {
  const v = app?.vault;
  if (typeof p !== "string" || !p || !v?.getAbstractFileByPath) return null;
  try { return v.getAbstractFileByPath(p) || v.getAbstractFileByPath(p.normalize("NFC")) || v.getAbstractFileByPath(p.normalize("NFD")) || null; } catch { return null; }
};
const has = (app, p) => Boolean(at(app, p));
const moveOf = ({ from, to, by, pasted }) => ({ sha: by.sha, login: by.login, email: by.email, at: by.at, from, to, ...(pasted ? { inferred: true } : {}) });

class PathMoves {
  constructor({ app, actor = () => null, onChange = () => {}, git = null, index } = {}) {
    Object.assign(this, { app, actor, onChange, git, iOpt: index, pages: new PageStays(), saved: null, noted: [], rds: new Set(), uns: 0, ready: false });
  }
  watch(reader) {
    this.rds.add(reader);
    return () => this.rds.delete(reader);
  }
  async start() {
    const r = this.app?.vault?.adapter?.getBasePath?.();
    if (!this.git && typeof r === "string" && r) this.git = new GitHistory({ root: r, gitPath: await gitBinary(this.app), remember: true });
    if (typeof this.app?.vault?.on === "function") {
      this.refs = [
        this.app.vault.on("rename", (f, o) => this.noteRename(o, f?.path)),
        this.app.vault.on("create", f => this.noteCreation(f?.path)),
      ];
    }
    await this.restoreIndex();
    if (this.dead) return;
    if (r && this.git) this.stopW = watchHead({ root: r, app: this.app, onChange: () => this.refresh() });
    await this.refresh();
  }
  note(from, to) {
    const step = { from, to, login: this.actor?.() || null, at: Date.now() };
    this.noted.push(step);
    this.pages.note(step);
    this.chg();
  }
  noteRename(f, t) {
    if (this.dead || typeof f !== "string" || typeof t !== "string" || !f || !t || f === t || (hiddenPath(f) && hiddenPath(t)) || /\.tmp$/i.test(f)) return;
    this.note(f, t);
  }
  noteCreation(p) {
    if (this.dead || typeof p !== "string" || !p || hiddenPath(p) || !this.pages.isLeft(p)) return;
    this.note("", p);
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
          if (h && !(this.ready && h === this.pages.head?.sha)) ch = await this.readTo(h) || ch;
        } catch { this.rdy = false; break; }
      } while (this.ag && !this.dead);
      if (ch && !this.dead) this.chg();
      return ch;
    })().finally(() => { this.run = null; }));
  }
  async readTo(head) {
    const known = this.ready ? this.pages : this.saved, old = known?.head?.sha, base = old && (old === head || await this.git.isAncestor(old, head)) ? old : null;
    const [commits, graph] = base === head ? [[], []] : await Promise.all([this.git.changes(base, head), this.git.graph?.(base, head) ?? []]);
    if (this.dead) return false;
    const pages = base ? known : new PageStays(), before = pages.changes;
    pages.record(commits, { head, graph: [...graph].reverse() });
    if (pages !== this.pages) for (const step of this.noted) if (!step.from || !pages.isLeft(step.from)) pages.note(step);
    const ch = pages !== this.pages || pages.changes !== before;
    Object.assign(this, { pages, saved: null, ready: true });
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
      const pages = PageStays.from(model);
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
    return this.ready && this.rdy === true;
  }
  way(p, { since = null } = {}) { return this.pages.whereabouts(p, x => has(this.app, x), since); }
  resolve(p, { since = null, sure = false } = {}) {
    if (typeof p !== "string" || !p) return null;
    const here = at(this.app, p), way = here ? null : this.way(p, { since }), place = here ? p : sure && !way.sure ? null : way.at;
    return place && ((here || at(this.app, place)).path || place);
  }
  isUnclear(p) { return !has(this.app, p) && this.way(p).unclear; }
  history(p) {
    return this.pages.way(p).filter(m => m.from !== m.to).map(({ from, to, by }) => ({ from, to, at: by.at, login: by.login || null, sha: by.sha || null }));
  }
  list() { return this.pages.moves().map(moveOf); }
  departures(p, { since = null } = {}) {
    return this.pages.departures(p).filter(exit => exit.to && nfc(exit.to.path) !== nfc(p) && (since === null || stepOf(exit).at >= since)).reverse()
      .map(exit => ({ ...moveOf({ from: p, to: exit.to.path, by: stepOf(exit), pasted: exit.pasted }), target: exit.to.path }));
  }
  leftFrom(p) {
    if (!this.ready) return null;
    const away = this.pages.departures(p);
    return { gone: away.findLast(exit => exit.by.sha)?.by.sha || "", reused: away.length > 0 };
  }
  trail(p, record) { return this.ready ? this.pages.placesSince(p, record) : [p]; }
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
    Object.assign(this, { pages: new PageStays(), saved: null, noted: [] });
    this.rds.clear();
  }
}

module.exports = { PathMoves, MOVES_INDEX_SAVE_COMMITS, _p: { at, has } };
