"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { MOVES, VERDICTS, waitsFor, HELD_VERDICT_TEXT } = require("../../orbit-collab-core/review-state");
const { openTrajectory, reviewsApi, reviewSteps, performStep, doneText, REVIEW_STATES } = require("../../orbit-collab-core/trajectory");
const { pluginApi, friendly, inlineMark, errorText, openMenu, commentsApi, collator, memberLabelMap } = require("./ui");
const { itemRow, kindIcon, timeCell, rowAction, syncPanelGroups } = require("./rows");

const GROUPS = [["pending", "eye", "accent"], ["changes-requested", "pencil-line", "orange"], ["revised", "file-check-2", "blue"], ["approved", "circle-check", "green"]];
const REQUEST_GROUP = ["requests", "git-pull-request", "purple"];
const RECENT = 30 * 86400000;
const INVOLVED = "@involved";
const REVIEW_FLASH_MS = 1800;

const notifyReviews = app => {
  const api = pluginApi(app, "orbit-notify");
  return api?.version === 1 && typeof api.reviewRequests === "function" ? api : null;
};
const waitingFor = (row, actor) => waitsFor(row, actor, row.requester || "");

function refusal(row, to) {
  if (!to || row.state === to) return "";
  if (!MOVES[row.state]?.includes(to)) {
    return to === "revised"
      ? "Only pages with requested changes can be marked as revised."
      : to === "pending"
        ? "Only approved pages can be reopened for review."
        : "Reopen the review before changing an approved page.";
  }
  return VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page.";
}

