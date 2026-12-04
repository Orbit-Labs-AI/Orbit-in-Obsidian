"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { flashElement } = require("../../orbit-core/collab/flash");
const {
  element, conflicted, friendly, plainLine, fileName, inlineMark, errorText, COMMENTS_MISSING,
  commentsApi, collator, adminState, memberLabelMap, MENTION_KINDS, assigneesOf,
} = require("./ui");
const { itemRow, kindIcon, timeCell, rowAction, threadLast, syncPanelGroups } = require("./rows");
const { olderRow, coldTopics, thawTopics } = require("./decisions-panel");
const { documentLifecycle, deletedThread, deletedDocument, boundDecision } = require("../../orbit-core/collab/notification-links");

const KIND_ICONS = { task: ["Task", "list-checks"], mention: ["Mention", "at-sign"], decision: ["Decision", "vote"], document: ["Document", "file-text"] };
const kindOf = tp => tp.topicKind || (tp.kind === "decision" || tp.kind === "document" ? tp.kind : "task");
const topicKey = tp => require("../../orbit-collab-core/notify-sections").topicKey(kindOf(tp), tp.id);
const newest = (a, b) => a < b ? 1 : a > b ? -1 : 0;
const createdAt = r => String(r?.history?.[0]?.at || "");
const sectionOf = tp => MENTION_KINDS.includes(tp.kind) || (tp.kind === "task" && MENTION_KINDS.includes(tp.record?.nativeKind))
  ? "mention"
  : (tp.kind === "decision" || tp.kind === "document" ? tp.kind : "task");
const resolvedOf = tp => Array.isArray(tp.roots) ? Boolean(tp.resolved) : tp.topicKind === "document" && Boolean(tp.resolved ?? tp.record?.values?.resolved);
const documentOf = tp => tp.topicKind === "decision" ? "" : tp.path || tp.source?.path || tp.originalPath || tp.record?.values?.note || "";
const revealThread = (comments, topicId, commentId = "") => typeof comments?.displayQuote === "function" ? comments.reveal({ topicId, commentId }) : comments.reveal(topicId);

function lastActivity(tp) {
  const live = (tp.comments || []).filter(c => !c.values?.deleted);
  return live.length ? live.reduce((m, c) => createdAt(c) > m ? createdAt(c) : m, "") : String(tp.lastActivity || "");
}

function latestComment(tp) {
  return (tp.comments || [])
    .filter(c => !c.values?.deleted && !conflicted(c) && c.values?.owner)
    .reduce((m, c) => !m || createdAt(c) > createdAt(m) ? c : m, null);
}

function authorsOf(tp) {
  return [...new Set(
    tp.comments
      .filter(c => c.values.owner && !conflicted(c) && !c.values.deleted)
      .sort((a, b) => newest(String(a?.history?.at?.(-1)?.at || ""), String(b?.history?.at?.(-1)?.at || "")))
      .map(c => c.values.owner),
  )];
}

function resolveTargets(tp, actor, admin = false) {
  if (!actor) return null;
  const resolved = resolvedOf(tp);
  const roots = Array.isArray(tp.roots)
    ? tp.roots
    : tp.topicKind === "document" && tp.record?.values
      ? [{ id: tp.id, owner: tp.record.values.owner, resolved: Boolean(tp.record.values.resolved), heads: tp.record.heads }]
      : [];
  if (tp.closedBy) {
    const closing = [...roots].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")) || a.id.localeCompare(b.id)).at(-1);
    return tp.closedBy === actor && closing ? { resolved: true, roots: [closing], partial: false, close: false, note: false } : null;
  }
  const changing = roots.filter(r => r.resolved === resolved);
  const own = changing.filter(r => r.owner === actor);
  if (!resolved && own.length < changing.length && tp.topicKind !== "document" && Array.isArray(tp.responsible) && tp.responsible.includes(actor)) {
    const last = Boolean(tp.latest && !tp.latest.values?.parentId && own.some(r => r.id === tp.latest.id));
    return { resolved: false, roots: own, partial: false, close: true, note: !last };
  }
  if (!own.length) {
    return admin && tp.topicKind === "document" && changing.length ? { resolved, roots: changing, partial: false, close: false, note: false, admin: true } : null;
  }
  return { resolved, roots: own, partial: !resolved && own.length < changing.length, close: false, note: false };
}

