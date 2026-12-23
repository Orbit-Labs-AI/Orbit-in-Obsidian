"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { place } = require("../../orbit-collab-core/store-layout");
const { flashElement } = require("../../orbit-core/collab/flash");
const { isAssigned } = require("../../orbit-core/collab/assignees");
const {
  documentLifecycle, deletedThread, deletedDocument, decisionDiscussionHidden,
} = require("../../orbit-core/collab/notification-links");
const {
  conflicted, friendly, plainLine, fileName, errorText, collator, commentsApi, adminState,
  memberLabelMap, MENTION_KINDS, COMMENTS_MISSING,
} = require("./ui");
const {
  kindIcon, rowAction, threadLast, splitWaiting, waitingSpec, coldTopics, thawTopics, olderRow, appOf,
  folderOf, groupSpec, notifySections, openDetailOf, panelRow, runView, syncPanel,
} = require("./rows");

const POST_ICONS = {
  task: ["Task", "list-checks"], mention: ["Mention", "at-sign"],
  decision: ["Decision", "vote"], document: ["Document", "file-text"],
};

const newestStr = (a, b) => a < b ? 1 : a > b ? -1 : 0;

const kindOf = tp => tp.topicKind || (tp.kind === "decision" || tp.kind === "document" ? tp.kind : "task");
const topicKeyOf = tp => notifySections().topicKey(kindOf(tp), tp.id);
const createdAt = r => String(r?.history?.[0]?.at || "");
const sectionOf = tp => MENTION_KINDS.includes(tp.kind) || (tp.kind === "task" && MENTION_KINDS.includes(tp.record?.nativeKind))
  ? "mention" : (tp.kind === "decision" || tp.kind === "document" ? tp.kind : "task");
const resolvedOf = tp => Array.isArray(tp.roots) ? Boolean(tp.resolved) : tp.topicKind === "document" && Boolean(tp.resolved ?? tp.record?.values?.resolved);
const documentOf = tp => tp.topicKind === "decision" ? "" : tp.path || tp.source?.path || tp.originalPath || tp.record?.values?.note || "";
const revealThread = (comments, topicId, commentId = "") => typeof comments?.displayQuote === "function" ? comments.reveal({ topicId, commentId }) : comments.reveal(topicId);

function lastActivity(tp) {
  const live = (tp.comments || []).filter(c => !c.values?.deleted);
  return live.length ? live.reduce((m, c) => createdAt(c) > m ? createdAt(c) : m, "") : String(tp.lastActivity || "");
}
const latestComment = tp => (tp.comments || [])
  .filter(c => !c.values?.deleted && !conflicted(c) && c.values?.owner)
  .reduce((m, c) => !m || createdAt(c) > createdAt(m) ? c : m, null);
const authorsOf = tp => [...new Set(
  tp.comments.filter(c => c.values.owner && !conflicted(c) && !c.values.deleted)
    .sort((a, b) => newestStr(String(a?.history?.at?.(-1)?.at || ""), String(b?.history?.at?.(-1)?.at || "")))
    .map(c => c.values.owner),
)];

