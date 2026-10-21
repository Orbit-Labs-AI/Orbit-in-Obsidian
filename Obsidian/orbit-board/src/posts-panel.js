"use strict";

// Discussions tab ("讨论"): OrbitBoardView methods applied by plugin.js. One scroll region of topic cards, newest
// activity first, under a sticky kind filter (all, tasks, mentions, decisions, documents) with counts. A card is a
// kit card: kind chip, title, breadcrumb, participants, last activity, and the thread folded to its latest two
// comments. The card body opens the document; panel-right-open opens details (task, decision) or the comments page.
// Topics and threads come from the Orbit Comments API; without it the tab shows one muted line. Journal IDs and
// hashes never reach the visible UI. Settled (packed) threads and decision discussions load from a row at the end.
const { t } = require("../../orbit-collab-core/i18n");
const { element, iconButton, conflicted, friendly, richText, renderMarkdown, errorText, COMMENTS_MISSING, commentsApi, commentsPlaceholder, relativeTime } = require("./ui");
const { olderRow, coldTopics, thawTopics } = require("./decisions-panel");

const KINDS = [["all", "All"], ["task", "Tasks"], ["mention", "Mentions"], ["decision", "Decisions"], ["document", "Documents"]];
const CHIPS = { task: ["Task", "blue"], mention: ["Mention", "purple"], decision: ["Decision", "orange"], document: ["Document", "green"] };
// Participants shown as avatars; latest comments kept visible while a thread is folded.
const AVATARS = 4, PEEK = 2;
const stamp = record => String(record?.history?.at?.(-1)?.at || "");
const newest = (a, b) => a < b ? 1 : a > b ? -1 : 0;

// Mentions and requests are task-kind comment topics whose source is a mention block.
function sectionOf(topic) {
  if (["mention", "request"].includes(topic.kind) || topic.kind === "task" && ["mention", "request"].includes(topic.record?.nativeKind)) return "mention";
  return ["decision", "document"].includes(topic.kind) ? topic.kind : "task";
}
// Legacy deleted markers are not activity.
function lastActivity(topic) {
  return String(topic.lastActivity || topic.comments.filter(comment => !comment.values.deleted).reduce((latest, comment) => stamp(comment) > latest ? stamp(comment) : latest, ""));
}
// Avatars show who is talking, most recent first; conflicted and deleted bodies stay out of the summary.
function authorsOf(topic) {
  const ordered = topic.comments.filter(comment => comment.values.owner && !conflicted(comment) && !comment.values.deleted).sort((a, b) => newest(stamp(a), stamp(b)));
  return [...new Set(ordered.map(comment => comment.values.owner))];
}
function titleOf(topic, path) {
  if (!topic.record) return t("Unavailable topic");
  // A whole-document thread has no quote; its current file name reads better than a path.
  if (topic.topicKind === "document" && !topic.record.values?.anchor?.quote) return friendly(path.split("/").at(-1).replace(/\.md$/i, "")) || t("Untitled topic");
  return friendly(richText({ values: { title: topic.title } })).trim() || t("Untitled topic");
}
// Breadcrumb: parent folder › file › heading path; the full vault path is too long for a row.
// A top heading that repeats the file name (the usual H1) adds nothing and is dropped.
function trail(path, headings = []) {
  const segments = path.replace(/\.md$/i, "").split("/").filter(Boolean).slice(-2);
  const file = friendly(String(segments.at(-1) || "")).trim(), parts = headings.map(part => friendly(String(part)).trim());
  if (parts[0] && parts[0] === file) parts.shift();
  return [...segments.map(part => friendly(String(part)).trim()), ...parts].filter(Boolean).join(" › ");
}