function placeOf(tp) {
  const s = tp.source || {};
  if (tp.topicKind === "document") {
    if (s.status !== undefined && s.status !== "attached" && s.status !== "pending") return { order: Number.MAX_SAFE_INTEGER, lost: true };
    return { order: Number.isFinite(s.from) ? s.from : Number.isFinite(s.line) ? s.line * 1000 : Number.MAX_SAFE_INTEGER - 1, lost: false };
  }
  return { order: Number.isFinite(tp.record?.source?.line) ? tp.record.source.line * 1000 : Number.MAX_SAFE_INTEGER - 1, lost: false };
}

function headingTrail(tp, path) {
  const file = friendly(fileName(path)).trim();
  const parts = (tp.headings || tp.record?.source?.headings || []).map(p => friendly(typeof p === "string" ? p : p?.text ?? "").trim()).filter(Boolean);
  if (parts[0] === file) parts.shift();
  return parts.join(" › ");
}

function withoutDeletedPages(app, topics) {
  const lifecycle = documentLifecycle(app);
  if (!lifecycle || !Array.isArray(topics)) return topics || [];
  return topics.filter(tp => {
    const k = kindOf(tp);
    if (k === "document") return !deletedThread(app, tp.id, lifecycle) && !(tp.path && deletedDocument(app, tp.path, lifecycle));
    if (k === "decision") return !(tp.record && !tp.record.archived && boundDecision(app, tp.record, lifecycle));
    return true;
  });
}

function postRelated(tp, login, mentionsOf) {
  const live = (tp.comments || []).filter(c => !c.values?.deleted && !conflicted(c));
  if (live.some(c => c.values.owner === login || (c.values.owner !== login && mentionsOf(c).includes(login)))) return true;
  const v = tp.record?.values || {};
  if (v.owner === login) return true;
  const k = kindOf(tp);
  return k === "decision" ? (v.eligible || []).includes(login) : k === "task" && Boolean(tp.record) && assigneesOf(tp.record).includes(login);
}