function resolveTargets(tp, actor, admin = false) {
  if (!actor) return null;
  const resolved = resolvedOf(tp);
  const roots = Array.isArray(tp.roots) ? tp.roots
    : tp.topicKind === "document" && tp.record?.values
      ? [{ id: tp.id, owner: tp.record.values.owner, resolved: Boolean(tp.record.values.resolved), heads: tp.record.heads }] : [];
  if (tp.closedBy) {
    const closing = [...roots].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")) || a.id.localeCompare(b.id)).at(-1);
    return tp.closedBy === actor && closing ? { resolved: true, roots: [closing], partial: false, close: false, note: false } : null;
  }
  const changing = roots.filter(r => r.resolved === resolved), own = changing.filter(r => r.owner === actor);
  if (!resolved && own.length < changing.length && tp.topicKind !== "document" && Array.isArray(tp.responsible) && tp.responsible.includes(actor)) {
    return { resolved: false, roots: own, partial: false, close: true, note: !(tp.latest && !tp.latest.values?.parentId && own.some(r => r.id === tp.latest.id)) };
  }
  if (!own.length) return admin && tp.topicKind === "document" && changing.length ? { resolved, roots: changing, partial: false, close: false, note: false, admin: true } : null;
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

function postTrail(tp, path) {
  const file = friendly(fileName(path)).trim();
  const parts = (tp.headings || tp.record?.source?.headings || []).map(p => friendly(typeof p === "string" ? p : p?.text ?? "").trim()).filter(Boolean);
  if (parts[0] === file) parts.shift();
  return parts.join(" › ");
}

function withoutDeletedPages(app, topics) {
  const lc = documentLifecycle(app);
  if (!lc || !Array.isArray(topics)) return topics || [];
  return topics.filter(tp => {
    const k = kindOf(tp);
    if (k === "document") return !deletedThread(app, tp.id, lc) && !(tp.path && deletedDocument(app, tp.path, lc));
    return k !== "decision" || !decisionDiscussionHidden(app, tp.record, lc);
  });
}

function postRelated(tp, login, mentionsOf) {
  const live = (tp.comments || []).filter(c => !c.values?.deleted && !conflicted(c));
  if (live.some(c => c.values.owner === login || (c.values.owner !== login && mentionsOf(c).includes(login)))) return true;
  const v = tp.record?.values || {}, k = kindOf(tp);
  return v.owner === login || (k === "decision" ? (v.eligible || []).includes(login) : k === "task" && isAssigned(tp.record, login));
}

const postsPanel = {
  postTopics(snap, member, text) {
    const comments = commentsApi(appOf(this));
    if (typeof comments?.topics !== "function") return [];
    const login = member === "@me" ? snap.actor : member && !member.startsWith("@") ? member : "";
    const topics = withoutDeletedPages(appOf(this), comments.topics({ member: member === "@unassigned" ? member : "", text }) || []);
    if (!member || member === "@unassigned") return topics;
    if (!login) return [];
    const members = this.mentionRoster(snap), unread = member === "@me" ? this.notifyKeys("discussions", snap) : null;
    return topics.filter(tp => unread?.has(topicKeyOf(tp)) || postRelated(tp, login, c => this.commentMentions(c, members)));
  },
  mentionRoster(snap) {
    if (this.mentionMembers?.source !== snap.members) {
      this.mentionMembers = { source: snap.members, list: (snap.members || []).map(i => ({ id: i.id, label: i.values?.label, aliases: i.values?.aliases || [] })) };
      this.mentionCache = new Map();
    }
    return this.mentionMembers.list;
  },
  commentMentions(comment, members) {
    if (members !== this.mentionMembers?.list || (this.mentionCache?.size || 0) > 2000) this.mentionCache = new Map();
    const text = String(comment.values?.text || "");
    if (!this.mentionCache.has(text)) this.mentionCache.set(text, require("../../orbit-collab-core/markdown").mentions(text, members));
    return this.mentionCache.get(text);
  },
  visiblePosts(topics, unread = null) {
    const f = this.filtersOf("posts"), kinds = f.kind || [], state = this.opt("state", "posts");
    const here = f.here?.length ? this.plugin.lastNote || "" : "";
    return topics.filter(tp => {
      const sh = tp.topicKind && tp.section ? tp : { ...tp, topicKind: kindOf(tp), section: tp.section || sectionOf(tp) };
      return (state === "all" || resolvedOf(sh) === (state === "resolved") || Boolean(unread?.has(topicKeyOf(sh))))
        && (!here || documentOf(sh) === here) && (!kinds.length || kinds.includes(sh.section));
    });
  },

  renderPosts(snap) {
    const app = appOf(this), comments = commentsApi(app), filter = this.state.filters.assignee;
    const compact = this.opt("density", "posts") === "compact", lang = language();
    const fail = (icon, text) => syncPanel(this, "posts", { empty: { icon, text } });
    if (typeof comments?.topics !== "function") { fail("messages-square", t(COMMENTS_MISSING)); return; }
    let found;
    try { found = this.postTopics(snap, filter, this.state.filters.query); }
    catch (err) { fail("triangle-alert", errorText(err)); return; }
    const service = this.plugin.provider()?.comments;
    const pending = tp => { try { return typeof service?.pendingUndo === "function" && service.pendingUndo((tp.comments || []).map(c => c.id)); } catch { return null; } };
    const live = tp => tp.comments?.some(c => !c.values.deleted);
    const listed = found.filter(tp => live(tp) || pending(tp))
      .map(tp => ({ ...tp, topicKind: kindOf(tp), section: sectionOf(tp), last: lastActivity(tp), ghost: !live(tp) }));
    const keys = new Set(listed.map(tp => `${tp.topicKind}:${tp.id}`));
    for (const [k, tp] of this.postsShown || []) if (!keys.has(k) && pending(tp)) listed.push({ ...tp, ghost: true });
    this.postsShown = new Map(listed.map(tp => [`${tp.topicKind}:${tp.id}`, tp.ghost && this.postsShown?.get(`${tp.topicKind}:${tp.id}`) || tp]));
    const kinds = this.filtersOf("posts").kind || [];
    const unread = filter === "@me" ? this.notifyKeys?.("discussions", snap) || null : null;
    this.postsUnread = unread;
    const shown = this.visiblePosts(listed, unread), older = this.olderPosts(snap, kinds);
    const narrowed = Boolean(filter || this.state.filters.query.trim()), olderCount = narrowed ? 0 : older;
    const isAdmin = adminState(app).admin, canResolve = typeof service?.resolve === "function", labels = memberLabelMap(snap);
    const joined = unread ? splitWaiting(this, "discussions", snap, shown.filter(tp => unread.has(topicKeyOf(tp))), tp => [topicKeyOf(tp)]) : { items: [], entries: [] };
    const groups = new Map();
    for (const tp of unread ? shown.filter(tp => !joined.items.includes(tp)) : shown) {
      const path = documentOf(tp), key = path ? `doc:${path}` : `kind:${tp.section}`;
      (groups.get(key) || groups.set(key, { key, path, section: tp.section, topics: [] }).get(key)).topics.push(tp);
    }
    const names = collator(), revealing = this.focusPost && this.focusPost !== this.postsRevealed ? this.focusPost : null;
    const rowKey = ({ topic }) => `${topic.topicKind}:${topic.id}`;
    const rowSig = ({ topic, place }) => {
      const latest = latestComment(topic);
      return JSON.stringify([
        topic.topicKind, topic.id, topic.title, topic.last, topic.ghost, resolvedOf(topic), place.lost,
        Boolean(unread?.has(topicKeyOf(topic))), topic.source?.path, topic.record?.heads, topic.record?.archived,
        topic.record?.values?.anchor, (topic.comments || []).map(c => [c.id, c.heads, c.values?.deleted, c.values?.resolved]),
        latest ? [latest.id, latest.values?.text, latest.values?.owner, labels.get(latest.values?.owner) || ""] : null,
        snap.actor, snap.canWrite, isAdmin, canResolve, compact, lang, authorsOf(topic).map(id => labels.get(id) || ""),
      ]);
    };
    const renderRow = (body, { topic, place }) => this.renderPostTopic(body, topic, snap, comments, place);
    const groupSpecs = [...groups.values()]
      .map(g => ({ ...g, last: g.topics.reduce((m, tp) => tp.last > m ? tp.last : m, "") }))
      .sort((a, b) => newestStr(a.last, b.last) || Number(!a.path) - Number(!b.path) || names.compare(fileName(a.path), fileName(b.path)))
      .map(g => {
        const key = `posts:${g.key}`, icon = g.path ? "file-text" : POST_ICONS[g.section]?.[1] || "list-checks";
        if (revealing && g.topics.some(tp => tp.topicKind === revealing.kind && tp.id === revealing.id)) {
          this.unfoldForVisit(key, "posts");
          this.postsRevealed = revealing;
        }
        return groupSpec("posts", g.key, g.path ? friendly(fileName(g.path)) || t("Untitled document") : t({ decision: "Decisions", mention: "Mentions" }[g.section] || "Tasks"),
          () => g.topics.map(topic => ({ topic, place: placeOf(topic) })).sort((a, b) => newestStr(a.topic.last, b.topic.last) || (g.path ? a.place.order - b.place.order : 0)), {
            icon, iconKey: `post:${icon}`, folder: folderOf(g.path), count: g.topics.filter(tp => !tp.ghost).length,
            rowKey, rowSig, renderRow,
          });
      });
    if (unread) {
      groupSpecs.unshift(waitingSpec(this, {
        section: "discussions", key: "posts:@waiting", iconKey: "post:inbox",
        items: joined.items.map(topic => ({ topic, place: placeOf(topic) })).sort((a, b) => newestStr(a.topic.last, b.topic.last)),
        entries: joined.entries, rowKey, rowSig, renderRow,
      }));
    }
    syncPanel(this, "posts", {
      groups: groupSpecs,
      empty: !shown.length && !unread ? { icon: "messages-square", text: t(listed.length ? "No discussions match these filters." : "No discussions match this member or search.") } : null,
      older: older ? {
        key: "posts", sig: JSON.stringify([olderCount, narrowed, lang]),
        render: host => olderRow(this, host, {
          key: "posts", label: "Show older discussions", countLabel: "Show {count} older discussions",
          count: olderCount, items: ".orbit-board-post", narrowed,
          thaw: () => thawTopics(this.plugin, [{ kind: "thread" }, { kind: "decision" }]),
        }),
      } : null,
    });
  },

  olderPosts(snap, kinds = []) {
    const topics = [...coldTopics(this.plugin, { kind: "thread" }), ...coldTopics(this.plugin, { kind: "decision" })];
    if (!topics.length) return 0;
    const keys = new Set(), tasks = new Map(snap.tasks.map(tk => [tk.id, tk]));
    for (const tp of topics) {
      if (tp.kind === "decision" && !(tp.records || []).some(([r]) => r === "comment")) continue;
      const sec = tp.kind === "decision" ? "decision" : !tp.taskId ? "document" : MENTION_KINDS.includes(tasks.get(tp.taskId)?.nativeKind) ? "mention" : "task";
      if (!kinds.length || kinds.includes(sec)) keys.add(tp.kind === "decision" ? `decision:${tp.id}` : tp.taskId ? `task:${tp.taskId}` : `document:${tp.id}`);
    }
    return keys.size;
  },

  renderPostTopic(parent, topic, snap, comments, place = { lost: false }) {
    const { id, section, topicKind: kind } = topic, path = documentOf(topic), key = `${kind}:${id}`, api = this.plugin.provider();
    const record = kind === "document" || !topic.record ? { id, values: { title: topic.title, note: path }, source: topic.source } : topic.record;
    const nav = kind === "document"
      ? (typeof comments?.reveal === "function" ? () => revealThread(comments, id) : null)
      : topic.record ? () => openDetailOf(this, kind === "decision" ? "decision" : "task", id) : null;
    const [label, icon] = POST_ICONS[section] || POST_ICONS.task;
    const about = kind === "document"
      ? plainLine(topic.record?.values?.anchor?.quote) || t(topic.record?.values?.anchor?.kind === "document" ? "Whole document" : "Passage")
      : plainLine(topic.title) || t("Untitled topic");
    const { row, marks, actions } = panelRow(this, parent, {
      focusKey: `${key}-open`, className: "orbit-board-post orbit-board-thread",
      onOpen: nav ? () => runView(this, "Open discussion", async () => {
        const mark = this.postsUnread?.has(topicKeyOf(topic)) && this.topicReadAction(topic);
        if (await nav() !== false && mark) mark();
      }) : null,
      kind: { icon, label: t(label) }, trail: kind === "decision" ? "" : postTrail(topic, path),
      title: about, titleTip: about, unread: this.postsUnread?.has(topicKeyOf(topic)),
      people: authorsOf(topic), snapshot: snap, time: topic.last,
    });
    row.dataset.kind = section;
    row.classList.toggle("is-ghost", Boolean(topic.ghost));
    row.classList.toggle("is-resolved", resolvedOf(topic));
    if (place.lost) kindIcon(marks, "triangle-alert", t("Passage not found"), "orange");
    if (resolvedOf(topic)) kindIcon(marks, "circle-check", t("Resolved"), "green");
    const thread = this.discussion(row, record, kind, "posts", marks, {
      className: "orbit-board-discussion-slot orbit-board-post-body", drafts: this.plugin.postDrafts,
      collapsed: true, peek: 2, foldStyle: "link",
    });
    const readOnly = topic.ghost || (kind === "decision" && Boolean(topic.record?.archived));
    if (typeof thread?.compose === "function" && !readOnly) {
      rowAction(actions, `${key}-reply`, { icon: "message-square-plus", label: t(kind === "document" ? "Reply" : "Write a comment"), action: "reply", onClick: () => thread.compose() });
    }
    const targets = !readOnly && typeof api?.comments?.resolve === "function" ? resolveTargets(topic, api?.getActor?.(), adminState(appOf(this)).admin) : null;
    if (targets) {
      const { resolved, roots, partial, close, note } = targets;
      const revNow = () => { try { return api.comments.revision?.(kind, id) || {}; } catch { return {}; } };
      const text = resolved ? "Reopen" : close ? "Resolve discussion" : partial ? "Resolve my comments" : "Mark as resolved";
      const ctrl = rowAction(actions, `${key}-resolve`, {
        icon: resolved ? "rotate-ccw" : "check-circle-2", label: t(text), action: resolved ? "reopen" : "resolve",
        onClick: () => runView(this, text, async () => {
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
        }, ctrl),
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
      this.postFocusTimer = setTimeout(() => { this.postFocusTimer = 0; if (this.board?.isConnected) thread.focus(commentId); }, 120);
    }
    return row;
  },
};

module.exports = { postsPanel };
