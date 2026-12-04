"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { conflicted, friendly, richText, hierarchy, assigneesOf, errorText, collator, openMenu, MENTION_KINDS, MEMBER_ROOT, docPolicyOf, noteAccessRefusal, taskCreateTargetPath, kitLoading } = require("./ui");
const { itemRow, kindIcon, timeCell, threadLast, syncPanelGroups } = require("./rows");

const MENTION_ACTION_DEADLINE_MS = 3600000;
const inlineMark = (parent, options) => require("../../orbit-core/ui/controls").inlineMark(parent, options);
const GRANULARITY = { heading: ["Section", "heading"], list: ["List", "list"], paragraph: ["Paragraph", "pilcrow"], blockquote: ["Quote", "quote"], document: ["Document", "file-text"] };
const MAX_DEPTH = 3;

function granularity(record) {
  if (record.nativeKind === "request") return ["request", "Request", "vote"];
  const structure = Object.hasOwn(GRANULARITY, record.source?.structure) ? record.source.structure : "paragraph";
  return [structure, ...GRANULARITY[structure]];
}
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
function plain(text) {
  return friendly(String(text ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (match, target, alias) => alias || target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").replace(/^#+\s*/, "").replace(/\s+/g, " ")).trim();
}
function headingTrail(record) {
  const headings = Array.isArray(record.source?.headings) ? record.source.headings : [];
  return headings.map(item => plain(typeof item === "string" ? item : item?.text ?? item?.title ?? "")).filter(Boolean);
}
function breadcrumb(record) {
  const trail = headingTrail(record), name = plain(fileName(record.source?.path || record.values?.note)).toLocaleLowerCase();
  return trail.length && trail[0].toLocaleLowerCase() === name ? trail.slice(1) : trail;
}
function textLines(record) {
  const lines = String(record.source?.text || richText(record, true) || "").split("\n"), kept = [];
  let fence = null;
  for (const line of lines) {
    const mark = /^(?:\s*>\s?)*\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) { if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null; continue; }
    if (mark && /^\s*orbit-/.test(mark[2])) { fence = mark[1]; continue; }
    kept.push(line);
  }
  return kept.map(line => plain(line.replace(/^\s*>\s?/, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, ""))).filter(Boolean);
}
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
    const keys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("mentions", snapshot) || null : null;
    this.mentionsUnread = new Set(keys ? tasks.filter(record => this.mentionUnread(record, keys)).map(record => record.id) : []);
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
    const sharedLinkRefusal = tasks.length ? this.mentionSharedLinkAccess(snapshot) : undefined, accessByRecord = new Map();
    const accessOf = record => {
      if (!accessByRecord.has(record.id)) accessByRecord.set(record.id, this.mentionActionAccess(record, snapshot, sharedLinkRefusal));
      return accessByRecord.get(record.id);
    };
    const rowSig = ({ record, depth }) => {
      const assignees = assigneesOf(record), access = accessOf(record);
      return JSON.stringify([
        record.heads, record.values?.title, record.nativeKind, record.source,
        Math.min(MAX_DEPTH, record.source?.depth ?? depth), timeOf(record.id),
        assignees, assignees.map(id => memberLabels.get(id) || ""),
        docTaskCounts.get(record.id) || 0, snapshot.canWrite, conflicted(record),
        access.convert?.text || "", access.link?.text || "",
        this.mentionErrors?.get(record.id)?.text || "", compact, lang, this.mentionsUnread.has(record.id), Boolean(keys),
      ]);
    };
    const renderRow = (body, { record, depth }) => this.renderMentionRow(body, record, snapshot, Math.min(MAX_DEPTH, record.source?.depth ?? depth), timeOf(record.id), docTaskCounts, sharedLinkRefusal, accessOf(record));
    this.mentionPaged = Boolean(keys);
    const groupSpecs = keys ? this.waitingMentionGroups(tasks, { rowSig, renderRow, lang, snapshot }) : !tasks.length ? [] : ordered.map(({ path, records }) => {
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
        rowSig,
        renderRow,
      };
    });
    syncPanelGroups(this, {
      mode: "mentions", cols: "20px minmax(0, 1fr) 64px 76px", compact, className: "is-mentions", detailCol: "2 / -1",
      groups: groupSpecs,
      empty: !groupSpecs.length ? { icon: "at-sign", text: t("No mentions match these filters. Choose All or clear the search.") } : null,
    });
  },

  waitingMentionGroups(tasks, { rowSig, renderRow, lang, snapshot }) {
    const flat = records => [...records].sort((a, b) => String(a.source?.path || "").localeCompare(String(b.source?.path || "")) || (a.source?.line || 0) - (b.source?.line || 0)).map(record => ({ record, depth: 0 }));
    const { notifyEntries, joinWaiting, withEntries } = require("./waiting"), entries = notifyEntries(this, "mentions", snapshot);
    let waiting = tasks.filter(record => this.mentionsUnread.has(record.id)), extra = [];
    if (entries) {
      const joined = joinWaiting(entries, waiting, record => require("../../orbit-collab-core/notify-sections").mentionKeysOf(record));
      waiting = joined.items; extra = joined.entries; this.mentionsUnread = new Set(waiting.map(record => record.id));
    }
    const rest = tasks.filter(record => !this.mentionsUnread.has(record.id));
    const spec = (key, title, icon, records, extra) => ({ key: `mentions:${key}`, pageKey: `mentions:${key}`, datasetGroup: key, title: t(title), icon, iconKey: icon, count: records.length,
      items: () => flat(records), rowKey: ({ record }) => record.id, rowSig, renderRow, ...extra });
    return [withEntries(spec("@waiting", "Waiting for me", "inbox", waiting, { folded: false, tip: t(require("../../orbit-collab-core/notify-sections").SECTION_INFO.mentions.describe),
      tail: waiting.length ? null : body => kit.el(body, "p", "orbit-board-group-note", t("Nothing waits for you here.")), tailSig: waiting.length ? "" : `nothing:${lang}` }), extra, this),
    ...(rest.length ? [spec("@history", "Mentions not yet turned into tasks", "at-sign", rest, { folded: true })] : [])];
  },

  mentionClock(ids, byTitle) {
    const times = notifyTimes(this.app || this.plugin.app, ids);
    const timeOf = id => { const value = Number(times?.get(id)); return Number.isFinite(value) && value > 0 ? value : 0; };
    this.mentionIds = byTitle ? null : ids;
    this.mentionTimesKey = byTitle ? "" : ids.map(id => timeOf(id)).join(",");
    return timeOf;
  },

  mentionTimesChanged() {
    if (this.mode !== "mentions" || !this.mentionIds || !this.board) return;
    const times = notifyTimes(this.app || this.plugin.app, this.mentionIds);
    const key = this.mentionIds.map(id => { const value = Number(times?.get(id)); return Number.isFinite(value) && value > 0 ? value : 0; }).join(",");
    if (key !== this.mentionTimesKey) this.refreshSafely(true);
  },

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

  renderMentionRow(body, record, snapshot, depth, notified, docTaskCounts = null, precomputedLink = undefined, knownAccess = null) {
    const [kind, label, icon] = granularity(record), lines = textLines(record), trail = [...(this.mentionPaged ? [friendly(fileName(record.source?.path))] : []), ...breadcrumb(record)].filter(Boolean).join(" › ");
    const row = itemRow(body, { focusKey: `${record.id}-row`, className: "orbit-board-mention", onOpen: () => this.openMention(record) });
    row.dataset.kind = kind; row.style.setProperty("--orbit-board-depth", String(depth));
    kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), icon, t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    if (trail && kind !== "document") kit.el(title, "span", "orbit-board-trail", trail);
    const text = kind === "document" ? friendly(fileName(record.source?.path)) : lines[0] || plain(record.values.title) || trail;
    kit.el(title, "span", "orbit-board-title", text).title = lines.join("\n") || text;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (this.mentionsUnread?.has(record.id)) { row.classList.add("is-unread"); inlineMark(marks, { text: t("Unread"), tone: "accent" }); }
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
    const access = knownAccess || this.mentionActionAccess(record, snapshot, precomputedLink);
    const convert = kit.iconButton(actions, { icon: "list-plus", label: t("Convert to task"), size: "small", onClick: () => this.attemptMention(record.id, "Convert to task", () => this.plugin.promote(record), convert) });
    convert.disabled = blocked || Boolean(access.convert); convert.dataset.focusKey = `${record.id}-promote`; convert.dataset.action = "convert-to-task";
    if (access.convert) convert.title = access.convert.text;
    const link = kit.iconButton(actions, { icon: "link", label: t("Link to task"), size: "small", onClick: () => this.attemptMention(record.id, "Link to task", () => this.plugin.linkMention(record), link) });
    link.disabled = blocked || Boolean(access.link); link.dataset.focusKey = `${record.id}-link`; link.dataset.action = "link-to-task";
    if (access.link) link.title = access.link.text;
    const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: event => openMenu(this.plugin, [
      { title: "Open details", icon: "panel-right-open", action: () => this.plugin.openTask(record.id) },
      { title: "Open source", icon: "file-text", action: () => this.openMention(record) },
      "separator",
      { title: "Propose decision", icon: "vote", disabled: blocked, action: () => this.attemptMention(record.id, "Propose decision", () => this.plugin.propose(record.id)) },
    ], event, more, this) });
    more.setAttribute("aria-haspopup", "menu"); more.dataset.focusKey = `${record.id}-more`; more.dataset.action = "more";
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

  async attemptMention(id, label, action, control = null) {
    const { runBusy } = kitLoading();
    const { LOAD_TIMEOUT_CODE } = require("../../orbit-core/ui/load-state");
    try {
      if (control?.isConnected) await runBusy(control, () => action(), { deadlineMs: MENTION_ACTION_DEADLINE_MS });
      else await action();
      if (["Convert to task", "Link to task", "Propose decision", "Open source"].includes(label)) this.markMentionRead?.(id);
      if (this.mentionErrors?.delete(id)) this.refreshSafely(true);
    } catch (error) {
      if (error?.code === LOAD_TIMEOUT_CODE) return;
      (this.mentionErrors ||= new Map()).set(id, { text: t("{field}: {value}", { field: t(label), value: errorText(error) }) });
      this.refreshSafely(true);
    }
  },
};

module.exports = { mentionsPanel, MENTION_KINDS, MENTION_ACTION_DEADLINE_MS, mentionText, breadcrumb, headingTrail, fileName };
