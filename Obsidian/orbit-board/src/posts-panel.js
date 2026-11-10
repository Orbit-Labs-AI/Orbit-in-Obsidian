"use strict";

// Discussions tab ("讨论"), the home of every comment thread: OrbitBoardView methods applied by plugin.js. A sticky bar
// filters by kind (all, tasks, mentions, decisions, documents), state (unresolved, resolved, all) and "this note"; the
// Board search narrows by text. Topics are grouped by document exactly like the Mentions tab (one folding group per
// note with file icon, name, folder, count and people; fold state kept); topics without a document (journal tasks,
// decisions) form one group per kind. Groups start folded (an unfold in this view stays; revealPost opens its target's
// group); each draws its cards a page at a time. Groups, and the threads inside them, follow their newest live comment (its creation, not edits or
// resolution), newest first; the card's time is that comment's. A card shows the passage (or the mention's block) as it reads in the note, then the
// thread folded to its latest two comments. A click on the card or its passage goes where the topic lives: a document
// thread to its passage in the note, a task or mention to the task details, a decision to its details.
const { setIcon } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const { quoteMarkdown } = require("../../orbit-collab-core/excerpt");
const { flashElement } = require("../../orbit-collab-core/reveal");
const {
  element, iconButton, conflicted, friendly, richText, sourceMarkdown, renderMarkdown, errorText, commentsPlaceholder, commentsApi,
  relativeTime, selectionWithin, collator, adminState, MENTION_KINDS, assigneesOf,
} = require("./ui");
const { olderRow, coldTopics, thawTopics } = require("./decisions-panel");
const { documentLifecycle, deletedThread, deletedDocument, boundDecision } = require("../../orbit-collab-core/notifications");