const postsPanel = {
  renderPosts(snapshot) {
    const comments = commentsApi(this.app || this.plugin.app), filter = this.state.filters.assignee;
    // Layout contract: one scrolling list whose filter bar stays on top.
    this.board.classList.add("is-scroll"); this.board.classList.remove("is-lanes");
    if (typeof comments?.topics !== "function") { commentsPlaceholder(this.board); return; }
    // The provider hides threads whose source moved into an archive; their journal entries stay.
    let found;
    try { found = comments.topics({ member: filter, text: this.state.filters.query }) || []; }
    catch (error) { element(this.board, "p", "orbit-ui-empty", errorText(error)); return; }
    // Discussions have one order, newest activity first ("activity" in the view options).
    const order = this.sortFor?.("posts") || "activity";
    // A topic left with nothing to read (all of it deleted) is not listed, except right after the member deleted it:
    // then its card stays where it was, also when a deletion receipt hid the whole thread, and its row offers Undo.
    const service = this.plugin.provider()?.comments;
    const pending = topic => { try { return typeof service?.pendingUndo === "function" && service.pendingUndo((topic.comments || []).map(comment => comment.id)); } catch { return null; } };
    const live = topic => topic.comments?.some(comment => !comment.values.deleted);
    const listed = found.filter(topic => live(topic) || pending(topic))
      .map(topic => ({ ...topic, topicKind: topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), section: sectionOf(topic), last: lastActivity(topic), ghost: !live(topic) }));
    const keys = new Set(listed.map(topic => `${topic.topicKind}:${topic.id}`));
    for (const [key, topic] of this.postsShown || []) if (!keys.has(key) && pending(topic)) listed.push({ ...topic, ghost: true });
    this.postsShown = new Map(listed.map(topic => [`${topic.topicKind}:${topic.id}`, topic.ghost && this.postsShown?.get(`${topic.topicKind}:${topic.id}`) || topic]));
    const topics = listed.sort((a, b) => order === "activity" ? newest(a.last, b.last) : 0);
    const kind = KINDS.some(([value]) => value === this.postsKind) ? this.postsKind : "all";
    const bar = element(this.board, "div", "orbit-board-sticky orbit-board-posts-bar");
    const group = element(bar, "div", "orbit-ui-segmented orbit-board-posts-kinds");
    group.setAttribute("role", "group"); group.setAttribute("aria-label", t("Discussion kind"));
    for (const [value, label] of KINDS) {
      // A thread deleted a moment ago still shows its card, but it no longer counts.
      const total = topics.filter(topic => !topic.ghost && (value === "all" || topic.section === value)).length;
      const control = element(group, "button", "", label); control.type = "button";
      element(control, "span", "orbit-board-posts-count", String(total));
      control.setAttribute("aria-pressed", String(kind === value)); control.dataset.focusKey = `posts-kind:${value}`;
      control.addEventListener("click", () => { if (this.postsKind === value) return; this.postsKind = value; this.renderData(); });
    }
    const list = element(this.board, "div", "orbit-board-posts");
    const shown = kind === "all" ? topics : topics.filter(topic => topic.section === kind);
    for (const topic of shown) this.renderPostTopic(list, topic, snapshot, comments);
    if (!shown.length) element(list, "p", "orbit-ui-empty", topics.length ? "No discussions of this kind." : "No discussions match this member or search.");
    // Older discussions wait in packs; one row loads both threads and decisions. Without a member or search filter
    // the row names how many discussions they add under the chosen kind (an old task thread joins its task's card).
    const older = this.olderPosts(snapshot, kind), narrowed = Boolean(filter || this.state.filters.query.trim());
    if (older) olderRow(this, list, { key: "posts", label: "Show older discussions", countLabel: "Show {count} older discussions",
      count: narrowed ? 0 : older, items: ".orbit-board-post-open", narrowed, thaw: () => thawTopics(this.plugin, [{ kind: "thread" }, { kind: "decision" }]) });
  },

  // Packed discussions by the card each would add: a decision with comments, a task's comments (a mention's, when the
  // task is one), or a document thread. Index facts only; a soft-deleted thread may still count.
  olderPosts(snapshot, kind) {
    const topics = [...coldTopics(this.plugin, { kind: "thread" }), ...coldTopics(this.plugin, { kind: "decision" })];
    if (!topics.length) return 0;
    const keys = new Set(), tasks = new Map(snapshot.tasks.map(task => [task.id, task]));
    for (const topic of topics) {
      if (topic.kind === "decision" && !(topic.records || []).some(([record]) => record === "comment")) continue;
      const section = topic.kind === "decision" ? "decision" : !topic.taskId ? "document" : ["mention", "request"].includes(tasks.get(topic.taskId)?.nativeKind) ? "mention" : "task";
      if (kind === "all" || kind === section) keys.add(topic.kind === "decision" ? `decision:${topic.id}` : topic.taskId ? `task:${topic.taskId}` : `document:${topic.id}`);
    }
    return keys.size;
  },

  renderPostTopic(parent, topic, snapshot, comments) {
    const { id, section, topicKind: kind } = topic, path = topic.path ?? (topic.source?.path || topic.originalPath || "");
    const record = kind === "document" || !topic.record ? { id, values: { title: topic.title, note: path }, source: topic.source } : topic.record;
    const card = element(parent, "article", "orbit-ui-card orbit-board-post orbit-board-thread"), key = `${kind}:${id}`;
    card.dataset.kind = section; card.classList.toggle("is-ghost", Boolean(topic.ghost));
    const header = element(card, "div", "orbit-board-post-header");
    const [label, tone] = CHIPS[section] || CHIPS.task;
    element(header, "span", "orbit-ui-chip orbit-board-post-kind", label).dataset.tone = tone;
    // The title and breadcrumb form one button: Enter or a click opens the document, as does a click on the header.
    const main = element(header, "button", "orbit-board-post-open"); main.type = "button"; main.dataset.focusKey = `${key}-open`;
    renderMarkdown(this.app, element(main, "div", "orbit-board-post-title"), titleOf(topic, path), path, this.cardsOwner);
    // A decision has no source of its own; its linked task's note gives the context.
    const linked = kind === "decision" && topic.record?.values.taskId ? snapshot.tasks.find(task => task.id === topic.record.values.taskId && task.source?.path) : null;
    const crumbs = path ? trail(path, topic.headings || topic.record?.source?.headings || []) : linked ? trail(linked.source.path) : "";
    if (crumbs) element(main, "div", "orbit-board-post-path", crumbs);
    const meta = element(header, "div", "orbit-board-post-meta");
    const people = element(meta, "span", "orbit-board-post-people"), authors = authorsOf(topic), api = this.plugin.provider();
    for (const login of authors.slice(0, AVATARS)) api?.renderPerson?.(people, login);
    if (authors.length > AVATARS) element(people, "span", "orbit-board-post-extra", `+${authors.length - AVATARS}`);
    if (topic.last) {
      const time = element(meta, "time", "", relativeTime(topic.last)); time.setAttribute("datetime", topic.last);
      if (Number.isFinite(Date.parse(topic.last))) time.title = new Date(topic.last).toLocaleString();
    }
    const actions = element(header, "div", "orbit-ui-card-actions orbit-board-post-actions");
    const live = () => {
      const current = this.plugin.provider();
      if (!current) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      return current;
    };
    // Document navigation goes through the comment service that Orbit Comments registered with Identity.
    const service = () => {
      const current = live().comments;
      if (!current) throw new Error(t(COMMENTS_MISSING));
      return current;
    };
    // Reply opens the thread's composer at its end (a document thread takes replies; other topics new comments). An
    // archived decision's discussion is read-only, and a thread deleted a moment ago takes nothing new.
    const thread = this.postThread(card, record, kind, comments);
    const readOnly = topic.ghost || (kind === "decision" && Boolean(topic.record?.archived));
    if (typeof thread?.compose === "function" && !readOnly) iconButton(this.plugin, actions, "message-square-plus", kind === "document" ? "Reply" : "Write a comment", () => thread.compose()).dataset.focusKey = `${key}-reply`;
    // Details: the task or decision dialog; a document thread's details are the comments page.
    const details = kind === "document" ? () => service().open(id, { anchor: card }) : !topic.record ? null
      : kind === "decision" ? () => this.plugin.openDecision(id) : () => this.plugin.openTask(id);
    if (details) iconButton(this.plugin, actions, "panel-right-open", "Open details", details).dataset.focusKey = `${key}-details`;
    // The document: a thread's passage (scrolled and flashed by Orbit Comments), the item's source line, a journal
    // task's linked note, or a decision's linked task; a decision without one opens its details instead.
    const source = kind === "document" ? () => (typeof comments.reveal === "function" ? comments.reveal(id) : service().open(id, { source: true }))
      : topic.record?.source?.path ? () => live().workspace.openSource(id)
        : linked ? () => live().workspace.openSource(linked.id)
          : kind === "task" && topic.record?.values.note ? () => this.plugin.openNote(topic.record.values.note)
            : details;
    if (source) {
      header.classList.add("is-link");
      header.addEventListener("click", event => {
        // Links inside the title and the action buttons keep their own behavior.
        if (event.target?.closest?.("a, .orbit-board-post-actions")) return;
        void this.plugin.run("Open source document", source, main);
      });
    } else main.disabled = true;
  },

  // The view's discussion() hook protocol (hosts reused across renders, unused ones disposed by renderData). Posts
  // keep their own drafts and fold state, so folding a thread here does not change it on a task card.
  postThread(row, record, kind, comments) {
    row.dataset.orbitTopicId = record.id; row.dataset.orbitTopicKind = kind;
    const key = `${kind}:${record.id}:posts`, sourcePath = record.source?.path || record.values.note || "";
    let entry = this.discussions.get(key);
    if (entry && (entry.sourcePath !== sourcePath || entry.api !== comments)) { entry.cleanup(); this.discussions.delete(key); entry = null; }
    if (!entry) {
      const host = element(row, "div", "orbit-board-discussion-slot orbit-board-post-body");
      this.plugin.postDrafts ||= new Map();
      const cleanup = comments.renderDiscussion(host, { app: this.app || this.plugin.app, owner: this, topicKind: kind, topicId: record.id, sourcePath,
        drafts: this.plugin.postDrafts, notify: () => this.plugin.notify(), initiallyOpen: true, collapsed: true, peek: PEEK, foldStyle: "link" });
      entry = { host, cleanup, sourcePath, api: comments }; this.discussions.set(key, entry);
    } else { row.appendChild(entry.host); entry.cleanup.refresh?.(); }
    entry.used = true;
    return entry.cleanup;
  },
};

module.exports = { postsPanel };
