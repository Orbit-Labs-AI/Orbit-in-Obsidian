"use strict";

const { Component } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const {
  pluginApi, conflicted, friendly, fileName, richText, hierarchy, assigneesOf, errorText, collator,
  memberLabelMap, MENTION_KINDS, MEMBER_ROOT, docPolicyOf, noteAccessRefusal, assertNoteAccess,
  taskCreateTargetPath, kitLoading, same,
} = require("./ui");
const {
  rowAction, threadLast, splitWaiting, waitingSpec, appOf, breadcrumb, folderOf, groupSpec, headingTrail,
  notifySections, openDetailOf, panelRow, plain, syncPanel, wireMenu,
} = require("./rows");

const MENTION_ACTION_DEADLINE_MS = 3600000;

const GRANULARITY = {
  heading: ["Section", "heading"], list: ["List", "list"], paragraph: ["Paragraph", "pilcrow"],
  blockquote: ["Quote", "quote"], document: ["Document", "file-text"],
};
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
  const l = dateOf(a), r = dateOf(b);
  return (!l && !r) ? 0 : (!l || !r) ? (l ? -1 : 1) : l === r ? 0 : l < r ? 1 : -1;
};

function textLines(rec) {
  const kept = [];
  let fence = null;
  for (const line of String(rec.source?.text || richText(rec, true) || "").split("\n")) {
    const stripped = line.replace(/^(?:\s*>\s?)+/, "");
    if (fence) { if (isFenceClose(stripped, fence)) fence = null; continue; }
    const open = parseFenceOpen(stripped);
    if (open && /^\s*orbit-/.test(open.info || "")) { fence = open; continue; }
    kept.push(line);
  }
  return kept.map(l => plain(l.replace(/^\s*>\s?/, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/, ""))).filter(Boolean);
}

function notifyTimes(app, ids) {
  try { const res = pluginApi(app, "orbit-notify")?.mentionTimes?.(ids); return res instanceof Map ? res : null; }
  catch { return null; }
}

function mentionText(rec) {
  const title = rec.values?.title || "", srcText = rec.source?.text || "", path = rec.source?.path || "";
  const assigned = assigneesOf(rec), aKey = assigned.join("\u0001");
  const hit = rec && typeof rec === "object" ? mentionTextCache.get(rec) : null;
  if (hit && hit.title === title && hit.srcText === srcText && hit.path === path && hit.aKey === aKey && hit.h === rec.source?.headings) return hit.text;
  const text = [title, srcText, path, ...headingTrail(rec), ...assigned].join("\n").toLocaleLowerCase();
  if (rec && typeof rec === "object") mentionTextCache.set(rec, { title, srcText, path, aKey, h: rec.source?.headings, text });
  return text;
}

