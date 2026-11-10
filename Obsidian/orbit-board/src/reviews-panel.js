"use strict";

// Reviews tab ("审阅"): OrbitBoardView methods applied by plugin.js. Agent pages under review in four lanes (pending,
// changes requested, revised, approved in the last 30 days), each scrolling on its own and stacking on narrow leaves.
// A card shows the state, the page, its people and the steps the reader may take now; dragging a card to another lane
// performs that step. Every step goes through Identity's api.reviews.transition() with the state the card displayed,
// and its result appears on the card itself.
const { setIcon } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const { MOVES, VERDICTS } = require("../../orbit-collab-core/review-state");
const { openTrajectory, reviewsApi, reviewSteps, performStep, stateChip, roundChip, doneText, stepLabel, REVIEW_STATES } = require("../../orbit-collab-core/trajectory");
const { element, button, friendly, errorText, relativeTime, openMenu, selectionWithin, commentsApi, collator } = require("./ui");

const DRAG_REVIEW = "application/x-orbit-board-review";
const LANES = [
  ["pending", "No pages are waiting for review."],
  ["changes-requested", "No pages need changes."],
  ["revised", "No revised pages wait for re-review."],
  ["approved", "No pages approved in the last 30 days."],
];
const RECENT = 30 * 86400000;
// The member filter's "All I am involved in": pages the reader reviews or wrote, in any state.
const INVOLVED = "@involved";
// Clicks on these keep their own behavior and never open the page.
const INTERACTIVE = "a, button, input, select, textarea, .orbit-person";

