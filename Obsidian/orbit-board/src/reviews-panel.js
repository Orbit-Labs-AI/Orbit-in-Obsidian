"use strict";

// Reviews tab ("审阅", round Feature 12): OrbitBoardView methods applied by plugin.js. Agent pages under review in one
// list, grouped by state (pending, changes requested, revised, and approved in the last 30 days, which starts folded),
// one row per page: its state, name and round, folder, reviewers and the time of its last change, with the steps the
// reader may take now on hover. Every step goes through Identity's api.reviews.transition() with the state the row
// displayed, and its result appears under the row.
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { MOVES, VERDICTS, waitsFor } = require("../../orbit-collab-core/review-state");
const { openTrajectory, reviewsApi, reviewSteps, performStep, doneText, REVIEW_STATES } = require("../../orbit-collab-core/trajectory");
const { friendly, errorText, openMenu, commentsApi, collator } = require("./ui");
const { itemRow, kindIcon, timeCell, syncPanelGroups } = require("./rows");

const GROUPS = [
  ["pending", "eye", "accent"],
  ["changes-requested", "pencil-line", "orange"],
  ["revised", "file-check-2", "blue"],
  ["approved", "circle-check", "green"],
];
const RECENT = 30 * 86400000;
// The member filter's "All I am involved in": pages the reader reviews or wrote, in any state.
const INVOLVED = "@involved";

// Waiting for the reader, like their reminders: pending or revised pages they review, requested changes on pages they wrote.
function waitingFor(row, actor) {
  return waitsFor(row, actor, row.requester || "");
}
// Why a page cannot take a step: the step does not exist from its state, or the reader may not take it.
function refusal(row, to) {
  if (!to || row.state === to) return "";
  if (!MOVES[row.state]?.includes(to)) {
    return to === "revised" ? "Only pages with requested changes can be marked as revised."
      : to === "pending" ? "Only approved pages can be reopened for review." : "Reopen the review before changing an approved page.";
  }
  return VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page.";
}