function newestChunks(items, timeOf) {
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
        const ms = tid ? Date.parse(c.history?.at(-1)?.at || "") || 0 : 0;
        if (tid && ms > (commentLatest.get(tid) || 0)) commentLatest.set(tid, ms);
      }
      return commentLatest;
    };
    const ordered = [...groups].map(([path, records]) => {
      const notified = records.reduce((m, r) => Math.max(m, timeOf(r.id)), 0);
      return { path, records, notified, activity: byTitle || notified ? 0 : this.mentionActivity(records, snapshot, ensureComments()) };
    }).sort((a, b) => (byTitle
      ? datedFirst(fileName(a.path), fileName(b.path)) || names.compare(fileName(a.path), fileName(b.path))
      : Number(!a.notified) - Number(!b.notified) || b.notified - a.notified || b.activity - a.activity) || a.path.localeCompare(b.path));
    const compact = this.opt("density", "mentions") === "compact", lang = language();
    const canUpdateDoc = typeof this.plugin.provider()?.workspace?.updateDocument === "function";
    const labels = memberLabelMap(snapshot), docTaskCounts = new Map();
    if (tasks.length) {
      for (const i of snapshot.tasks) {
        if (MENTION_KINDS.includes(i.nativeKind)) continue;
        const p = i.parentId || i.values?.parentId;
        if (p) docTaskCounts.set(p, (docTaskCounts.get(p) || 0) + 1);
      }
    }
    const sharedLinkRef = tasks.length ? this.mentionSharedLinkAccess(snapshot) : undefined;
    const accessByRec = new Map();
    const accessOf = rec => accessByRec.get(rec.id) || accessByRec.set(rec.id, this.mentionActionAccess(rec, snapshot, sharedLinkRef)).get(rec.id);
    const rowKey = ({ record }) => record.id;
    const rowSig = ({ record, depth }) => {
      const a = assigneesOf(record), acc = accessOf(record);
      return JSON.stringify([
        record.heads, record.values?.title, record.nativeKind, record.source, Math.min(3, record.source?.depth ?? depth),
        timeOf(record.id), a, a.map(id => labels.get(id) || ""), docTaskCounts.get(record.id) || 0, snapshot.canWrite,
        conflicted(record), acc.convert?.text || "", acc.link?.text || "", this.mentionErrors?.get(record.id)?.text || "",
        compact, lang, this.mentionsUnread.has(record.id), Boolean(keys),
      ]);
    };
    const renderRow = (body, { record, depth }) => this.renderMentionRow(
      body, record, snapshot, Math.min(3, record.source?.depth ?? depth), timeOf(record.id), docTaskCounts, sharedLinkRef, accessOf(record),
    );
    this.mentionPaged = Boolean(keys);
    let groupSpecs;
    if (keys) {
      const flat = recs => [...recs]
        .sort((a, b) => String(a.source?.path || "").localeCompare(String(b.source?.path || "")) || (a.source?.line || 0) - (b.source?.line || 0))
        .map(record => ({ record, depth: 0 }));
      const joined = splitWaiting(this, "mentions", snapshot, tasks.filter(r => this.mentionsUnread.has(r.id)), r => notifySections().mentionKeysOf(r));
      this.mentionsUnread = new Set(joined.items.map(r => r.id));
      const rest = tasks.filter(r => !this.mentionsUnread.has(r.id));
      groupSpecs = [
        waitingSpec(this, { section: "mentions", key: "mentions:@waiting", iconKey: "inbox", items: flat(joined.items), entries: joined.entries, rowKey, rowSig, renderRow }),
        ...(rest.length ? [groupSpec("mentions", "@history", t("Mentions not yet turned into tasks"), () => flat(rest), {
          icon: "at-sign", iconKey: "at-sign", count: rest.length, rowKey, rowSig, renderRow,
        })] : []),
      ];
    } else {
      groupSpecs = ordered.map(({ path, records }) => groupSpec("mentions", path, friendly(fileName(path)) || t("Untitled document"), () => {
        const s = [...records].sort((a, b) => (a.source?.line || 0) - (b.source?.line || 0));
        return byTitle ? hierarchy(s) : newestChunks(hierarchy(s), timeOf);
      }, {
        icon: "file-text", iconKey: "file-text", folder: folderOf(path), count: records.length, rowKey, rowSig, renderRow,
        actions: records[0].source && !records[0].source.managed && canUpdateDoc ? [{
          icon: "sliders-horizontal", label: t("Source document properties"),
          onClick: e => {
            const owner = new Component();
            owner.load();
            return kit.popover(e.currentTarget || e.target, p => {
              p.classList.add("orbit-board-doc-popover");
              this.plugin.documentControls(p, records[0], { compact: true, owner });
            }, { width: 300, owner: this.plugin, onClose: () => owner.unload() });
          },
        }] : [],
      }));
    }
    syncPanel(this, "mentions", {
      groups: groupSpecs,
      empty: !groupSpecs.length ? { icon: "at-sign", text: t("No mentions match these filters. Choose All or clear the search.") } : null,
    });
  },

  mentionClock(ids, byTitle) {
    const times = notifyTimes(appOf(this), ids);
    const timeOf = id => { const v = Number(times?.get(id)); return Number.isFinite(v) && v > 0 ? v : 0; };
    this.mentionIds = byTitle ? null : ids;
    this.mentionTimesKey = byTitle ? "" : ids.map(timeOf).join(",");
    return timeOf;
  },

  mentionTimesChanged() {
    if (this.mode !== "mentions" || !this.mentionIds || !this.board) return;
    const times = notifyTimes(appOf(this), this.mentionIds);
    const key = this.mentionIds.map(id => { const v = Number(times?.get(id)); return Number.isFinite(v) && v > 0 ? v : 0; }).join(",");
    if (key !== this.mentionTimesKey) this.refreshSafely(true);
  },

  mentionActivity(records, snapshot, commentLatest = null) {
    let latest = Number(this.app.vault?.getAbstractFileByPath?.(records[0].source?.path || "")?.stat?.mtime) || 0;
    if (commentLatest) return records.reduce((m, r) => Math.max(m, commentLatest.get(r.id) || 0), latest);
    const ids = new Set(records.map(r => r.id));
    for (const c of snapshot.comments || []) if (ids.has(c.values?.taskId)) latest = Math.max(latest, Date.parse(c.history?.at(-1)?.at || "") || 0);
    return latest;
  },

  mentionSharedLinkAccess(snapshot) {
    const api = snapshot.canWrite ? this.plugin.provider?.() || null : null;
    if (typeof api?.access?.can !== "function") return null;
    const app = appOf(this);
    const cands = (snapshot.tasks || []).filter(tk => !MENTION_KINDS.includes(tk.nativeKind) && !conflicted(tk) && tk.source?.personal && canEdit(tk, snapshot.actor));
    if (cands.length) {
      const check = tk => noteAccessRefusal(app, api, tk.source.path, { action: "edit", actor: snapshot.actor, doc: docPolicyOf(tk) });
      return cands.some(tk => !check(tk)) ? null : check(cands[0]);
    }
    const probe = noteAccessRefusal(app, api, taskCreateTargetPath(app, api, snapshot, {}, {}) || `${MEMBER_ROOT}/`, { action: "edit", actor: snapshot.actor });
    return probe && ["loading", "unknown", "protected", "folder"].includes(probe.verdict?.reason) ? probe : null;
  },

  mentionActionAccess(rec, snapshot, precomputedLink = undefined) {
    const api = snapshot.canWrite && !conflicted(rec) ? this.plugin.provider?.() || null : null;
    if (typeof api?.access?.can !== "function") return { convert: null, link: null };
    const app = appOf(this);
    const target = taskCreateTargetPath(app, api, snapshot, { assignees: rec.assignees || [] }, { candidate: rec }) || `${MEMBER_ROOT}/`;
    return {
      convert: noteAccessRefusal(app, api, target, { action: "edit", actor: snapshot.actor }),
      link: precomputedLink !== undefined ? precomputedLink : this.mentionSharedLinkAccess(snapshot),
    };
  },

  renderMentionRow(body, rec, snapshot, depth, notified, docTaskCounts = null, precomputedLink = undefined, knownAccess = null) {
    const [kind, label, icon] = granularity(rec), lines = textLines(rec);
    const trail = [...(this.mentionPaged ? [friendly(fileName(rec.source?.path))] : []), ...breadcrumb(rec)].filter(Boolean).join(" › ");
    const text = kind === "document" ? friendly(fileName(rec.source?.path)) : lines[0] || plain(rec.values.title) || trail;
    const { row, marks, actions } = panelRow(this, body, {
      focusKey: `${rec.id}-row`, className: "orbit-board-mention", onOpen: () => this.openMention(rec),
      kind: { icon, label: t(label) }, trail: kind !== "document" ? trail : "", title: text,
      titleTip: lines.join("\n") || text, unread: this.mentionsUnread?.has(rec.id),
      people: assigneesOf(rec), snapshot, time: notified,
    });
    row.dataset.kind = kind;
    row.style.setProperty("--orbit-board-depth", String(depth));
    if (kind === "document") {
      const count = docTaskCounts
        ? (docTaskCounts.get(rec.id) || 0)
        : snapshot.tasks.filter(i => !MENTION_KINDS.includes(i.nativeKind) && (i.parentId || i.values.parentId) === rec.id).length;
      if (count) {
        kit.button(marks, {
          label: t("Contains {count} tasks", { count }), icon: "list-checks", variant: "quiet", size: "small",
          tooltip: t("Show this document's tasks"), onClick: e => { e.stopPropagation(); this.showDocumentTasks(rec.source?.path || ""); },
        }).dataset.focusKey = `${rec.id}-tasks`;
      }
    }
    this.discussion(row, rec, "task", "", marks);
    const blocked = !snapshot.canWrite || conflicted(rec), acc = knownAccess || this.mentionActionAccess(rec, snapshot, precomputedLink);
    const convert = rowAction(actions, `${rec.id}-promote`, {
      icon: "list-plus", label: t("Convert to task"), action: "convert-to-task",
      disabled: blocked || Boolean(acc.convert), title: acc.convert?.text || "",
      onClick: () => this.attemptMention(rec.id, "Convert to task", async mark => { await this.plugin.promote(rec, mark); }, convert),
    });
    const link = rowAction(actions, `${rec.id}-link`, {
      icon: "link", label: t("Link to task"), action: "link-to-task",
      disabled: blocked || Boolean(acc.link), title: acc.link?.text || "",
      onClick: () => this.attemptMention(rec.id, "Link to task", mark => this.plugin.linkMention(rec, mark), link),
    });
    wireMenu(this, row, actions, rec.id, () => [
      { title: "Open details", icon: "panel-right-open", action: () => openDetailOf(this, "task", rec.id) },
      { title: "Open source", icon: "file-text", action: () => this.openMention(rec) },
      "separator",
      { title: "Propose decision", icon: "vote", disabled: blocked, action: () => this.attemptMention(rec.id, "Propose decision", () => this.plugin.propose(rec.id)) },
    ], { context: false });
    const failure = this.mentionErrors?.get(rec.id), rest = lines.slice(kind === "document" ? 0 : 1).join(" ");
    if (failure) {
      const line = kit.cell(row, "mod-detail orbit-board-cell is-error");
      kit.el(line, "span", "orbit-board-cell-text", failure.text);
      if (!failure.shown) { line.setAttribute("role", "alert"); failure.shown = true; }
      rowAction(line, `${rec.id}-dismiss`, {
        icon: "x", label: t("Dismiss"), onClick: () => { this.mentionErrors.delete(rec.id); this.refreshSafely(true); },
      });
    } else if (rest && this.opt("density", "mentions") !== "compact") {
      kit.cell(row, "mod-detail orbit-board-cell", rest);
    }
    threadLast(row);
    return row;
  },

  openMention(rec) {
    return this.attemptMention(rec.id, "Open source", async () => {
      const api = this.plugin.provider();
      if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
      await api.workspace.openSource(rec.id);
      return true;
    });
  },
  showDocumentTasks(path) { this.setSearch(path); this.selectTab("tasks", ""); },

  async attemptMention(id, label, action, ctrl = null) {
    const { runBusy } = kitLoading(), { LOAD_TIMEOUT_CODE } = require("../../orbit-core/ui/load-state");
    try {
      const mark = this.mentionReadAction(id);
      const done = ctrl?.isConnected ? await runBusy(ctrl, () => action(mark), { deadlineMs: MENTION_ACTION_DEADLINE_MS }) : await action(mark);
      if (done) this.markMentionRead(id, mark);
      if (this.mentionErrors?.delete(id)) this.refreshSafely(true);
    } catch (err) {
      if (err?.code === LOAD_TIMEOUT_CODE) return;
      (this.mentionErrors ||= new Map()).set(id, { text: t("{field}: {value}", { field: t(label), value: errorText(err) }) });
      this.refreshSafely(true);
    }
  },
};

