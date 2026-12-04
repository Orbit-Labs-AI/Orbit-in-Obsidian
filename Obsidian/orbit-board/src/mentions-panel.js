"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { canEdit } = require("../../orbit-collab-core/permissions");
const {
  pluginApi, conflicted, friendly, stripMd, fileName, inlineMark, richText, hierarchy, assigneesOf, errorText,
  collator, openMenu, memberLabelMap, MENTION_KINDS, MEMBER_ROOT, docPolicyOf, noteAccessRefusal,
  taskCreateTargetPath, kitLoading,
} = require("./ui");
const { itemRow, kindIcon, timeCell, rowAction, threadLast, syncPanelGroups } = require("./rows");

const MENTION_ACTION_DEADLINE_MS = 3600000;
const GRANULARITY = { heading: ["Section", "heading"], list: ["List", "list"], paragraph: ["Paragraph", "pilcrow"], blockquote: ["Quote", "quote"], document: ["Document", "file-text"] };
const DATED = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_-])/;
const mentionTextCache = new WeakMap();

function granularity(rec) {
  if (rec.nativeKind === "request") return ["request", "Request", "vote"];
  const s = Object.hasOwn(GRANULARITY, rec.source?.structure) ? rec.source.structure : "paragraph";
  return [s, ...GRANULARITY[s]];
}

const dateOf = name => {
  const m = DATED.exec(String(name || ""));
  return m ? `${m[1]}${m[2] ?? m[4] ?? m[6]}${m[3] ?? m[5] ?? "00"}` : "";
};
const datedFirst = (a, b) => {
  const l = dateOf(a);
  const r = dateOf(b);
  return (!l && !r) ? 0 : (!l || !r) ? (l ? -1 : 1) : l === r ? 0 : l < r ? 1 : -1;
};
const plain = text => stripMd(text).replace(/^#+\s*/, "").replace(/\s+/g, " ").trim();
const headingTrail = rec => (Array.isArray(rec.source?.headings) ? rec.source.headings : [])
  .map(i => plain(typeof i === "string" ? i : i?.text ?? i?.title ?? ""))
  .filter(Boolean);
const breadcrumb = rec => {
  const trail = headingTrail(rec);
  const name = plain(fileName(rec.source?.path || rec.values?.note)).toLocaleLowerCase();
  return trail.length && trail[0].toLocaleLowerCase() === name ? trail.slice(1) : trail;
};

function textLines(rec) {
  const kept = [];
  let fence = null;
  for (const line of String(rec.source?.text || richText(rec, true) || "").split("\n")) {
    const m = /^(?:\s*>\s?)*\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
      continue;
    }
    if (m && /^\s*orbit-/.test(m[2])) {
      fence = m[1];
      continue;
    }
    kept.push(line);
  }
  return kept.map(l => plain(l.replace(/^\s*>\s?/, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, ""))).filter(Boolean);
}

function notifyTimes(app, ids) {
  try {
    const api = pluginApi(app, "orbit-notify");
    const times = typeof api?.mentionTimes === "function" ? api.mentionTimes(ids) : null;
    return times instanceof Map ? times : null;
  } catch { return null; }
}

function mentionText(rec) {
  const title = rec.values?.title || "";
  const srcText = rec.source?.text || "";
  const path = rec.source?.path || "";
  const assigned = assigneesOf(rec);
  const aKey = assigned.join("\u0001");
  const hit = rec && typeof rec === "object" ? mentionTextCache.get(rec) : null;
  if (hit && hit.title === title && hit.srcText === srcText && hit.path === path && hit.aKey === aKey && hit.headingsRef === rec.source?.headings) return hit.text;
  const text = [title, srcText, path, ...headingTrail(rec), ...assigned].join("\n").toLocaleLowerCase();
  if (rec && typeof rec === "object") mentionTextCache.set(rec, { title, srcText, path, aKey, headingsRef: rec.source?.headings, text });
  return text;
}

function newestFirst(items, timeOf) {
  const chunks = [];
  for (const item of items) {
    if (!chunks.length || (item.depth === 0 && !(item.record.source?.depth > 0))) chunks.push({ items: [], time: 0 });
    const c = chunks.at(-1);
    c.items.push(item);
    c.time = Math.max(c.time, timeOf(item.record.id));
  }
  return chunks.sort((a, b) => b.time - a.time).flatMap(c => c.items);
}

