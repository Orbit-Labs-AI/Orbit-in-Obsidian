"use strict";

// Mentions & requests tab: OrbitBoardView methods applied by plugin.js. One scroll region with one sticky group per
// source document; each mention is a card whose body is its complete rendered block. An author-declared note is one
// document card (the whole note, collapsed to a preview). Promotion records a personal task and never rewrites the source.
// Groups start folded (an unfold in this view stays). "Latest mention" orders groups, and the top-level entries inside
// them, by the newest time Notify notified the reader about a mention (re-sent rounds count); groups Notify has no time
// for follow by activity. "Title" orders groups by file name; entries keep document order.
const { setIcon } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const {
  element, button, iconButton, titleCase, conflicted, friendly, richText, sourceMarkdown, renderMarkdown, hierarchy, assigneesOf, errorText, collator, selectionWithin,
} = require("./ui");

const MENTION_KINDS = ["mention", "request"];
// Granularity follows the scanned Markdown structure; decision requests keep their own badge.
const GRANULARITY = { heading: "Section", list: "List", paragraph: "Paragraph", blockquote: "Quote", document: "Document" };
const PRIORITY_TONES = { urgent: "red", high: "orange", medium: "yellow", low: "gray" };
const MAX_DEPTH = 3;
// Clicks on these keep their own behavior and never open the source.
const INTERACTIVE = "a, button, input, select, textarea, label, summary, .orbit-board-discussion-slot, .internal-link, .external-link, .tag, .orbit-person";

function granularity(record) {
  if (record.nativeKind === "request") return ["request", "Request"];
  const structure = Object.hasOwn(GRANULARITY, record.source?.structure) ? record.source.structure : "paragraph";
  return [structure, GRANULARITY[structure]];
}
// With the Title sort, pages whose names begin with a date (YYYY-MM-DD, YYYYMMDD or YYYY-MM) come first, newest first;
// 0 leaves two other names to the title order (0.1.0).
const DATED = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_-])/;
function dateOf(name) {
  const match = DATED.exec(String(name || ""));
  return match ? `${match[1]}${match[2] ?? match[4] ?? match[6]}${match[3] ?? match[5] ?? "00"}` : "";
}
function datedFirst(a, b) {
  const left = dateOf(a), right = dateOf(b);
  if (!left && !right) return 0;
  if (!left || !right) return left ? -1 : 1;
  return left === right ? 0 : left < right ? 1 : -1;
}