const postsPanel = {
  visiblePosts(topics, unread = null) {
    const f = this.filtersOf("posts");
    const kinds = f.kind || [];
    const state = this.opt("state", "posts");
    const here = f.here?.length ? this.plugin.lastNote || "" : "";
    return topics.filter(tp => {
      const shaped = tp.topicKind && tp.section ? tp : { ...tp, topicKind: kindOf(tp), section: tp.section || sectionOf(tp) };
      return (state === "all" || resolvedOf(shaped) === (state === "resolved") || Boolean(unread?.has(topicKey(shaped))))
        && (!here || documentOf(shaped) === here)
        && (!kinds.length || kinds.includes(shaped.section));
    });
  },

  renderPosts(snapshot) {
    const app = this.app || this.plugin.app;
    const comments = commentsApi(app);
    const filter = this.state.filters.assignee;
    const compact = this.opt("density", "posts") === "compact";
    const lang = language();
    const list = { mode: "posts", cols: "20px minmax(0, 1fr) 64px 76px", compact, className: "is-posts", detailCol: "2 / -1" };
    const fail = (icon, text) => syncPanelGroups(this, { ...list, groups: [], empty: { icon, text } });
    if (typeof comments?.topics !== "function") {
      fail("messages-square", t(COMMENTS_MISSING));
      return;
    }
    let found;
    try { found = this.postTopics(snapshot, filter, this.state.filters.query); } catch (err) {
      fail("triangle-alert", errorText(err));
      return;
    }
    const service = this.plugin.provider()?.comments;
    const pending = tp => {
      try { return typeof service?.pendingUndo === "function" && service.pendingUndo((tp.comments || []).map(c => c.id)); } catch { return null; }
    };
    const live = tp => tp.comments?.some(c => !c.values.deleted);
    const listed = found
      .filter(tp => live(tp) || pending(tp))
      .map(tp => ({ ...tp, topicKind: kindOf(tp), section: sectionOf(tp), last: lastActivity(tp), ghost: !live(tp) }));
    const keys = new Set(listed.map(tp => `${tp.topicKind}:${tp.id}`));
    for (const [k, tp] of this.postsShown || []) {
      if (!keys.has(k) && pending(tp)) listed.push({ ...tp, ghost: true });
    }
    this.postsShown = new Map(listed.map(tp => [`${tp.topicKind}:${tp.id}`, tp.ghost && this.postsShown?.get(`${tp.topicKind}:${tp.id}`) || tp]));
    const kinds = this.filtersOf("posts").kind || [];
    const unread = filter === "@me" ? this.notifyKeys?.("discussions", snapshot) || null : null;
    this.postsUnread = unread;
    const shown = this.visiblePosts(listed, unread);
    const older = this.olderPosts(snapshot, kinds);
    const narrowed = Boolean(filter || this.state.filters.query.trim());
    const olderCount = narrowed ? 0 : older;
    const isAdmin = adminState(app).admin;
    const canResolve = typeof service?.resolve === "function";
    const memberLabels = memberLabelMap(snapshot);
    const waiting = require("./waiting");
    const entries = unread ? waiting.notifyEntries(this, "discussions", snapshot) : null;
    let waitingTopics = unread ? shown.filter(tp => unread.has(topicKey(tp))) : [];
    let extra = [];
    if (entries) {
      const joined = waiting.joinWaiting(entries, waitingTopics, tp => [topicKey(tp)]);
      waitingTopics = joined.items;
      extra = joined.entries;
    }
    const groups = new Map();
    for (const tp of unread ? shown.filter(tp => !waitingTopics.includes(tp)) : shown) {
      const path = documentOf(tp);
      const key = path ? `doc:${path}` : `kind:${tp.section}`;
      (groups.get(key) || groups.set(key, { key, path, section: tp.section, topics: [] }).get(key)).topics.push(tp);
    }
    const names = collator();
    const revealing = this.focusPost && this.focusPost !== this.postsRevealed ? this.focusPost : null;
    const rowKey = ({ topic }) => `${topic.topicKind}:${topic.id}`;
    const rowSig = ({ topic, place }) => {
      const latest = latestComment(topic);
      const authors = authorsOf(topic);
      return JSON.stringify([
        topic.topicKind, topic.id, topic.title, topic.last, topic.ghost, resolvedOf(topic), place.lost, Boolean(unread?.has(topicKey(topic))),
        topic.source?.path, topic.record?.heads, topic.record?.archived, topic.record?.values?.anchor,
        (topic.comments || []).map(c => [c.id, c.heads, c.values?.deleted, c.values?.resolved]),
        latest ? [latest.id, latest.values?.text, latest.values?.owner, memberLabels.get(latest.values?.owner) || ""] : null,
        snapshot.actor, snapshot.canWrite, isAdmin, canResolve, compact, lang, authors.map(id => memberLabels.get(id) || ""),
      ]);
    };
    const renderRow = (body, { topic, place }) => this.renderPostTopic(body, topic, snapshot, comments, place);
    const orderedGroups = [...groups.values()]
      .map(g => ({ ...g, last: g.topics.reduce((m, tp) => tp.last > m ? tp.last : m, "") }))
      .sort((a, b) => newest(a.last, b.last) || Number(!a.path) - Number(!b.path) || names.compare(fileName(a.path), fileName(b.path)));
    const groupSpecs = orderedGroups.map(g => {
      const key = `posts:${g.key}`;
      if (revealing && g.topics.some(tp => tp.topicKind === revealing.kind && tp.id === revealing.id)) {
        this.unfoldForVisit(key, "posts");
        this.postsRevealed = revealing;
      }
      const folder = g.path.split("/").slice(0, -1).join("/");
      const icon = g.path ? "file-text" : KIND_ICONS[g.section]?.[1] || "list-checks";
      return {
        key,
        pageKey: key,
        datasetGroup: g.key,
        title: g.path ? friendly(fileName(g.path)) || t("Untitled document") : t({ decision: "Decisions", mention: "Mentions" }[g.section] || "Tasks"),
        icon,
        iconKey: `post:${icon}`,
        folder: folder ? friendly(folder) : "",
        count: g.topics.filter(tp => !tp.ghost).length,
        folded: true,
        items: () => g.topics.map(topic => ({ topic, place: placeOf(topic) })).sort((a, b) => newest(a.topic.last, b.topic.last) || (g.path ? a.place.order - b.place.order : 0)),
        rowKey,
        rowSig,
        renderRow,
      };
    });
    if (unread) {
      const items = waitingTopics.map(topic => ({ topic, place: placeOf(topic) })).sort((a, b) => newest(a.topic.last, b.topic.last));
      groupSpecs.unshift(waiting.waitingSpec(this, {
        section: "discussions", key: "posts:@waiting", iconKey: "post:inbox", items, entries: extra, rowKey, rowSig, renderRow,
      }));
    }
    syncPanelGroups(this, {
      ...list,
      groups: groupSpecs,
      empty: !shown.length && !unread ? { icon: "messages-square", text: t(listed.length ? "No discussions match these filters." : "No discussions match this member or search.") } : null,
      older: older ? {
        key: "posts",
        sig: JSON.stringify([olderCount, narrowed, lang]),
        render: host => olderRow(this, host, {
          key: "posts", label: "Show older discussions", countLabel: "Show {count} older discussions",
          count: olderCount, items: ".orbit-board-post", narrowed,
          thaw: () => thawTopics(this.plugin, [{ kind: "thread" }, { kind: "decision" }]),
        }),
      } : null,
    });
  },

  olderPosts(snapshot, kinds = []) {
    const topics = [...coldTopics(this.plugin, { kind: "thread" }), ...coldTopics(this.plugin, { kind: "decision" })];
    if (!topics.length) return 0;
    const keys = new Set();
    const tasks = new Map(snapshot.tasks.map(task => [task.id, task]));
    for (const tp of topics) {
      if (tp.kind === "decision" && !(tp.records || []).some(([r]) => r === "comment")) continue;
      const section = tp.kind === "decision" ? "decision" : !tp.taskId ? "document" : MENTION_KINDS.includes(tasks.get(tp.taskId)?.nativeKind) ? "mention" : "task";
      if (!kinds.length || kinds.includes(section)) keys.add(tp.kind === "decision" ? `decision:${tp.id}` : tp.taskId ? `task:${tp.taskId}` : `document:${tp.id}`);
    }
    return keys.size;
  },

  renderPostTopic(parent, topic, snapshot, comments, place = { lost: false }) {
    const { id, section, topicKind: kind } = topic;
    const path = documentOf(topic);
    const key = `${kind}:${id}`;
    const api = this.plugin.provider();
    const record = kind === "document" || !topic.record ? { id, values: { title: topic.title, note: path }, source: topic.source } : topic.record;
    const navigate = kind === "document"
      ? (typeof comments?.reveal === "function" ? () => revealThread(comments, id) : null)
      : !topic.record
        ? null
        : kind === "decision"
          ? () => (this.openDetail ? this.openDetail("decision", id) : this.plugin.openDecision(id))
          : () => (this.openDetail ? this.openDetail("task", id) : this.plugin.openTask(id));
    const row = itemRow(parent, {
      focusKey: `${key}-open`,
      className: "orbit-board-post orbit-board-thread",
      onOpen: navigate ? () => {
        if (this.postsUnread?.has(topicKey(topic))) this.markTopicRead?.(topic);
        void this.plugin.run("Open discussion", navigate, null, this);
      } : null,
    });
    row.dataset.kind = section;
    row.classList.toggle("is-ghost", Boolean(topic.ghost));
    row.classList.toggle("is-resolved", resolvedOf(topic));
    const [label, icon] = KIND_ICONS[section] || KIND_ICONS.task;
    kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), icon, t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    const trail = kind === "decision" ? "" : headingTrail(topic, path);
    if (trail) kit.el(title, "span", "orbit-board-trail", trail);
    const about = kind === "document"
      ? plainLine(topic.record?.values?.anchor?.quote) || t(topic.record?.values?.anchor?.kind === "document" ? "Whole document" : "Passage")
      : plainLine(topic.title) || t("Untitled topic");
    kit.el(title, "span", "orbit-board-title", about).title = about;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (this.postsUnread?.has(topicKey(topic))) {
      row.classList.add("is-unread");
      inlineMark(marks, { text: t("Unread"), tone: "accent" });
    }
    if (place.lost) kindIcon(marks, "triangle-alert", t("Passage not found"), "orange");
    if (resolvedOf(topic)) kindIcon(marks, "circle-check", t("Resolved"), "green");
    const thread = this.postThread(row, record, kind, comments, marks);
    this.renderPeople(kit.cell(row, "mod-icon orbit-board-cell is-people"), authorsOf(topic), snapshot, { max: 3 });
    timeCell(row, topic.last);
    const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const readOnly = topic.ghost || (kind === "decision" && Boolean(topic.record?.archived));
    if (typeof thread?.compose === "function" && !readOnly) {
      rowAction(actions, `${key}-reply`, { icon: "message-square-plus", label: t(kind === "document" ? "Reply" : "Write a comment"), action: "reply", onClick: () => thread.compose() });
    }
    const targets = !readOnly && typeof api?.comments?.resolve === "function" ? resolveTargets(topic, api?.getActor?.(), adminState(this.app || this.plugin.app).admin) : null;
    if (targets) {
      const { resolved, roots, partial, close, note } = targets;
      const revNow = () => { try { return api.comments.revision?.(kind, id) || {}; } catch { return {}; } };
      const text = resolved ? "Reopen" : close ? "Resolve discussion" : partial ? "Resolve my comments" : "Mark as resolved";
      const ctrl = rowAction(actions, `${key}-resolve`, {
        icon: resolved ? "rotate-ccw" : "check-circle-2",
        label: t(text),
        action: resolved ? "reopen" : "resolve",
        onClick: () => {
          void this.plugin.run(text, async () => {
            for (const r of roots) {
              const cur = kind === "document" ? null : api.get?.("comment", r.id);
              await api.comments.resolve(r.id, !resolved, { ...revNow(), expectedHeads: kind === "document" ? r.heads : cur?.heads || r.heads });
            }
            if (note) {
              const added = await api.comments.add({ topicKind: kind, topicId: id, text: t("Marked this discussion as resolved."), ...revNow() });
              const written = added?.id ? api.get?.("comment", added.id) || added : null;
              if (written) await api.comments.resolve(written.id, true, { ...revNow(), expectedHeads: written.heads || [] });
            }
            this.plugin.notify();
          }, ctrl, this);
        },
      });
      if (partial) ctrl.setAttribute("aria-label", t("Resolve your comments; the others' comments stay open until their authors resolve them."));
      if (close) ctrl.setAttribute("aria-label", t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it."));
      if (targets.admin) ctrl.setAttribute("aria-label", t(resolved ? "Reopen this thread as an admin." : "Resolve this thread as an admin."));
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

  revealPost(kind, id, commentId = "") {
    const row = [...this.board.querySelectorAll(".orbit-board-post")].find(n => n.dataset.orbitTopicId === id && n.dataset.orbitTopicKind === kind);
    if (!row) return null;
    if (this.focusPost?.kind === kind && this.focusPost.id === id) this.focusPost = null;
    flashElement(row, { block: "center" });
    const thread = this.discussions.get(`${kind}:${id}:posts`)?.cleanup;
    if (commentId && typeof thread?.focus === "function" && thread.focus.length >= 1) {
      clearTimeout(this.postFocusTimer);
      this.postFocusTimer = setTimeout(() => {
        this.postFocusTimer = 0;
        if (this.board?.isConnected) thread.focus(commentId);
      }, 120);
    }
    return row;
  },

  postThread(row, record, kind, comments, marks) {
    row.dataset.orbitTopicId = record.id;
    row.dataset.orbitTopicKind = kind;
    const key = `${kind}:${record.id}:posts`;
    const sourcePath = record.source?.path || record.values.note || "";
    let entry = this.discussions.get(key);
    if (entry && (entry.sourcePath !== sourcePath || entry.api !== comments)) {
      entry.cleanup();
      this.discussions.delete(key);
      entry = null;
    }
    if (!entry) {
      const host = element(row, "div", "orbit-board-discussion-slot orbit-board-post-body");
      this.plugin.postDrafts ||= new Map();
      const cleanup = comments.renderDiscussion(host, {
        app: this.app || this.plugin.app, owner: this, topicKind: kind, topicId: record.id, sourcePath,
        drafts: this.plugin.postDrafts, notify: () => this.plugin.notify(), collapsed: true, peek: 2, foldStyle: "link",
      });
      entry = { host, cleanup, sourcePath, api: comments };
      this.discussions.set(key, entry);
    } else {
      row.appendChild(entry.host);
      entry.cleanup.refresh?.();
    }
    if (marks && entry.cleanup.toggle) {
      marks.appendChild(entry.cleanup.toggle);
      entry.cleanup.toggle.dataset.focusKey = `${key}-comment`;
      entry.host.classList.add("has-external-toggle");
    }
    entry.used = true;
    return entry.cleanup;
  },
};

module.exports = { postsPanel, revealThread, withoutDeletedPages, postRelated, plainLine };
