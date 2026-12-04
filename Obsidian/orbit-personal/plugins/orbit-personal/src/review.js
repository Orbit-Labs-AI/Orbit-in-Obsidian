"use strict";
const { TFile } = require("obsidian");
const { archivedPath } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { reviewState, waitsFor, nextSteps, STATES, WAITING, MOVES } = require("../../../core/review-state");

const STEPS_PER_PAGE = 50, PAGES = 500, UNCHANGED = Symbol("unchanged");
const pad = v => String(v).padStart(2, "0");
const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const titleOf = p => String(p).split("/").at(-1).replace(/\.md$/i, "");

class ReviewService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, queues: new Map(), steps: new Map(), index: new Map(), indexed: false, rev: 0, refs: [], disposed: false });
  }
  start() {
    if (this.indexed || this.disposed) return;
    this.rebuildIndex();
    const { vault, metadataCache } = this.app;
    const onRef = ref => { if (ref) { this.refs.push(ref); this.plugin.registerEvent?.(ref); } };
    if (typeof metadataCache?.on === "function") onRef(metadataCache.on("changed", (file, _data, cache) => this.updateFile(file, cache?.frontmatter)));
    if (typeof vault?.on === "function") {
      onRef(vault.on("delete", file => this.dropPath(file?.path)));
      onRef(vault.on("rename", (file, oldPath) => { this.dropPath(oldPath); if (file instanceof TFile) this.updateFile(file,
        this.app.metadataCache?.getFileCache?.(file)?.frontmatter); }));
    }
  }
  rebuildIndex() {
    this.index.clear();
    for (const file of this.app.vault?.getMarkdownFiles?.() || []) {
      const info = reviewState(this.app.metadataCache?.getFileCache?.(file)?.frontmatter);
      if (info && !archivedPath(file.path, this.app)) this.index.set(file.path, this.row(file, info));
    }
    this.indexed = true;
    this.rev++;
  }
  updateFile(file, fm) {
    if (this.disposed || !(file instanceof TFile) || file.extension !== "md") return;
    const prev = this.index.get(file.path);
    const info = archivedPath(file.path, this.app) ? null : reviewState(fm);
    const next = info ? this.row(file, info) : null;
    const same = (!prev && !next) || (prev && next && prev.state === next.state && prev.reviewed === next.reviewed && prev.updated === next.updated);
    if (same) return;
    if (next) this.index.set(file.path, next); else this.index.delete(file.path);
    this.rev++;
    this.app.workspace?.trigger?.("orbit-reviews:changed", file.path);
  }
  dropPath(p) {
    if (this.disposed || !p || !this.index.delete(p)) return;
    this.rev++;
    this.app.workspace?.trigger?.("orbit-reviews:changed", p);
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
    const f = this.file(p), info = reviewState(this.app.metadataCache.getFileCache(f)?.frontmatter);
    return info ? this.row(f, info) : null;
  }
  list() {
    if (!this.indexed) this.rebuildIndex();
    return [...this.index.values()].sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path));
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
    const file = this.file(p), shown = this.get(file.path), from = shown?.state || "", to = decide(from);
    if (!to) return shown;
    const date = today();
    let before = shown, written = null;
    try {
      await this.app.fileManager.processFrontMatter(file, fm => {
        before = reviewState(fm);
        const cur = before?.state || "";
        written = cur === from ? to : decide(cur);
        if (!written) throw UNCHANGED;
        if (written === "approved") { delete fm.status; fm.orbit_review = "approved"; fm.orbit_reviewed = date; }
        else { fm.status = "review"; fm.orbit_review = written; delete fm.orbit_reviewed; }
      });
    } catch (error) { if (error !== UNCHANGED) throw error; }
    if (!written) return before ? this.row(file, before) : null;
    const beforeState = before?.state || "";
    if (WAITING.includes(written) && !WAITING.includes(beforeState)) this.plugin.reminderService?.reviewStarted?.(file.path);
    const nextRow = this.row(file, { state: written, reviewed: written === "approved" ? date : "" });
    this.index.set(file.path, nextRow);
    this.rev++;
    this.remember(file.path, beforeState, written);
    this.app.workspace.trigger("orbit-reviews:changed", file.path);
    return nextRow;
  }
  remember(p, from, to) {
    const steps = [...(this.steps.get(p) || []), { at: Date.now(), from, to }].slice(-STEPS_PER_PAGE);
    this.steps.delete(p); this.steps.set(p, steps);
    while (this.steps.size > PAGES) this.steps.delete(this.steps.keys().next().value);
  }
  async timeline(p) { return (this.steps.get(this.file(p).path) || []).map(s => ({ ...s })); }
  dispose() { this.disposed = true; this.index.clear(); this.steps.clear(); }
}
module.exports = { ReviewService };