function fileName(path) {
  return String(path || "").split("/").at(-1).replace(/\.md$/i, "");
}
// Breadcrumbs show plain heading text: no Markdown punctuation, link targets, block IDs or Orbit markers.
function plain(text) {
  return friendly(String(text ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").replace(/^#+\s*/, "").replace(/\s+/g, " ")).trim();
}
function headingTrail(record) {
  const headings = Array.isArray(record.source?.headings) ? record.source.headings : [];
  return headings.map(item => plain(typeof item === "string" ? item : item?.text ?? item?.title ?? "")).filter(Boolean);
}
// The group header already names the file, so the trail drops a first heading that repeats the file name.
function breadcrumb(record) {
  const trail = headingTrail(record), name = plain(fileName(record.source?.path || record.values?.note)).toLocaleLowerCase();
  return trail.length && trail[0].toLocaleLowerCase() === name ? trail.slice(1) : trail;
}
// The whole note for a document card, without a leading first-level heading that repeats the file name.
function documentText(record) {
  const lines = richText(record, true).split("\n"), name = plain(fileName(record.source?.path)).toLocaleLowerCase();
  const first = lines.findIndex(line => /^#{1,6}\s/.test(line));
  const leading = first >= 0 && lines.slice(0, first).filter(line => line.trim()).length <= 2;
  if (leading && /^#\s/.test(lines[first]) && plain(lines[first]).toLocaleLowerCase() === name) lines.splice(first, 1);
  return lines.join("\n");
}
// Notify's latest mention notification per record ID (api.mentionTimes, 0.0.9+), or null without it: the order then
// falls back to activity silently.
function notifyTimes(app, ids) {
  try {
    const api = app?.plugins?.plugins?.["orbit-notify"]?.api;
    if (typeof api?.mentionTimes !== "function") return null;
    const times = api.mentionTimes(ids);
    return times instanceof Map ? times : null;
  } catch { return null; }
}
function mentionText(record) {
  return [record.values?.title, record.source?.text, record.source?.path, ...headingTrail(record), ...assigneesOf(record)].join("\n").toLocaleLowerCase();
}

// Top-level entries (with the rows nested under them: children and deeper list items) newest first by their latest
// notification time; a tie keeps document order (the sort is stable).
function newestFirst(items, timeOf) {
  const chunks = [];
  for (const item of items) {
    if (!chunks.length || (item.depth === 0 && !(item.record.source?.depth > 0))) chunks.push({ items: [], time: 0 });
    const chunk = chunks.at(-1); chunk.items.push(item); chunk.time = Math.max(chunk.time, timeOf(item.record.id));
  }
  return chunks.sort((a, b) => b.time - a.time).flatMap(chunk => chunk.items);
}

const mentionsPanel = {
  renderMentions(tasks, snapshot) {
    this.longMentions ||= new Set();
    this.board.classList.add("is-scroll");
    const groups = new Map();
    for (const record of tasks) {
      const path = record.source?.path || record.values.note || "";
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path).push(record);
    }
    // A mention is converted once a personal task records it as its source, and linked once a task lists it in
    // `mentions` (Link to task); the card then leads to that task either way.
    const promoted = new Map(snapshot.tasks.filter(task => task.source?.managed && task.values?.sourceId).map(task => [task.values.sourceId, task]));
    for (const task of snapshot.tasks) if (task.source?.managed && Array.isArray(task.values?.mentions)) {
      for (const id of task.values.mentions) if (!promoted.has(id)) promoted.set(id, { ...task, linkedMention: true });
    }
    const byTitle = (this.sortFor?.("mentions") || "activity") === "title", names = collator();
    const timeOf = this.mentionClock(tasks.map(record => record.id), byTitle);
    const ordered = [...groups].map(([path, records]) => {
      const notified = Math.max(0, ...records.map(record => timeOf(record.id)));
      return { path, records, notified, activity: byTitle || notified ? 0 : this.mentionActivity(records, snapshot) };
    }).sort((a, b) => (byTitle ? datedFirst(fileName(a.path), fileName(b.path)) || names.compare(fileName(a.path), fileName(b.path))
      : Number(!a.notified) - Number(!b.notified) || b.notified - a.notified || b.activity - a.activity) || a.path.localeCompare(b.path));
    for (const { path, records } of ordered) this.renderMentionGroup(path, records, snapshot, promoted, byTitle ? null : timeOf);
    if (!tasks.length) element(this.board, "p", "orbit-ui-empty orbit-board-empty", "No mentions match these filters. Choose All or clear the search.");
  },

  // The notification time of each shown mention (0 when Notify has none), and the key mentionTimesChanged compares.
  mentionClock(ids, byTitle) {
    const times = byTitle ? null : notifyTimes(this.app || this.plugin.app, ids);
    const timeOf = id => { const value = Number(times?.get(id)); return Number.isFinite(value) && value > 0 ? value : 0; };
    this.mentionIds = byTitle ? null : ids;
    this.mentionTimesKey = byTitle ? "" : ids.map(id => timeOf(id)).join(",");
    return timeOf;
  },

  // Notify's rows changed: only a Mentions tab ordered by latest mention whose times moved redraws.
  mentionTimesChanged() {
    if (this.mode !== "mentions" || !this.mentionIds || !this.board) return;
    const times = notifyTimes(this.app || this.plugin.app, this.mentionIds);
    const key = this.mentionIds.map(id => { const value = Number(times?.get(id)); return Number.isFinite(value) && value > 0 ? value : 0; }).join(",");
    if (key !== this.mentionTimesKey) this.refreshSafely();
  },

  // Most recent activity: the source file's modification time or the latest comment on one of its mentions.
  mentionActivity(records, snapshot) {
    const path = records[0].source?.path || "", ids = new Set(records.map(record => record.id));
    let latest = Number(this.app.vault?.getAbstractFileByPath?.(path)?.stat?.mtime) || 0;
    for (const comment of snapshot.comments || []) {
      if (ids.has(comment.values?.taskId)) latest = Math.max(latest, Date.parse(comment.history?.at(-1)?.at || "") || 0);
    }
    return latest;
  },

  // One disclosure level: the document. Header = file, folder, count, people and a quiet properties toggle.
  // timeOf (Latest mention): top-level entries newest first, each with its children below in document order.
  renderMentionGroup(path, records, snapshot, promoted, timeOf = null) {
    const key = `mentions:${path}`, propertiesKey = `mention-properties:${path}`, first = records[0];
    const group = element(this.board, "details", "orbit-board-mention-group orbit-board-group");
    // Folded until the member unfolds it in this view.
    group.open = this.folded.get(key) === false;
    group.addEventListener("toggle", () => this.folded.set(key, !group.open));
    const header = element(group, "summary", "orbit-board-group-header orbit-board-mention-group-header orbit-board-sticky");
    header.dataset.focusKey = key;
    setIcon?.(element(header, "span", "orbit-board-mention-file-icon"), "file-text");
    // File names and headings are user text: set them directly so the UI catalog never translates them.
    element(header, "span", "orbit-board-mention-file").textContent = friendly(fileName(path)) || t("Untitled document");
    const folder = path.split("/").slice(0, -1).join("/");
    if (folder) element(header, "span", "orbit-board-mention-folder").textContent = friendly(folder);
    element(header, "span", "orbit-ui-count", records.length);
    const priority = first.values.priority || "none";
    if (priority !== "none") {
      const badge = element(header, "span", "orbit-ui-chip orbit-board-priority-badge", titleCase(priority));
      badge.dataset.priority = priority; badge.dataset.tone = PRIORITY_TONES[priority] || "gray";
    }
    element(header, "span", "orbit-board-spacer");
    this.renderPeople(header, [...new Set(records.flatMap(assigneesOf))], snapshot, null, { limit: 4, placeholder: false });
    const body = element(group, "div", "orbit-board-mention-list");
    // Document priority and permission belong to the group, not to each mention row.
    const properties = element(body, "div", "orbit-board-mention-properties");
    properties.hidden = !this.folded.get(propertiesKey);
    if (this.plugin.documentControls?.(properties, first, { compact: true })) {
      const toggle = iconButton(this.plugin, header, "sliders-horizontal", "Source document properties", () => {
        properties.hidden = !properties.hidden; this.folded.set(propertiesKey, !properties.hidden);
        toggle.setAttribute("aria-expanded", String(!properties.hidden));
      }, "orbit-board-properties-toggle");
      toggle.addEventListener("click", event => event.preventDefault());
      toggle.setAttribute("aria-expanded", String(!properties.hidden));
      toggle.dataset.focusKey = propertiesKey;
    } else properties.remove();
    // Rows follow the document; a block inside an author-declared document lists compactly under its document card.
    const ordered = [...records].sort((a, b) => (a.source?.line || 0) - (b.source?.line || 0)), boxes = new Map();
    for (const { record, depth } of timeOf ? newestFirst(hierarchy(ordered), timeOf) : hierarchy(ordered)) {
      const box = boxes.get(record.values.parentId);
      if (record.source?.structure === "document") boxes.set(record.id, this.renderDocumentCard(body, record, snapshot, promoted.get(record.id)));
      else if (box) { this.renderCompactRow(box, record, snapshot, promoted.get(record.id)); boxes.set(record.id, box); }
      else this.renderMentionRow(body, record, snapshot, promoted.get(record.id), Math.min(MAX_DEPTH, record.source?.depth ?? depth));
    }
  },

  // Kind chip, heading trail, people, the converted state and quiet actions on one line; the complete block below.
  renderMentionRow(parent, record, snapshot, task, depth) {
    const row = element(parent, "article", "orbit-board-mention-row orbit-ui-card");
    row.style.setProperty("--orbit-depth", depth);
    row.dataset.depth = String(depth);
    row.classList.toggle("is-nested", depth > 0);
    const [kind, label] = granularity(record);
    row.dataset.kind = kind;
    const comment = this.mentionHead(row, record, snapshot, task, label, kind, breadcrumb(record).join(" › "));
    // source.text is the complete paragraph/section/list block, not its first-line title. It renders as it reads in
    // the note: a nested item's indentation never turns it into a code block, and math and code keep their delimiters.
    const body = element(row, "div", "orbit-board-mention-body orbit-ui-markdown");
    const content = renderMarkdown(this.app, body, sourceMarkdown(record), record.source?.path, this.cardsOwner);
    this.clampMention(row, body, content, record.id);
    this.mentionError(row, record);
    this.mentionNavigation(row, record);
    this.discussion(row, record, "task", "", comment);
  },

  // An author-declared note: one card with the complete note collapsed to a preview. Its checkbox tasks live in Tasks.
  renderDocumentCard(parent, record, snapshot, task) {
    const card = element(parent, "article", "orbit-board-mention-row orbit-board-doc-card orbit-ui-card");
    card.style.setProperty("--orbit-depth", 0);
    card.dataset.depth = "0"; card.dataset.kind = "document";
    const tasks = snapshot.tasks.filter(item => !MENTION_KINDS.includes(item.nativeKind) && (item.parentId || item.values.parentId) === record.id);
    const comment = this.mentionHead(card, record, snapshot, task, "Document", "document", "", head => {
      if (!tasks.length) return;
      // Shows the Tasks tab searched by this document's path.
      const link = button(head, "", () => this.showDocumentTasks(record.source?.path || ""), "orbit-ui-chip orbit-board-doc-tasks");
      link.dataset.tone = "blue"; link.dataset.focusKey = `${record.id}-tasks`;
      setIcon(element(link, "span", "orbit-board-glyph"), "list-checks");
      element(link, "span", "", t("Contains {count} tasks", { count: tasks.length }));
      link.title = t("Show this document's tasks");
    });
    const body = element(card, "div", "orbit-board-mention-body orbit-board-doc-body orbit-ui-markdown");
    const content = renderMarkdown(this.app, body, documentText(record), record.source?.path, this.cardsOwner);
    this.clampMention(card, body, content, record.id, "Show full document");
    this.mentionError(card, record);
    const children = element(card, "div", "orbit-board-doc-children");
    this.mentionNavigation(card, record);
    this.discussion(card, record, "task", "", comment);
    return children;
  },

  // A pinned block inside a document card: one line, its thread toggle, and a click that opens the source.
  renderCompactRow(parent, record, snapshot, task) {
    const row = element(parent, "div", "orbit-board-compact-row");
    const [kind, label] = granularity(record);
    row.dataset.kind = kind;
    const comment = this.mentionHead(row, record, snapshot, task, label, kind, plain(record.values.title) || breadcrumb(record).at(-1) || "");
    this.mentionError(row, record);
    this.mentionNavigation(row, record);
    this.discussion(row, record, "task", "", comment);
  },

  // The head line shared by rows, document cards and compact rows; returns the slot for the comment toggle.
  mentionHead(row, record, snapshot, task, label, kind, trail, decorate) {
    const head = element(row, "div", "orbit-board-mention-head");
    element(head, "span", "orbit-board-granularity", label).dataset.kind = kind;
    if (trail) element(head, "span", "orbit-board-breadcrumb").textContent = trail;
    decorate?.(head);
    if (task) {
      const open = button(head, "", () => { void this.plugin.run("Open task", () => this.attemptMention(record.id, "Open task", () => this.plugin.openTask(task.id)), open); }, "orbit-board-converted");
      setIcon?.(element(open, "span", "orbit-board-converted-icon"), "circle-check");
      element(open, "span", "", task.linkedMention ? "Linked to task" : "Converted to task");
      open.title = t(task.linkedMention ? "Open the linked task" : "Open the created task"); open.setAttribute("aria-label", open.title);
      open.dataset.focusKey = `${record.id}-promote`;
    }
    element(head, "span", "orbit-board-spacer");
    // Quiet actions appear left of the people and the comment toggle, so those never move or hide on hover.
    const actions = element(head, "div", "orbit-board-row-actions orbit-ui-card-actions");
    this.mentionButton(actions, record, "panel-right-open", "Open details", "details", () => this.plugin.openTask(record.id));
    if (!task) this.mentionButton(actions, record, "list-plus", "Convert to task", "promote", () => this.plugin.promote(record)).disabled = !snapshot.canWrite || conflicted(record);
    if (!task) this.mentionButton(actions, record, "link", "Link to task", "link", () => this.plugin.linkMention(record)).disabled = !snapshot.canWrite || conflicted(record);
    this.mentionButton(actions, record, "vote", "Propose decision", "propose", () => this.plugin.propose(record.id)).disabled = !snapshot.canWrite || conflicted(record);
    this.renderPeople(head, assigneesOf(record), snapshot, null, { limit: 3, placeholder: false });
    return element(head, "span", "orbit-board-mention-comment");
  },

  mentionError(row, record) {
    const failure = this.mentionErrors?.get(record.id);
    if (!failure) return;
    const line = element(row, "p", "orbit-board-row-error");
    element(line, "span").textContent = failure.text;
    if (!failure.shown) { line.setAttribute("role", "alert"); failure.shown = true; }
    iconButton(this.plugin, line, "x", "Dismiss", () => { this.mentionErrors.delete(record.id); }).dataset.focusKey = `${record.id}-dismiss`;
  },

  // The row body opens the source at its line; Enter does the same, and Arrow keys move between rows.
  mentionNavigation(row, record) {
    row.tabIndex = 0;
    row.dataset.focusKey = `${record.id}-row`;
    const open = () => { void this.plugin.run("Open source", () => this.attemptMention(record.id, "Open source", async () => {
      const api = this.plugin.provider();
      if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      await api.workspace.openSource(record.id);
    }), null, this); };
    row.addEventListener("click", (event) => { if (!event.target.closest?.(INTERACTIVE) && !selectionWithin(row)) open(); });
    row.addEventListener("keydown", (event) => {
      if (event.target !== row) return;
      if (/^Enter$/.test(event.key)) { event.preventDefault(); open(); return; }
      const arrow = /^Arrow(Up|Down)$/.exec(event.key);
      if (!arrow || event.altKey || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      const rows = [...this.board.querySelectorAll(".orbit-board-mention-row, .orbit-board-compact-row")].filter(node => node.offsetParent !== null);
      rows[rows.indexOf(row) + (/Up$/.test(event.key) ? -1 : 1)]?.focus();
    });
  },

  showDocumentTasks(path) {
    this.state.filters.query = path;
    if (this.search) this.search.value = path;
    this.selectTab("tasks", "");
  },

  mentionButton(parent, record, icon, label, key, action) {
    const control = iconButton(this.plugin, parent, icon, label, () => this.attemptMention(record.id, label, action));
    control.dataset.focusKey = `${record.id}-${key}`;
    return control;
  },

  // Row actions report failures on the row itself, never in a corner toast.
  async attemptMention(id, label, action) {
    try { await action(); this.mentionErrors?.delete(id); }
    catch (error) { (this.mentionErrors ||= new Map()).set(id, { text: t("{field}: {value}", { field: t(label), value: errorText(error) }) }); }
  },

  // Long blocks clamp to a preview with a soft fade; the toggle appears only once the rendered content overflows
  // (measured from the rendered height, never from line counts).
  clampMention(parent, body, content, id, moreLabel = "Show more") {
    const key = `mention-expanded:${id}`, expanded = Boolean(this.folded.get(key));
    body.classList.add("orbit-ui-clamp");
    body.classList.toggle("is-expanded", expanded);
    const toggle = button(parent, expanded ? "Show less" : moreLabel, () => {
      const next = !this.folded.get(key); this.folded.set(key, next);
      body.classList.toggle("is-expanded", next);
      toggle.textContent = t(next ? "Show less" : moreLabel); toggle.setAttribute("aria-expanded", String(next));
      if (!next) measure();
    }, "orbit-ui-more orbit-board-mention-more");
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.dataset.focusKey = `${id}-more`;
    toggle.hidden = !expanded && !this.longMentions.has(id);
    body.classList.toggle("is-fit", toggle.hidden && !expanded);
    const measure = () => {
      if (body.classList.contains("is-expanded")) return;
      const long = content.offsetHeight > body.clientHeight + 1;
      if (long) this.longMentions.add(id); else this.longMentions.delete(id);
      toggle.hidden = !long; body.classList.toggle("is-fit", !long);
    };
    const win = body.ownerDocument.defaultView;
    if (typeof win?.ResizeObserver === "function") {
      // Markdown, math and images render asynchronously; observe the content instead of guessing from line counts.
      const observer = new win.ResizeObserver(() => measure());
      observer.observe(content);
      this.cardsOwner.register(() => observer.disconnect());
    } else win?.requestAnimationFrame?.(measure);
  },
};

module.exports = { mentionsPanel, MENTION_KINDS, mentionText, breadcrumb, headingTrail, fileName };
