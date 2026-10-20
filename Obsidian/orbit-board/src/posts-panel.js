"use strict";

// Posts tab: OrbitBoardView methods applied by plugin.js. Topics are partitioned into
// Tasks / Mentions / Decisions / Documents and sorted by latest activity; each topic body is
// the shared inline discussion thread. Journal IDs and hashes never reach the visible UI.
// Topics and threads come from the Orbit Comments API; without it the tab shows one muted line.
const { t } = require("../../orbit-collab-core/i18n");
const { element, iconButton, conflicted, friendly, richText, renderMarkdown, errorText, COMMENTS_MISSING, commentsApi, commentsPlaceholder, relativeTime } = require("./ui");

const SECTIONS = [["task", "Tasks"], ["mention", "Mentions"], ["decision", "Decisions"], ["document", "Documents"]];
const BADGES = { task: "Task discussion", mention: "Mention discussion", decision: "Decision discussion", document: "Document discussion" };
// Latest root threads kept visible per topic; earlier ones fold behind one "show earlier" control.
const AVATARS = 4, LATEST = 3;
const stamp = record => String(record?.history?.at?.(-1)?.at || "");
const newest = (a, b) => a < b ? 1 : a > b ? -1 : 0;

// Mentions and requests are task-kind comment topics whose source is a mention block.
function sectionOf(topic) {
  if (["mention", "request"].includes(topic.kind) || topic.kind === "task" && ["mention", "request"].includes(topic.record?.nativeKind)) return "mention";
  return ["decision", "document"].includes(topic.kind) ? topic.kind : "task";
}
function lastActivity(topic) {
  return String(topic.lastActivity || topic.comments.reduce((latest, comment) => stamp(comment) > latest ? stamp(comment) : latest, ""));
}
// Avatars show who is talking, most recent first; conflicted bodies stay out of the summary.
function authorsOf(topic) {
  const ordered = topic.comments.filter(comment => comment.values.owner && !conflicted(comment)).sort((a, b) => newest(stamp(a), stamp(b)));
  return [...new Set(ordered.map(comment => comment.values.owner))];
}
function titleOf(topic, path) {
  if (!topic.record) return t("Unavailable topic");
  // A whole-document thread has no quote; its current file name reads better than a path.
  if (topic.topicKind === "document" && !topic.record.values?.anchor?.quote) return friendly(path.split("/").at(-1).replace(/\.md$/i, "")) || t("Untitled topic");
  return friendly(richText({ values: { title: topic.title } })).trim() || t("Untitled topic");
}
// Breadcrumb: parent folder › file › heading path; the full vault path is too long for a row.
function trail(path, headings = []) {
  const segments = path.replace(/\.md$/i, "").split("/").filter(Boolean).slice(-2);
  return [...segments, ...headings].map(part => friendly(String(part)).trim()).filter(Boolean).join(" › ");
}