const mentionsPanel = {
  renderMentions(tasks, snapshot) {
    const keys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("mentions", snapshot) || null : null;
    this.mentionsUnread = new Set(keys ? tasks.filter(r => this.mentionUnread(r, keys)).map(r => r.id) : []);
    const groups = new Map();
    for (const r of tasks) {
      const p = r.source?.path || r.values.note || "";
      (groups.get(p) || groups.set(p, []).get(p)).push(r);
    }
    const byTitle = (this.sortFor?.("mentions") || "activity") === "title";
    const names = collator();
    const timeOf = this.mentionClock(tasks.map(r => r.id), byTitle);
    let commentLatest = null;
    const ensureComments = () => {
      if (commentLatest) return commentLatest;
      commentLatest = new Map();
      for (const c of snapshot.comments || []) {
        const tid = c.values?.taskId;
        if (!tid) continue;
        const ms = Date.parse(c.history?.at(-1)?.at || "") || 0;
        if (ms > (commentLatest.get(tid) || 0)) commentLatest.set(tid, ms);
      }
      return commentLatest;
    };
    const ordered = [...groups].map(([path, records]) => {
      const notified = records.reduce((m, r) => Math.max(m, timeOf(r.id)), 0);
      return { path, records, notified, activity: byTitle || notified ? 0 : this.mentionActivity(records, snapshot, ensureComments()) };
    }).sort((a, b) => (byTitle
      ? datedFirst(fileName(a.path), fileName(b.path)) || names.compare(fileName(a.path), fileName(b.path))
      : Number(!a.notified) - Number(!b.notified) || b.notified - a.notified || b.activity - a.activity) || a.path.localeCompare(b.path));
    const compact = this.opt("density", "mentions") === "compact";
    const lang = language();
    const canUpdateDoc = typeof this.plugin.provider()?.workspace?.updateDocument === "function";
    const memberLabels = memberLabelMap(snapshot);
    const docTaskCounts = new Map();
    if (tasks.length) {
      for (const i of snapshot.tasks) {
        if (MENTION_KINDS.includes(i.nativeKind)) continue;
        const p = i.parentId || i.values?.parentId;
        if (p) docTaskCounts.set(p, (docTaskCounts.get(p) || 0) + 1);
      }
    }
    const sharedLinkRefusal = tasks.length ? this.mentionSharedLinkAccess(snapshot) : undefined;
    const accessByRec = new Map();
    const accessOf = rec => accessByRec.get(rec.id) || accessByRec.set(rec.id, this.mentionActionAccess(rec, snapshot, sharedLinkRefusal)).get(rec.id);
    const rowSig = ({ record, depth }) => {
      const assignees = assigneesOf(record);
      const access = accessOf(record);
      return JSON.stringify([
        record.heads, record.values?.title, record.nativeKind, record.source, Math.min(3, record.source?.depth ?? depth), timeOf(record.id),
        assignees, assignees.map(id => memberLabels.get(id) || ""), docTaskCounts.get(record.id) || 0, snapshot.canWrite, conflicted(record),
        access.convert?.text || "", access.link?.text || "", this.mentionErrors?.get(record.id)?.text || "", compact, lang,
        this.mentionsUnread.has(record.id), Boolean(keys),
      ]);
    };
    const renderRow = (body, { record, depth }) => this.renderMentionRow(
      body, record, snapshot, Math.min(3, record.source?.depth ?? depth), timeOf(record.id), docTaskCounts, sharedLinkRefusal, accessOf(record),
    );
    this.mentionPaged = Boolean(keys);
    const groupSpecs = keys ? this.waitingMentionGroups(tasks, { rowSig, renderRow, snapshot }) : !tasks.length ? [] : ordered.map(({ path, records }) => {
      const first = records[0];
      const folder = path.split("/").slice(0, -1).join("/");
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
        actions: editable ? [{
          icon: "sliders-horizontal",
          label: t("Source document properties"),
          onClick: e => kit.popover(e.currentTarget || e.target, panel => {
            panel.classList.add("orbit-board-doc-popover");
            this.plugin.documentControls(panel, first, { compact: true });
          }, { width: 300 }),
        }] : [],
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
      mode: "mentions",
      cols: "20px minmax(0, 1fr) 64px 76px",
      compact,
      className: "is-mentions",
      detailCol: "2 / -1",
      groups: groupSpecs,
      empty: !groupSpecs.length ? { icon: "at-sign", text: t("No mentions match these filters. Choose All or clear the search.") } : null,
    });
  },

  waitingMentionGroups(tasks, { rowSig, renderRow, snapshot }) {
    const flat = recs => [...recs]
      .sort((a, b) => String(a.source?.path || "").localeCompare(String(b.source?.path || "")) || (a.source?.line || 0) - (b.source?.line || 0))
      .map(record => ({ record, depth: 0 }));
    const waiting = require("./waiting");
    const entries = waiting.notifyEntries(this, "mentions", snapshot);
    let items = tasks.filter(r => this.mentionsUnread.has(r.id));
    let extra = [];
    if (entries) {
      const joined = waiting.joinWaiting(entries, items, r => require("../../orbit-collab-core/notify-sections").mentionKeysOf(r));
      items = joined.items;
      extra = joined.entries;
      this.mentionsUnread = new Set(items.map(r => r.id));
    }
    const rest = tasks.filter(r => !this.mentionsUnread.has(r.id));
    const rowKey = ({ record }) => record.id;
    return [
      waiting.waitingSpec(this, { section: "mentions", key: "mentions:@waiting", iconKey: "inbox", items: flat(items), entries: extra, rowKey, rowSig, renderRow }),
      ...(rest.length ? [{
        key: "mentions:@history", pageKey: "mentions:@history", datasetGroup: "@history",
        title: t("Mentions not yet turned into tasks"), icon: "at-sign", iconKey: "at-sign",
        count: rest.length, folded: true, items: () => flat(rest), rowKey, rowSig, renderRow,
      }] : []),
    ];
  },

  mentionClock(ids, byTitle) {
    const times = notifyTimes(this.app || this.plugin.app, ids);
    const timeOf = id => {
      const v = Number(times?.get(id));
      return Number.isFinite(v) && v > 0 ? v : 0;
    };
    this.mentionIds = byTitle ? null : ids;
    this.mentionTimesKey = byTitle ? "" : ids.map(timeOf).join(",");
    return timeOf;
  },

  mentionTimesChanged() {
    if (this.mode !== "mentions" || !this.mentionIds || !this.board) return;
    const times = notifyTimes(this.app || this.plugin.app, this.mentionIds);
    const key = this.mentionIds.map(id => {
      const v = Number(times?.get(id));
      return Number.isFinite(v) && v > 0 ? v : 0;
    }).join(",");
    if (key !== this.mentionTimesKey) this.refreshSafely(true);
  },

  mentionActivity(records, snapshot, commentLatest = null) {
    let latest = Number(this.app.vault?.getAbstractFileByPath?.(records[0].source?.path || "")?.stat?.mtime) || 0;
    if (commentLatest) return records.reduce((m, r) => Math.max(m, commentLatest.get(r.id) || 0), latest);
    const ids = new Set(records.map(r => r.id));
    for (const c of snapshot.comments || []) {
      if (ids.has(c.values?.taskId)) latest = Math.max(latest, Date.parse(c.history?.at(-1)?.at || "") || 0);
    }
    return latest;
  },

  mentionSharedLinkAccess(snapshot) {
    const api = snapshot.canWrite ? this.plugin.provider?.() || null : null;
    if (!api?.access || typeof api.access.can !== "function") return null;
    const app = this.app || this.plugin.app;
    const cands = (snapshot.tasks || []).filter(task => !MENTION_KINDS.includes(task.nativeKind) && !conflicted(task) && task.source?.personal && canEdit(task, snapshot.actor));
    if (cands.length) {
      return cands.some(task => !noteAccessRefusal(app, api, task.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(task) }))
        ? null
        : noteAccessRefusal(app, api, cands[0].source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(cands[0]) });
    }
    const probe = noteAccessRefusal(app, api, taskCreateTargetPath(app, api, snapshot, {}, {}) || `${MEMBER_ROOT}/`, { action: "edit", actor: snapshot.actor });
    return probe && ["loading", "unknown", "protected", "folder"].includes(probe.verdict?.reason) ? probe : null;
  },

  mentionActionAccess(record, snapshot, precomputedLink = undefined) {
    const api = snapshot.canWrite && !conflicted(record) ? this.plugin.provider?.() || null : null;
    if (!api?.access || typeof api.access.can !== "function") return { convert: null, link: null };
    const app = this.app || this.plugin.app;
    const target = taskCreateTargetPath(app, api, snapshot, { assignees: record.assignees || [] }, { candidate: record }) || `${MEMBER_ROOT}/`;
    return {
      convert: noteAccessRefusal(app, api, target, { action: "edit", actor: snapshot.actor }),
      link: precomputedLink !== undefined ? precomputedLink : this.mentionSharedLinkAccess(snapshot),
    };
  },

  renderMentionRow(body, record, snapshot, depth, notified, docTaskCounts = null, precomputedLink = undefined, knownAccess = null) {
    const [kind, label, icon] = granularity(record);
    const lines = textLines(record);
    const trail = [...(this.mentionPaged ? [friendly(fileName(record.source?.path))] : []), ...breadcrumb(record)].filter(Boolean).join(" › ");
    const row = itemRow(body, { focusKey: `${record.id}-row`, className: "orbit-board-mention", onOpen: () => this.openMention(record) });
    row.dataset.kind = kind;
    row.style.setProperty("--orbit-board-depth", String(depth));
    kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), icon, t(label));
    const title = kit.cell(row, "mod-title orbit-board-cell is-title");
    if (trail && kind !== "document") kit.el(title, "span", "orbit-board-trail", trail);
    const text = kind === "document" ? friendly(fileName(record.source?.path)) : lines[0] || plain(record.values.title) || trail;
    kit.el(title, "span", "orbit-board-title", text).title = lines.join("\n") || text;
    const marks = kit.el(title, "span", "orbit-board-marks");
    if (this.mentionsUnread?.has(record.id)) {
      row.classList.add("is-unread");
      inlineMark(marks, { text: t("Unread"), tone: "accent" });
    }
    if (kind === "document") {
      const count = docTaskCounts
        ? (docTaskCounts.get(record.id) || 0)
        : snapshot.tasks.filter(i => !MENTION_KINDS.includes(i.nativeKind) && (i.parentId || i.values.parentId) === record.id).length;
      if (count) {
        kit.button(marks, {
          label: t("Contains {count} tasks", { count }), icon: "list-checks", variant: "quiet", size: "small",
          tooltip: t("Show this document's tasks"),
          onClick: e => { e.stopPropagation(); this.showDocumentTasks(record.source?.path || ""); },
        }).dataset.focusKey = `${record.id}-tasks`;
      }
    }
    this.discussion(row, record, "task", "", marks);
    this.renderPeople(kit.cell(row, "mod-icon orbit-board-cell is-people"), assigneesOf(record), snapshot, { max: 3 });
    timeCell(row, notified);
    const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
    const blocked = !snapshot.canWrite || conflicted(record);
    const access = knownAccess || this.mentionActionAccess(record, snapshot, precomputedLink);
    const convert = rowAction(actions, `${record.id}-promote`, {
      icon: "list-plus", label: t("Convert to task"), action: "convert-to-task",
      disabled: blocked || Boolean(access.convert), title: access.convert?.text || "",
      onClick: () => this.attemptMention(record.id, "Convert to task", () => this.plugin.promote(record), convert),
    });
    const link = rowAction(actions, `${record.id}-link`, {
      icon: "link", label: t("Link to task"), action: "link-to-task",
      disabled: blocked || Boolean(access.link), title: access.link?.text || "",
      onClick: () => this.attemptMention(record.id, "Link to task", () => this.plugin.linkMention(record), link),
    });
    const more = rowAction(actions, `${record.id}-more`, {
      icon: "more-horizontal", label: t("More actions"), action: "more", hasPopup: "menu",
      onClick: e => openMenu(this.plugin, [
        { title: "Open details", icon: "panel-right-open", action: () => this.openDetail ? this.openDetail("task", record.id) : this.plugin.openTask(record.id) },
        { title: "Open source", icon: "file-text", action: () => this.openMention(record) },
        "separator",
        { title: "Propose decision", icon: "vote", disabled: blocked, action: () => this.attemptMention(record.id, "Propose decision", () => this.plugin.propose(record.id)) },
      ], e, more, this),
    });
    const failure = this.mentionErrors?.get(record.id);
    const rest = lines.slice(kind === "document" ? 0 : 1).join(" ");
    if (failure) {
      const line = kit.cell(row, "mod-detail orbit-board-cell is-error");
      kit.el(line, "span", "orbit-board-cell-text", failure.text);
      if (!failure.shown) {
        line.setAttribute("role", "alert");
        failure.shown = true;
      }
      rowAction(line, `${record.id}-dismiss`, {
        icon: "x", label: t("Dismiss"),
        onClick: () => { this.mentionErrors.delete(record.id); this.refreshSafely(true); },
      });
    } else if (rest && this.opt("density", "mentions") !== "compact") {
      kit.cell(row, "mod-detail orbit-board-cell", rest);
    }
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
    } catch (err) {
      if (err?.code === LOAD_TIMEOUT_CODE) return;
      (this.mentionErrors ||= new Map()).set(id, { text: t("{field}: {value}", { field: t(label), value: errorText(err) }) });
      this.refreshSafely(true);
    }
  },
};

module.exports = { mentionsPanel, MENTION_KINDS, MENTION_ACTION_DEADLINE_MS, mentionText, breadcrumb, headingTrail, fileName };
