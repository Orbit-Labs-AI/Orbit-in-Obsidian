"use strict";

// Mentions & requests tab (round Feature 12, 0.1.0-dev.6): OrbitBoardView methods applied by plugin.js. One folding
// group per source document (folded until the member opens it, as this device remembers), one row per mention: what it
// is (its block kind), where (the heading trail), its text, whom it names and when Notify told the reader. Converting
// and linking it to a task are its hover actions; its menu holds the rest. Promotion records a personal task and never
// rewrites the source; a converted or linked mention then lives in Tasks and leaves this tab. "Latest mention" orders
// documents, and the top-level entries inside them, by the newest time Notify notified the reader about a mention
// (re-sent rounds count); documents Notify has no time for follow by activity. "Title" orders documents by file name;
// entries keep document order. A group draws its rows when first opened, a page at a time.
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { conflicted, friendly, richText, hierarchy, assigneesOf, errorText, collator, openMenu, MENTION_KINDS, MEMBER_ROOT, docPolicyOf, noteAccessRefusal, taskCreateTargetPath } = require("./ui");
const { itemRow, kindIcon, timeCell, threadLast, syncPanelGroups } = require("./rows");

// Granularity follows the scanned Markdown structure; decision requests keep their own kind.
const GRANULARITY = { heading: ["Section", "heading"], list: ["List", "list"], paragraph: ["Paragraph", "pilcrow"], blockquote: ["Quote", "quote"], document: ["Document", "file-text"] };
const MAX_DEPTH = 3;

