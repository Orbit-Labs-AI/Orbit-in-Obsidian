"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const {
  openTrajectory, reviewsApi, reviewSteps, performStep, doneText, REVIEW_STATES,
} = require("../../orbit-collab-core/trajectory");
const { MOVES, VERDICTS, waitsFor, HELD_VERDICT_TEXT } = require("../../orbit-collab-core/review-state");
const { pluginApi, friendly, inlineMark, errorText, collator, commentsApi, memberLabelMap, INVOLVED } = require("./ui");
const {
  kindIcon, rowAction, splitWaiting, waitingSpec, appOf, groupSpec, openDetailOf, panelRow,
  runView, syncPanel, wireMenu,
} = require("./rows");

const REVIEW_FLASH_MS = 1800;
const RECENT_MS = 30 * 86400000;

const REVIEW_GROUPS = [
  ["pending", "eye", "accent"], ["changes-requested", "pencil-line", "orange"],
  ["revised", "file-check-2", "blue"], ["approved", "circle-check", "green"],
];
const REQUEST_GROUP = ["requests", "git-pull-request", "purple"];

const notifyReviews = app => {
  const api = pluginApi(app, "orbit-notify");
  return api?.version === 1 && typeof api.reviewRequests === "function" ? api : null;
};
const waitingFor = (row, actor) => waitsFor(row, actor, row.requester || "");

function refusal(row, to) {
  if (!to || row.state === to) return "";
  if (!MOVES[row.state]?.includes(to)) {
    return to === "revised" ? "Only pages with requested changes can be marked as revised."
      : to === "pending" ? "Only approved pages can be reopened for review."
        : "Reopen the review before changing an approved page.";
  }
  return VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page.";
}

