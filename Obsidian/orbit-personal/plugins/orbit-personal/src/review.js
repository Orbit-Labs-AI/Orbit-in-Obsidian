"use strict";
// The review of pages in one person's vault. A page's review lives only in its properties (review-state.js): a step
// changes `status`, `orbit_review` and `orbit_reviewed` through Obsidian's own front matter writer, so every other
// property keeps its place and value, and the text of the page is never touched. After a step, "orbit-reviews:changed"
// fires on the workspace with the page's path.
const { TFile } = require("obsidian");
const { archivedPath } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { reviewState, waitsFor, nextSteps, STATES, WAITING, MOVES } = require("../../../core/review-state");

// How many steps this device remembers per page, and for how many pages.
const STEPS_PER_PAGE = 50, PAGES = 500;
// Thrown inside the front matter writer to leave a page unwritten.
const UNCHANGED = Symbol("unchanged");
const pad = value => String(value).padStart(2, "0");
// Today's local date, YYYY-MM-DD.
const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const titleOf = path => String(path).split("/").at(-1).replace(/\.md$/i, "");

class ReviewService {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.queues = new Map(); this.steps = new Map(); }

  // A Markdown page of the vault that Orbit reads: not among Obsidian's excluded files (markdown.js archivedPath).
  file(path) {
    const file = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile) || file.extension !== "md" || archivedPath(file.path, this.app)) throw new Error(t("This page is not available for review."));
    return file;
  }
  // A page's review as every reader gets it: `waiting` says the page waits for the person's review, `next` lists the
  // steps the person can take now (review-state.js nextSteps), `reviewed` is the date of an approval.
  row(file, info) {
    return { path: file.path, title: titleOf(file.path), state: info.state, reviewed: info.reviewed || "", updated: file.stat?.mtime || 0,
      waiting: waitsFor(info), next: nextSteps(info.state) };
  }
  // The page's review, or null when the page is not under review. Throws for a path that is no page Orbit reads.
  get(path) {
    const file = this.file(path), info = reviewState(this.app.metadataCache.getFileCache(file)?.frontmatter);
    return info ? this.row(file, info) : null;
  }
  // Every page under review in the vault (approved ones included), newest change first, from Obsidian's metadata cache.
  list() {
    const rows = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const info = reviewState(this.app.metadataCache.getFileCache(file)?.frontmatter);
      if (info && !archivedPath(file.path, this.app)) rows.push(this.row(file, info));
    }
    return rows.sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path));
  }

  // Starts a review (an agent's review.request): a page that is not under review, or approved, waits for review; a page
  // with requested changes counts as revised; a page that already waits stays as it is.
  request(path) {
    return this.apply(path, from => from === "changes-requested" ? "revised" : WAITING.includes(from) ? null : "pending");
  }
  // Reports a revision after a request for changes (an agent's review.revised). A page that already waits stays as it is.
  revised(path) {
    return this.apply(path, from => {
      if (from === "changes-requested") return "revised";
      if (WAITING.includes(from)) return null;
      throw new Error(t(from ? "This review step is not available now." : "This page is not under review."));
    });
  }
  // One step: `to` is approved, changes-requested, revised or pending (pending also starts the review of a page that is
  // not under review). `expected`, the state the caller showed, guards against a stale screen.
  transition(path, to, { expected } = {}) {
    return this.apply(path, from => {
      if (!STATES.includes(to)) throw new Error(t("This review step is not available now."));
      if (expected && from !== expected) throw new Error(t("This review changed. Review the page again before choosing."));
      if (from ? !MOVES[from].includes(to) : to !== "pending") throw new Error(t(from ? "This review step is not available now." : "This page is not under review."));
      return to;
    });
  }

  // Runs a step after the steps already queued for the same page. `decide(state)` returns the state to write, or null to
  // leave the page as it is ("" stands for a page that is not under review). Resolves with the page's review afterwards.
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
    // A page that starts to wait for review gets a new reminder on each of the person's devices (reminders.js).
    if (WAITING.includes(to) && !WAITING.includes(from)) this.plugin.reminderService?.reviewStarted?.(file.path);
    const date = today();
    let before = shown, written = null;
    try {
      await this.app.fileManager.processFrontMatter(file, frontmatter => {
        // Obsidian's cache may lag behind the file: the step is decided again from the properties being replaced.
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

  // Keeps a step in this device's memory for timeline().
  remember(path, from, to) {
    const steps = [...(this.steps.get(path) || []), { at: Date.now(), from, to }].slice(-STEPS_PER_PAGE);
    this.steps.delete(path); this.steps.set(path, steps);
    while (this.steps.size > PAGES) this.steps.delete(this.steps.keys().next().value);
  }
  // The review steps taken on this device since Obsidian started, oldest first: { at (ms), from, to }, `from` "" for a
  // page that was not under review. Nothing older is known: the vault keeps no history of review steps.
  async timeline(path) {
    const file = this.file(path);
    return (this.steps.get(file.path) || []).map(step => ({ ...step }));
  }
}

module.exports = { ReviewService };
