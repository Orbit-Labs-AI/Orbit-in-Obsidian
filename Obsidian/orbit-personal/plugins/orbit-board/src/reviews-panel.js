"use strict";

// The Reviews tab: OrbitBoardView methods applied by plugin.js. The pages under review (the record service's
// api.reviews.list()) in one list, grouped by state: pending review, revised, changes requested, and approved in the last
// 30 days (folded at first). A row shows the page's name with its state chip, its folder and the time of its last change;
// the steps the person can take now (Approve, Request changes) show on hover, and a click opens the page. Row 2 of the
// header chooses between the pages that wait for review (the default) and all of them.
const kit = require("../../../core/ui-kit");
const { t } = require("../../../core/i18n");
const { reviewsApi, reviewSteps, stateChip, REVIEW_STATES } = require("../../../core/trajectory");
const { friendly, errorText, openMenu, collator } = require("./ui");
const { rowList, itemRow, kindIcon, timeCell } = require("./rows");

const GROUPS = [
  ["pending", "eye", "accent"],
  ["revised", "file-check-2", "blue"],
  ["changes-requested", "pencil-line", "orange"],
  ["approved", "circle-check", "green"],
];
const RECENT = 30 * 86400000;

const reviewsPanel = {
  // The pages under review, newest change first; none while the record service is off.
  reviewRows() {
    try { return reviewsApi(this.app || this.plugin.app)?.list() || []; } catch { return []; }
  },

  // Whether the tab lists a page: only pages that wait for review while the filter says so, and the search (title and
  // path).
  reviewMatches(row, { waiting = this.opt("waiting", "reviews") !== false, query = this.state.filters.query } = {}) {
    if (waiting && !row.waiting) return false;
    const text = String(query || "").trim().toLocaleLowerCase();
    return !text || [row.title, row.path].some(value => String(value || "").toLocaleLowerCase().includes(text));
  },

  // Tab count: the pages that wait for review and match the search.
  reviewCount() {
    return this.reviewRows().filter(row => this.reviewMatches(row, { waiting: true })).length;
  },

  renderReviews() {
    const app = this.app || this.plugin.app, reviews = reviewsApi(app);
    this.reviewCards = new Map();
    if (!reviews) { kit.empty(this.board, { icon: "file-check-2", text: t("Enable Orbit Personal first.") }); return; }
    let rows = [];
    try { rows = reviews.list(); } catch (error) { kit.empty(this.board, { icon: "triangle-alert", text: errorText(error) }); return; }
    // A page opened through openReviews stays visible whatever the filter or its age.
    const focus = this.focusReview || "", now = Date.now();
    const shown = rows.filter(row => row.path === focus || this.reviewMatches(row));
    const names = collator();
    const order = this.sortFor?.("reviews") === "title" ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    if (!shown.length) {
      const text = rows.length ? (String(this.state.filters.query || "").trim() ? "No reviews match these filters." : "No pages wait for your review. Choose All to see the others.")
        : "No pages are under review. A page waits for your review when its properties hold status: review.";
      kit.empty(this.board, { icon: "file-check-2", text: t(text) });
      return;
    }
    // State | page | folder | when; the steps show over the end of the row on hover.
    const list = rowList(this.board, { cols: "20px minmax(0, 1fr) 144px 76px", compact: this.opt("density", "reviews") === "compact", className: "is-reviews" });
    list.style.setProperty("--orbit-ui-detail-col", "2 / -1");
    for (const [state, icon, tone] of GROUPS) {
      let items = shown.filter(row => row.state === state), older = 0;
      if (state === "approved") {
        const recent = items.filter(row => now - row.updated <= RECENT || row.path === focus);
        older = items.length - recent.length; items = recent;
      }
      if (!items.length) continue;
      items.sort(order);
      const group = this.tabGroup(list, { key: `reviews:${state}`, title: t(REVIEW_STATES[state].lane), icon: kindIcon(list.ownerDocument.createElement("span"), icon, "", tone), count: items.length,
        folded: state === "approved" && !items.some(row => row.path === focus), build: body => {
          this.pageRows(body, `reviews:${state}`, items, row => this.renderReviewRow(body, row, { icon, tone }), row => `review:${row.path}`);
          if (older) kit.el(body, "p", "orbit-board-group-note", t("{count} approved earlier are not shown.", { count: older }));
        } });
      group.el.dataset.group = state;
    }
    this.revealReview();
  },

  // A row: the state's icon, the page's name and state chip, folder, when; the person's steps and the menu on hover; a
  // step's result on a second line.
  renderReviewRow(body, row, { icon, tone } = {}) {
    const app = this.app || this.plugin.app, key = `review:${row.path}`;
    const node = itemRow(body, { focusKey: key, className: "orbit-board-review", onOpen: () => { void this.plugin.run("Open document", () => this.plugin.openNote(row.path), null, this); } });
    node.dataset.path = row.path; node.dataset.state = row.state;
    this.reviewCards.set(row.path, node);
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), icon, t(REVIEW_STATES[row.state]?.label || "Unknown"), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", friendly(row.title)).title = row.path;
    stateChip(kit.el(title, "span", "orbit-board-marks"), row.state);
    const folder = row.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(part => friendly(part)).join(" › ");
    const where = kit.cell(node, "mod-meta orbit-board-cell is-folder", folder);
    where.title = row.path;
    timeCell(node, row.updated);
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    if (row.next?.length) reviewSteps(actions, row, { app, focusKey: key, report: (text, result) => this.reviewReport(row.path, text, result), onDone: to => this.reviewMoved(row.path, to) });
    // The menu opens straight from the click: a run's closing refresh would redraw the row and close it.
    const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(this.plugin, this.reviewMenu(row), event, more, this) });
    more.dataset.focusKey = `${key}-more`; more.setAttribute("aria-haspopup", "menu");
    node.addEventListener("contextmenu", event => { event.preventDefault(); openMenu(this.plugin, this.reviewMenu(row), event, node, this); });
    this.renderReviewNote(row.path, node);
    return node;
  },

  reviewMenu(row) {
    return [
      { title: "Open document", icon: "file-text", action: () => this.plugin.openNote(row.path) },
      { title: "Copy link", icon: "link", action: async () => {
        if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
        await globalThis.navigator.clipboard.writeText(this.plugin.reviewLink(row.path));
        this.reviewReport(row.path, t("Copied"), "success");
      } },
    ];
  },

  // The moved row flashes in its new group and keeps keyboard focus. The metadata cache may report the new state a
  // moment after the step, so the flash waits for a render that shows it.
  reviewMoved(path, to) {
    this.flashReview = { path, state: to, until: Date.now() + 5000 };
    if (to === "approved") this.setFolded("reviews:approved", false, "reviews");
    const document = this.contentEl.ownerDocument, active = document.activeElement;
    if (!active || active === document.body || this.board.contains(active)) this.pendingFocusKey = `review:${path}`;
    this.refreshSafely?.(true);
  },

  // Results of explicit row actions stay under the row: errors until the next action, confirmations for a few seconds.
  reviewReport(path, text, tone) {
    this.reviewNotes ||= new Map();
    clearTimeout(this.reviewNotes.get(path)?.timer);
    if (!text) this.reviewNotes.delete(path);
    else {
      const entry = { text, tone };
      if (tone !== "error") entry.timer = setTimeout(() => { if (this.reviewNotes.get(path) === entry) { this.reviewNotes.delete(path); this.renderReviewNote(path); } }, 4000);
      this.reviewNotes.set(path, entry);
    }
    this.renderReviewNote(path);
  },

  renderReviewNote(path, node = this.reviewCards?.get(path)) {
    if (!node) return;
    this.reviewNoteNodes ||= new WeakMap();
    this.reviewNoteNodes.get(node)?.remove();
    const note = this.reviewNotes?.get(path);
    if (!note) return;
    const line = kit.cell(node, `mod-detail orbit-board-cell is-note${note.tone === "error" ? " is-error" : ""}`, note.text);
    line.dataset.tone = note.tone;
    line.setAttribute("role", note.tone === "error" ? "alert" : "status");
    this.reviewNoteNodes.set(node, line);
  },

  // After a render: flash a row that just moved; scroll to and focus the page openReviews asked for.
  revealReview() {
    const flash = this.flashReview, focus = this.focusReview, view = this.contentEl.ownerDocument.defaultView;
    this.focusReview = "";
    if (flash && Date.now() > flash.until) this.flashReview = null;
    const moved = flash && this.reviewCards.get(flash.path);
    if (moved && moved.dataset.state === flash.state) { this.flashReview = null; this.flashCard(moved); }
    const node = focus && this.reviewCards.get(focus);
    if (!node) return;
    this.flashCard(node);
    // After renderData restores the scroll position.
    view?.requestAnimationFrame?.(() => { if (node.isConnected) { node.scrollIntoView?.({ block: "nearest" }); node.focus?.({ preventScroll: true }); } });
  },

  flashCard(node) {
    node.classList.add("is-flash");
    setTimeout(() => node.classList.remove("is-flash"), 1800);
  },
};

module.exports = { reviewsPanel };
