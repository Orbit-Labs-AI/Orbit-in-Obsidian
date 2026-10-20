"use strict";

// Mentions & requests tab: OrbitBoardView methods applied by plugin.js.
// Rows are grouped by source document; promotion records a personal task and never rewrites the source.
const { setIcon } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const { element, button, iconButton, titleCase, conflicted, friendly, richText, renderMarkdown, hierarchy, assigneesOf, errorText } = require("./ui");

const MENTION_KINDS = ["mention", "request"];
// Granularity follows the scanned Markdown structure; decision requests keep their own badge.
const GRANULARITY = { heading: "Section", list: "List", paragraph: "Paragraph", blockquote: "Quote", document: "Document" };

function granularity(record) {
  if (record.nativeKind === "request") return ["request", "Request"];
  const structure = Object.hasOwn(GRANULARITY, record.source?.structure) ? record.source.structure : "paragraph";
  return [structure, GRANULARITY[structure]];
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
function mentionText(record) {
  return [record.values?.title, record.source?.text, record.source?.path, ...headingTrail(record), ...assigneesOf(record)].join("\n").toLocaleLowerCase();
}

const mentionsPanel = {
  renderMentions(tasks, snapshot) {
    this.longMentions ||= new Set();
    const groups = new Map();
    for (const record of tasks) {
      const path = record.source?.path || record.values.note || "";
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path).push(record);
    }
    // A mention is converted once a personal task records it as its source.
    const promoted = new Map(snapshot.tasks.filter(task => task.source?.managed && task.values?.sourceId).map(task => [task.values.sourceId, task]));
    const ordered = [...groups].map(([path, records]) => ({ path, records, activity: this.mentionActivity(records, snapshot) }))
      .sort((a, b) => b.activity - a.activity || a.path.localeCompare(b.path));
    for (const { path, records } of ordered) this.renderMentionGroup(path, records, snapshot, promoted);
    if (!tasks.length) element(this.board, "p", "orbit-board-empty", "No matching mentions or requests");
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

  renderMentionGroup(path, records, snapshot, promoted) {
    const key = `mentions:${path}`, propertiesKey = `mention-properties:${path}`, first = records[0];
    const group = element(this.board, "details", "orbit-board-mention-group");
    group.open = !this.folded.get(key);
    group.addEventListener("toggle", () => this.folded.set(key, !group.open));
    const header = element(group, "summary", "orbit-board-mention-group-header");
    header.dataset.focusKey = key;
    setIcon?.(element(header, "span", "orbit-board-mention-file-icon"), "file-text");
    // File names and headings are user text: set them directly so the UI catalog never translates them.
    element(header, "span", "orbit-board-mention-file").textContent = friendly(fileName(path)) || t("Untitled document");
    const folder = path.split("/").slice(0, -1).join("/");
    if (folder) element(header, "span", "orbit-board-mention-folder").textContent = friendly(folder);
    element(header, "span", "orbit-board-count", records.length);
    const priority = first.values.priority || "none";
    if (priority !== "none") element(header, "span", "orbit-board-priority-badge", titleCase(priority)).dataset.priority = priority;
    const body = element(group, "div", "orbit-board-mention-list");
    // Document priority and permission belong to the group, not to each mention row.
    const properties = element(body, "div", "orbit-board-mention-properties");
    properties.hidden = !this.folded.get(propertiesKey);
    if (this.plugin.documentControls?.(properties, first, { compact: true })) {
      const toggle = iconButton(this.plugin, header, "sliders-horizontal", "Source document properties", () => {
        properties.hidden = !properties.hidden; this.folded.set(propertiesKey, !properties.hidden);
        toggle.setAttribute("aria-expanded", String(!properties.hidden));
      });
      toggle.addEventListener("click", event => event.preventDefault());
      toggle.setAttribute("aria-expanded", String(!properties.hidden));
      toggle.dataset.focusKey = propertiesKey;
    } else properties.remove();
    const ordered = [...records].sort((a, b) => (a.source?.line || 0) - (b.source?.line || 0));
    for (const { record, depth } of hierarchy(ordered)) this.renderMentionRow(body, record, snapshot, promoted.get(record.id), Math.min(4, record.source?.depth ?? depth));
  },

  renderMentionRow(parent, record, snapshot, task, depth) {
    const row = element(parent, "article", "orbit-board-mention-row");
    row.style.setProperty("--orbit-depth", depth);
    row.classList.toggle("is-nested", depth > 0);
    const main = element(row, "div", "orbit-board-mention-main");
    const meta = element(main, "div", "orbit-board-mention-meta");
    const [kind, label] = granularity(record);
    element(meta, "span", "orbit-board-granularity", label).dataset.kind = kind;
    element(meta, "span", "orbit-board-breadcrumb").textContent = [friendly(fileName(record.source?.path || record.values.note)), ...headingTrail(record)].filter(Boolean).join(" › ");
    // source.text is the complete paragraph/section/list block, not its first-line title.
    const body = element(main, "div", "orbit-board-mention-body");
    const content = renderMarkdown(this.app, body, richText(record, true), record.source?.path, this.cardsOwner);
    this.clampMention(main, body, content, record.id);
    const failure = this.mentionErrors?.get(record.id);
    if (failure) {
      const line = element(main, "p", "orbit-board-row-error");
      element(line, "span").textContent = failure.text;
      if (!failure.shown) { line.setAttribute("role", "alert"); failure.shown = true; }
      iconButton(this.plugin, line, "x", "Dismiss", () => { this.mentionErrors.delete(record.id); }).dataset.focusKey = `${record.id}-dismiss`;
    }
    const side = element(row, "div", "orbit-board-mention-side");
    this.renderPeople(side, assigneesOf(record), snapshot, null, { limit: 3, placeholder: false });
    const actions = element(side, "div", "orbit-board-row-actions");
    if (task) {
      const open = button(actions, "", () => { void this.plugin.run("Open task", () => this.attemptMention(record.id, "Open task", () => this.plugin.openTask(task.id)), open); }, "orbit-board-converted");
      setIcon?.(element(open, "span", "orbit-board-converted-icon"), "circle-check");
      element(open, "span", "", "Converted to task");
      open.title = t("Open the created task"); open.setAttribute("aria-label", open.title);
      open.dataset.focusKey = `${record.id}-promote`;
    } else {
      this.mentionButton(actions, record, "list-plus", "Convert to task without changing the source", "promote", () => this.plugin.promote(record)).disabled = !snapshot.canWrite || conflicted(record);
    }
    this.mentionButton(actions, record, "vote", "Propose decision", "propose", () => this.plugin.propose(record.id)).disabled = !snapshot.canWrite || conflicted(record);
    this.mentionButton(actions, record, "arrow-up-right", "Open source", "source", async () => {
      const api = this.plugin.provider();
      if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      await api.workspace.openSource(record.id);
    });
    this.discussion(row, record, "task", "", actions);
  },

  mentionButton(parent, record, icon, label, key, action) {
    const control = iconButton(this.plugin, parent, icon, label, () => this.attemptMention(record.id, label, action));
    control.dataset.focusKey = `${record.id}-${key}`;
    return control;
  },

  // Row actions report failures on the row itself, never in a corner toast.
  async attemptMention(id, label, action) {
    try { await action(); this.mentionErrors?.delete(id); }
    catch (error) { (this.mentionErrors ||= new Map()).set(id, { text: `${t(label)}: ${errorText(error)}` }); }
  },

  // Long blocks are clipped to about ten lines; the toggle appears only once rendered content overflows.
  clampMention(parent, body, content, id) {
    const key = `mention-expanded:${id}`, expanded = Boolean(this.folded.get(key));
    body.classList.toggle("is-expanded", expanded);
    const toggle = button(parent, expanded ? "Show less" : "Show more", () => {
      const next = !this.folded.get(key); this.folded.set(key, next);
      body.classList.toggle("is-expanded", next);
      toggle.textContent = t(next ? "Show less" : "Show more"); toggle.setAttribute("aria-expanded", String(next));
      if (!next) measure();
    }, "orbit-board-mention-more");
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.dataset.focusKey = `${id}-more`;
    toggle.hidden = !expanded && !this.longMentions.has(id);
    body.classList.toggle("is-clamped", !toggle.hidden && !expanded);
    const measure = () => {
      if (body.classList.contains("is-expanded")) return;
      const long = body.scrollHeight > body.clientHeight + 1;
      if (long) this.longMentions.add(id); else this.longMentions.delete(id);
      toggle.hidden = !long; body.classList.toggle("is-clamped", long);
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

module.exports = { mentionsPanel, MENTION_KINDS, mentionText };
