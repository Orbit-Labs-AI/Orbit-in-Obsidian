"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { MOVES, VERDICTS, waitsFor, HELD_VERDICT_TEXT } = require("../../orbit-collab-core/review-state");
const { openTrajectory, reviewsApi, reviewSteps, performStep, doneText, REVIEW_STATES } = require("../../orbit-collab-core/trajectory");
const { friendly, errorText, openMenu, commentsApi, collator, kitControls } = require("./ui");
const { itemRow, kindIcon, timeCell, syncPanelGroups } = require("./rows");
const inlineMark = (parent, options) => kitControls().inlineMark(parent, options);

const GROUPS = [
  ["pending", "eye", "accent"],
  ["changes-requested", "pencil-line", "orange"],
  ["revised", "file-check-2", "blue"],
  ["approved", "circle-check", "green"],
];
const RECENT = 30 * 86400000;
const INVOLVED = "@involved";
const REVIEW_FLASH_MS = 1800;
const REQUEST_GROUP = ["requests", "git-pull-request", "purple"];

function notifyReviews(app) {
  const api = app?.plugins?.plugins?.["orbit-notify"]?.api;
  return api?.version === 1 && typeof api.reviewRequests === "function" ? api : null;
}

function waitingFor(row, actor) {
  return waitsFor(row, actor, row.requester || "");
}
function refusal(row, to) {
  if (!to || row.state === to) return "";
  if (!MOVES[row.state]?.includes(to)) {
    return to === "revised" ? "Only pages with requested changes can be marked as revised."
      : to === "pending" ? "Only approved pages can be reopened for review." : "Reopen the review before changing an approved page.";
  }
  return VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page.";
}