async function linkMention(plugin, record, onLinked = null) {
  const api = plugin.writableProvider(), cur = api.get("task", record.id);
  if (!cur || conflicted(cur) || !same(cur.heads, record.heads)) throw new Error("This mention changed. Refresh and review it before linking it.");
  const { pickTasks, taskItem } = require("../../orbit-collab-core/pickers");
  const actor = api.getActor(), tasks = plugin.snapshot().tasks.filter(r => !MENTION_KINDS.includes(r.nativeKind) && !conflicted(r));
  const describe = r => {
    if (!r.source?.personal) return { ...taskItem(r), disabled: true, hint: t("Only tasks in member task notes can link mentions.") };
    if (!canEdit(r, actor)) return { ...taskItem(r), disabled: true, hint: t("You do not have permission to edit this item.") };
    const ref = r.source?.path ? noteAccessRefusal(plugin.app, api, r.source.path, { action: "edit", actor, doc: docPolicyOf(r) }) : null;
    return ref ? { ...taskItem(r), disabled: true, hint: ref.text } : taskItem(r);
  };
  pickTasks(plugin.app, {
    tasks, title: t("Link to task"), applyLabel: t("Link"), describe,
    onApply: async id => {
      const live = await plugin.readyProvider(true), task = live.get("task", id);
      if (!task) throw new Error("Native task not found; refresh the watched folders.");
      if (task.source?.path) await assertNoteAccess(plugin.app, live, task.source.path, { action: "edit", doc: docPolicyOf(task) });
      await live.workspace.linkMention(record.id, id, task.heads);
      onLinked?.();
    },
  });
}

module.exports = { linkMention, mentionText, mentionsPanel };