const reviewsPanel = {
  // Member filter: "Related to me" lists the pages waiting for the reader (the tab count's rule), "All I am involved in"
  // and a member avatar the pages that member reviews or wrote; search: title and path.
  reviewMatches(row, snapshot, member = this.state.filters.assignee, query = this.state.filters.query) {
    const who = member === "@me" || member === INVOLVED ? snapshot.actor : member;
    if (member === "@me" && !waitingFor(row, who)) return false;
    if (member && member !== "@me" && (!who || ![...row.reviewers, ...row.authors].includes(who))) return false;
    const text = String(query || "").trim().toLocaleLowerCase();
    return !text || [row.title, row.path].some(value => String(value || "").toLocaleLowerCase().includes(text));
  },

  // Whether a member filter lists a page (openReviews keeps "Related to me" when it does, else switches to All).
  reviewListed(path, member) {
    let rows = [];
    try { rows = reviewsApi(this.app || this.plugin.app)?.list() || []; } catch { return false; }
    const row = rows.find(item => item.path === path);
    return Boolean(row) && this.reviewMatches(row, this.plugin.snapshot(), member, "");
  },

  // Tab count: reviews waiting for the reader that match the search.
  reviewCount(snapshot) {
    const reviews = reviewsApi(this.app || this.plugin.app);
    return (reviews?.list() || []).filter(row => waitingFor(row, snapshot.actor) && this.reviewMatches(row, snapshot, "")).length;
  },

  renderReviews(snapshot) {
    const app = this.app || this.plugin.app, reviews = reviewsApi(app), compact = this.opt("density", "reviews") === "compact", lang = language();
    const fail = (icon, text) => syncPanelGroups(this, { mode: "reviews", cols: "20px minmax(0, 1fr) 144px 64px 76px", compact, className: "is-reviews", detailCol: "2 / -1", groups: [], empty: { icon, text } });
    this.reviewCards = new Map();
    if (!reviews) { fail("file-check-2", t("Update and enable Orbit Identity first.")); return; }
    let rows = [];
    try { rows = reviews.list(); } catch (error) { fail("triangle-alert", errorText(error)); return; }
    // A page opened through openReviews stays visible whatever the filters or its age.
    const focus = this.focusReview || "", now = Date.now();
    const shown = rows.filter(row => row.path === focus || this.reviewMatches(row, snapshot)), filtered = shown.length < rows.length;
    const names = collator();
    const order = this.sortFor?.("reviews") === "title" ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    if (!shown.length) {
      fail("file-check-2", t(filtered ? "No reviews match these filters." : "No pages are waiting for review. Agent pages that name reviewers in orbit_reviewers appear here."));
      return;
    }
    const comments = this.reviewComments(app), listDoc = this.board.ownerDocument;
    const memberLabels = new Map((snapshot.members || []).map(m => [m.id, m.values?.label || ""]));
    // State | page and round | folder | reviewers | when; the steps show on hover.
    const groupSpecs = GROUPS.flatMap(([state, icon, tone]) => {
      let items = shown.filter(row => row.state === state), older = 0;
      if (state === "approved") {
        const recent = items.filter(row => now - row.updated <= RECENT || row.path === focus);
        older = items.length - recent.length; items = recent;
      }
      if (!items.length) return [];
      const label = REVIEW_STATES[state].lane;
      return [{
        key: `reviews:${state}`,
        pageKey: `reviews:${state}`,
        datasetGroup: state,
        title: t(label),
        icon: kindIcon(listDoc.createElement("span"), icon, "", tone),
        iconKey: `review:${icon}:${tone}`,
        count: items.length,
        folded: state === "approved" && !items.some(row => row.path === focus),
        items: () => [...items].sort(order),
        rowKey: row => `review:${row.path}`,
        rowSig: row => {
          const note = this.reviewNotes?.get(row.path);
          return JSON.stringify([
            row.path, row.state, row.title, row.round, row.updated, row.next,
            row.reviewers, (row.reviewers || []).map(id => memberLabels.get(id) || ""),
            row.decisionId, comments.get(row.path) || 0,
            note?.text || "", note?.tone || "", compact, lang,
          ]);
        },
        renderRow: (body, row) => this.renderReviewRow(body, row, { icon, tone, comments: comments.get(row.path) || 0 }),
        tail: older ? body => kit.el(body, "p", "orbit-board-group-note", t("{count} approved earlier are not shown.", { count: older })) : null,
        tailSig: older ? `${older}:${lang}` : "",
      }];
    });
    const listState = syncPanelGroups(this, {
      mode: "reviews", cols: "20px minmax(0, 1fr) 144px 64px 76px", compact, className: "is-reviews", detailCol: "2 / -1",
      groups: groupSpecs,
    });
    for (const entry of listState.groups.values()) {
      for (const node of entry.rows.values()) if (node.dataset.path) this.reviewCards.set(node.dataset.path, node);
    }
    this.revealReview();
  },

  // Comments in the page's document threads, by path; counts are optional.
  reviewComments(app) {
    const counts = new Map(), comments = commentsApi(app);
    if (typeof comments?.topics !== "function") return counts;
    try {
      for (const topic of comments.topics({}) || []) {
        if ((topic.topicKind || topic.kind) !== "document" || !topic.path) continue;
        counts.set(topic.path, (counts.get(topic.path) || 0) + (Number(topic.commentCount) || 0));
      }
    } catch { /* A failing comment provider only hides the counts. */ }
    return counts;
  },

  // A row: state, page name (round and comments as marks), folder, reviewers, when; the reader's steps, the trajectory
  // and the menu on hover; a step's result on a second line.
  renderReviewRow(body, row, { icon, tone, comments = 0 } = {}) {
    const app = this.app || this.plugin.app, key = `review:${row.path}`, snapshot = this.plugin.snapshot();
    const node = itemRow(body, { focusKey: key, className: "orbit-board-review", onOpen: () => { void this.plugin.run("Open document", () => this.plugin.openNote(row.path), null, this); } });
    node.dataset.path = row.path; node.dataset.state = row.state;
    this.reviewCards.set(row.path, node);
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), icon, t(REVIEW_STATES[row.state]?.label || "Unknown"), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", friendly(row.title)).title = row.path;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (row.round > 1) kit.el(marks, "span", "orbit-board-mark", t("Round {n}", { n: row.round }));
    if (comments) {
      const count = kit.el(marks, "span", "orbit-board-mark");
      kindIcon(count, "message-square"); kit.el(count, "span", "", String(comments));
      count.setAttribute("aria-label", t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }));
    }
    const folder = row.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(part => friendly(part)).join(" › ");
    const where = kit.cell(node, "mod-meta orbit-board-cell is-folder", folder);
    where.title = row.path;
    const people = kit.cell(node, "mod-icon orbit-board-cell is-people");
    this.renderPeople(people, row.reviewers || [], snapshot, { max: 3 });
    people.setAttribute("aria-label", t("{field}: {value}", { field: t("Reviewers"), value: (row.reviewers || []).map(login => `@${login}`).join(", ") || "—" }));
    timeCell(node, row.updated);
    // Reopening an approved page lives in the menu; every other available step is a button.
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const steps = row.next.filter(to => to !== "pending");
    if (steps.length) reviewSteps(actions, row, { app, steps, focusKey: key, report: (text, result) => this.reviewReport(row.path, text, result), onDone: to => this.reviewMoved(row.path, to) });
    kit.iconButton(actions, { icon: "git-graph", label: t("Review trajectory"), size: "small", onClick: () => { void this.plugin.run("Review trajectory", () => openTrajectory(app, row.path), null, this); } }).dataset.focusKey = `${key}-trajectory`;
    // The menu opens straight from the click: a run's closing refresh would redraw the row and close it.
    const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(this.plugin, this.reviewMenu(row), event, more, this) });
    more.dataset.focusKey = `${key}-more`; more.setAttribute("aria-haspopup", "menu");
    node.addEventListener("contextmenu", event => { event.preventDefault(); openMenu(this.plugin, this.reviewMenu(row), event, node, this); });
    this.renderReviewNote(row.path, node);
    return node;
  },

  reviewMenu(row) {
    const app = this.app || this.plugin.app;
    return [
      { title: "Open document", icon: "file-text", action: () => this.plugin.openNote(row.path) },
      ...(row.decisionId ? [{ title: "Open review decision", icon: "vote", action: () => this.plugin.openDecision(row.decisionId) }] : []),
      { title: "Copy link", icon: "link", action: async () => {
        if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
        await globalThis.navigator.clipboard.writeText(this.plugin.reviewLink(row.path));
        this.reviewReport(row.path, t("Copied"), "success");
      } },
      ...(row.next.includes("pending") ? ["separator", { title: "Reopen review", icon: "rotate-ccw", action: () => this.reviewStep(row, "pending") }] : []),
      "separator",
      { title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, row.path) },
    ];
  },

  // A step from the menu; the row's buttons use reviewSteps with the same reporting.
  async reviewStep(row, to) {
    this.reviewReport(row.path, "", "");
    const refused = row.next.includes(to) ? "" : refusal(row, to);
    if (refused) { this.reviewReport(row.path, t(refused), "error"); return; }
    try {
      await performStep(this.app || this.plugin.app, row, to);
      this.reviewReport(row.path, doneText(to), "success");
      this.reviewMoved(row.path, to);
    } catch (error) { this.reviewReport(row.path, errorText(error), "error"); }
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

module.exports = { reviewsPanel, waitingFor, refusal, INVOLVED };