const reviewsPanel = {
  reviewMatches(row, snapshot, member = this.state.filters.assignee, query = this.state.filters.query) {
    const who = member === "@me" || member === INVOLVED ? snapshot.actor : member, todo = member === "@me" ? this.notifyKeys?.("reviews", snapshot) || null : null;
    if (member === "@me" && !(todo?.has(`page:${row.path}`) || waitingFor(row, who))) return false;
    if (member && member !== "@me" && (!who || ![...row.reviewers, ...row.authors].includes(who))) return false;
    const text = String(query || "").trim().toLocaleLowerCase();
    return !text || [row.title, row.path].some(value => String(value || "").toLocaleLowerCase().includes(text));
  },

  reviewListed(path, member) {
    let rows = [];
    try { rows = reviewsApi(this.app || this.plugin.app)?.list() || []; } catch { return false; }
    const row = rows.find(item => item.path === path);
    return Boolean(row) && this.reviewMatches(row, this.plugin.snapshot(), member, "");
  },

  reviewRequests(member = this.state.filters.assignee, query = this.state.filters.query) {
    if (member !== "@me") return [];
    let rows = [];
    try { rows = notifyReviews(this.app || this.plugin.app)?.reviewRequests() || []; } catch { rows = []; }
    const text = String(query || "").trim().toLocaleLowerCase();
    return (Array.isArray(rows) ? rows : []).filter(row => typeof row?.id === "string" && (!text || [row.title, row.reason].some(value => String(value || "").toLocaleLowerCase().includes(text))));
  },

  reviewPages(snapshot) {
    const reviews = reviewsApi(this.app || this.plugin.app);
    const todo = this.notifyKeys?.("reviews", snapshot) || null;
    return (reviews?.list() || []).filter(row => (todo ? todo.has(`page:${row.path}`) : waitingFor(row, snapshot.actor)) && this.reviewMatches(row, snapshot, "")).length;
  },

  reviewCount(snapshot) {
    return this.reviewPages(snapshot) + this.reviewRequests("@me").length;
  },

  renderReviews(snapshot) {
    const app = this.app || this.plugin.app, reviews = reviewsApi(app), compact = this.opt("density", "reviews") === "compact", lang = language();
    const fail = (icon, text) => syncPanelGroups(this, { mode: "reviews", cols: "20px minmax(0, 1fr) 144px 64px 76px", compact, className: "is-reviews", detailCol: "2 / -1", groups: [], empty: { icon, text } });
    this.reviewCards = new Map();
    if (!reviews) { fail("file-check-2", t("Update and enable Orbit Identity first.")); return; }
    let rows = [];
    try { rows = reviews.list(); } catch (error) { fail("triangle-alert", errorText(error)); return; }
    const focus = this.focusReview || "", now = Date.now(), requests = this.reviewRequests();
    const shown = rows.filter(row => row.path === focus || this.reviewMatches(row, snapshot)), filtered = shown.length < rows.length;
    const names = collator();
    const order = this.sortFor?.("reviews") === "title" ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("reviews", snapshot) || null : null;
    if (!shown.length && !requests.length && !waitingKeys) {
      fail("file-check-2", t(filtered ? "No reviews match these filters." : "No pages are waiting for review. Pages that name reviewers in Reviewer appear here."));
      return;
    }
    const comments = this.reviewComments(app), listDoc = this.board.ownerDocument;
    const memberLabels = new Map((snapshot.members || []).map(m => [m.id, m.values?.label || ""]));
    const pageSig = row => {
      const note = this.reviewNotes?.get(row.path);
      return JSON.stringify([row.path, row.state, row.title, row.round, row.updated, row.next, Boolean(row.incomplete), row.reviewers, (row.reviewers || []).map(id => memberLabels.get(id) || ""),
        row.decisionId, comments.get(row.path) || 0, note?.text || "", note?.tone || "", compact, lang]);
    };
    const groupSpecs = waitingKeys ? this.waitingReviewGroups(shown, requests, waitingKeys, { order, pageSig, comments, listDoc, compact, lang, snapshot }) : GROUPS.flatMap(([state, icon, tone]) => {
      let items = shown.filter(row => row.state === state), older = 0;
      if (state === "approved") {
        const recent = items.filter(row => now - row.updated <= RECENT || row.path === focus);
        older = items.length - recent.length; items = recent;
      }
      if (!items.length) return [];
      if (focus && items.some(row => row.path === focus)) this.unfoldForVisit(`reviews:${state}`, "reviews");
      const label = REVIEW_STATES[state].lane;
      return [{
        key: `reviews:${state}`,
        pageKey: `reviews:${state}`,
        datasetGroup: state,
        title: t(label),
        get icon() { return kindIcon(listDoc.createElement("span"), icon, "", tone); },
        iconKey: `review:${icon}:${tone}`,
        count: items.length,
        folded: state === "approved" && !items.some(row => row.path === focus),
        items: () => [...items].sort(order),
        rowKey: row => `review:${row.path}`,
        rowSig: row => {
          const note = this.reviewNotes?.get(row.path);
          return JSON.stringify([
            row.path, row.state, row.title, row.round, row.updated, row.next, Boolean(row.incomplete),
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
    if (requests.length && !waitingKeys) {
      const [key, icon, tone] = REQUEST_GROUP;
      groupSpecs.push({
        key: `reviews:${key}`, pageKey: `reviews:${key}`, datasetGroup: key, title: t("Pull requests waiting for your review"),
        get icon() { return kindIcon(listDoc.createElement("span"), icon, "", tone); },
        iconKey: `review:${icon}:${tone}`, count: requests.length, folded: false,
        items: () => requests,
        rowKey: row => `request:${row.id}`,
        rowSig: row => JSON.stringify([row.id, row.title, row.reason, row.sender, compact, lang]),
        renderRow: (body, row) => this.renderRequestRow(body, row, { icon, tone }),
      });
    }
    const listState = syncPanelGroups(this, {
      mode: "reviews", cols: "20px minmax(0, 1fr) 144px 64px 76px", compact, className: "is-reviews", detailCol: "2 / -1",
      groups: groupSpecs,
    });
    for (const entry of listState.groups.values()) {
      for (const node of entry.rows.values()) if (node.dataset.path) this.reviewCards.set(node.dataset.path, node);
    }
    this.revealReview();
  },

  waitingReviewGroups(shown, requests, waitingKeys, { order, pageSig, comments, listDoc, compact, lang, snapshot }) {
    const waits = row => waitingKeys.has(`page:${row.path}`);
    const { notifyEntries, joinWaiting, withEntries } = require("./waiting"), entries = notifyEntries(this, "reviews", snapshot);
    let items = [...shown.filter(waits).sort(order).map(page => ({ page })), ...requests.filter(row => waitingKeys.has(`request:${row.id}`)).map(request => ({ request }))], extra = [];
    if (entries) { const joined = joinWaiting(entries, items, item => [item.page ? `page:${item.page.path}` : `request:${item.request.id}`]); items = joined.items; extra = joined.entries; }
    const waitingPages = new Set(items.filter(item => item.page).map(item => item.page));
    const others = shown.filter(row => !waitingPages.has(row)).sort(order), [, requestIcon, requestTone] = REQUEST_GROUP, toneOf = row => GROUPS.find(([state]) => state === row.state) || GROUPS[0];
    const rowOf = item => ({
      rowKey: entry => (entry.page ? `review:${entry.page.path}` : `request:${entry.request.id}`),
      rowSig: entry => (entry.page ? pageSig(entry.page) : JSON.stringify([entry.request.id, entry.request.title, entry.request.reason, entry.request.sender, compact, lang])),
      renderRow: (body, entry) => {
        if (entry.request) return this.renderRequestRow(body, entry.request, { icon: requestIcon, tone: requestTone });
        const [, icon, tone] = toneOf(entry.page);
        return this.renderReviewRow(body, entry.page, { icon, tone, comments: comments.get(entry.page.path) || 0 });
      },
      ...item,
    });
    return [withEntries(rowOf({
      key: "reviews:@waiting", pageKey: "reviews:@waiting", datasetGroup: "@waiting", title: t("Waiting for me"), tip: t(require("../../orbit-collab-core/notify-sections").SECTION_INFO.reviews.describe),
      get icon() { return kindIcon(listDoc.createElement("span"), "inbox", "", "accent"); }, iconKey: "review:inbox:accent", count: items.length, folded: false, items: () => items,
      tail: items.length ? null : body => kit.el(body, "p", "orbit-board-group-note", t("Nothing waits for you here.")), tailSig: items.length ? "" : `nothing:${lang}`,
    }), extra, this), ...(others.length ? [rowOf({
      key: "reviews:@others", pageKey: "reviews:@others", datasetGroup: "@others", title: t("Other reviews involving you"),
      get icon() { return kindIcon(listDoc.createElement("span"), "file-check-2", "", "gray"); }, iconKey: "review:file-check-2:gray", count: others.length, folded: true,
      items: () => others.map(page => ({ page })),
    })] : [])];
  },

  renderRequestRow(body, row, { icon, tone }) {
    const app = this.app || this.plugin.app, key = `request:${row.id}`;
    const open = () => { void this.plugin.run("Open pull request", () => notifyReviews(app)?.openReviewRequest(row.id), null, this); };
    const node = itemRow(body, { focusKey: key, className: "orbit-board-review is-request", onOpen: open });
    node.dataset.request = row.id;
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), icon, t("Pull request"), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", row.title);
    kit.cell(node, "mod-meta orbit-board-cell is-folder", row.reason);
    kit.cell(node, "mod-icon orbit-board-cell is-people");
    kit.cell(node, "mod-num orbit-board-cell");
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const button = kit.iconButton(actions, { icon: "external-link", label: t("Open pull request"), size: "small", onClick: open });
    button.dataset.focusKey = `${key}-open`; button.dataset.action = "open";
    return node;
  },

  reviewComments(app) {
    const counts = new Map(), comments = commentsApi(app);
    if (typeof comments?.topics !== "function") return counts;
    try {
      for (const topic of comments.topics({}) || []) {
        if ((topic.topicKind || topic.kind) !== "document" || !topic.path) continue;
        counts.set(topic.path, (counts.get(topic.path) || 0) + (Number(topic.commentCount) || 0));
      }
    } catch {}
    return counts;
  },

  renderReviewRow(body, row, { icon, tone, comments = 0 } = {}) {
    const app = this.app || this.plugin.app, key = `review:${row.path}`, snapshot = this.plugin.snapshot();
    const node = itemRow(body, { focusKey: key, className: "orbit-board-review", onOpen: () => { void this.plugin.run("Open document", () => this.plugin.openNote(row.path), null, this); } });
    node.dataset.path = row.path; node.dataset.state = row.state;
    this.reviewCards.set(row.path, node);
    kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), icon, t(REVIEW_STATES[row.state]?.label || "Unknown"), tone);
    const title = kit.cell(node, "mod-title orbit-board-cell is-title");
    kit.el(title, "span", "orbit-board-title", friendly(row.title)).title = row.path;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (row.round > 1) inlineMark(marks, { text: t("Round {n}", { n: row.round }) });
    if (row.incomplete) inlineMark(marks, { icon: "hourglass", text: t(HELD_VERDICT_TEXT), tone: "warning" });
    if (comments) inlineMark(marks, { icon: "message-square", text: String(comments), label: t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) });
    const folder = row.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(part => friendly(part)).join(" › ");
    const where = kit.cell(node, "mod-meta orbit-board-cell is-folder", folder);
    where.title = row.path;
    const people = kit.cell(node, "mod-icon orbit-board-cell is-people");
    this.renderPeople(people, row.reviewers || [], snapshot, { max: 3 });
    people.setAttribute("aria-label", t("{field}: {value}", { field: t("Reviewers"), value: (row.reviewers || []).map(login => `@${login}`).join(", ") || "—" }));
    timeCell(node, row.updated);
    const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const steps = row.next.filter(to => to !== "pending");
    if (steps.length) reviewSteps(actions, row, { app, steps, focusKey: key, report: (text, result) => this.reviewReport(row.path, text, result), onDone: to => this.reviewMoved(row.path, to) });
    const trajectory = kit.iconButton(actions, { icon: "git-graph", label: t("Review trajectory"), size: "small", onClick: () => { void this.plugin.run("Review trajectory", () => openTrajectory(app, row.path), null, this); } });
    trajectory.dataset.focusKey = `${key}-trajectory`; trajectory.dataset.action = "trajectory";
    const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(this.plugin, this.reviewMenu(row), event, more, this) });
    more.dataset.focusKey = `${key}-more`; more.dataset.action = "more"; more.setAttribute("aria-haspopup", "menu");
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

  reviewMoved(path, to) {
    this.flashReview = { path, state: to, until: Date.now() + 5000 };
    if (to === "approved") this.setFolded("reviews:approved", false, "reviews");
    const document = this.contentEl.ownerDocument, active = document.activeElement;
    if (!active || active === document.body || this.board.contains(active)) this.pendingFocusKey = `review:${path}`;
    this.refreshSafely?.(true);
  },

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

  revealReview() {
    const flash = this.flashReview, focus = this.focusReview, view = this.contentEl.ownerDocument.defaultView;
    this.focusReview = "";
    if (flash && Date.now() > flash.until) this.flashReview = null;
    const moved = flash && this.reviewCards.get(flash.path);
    if (moved && moved.dataset.state === flash.state) { this.flashReview = null; this.flashCard(moved); }
    const node = focus && this.reviewCards.get(focus);
    if (!node) return;
    this.flashCard(node);
    const { frameScheduler } = require("../../orbit-core/runtime/frame");
    frameScheduler(view).write(() => { if (node.isConnected) { node.scrollIntoView?.({ block: "nearest" }); node.focus?.({ preventScroll: true }); } });
  },

  flashCard(node) {
    node.classList.add("is-flash");
    const timers = this.reviewFlashTimers ||= new Set();
    const timer = setTimeout(() => { timers.delete(timer); node.classList.remove("is-flash"); }, REVIEW_FLASH_MS);
    timers.add(timer);
  },

  clearReviewTimers() {
    for (const timer of this.reviewFlashTimers || []) clearTimeout(timer);
    this.reviewFlashTimers?.clear();
    for (const entry of this.reviewNotes?.values() || []) clearTimeout(entry.timer);
  },
};

module.exports = { reviewsPanel, waitingFor, refusal, INVOLVED, REVIEW_FLASH_MS };