const postsPanel = {
  renderPosts(snapshot) {
    const comments = commentsApi(this.app || this.plugin.app), filter = this.state.filters.assignee;
    if (typeof comments?.topics !== "function") { commentsPlaceholder(this.board); return; }
    // The provider hides threads whose source moved into an archive; their journal entries stay.
    let found;
    try { found = comments.topics({ member: filter, text: this.state.filters.query }) || []; }
    catch (error) { element(this.board, "p", "orbit-board-empty", errorText(error)); return; }
    const topics = found
      // A topic whose every comment was deleted has nothing left to read.
      .filter(topic => topic.comments?.some(comment => !comment.values.deleted))
      .map(topic => ({ ...topic, topicKind: topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), section: sectionOf(topic), last: lastActivity(topic) }))
      .sort((a, b) => newest(a.last, b.last));
    // The relevance member is the shared member filter; "@me" is the current actor.
    const who = filter === "@me" ? snapshot.actor : filter, alias = snapshot.members.find(member => member.id === who)?.values?.label;
    element(this.board, "p", "orbit-board-help orbit-board-post-scope", !filter ? t("All discussions · {count} topics", { count: topics.length })
      : filter === "@unassigned" ? t("Unassigned · {count} topics", { count: topics.length })
        : t("Related to {member} · {count} topics", { member: alias || (who ? `@${who}` : t("Unknown")), count: topics.length }));
    for (const [section, label] of SECTIONS) {
      const items = topics.filter(topic => topic.section === section);
      if (!items.length) continue;
      const group = element(this.board, "details", "orbit-board-column orbit-board-post-section");
      group.open = !this.folded.get(`posts:${section}`);
      group.addEventListener("toggle", () => this.folded.set(`posts:${section}`, !group.open));
      const summary = element(group, "summary", "orbit-board-column-header");
      summary.dataset.focusKey = `posts:${section}`;
      element(summary, "h3", "", label); element(summary, "span", "orbit-board-count", items.length);
      for (const topic of items) this.renderPostTopic(group, topic, snapshot, comments);
    }
    if (!topics.length) element(this.board, "p", "orbit-board-empty", "No discussions match this member or search.");
  },

  renderPostTopic(parent, topic, snapshot, comments) {
    const { id, section, topicKind: kind } = topic, path = topic.path ?? (topic.source?.path || topic.originalPath || "");
    const record = kind === "document" || !topic.record ? { id, values: { title: topic.title, note: path }, source: topic.source } : topic.record;
    const row = element(parent, "article", "orbit-board-thread"), key = `${kind}:${id}`;
    row.dataset.kind = section;
    const header = element(row, "div", "orbit-board-post-header");
    element(header, "span", "orbit-board-chip orbit-board-post-kind", BADGES[section]);
    const main = element(header, "div", "orbit-board-post-main");
    renderMarkdown(this.app, element(main, "div", "orbit-board-post-title"), titleOf(topic, path), path, this.cardsOwner);
    // A decision has no source of its own; its linked task's note gives the context.
    const linked = kind === "decision" && topic.record?.values.taskId ? snapshot.tasks.find(task => task.id === topic.record.values.taskId && task.source?.path) : null;
    const crumbs = path ? trail(path, topic.headings || topic.record?.source?.headings || []) : linked ? trail(linked.source.path) : "";
    if (crumbs) element(main, "div", "orbit-board-post-path", crumbs);
    const meta = element(header, "div", "orbit-board-post-meta");
    const people = element(meta, "span", "orbit-board-post-people"), authors = authorsOf(topic), api = this.plugin.provider();
    for (const login of authors.slice(0, AVATARS)) api?.renderPerson?.(people, login);
    if (authors.length > AVATARS) element(people, "span", "orbit-board-post-extra", `+${authors.length - AVATARS}`);
    if (topic.last) element(meta, "time", "", relativeTime(topic.last)).setAttribute("datetime", topic.last);
    const actions = element(header, "div", "orbit-board-post-actions");
    // The thread toggle carries the comment count; replying happens inline under each comment
    // or through the thread's own "Write a comment" control at its end.
    this.postThread(row, record, kind, actions, comments);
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
    const control = (icon, label, suffix, action) => { iconButton(this.plugin, actions, icon, label, action).dataset.focusKey = `${key}-${suffix}`; };
    if (kind === "document") control("external-link", "Open comment view", "open", () => service().open(id, { anchor: row }));
    else if (topic.record) control("external-link", kind === "decision" ? "Open decision" : section === "mention" ? "Open mention" : "Open task", "open",
      () => kind === "decision" ? this.plugin.openDecision(id) : this.plugin.openTask(id));
    if (kind === "document" && path) control("arrow-up-right", "Open source", "source", () => service().open(id, { source: true }));
    else if (topic.record?.source?.path) control("arrow-up-right", "Open source", "source", () => live().workspace.openSource(id));
    else if (linked) control("arrow-up-right", "Open source", "source", () => live().workspace.openSource(linked.id));
    else if (kind === "task" && topic.record?.values.note) control("arrow-up-right", "Open linked note", "source", () => this.plugin.openNote(topic.record.values.note));
  },

  // The view's discussion() hook protocol (hosts reused across renders, unused ones disposed
  // by renderData) plus Posts display options: open by default, latest threads only, and the
  // composer only on request. Posts keep their own drafts/open state so collapsing a thread on
  // a task card does not hide it here.
  postThread(row, record, kind, actions, comments) {
    row.dataset.orbitTopicId = record.id; row.dataset.orbitTopicKind = kind;
    const key = `${kind}:${record.id}:posts`, sourcePath = record.source?.path || record.values.note || "";
    let entry = this.discussions.get(key);
    if (entry && (entry.sourcePath !== sourcePath || entry.api !== comments)) { entry.cleanup(); this.discussions.delete(key); entry = null; }
    if (!entry) {
      const host = element(row, "div", "orbit-board-discussion-slot orbit-board-post-body");
      this.plugin.postDrafts ||= new Map();
      const cleanup = comments.renderDiscussion(host, { app: this.app || this.plugin.app, owner: this, topicKind: kind, topicId: record.id, sourcePath,
        drafts: this.plugin.postDrafts, notify: () => this.plugin.notify(), initiallyOpen: true, showComposer: false, maxVisible: LATEST });
      entry = { host, cleanup, sourcePath, api: comments }; this.discussions.set(key, entry);
    } else { row.appendChild(entry.host); entry.cleanup.refresh?.(); }
    if (entry.cleanup.toggle) {
      actions.appendChild(entry.cleanup.toggle);
      entry.cleanup.toggle.dataset.focusKey = `${kind}:${record.id}-comment`;
      entry.host.classList.add("has-external-toggle");
    }
    entry.used = true;
  },
};

module.exports = { postsPanel };
