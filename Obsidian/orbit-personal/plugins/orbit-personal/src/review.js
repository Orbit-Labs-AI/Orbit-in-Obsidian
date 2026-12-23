"use strict";
const { TFile } = require("obsidian");
const { archivedPath } = require("../../../../orbit-core/markdown/markdown");
const { rewriteProperties } = require("../../../../orbit-core/storage/open-editor");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { reviewState, isUnreadable, waitsFor, nextSteps, STATES, WAITING, MOVES } = require("../../../core/review-state");
const { UnreadNotes } = require("../../../core/unread-notes");

const STEPS_PER_PAGE = 50, PAGES = 500, UNCHANGED = new Error("unchanged");
const pad = v => String(v).padStart(2, "0");
const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const titleOf = p => String(p).split("/").at(-1).replace(/\.md$/i, "");

class ReviewService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, queues: new Map(), steps: new Map(), index: new Map(), started: false, asked: false, rev: 0, refs: [], disposed: false });
    this.unread = new UnreadNotes(plugin.app, files => this.take(files));
  }
  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    this.rebuildIndex();
    if (this.asked) this.tell();
    const { vault, metadataCache } = this.app;
    const onRef = ref => { if (ref) { this.refs.push(ref); this.plugin.registerEvent?.(ref); } };
    if (typeof metadataCache?.on === "function") onRef(metadataCache.on("changed", (file, text, cache) => { if (!isUnreadable(text, cache?.frontmatter)) this.updateFile(file, cache?.frontmatter); }));
    if (typeof vault?.on === "function") {
      onRef(vault.on("delete", file => { this.steps.delete(file?.path); this.dropPath(file?.path); }));
      onRef(vault.on("rename", (file, oldPath) => {
        const steps = this.steps.get(oldPath);
        if (steps) { this.steps.delete(oldPath); this.steps.set(file.path, steps); }
        this.dropPath(oldPath);
        if (file instanceof TFile) this.updateFile(file, this.propertiesOf(file));
      }));
    }
  }
  propertiesOf(file) { return this.app.metadataCache?.getFileCache?.(file)?.frontmatter; }
  notes() { return this.app.vault?.getMarkdownFiles?.() || []; }
  readIndex() {
    const index = new Map();
    for (const file of this.notes()) {
      const info = reviewState(this.propertiesOf(file));
      if (info && !archivedPath(file.path, this.app)) index.set(file.path, this.row(file, info));
    }
    return index;
  }
  rebuildIndex() {
    this.index = this.readIndex();
    this.rev++;
    this.unread.watch(this.notes());
  }
  take(files) {
    if (files.filter(file => this.put(file, this.propertiesOf(file))).length) this.tell();
  }
  tell(path) {
    this.rev++;
    this.app.workspace?.trigger?.("orbit-reviews:changed", path);
  }
  updateFile(file, fm) { if (this.put(file, fm)) this.tell(file.path); }
  put(file, fm) {
    if (this.disposed || !(file instanceof TFile) || file.extension !== "md") return false;
    const prev = this.index.get(file.path);
    const info = archivedPath(file.path, this.app) ? null : reviewState(fm);
    const next = info ? this.row(file, info) : null;
    const same = (!prev && !next) || (prev && next && prev.state === next.state && prev.reviewed === next.reviewed && prev.updated === next.updated);
    if (same) return false;
    if (next) this.index.set(file.path, next); else this.index.delete(file.path);
    return true;
  }
  dropPath(p) {
    if (!this.disposed && p && this.index.delete(p)) this.tell(p);
  }
  revision() { return this.rev; }
  file(p) {
    const f = typeof p === "string" ? this.app.vault.getAbstractFileByPath(p) : null;
    if (!(f instanceof TFile) || f.extension !== "md" || archivedPath(f.path, this.app)) throw new Error(t("This page is not available for review."));
    return f;
  }
  row(file, info) {
    return Object.freeze({ path: file.path, title: titleOf(file.path), state: info.state, reviewed: info.reviewed || "", updated: file.stat?.mtime
      || 0, waiting: waitsFor(info), next: nextSteps(info.state) });
  }
  get(p) {
    const f = this.file(p), cache = this.app.metadataCache.getFileCache(f), info = reviewState(cache?.frontmatter);
    if (!cache && this.index.has(f.path)) return this.index.get(f.path);
    if (!cache) throw new Error(t("Obsidian is still reading this page. Try again in a moment."));
    return info ? this.row(f, info) : null;
  }
  list() {
    this.asked ||= !this.started;
    return [...(this.started ? this.index : this.readIndex()).values()].sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path));
  }
  request(p) { return this.apply(p, from => from === "changes-requested" ? "revised" : WAITING.includes(from) ? null : "pending"); }
  revised(p) {
    return this.apply(p, from => {
      if (from === "changes-requested") return "revised";
      if (WAITING.includes(from)) return null;
      throw new Error(t(from ? "This review step is not available now." : "This page is not under review."));
    });
  }
  transition(p, to, { expected } = {}) {
    return this.apply(p, from => {
      if (!STATES.includes(to)) throw new Error(t("This review step is not available now."));
      if (expected && from !== expected) throw new Error(t("This review changed. Review the page again before choosing."));
      if (from ? !MOVES[from].includes(to) : to !== "pending") throw new Error(t(from ? "This review step is not available now." : "This page is not under review."));
      return to;
    });
  }
  apply(p, decide) {
    const prev = this.queues.get(p) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => this.step(p, decide));
    this.queues.set(p, run);
    void run.catch(() => {}).then(() => { if (this.queues.get(p) === run) this.queues.delete(p); });
    return run;
  }
  async step(p, decide) {
    const file = this.file(p), date = today();
    let before = null, written = null;
    try {
      await rewriteProperties(this.app, file, fm => {
        before = reviewState(fm);
        written = decide(before?.state || "");
        if (!written) throw UNCHANGED;
        if (written === "approved") { delete fm.status; fm.orbit_review = "approved"; fm.orbit_reviewed = date; }
        else { fm.status = "review"; fm.orbit_review = written; delete fm.orbit_reviewed; }
      });
    } catch (error) {
      if (error?.name === "YAMLParseError") throw new Error(t("The properties of this page cannot be read, so nothing was changed. Repair them, then try again."));
      if (error !== UNCHANGED) throw error;
    }
    if (!written) return before ? this.row(file, before) : null;
    const beforeState = before?.state || "";
    if (WAITING.includes(written) && !WAITING.includes(beforeState)) this.plugin.reminderService?.reviewStarted?.(file.path);
    const nextRow = this.row(file, { state: written, reviewed: written === "approved" ? date : "" });
    this.index.set(file.path, nextRow);
    this.remember(file.path, beforeState, written);
    this.tell(file.path);
    return nextRow;
  }
  remember(p, from, to) {
    const steps = [...(this.steps.get(p) || []), { at: Date.now(), from, to }].slice(-STEPS_PER_PAGE);
    this.steps.delete(p); this.steps.set(p, steps);
    while (this.steps.size > PAGES) this.steps.delete(this.steps.keys().next().value);
  }
  async timeline(p) { return (this.steps.get(this.file(p).path) || []).map(s => ({ ...s })); }
  dispose() { this.disposed = true; this.unread.stop(); this.index.clear(); this.steps.clear(); }
}
module.exports = { ReviewService };
