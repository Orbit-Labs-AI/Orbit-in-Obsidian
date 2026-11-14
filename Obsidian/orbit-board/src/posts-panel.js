"use strict";

// Discussions tab ("讨论", round Feature 12), the home of every comment thread: OrbitBoardView methods applied by
// plugin.js. Topics are grouped by document like the Mentions tab (one folding group per note: file icon, name, folder
// and count, folded until the member opens it, as this device remembers; topics without a document form one group per
// kind), newest comment first. A row says what the topic is (its kind), what it is about (a task's or decision's title,
// a document thread's passage under its heading trail), its latest comment on a second line, who talks and when; its
// thread opens inline under the row from the comment count, and Reply and Resolve show on hover. The Filter popover
// narrows by kind and to the note last open in an editor, Display chooses unresolved, resolved or all threads, and the
// Board search narrows by text. A click on a row goes where the topic lives: a document thread to its passage in the
// note, a task or mention to the task details, a decision to its details.
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { flashElement } = require("../../orbit-collab-core/reveal");
const {
  element, conflicted, friendly, errorText, commentsPlaceholder, commentsApi, collator, adminState, MENTION_KINDS, assigneesOf,
} = require("./ui");
const { itemRow, kindIcon, timeCell, threadLast, syncPanelGroups } = require("./rows");
const { olderRow, coldTopics, thawTopics } = require("./decisions-panel");
const { documentLifecycle, deletedThread, deletedDocument, boundDecision } = require("../../orbit-core/collab/notification-links");