const reviewsPanel = {
  reviewMatches(row, snapshot, member = this.state.filters.assignee, query = this.state.filters.query) {
    const who = member === "@me" || member === INVOLVED ? snapshot.actor : member;
    const todo = member === "@me" ? this.notifyKeys?.("reviews", snapshot) || null : null;
    if (member === "@me" && !(todo?.has(`page:${row.path}`) || waitingFor(row, who))) return false;
    if (member && member !== "@me" && (!who || ![...row.reviewers, ...row.authors].includes(who))) return false;
    const q = String(query || "").trim().toLocaleLowerCase();
    return !q || [row.title, row.path].some(v => String(v || "").toLocaleLowerCase().includes(q));
  },

  reviewListed(path, member) {
    try {
      const row = (reviewsApi(this.app || this.plugin.app)?.list() || []).find(i => i.path === path);
      return Boolean(row) && this.reviewMatches(row, this.plugin.snapshot(), member, "");
    } catch { return false; }
  },

  reviewRequests(member = this.state.filters.assignee, query = this.state.filters.query) {
    if (member !== "@me") return [];
    let rows = [];
    try { rows = notifyReviews(this.app || this.plugin.app)?.reviewRequests() || []; } catch {}
    const q = String(query || "").trim().toLocaleLowerCase();
    return (Array.isArray(rows) ? rows : []).filter(r => typeof r?.id === "string" && (!q || [r.title, r.reason].some(v => String(v || "").toLocaleLowerCase().includes(q))));
  },

  reviewPages(snapshot) {
    const todo = this.notifyKeys?.("reviews", snapshot) || null;
    return (reviewsApi(this.app || this.plugin.app)?.list() || [])
      .filter(r => (todo ? todo.has(`page:${r.path}`) : waitingFor(r, snapshot.actor)) && this.reviewMatches(r, snapshot, ""))
      .length;
  },

  reviewCount(snapshot) {
    return this.reviewPages(snapshot) + this.reviewRequests("@me").length;
  },

  renderReviews(snapshot) {
    const app = this.app || this.plugin.app;
    const reviews = reviewsApi(app);
    const compact = this.opt("density", "reviews") === "compact";
    const lang = language();
    const listOpts = { mode: "reviews", cols: "20px minmax(0, 1fr) 144px 64px 76px", compact, className: "is-reviews", detailCol: "2 / -1" };
    const fail = (icon, text) => syncPanelGroups(this, { ...listOpts, groups: [], empty: { icon, text } });
    this.reviewCards = new Map();
    if (!reviews) {
      fail("file-check-2", t("Update and enable Orbit Identity first."));
      return;
    }
    let rows = [];
    try { rows = reviews.list(); } catch (err) {
      fail("triangle-alert", errorText(err));
      return;
    }
    const focus = this.focusReview || "";
    const now = Date.now();
    const requests = this.reviewRequests();
    const shown = rows.filter(r => r.path === focus || this.reviewMatches(r, snapshot));
    const filtered = shown.length < rows.length;
    const names = collator();
    const order = this.sortFor?.("reviews") === "title"
      ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("reviews", snapshot) || null : null;
    if (!shown.length && !requests.length && !waitingKeys) {
      fail("file-check-2", t(filtered ? "No reviews match these filters." : "No pages are waiting for review. Pages that name reviewers in Reviewer appear here."));
      return;
    }
    const comments = this.reviewComments(app);
    const listDoc = this.board.ownerDocument;
    const memberLabels = memberLabelMap(snapshot);
    const pageSig = r => {
      const note = this.reviewNotes?.get(r.path);
      return JSON.stringify([
        r.path, r.state, r.title, r.round, r.updated, r.next, Boolean(r.incomplete), r.reviewers,
        (r.reviewers || []).map(id => memberLabels.get(id) || ""), r.decisionId, comments.get(r.path) || 0,
        note?.text || "", note?.tone || "", compact, lang,
      ]);
    };
    const groupSpecs = waitingKeys
      ? this.waitingReviewGroups(shown, requests, waitingKeys, { order, pageSig, comments, listDoc, compact, lang, snapshot })
      : GROUPS.flatMap(([state, icon, tone]) => {
        let items = shown.filter(r => r.state === state);
        let older = 0;
        if (state === "approved") {
          const recent = items.filter(r => now - r.updated <= RECENT || r.path === focus);
          older = items.length - recent.length;
          items = recent;
        }
        if (!items.length) return [];
        if (focus && items.some(r => r.path === focus)) this.unfoldForVisit(`reviews:${state}`, "reviews");
        return [{
          key: `reviews:${state}`,
          pageKey: `reviews:${state}`,
          datasetGroup: state,
          title: t(REVIEW_STATES[state].lane),
          get icon() { return kindIcon(listDoc.createElement("span"), icon, "", tone); },
          iconKey: `review:${icon}:${tone}`,
          count: items.length,
          folded: state === "approved" && !items.some(r => r.path === focus),
          items: () => [...items].sort(order),
          rowKey: r => `review:${r.path}`,
          rowSig: pageSig,
          renderRow: (body, r) => this.renderReviewRow(body, r, { icon, tone, comments: comments.get(r.path) || 0 }),
          tail: older ? body => kit.el(body, "p", "orbit-board-group-note", t("{count} approved earlier are not shown.", { count: older })) : null,
          tailSig: older ? `${older}:${lang}` : "",
        }];
      });
    if (requests.length && !waitingKeys) {
      const [key, icon, tone] = REQUEST_GROUP;
      groupSpecs.push({
        key: `reviews:${key}`,
        pageKey: `reviews:${key}`,
        datasetGroup: key,
        title: t("Pull requests waiting for your review"),
        get icon() { return kindIcon(listDoc.createElement("span"), icon, "", tone); },
        iconKey: `review:${icon}:${tone}`,
        count: requests.length,
        folded: false,
        items: () => requests,
        rowKey: r => `request:${r.id}`,
        rowSig: r => JSON.stringify([r.id, r.title, r.reason, r.sender, compact, lang]),
        renderRow: (body, r) => this.renderRequestRow(body, r, { icon, tone }),
      });
    }
    const listState = syncPanelGroups(this, { ...listOpts, groups: groupSpecs });
    for (const entry of listState.groups.values()) {
      for (const node of entry.rows.values()) {
        if (node.dataset.path) this.reviewCards.set(node.dataset.path, node);
      }
    }
    this.revealReview();
  },

  waitingReviewGroups(shown, requests, waitingKeys, { order, pageSig, comments, listDoc, compact, lang, snapshot }) {
    const waiting = require("./waiting");
    const entries = waiting.notifyEntries(this, "reviews", snapshot);
    let items = [
      ...shown.filter(r => waitingKeys.has(`page:${r.path}`)).sort(order).map(page => ({ page })),
      ...requests.filter(r => waitingKeys.has(`request:${r.id}`)).map(request => ({ request })),
    ];
    let extra = [];
    if (entries) {
      const joined = waiting.joinWaiting(entries, items, i => [i.page ? `page:${i.page.path}` : `request:${i.request.id}`]);
      items = joined.items;
      extra = joined.entries;
    }
    const waitingPages = new Set(items.filter(i => i.page).map(i => i.page));
    const others = shown.filter(r => !waitingPages.has(r)).sort(order);
    const [, reqIcon, reqTone] = REQUEST_GROUP;
    const toneOf = r => GROUPS.find(([s]) => s === r.state) || GROUPS[0];
    const common = {
      rowKey: e => e.page ? `review:${e.page.path}` : `request:${e.request.id}`,
      rowSig: e => e.page ? pageSig(e.page) : JSON.stringify([e.request.id, e.request.title, e.request.reason, e.request.sender, compact, lang]),
      renderRow: (body, e) => {
        if (e.request) return this.renderRequestRow(body, e.request, { icon: reqIcon, tone: reqTone });
        const [, icon, tone] = toneOf(e.page);
        return this.renderReviewRow(body, e.page, { icon, tone, comments: comments.get(e.page.path) || 0 });
      },
    };
    return [
      waiting.waitingSpec(this, {
        ...common,
        section: "reviews",
        key: "reviews:@waiting",
        get icon() { return kindIcon(listDoc.createElement("span"), "inbox", "", "accent"); },
        iconKey: "review:inbox:accent",
        items,
        entries: extra,
      }),
      ...(others.length ? [{
        ...common,
        key: "reviews:@others",
        pageKey: "reviews:@others",
        datasetGroup: "@others",
        title: t("Other reviews involving you"),
        get icon() { return kindIcon(listDoc.createElement("span"), "file-check-2", "", "gray"); },
        iconKey: "review:file-check-2:gray",
        count: others.length,
        folded: true,
        items: () => others.map(page => ({ page })),
      }] : []),
    ];
  },

  renderRequestRow(body, row, { icon, tone }) {
    const app = this.app || this.plugin.app;
    const key = `request:${row.id}`;
    const open = () => { void this.plugin.run("Open pull request", () => notifyReviews(app)?.openReviewRequest(row.id), null, this); };
    const node = itemRow(body, { focusKey: key, className: "orbit-board-review is-request", onOpen: open });
    node.dataset.request = row.id;
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), icon, t("Pull request"), tone);
    kit.el(kit.cell(node, "mod-title orbit-board-cell is-title"), "span", "orbit-board-title", row.title);
    kit.cell(node, "mod-meta orbit-board-cell is-folder", row.reason);
    kit.cell(node, "mod-icon orbit-board-cell is-people");
    kit.cell(node, "mod-num orbit-board-cell");
    rowAction(kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions"), `${key}-open`, {
      icon: "external-link", label: t("Open pull request"), action: "open", onClick: open,
    });
    return node;
  },

  reviewComments(app) {
    const counts = new Map();
    const comments = commentsApi(app);
    if (typeof comments?.topics === "function") {
      try {
        for (const tp of comments.topics({}) || []) {
          if ((tp.topicKind || tp.kind) === "document" && tp.path) counts.set(tp.path, (counts.get(tp.path) || 0) + (Number(tp.commentCount) || 0));
        }
      } catch {}
    }
    return counts;
  },

  renderReviewRow(body, row, { icon, tone, comments = 0 } = {}) {
    const app = this.app || this.plugin.app;
    const key = `review:${row.path}`;
    const snapshot = this.plugin.snapshot();
    const node = itemRow(body, {
      focusKey: key,
      className: "orbit-board-review",
      onOpen: () => { void this.plugin.run("Open document", () => this.plugin.openNote(row.path), null, this); },
    });
    node.dataset.path = row.path;
    node.dataset.state = row.state;
    this.reviewCards.set(row.path, node);
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), icon, t(REVIEW_STATES[row.state]?.label || "Unknown"), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", friendly(row.title)).title = row.path;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (row.round > 1) inlineMark(marks, { text: t("Round {n}", { n: row.round }) });
    if (row.incomplete) inlineMark(marks, { icon: "hourglass", text: t(HELD_VERDICT_TEXT), tone: "warning" });
    if (comments) inlineMark(marks, { icon: "message-square", text: String(comments), label: t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) });
    kit.cell(node, "mod-meta orbit-board-cell is-folder", row.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(friendly).join(" › ")).title = row.path;
    const people = kit.cell(node, "mod-icon orbit-board-cell is-people");
    this.renderPeople(people, row.reviewers || [], snapshot, { max: 3 });
    people.setAttribute("aria-label", t("{field}: {value}", { field: t("Reviewers"), value: (row.reviewers || []).map(l => `@${l}`).join(", ") || "—" }));
    timeCell(node, row.updated);
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const steps = row.next.filter(to => to !== "pending");
    if (steps.length) {
      reviewSteps(actions, row, {
        app, steps, focusKey: key,
        report: (text, res) => this.reviewReport(row.path, text, res),
        onDone: to => this.reviewMoved(row.path, to),
      });
    }
    rowAction(actions, `${key}-trajectory`, {
      icon: "git-graph", label: t("Review trajectory"), action: "trajectory",
      onClick: () => { void this.plugin.run("Review trajectory", () => openTrajectory(app, row.path), null, this); },
    });
    const more = rowAction(actions, `${key}-more`, {
      icon: "more-horizontal", label: t("More actions"), action: "more", hasPopup: "menu",
      onClick: e => openMenu(this.plugin, this.reviewMenu(row), e, more, this),
    });
    node.addEventListener("contextmenu", e => {
      e.preventDefault();
      openMenu(this.plugin, this.reviewMenu(row), e, node, this);
    });
    this.renderReviewNote(row.path, node);
    return node;
  },

  reviewMenu(row) {
    const app = this.app || this.plugin.app;
    return [
      { title: "Open document", icon: "file-text", action: () => this.plugin.openNote(row.path) },
      ...(row.decisionId ? [{ title: "Open review decision", icon: "vote", action: () => this.openDetail ? this.openDetail("decision", row.decisionId) : this.plugin.openDecision(row.decisionId) }] : []),
      {
        title: "Copy link", icon: "link",
        action: async () => {
          if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
          await globalThis.navigator.clipboard.writeText(this.plugin.reviewLink(row.path));
          this.reviewReport(row.path, t("Copied"), "success");
        },
      },
      ...(row.next.includes("pending") ? ["separator", { title: "Reopen review", icon: "rotate-ccw", action: () => this.reviewStep(row, "pending") }] : []),
      "separator",
      { title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, row.path) },
    ];
  },

  async reviewStep(row, to) {
    this.reviewReport(row.path, "", "");
    const refused = row.next.includes(to) ? "" : refusal(row, to);
    if (refused) {
      this.reviewReport(row.path, t(refused), "error");
      return;
    }
    try {
      await performStep(this.app || this.plugin.app, row, to);
      this.reviewReport(row.path, doneText(to), "success");
      this.reviewMoved(row.path, to);
    } catch (err) {
      this.reviewReport(row.path, errorText(err), "error");
    }
  },

  reviewMoved(path, to) {
    this.flashReview = { path, state: to, until: Date.now() + 5000 };
    if (to === "approved") this.setFolded("reviews:approved", false, "reviews");
    const doc = this.contentEl.ownerDocument;
    const active = doc.activeElement;
    if (!active || active === doc.body || this.board.contains(active)) this.pendingFocusKey = `review:${path}`;
    this.refreshSafely?.(true);
  },

  reviewReport(path, text, tone) {
    this.reviewNotes ||= new Map();
    clearTimeout(this.reviewNotes.get(path)?.timer);
    if (!text) this.reviewNotes.delete(path);
    else {
      const entry = { text, tone };
      if (tone !== "error") {
        entry.timer = setTimeout(() => {
          if (this.reviewNotes.get(path) === entry) {
            this.reviewNotes.delete(path);
            this.renderReviewNote(path);
          }
        }, 4000);
      }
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

  revealReview() {
    const flash = this.flashReview;
    const focus = this.focusReview;
    this.focusReview = "";
    if (flash && Date.now() > flash.until) this.flashReview = null;
    const moved = flash && this.reviewCards.get(flash.path);
    if (moved && moved.dataset.state === flash.state) {
      this.flashReview = null;
      this.flashCard(moved);
    }
    const node = focus && this.reviewCards.get(focus);
    if (!node) return;
    this.flashCard(node);
    require("../../orbit-core/runtime/frame").frameScheduler(this.contentEl.ownerDocument.defaultView).write(() => {
      if (node.isConnected) {
        node.scrollIntoView?.({ block: "nearest" });
        node.focus?.({ preventScroll: true });
      }
    });
  },

  flashCard(node) {
    node.classList.add("is-flash");
    const timers = this.reviewFlashTimers ||= new Set();
    const timer = setTimeout(() => {
      timers.delete(timer);
      node.classList.remove("is-flash");
    }, REVIEW_FLASH_MS);
    timers.add(timer);
  },

  clearReviewTimers() {
    for (const timer of this.reviewFlashTimers || []) clearTimeout(timer);
    this.reviewFlashTimers?.clear();
    for (const entry of this.reviewNotes?.values() || []) clearTimeout(entry.timer);
  },
};

module.exports = { reviewsPanel, waitingFor, refusal, INVOLVED, REVIEW_FLASH_MS };