function granularity(record) {
  if (record.nativeKind === "request") return ["request", "Request", "vote"];
  const structure = Object.hasOwn(GRANULARITY, record.source?.structure) ? record.source.structure : "paragraph";
  return [structure, ...GRANULARITY[structure]];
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
// Breadcrumbs and row text are plain: no Markdown punctuation, link targets, block IDs or Orbit markers.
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
// A block's text as plain lines: list markers, task boxes, quote marks and headings' hashes left out.
function textLines(record) {
  return String(record.source?.text || richText(record, true) || "").split("\n")
    .map(line => plain(line.replace(/^\s*>\s?/, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, ""))).filter(Boolean);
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
const mentionTextCache = new WeakMap();
function mentionText(record) {
  const title = record.values?.title || "";
  const srcText = record.source?.text || "";
  const path = record.source?.path || "";
  const assigned = assigneesOf(record);
  const aKey = assigned.length ? assigned.join("\u0001") : "";
  if (record && typeof record === "object") {
    const hit = mentionTextCache.get(record);
    if (hit && hit.title === title && hit.srcText === srcText && hit.path === path && hit.aKey === aKey && hit.headingsRef === record.source?.headings) {
      return hit.text;
    }
  }
  const text = [title, srcText, path, ...headingTrail(record), ...assigned].join("\n").toLocaleLowerCase();
  if (record && typeof record === "object") {
    mentionTextCache.set(record, { title, srcText, path, aKey, headingsRef: record.source?.headings, text });
  }
  return text;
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
    const groups = new Map();
    for (const record of tasks) {
      const path = record.source?.path || record.values.note || "";
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path).push(record);
    }
    const byTitle = (this.sortFor?.("mentions") || "activity") === "title", names = collator();
    const timeOf = this.mentionClock(tasks.map(record => record.id), byTitle);
    let commentLatestByTask = null;
    const ensureCommentTimes = () => {
      if (commentLatestByTask) return commentLatestByTask;
      commentLatestByTask = new Map();
      for (const comment of snapshot.comments || []) {
        const tid = comment.values?.taskId;
        if (!tid) continue;
        const tMs = Date.parse(comment.history?.at(-1)?.at || "") || 0;
        if (tMs > (commentLatestByTask.get(tid) || 0)) commentLatestByTask.set(tid, tMs);
      }
      return commentLatestByTask;
    };
    const ordered = [...groups].map(([path, records]) => {
      let notified = 0;
      for (let i = 0; i < records.length; i++) {
        const tm = timeOf(records[i].id);
        if (tm > notified) notified = tm;
      }
      return { path, records, notified, activity: byTitle || notified ? 0 : this.mentionActivity(records, snapshot, ensureCommentTimes()) };
    }).sort((a, b) => (byTitle ? datedFirst(fileName(a.path), fileName(b.path)) || names.compare(fileName(a.path), fileName(b.path))
      : Number(!a.notified) - Number(!b.notified) || b.notified - a.notified || b.activity - a.activity) || a.path.localeCompare(b.path));
    const compact = this.opt("density", "mentions") === "compact", lang = language();
    const api = this.plugin.provider(), canUpdateDoc = typeof api?.workspace?.updateDocument === "function";
    const memberLabels = new Map((snapshot.members || []).map(m => [m.id, m.values?.label || ""]));
    const docTaskCounts = new Map();
    if (tasks.length) {
      for (const item of snapshot.tasks) {
        if (MENTION_KINDS.includes(item.nativeKind)) continue;
        const p = item.parentId || item.values?.parentId;
        if (p) docTaskCounts.set(p, (docTaskCounts.get(p) || 0) + 1);
      }
    }
    const sharedLinkRefusal = tasks.length ? this.mentionSharedLinkAccess(snapshot) : undefined;
    // Kind | heading trail and text | people | when; convert, link and the menu show on hover.
    const groupSpecs = !tasks.length ? [] : ordered.map(({ path, records }) => {
      const first = records[0], folder = path.split("/").slice(0, -1).join("/");
      const editable = first.source && !first.source.managed && canUpdateDoc;
      return {
        key: `mentions:${path}`,
        pageKey: `mentions:${path}`,
        datasetGroup: path,
        title: friendly(fileName(path)) || t("Untitled document"),
        icon: "file-text",
        iconKey: "file-text",
        folder: folder ? friendly(folder) : "",
        count: records.length,
        folded: true,
        actions: editable ? [{ icon: "sliders-horizontal", label: t("Source document properties"), onClick: event => kit.popover(event.currentTarget || event.target, panel => {
          panel.classList.add("orbit-board-doc-popover");
          this.plugin.documentControls(panel, first, { compact: true });
        }, { width: 300 }) }] : [],
        items: () => {
          const sorted = [...records].sort((a, b) => (a.source?.line || 0) - (b.source?.line || 0));
          return byTitle ? hierarchy(sorted) : newestFirst(hierarchy(sorted), timeOf);
        },
        rowKey: ({ record }) => record.id,
        rowSig: ({ record, depth }) => {
          const assignees = assigneesOf(record), access = this.mentionActionAccess(record, snapshot, sharedLinkRefusal);
          return JSON.stringify([
            record.heads, record.values?.title, record.nativeKind, record.source,
            Math.min(MAX_DEPTH, record.source?.depth ?? depth), timeOf(record.id),
            assignees, assignees.map(id => memberLabels.get(id) || ""),
            docTaskCounts.get(record.id) || 0, snapshot.canWrite, conflicted(record),
            access.convert?.text || "", access.link?.text || "",
            this.mentionErrors?.get(record.id)?.text || "", compact, lang,
          ]);
        },
        renderRow: (body, { record, depth }) => this.renderMentionRow(body, record, snapshot, Math.min(MAX_DEPTH, record.source?.depth ?? depth), timeOf(record.id), docTaskCounts, sharedLinkRefusal),
      };
    });
    syncPanelGroups(this, {
      mode: "mentions", cols: "20px minmax(0, 1fr) 64px 76px", compact, className: "is-mentions", detailCol: "2 / -1",
      groups: groupSpecs,
      empty: !groupSpecs.length ? { icon: "at-sign", text: t("No mentions match these filters. Choose All or clear the search.") } : null,
    });
  },

  // The notification time of each shown mention (0 when Notify has none), and the key mentionTimesChanged compares.
  mentionClock(ids, byTitle) {
    const times = notifyTimes(this.app || this.plugin.app, ids);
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
    if (key !== this.mentionTimesKey) this.refreshSafely(true);
  },

  // Most recent activity: the source file's modification time or the latest comment on one of its mentions.
  mentionActivity(records, snapshot, commentLatestByTask = null) {
    const path = records[0].source?.path || "";
    let latest = Number(this.app.vault?.getAbstractFileByPath?.(path)?.stat?.mtime) || 0;
    if (commentLatestByTask) {
      for (let i = 0; i < records.length; i++) {
        const tm = commentLatestByTask.get(records[i].id) || 0;
        if (tm > latest) latest = tm;
      }
      return latest;
    }
    const ids = new Set(records.map(record => record.id));
    for (const comment of snapshot.comments || []) {
      if (ids.has(comment.values?.taskId)) latest = Math.max(latest, Date.parse(comment.history?.at(-1)?.at || "") || 0);
    }
    return latest;
  },

  mentionSharedLinkAccess(snapshot) {
    if (!snapshot.canWrite) return null;
    const api = this.plugin.provider?.() || null;
    if (!api?.access || typeof api.access.can !== "function") return null;
    const app = this.app || this.plugin.app;
    const candidates = (snapshot.tasks || []).filter(task => !MENTION_KINDS.includes(task.nativeKind) && !conflicted(task) && task.source?.personal && canEdit(task, snapshot.actor));
    if (candidates.length) {
      const anyAllowed = candidates.some(task => !noteAccessRefusal(app, api, task.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(task) }));
      return anyAllowed ? null : noteAccessRefusal(app, api, candidates[0].source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(candidates[0]) });
    }
    const probeTarget = taskCreateTargetPath(app, api, snapshot, {}, {}) || `${MEMBER_ROOT}/`;
    const probe = noteAccessRefusal(app, api, probeTarget, { action: "edit", actor: snapshot.actor });
    return probe && ["loading", "unknown", "protected", "folder"].includes(probe.verdict?.reason) ? probe : null;
  },

  mentionActionAccess(record, snapshot, precomputedLink = undefined) {
    if (!snapshot.canWrite || conflicted(record)) return { convert: null, link: null };
    const api = this.plugin.provider?.() || null;
    if (!api?.access || typeof api.access.can !== "function") return { convert: null, link: null };
    const app = this.app || this.plugin.app;
    const promoteTarget = taskCreateTargetPath(app, api, snapshot, { assignees: record.assignees || [] }, { candidate: record }) || `${MEMBER_ROOT}/`;
    const convert = noteAccessRefusal(app, api, promoteTarget, { action: "edit", actor: snapshot.actor });
    const link = precomputedLink !== undefined ? precomputedLink : this.mentionSharedLinkAccess(snapshot);
    return { convert, link };
  },

  // A mention: its kind, the heading trail and its first line (the rest on a second line), whom it names, when Notify
  // told the reader; convert and link on hover. A document card (the whole note assigned) names how many tasks it holds.
  renderMentionRow(body, record, snapshot, depth, notified, docTaskCounts = null, precomputedLink = undefined) {
    const [kind, label, icon] = granularity(record), lines = textLines(record), trail = breadcrumb(record).join(" › ");
    const row = itemRow(body, { focusKey: `${record.id}-row`, className: "orbit-board-mention", onOpen: () => this.openMention(record) });
    row.dataset.kind = kind; row.style.setProperty("--orbit-board-depth", String(depth));
    kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), icon, t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    if (trail && kind !== "document") kit.el(title, "span", "orbit-board-trail", trail);
    const text = kind === "document" ? friendly(fileName(record.source?.path)) : lines[0] || plain(record.values.title) || trail;
    kit.el(title, "span", "orbit-board-title", text).title = lines.join("\n") || text;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (kind === "document") {
      const count = docTaskCounts
        ? (docTaskCounts.get(record.id) || 0)
        : snapshot.tasks.filter(item => !MENTION_KINDS.includes(item.nativeKind) && (item.parentId || item.values.parentId) === record.id).length;
      if (count) {
        const show = kit.button(marks, { label: t("Contains {count} tasks", { count }), icon: "list-checks", variant: "quiet", size: "small", tooltip: t("Show this document's tasks"),
          onClick: event => { event.stopPropagation(); this.showDocumentTasks(record.source?.path || ""); } });
        show.dataset.focusKey = `${record.id}-tasks`;
      }
    }
    this.discussion(row, record, "task", "", marks);
    this.renderPeople(kit.cell(row, "mod-icon orbit-board-cell is-people"), assigneesOf(record), snapshot, { max: 3 });
    timeCell(row, notified);
    const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions"), blocked = !snapshot.canWrite || conflicted(record);
    const access = this.mentionActionAccess(record, snapshot, precomputedLink);
    const convert = kit.iconButton(actions, { icon: "list-plus", label: t("Convert to task"), size: "small", onClick: () => this.attemptMention(record.id, "Convert to task", () => this.plugin.promote(record)) });
    convert.disabled = blocked || Boolean(access.convert); convert.dataset.focusKey = `${record.id}-promote`;
    if (access.convert) convert.title = access.convert.text;
    const link = kit.iconButton(actions, { icon: "link", label: t("Link to task"), size: "small", onClick: () => this.attemptMention(record.id, "Link to task", () => this.plugin.linkMention(record)) });
    link.disabled = blocked || Boolean(access.link); link.dataset.focusKey = `${record.id}-link`;
    if (access.link) link.title = access.link.text;
    const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(this.plugin, [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openTask(record.id) },
      { title: "Open source", icon: "file-text", action: () => this.openMention(record) },
      "separator",
      { title: "Propose decision", icon: "vote", disabled: blocked, action: () => this.attemptMention(record.id, "Propose decision", () => this.plugin.propose(record.id)) },
    ], event, more, this) });
    more.setAttribute("aria-haspopup", "menu"); more.dataset.focusKey = `${record.id}-more`;
    const failure = this.mentionErrors?.get(record.id), rest = lines.slice(kind === "document" ? 0 : 1).join(" ");
    if (failure) {
      const line = kit.cell(row, "mod-detail orbit-board-cell is-error");
      kit.el(line, "span", "orbit-board-cell-text", failure.text);
      if (!failure.shown) { line.setAttribute("role", "alert"); failure.shown = true; }
      kit.iconButton(line, { icon: "x", label: t("Dismiss"), size: "small", onClick: () => { this.mentionErrors.delete(record.id); this.refreshSafely(true); } }).dataset.focusKey = `${record.id}-dismiss`;
    } else if (rest && this.opt("density", "mentions") !== "compact") kit.cell(row, "mod-detail orbit-board-cell", rest);
    threadLast(row);
    return row;
  },

  // The row opens the source at its line; failures stay on the row.
  openMention(record) {
    return this.attemptMention(record.id, "Open source", async () => {
      const api = this.plugin.provider();
      if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      await api.workspace.openSource(record.id);
    });
  },

  showDocumentTasks(path) {
    this.setSearch(path);
    this.selectTab("tasks", "");
  },

  // Row actions report failures on the row itself, never in a corner toast; the row redraws only when its error changed.
  async attemptMention(id, label, action) {
    try { await action(); if (this.mentionErrors?.delete(id)) this.refreshSafely(true); }
    catch (error) { (this.mentionErrors ||= new Map()).set(id, { text: t("{field}: {value}", { field: t(label), value: errorText(error) }) }); this.refreshSafely(true); }
  },
};

module.exports = { mentionsPanel, MENTION_KINDS, mentionText, breadcrumb, headingTrail, fileName };
