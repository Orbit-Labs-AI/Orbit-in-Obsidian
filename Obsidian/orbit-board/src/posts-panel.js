"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { flashElement } = require("../../orbit-core/collab/flash");
const {
  element, conflicted, friendly, errorText, COMMENTS_MISSING, commentsApi, collator, adminState, MENTION_KINDS, assigneesOf,
} = require("./ui");
const { itemRow, kindIcon, timeCell, threadLast, syncPanelGroups } = require("./rows");
const { olderRow, coldTopics, thawTopics } = require("./decisions-panel");
const { documentLifecycle, deletedThread, deletedDocument, boundDecision } = require("../../orbit-core/collab/notification-links");

const KIND_ICONS = { task: ["Task", "list-checks"], mention: ["Mention", "at-sign"], decision: ["Decision", "vote"], document: ["Document", "file-text"] };
const inlineMark = (parent, options) => require("../../orbit-core/ui/controls").inlineMark(parent, options);
const topicKey = topic => require("../../orbit-collab-core/notify-sections").topicKey(topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), topic.id);
const PEEK = 2;
const plainLine = text => friendly(String(text || "").replace(/<!--[\s\S]*?-->/g, "").replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`|^#+\s*|^\s*(?:[-*+>]|\d+[.)])\s+/gm, "")).split("\n").map(line => line.trim()).filter(Boolean).join(" ");
const stamp = record => String(record?.history?.at?.(-1)?.at || "");
const newest = (a, b) => a < b ? 1 : a > b ? -1 : 0;
const fileName = path => String(path || "").split("/").at(-1).replace(/\.md$/i, "");

function sectionOf(topic) {
  if (MENTION_KINDS.includes(topic.kind) || topic.kind === "task" && MENTION_KINDS.includes(topic.record?.nativeKind)) return "mention";
  return ["decision", "document"].includes(topic.kind) ? topic.kind : "task";
}
const createdAt = record => String(record?.history?.[0]?.at || "");
function lastActivity(topic) {
  const live = (topic.comments || []).filter(comment => !comment.values?.deleted);
  return live.length ? live.reduce((latest, comment) => createdAt(comment) > latest ? createdAt(comment) : latest, "") : String(topic.lastActivity || "");
}
function latestComment(topic) {
  const live = (topic.comments || []).filter(comment => !comment.values?.deleted && !conflicted(comment) && comment.values?.owner);
  return live.reduce((latest, comment) => !latest || createdAt(comment) > createdAt(latest) ? comment : latest, null);
}
function authorsOf(topic) {
  const ordered = topic.comments.filter(comment => comment.values.owner && !conflicted(comment) && !comment.values.deleted).sort((a, b) => newest(stamp(a), stamp(b)));
  return [...new Set(ordered.map(comment => comment.values.owner))];
}
const resolvedOf = topic => Array.isArray(topic.roots) ? Boolean(topic.resolved) : topic.topicKind === "document" && Boolean(topic.resolved ?? topic.record?.values?.resolved);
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
function documentOf(topic) {
  if (topic.topicKind === "decision") return "";
  return topic.path || topic.source?.path || topic.originalPath || topic.record?.values?.note || "";
}
function placeOf(topic) {
  const source = topic.source || {};
  if (topic.topicKind === "document") {
    if (source.status !== undefined && !["attached", "pending"].includes(source.status)) return { order: Number.MAX_SAFE_INTEGER, lost: true };
    return { order: Number.isFinite(source.from) ? source.from : Number.isFinite(source.line) ? source.line * 1000 : Number.MAX_SAFE_INTEGER - 1, lost: false };
  }
  return { order: Number.isFinite(topic.record?.source?.line) ? topic.record.source.line * 1000 : Number.MAX_SAFE_INTEGER - 1, lost: false };
}
function headingTrail(topic, path) {
  const file = friendly(fileName(path)).trim(), parts = (topic.headings || topic.record?.source?.headings || [])
    .map(part => friendly(typeof part === "string" ? part : part?.text ?? "").trim()).filter(Boolean);
  if (parts[0] && parts[0] === file) parts.shift();
  return parts.join(" › ");
}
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
function postRelated(topic, login, mentionsOf) {
  const live = (topic.comments || []).filter(comment => !comment.values?.deleted && !conflicted(comment));
  if (live.some(comment => comment.values.owner === login || (comment.values.owner !== login && mentionsOf(comment).includes(login)))) return true;
  const record = topic.record, value = record?.values || {};
  if (value.owner === login) return true;
  const kind = topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task");
  if (kind === "decision") return (value.eligible || []).includes(login);
  return kind === "task" && Boolean(record) && assigneesOf(record).includes(login);
}
function revealThread(comments, topicId, commentId = "") {
  return typeof comments?.displayQuote === "function" ? comments.reveal({ topicId, commentId }) : comments.reveal(topicId);
}

const shapedTopic = topic => (topic.topicKind && topic.section ? topic
  : { ...topic, topicKind: topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), section: topic.section || sectionOf(topic) });

const postsPanel = {
  visiblePosts(topics, unread = null) {
    const filters = this.filtersOf("posts"), kinds = filters.kind || [], state = this.opt("state", "posts");
    const here = filters.here?.length ? this.plugin.lastNote || "" : "";
    return topics.filter(topic => {
      const shaped = shapedTopic(topic);
      return (state === "all" || resolvedOf(shaped) === (state === "resolved") || Boolean(unread?.has(topicKey(shaped)))) && (!here || documentOf(shaped) === here) && (!kinds.length || kinds.includes(shaped.section));
    });
  },

  renderPosts(snapshot) {
    const comments = commentsApi(this.app || this.plugin.app), filter = this.state.filters.assignee;
    const compact = this.opt("density", "posts") === "compact", lang = language();
    const list = { mode: "posts", cols: "20px minmax(0, 1fr) 64px 76px", compact, className: "is-posts", detailCol: "2 / -1" };
    const unavailable = (icon, text) => syncPanelGroups(this, { ...list, groups: [], empty: { icon, text } });
    if (typeof comments?.topics !== "function") { unavailable("messages-square", t(COMMENTS_MISSING)); return; }
    let found;
    try { found = this.postTopics(snapshot, filter, this.state.filters.query); }
    catch (error) { unavailable("triangle-alert", errorText(error)); return; }
    const service = this.plugin.provider()?.comments;
    const pending = topic => { try { return typeof service?.pendingUndo === "function" && service.pendingUndo((topic.comments || []).map(comment => comment.id)); } catch { return null; } };
    const live = topic => topic.comments?.some(comment => !comment.values.deleted);
    const listed = found.filter(topic => live(topic) || pending(topic))
      .map(topic => ({ ...topic, topicKind: topic.topicKind || (["decision", "document"].includes(topic.kind) ? topic.kind : "task"), section: sectionOf(topic), last: lastActivity(topic), ghost: !live(topic) }));
    const keys = new Set(listed.map(topic => `${topic.topicKind}:${topic.id}`));
    for (const [key, topic] of this.postsShown || []) if (!keys.has(key) && pending(topic)) listed.push({ ...topic, ghost: true });
    this.postsShown = new Map(listed.map(topic => [`${topic.topicKind}:${topic.id}`, topic.ghost && this.postsShown?.get(`${topic.topicKind}:${topic.id}`) || topic]));
    const kinds = this.filtersOf("posts").kind || [];
    const unread = filter === "@me" ? this.notifyKeys?.("discussions", snapshot) || null : null;
    this.postsUnread = unread;
    const shown = this.visiblePosts(listed, unread);
    const older = this.olderPosts(snapshot, kinds), narrowed = Boolean(filter || this.state.filters.query.trim());
    const olderCount = narrowed ? 0 : older;
    const app = this.app || this.plugin.app, isAdmin = adminState(app).admin;
    const canResolve = typeof service?.resolve === "function";
    const memberLabels = new Map((snapshot.members || []).map(m => [m.id, m.values?.label || ""]));
    const groups = new Map(), entries = unread ? require("./waiting").notifyEntries(this, "discussions", snapshot) : null;
    let waitingTopics = unread ? shown.filter(topic => unread.has(topicKey(topic))) : [], extra = [];
    if (entries) { const joined = require("./waiting").joinWaiting(entries, waitingTopics, topic => [topicKey(topic)]); waitingTopics = joined.items; extra = joined.entries; }
    const browsing = unread ? shown.filter(topic => !waitingTopics.includes(topic)) : shown;
    if (browsing.length) {
      for (const topic of browsing) {
        const path = documentOf(topic), key = path ? `doc:${path}` : `kind:${topic.section}`;
        if (!groups.has(key)) groups.set(key, { key, path, section: topic.section, topics: [] });
        groups.get(key).topics.push(topic);
      }
    }
    const names = collator();
    const orderedGroups = [...groups.values()].map(group => ({ ...group, last: group.topics.reduce((latest, topic) => topic.last > latest ? topic.last : latest, "") }))
      .sort((a, b) => newest(a.last, b.last) || Number(!a.path) - Number(!b.path) || names.compare(fileName(a.path), fileName(b.path)));
    const revealing = this.focusPost && this.focusPost !== this.postsRevealed ? this.focusPost : null;
    const groupSpecs = orderedGroups.map(group => {
      const key = `posts:${group.key}`;
      if (revealing && group.topics.some(topic => topic.topicKind === revealing.kind && topic.id === revealing.id)) {
        this.unfoldForVisit(key, "posts");
        this.postsRevealed = revealing;
      }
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
            topic.topicKind, topic.id, topic.title, topic.last, topic.ghost, resolvedOf(topic), place.lost, Boolean(unread?.has(topicKey(topic))),
            topic.source?.path, topic.record?.heads, topic.record?.archived, topic.record?.values?.anchor,
            (topic.comments || []).map(c => [c.id, c.heads, c.values?.deleted, c.values?.resolved]), latest ? [latest.id, latest.values?.text] : null,
            snapshot.actor, snapshot.canWrite, isAdmin, canResolve, compact, lang,
            authors.map(id => memberLabels.get(id) || ""), latest ? [latest.values?.owner, memberLabels.get(latest.values?.owner) || ""] : null,
          ]);
        },
        renderRow: (body, { topic, place }) => this.renderPostTopic(body, topic, snapshot, comments, place),
      };
    });
    if (unread) groupSpecs.unshift(require("./waiting").withEntries({
      key: "posts:@waiting", pageKey: "posts:@waiting", datasetGroup: "@waiting", title: t("Waiting for me"), tip: t(require("../../orbit-collab-core/notify-sections").SECTION_INFO.discussions.describe),
      icon: "inbox", iconKey: "post:inbox", count: waitingTopics.length, folded: false,
      items: () => waitingTopics.map(topic => ({ topic, place: placeOf(topic) })).sort((a, b) => newest(a.topic.last, b.topic.last)),
      rowKey: ({ topic }) => `${topic.topicKind}:${topic.id}`,
      rowSig: ({ topic, place }) => JSON.stringify([topic.topicKind, topic.id, topic.title, topic.last, topic.ghost, resolvedOf(topic), place.lost, true, (topic.comments || []).map(c => [c.id, c.heads, c.values?.deleted, c.values?.resolved]), snapshot.actor, compact, lang]),
      renderRow: (body, { topic, place }) => this.renderPostTopic(body, topic, snapshot, comments, place),
      tail: waitingTopics.length ? null : body => kit.el(body, "p", "orbit-board-group-note", t("Nothing waits for you here.")), tailSig: waitingTopics.length ? "" : `nothing:${lang}`,
    }, extra, this));
    syncPanelGroups(this, {
      ...list,
      groups: groupSpecs,
      empty: !shown.length && !unread ? { icon: "messages-square", text: t(listed.length ? "No discussions match these filters." : "No discussions match this member or search.") } : null,
      older: older ? {
        key: "posts",
        sig: JSON.stringify([olderCount, narrowed, lang]),
        render: host => olderRow(this, host, { key: "posts", label: "Show older discussions", countLabel: "Show {count} older discussions",
          count: olderCount, items: ".orbit-board-post", narrowed, thaw: () => thawTopics(this.plugin, [{ kind: "thread" }, { kind: "decision" }]) }),
      } : null,
    });
  },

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
    const row = itemRow(parent, { focusKey: `${key}-open`, className: "orbit-board-post orbit-board-thread", onOpen: navigate ? () => { if (this.postsUnread?.has(topicKey(topic))) this.markTopicRead?.(topic); void this.plugin.run("Open discussion", navigate, null, this); } : null });
    row.dataset.kind = section; row.classList.toggle("is-ghost", Boolean(topic.ghost)); row.classList.toggle("is-resolved", resolvedOf(topic));
    const [label, icon] = KIND_ICONS[section] || KIND_ICONS.task;
    kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), icon, t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    const trail = kind === "decision" ? "" : headingTrail(topic, path);
    if (trail) kit.el(title, "span", "orbit-board-trail", trail);
    const about = kind === "document" ? plainLine(topic.record?.values?.anchor?.quote) || t(topic.record?.values?.anchor?.kind === "document" ? "Whole document" : "Passage")
      : plainLine(topic.title) || t("Untitled topic");
    kit.el(title, "span", "orbit-board-title", about).title = about;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (this.postsUnread?.has(topicKey(topic))) { row.classList.add("is-unread"); inlineMark(marks, { text: t("Unread"), tone: "accent" }); }
    if (place.lost) kindIcon(marks, "triangle-alert", t("Passage not found"), "orange");
    if (resolvedOf(topic)) kindIcon(marks, "circle-check", t("Resolved"), "green");
    const thread = this.postThread(row, record, kind, comments, marks);
    const authors = authorsOf(topic);
    this.renderPeople(kit.cell(row, "mod-icon orbit-board-cell is-people"), authors, snapshot, { max: 3 });
    timeCell(row, topic.last);
    const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const readOnly = topic.ghost || (kind === "decision" && Boolean(topic.record?.archived));
    if (typeof thread?.compose === "function" && !readOnly) {
      const reply = kit.iconButton(actions, { icon: "message-square-plus", label: t(kind === "document" ? "Reply" : "Write a comment"), size: "small", onClick: () => thread.compose() });
      reply.dataset.focusKey = `${key}-reply`; reply.dataset.action = "reply";
    }
    const admin = adminState(this.app || this.plugin.app);
    const targets = !readOnly && typeof api?.comments?.resolve === "function" ? resolveTargets(topic, api?.getActor?.(), admin.admin) : null;
    if (targets) {
      const { resolved, roots, partial, close, note } = targets;
      const revisionNow = () => { try { return api.comments.revision?.(kind, id) || {}; } catch { return {}; } };
      const text = resolved ? "Reopen" : close ? "Resolve discussion" : partial ? "Resolve my comments" : "Mark as resolved";
      const control = kit.iconButton(actions, { icon: resolved ? "rotate-ccw" : "check-circle-2", label: t(text), size: "small", onClick: () => { void this.plugin.run(text, async () => {
        for (const root of roots) {
          const current = kind === "document" ? null : api.get?.("comment", root.id);
          await api.comments.resolve(root.id, !resolved, { ...revisionNow(), expectedHeads: kind === "document" ? root.heads : current?.heads || root.heads });
        }
        if (note) {
          const added = await api.comments.add({ topicKind: kind, topicId: id, text: t("Marked this discussion as resolved."), ...revisionNow() });
          const written = added?.id ? api.get?.("comment", added.id) || added : null;
          if (written) await api.comments.resolve(written.id, true, { ...revisionNow(), expectedHeads: written.heads || [] });
        }
        this.plugin.notify();
      }, control, this); } });
      control.dataset.focusKey = `${key}-resolve`; control.dataset.action = resolved ? "reopen" : "resolve";
      if (partial) control.setAttribute("aria-label", t("Resolve your comments; the others' comments stay open until their authors resolve them."));
      if (close) control.setAttribute("aria-label", t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it."));
      if (targets.admin) control.setAttribute("aria-label", t(resolved ? "Reopen this thread as an admin." : "Resolve this thread as an admin."));
    }
    const latest = latestComment(topic);
    if (latest && this.opt("density", "posts") !== "compact") {
      const line = kit.cell(row, "mod-detail orbit-board-cell is-latest");
      kit.el(line, "span", "orbit-board-latest-author", this.memberLabel?.(latest.values.owner) || `@${latest.values.owner}`);
      kit.el(line, "span", "", plainLine(latest.values.text));
    }
    threadLast(row);
    return row;
  },

  postTarget(topic, comments) {
    const { id, topicKind: kind } = topic;
    if (kind === "document") return typeof comments?.reveal === "function" ? () => revealThread(comments, id) : null;
    if (!topic.record) return null;
    return kind === "decision" ? () => this.plugin.openDecision(id) : () => this.plugin.openTask(id);
  },

  revealPost(kind, id, commentId = "") {
    const row = [...this.board.querySelectorAll(".orbit-board-post")].find(node => node.dataset.orbitTopicId === id && node.dataset.orbitTopicKind === kind);
    if (!row) return null;
    if (this.focusPost?.kind === kind && this.focusPost.id === id) this.focusPost = null;
    flashElement(row, { block: "center" });
    const thread = this.discussions.get(`${kind}:${id}:posts`)?.cleanup;
    if (commentId && typeof thread?.focus === "function" && thread.focus.length >= 1) setTimeout(() => thread.focus(commentId), 120);
    return row;
  },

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

module.exports = { postsPanel, revealThread, withoutDeletedPages, postRelated, plainLine };
