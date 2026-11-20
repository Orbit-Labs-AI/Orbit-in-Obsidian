"use strict";

// The Reviews tab: OrbitBoardView methods applied by plugin.js. The pages under review (the record service's
// api.reviews.list()) in one list, grouped by state: pending review, revised, changes requested, and approved in the last
// 30 days (folded at first). A row shows the page's name with its state chip, its folder and the time of its last change;
// the steps the person can take now (Approve, Request changes) show on hover, and a click opens the page. Row 2 of the
// header chooses between the pages that wait for review (the default) and all of them.
const kit = require("../../../../orbit-core/ui/ui-kit");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { reviewsApi, reviewSteps, stateChip, REVIEW_STATES } = require("../../../../orbit-core/ui/trajectory");
const { PAGE, nextCount, sentinel } = require("../../../../orbit-core/ui/windowed-list");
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

  reviewRowSignature(row) {
    return JSON.stringify([row.path, row.state, row.title, row.updated, row.next || [], language()]);
  },

  renderReviews() {
    const app = this.app || this.plugin.app, reviews = reviewsApi(app);
    this.reviewCards = new Map();
    const dom = this.reviewDom ||= {
      root: this.board,
      list: null,
      groups: new Map(),
      empty: null,
      emptyKey: "",
      dispose() {
        for (const entry of this.groups.values()) entry.end?.disconnect();
        this.groups.clear();
        this.list?.remove();
        this.list = null;
        this.empty?.remove();
        this.empty = null;
        this.emptyKey = "";
      },
    };
    const showEmpty = (icon, text, key = `${icon}:${text}`) => {
      for (const entry of dom.groups.values()) { entry.end?.disconnect(); entry.el.remove(); }
      dom.groups.clear();
      dom.list?.remove();
      dom.list = null;
      if (dom.empty && dom.emptyKey === key && dom.empty.isConnected) return;
      dom.empty?.remove();
      dom.empty = kit.empty(this.board, { icon, text });
      dom.emptyKey = key;
    };
    if (!reviews) { showEmpty("file-check-2", t("Enable Orbit Personal first.")); return; }
    let rows = [];
    try { rows = reviews.list(); } catch (error) { showEmpty("triangle-alert", errorText(error)); return; }
    // A page opened through openReviews stays visible whatever the filter or its age.
    const focus = this.focusReview || "", now = Date.now();
    const shown = rows.filter(row => row.path === focus || this.reviewMatches(row));
    const names = collator();
    const order = this.sortFor?.("reviews") === "title" ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    if (!shown.length) {
      const text = rows.length ? (String(this.state.filters.query || "").trim() ? "No reviews match these filters." : "No pages wait for your review. Choose All to see the others.")
        : "No pages are under review. A page waits for your review when its properties hold status: review.";
      showEmpty("file-check-2", t(text));
      return;
    }
    dom.empty?.remove(); dom.empty = null; dom.emptyKey = "";
    // State | page | folder | when; the steps show over the end of the row on hover.
    if (!dom.list || !dom.list.isConnected) {
      dom.list = rowList(this.board, { cols: "20px minmax(0, 1fr) 144px 76px", compact: this.opt("density", "reviews") === "compact", className: "is-reviews" });
      dom.list.style.setProperty("--orbit-ui-detail-col", "2 / -1");
    } else {
      dom.list.classList.toggle("mod-compact", this.opt("density", "reviews") === "compact");
    }
    const list = dom.list, wantedGroups = new Set();
    let anchor = list.firstChild;
    for (const [state, icon, tone] of GROUPS) {
      let items = shown.filter(row => row.state === state), older = 0;
      if (state === "approved") {
        const recent = items.filter(row => now - row.updated <= RECENT || row.path === focus);
        older = items.length - recent.length; items = recent;
      }
      if (!items.length) continue;
      wantedGroups.add(state);
      items.sort(order);
      const hasFocus = items.some(row => row.path === focus);
      let entry = dom.groups.get(state);
      if (!entry) {
        const key = `reviews:${state}`;
        const defaultFolded = state === "approved" && !hasFocus;
        const closed = this.isFolded(key, "reviews", defaultFolded);
        entry = {
          key, state, icon, tone, items: [], older: 0, folded: closed, rows: new Map(),
          drawn: Math.max(PAGE, this.pages.get(key) || 0), noteEl: null,
        };
        entry.handle = kit.group(list, {
          key,
          title: t(REVIEW_STATES[state].lane),
          icon: kindIcon(list.ownerDocument.createElement("span"), icon, "", tone),
          count: items.length,
          open: !entry.folded,
          onToggle: open => {
            entry.folded = !open;
            this.setFolded(key, !open, "reviews");
            if (open) this.fillReviewGroup(entry);
          },
        });
        entry.el = entry.handle.el;
        entry.header = entry.handle.header;
        entry.body = entry.handle.body;
        entry.el.dataset.group = state;
        entry.header.querySelector(".orbit-ui-group-toggle").dataset.focusKey = `group:${key}`;
        entry.body.setAttribute("role", "list");
        entry.end = sentinel(entry.body, {
          root: this.board,
          more: () => { entry.drawn = nextCount(entry.drawn, entry.items.length); this.fillReviewGroup(entry); },
          label: left => t("Show {count} more", { count: left }),
        });
        dom.groups.set(state, entry);
      } else {
        entry.handle.setCount(items.length);
        const titleNode = entry.header.querySelector(".orbit-ui-group-title");
        const nextTitle = t(REVIEW_STATES[state].lane);
        if (titleNode && titleNode.textContent !== nextTitle) titleNode.textContent = nextTitle;
        if (hasFocus && entry.folded) {
          entry.folded = false;
          entry.handle.setOpen?.(true);
        }
      }
      entry.items = items;
      entry.older = older;
      if (entry.el !== anchor) list.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
      if (!entry.folded) this.fillReviewGroup(entry);
      else for (const row of items) { const node = entry.rows.get(row.path); if (node) this.reviewCards.set(row.path, node); }
    }
    for (const [state, entry] of dom.groups) {
      if (wantedGroups.has(state)) continue;
      entry.end?.disconnect();
      entry.el.remove();
      dom.groups.delete(state);
    }
    this.revealReview();
  },

  fillReviewGroup(entry) {
    const items = entry.items, targets = this.focusTargets || [];
    const wantedIdx = targets.length ? items.findIndex(row => targets.some(target => target.startsWith(`review:${row.path}`))) : -1;
    const count = Math.min(items.length, Math.max(PAGE, entry.drawn, wantedIdx + 1));
    entry.drawn = count;
    if (count > PAGE) this.pages.set(entry.key, count); else this.pages.delete(entry.key);
    const shown = items.slice(0, count), keep = new Set(shown.map(row => row.path));
    for (const [path, node] of entry.rows) {
      if (!keep.has(path)) { node.remove(); entry.rows.delete(path); }
    }
    let index = 0;
    for (const row of shown) {
      const sig = this.reviewRowSignature(row);
      let node = entry.rows.get(row.path);
      if (!node || node.dataset.sig !== sig) {
        const fresh = this.renderReviewRow(entry.body, row, { icon: entry.icon, tone: entry.tone });
        fresh.dataset.sig = sig;
        if (node) node.replaceWith(fresh);
        node = fresh;
        entry.rows.set(row.path, node);
      } else {
        this.reviewCards.set(row.path, node);
        this.renderReviewNote(row.path, node);
      }
      const at = entry.body.children[index];
      if (at !== node) entry.body.insertBefore(node, at || entry.end.el);
      index++;
    }
    entry.end.update(items.length - count);
    if (entry.older) {
      const text = t("{count} approved earlier are not shown.", { count: entry.older });
      if (!entry.noteEl || !entry.noteEl.isConnected) entry.noteEl = kit.el(entry.body, "p", "orbit-board-group-note", text);
      else if (entry.noteEl.textContent !== text) entry.noteEl.textContent = text;
      entry.body.appendChild(entry.noteEl);
    } else if (entry.noteEl) {
      entry.noteEl.remove();
      entry.noteEl = null;
    }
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