const reviewsPanel = {
  reviewMatches(row, snap, member = this.state.filters.assignee, query = this.state.filters.query) {
    const who = member === "@me" || member === INVOLVED ? snap.actor : member;
    const todo = member === "@me" ? this.notifyKeys?.("reviews", snap) || null : null;
    if (member === "@me" && !(todo?.has(`page:${row.path}`) || waitingFor(row, who))) return false;
    if (member && member !== "@me" && (!who || ![...row.reviewers, ...row.authors].includes(who))) return false;
    const q = String(query || "").trim().toLocaleLowerCase();
    return !q || [row.title, row.path].some(v => String(v || "").toLocaleLowerCase().includes(q));
  },
  reviewListed(path, member) {
    try {
      const row = (reviewsApi(appOf(this))?.list() || []).find(i => i.path === path);
      return Boolean(row) && this.reviewMatches(row, this.plugin.snapshot(), member, "");
    } catch { return false; }
  },
  reviewRequests(member = this.state.filters.assignee, query = this.state.filters.query) {
    if (member !== "@me") return [];
    let rows = [];
    try { rows = notifyReviews(appOf(this))?.reviewRequests() || []; } catch {}
    const q = String(query || "").trim().toLocaleLowerCase();
    return (Array.isArray(rows) ? rows : []).filter(r => typeof r?.id === "string" && (!q || [r.title, r.reason].some(v => String(v || "").toLocaleLowerCase().includes(q))));
  },
  reviewPages(snap) {
    const todo = this.notifyKeys?.("reviews", snap) || null;
    return (reviewsApi(appOf(this))?.list() || [])
      .filter(r => (todo ? todo.has(`page:${r.path}`) : waitingFor(r, snap.actor)) && this.reviewMatches(r, snap, "")).length;
  },
  reviewCount(snap) { return this.reviewPages(snap) + this.reviewRequests("@me").length; },

  renderReviews(snap) {
    const app = appOf(this), reviews = reviewsApi(app);
    const compact = this.opt("density", "reviews") === "compact", lang = language();
    const fail = (icon, text) => syncPanel(this, "reviews", { empty: { icon, text } });
    this.reviewCards = new Map();
    if (!reviews) { fail("file-check-2", t("Update and enable Orbit Identity first.")); return; }
    let rows = [];
    try { rows = reviews.list(); } catch (err) { fail("triangle-alert", errorText(err)); return; }
    const focus = this.focusReview || "", now = Date.now(), requests = this.reviewRequests();
    const shown = rows.filter(r => r.path === focus || this.reviewMatches(r, snap)), names = collator();
    const order = this.sortFor?.("reviews") === "title"
      ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("reviews", snap) || null : null;
    if (!shown.length && !requests.length && !waitingKeys) {
      fail("file-check-2", t(shown.length < rows.length ? "No reviews match these filters." : "No pages are waiting for review. Pages that name reviewers in Reviewer appear here."));
      return;
    }
    const comments = this.reviewComments(app), listDoc = this.board.ownerDocument, labels = memberLabelMap(snap);
    const lazyIcon = (icon, tone) => () => kindIcon(listDoc.createElement("span"), icon, "", tone);
    const pageSig = r => {
      const note = this.reviewNotes?.get(r.path);
      return JSON.stringify([
        r.path, r.state, r.title, r.round, r.updated, r.next, Boolean(r.incomplete), r.reviewers,
        (r.reviewers || []).map(id => labels.get(id) || ""), r.decisionId, comments.get(r.path) || 0,
        note?.text || "", note?.tone || "", compact, lang,
      ]);
    };
    const reqSig = r => JSON.stringify([r.id, r.title, r.reason, r.sender, compact, lang]);
    let groupSpecs;
    if (waitingKeys) {
      const joined = splitWaiting(this, "reviews", snap, [
        ...shown.filter(r => waitingKeys.has(`page:${r.path}`)).sort(order).map(page => ({ page })),
        ...requests.filter(r => waitingKeys.has(`request:${r.id}`)).map(request => ({ request })),
      ], i => [i.page ? `page:${i.page.path}` : `request:${i.request.id}`]);
      const waitingPages = new Set(joined.items.filter(i => i.page).map(i => i.page));
      const others = shown.filter(r => !waitingPages.has(r)).sort(order);
      const [, reqIcon, reqTone] = REQUEST_GROUP;
      const toneOf = r => REVIEW_GROUPS.find(([s]) => s === r.state) || REVIEW_GROUPS[0];
      const common = {
        rowKey: e => e.page ? `review:${e.page.path}` : `request:${e.request.id}`,
        rowSig: e => e.page ? pageSig(e.page) : reqSig(e.request),
        renderRow: (body, e) => e.request
          ? this.renderRequestRow(body, e.request, { icon: reqIcon, tone: reqTone })
          : this.renderReviewRow(body, e.page, { icon: toneOf(e.page)[1], tone: toneOf(e.page)[2], comments: comments.get(e.page.path) || 0 }),
      };
      const waitGroup = waitingSpec(this, { ...common, section: "reviews", key: "reviews:@waiting", iconKey: "review:inbox:accent", items: joined.items, entries: joined.entries });
      Object.defineProperty(waitGroup, "icon", { get: lazyIcon("inbox", "accent"), enumerable: true });
      groupSpecs = [
        waitGroup,
        ...(others.length ? [groupSpec("reviews", "@others", t("Other reviews involving you"), () => others.map(page => ({ page })), {
          ...common, iconFn: lazyIcon("file-check-2", "gray"), iconKey: "review:file-check-2:gray", count: others.length,
        })] : []),
      ];
    } else {
      groupSpecs = REVIEW_GROUPS.flatMap(([state, icon, tone]) => {
        let items = shown.filter(r => r.state === state), older = 0;
        if (state === "approved") {
          const recent = items.filter(r => now - r.updated <= RECENT_MS || r.path === focus);
          older = items.length - recent.length;
          items = recent;
        }
        if (!items.length) return [];
        if (focus && items.some(r => r.path === focus)) this.unfoldForVisit(`reviews:${state}`, "reviews");
        return [groupSpec("reviews", state, t(REVIEW_STATES[state].lane), () => [...items].sort(order), {
          iconFn: lazyIcon(icon, tone), iconKey: `review:${icon}:${tone}`, count: items.length,
          folded: state === "approved" && !items.some(r => r.path === focus),
          rowKey: r => `review:${r.path}`, rowSig: pageSig,
          renderRow: (body, r) => this.renderReviewRow(body, r, { icon, tone, comments: comments.get(r.path) || 0 }),
          tail: older ? body => kit.el(body, "p", "orbit-board-group-note", t("{count} approved earlier are not shown.", { count: older })) : null,
          tailSig: older ? `${older}:${lang}` : "",
        })];
      });
      if (requests.length) {
        const [key, icon, tone] = REQUEST_GROUP;
        groupSpecs.push(groupSpec("reviews", key, t("Pull requests waiting for your review"), requests, {
          iconFn: lazyIcon(icon, tone), iconKey: `review:${icon}:${tone}`, folded: false,
          rowKey: r => `request:${r.id}`, rowSig: reqSig, renderRow: (body, r) => this.renderRequestRow(body, r, { icon, tone }),
        }));
      }
    }
    const listState = syncPanel(this, "reviews", { groups: groupSpecs });
    for (const e of listState.groups.values()) for (const n of e.rows.values()) if (n.dataset.path) this.reviewCards.set(n.dataset.path, n);
    this.revealReview();
  },

  renderRequestRow(body, row, { icon, tone }) {
    const app = appOf(this), key = `request:${row.id}`;
    const open = () => runView(this, "Open pull request", () => notifyReviews(app)?.openReviewRequest(row.id));
    const { row: node, actions } = panelRow(this, body, {
      focusKey: key, className: "orbit-board-review is-request", onOpen: open,
      kind: { icon, label: t("Pull request"), tone }, title: row.title, meta: row.reason, people: null, num: "",
    });
    node.dataset.request = row.id;
    rowAction(actions, `${key}-open`, { icon: "external-link", label: t("Open pull request"), action: "open", onClick: open });
    return node;
  },

  reviewComments(app) {
    const counts = new Map(), comments = commentsApi(app);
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
    const app = appOf(this), key = `review:${row.path}`, snap = this.plugin.snapshot();
    const { row: node, marks, actions } = panelRow(this, body, {
      focusKey: key, className: "orbit-board-review",
      onOpen: () => runView(this, "Open document", () => this.plugin.openNote(row.path)),
      kind: { icon, label: t(REVIEW_STATES[row.state]?.label || "Unknown"), tone },
      title: friendly(row.title), titleTip: row.path,
      meta: row.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(friendly).join(" › "), metaTip: row.path,
      people: row.reviewers || [], snapshot: snap,
      peopleLabel: t("{field}: {value}", { field: t("Reviewers"), value: (row.reviewers || []).map(l => `@${l}`).join(", ") || "—" }),
      time: row.updated,
    });
    node.dataset.path = row.path;
    node.dataset.state = row.state;
    this.reviewCards.set(row.path, node);
    if (row.round > 1) inlineMark(marks, { text: t("Round {n}", { n: row.round }) });
    if (row.incomplete) inlineMark(marks, { icon: "hourglass", text: t(HELD_VERDICT_TEXT), tone: "warning" });
    if (comments) inlineMark(marks, { icon: "message-square", text: String(comments), label: t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) });
    const steps = row.next.filter(to => to !== "pending");
    if (steps.length) {
      reviewSteps(actions, row, { app, steps, focusKey: key, report: (text, res) => this.reviewReport(row.path, text, res), onDone: to => this.reviewMoved(row.path, to) });
    }
    rowAction(actions, `${key}-trajectory`, {
      icon: "git-graph", label: t("Review trajectory"), action: "trajectory",
      onClick: () => runView(this, "Review trajectory", () => openTrajectory(app, row.path)),
    });
    wireMenu(this, node, actions, key, () => this.reviewMenu(row));
    this.renderReviewNote(row.path, node);
    return node;
  },

  reviewMenu(row) {
    const app = appOf(this);
    return [
      { title: "Open document", icon: "file-text", action: () => this.plugin.openNote(row.path) },
      ...(row.decisionId ? [{ title: "Open review decision", icon: "vote", action: () => openDetailOf(this, "decision", row.decisionId) }] : []),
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
    if (refused) { this.reviewReport(row.path, t(refused), "error"); return; }
    try {
      await performStep(appOf(this), row, to);
      this.reviewReport(row.path, doneText(to), "success");
      this.reviewMoved(row.path, to);
    } catch (err) { this.reviewReport(row.path, errorText(err), "error"); }
  },

  reviewMoved(path, to) {
    this.flashReview = { path, state: to, until: Date.now() + 5000 };
    if (to === "approved") this.setFolded("reviews:approved", false, "reviews");
    const doc = this.contentEl.ownerDocument, active = doc.activeElement;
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
          if (this.reviewNotes.get(path) === entry) { this.reviewNotes.delete(path); this.renderReviewNote(path); }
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
    const flash = this.flashReview, focus = this.focusReview;
    this.focusReview = "";
    if (flash && Date.now() > flash.until) this.flashReview = null;
    const moved = flash && this.reviewCards.get(flash.path);
    if (moved && moved.dataset.state === flash.state) { this.flashReview = null; this.flashCard(moved); }
    const node = focus && this.reviewCards.get(focus);
    if (!node) return;
    this.flashCard(node);
    require("../../orbit-core/runtime/frame").frameScheduler(this.contentEl.ownerDocument.defaultView).write(() => {
      if (node.isConnected) { node.scrollIntoView?.({ block: "nearest" }); node.focus?.({ preventScroll: true }); }
    });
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

module.exports = { REVIEW_FLASH_MS, refusal, reviewsPanel, waitingFor };