// Waiting for the reader, like their reminders: pending or revised pages they review, requested changes on pages they wrote.
function waitingFor(row, actor) {
  if (!actor) return false;
  return ["pending", "revised"].includes(row.state) ? row.reviewers.includes(actor) : row.state === "changes-requested" && row.authors.includes(actor);
}
// Why a card cannot move into a lane: the step does not exist from its state, or the reader may not take it.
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
    this.board.classList.remove("is-list", "is-scroll");
    this.board.classList.add("is-lanes");
    const app = this.app || this.plugin.app, reviews = reviewsApi(app);
    this.reviewCards = new Map();
    if (!reviews) { element(this.board, "p", "orbit-ui-empty orbit-board-empty", "Update and enable Orbit Identity first."); return; }
    let rows = [];
    try { rows = reviews.list(); } catch (error) { element(this.board, "p", "orbit-ui-empty orbit-board-empty").textContent = errorText(error); return; }
    // A page opened through openReviews stays visible whatever the filters or its age.
    const focus = this.focusReview || "", now = Date.now();
    const shown = rows.filter(row => row.path === focus || this.reviewMatches(row, snapshot)), filtered = shown.length < rows.length;
    const names = collator();
    const order = this.sortFor?.("reviews") === "title" ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    const comments = this.reviewComments(app);
    for (const [state, empty] of LANES) {
      let items = shown.filter(row => row.state === state), older = 0;
      if (state === "approved") {
        const recent = items.filter(row => now - row.updated <= RECENT || row.path === focus);
        older = items.length - recent.length; items = recent;
      }
      items.sort(order);
      const lane = element(this.board, "section", "orbit-board-lane orbit-board-review-lane");
      lane.dataset.lane = state; lane.dataset.group = state;
      const header = element(lane, "div", "orbit-board-lane-header");
      element(header, "span", "orbit-board-review-dot").dataset.state = state;
      const title = element(header, "h3", "orbit-board-lane-title", REVIEW_STATES[state].lane);
      title.id = `${this.uid || "orbit-board"}-reviews-${state}`;
      lane.setAttribute("aria-labelledby", title.id);
      element(header, "span", "orbit-ui-count", String(items.length));
      const body = element(lane, "div", "orbit-board-lane-body");
      body.setAttribute("role", "list"); body.setAttribute("aria-labelledby", title.id);
      this.pageRows(body, `reviews:${state}`, items, row => this.renderReviewCard(body, row, { compact: state === "approved", comments: comments.get(row.path) || 0 }), row => `review:${row.path}`);
      if (!items.length) {
        element(body, "p", "orbit-board-lane-empty", filtered ? "No reviews match these filters."
          : !rows.length && state === "pending" ? "No pages are waiting for review. Agent pages that name reviewers in orbit_reviewers appear here." : empty);
      }
      if (older) element(body, "p", "orbit-board-lane-footnote").textContent = t("{count} approved earlier are not shown.", { count: older });
      this.acceptReviewDrops(lane, state);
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

  // Card: state chip | page name | trajectory and ⋯; one meta line (round first); the steps the reader may take now.
  renderReviewCard(parent, row, { compact = false, comments = 0 } = {}) {
    const app = this.app || this.plugin.app, key = `review:${row.path}`;
    const card = element(parent, "article", `orbit-ui-card orbit-board-review-card${compact ? " is-compact" : ""}`);
    card.dataset.path = row.path; card.dataset.state = row.state; card.dataset.focusKey = key;
    card.tabIndex = 0; card.setAttribute("role", "listitem");
    this.reviewCards.set(row.path, card);
    const head = element(card, "div", "orbit-board-review-head");
    stateChip(head, row.state, "orbit-board-review-chip");
    const title = element(head, "div", "orbit-board-review-title");
    element(title, "span", "orbit-board-review-name").textContent = friendly(row.title);
    const actions = element(head, "div", "orbit-ui-card-actions orbit-board-review-actions");
    this.reviewIcon(actions, "git-graph", "Review trajectory", () => openTrajectory(app, row.path)).dataset.focusKey = `${key}-trajectory`;
    // The menu opens straight from the click: a run's closing refresh would re-render the card and close it.
    const more = button(actions, "", event => { event.stopPropagation(); openMenu(this.plugin, this.reviewMenu(row), event, more, this); }, "orbit-ui-icon-btn mod-small");
    setIcon(more, "more-horizontal"); more.setAttribute("aria-label", t("More actions"));
    more.dataset.focusKey = `${key}-more`; more.setAttribute("aria-haspopup", "menu");
    // Two quiet lines: where and when (the folder trail truncates first; the page name is the title above), then who.
    // Compact cards keep one line: reviewers and time.
    const meta = element(card, "div", "orbit-ui-meta orbit-board-review-meta");
    // The round leads the meta line: next to the title it wrapped under the name in narrow lanes.
    roundChip(meta, row.round);
    const folder = row.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(part => friendly(part)).join(" › ");
    if (folder && !compact) { const trail = element(meta, "span", "orbit-board-review-path"); trail.textContent = folder; trail.title = row.path; }
    if (compact) this.reviewPeople(meta, "Reviewers", row.reviewers, true);
    if (row.updated) {
      const time = element(meta, "time", "orbit-board-review-time"), at = new Date(row.updated);
      time.textContent = relativeTime(at.toISOString()); time.title = at.toLocaleString(); time.setAttribute("datetime", at.toISOString());
    }
    if (comments) {
      const count = element(meta, "span", "orbit-board-review-comments");
      setIcon(element(count, "span", "orbit-board-glyph"), "message-square");
      element(count, "span").textContent = String(comments);
      count.title = t(comments === 1 ? "1 comment" : "{count} comments", { count: comments });
    }
    if (!compact) {
      const people = element(card, "div", "orbit-ui-meta orbit-board-review-who");
      this.reviewPeople(people, "Reviewers", row.reviewers, false);
      this.reviewPeople(people, "Authors", row.authors, false);
      if (!people.children.length) people.remove();
    }
    // Reopening an approved page lives in the ⋯ menu; every other available step is a button.
    const steps = row.next.filter(to => to !== "pending");
    if (steps.length && !compact) {
      reviewSteps(card, row, { app, steps, focusKey: key, report: (text, tone) => this.reviewReport(row.path, text, tone), onDone: to => this.reviewMoved(row.path, to) });
    }
    this.renderReviewNote(row.path, card);
    card.addEventListener("click", event => {
      if (event.target.closest?.(INTERACTIVE) || selectionWithin(card)) return;
      void this.plugin.run("Open document", () => this.plugin.openNote(row.path), null, this);
    });
    card.addEventListener("keydown", event => this.reviewKey(event, card, row));
    card.addEventListener("contextmenu", event => { event.preventDefault(); openMenu(this.plugin, this.reviewMenu(row), event, card, this); });
    this.reviewDrag(card, row);
    return card;
  },

  reviewIcon(parent, icon, label, onClick) {
    const control = button(parent, "", event => { event.stopPropagation(); void this.plugin.run(label, () => onClick(event), control, this); }, "orbit-ui-icon-btn mod-small");
    setIcon(control, icon); control.setAttribute("aria-label", t(label));
    return control;
  },

  reviewPeople(parent, label, logins, compact) {
    if (!logins?.length) return;
    const group = element(parent, "span", "orbit-review-people"), api = this.plugin.provider();
    if (!compact) element(group, "span", "orbit-review-people-label", label);
    for (const login of logins.slice(0, 3)) api?.renderPerson?.(group, login);
    if (logins.length > 3) element(group, "span", "orbit-board-more-people", `+${logins.length - 3}`).title = logins.slice(3).map(login => `@${login}`).join(", ");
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

  // A step from the menu or a drop; buttons use reviewSteps with the same reporting.
  async reviewStep(row, to) {
    this.reviewReport(row.path, "", "");
    try {
      await performStep(this.app || this.plugin.app, row, to);
      this.reviewReport(row.path, doneText(to), "success");
      this.reviewMoved(row.path, to);
    } catch (error) { this.reviewReport(row.path, errorText(error), "error"); }
  },

  // The moved card flashes in its new lane and keeps keyboard focus. The metadata cache may report the new state a
  // moment after the step, so the flash waits for a render that shows it.
  reviewMoved(path, to) {
    this.flashReview = { path, state: to, until: Date.now() + 5000 };
    const document = this.contentEl.ownerDocument, active = document.activeElement;
    if (!active || active === document.body || this.board.contains(active)) this.pendingFocusKey = `review:${path}`;
    this.refreshSafely?.(true);
  },

  // Results of explicit card actions stay on the card: errors until the next action, confirmations for a few seconds.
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

  renderReviewNote(path, card = this.reviewCards?.get(path)) {
    if (!card) return;
    this.reviewNoteNodes ||= new WeakMap();
    this.reviewNoteNodes.get(card)?.remove();
    const note = this.reviewNotes?.get(path);
    if (!note) return;
    const line = element(card, "p", "orbit-board-review-status");
    line.textContent = note.text; line.dataset.tone = note.tone;
    line.setAttribute("role", note.tone === "error" ? "alert" : "status");
    this.reviewNoteNodes.set(card, line);
  },

  // Enter opens the page; arrows move between cards, Left and Right across lanes.
  reviewKey(event, card, row) {
    if (event.target !== card) return;
    if (event.key === 'Enter') { event.preventDefault(); void this.plugin.run("Open document", () => this.plugin.openNote(row.path), null, this); return; }
    const lanes = [...this.board.querySelectorAll(".orbit-board-review-lane")], cardsOf = lane => [...lane.querySelectorAll(".orbit-board-review-card")];
    const lane = card.closest(".orbit-board-review-lane"), list = cardsOf(lane), index = list.indexOf(card);
    let target = null;
    if (event.key === 'ArrowDown') target = list[index + 1];
    else if (event.key === 'ArrowUp') target = list[index - 1];
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const cards = cardsOf(lanes[lanes.indexOf(lane) + (event.key === 'ArrowRight' ? 1 : -1)] || card);
      target = cards[Math.min(index, cards.length - 1)];
    }
    if (!target || target === card) return;
    event.preventDefault(); target.focus();
  },

  // Drag a card to another lane to take that step. Lanes in row.next accept it and show where it lands; others say why not.
  reviewDrag(card, row) {
    card.draggable = row.next.length > 0;
    card.addEventListener("dragstart", event => {
      if (!event.dataTransfer || event.target.closest?.(INTERACTIVE)) { event.preventDefault(); return; }
      this.plugin.dragged = `review:${row.path}`;
      this.reviewDragging = { row, refused: "", at: 0, dropped: false };
      event.dataTransfer.setData(DRAG_REVIEW, row.path);
      event.dataTransfer.effectAllowed = "move";
      card.classList.add("is-dragging");
      for (const lane of this.board.querySelectorAll(".orbit-board-review-lane")) {
        const state = lane.dataset.lane, body = lane.querySelector(".orbit-board-lane-body");
        lane.classList.add(state === row.state ? "is-drag-source" : row.next.includes(state) ? "is-drop-allowed" : "is-drop-refused");
        if (!row.next.includes(state) || !body) continue;
        const zone = element(body, "div", "orbit-board-drop-zone orbit-board-review-zone");
        zone.textContent = t("Drop here: {step}", { step: stepLabel(state) });
        body.prepend(zone);
      }
    });
    card.addEventListener("dragend", event => {
      const drag = this.reviewDragging;
      card.classList.remove("is-dragging");
      this.reviewDragging = null; this.plugin.dragged = null;
      // Released over a lane that refused the card: say why on the card. dragend reports where the pointer was.
      const point = event.clientX || event.clientY ? card.ownerDocument.elementFromPoint?.(event.clientX, event.clientY) : null;
      const over = point?.closest?.(".orbit-board-review-lane");
      const refused = over?.classList.contains("is-drop-refused") ? over.dataset.lane : drag?.refused && Date.now() - drag.at < 250 ? drag.refused : "";
      this.clearReviewDrag();
      if (drag && !drag.dropped && refused) this.reviewReport(row.path, t(refusal(row, refused)), "error");
      this.plugin.notify();
    });
  },

  acceptReviewDrops(lane, state) {
    const hint = () => lane.querySelector(".orbit-board-review-hint");
    lane.addEventListener("dragover", event => {
      const drag = this.reviewDragging;
      if (!drag || drag.row.state === state) return;
      if (!drag.row.next.includes(state)) {
        drag.refused = state; drag.at = Date.now();
        const body = lane.querySelector(".orbit-board-lane-body");
        if (!hint() && body) { const line = element(body, "p", "orbit-board-review-hint"); line.textContent = t(refusal(drag.row, state)); body.prepend(line); }
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      lane.classList.add("is-drop-target");
    });
    lane.addEventListener("dragleave", event => {
      if (lane.contains(event.relatedTarget)) return;
      lane.classList.remove("is-drop-target"); hint()?.remove();
    });
    lane.addEventListener("drop", event => {
      event.preventDefault();
      lane.classList.remove("is-drop-target");
      const drag = this.reviewDragging;
      if (!drag || !drag.row.next.includes(state) || event.dataTransfer?.getData(DRAG_REVIEW) !== drag.row.path) return;
      drag.dropped = true;
      void this.reviewStep(drag.row, state);
    });
  },

  clearReviewDrag() {
    for (const lane of this.board.querySelectorAll(".orbit-board-review-lane")) {
      lane.classList.remove("is-drag-source", "is-drop-allowed", "is-drop-refused", "is-drop-target");
      for (const node of lane.querySelectorAll(".orbit-board-review-zone, .orbit-board-review-hint")) node.remove();
    }
  },

  // After a render: flash a card that just moved; scroll to and focus the page openReviews asked for.
  revealReview() {
    const flash = this.flashReview, focus = this.focusReview, view = this.contentEl.ownerDocument.defaultView;
    this.focusReview = "";
    if (flash && Date.now() > flash.until) this.flashReview = null;
    const moved = flash && this.reviewCards.get(flash.path);
    if (moved && moved.dataset.state === flash.state) { this.flashReview = null; this.flashCard(moved); }
    const card = focus && this.reviewCards.get(focus);
    if (!card) return;
    this.flashCard(card);
    // After renderData restores lane scroll positions.
    view?.requestAnimationFrame?.(() => { if (card.isConnected) { card.scrollIntoView?.({ block: "nearest" }); card.focus?.({ preventScroll: true }); } });
  },

  flashCard(card) {
    card.classList.add("is-flash");
    setTimeout(() => card.classList.remove("is-flash"), 1800);
  },
};

module.exports = { reviewsPanel, waitingFor, refusal, INVOLVED };