// Each kind: its name and icon.
const KIND_ICONS = { task: ["Task", "list-checks"], mention: ["Mention", "at-sign"], decision: ["Decision", "vote"], document: ["Document", "file-text"] };
// Latest comments kept visible while an opened thread is folded.
const PEEK = 2;
// A comment's first line as plain text, for the row's second line.
const plainLine = text => friendly(String(text || "").replace(/<!--[\s\S]*?-->/g, "").replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`|^#+\s*|^\s*(?:[-*+>]|\d+[.)])\s+/gm, "")).split("\n").map(line => line.trim()).filter(Boolean).join(" ");
const stamp = record => String(record?.history?.at?.(-1)?.at || "");
const newest = (a, b) => a < b ? 1 : a > b ? -1 : 0;
const fileName = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");

// Mentions and requests are task-kind comment topics whose source is a mention block.
function sectionOf(topic) {
  if (MENTION_KINDS.includes(topic.kind) || topic.kind === "task" && MENTION_KINDS.includes(topic.record?.nativeKind)) return "mention";
  return ["decision", "document"].includes(topic.kind) ? topic.kind : "task";
}
// The newest live comment's creation time (edits and resolution do not count; legacy deleted markers are not comments).
// A topic with no live comment left (deleted a moment ago) keeps the provider's last activity.
const createdAt = record => String(record?.history?.[0]?.at || "");
function lastActivity(topic) {
  const live = (topic.comments || []).filter(comment => !comment.values?.deleted);
  return live.length ? live.reduce((latest, comment) => createdAt(comment) > latest ? createdAt(comment) : latest, "") : String(topic.lastActivity || "");
}
// The newest live comment (by its creation), for the row's second line.
function latestComment(topic) {
  const live = (topic.comments || []).filter(comment => !comment.values?.deleted && !conflicted(comment) && comment.values?.owner);
  return live.reduce((latest, comment) => !latest || createdAt(comment) > createdAt(latest) ? comment : latest, null);
}
// Avatars show who is talking, most recent first; conflicted and deleted bodies stay out of the summary.
function authorsOf(topic) {
  const ordered = topic.comments.filter(comment => comment.values.owner && !conflicted(comment) && !comment.values.deleted).sort((a, b) => newest(stamp(a), stamp(b)));
  return [...new Set(ordered.map(comment => comment.values.owner))];
}
// Every kind has a state (comments.js topicState): resolved when each live root comment of the topic is resolved; a
// document thread has one root. Providers before 0.0.6 report no `roots`: there only a document thread resolves.
const resolvedOf = topic => Array.isArray(topic.roots) ? Boolean(topic.resolved) : topic.topicKind === "document" && Boolean(topic.resolved ?? topic.record?.values?.resolved);
// The roots a click changes and who may click: Resolve takes the actor's own unresolved roots (only a comment's owner
// writes it), Reopen the actor's own resolved roots. A topic resolves at once only when the actor owns every open
// root; otherwise the label says that the others' comments stay open. The topic's person in charge (a task's owner
// or assignee, a decision's owner) closes the whole discussion instead (`close`): their own open roots resolve and,
// unless one of them is already the topic's newest comment, a resolved closing note becomes the newest root (`note`;
// comments.js topicState). While a closing note holds, only its author's Reopen changes the state (it reopens that
// note); everyone else reopens the discussion by commenting. The team's admins are in `responsible` for task and decision
// topics (comments.js, 0.0.9), so they close those the same way. A document thread started by someone else: an admin
// resolves or reopens its root (`admin`; the journal writes it in the root owner's name with an admin receipt).
function resolveTargets(topic, actor, admin = false) {
  if (!actor) return null;
  const resolved = resolvedOf(topic);
  const roots = Array.isArray(topic.roots) ? topic.roots : topic.topicKind === "document" && topic.record?.values
    ? [{ id: topic.id, owner: topic.record.values.owner, resolved: Boolean(topic.record.values.resolved), heads: topic.record.heads }] : [];
  if (topic.closedBy) {
    const closing = [...roots].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")) || a.id.localeCompare(b.id)).at(-1);
    return topic.closedBy === actor && closing ? { resolved: true, roots: [closing], partial: false, close: false, note: false } : null;
  }
  const changing = roots.filter(root => root.resolved === resolved), own = changing.filter(root => root.owner === actor);
  if (!resolved && own.length < changing.length && topic.topicKind !== "document" && Array.isArray(topic.responsible) && topic.responsible.includes(actor)) {
    const latest = topic.latest, last = Boolean(latest && !latest.values?.parentId && own.some(root => root.id === latest.id));
    return { resolved: false, roots: own, partial: false, close: true, note: !last };
  }
  if (!own.length) {
    if (!admin || topic.topicKind !== "document" || !changing.length) return null;
    return { resolved, roots: changing, partial: false, close: false, note: false, admin: true };
  }
  return { resolved, roots: own, partial: !resolved && own.length < changing.length, close: false, note: false };
}
// The document a topic belongs to: a thread's note, a mention's or task's source note, a journal task's linked note.
function documentOf(topic) {
  if (topic.topicKind === "decision") return "";
  return topic.path || topic.source?.path || topic.originalPath || topic.record?.values?.note || "";
}
// Position in its document: attached threads and sourced items by place; moved, ambiguous or detached ones last.
function placeOf(topic) {
  const source = topic.source || {};
  if (topic.topicKind === "document") {
    if (source.status !== undefined && !["attached", "pending"].includes(source.status)) return { order: Number.MAX_SAFE_INTEGER, lost: true };
    return { order: Number.isFinite(source.from) ? source.from : Number.isFinite(source.line) ? source.line * 1000 : Number.MAX_SAFE_INTEGER - 1, lost: false };
  }
  return { order: Number.isFinite(topic.record?.source?.line) ? topic.record.source.line * 1000 : Number.MAX_SAFE_INTEGER - 1, lost: false };
}
// Breadcrumb inside a group: the heading path; the group header already names the file.
function headingTrail(topic, path) {
  const file = friendly(fileName(path)).trim(), parts = (topic.headings || topic.record?.source?.headings || [])
    .map(part => friendly(typeof part === "string" ? part : part?.text ?? "").trim()).filter(Boolean);
  if (parts[0] && parts[0] === file) parts.shift();
  return parts.join(" › ");
}
// Topics tied to a deleted page leave the tab while it stays deleted (Posts has no archived view): a document thread on
// the page (Orbit Comments archives it; the lifecycle is checked too, for a Comments build that does not yet) and the
// discussion of a document-bound decision of that page. A restored page brings them back. Moved pages are followed.
function withoutDeletedPages(app, topics) {
  const lifecycle = documentLifecycle(app);
  if (!lifecycle || !Array.isArray(topics)) return topics || [];
  return topics.filter(topic => {
    const kind = topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task");
    if (kind === "document") return !deletedThread(app, topic.id, lifecycle) && !(topic.path && deletedDocument(app, topic.path, lifecycle));
    if (kind === "decision") return !(topic.record && !topic.record.archived && boundDecision(app, topic.record, lifecycle));
    return true;
  });
}
// Whether a topic concerns `login` (relevance.md, Posts): they wrote a live comment in it, another member mentioned them
// in a live comment, or they own the topic's record or are assigned to it (a decision's eligible voters). Mentions in
// the record's own text are not a relation. `mentionsOf(comment)` gives the logins a comment mentions.
function postRelated(topic, login, mentionsOf) {
  const live = (topic.comments || []).filter(comment => !comment.values?.deleted && !conflicted(comment));
  if (live.some(comment => comment.values.owner === login || (comment.values.owner !== login && mentionsOf(comment).includes(login)))) return true;
  const record = topic.record, value = record?.values || {};
  if (value.owner === login) return true;
  const kind = topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task");
  if (kind === "decision") return (value.eligible || []).includes(login);
  return kind === "task" && Boolean(record) && assigneesOf(record).includes(login);
}
// Opens a document thread at its passage through Orbit Comments (reveal takes { topicId, commentId } since 2026-10-22;
// earlier builds take the topic ID alone and have no displayQuote).
function revealThread(comments, topicId, commentId = "") {
  return typeof comments?.displayQuote === "function" ? comments.reveal({ topicId, commentId }) : comments.reveal(topicId);
}

const postsPanel = {
  renderPosts(snapshot) {
    const comments = commentsApi(this.app || this.plugin.app), filter = this.state.filters.assignee;
    if (typeof comments?.topics !== "function") { commentsPlaceholder(this.board); return; }
    // The provider hides threads whose source moved into an archive; their journal entries stay.
    let found;
    try { found = this.postTopics(snapshot, filter, this.state.filters.query); }
    catch (error) { kit.empty(this.board, { icon: "triangle-alert", text: errorText(error) }); return; }
    // A topic left with nothing to read (all of it deleted) is not listed, except right after the member deleted it:
    // then its row stays where it was, also when a deletion receipt hid the whole thread, and its thread offers Undo.
    const service = this.plugin.provider()?.comments;
    const pending = topic => { try { return typeof service?.pendingUndo === "function" && service.pendingUndo((topic.comments || []).map(comment => comment.id)); } catch { return null; } };
    const live = topic => topic.comments?.some(comment => !comment.values.deleted);
    const listed = found.filter(topic => live(topic) || pending(topic))
      .map(topic => ({ ...topic, topicKind: topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), section: sectionOf(topic), last: lastActivity(topic), ghost: !live(topic) }));
    const keys = new Set(listed.map(topic => `${topic.topicKind}:${topic.id}`));
    for (const [key, topic] of this.postsShown || []) if (!keys.has(key) && pending(topic)) listed.push({ ...topic, ghost: true });
    this.postsShown = new Map(listed.map(topic => [`${topic.topicKind}:${topic.id}`, topic.ghost && this.postsShown?.get(`${topic.topicKind}:${topic.id}`) || topic]));
    const filters = this.filtersOf("posts"), kinds = filters.kind || [], state = this.opt("state", "posts");
    const here = filters.here?.length ? this.plugin.lastNote || "" : "";
    const shown = listed.filter(topic => (state === "all" || resolvedOf(topic) === (state === "resolved")) && (!here || documentOf(topic) === here) && (!kinds.length || kinds.includes(topic.section)));
    // Older discussions wait in packs; one row loads both threads and decisions. Without a member or search filter
    // the row names how many discussions they add under the chosen kinds (an old task thread joins its task's row).
    const older = this.olderPosts(snapshot, kinds), narrowed = Boolean(filter || this.state.filters.query.trim());
    const compact = this.opt("density", "posts") === "compact", lang = language();
    const olderCount = narrowed ? 0 : older, olderBusy = Boolean(this.olderLoading?.has("posts"));
    const app = this.app || this.plugin.app, isAdmin = adminState(app).admin;
    const canResolve = typeof service?.resolve === "function";
    const memberLabels = new Map((snapshot.members || []).map(m => [m.id, m.values?.label || ""]));
    const groups = new Map();
    if (shown.length) {
      for (const topic of shown) {
        const path = documentOf(topic), key = path ? `doc:${path}` : `kind:${topic.section}`;
        if (!groups.has(key)) groups.set(key, { key, path, section: topic.section, topics: [] });
        groups.get(key).topics.push(topic);
      }
    }
    const names = collator();
    const orderedGroups = [...groups.values()].map(group => ({ ...group, last: group.topics.reduce((latest, topic) => topic.last > latest ? topic.last : latest, "") }))
      .sort((a, b) => newest(a.last, b.last) || Number(!a.path) - Number(!b.path) || names.compare(fileName(a.path), fileName(b.path)));
    const groupSpecs = orderedGroups.map(group => {
      const key = `posts:${group.key}`;
      if (this.focusPost && group.topics.some(topic => topic.topicKind === this.focusPost.kind && topic.id === this.focusPost.id)) this.setFolded(key, false, "posts");
      const title = group.path ? friendly(fileName(group.path)) || t("Untitled document") : t({ decision: "Decisions", mention: "Mentions" }[group.section] || "Tasks");
      const count = group.topics.filter(topic => !topic.ghost).length;
      const folder = group.path.split("/").slice(0, -1).join("/");
      const icon = group.path ? "file-text" : KIND_ICONS[group.section]?.[1] || "list-checks";
      return {
        key,
        pageKey: key,
        datasetGroup: group.key,
        title,
        icon,
        iconKey: `post:${icon}`,
        folder: folder ? friendly(folder) : "",
        count,
        folded: true,
        items: () => group.topics.map(topic => ({ topic, place: placeOf(topic) }))
          .sort((a, b) => newest(a.topic.last, b.topic.last) || (group.path ? a.place.order - b.place.order : 0)),
        rowKey: ({ topic }) => `${topic.topicKind}:${topic.id}`,
        rowSig: ({ topic, place }) => {
          const latest = latestComment(topic), authors = authorsOf(topic);
          return JSON.stringify([
            topic.topicKind, topic.id, topic.title, topic.last, topic.ghost, resolvedOf(topic), place.lost,
            topic.source?.path, topic.record?.heads, topic.record?.archived, topic.record?.values?.anchor,
            (topic.comments || []).map(c => [c.id, c.heads, c.values?.deleted, c.values?.resolved, c.values?.text]),
            snapshot.actor, snapshot.canWrite, isAdmin, canResolve, compact, lang,
            authors.map(id => memberLabels.get(id) || ""), latest ? [latest.values?.owner, memberLabels.get(latest.values?.owner) || ""] : null,
          ]);
        },
        renderRow: (body, { topic, place }) => this.renderPostTopic(body, topic, snapshot, comments, place),
      };
    });
    syncPanelGroups(this, {
      mode: "posts", cols: "20px minmax(0, 1fr) 64px 76px", compact, className: "is-posts", detailCol: "2 / -1",
      groups: groupSpecs,
      empty: !shown.length ? { icon: "messages-square", text: t(listed.length ? "No discussions match these filters." : "No discussions match this member or search.") } : null,
      older: older ? {
        key: "posts",
        sig: JSON.stringify([olderCount, narrowed, olderBusy, lang]),
        render: host => olderRow(this, host, { key: "posts", label: "Show older discussions", countLabel: "Show {count} older discussions",
          count: olderCount, items: ".orbit-board-post", narrowed, thaw: () => thawTopics(this.plugin, [{ kind: "thread" }, { kind: "decision" }]) }),
      } : null,
    });
  },

  // Packed discussions by the row each would add: a decision with comments, a task's comments (a mention's, when the
  // task is one), or a document thread. Index facts only; a soft-deleted thread may still count.
  olderPosts(snapshot, kinds = []) {
    const topics = [...coldTopics(this.plugin, { kind: "thread" }), ...coldTopics(this.plugin, { kind: "decision" })];
    if (!topics.length) return 0;
    const keys = new Set(), tasks = new Map(snapshot.tasks.map(task => [task.id, task]));
    for (const topic of topics) {
      if (topic.kind === "decision" && !(topic.records || []).some(([record]) => record === "comment")) continue;
      const section = topic.kind === "decision" ? "decision" : !topic.taskId ? "document" : MENTION_KINDS.includes(tasks.get(topic.taskId)?.nativeKind) ? "mention" : "task";
      if (!kinds.length || kinds.includes(section)) keys.add(topic.kind === "decision" ? `decision:${topic.id}` : topic.taskId ? `task:${topic.taskId}` : `document:${topic.id}`);
    }
    return keys.size;
  },

  renderPostTopic(parent, topic, snapshot, comments, place = { lost: false }) {
    const { id, section, topicKind: kind } = topic, path = documentOf(topic), key = `${kind}:${id}`, api = this.plugin.provider();
    const record = kind === "document" || !topic.record ? { id, values: { title: topic.title, note: path }, source: topic.source } : topic.record;
    const navigate = this.postTarget(topic, comments);
    const row = itemRow(parent, { focusKey: `${key}-open`, className: "orbit-board-post orbit-board-thread", onOpen: navigate ? () => { void this.plugin.run("Open discussion", navigate, null, this); } : null });
    row.dataset.kind = section; row.classList.toggle("is-ghost", Boolean(topic.ghost)); row.classList.toggle("is-resolved", resolvedOf(topic));
    const [label, icon] = KIND_ICONS[section] || KIND_ICONS.task;
    kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), icon, t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    // A document thread is about its passage (under its heading trail); other topics about their item.
    const trail = kind === "decision" ? "" : headingTrail(topic, path);
    if (trail) kit.el(title, "span", "orbit-board-trail", trail);
    const about = kind === "document" ? plainLine(topic.record?.values?.anchor?.quote) || t(topic.record?.values?.anchor?.kind === "document" ? "Whole document" : "Passage")
      : plainLine(topic.title) || t("Untitled topic");
    kit.el(title, "span", "orbit-board-title", about).title = about;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (place.lost) kindIcon(marks, "triangle-alert", t("Passage not found"), "orange");
    if (resolvedOf(topic)) kindIcon(marks, "circle-check", t("Resolved"), "green");
    // The thread opens inline under the row from its comment count; it keeps its own drafts and fold state here.
    const thread = this.postThread(row, record, kind, comments, marks);
    const authors = authorsOf(topic);
    this.renderPeople(kit.cell(row, "mod-icon orbit-board-cell is-people"), authors, snapshot, { max: 3 });
    timeCell(row, topic.last);
    const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    // Reply opens the thread's composer at its end (a document thread takes replies; other topics new comments). An
    // archived decision's discussion is read-only, and a thread deleted a moment ago takes nothing new.
    const readOnly = topic.ghost || (kind === "decision" && Boolean(topic.record?.archived));
    if (typeof thread?.compose === "function" && !readOnly) kit.iconButton(actions, { icon: "message-square-plus", label: t(kind === "document" ? "Reply" : "Write a comment"), size: "small", onClick: () => thread.compose() }).dataset.focusKey = `${key}-reply`;
    // Resolve and Reopen for every kind, as in the thread's hover actions: the owners of the roots that would change
    // write them (a document thread's starter; in a task or decision topic each member their own conversations).
    const admin = adminState(this.app || this.plugin.app);
    const targets = !readOnly && typeof api?.comments?.resolve === "function" ? resolveTargets(topic, api?.getActor?.(), admin.admin) : null;
    if (targets) {
      const { resolved, roots, partial, close, note } = targets;
      // The topic's revision is read before each write: a document thread's root is the topic itself.
      const revisionNow = () => { try { return api.comments.revision?.(kind, id) || {}; } catch { return {}; } };
      const text = resolved ? "Reopen" : close ? "Resolve discussion" : partial ? "Resolve my comments" : "Mark as resolved";
      const control = kit.iconButton(actions, { icon: resolved ? "rotate-ccw" : "check-circle-2", label: t(text), size: "small", onClick: () => { void this.plugin.run(text, async () => {
        for (const root of roots) {
          const current = kind === "document" ? null : api.get?.("comment", root.id);
          await api.comments.resolve(root.id, !resolved, { ...revisionNow(), expectedHeads: kind === "document" ? root.heads : current?.heads || root.heads });
        }
        if (note) {
          // The closing note: a new root of the person in charge, resolved at once, so it is the topic's newest root.
          const added = await api.comments.add({ topicKind: kind, topicId: id, text: t("Marked this discussion as resolved."), ...revisionNow() });
          const written = added?.id ? api.get?.("comment", added.id) || added : null;
          if (written) await api.comments.resolve(written.id, true, { ...revisionNow(), expectedHeads: written.heads || [] });
        }
        this.plugin.notify();
      }, control, this); } });
      control.dataset.focusKey = `${key}-resolve`;
      if (partial) control.setAttribute("aria-label", t("Resolve your comments; the others' comments stay open until their authors resolve them."));
      if (close) control.setAttribute("aria-label", t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it."));
      if (targets.admin) control.setAttribute("aria-label", t(resolved ? "Reopen this thread as an admin." : "Resolve this thread as an admin."));
    }
    // The latest comment on a second line: who said what.
    const latest = latestComment(topic);
    if (latest && this.opt("density", "posts") !== "compact") {
      const line = kit.cell(row, "mod-detail orbit-board-cell is-latest");
      kit.el(line, "span", "orbit-board-latest-author", this.memberLabel?.(latest.values.owner) || `@${latest.values.owner}`);
      kit.el(line, "span", "", plainLine(latest.values.text));
    }
    threadLast(row);
    return row;
  },

  // Where a row leads (the navigation matrix): a document thread to its passage in the note, a task or mention to the
  // task details, a decision to its details.
  postTarget(topic, comments) {
    const { id, topicKind: kind } = topic;
    if (kind === "document") return typeof comments?.reveal === "function" ? () => revealThread(comments, id) : null;
    if (!topic.record) return null;
    return kind === "decision" ? () => this.plugin.openDecision(id) : () => this.plugin.openTask(id);
  },

  // Shows one topic's row (Board API openThread): its group is open (renderPostGroup), the row scrolls into view and
  // flashes, and its thread opens at `commentId` when given. Returns the row, or null when the tab does not list it.
  revealPost(kind, id, commentId = "") {
    const row = [...this.board.querySelectorAll(".orbit-board-post")].find(node => node.dataset.orbitTopicId === id && node.dataset.orbitTopicKind === kind);
    if (!row) return null;
    if (this.focusPost?.kind === kind && this.focusPost.id === id) this.focusPost = null;
    flashElement(row, { block: "center" });
    const thread = this.discussions.get(`${kind}:${id}:posts`)?.cleanup;
    if (commentId && typeof thread?.focus === "function" && thread.focus.length >= 1) setTimeout(() => thread.focus(commentId), 120);
    return row;
  },

  // The view's discussion() hook protocol (hosts reused across renders, unused ones disposed by renderData). Posts
  // keep their own drafts and fold state, so folding a thread here does not change it on a task row. The thread's
  // toggle (its comment count) joins the row's marks.
  postThread(row, record, kind, comments, marks) {
    row.dataset.orbitTopicId = record.id; row.dataset.orbitTopicKind = kind;
    const key = `${kind}:${record.id}:posts`, sourcePath = record.source?.path || record.values.note || "";
    let entry = this.discussions.get(key);
    if (entry && (entry.sourcePath !== sourcePath || entry.api !== comments)) { entry.cleanup(); this.discussions.delete(key); entry = null; }
    if (!entry) {
      const host = element(row, "div", "orbit-board-discussion-slot orbit-board-post-body");
      this.plugin.postDrafts ||= new Map();
      const cleanup = comments.renderDiscussion(host, { app: this.app || this.plugin.app, owner: this, topicKind: kind, topicId: record.id, sourcePath,
        drafts: this.plugin.postDrafts, notify: () => this.plugin.notify(), collapsed: true, peek: PEEK, foldStyle: "link" });
      entry = { host, cleanup, sourcePath, api: comments }; this.discussions.set(key, entry);
    } else { row.appendChild(entry.host); entry.cleanup.refresh?.(); }
    if (marks && entry.cleanup.toggle) { marks.appendChild(entry.cleanup.toggle); entry.cleanup.toggle.dataset.focusKey = `${key}-comment`; entry.host.classList.add("has-external-toggle"); }
    entry.used = true;
    return entry.cleanup;
  },
};

module.exports = { postsPanel, revealThread, withoutDeletedPages, postRelated };
