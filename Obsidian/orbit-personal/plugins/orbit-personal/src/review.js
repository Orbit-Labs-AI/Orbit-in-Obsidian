"use strict";
const { TFile } = require("obsidian");
const { archivedPath } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { reviewState, waitsFor, nextSteps, STATES, WAITING, MOVES } = require("../../../core/review-state");

const STEPS_PER_PAGE = 50, PAGES = 500;
const UNCHANGED = Symbol("unchanged");
const pad = value => String(value).padStart(2, "0");
const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const titleOf = path => String(path).split("/").at(-1).replace(/\.md$/i, "");

class ReviewService {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.queues = new Map(); this.steps = new Map(); }

  file(path) {
    const file = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile) || file.extension !== "md" || archivedPath(file.path, this.app)) throw new Error(t("This page is not available for review."));
    return file;
  }
  row(file, info) {
    return { path: file.path, title: titleOf(file.path), state: info.state, reviewed: info.reviewed || "", updated: file.stat?.mtime || 0,
      waiting: waitsFor(info), next: nextSteps(info.state) };
  }
  get(path) {
    const file = this.file(path), info = reviewState(this.app.metadataCache.getFileCache(file)?.frontmatter);
    return info ? this.row(file, info) : null;
  }
  list() {
    const rows = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const info = reviewState(this.app.metadataCache.getFileCache(file)?.frontmatter);
      if (info && !archivedPath(file.path, this.app)) rows.push(this.row(file, info));
    }
    return rows.sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path));
  }

  request(path) {
    return this.apply(path, from => from === "changes-requested" ? "revised" : WAITING.includes(from) ? null : "pending");
  }
  revised(path) {
    return this.apply(path, from => {
      if (from === "changes-requested") return "revised";
      if (WAITING.includes(from)) return null;
      throw new Error(t(from ? "This review step is not available now." : "This page is not under review."));
    });
  }
  transition(path, to, { expected } = {}) {
    return this.apply(path, from => {
      if (!STATES.includes(to)) throw new Error(t("This review step is not available now."));
      if (expected && from !== expected) throw new Error(t("This review changed. Review the page again before choosing."));
      if (from ? !MOVES[from].includes(to) : to !== "pending") throw new Error(t(from ? "This review step is not available now." : "This page is not under review."));
      return to;
    });
  }

  apply(path, decide) {
    const previous = this.queues.get(path) || Promise.resolve();
    const run = previous.catch(() => {}).then(() => this.step(path, decide));
    this.queues.set(path, run);
    void run.catch(() => {}).then(() => { if (this.queues.get(path) === run) this.queues.delete(path); });
    return run;
  }
  async step(path, decide) {
    const file = this.file(path), shown = this.get(file.path), from = shown?.state || "";
    const to = decide(from);
    if (!to) return shown;
    if (WAITING.includes(to) && !WAITING.includes(from)) this.plugin.reminderService?.reviewStarted?.(file.path);
    const date = today();
    let before = shown, written = null;
    try {
      await this.app.fileManager.processFrontMatter(file, frontmatter => {
        before = reviewState(frontmatter);
        const current = before?.state || "";
        written = current === from ? to : decide(current);
        if (!written) throw UNCHANGED;
        if (written === "approved") {
          delete frontmatter.status;
          frontmatter.orbit_review = "approved";
          frontmatter.orbit_reviewed = date;
        } else {
          frontmatter.status = "review";
          frontmatter.orbit_review = written;
          delete frontmatter.orbit_reviewed;
        }
      });
    } catch (error) { if (error !== UNCHANGED) throw error; }
    if (!written) return before ? this.row(file, before) : null;
    this.remember(file.path, before?.state || "", written);
    this.app.workspace.trigger("orbit-reviews:changed", file.path);
    return this.row(file, { state: written, reviewed: written === "approved" ? date : "" });
  }

  remember(path, from, to) {
    const steps = [...(this.steps.get(path) || []), { at: Date.now(), from, to }].slice(-STEPS_PER_PAGE);
    this.steps.delete(path); this.steps.set(path, steps);
    while (this.steps.size > PAGES) this.steps.delete(this.steps.keys().next().value);
  }
  async timeline(path) {
    const file = this.file(path);
    return (this.steps.get(file.path) || []).map(step => ({ ...step }));
  }
}

module.exports = { ReviewService };