const KINDS = [["all", "All"], ["task", "Tasks"], ["mention", "Mentions"], ["decision", "Decisions"], ["document", "Documents"]];
const STATES = [["unresolved", "Unresolved"], ["resolved", "Resolved"], ["all", "All"]];
const CHIPS = { task: ["Task", "blue"], mention: ["Mention", "purple"], decision: ["Decision", "orange"], document: ["Document", "green"] };
// Participants shown as avatars; latest comments kept visible while a thread is folded.
const AVATARS = 4, PEEK = 2, GROUP_PEOPLE = 4;
// Clicks on these keep their own behavior and never navigate.
const INTERACTIVE = "a, button, input, select, textarea, label, summary, .orbit-board-discussion-slot, .internal-link, .external-link, .tag, .orbit-person";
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
    // Layout contract: one scrolling list whose filter bar stays on top.
    this.board.classList.add("is-scroll"); this.board.classList.remove("is-lanes");
    if (typeof comments?.topics !== "function") { commentsPlaceholder(this.board); return; }
    // The provider hides threads whose source moved into an archive; their journal entries stay.
    let found;
    try { found = this.postTopics(snapshot, filter, this.state.filters.query); }
    catch (error) { element(this.board, "p", "orbit-ui-empty", errorText(error)); return; }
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
    const kind = KINDS.some(([value]) => value === this.postsKind) ? this.postsKind : "all";
    const state = STATES.some(([value]) => value === this.postsStatus) ? this.postsStatus : "unresolved";
    const here = this.postsHere ? this.plugin.lastNote || "" : "";
    // Counts follow the state and note filters, so each kind button says what choosing it shows.
    const scoped = listed.filter(topic => (state === "all" || resolvedOf(topic) === (state === "resolved")) && (!here || documentOf(topic) === here));
    this.renderPostsBar(scoped, kind, state);
    const list = element(this.board, "div", "orbit-board-posts");
    const shown = kind === "all" ? scoped : scoped.filter(topic => topic.section === kind);
    this.renderPostGroups(list, shown, snapshot, comments);
    if (!shown.length) element(list, "p", "orbit-ui-empty", listed.length ? "No discussions match these filters." : "No discussions match this member or search.");
    // Older discussions wait in packs; one row loads both threads and decisions. Without a member or search filter
    // the row names how many discussions they add under the chosen kind (an old task thread joins its task's card).
    const older = this.olderPosts(snapshot, kind), narrowed = Boolean(filter || this.state.filters.query.trim());
    if (older) olderRow(this, list, { key: "posts", label: "Show older discussions", countLabel: "Show {count} older discussions",
      count: narrowed ? 0 : older, items: ".orbit-board-post-open", narrowed, thaw: () => thawTopics(this.plugin, [{ kind: "thread" }, { kind: "decision" }]) });
  },

  // The sticky filter bar: kind (with counts), state, and "This note" for the note last open in the editor.
  renderPostsBar(topics, kind, state) {
    const bar = element(this.board, "div", "orbit-board-sticky orbit-board-posts-bar");
    const segmented = (entries, current, label, choose, count) => {
      const group = element(bar, "div", "orbit-ui-segmented orbit-board-posts-filter");
      group.setAttribute("role", "group"); group.setAttribute("aria-label", t(label));
      for (const [value, text] of entries) {
        const control = element(group, "button", "", text); control.type = "button";
        if (count) element(control, "span", "orbit-board-posts-count", String(count(value)));
        control.setAttribute("aria-pressed", String(current === value)); control.dataset.focusKey = `posts-${label}:${value}`;
        control.addEventListener("click", () => { if (current === value) return; choose(value); this.savePrefs?.(); this.renderData(); });
      }
      return group;
    };
    // A thread deleted a moment ago still shows its card, but it no longer counts.
    segmented(KINDS, kind, "Discussion kind", value => { this.postsKind = value; }, value => topics.filter(topic => !topic.ghost && (value === "all" || topic.section === value)).length)
      .classList.add("orbit-board-posts-kinds");
    segmented(STATES, state, "Thread state", value => { this.postsStatus = value; });
    const note = this.plugin.lastNote || "";
    const here = element(bar, "button", "orbit-board-pill orbit-board-posts-here"); here.type = "button";
    setIcon(element(here, "span", "orbit-board-glyph"), "file-text");
    element(here, "span", "").textContent = note && this.postsHere ? t("This note: {name}", { name: friendly(fileName(note)) }) : t("This note");
    here.setAttribute("aria-pressed", String(Boolean(this.postsHere && note)));
    here.disabled = !note;
    here.title = note ? friendly(note.replace(/\.md$/i, "")) : t("Open a note first.");
    here.dataset.focusKey = "posts-here";
    here.addEventListener("click", () => { this.postsHere = !this.postsHere; this.renderData(); });
    // Group headers stick below this bar.
    const measure = () => { const height = bar.offsetHeight; if (height) this.board.style.setProperty("--orbit-board-posts-bar", `${height}px`); };
    const win = this.board.ownerDocument.defaultView;
    if (typeof win?.requestAnimationFrame === "function") win.requestAnimationFrame(measure); else setTimeout(measure, 0);
  },

  // One folding group per document (topics without a document: one per kind), newest comment first.
  renderPostGroups(list, topics, snapshot, comments) {
    const groups = new Map();
    for (const topic of topics) {
      const path = documentOf(topic), key = path ? `doc:${path}` : `kind:${topic.section}`;
      if (!groups.has(key)) groups.set(key, { key, path, section: topic.section, topics: [] });
      groups.get(key).topics.push(topic);
    }
    const names = collator();
    const ordered = [...groups.values()].map(group => ({ ...group, last: group.topics.reduce((latest, topic) => topic.last > latest ? topic.last : latest, "") }))
      .sort((a, b) => newest(a.last, b.last) || Number(!a.path) - Number(!b.path) || names.compare(fileName(a.path), fileName(b.path)));
    for (const group of ordered) this.renderPostGroup(list, group, snapshot, comments);
  },

  renderPostGroup(list, group, snapshot, comments) {
    const key = `posts:${group.key}`;
    const details = element(list, "details", "orbit-board-mention-group orbit-board-group orbit-board-post-group");
    // Folded until the member unfolds it in this view, or until an opener (Board API openThread) asks for one of its topics.
    const asked = this.focusPost && group.topics.some(topic => topic.topicKind === this.focusPost.kind && topic.id === this.focusPost.id);
    if (asked) this.folded.set(key, false);
    details.open = this.folded.get(key) === false;
    details.dataset.group = group.key;
    details.addEventListener("toggle", () => this.folded.set(key, !details.open));
    const header = element(details, "summary", "orbit-board-group-header orbit-board-mention-group-header orbit-board-sticky orbit-board-post-group-header");
    header.dataset.focusKey = key;
    setIcon?.(element(header, "span", "orbit-board-mention-file-icon"), group.path ? "file-text" : group.section === "decision" ? "vote" : "list-checks");
    // File names are user text: set them directly so the UI catalog never translates them.
    if (group.path) {
      element(header, "span", "orbit-board-mention-file").textContent = friendly(fileName(group.path)) || t("Untitled document");
      const folder = group.path.split("/").slice(0, -1).join("/");
      if (folder) element(header, "span", "orbit-board-mention-folder").textContent = friendly(folder);
    } else element(header, "span", "orbit-board-mention-file", { decision: "Decisions", mention: "Mentions" }[group.section] || "Tasks");
    element(header, "span", "orbit-ui-count", group.topics.filter(topic => !topic.ghost).length);
    element(header, "span", "orbit-board-spacer");
    const people = element(header, "span", "orbit-board-people"), api = this.plugin.provider();
    const authors = [...new Set(group.topics.flatMap(authorsOf))];
    for (const login of authors.slice(0, GROUP_PEOPLE)) api?.renderPerson?.(people, login);
    if (authors.length > GROUP_PEOPLE) element(people, "span", "orbit-board-more-people", `+${authors.length - GROUP_PEOPLE}`);
    this.renderPostTopics(element(details, "div", "orbit-board-posts-group-body"), key, group, snapshot, comments);
  },

  // A group's cards, newest comment first, a page at a time.
  renderPostTopics(body, key, group, snapshot, comments) {
    const placed = group.topics.map(topic => ({ topic, place: placeOf(topic) }))
      .sort((a, b) => newest(a.topic.last, b.topic.last) || (group.path ? a.place.order - b.place.order : 0));
    this.pageRows(body, key, placed, ({ topic, place }) => this.renderPostTopic(body, topic, snapshot, comments, place), ({ topic }) => `${topic.topicKind}:${topic.id}`);
  },

  // Packed discussions by the card each would add: a decision with comments, a task's comments (a mention's, when the
  // task is one), or a document thread. Index facts only; a soft-deleted thread may still count.
  olderPosts(snapshot, kind) {
    const topics = [...coldTopics(this.plugin, { kind: "thread" }), ...coldTopics(this.plugin, { kind: "decision" })];
    if (!topics.length) return 0;
    const keys = new Set(), tasks = new Map(snapshot.tasks.map(task => [task.id, task]));
    for (const topic of topics) {
      if (topic.kind === "decision" && !(topic.records || []).some(([record]) => record === "comment")) continue;
      const section = topic.kind === "decision" ? "decision" : !topic.taskId ? "document" : MENTION_KINDS.includes(tasks.get(topic.taskId)?.nativeKind) ? "mention" : "task";
      if (kind === "all" || kind === section) keys.add(topic.kind === "decision" ? `decision:${topic.id}` : topic.taskId ? `task:${topic.taskId}` : `document:${topic.id}`);
    }
    return keys.size;
  },

  renderPostTopic(parent, topic, snapshot, comments, place = { lost: false }) {
    const { id, section, topicKind: kind } = topic, path = documentOf(topic);
    const record = kind === "document" || !topic.record ? { id, values: { title: topic.title, note: path }, source: topic.source } : topic.record;
    const card = element(parent, "article", "orbit-ui-card orbit-board-post orbit-board-thread"), key = `${kind}:${id}`;
    card.dataset.kind = section; card.classList.toggle("is-ghost", Boolean(topic.ghost)); card.classList.toggle("is-resolved", resolvedOf(topic));
    const header = element(card, "div", "orbit-board-post-header");
    const [label, tone] = CHIPS[section] || CHIPS.task;
    element(header, "span", "orbit-ui-chip orbit-board-post-kind", label).dataset.tone = tone;
    // The title (a task's or decision's) or the heading trail (a document thread, whose passage follows) is the card's
    // navigation button: Enter or a click goes where the topic lives.
    const main = element(header, "button", "orbit-board-post-open"); main.type = "button"; main.dataset.focusKey = `${key}-open`;
    if (kind === "document") {
      const trail = headingTrail(topic, path);
      if (trail) element(main, "div", "orbit-board-post-path").textContent = trail;
      else element(main, "div", "orbit-board-post-path", topic.record?.values?.anchor?.kind === "document" ? "Whole document" : "Passage");
    } else {
      renderMarkdown(this.app, element(main, "div", "orbit-board-post-title"), friendly(richText({ values: { title: topic.title } })).trim() || t("Untitled topic"), path, this.cardsOwner);
      const trail = kind === "decision" ? "" : headingTrail(topic, path);
      if (trail) element(main, "div", "orbit-board-post-path").textContent = trail;
    }
    const meta = element(header, "div", "orbit-board-post-meta");
    if (place.lost) element(meta, "span", "orbit-ui-chip", "Passage not found").dataset.tone = "orange";
    if (resolvedOf(topic)) element(meta, "span", "orbit-ui-chip", "Resolved").dataset.tone = "green";
    const people = element(meta, "span", "orbit-board-post-people"), authors = authorsOf(topic), api = this.plugin.provider();
    for (const login of authors.slice(0, AVATARS)) api?.renderPerson?.(people, login);
    if (authors.length > AVATARS) element(people, "span", "orbit-board-post-extra", `+${authors.length - AVATARS}`);
    if (topic.last) {
      const time = element(meta, "time", "", relativeTime(topic.last)); time.setAttribute("datetime", topic.last);
      if (Number.isFinite(Date.parse(topic.last))) time.title = new Date(topic.last).toLocaleString();
    }
    const actions = element(header, "div", "orbit-ui-card-actions orbit-board-post-actions");
    // The passage as it reads in the note (or a mention's whole block); clicking it navigates like the card.
    if (kind === "document" || section === "mention") this.renderPostPassage(card, topic, comments, path);
    // Reply opens the thread's composer at its end (a document thread takes replies; other topics new comments). An
    // archived decision's discussion is read-only, and a thread deleted a moment ago takes nothing new.
    const thread = this.postThread(card, record, kind, comments);
    const readOnly = topic.ghost || (kind === "decision" && Boolean(topic.record?.archived));
    if (typeof thread?.compose === "function" && !readOnly) iconButton(this.plugin, actions, "message-square-plus", kind === "document" ? "Reply" : "Write a comment", () => thread.compose()).dataset.focusKey = `${key}-reply`;
    // Resolve and Reopen for every kind, as in the thread's hover actions: the owners of the roots that would change
    // write them (a document thread's starter; in a task or decision topic each member their own conversations).
    const admin = adminState(this.app || this.plugin.app);
    const targets = !readOnly && typeof api?.comments?.resolve === "function" ? resolveTargets(topic, api?.getActor?.(), admin.admin) : null;
    if (targets) {
      const { resolved, roots, partial, close, note } = targets;
      // The topic's revision is read before each write: a document thread's root is the topic itself.
      const revisionNow = () => { try { return api.comments.revision?.(kind, id) || {}; } catch { return {}; } };
      const control = iconButton(this.plugin, actions, resolved ? "rotate-ccw" : "check-circle-2", resolved ? "Reopen" : close ? "Resolve discussion" : partial ? "Resolve my comments" : "Mark as resolved", async () => {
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
      });
      control.dataset.focusKey = `${key}-resolve`;
      if (partial) control.title = t("Resolve your comments; the others' comments stay open until their authors resolve them.");
      if (close) control.title = t("You are in charge of this item: mark the whole discussion as resolved, also while others' conversations are open. Any newer comment reopens it.");
      if (targets.admin) control.title = t(resolved ? "Reopen this thread as an admin." : "Resolve this thread as an admin.");
    }
    const navigate = this.postTarget(topic, comments);
    if (navigate) {
      card.classList.add("is-link");
      main.addEventListener("click", () => { void this.plugin.run("Open discussion", navigate, main); });
      card.addEventListener("click", event => {
        // Links, controls and the thread keep their own behavior; selecting text is reading, not navigation.
        if (main.contains(event.target) || event.target?.closest?.(INTERACTIVE) || selectionWithin(card)) return;
        void this.plugin.run("Open discussion", navigate, main);
      });
    } else main.disabled = true;
  },

  // Where a card leads (the navigation matrix): a document thread to its passage in the note, a task or mention to the
  // task details, a decision to its details.
  postTarget(topic, comments) {
    const { id, topicKind: kind } = topic;
    if (kind === "document") return typeof comments?.reveal === "function" ? () => revealThread(comments, id) : null;
    if (!topic.record) return null;
    return kind === "decision" ? () => this.plugin.openDecision(id) : () => this.plugin.openTask(id);
  },

  // The passage: Orbit Comments' current text of the thread's range (it follows edits), else the stored quote; a
  // mention shows its source block. Both render like the note: indentation never makes code, math keeps $$.
  renderPostPassage(card, topic, comments, path) {
    const box = element(card, "div", "orbit-board-post-passage orbit-ui-markdown");
    const render = text => { box.replaceChildren(); renderMarkdown(this.app, box, text, path, this.cardsOwner); };
    if (topic.topicKind !== "document") { render(sourceMarkdown(topic.record || {})); return; }
    const quote = String(topic.record?.values?.anchor?.quote || "");
    // The cache keeps the last live text per thread, so a refresh never shows the stored quote before the live one.
    this.postQuotes ||= new Map();
    const cached = this.postQuotes.get(topic.id), fallback = cached || (quote ? quoteMarkdown(quote, 0, quote.length) : "");
    if (fallback) render(fallback); else box.hidden = true;
    if (typeof comments?.displayQuote !== "function") return;
    void Promise.resolve(comments.displayQuote(topic.id)).then(text => {
      if (!text || !String(text).trim() || text === cached || !box.isConnected) return;
      this.postQuotes.set(topic.id, text);
      box.hidden = false; render(text);
    }, () => {});
  },

  // Shows one topic's card (Board API openThread): its group opens, the card scrolls into view and flashes, and the
  // thread flashes `commentId` when given. Returns the card, or null when the tab does not list it.
  revealPost(kind, id, commentId = "") {
    const card = [...this.board.querySelectorAll(".orbit-board-post")].find(node => node.dataset.orbitTopicId === id && node.dataset.orbitTopicKind === kind);
    if (!card) return null;
    if (this.focusPost?.kind === kind && this.focusPost.id === id) this.focusPost = null;
    const group = card.closest("details");
    if (group && !group.open) { group.open = true; this.folded.set(`posts:${group.dataset.group}`, false); }
    flashElement(card, { block: "center" });
    const thread = this.discussions.get(`${kind}:${id}:posts`)?.cleanup;
    if (commentId && typeof thread?.focus === "function" && thread.focus.length >= 1) setTimeout(() => thread.focus(commentId), 120);
    return card;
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

module.exports = { postsPanel, revealThread, withoutDeletedPages, postRelated };
