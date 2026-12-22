"use strict";

const { Component, TFile } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { canEdit } = require("../../orbit-collab-core/permissions");
const { place } = require("../../orbit-collab-core/store-layout");
const {
  openTrajectory, reviewsApi, reviewSteps, performStep, doneText,
  reviewsByDecision, stateChip, REVIEW_STATES,
} = require("../../orbit-collab-core/trajectory");
const { MOVES, VERDICTS, waitsFor, HELD_VERDICT_TEXT } = require("../../orbit-collab-core/review-state");
const { PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { tallyDecision, decisionState: computedState, voteWakeAt, voteWakeDelay, heldBallotsOf, HELD_VOTE_TEXT } = require("../../orbit-core/collab/decisions-tally");
const { PRIORITY_TONES } = require("../../orbit-collab-core/pickers");
const { decisionWaitsFor } = require("../../orbit-collab-core/relevance");
const { flashElement } = require("../../orbit-core/collab/flash");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { documentLifecycle, deletedThread, deletedDocument, decisionDiscussionHidden } = require("../../orbit-core/collab/notification-links");
const {
  pluginApi, element, input, titleCase, conflicted, friendly, stripMd, plainLine, fileName,
  inlineMark, richText, renderMarkdown, renderConflicts, hierarchy, assigneesOf, errorText,
  collator, openMenu, commentsApi, adminState, chip, memberLabelMap, taskLocation, openTaskLocation,
  followPath: resolveMovePath, MENTION_KINDS, MEMBER_ROOT, COMMENTS_MISSING, docPolicyOf,
  noteAccessRefusal, assertNoteAccess, taskCreateTargetPath, kitLoading, same,
} = require("./ui");
const {
  itemRow, kindIcon, timeCell, rowAction, threadLast, syncPanelGroups,
  splitWaiting, waitingSpec, coldRecord, retryCold, warmRecord, coldTopics, thawTopics, olderRow,
} = require("./rows");
const { BoardModal, kitButton, kitField } = require("./modals");

const agentTags = () => require("../../orbit-core/collab/agent-tags");
const noticeModel = () => require("../../orbit-core/collab/notices");
const identities = () => require("../../orbit-core/collab/identities");
const notifySections = () => require("../../orbit-collab-core/notify-sections");

const MENTION_ACTION_DEADLINE_MS = 3600000;
const INVOLVED = "@involved";
const REVIEW_FLASH_MS = 1800;
const RECENT_MS = 30 * 86400000;
const EVERYONE = "*";
const NOTIFY_MISSING = "Enable Orbit Notify to read and post notices.";
const PANEL_CFG = {
  mentions: { cols: "20px minmax(0, 1fr) 64px 76px", detailCol: "2 / -1" },
  reviews: { cols: "20px minmax(0, 1fr) 144px 64px 76px", detailCol: "2 / -1" },
  posts: { cols: "20px minmax(0, 1fr) 64px 76px", detailCol: "2 / -1" },
  decisions: { cols: "20px minmax(0, 1fr) 188px 52px 64px", detailCol: "" },
  notices: { cols: "20px minmax(0, 1fr) 76px", detailCol: "2 / -1" },
};
const GRANULARITY = {
  heading: ["Section", "heading"], list: ["List", "list"], paragraph: ["Paragraph", "pilcrow"],
  blockquote: ["Quote", "quote"], document: ["Document", "file-text"],
};
const DATED = /^(\d{4})(?:-(\d{2})-(\d{2})|(\d{2})(\d{2})|-(\d{2}))(?=$|[\s_-])/;
const REVIEW_GROUPS = [
  ["pending", "eye", "accent"], ["changes-requested", "pencil-line", "orange"],
  ["revised", "file-check-2", "blue"], ["approved", "circle-check", "green"],
];
const REQUEST_GROUP = ["requests", "git-pull-request", "purple"];
const POST_ICONS = {
  task: ["Task", "list-checks"], mention: ["Mention", "at-sign"],
  decision: ["Decision", "vote"], document: ["Document", "file-text"],
};
const DEC_ICONS = { draft: "backlog", open: "in-progress", closed: "done" };
const AUDIENCE = {
  everyone: ["megaphone", "accent"], direct: ["message-circle", "blue"],
  orbit: ["triangle-alert", "gray"], sent: ["send", "gray"],
};
const NOTICE_KINDS = {
  release: ["package", "Release"], orbit: ["triangle-alert", "Orbit notice"], report: ["bot", "Report"],
};
const DAY_TITLES = Object.freeze({
  today: "Today", yesterday: "Yesterday", week: "Earlier this week", month: "Earlier this month",
});
const MONTH_KEY = /^(\d{4})-(\d{2})$/;
const mentionTextCache = new WeakMap();
const monthTitles = new Map();
let addrSerial = 0;

const appOf = v => v.app || v.plugin.app;
const runView = (v, label, fn, ctrl = null) => void v.plugin.run(label, fn, ctrl, v);
const teamOf = p => { try { return p?.provider?.()?.team?.() || null; } catch { return null; } };
const plain = s => stripMd(s).replace(/^#+\s*/, "").replace(/\s+/g, " ").trim();
const folderOf = p => { const f = String(p || "").split("/").slice(0, -1).join("/"); return f ? friendly(f) : ""; };
const sepOf = () => language() === "en" ? ", " : "、";
const newestStr = (a, b) => a < b ? 1 : a > b ? -1 : 0;
const shortTime = v => {
  const d = new Date(v || "");
  return Number.isFinite(d.getTime())
    ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "";
};

function openDetailOf(view, kind, id, opts) {
  if (typeof view.openDetail === "function") {
    if (!view.openDetail(kind, id, opts)) return false;
    const snap = view.plugin.snapshot();
    return (kind === "decision" ? snap.decisions : snap.tasks).some(record => record.id === id);
  }
  return kind === "decision" ? view.plugin.openDecision(id, opts) : view.plugin.openTask(id, opts);
}

function syncPanel(view, mode, { groups = [], empty = null, older = null } = {}) {
  const cfg = PANEL_CFG[mode];
  return syncPanelGroups(view, {
    mode, cols: cfg.cols, detailCol: cfg.detailCol, className: `is-${mode}`,
    compact: view.opt("density", mode) === "compact", groups, empty, older,
  });
}

function groupSpec(prefix, id, title, items, opts = {}) {
  const key = `${prefix}:${id}`;
  const { iconFn, ...rest } = opts;
  const spec = {
    key, pageKey: key, datasetGroup: id, title,
    count: Array.isArray(items) ? items.length : (opts.count ?? 0),
    folded: true, items: typeof items === "function" ? items : () => items, ...rest,
  };
  if (iconFn) Object.defineProperty(spec, "icon", { get: iconFn, enumerable: true });
  return spec;
}

function panelRow(view, body, {
  focusKey, className, onOpen, kind, trail, title, titleTip,
  unread, meta, metaTip, num, numLabel, people, peopleLabel, snapshot, time,
}) {
  const row = itemRow(body, { focusKey, className, onOpen });
  if (kind) kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), kind.icon, kind.label || "", kind.tone || "");
  const titleCell = kit.cell(row, "mod-title orbit-board-cell is-title");
  if (trail) kit.el(titleCell, "span", "orbit-board-trail", trail);
  const titleEl = kit.el(titleCell, "span", "orbit-board-title", title);
  if (titleTip) titleEl.title = titleTip;
  const marks = kit.el(titleCell, "span", "orbit-board-marks");
  if (unread) {
    row.classList.add("is-unread");
    inlineMark(marks, { text: t("Unread"), tone: "accent" });
  }
  if (meta !== undefined) {
    const cls = typeof meta === "object" ? meta.cls : "is-folder";
    const text = typeof meta === "object" ? meta.text : meta;
    const cell = kit.cell(row, `mod-meta orbit-board-cell ${cls}`, text);
    if (metaTip) cell.title = metaTip;
  }
  if (num !== undefined) {
    const cls = typeof num === "object" ? num.cls : "";
    const text = typeof num === "object" ? num.text : num;
    const cell = kit.cell(row, `mod-num orbit-board-cell${cls ? ` ${cls}` : ""}`, text);
    if (numLabel !== undefined) cell.setAttribute("aria-label", numLabel);
  }
  if (people !== undefined) {
    const cell = kit.cell(row, "mod-icon orbit-board-cell is-people");
    if (people) view.renderPeople(cell, people, snapshot, { max: 3 });
    if (peopleLabel) cell.setAttribute("aria-label", peopleLabel);
  }
  if (time !== undefined) timeCell(row, time);
  const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
  return { row, titleCell, marks, actions };
}

function wireMenu(view, row, actions, key, getEntries, { button = true, context = true } = {}) {
  if (button) {
    const more = rowAction(actions, `${key}-more`, {
      icon: "more-horizontal", label: t("More actions"), action: "more", hasPopup: "menu",
      onClick: e => openMenu(view.plugin, getEntries(), e, more, view),
    });
  }
  if (context) {
    row.addEventListener("contextmenu", e => {
      e.preventDefault();
      openMenu(view.plugin, getEntries(), e, row, view);
    });
  }
}

function shortDateTime(value) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return friendly(value);
  const yr = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try {
    return d.toLocaleString(language() === "en" ? "en-US" : "zh-CN", {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", ...yr,
    });
  } catch { return d.toLocaleString(); }
}

const readBallots = api => { try { return api?.list?.("ballot") || []; } catch { return []; } };
function watchVotes(previous, states, now, update) {
  clearTimeout(previous);
  let until = Infinity, next = null;
  for (const state of states) {
    const at = voteWakeAt(state?.vote);
    if (at > now && at < until) { until = at; next = state.vote; }
  }
  const delay = voteWakeDelay(next, now);
  return { until, timer: delay === null ? null : setTimeout(update, delay) };
}
function indexBallots(ballots) {
  const map = new Map();
  for (const i of Array.isArray(ballots) ? ballots : []) {
    const did = i?.values?.decisionId || (typeof i?.id === "string" && i.id.includes("--") ? i.id.slice(0, i.id.indexOf("--")) : "");
    if (did) (map.get(did) || map.set(did, []).get(did)).push(i);
  }
  return map;
}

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
const headingTrail = rec => (Array.isArray(rec.source?.headings) ? rec.source.headings : [])
  .map(i => plain(typeof i === "string" ? i : i?.text ?? i?.title ?? "")).filter(Boolean);

function breadcrumb(rec) {
  const trail = headingTrail(rec);
  const name = plain(fileName(rec.source?.path || rec.values?.note)).toLocaleLowerCase();
  return trail.length && trail[0].toLocaleLowerCase() === name ? trail.slice(1) : trail;
}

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
      onClick: () => this.attemptMention(rec.id, "Convert to task", () => this.plugin.promote(rec), convert),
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

const notifyReviews = app => {
  const api = pluginApi(app, "orbit-notify");
  return api?.version === 1 && typeof api.reviewRequests === "function" ? api : null;
};
const waitingFor = (row, actor) => waitsFor(row, actor, row.requester || "");

function refusal(row, to) {
  if (!to || row.state === to) return "";
  if (!MOVES[row.state]?.includes(to)) {
    return to === "revised" ? "Only pages with requested changes can be marked as revised."
      : to === "pending" ? "Only approved pages can be reopened for review."
        : "Reopen the review before changing an approved page.";
  }
  return VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page.";
}

const reviewsPanel = {
  reviewMatches(row, snap, member = this.state.filters.assignee, query = this.state.filters.query) {
    const who = member === "@me" || member === INVOLVED ? snap.actor : member;
    const todo = member === "@me" ? this.notifyKeys?.("reviews", snap) || null : null;
    if (member === "@me" && !(todo?.has(`page:${row.path}`) || waitingFor(row, who))) return false;
    if (member && member !== "@me" && (!who || ![...row.reviewers, ...row.authors].includes(who))) return false;
    const q = String(query || "").trim().toLocaleLowerCase();
    return !q || [row.title, row.path].some(v => String(v || "").toLocaleLowerCase().includes(q));
  },
  reviewListed(path, member) {
    try {
      const row = (reviewsApi(appOf(this))?.list() || []).find(i => i.path === path);
      return Boolean(row) && this.reviewMatches(row, this.plugin.snapshot(), member, "");
    } catch { return false; }
  },
  reviewRequests(member = this.state.filters.assignee, query = this.state.filters.query) {
    if (member !== "@me") return [];
    let rows = [];
    try { rows = notifyReviews(appOf(this))?.reviewRequests() || []; } catch {}
    const q = String(query || "").trim().toLocaleLowerCase();
    return (Array.isArray(rows) ? rows : []).filter(r => typeof r?.id === "string" && (!q || [r.title, r.reason].some(v => String(v || "").toLocaleLowerCase().includes(q))));
  },
  reviewPages(snap) {
    const todo = this.notifyKeys?.("reviews", snap) || null;
    return (reviewsApi(appOf(this))?.list() || [])
      .filter(r => (todo ? todo.has(`page:${r.path}`) : waitingFor(r, snap.actor)) && this.reviewMatches(r, snap, "")).length;
  },
  reviewCount(snap) { return this.reviewPages(snap) + this.reviewRequests("@me").length; },

  renderReviews(snap) {
    const app = appOf(this), reviews = reviewsApi(app);
    const compact = this.opt("density", "reviews") === "compact", lang = language();
    const fail = (icon, text) => syncPanel(this, "reviews", { empty: { icon, text } });
    this.reviewCards = new Map();
    if (!reviews) { fail("file-check-2", t("Update and enable Orbit Identity first.")); return; }
    let rows = [];
    try { rows = reviews.list(); } catch (err) { fail("triangle-alert", errorText(err)); return; }
    const focus = this.focusReview || "", now = Date.now(), requests = this.reviewRequests();
    const shown = rows.filter(r => r.path === focus || this.reviewMatches(r, snap)), names = collator();
    const order = this.sortFor?.("reviews") === "title"
      ? (a, b) => names.compare(a.title, b.title) || b.updated - a.updated
      : (a, b) => b.updated - a.updated || a.path.localeCompare(b.path);
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("reviews", snap) || null : null;
    if (!shown.length && !requests.length && !waitingKeys) {
      fail("file-check-2", t(shown.length < rows.length ? "No reviews match these filters." : "No pages are waiting for review. Pages that name reviewers in Reviewer appear here."));
      return;
    }
    const comments = this.reviewComments(app), listDoc = this.board.ownerDocument, labels = memberLabelMap(snap);
    const lazyIcon = (icon, tone) => () => kindIcon(listDoc.createElement("span"), icon, "", tone);
    const pageSig = r => {
      const note = this.reviewNotes?.get(r.path);
      return JSON.stringify([
        r.path, r.state, r.title, r.round, r.updated, r.next, Boolean(r.incomplete), r.reviewers,
        (r.reviewers || []).map(id => labels.get(id) || ""), r.decisionId, comments.get(r.path) || 0,
        note?.text || "", note?.tone || "", compact, lang,
      ]);
    };
    const reqSig = r => JSON.stringify([r.id, r.title, r.reason, r.sender, compact, lang]);
    let groupSpecs;
    if (waitingKeys) {
      const joined = splitWaiting(this, "reviews", snap, [
        ...shown.filter(r => waitingKeys.has(`page:${r.path}`)).sort(order).map(page => ({ page })),
        ...requests.filter(r => waitingKeys.has(`request:${r.id}`)).map(request => ({ request })),
      ], i => [i.page ? `page:${i.page.path}` : `request:${i.request.id}`]);
      const waitingPages = new Set(joined.items.filter(i => i.page).map(i => i.page));
      const others = shown.filter(r => !waitingPages.has(r)).sort(order);
      const [, reqIcon, reqTone] = REQUEST_GROUP;
      const toneOf = r => REVIEW_GROUPS.find(([s]) => s === r.state) || REVIEW_GROUPS[0];
      const common = {
        rowKey: e => e.page ? `review:${e.page.path}` : `request:${e.request.id}`,
        rowSig: e => e.page ? pageSig(e.page) : reqSig(e.request),
        renderRow: (body, e) => e.request
          ? this.renderRequestRow(body, e.request, { icon: reqIcon, tone: reqTone })
          : this.renderReviewRow(body, e.page, { icon: toneOf(e.page)[1], tone: toneOf(e.page)[2], comments: comments.get(e.page.path) || 0 }),
      };
      const waitGroup = waitingSpec(this, { ...common, section: "reviews", key: "reviews:@waiting", iconKey: "review:inbox:accent", items: joined.items, entries: joined.entries });
      Object.defineProperty(waitGroup, "icon", { get: lazyIcon("inbox", "accent"), enumerable: true });
      groupSpecs = [
        waitGroup,
        ...(others.length ? [groupSpec("reviews", "@others", t("Other reviews involving you"), () => others.map(page => ({ page })), {
          ...common, iconFn: lazyIcon("file-check-2", "gray"), iconKey: "review:file-check-2:gray", count: others.length,
        })] : []),
      ];
    } else {
      groupSpecs = REVIEW_GROUPS.flatMap(([state, icon, tone]) => {
        let items = shown.filter(r => r.state === state), older = 0;
        if (state === "approved") {
          const recent = items.filter(r => now - r.updated <= RECENT_MS || r.path === focus);
          older = items.length - recent.length;
          items = recent;
        }
        if (!items.length) return [];
        if (focus && items.some(r => r.path === focus)) this.unfoldForVisit(`reviews:${state}`, "reviews");
        return [groupSpec("reviews", state, t(REVIEW_STATES[state].lane), () => [...items].sort(order), {
          iconFn: lazyIcon(icon, tone), iconKey: `review:${icon}:${tone}`, count: items.length,
          folded: state === "approved" && !items.some(r => r.path === focus),
          rowKey: r => `review:${r.path}`, rowSig: pageSig,
          renderRow: (body, r) => this.renderReviewRow(body, r, { icon, tone, comments: comments.get(r.path) || 0 }),
          tail: older ? body => kit.el(body, "p", "orbit-board-group-note", t("{count} approved earlier are not shown.", { count: older })) : null,
          tailSig: older ? `${older}:${lang}` : "",
        })];
      });
      if (requests.length) {
        const [key, icon, tone] = REQUEST_GROUP;
        groupSpecs.push(groupSpec("reviews", key, t("Pull requests waiting for your review"), requests, {
          iconFn: lazyIcon(icon, tone), iconKey: `review:${icon}:${tone}`, folded: false,
          rowKey: r => `request:${r.id}`, rowSig: reqSig, renderRow: (body, r) => this.renderRequestRow(body, r, { icon, tone }),
        }));
      }
    }
    const listState = syncPanel(this, "reviews", { groups: groupSpecs });
    for (const e of listState.groups.values()) for (const n of e.rows.values()) if (n.dataset.path) this.reviewCards.set(n.dataset.path, n);
    this.revealReview();
  },

  renderRequestRow(body, row, { icon, tone }) {
    const app = appOf(this), key = `request:${row.id}`;
    const open = () => runView(this, "Open pull request", () => notifyReviews(app)?.openReviewRequest(row.id));
    const { row: node, actions } = panelRow(this, body, {
      focusKey: key, className: "orbit-board-review is-request", onOpen: open,
      kind: { icon, label: t("Pull request"), tone }, title: row.title, meta: row.reason, people: null, num: "",
    });
    node.dataset.request = row.id;
    rowAction(actions, `${key}-open`, { icon: "external-link", label: t("Open pull request"), action: "open", onClick: open });
    return node;
  },

  reviewComments(app) {
    const counts = new Map(), comments = commentsApi(app);
    if (typeof comments?.topics === "function") {
      try {
        for (const tp of comments.topics({}) || []) {
          if ((tp.topicKind || tp.kind) === "document" && tp.path) counts.set(tp.path, (counts.get(tp.path) || 0) + (Number(tp.commentCount) || 0));
        }
      } catch {}
    }
    return counts;
  },

  renderReviewRow(body, row, { icon, tone, comments = 0 } = {}) {
    const app = appOf(this), key = `review:${row.path}`, snap = this.plugin.snapshot();
    const { row: node, marks, actions } = panelRow(this, body, {
      focusKey: key, className: "orbit-board-review",
      onOpen: () => runView(this, "Open document", () => this.plugin.openNote(row.path)),
      kind: { icon, label: t(REVIEW_STATES[row.state]?.label || "Unknown"), tone },
      title: friendly(row.title), titleTip: row.path,
      meta: row.path.split("/").slice(0, -1).filter(Boolean).slice(-2).map(friendly).join(" › "), metaTip: row.path,
      people: row.reviewers || [], snapshot: snap,
      peopleLabel: t("{field}: {value}", { field: t("Reviewers"), value: (row.reviewers || []).map(l => `@${l}`).join(", ") || "—" }),
      time: row.updated,
    });
    node.dataset.path = row.path;
    node.dataset.state = row.state;
    this.reviewCards.set(row.path, node);
    if (row.round > 1) inlineMark(marks, { text: t("Round {n}", { n: row.round }) });
    if (row.incomplete) inlineMark(marks, { icon: "hourglass", text: t(HELD_VERDICT_TEXT), tone: "warning" });
    if (comments) inlineMark(marks, { icon: "message-square", text: String(comments), label: t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) });
    const steps = row.next.filter(to => to !== "pending");
    if (steps.length) {
      reviewSteps(actions, row, { app, steps, focusKey: key, report: (text, res) => this.reviewReport(row.path, text, res), onDone: to => this.reviewMoved(row.path, to) });
    }
    rowAction(actions, `${key}-trajectory`, {
      icon: "git-graph", label: t("Review trajectory"), action: "trajectory",
      onClick: () => runView(this, "Review trajectory", () => openTrajectory(app, row.path)),
    });
    wireMenu(this, node, actions, key, () => this.reviewMenu(row));
    this.renderReviewNote(row.path, node);
    return node;
  },

  reviewMenu(row) {
    const app = appOf(this);
    return [
      { title: "Open document", icon: "file-text", action: () => this.plugin.openNote(row.path) },
      ...(row.decisionId ? [{ title: "Open review decision", icon: "vote", action: () => openDetailOf(this, "decision", row.decisionId) }] : []),
      {
        title: "Copy link", icon: "link",
        action: async () => {
          if (!globalThis.navigator?.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
          await globalThis.navigator.clipboard.writeText(this.plugin.reviewLink(row.path));
          this.reviewReport(row.path, t("Copied"), "success");
        },
      },
      ...(row.next.includes("pending") ? ["separator", { title: "Reopen review", icon: "rotate-ccw", action: () => this.reviewStep(row, "pending") }] : []),
      "separator",
      { title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, row.path) },
    ];
  },

  async reviewStep(row, to) {
    this.reviewReport(row.path, "", "");
    const refused = row.next.includes(to) ? "" : refusal(row, to);
    if (refused) { this.reviewReport(row.path, t(refused), "error"); return; }
    try {
      await performStep(appOf(this), row, to);
      this.reviewReport(row.path, doneText(to), "success");
      this.reviewMoved(row.path, to);
    } catch (err) { this.reviewReport(row.path, errorText(err), "error"); }
  },

  reviewMoved(path, to) {
    this.flashReview = { path, state: to, until: Date.now() + 5000 };
    if (to === "approved") this.setFolded("reviews:approved", false, "reviews");
    const doc = this.contentEl.ownerDocument, active = doc.activeElement;
    if (!active || active === doc.body || this.board.contains(active)) this.pendingFocusKey = `review:${path}`;
    this.refreshSafely?.(true);
  },

  reviewReport(path, text, tone) {
    this.reviewNotes ||= new Map();
    clearTimeout(this.reviewNotes.get(path)?.timer);
    if (!text) this.reviewNotes.delete(path);
    else {
      const entry = { text, tone };
      if (tone !== "error") {
        entry.timer = setTimeout(() => {
          if (this.reviewNotes.get(path) === entry) { this.reviewNotes.delete(path); this.renderReviewNote(path); }
        }, 4000);
      }
      this.reviewNotes.set(path, entry);
    }
    this.renderReviewNote(path);
  },

  renderReviewNote(path, node = this.reviewCards?.get(path)) {
    if (!node) return;
    this.reviewNoteNodes ||= new WeakMap();
    this.reviewNoteNodes.get(node)?.remove();
    const note = this.reviewNotes?.get(path);
    if (!note) return;
    const line = kit.cell(node, `mod-detail orbit-board-cell is-note${note.tone === "error" ? " is-error" : ""}`, note.text);
    line.dataset.tone = note.tone;
    line.setAttribute("role", note.tone === "error" ? "alert" : "status");
    this.reviewNoteNodes.set(node, line);
  },

  revealReview() {
    const flash = this.flashReview, focus = this.focusReview;
    this.focusReview = "";
    if (flash && Date.now() > flash.until) this.flashReview = null;
    const moved = flash && this.reviewCards.get(flash.path);
    if (moved && moved.dataset.state === flash.state) { this.flashReview = null; this.flashCard(moved); }
    const node = focus && this.reviewCards.get(focus);
    if (!node) return;
    this.flashCard(node);
    require("../../orbit-core/runtime/frame").frameScheduler(this.contentEl.ownerDocument.defaultView).write(() => {
      if (node.isConnected) { node.scrollIntoView?.({ block: "nearest" }); node.focus?.({ preventScroll: true }); }
    });
  },

  flashCard(node) {
    node.classList.add("is-flash");
    const timers = this.reviewFlashTimers ||= new Set();
    const timer = setTimeout(() => { timers.delete(timer); node.classList.remove("is-flash"); }, REVIEW_FLASH_MS);
    timers.add(timer);
  },
  clearReviewTimers() {
    for (const timer of this.reviewFlashTimers || []) clearTimeout(timer);
    this.reviewFlashTimers?.clear();
    for (const entry of this.reviewNotes?.values() || []) clearTimeout(entry.timer);
  },
};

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
  return v.owner === login || (k === "decision" ? (v.eligible || []).includes(login) : k === "task" && Boolean(tp.record) && assigneesOf(tp.record).includes(login));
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

const decActivity = r => r.history?.at(-1)?.at || "";
const decByTitle = (a, b) => friendly(a.values.title).localeCompare(friendly(b.values.title));
const decRank = r => PRIORITIES.indexOf(r.values.priority || "none");
const decDeadline = r => r.values.closesAt || "9999";
const DEC_ORDER = {
  priority: (a, b) => decRank(b) - decRank(a) || decActivity(b).localeCompare(decActivity(a)) || decByTitle(a, b),
  deadline: (a, b) => decDeadline(a).localeCompare(decDeadline(b)) || decRank(b) - decRank(a) || decByTitle(a, b),
  updated: (a, b) => decActivity(b).localeCompare(decActivity(a)) || decByTitle(a, b),
};

function heldBallotsFor(app) {
  let held = null;
  try { const api = pluginApi(app, "orbit-identity"); held = typeof api?.held === "function" ? api.held() : null; } catch {}
  const recs = Array.isArray(held?.records) ? held.records : [];
  return { of: recs.length ? heldBallotsOf.bind(null, held) : null, key: recs.map(e => String(e?.key || "")).sort().join("|") };
}

function decisionState(rec, ballots = [], { team = null, now = Date.now(), name = l => `@${l}`, heldBallots = null } = {}) {
  if (conflicted(rec)) return { key: "conflict", label: "Conflict", tone: "red", vote: null, note: null };
  let vote = null;
  try { vote = Array.isArray(rec.values.options) ? computedState(rec, ballots, { team, now, heldBallots }) : null; } catch {}
  const phase = vote?.phase || (rec.values.status === "open" ? "voting" : rec.values.status);
  const readyAt = vote?.counting && vote?.deadline ? shortTime(new Date(voteWakeAt(vote)).toISOString()) : "";
  const held = Boolean(vote && (vote.tally?.held > 0 || vote.result?.incomplete === true || vote.tally?.result?.incomplete === true));
  const note = !vote ? null
    : held ? { text: t(HELD_VOTE_TEXT), tone: "orange" }
    : phase === "voting" && vote.counting ? { text: readyAt ? t("Result at {time}", { time: readyAt }) : t("Counting votes"), tone: "orange" }
    : phase === "ended" && vote.waiting === "tiebreak" ? { text: t("Tied, waiting for {name}", { name: name(team?.tieBreaker || rec.values.owner) }), tone: "orange" }
    : phase === "ended" && vote.waiting === "owner"
      ? { text: t(vote.result?.other ? "Other leads, waiting for the owner" : vote.result?.empty ? "No votes by the deadline" : "Too few voters by the deadline"), tone: "orange" }
    : phase === "voting" && vote.extensions > 0
      ? { text: t(vote.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}", { date: shortDateTime(vote.deadline) }), tone: "orange" }
    : null;
  if (phase === "draft") return { key: "draft", label: "Draft", tone: "gray", vote, note };
  if (phase === "voting") return { key: "open", label: vote?.counting ? "Counting" : "Voting", tone: vote?.counting ? "orange" : "accent", vote, note, heldBallots };
  return { key: "closed", label: "Closed", tone: "green", vote, note };
}

const outcomeLabel = (rec, out = rec.values.outcome) => !out
  ? "" : friendly(rec.values.options?.find(o => o.id === out)?.label || t(out === "other" ? "Other" : "Unavailable option"));

function countsLine(v, result, limit = 3) {
  const clean = s => friendly(s).replace(/[*_~`>#$[\]]/g, "").replace(/\s+/g, " ").trim();
  const ids = [...(v.options || []).map(o => o.id), ...(v.allowOther ? ["other"] : [])];
  const counts = ids
    .map((id, i) => ({ i, count: result.counts?.[id] || 0, label: id === "other" ? t("Other") : clean(v.options.find(o => o.id === id)?.label || "") }))
    .sort((a, b) => b.count - a.count || a.i - b.i);
  return counts.slice(0, limit).map(c => `${c.label.length > 24 ? `${c.label.slice(0, 24)}…` : c.label} ${c.count}`).join(" · ") + (counts.length > limit ? " …" : "");
}

const ballotBelongs = (item, did, actor) => Boolean(item && !conflicted(item) && !item.values?.withdrawn)
  && (item.id === `${did}--${actor}` || (item.values?.decisionId === did && (item.values?.owner || item.history?.[0]?.actor || "") === actor));

function decisionWaits(rec, actor, state, { team = null, members = [], ballots = [], ballotsByDecision = null } = {}) {
  if (!actor || !state || state.key === "conflict") return false;
  const cands = ballotsByDecision ? (ballotsByDecision.get(rec.id) || []) : ballots;
  return decisionWaitsFor(rec, state.vote, actor, {
    team, heldBallots: state.heldBallots, memberIds: members.map(m => m?.id).filter(Boolean),
    ballot: cands.find(i => ballotBelongs(i, rec.id, actor)) || null,
  });
}

function decisionRelated(rec, actor, { ballots = [], ballotsByDecision = null, state, team = null, members = [] } = {}) {
  if (!actor || !state || conflicted(rec)) return false;
  const v = rec.values, own = v.owner === actor;
  const cands = ballotsByDecision ? (ballotsByDecision.get(rec.id) || []) : ballots;
  const voted = cands.some(i => ballotBelongs(i, rec.id, actor));
  if (state.key === "draft") return own;
  if (decisionWaits(rec, actor, state, { team, members, ballots, ballotsByDecision })) return true;
  return state.key === "open" ? (!v.eligible?.length || v.eligible.includes(actor)) && !voted : own || voted;
}

function linkedDecisions(snap, task) {
  const decisions = snap?.decisions || [], own = task?.values?.decisionId || "", found = [];
  if (own) found.push({ id: own, record: decisions.find(r => r.id === own) || null, own: true });
  const linking = decisions.filter(r => r.id !== own && (
    r.values?.taskId === task?.id || (Array.isArray(r.values?.links) && r.values.links.some(l => l.kind === "task" && l.target === task?.id))
  )).sort((a, b) => decActivity(b).localeCompare(decActivity(a)) || a.id.localeCompare(b.id));
  for (const r of linking) found.push({ id: r.id, record: r, own: false });
  return found;
}

function linkedDecisionStates(plugin, snap, task, now) {
  const linked = linkedDecisions(snap, task);
  if (!linked.length) return linked;
  const team = teamOf(plugin), heldBallots = heldBallotsFor(plugin.app).of;
  for (const entry of linked) {
    const ballots = snap.ballotsByDecision ? (snap.ballotsByDecision.get(entry.id) || []) : (snap.ballots || []);
    if (entry.record) entry.state = decisionState(entry.record, ballots, { team, now, heldBallots });
  }
  return linked;
}

const decisionsPanel = {
  decisionContext(snap) {
    const now = Date.now(), team = teamOf(this.plugin), ballotKey = this.plugin.journalKindKey?.("ballot") ?? null;
    const held = heldBallotsFor(appOf(this));
    const dataKey = JSON.stringify([ballotKey, this.plugin.serials?.reviews ?? null, team?.decisionFormat || 1, team?.tieBreaker || "", held.key]);
    const cached = this.decisionCache;
    if (cached && cached.decisionsRef === snap.decisions && cached.membersRef === snap.members && cached.dataKey === dataKey && ballotKey !== null && now < cached.validUntil) return cached;
    const ballots = Array.isArray(snap.ballots) ? snap.ballots : readBallots(this.plugin.provider());
    const ballotsByDecision = snap.ballotsByDecision instanceof Map ? snap.ballotsByDecision : indexBallots(ballots);
    const name = l => this.memberLabel?.(l) || `@${l}`;
    const states = new Map(snap.decisions.map(r => [r.id, decisionState(r, ballotsByDecision.get(r.id) || [], { team, now, name, heldBallots: held.of })]));
    const wake = watchVotes(this.decisionTimer, states.values(), now, () => {
      this.decisionCache = null;
      this.refreshSafely();
    });
    this.decisionTimer = wake.timer;
    this.decisionEpoch = (this.decisionEpoch || 0) + 1;
    return this.decisionCache = {
      snapshot: snap, dataKey, decisionsRef: snap.decisions, membersRef: snap.members, ballots, ballotsByDecision,
      team, validUntil: wake.until, states, members: snap.members || [], epoch: this.decisionEpoch,
    };
  },

  decisionMatches(rec, snap, ctx, member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase()) {
    const todo = member === "@me" ? this.notifyKeys("decisions", snap) : null;
    if (!todo?.has(`decision:${rec.id}`) && (member === "@me" ? !decisionRelated(rec, snap.actor, { ...ctx, state: ctx.states.get(rec.id) }) : !this.memberMatches(rec, snap, member))) return false;
    const priorities = this.filtersOf("decisions").priority || [];
    if (priorities.length && !priorities.includes(rec.values.priority || "none")) return false;
    return !query || [rec.values.title, ...(rec.values.options || []).map(o => o.label)].some(s => String(s || "").toLocaleLowerCase().includes(query));
  },

  renderDecisions(snap) {
    const query = this.state.filters.query.trim().toLocaleLowerCase(), ctx = this.decisionContext(snap), app = appOf(this);
    const records = snap.decisions.filter(r => this.decisionMatches(r, snap, ctx, this.state.filters.assignee, query));
    const sort = DEC_ORDER[this.sortFor?.("decisions")] ? this.sortFor("decisions") : "priority";
    this.reviewIndex = reviewsByDecision(app);
    const live = records.filter(r => !r.archived), archived = records.filter(r => r.archived);
    const older = coldTopics(this.plugin, { kind: "decision" }).length;
    const narrowed = Boolean(this.state.filters.assignee || (this.filtersOf("decisions").priority || []).length || query);
    this.decisionStates = ctx.states;
    const done = r => this.decisionStates.get(r.id)?.key === "closed";
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("decisions", snap) || null : null;
    const waits = r => Boolean(waitingKeys?.has(`decision:${r.id}`));
    const joined = waitingKeys ? splitWaiting(this, "decisions", snap, records.filter(waits), r => [`decision:${r.id}`]) : { items: [], entries: [] };
    const lang = language(), decApi = pluginApi(app, "orbit-decisions");
    const canManage = decApi?.version === 1 && typeof decApi.openDecision === "function";
    const canArchive = typeof this.plugin.provider()?.archive === "function", isAdmin = adminState(app).admin;
    const labels = memberLabelMap(snap), olderCount = narrowed ? 0 : older;
    const sortBy = id => id === "archived"
      ? (a, b) => String(b.archived?.at || "").localeCompare(String(a.archived?.at || "")) || decByTitle(a, b)
      : id === "closed" && sort === "priority" ? DEC_ORDER.updated : DEC_ORDER[sort];
    const sortItems = (id, list) => [...list].sort((a, b) => Number(conflicted(b)) - Number(conflicted(a)) || sortBy(id)(a, b));
    const rowKey = r => r.id;
    const rowSig = r => {
      const st = this.decisionStates?.get(r.id), rv = this.reviewIndex?.get(r.id);
      const { rationale: _r, ...shown } = r.values || {};
      const people = shown.eligible?.length ? shown.eligible : shown.owner ? [shown.owner] : [];
      return JSON.stringify([
        r.heads, shown, r.archived, r.conflicts, st?.key, st?.label, st?.note?.text,
        st?.vote?.counting, st?.vote?.deadline, st?.vote?.outcome, st?.vote?.waiting, st?.vote?.tally?.voters, st?.vote?.tally?.counts,
        rv?.path, rv?.state, rv?.title, snap.actor, snap.members?.length, canManage, canArchive, isAdmin,
        [...people, r.archived?.actor].filter(Boolean).map(l => labels.get(l) || ""), lang,
      ]);
    };
    const renderRow = (body, r) => this.renderDecisionRow(body, r, snap, ctx.ballotsByDecision?.get(r.id) || ctx.ballots);
    const restGroups = [
      ["active", waitingKeys ? "Open and answered" : "Active decisions", live.filter(r => (!waitingKeys || !waits(r)) && !done(r)), "vote"],
      ["closed", "Closed", live.filter(r => (!waitingKeys || !waits(r)) && done(r)), "circle-check"],
      ["archived", "Archived", archived.filter(r => !waitingKeys || !waits(r)), "archive"],
    ];
    const groupSpecs = waitingKeys ? [waitingSpec(this, {
      section: "decisions", key: "decisions:@waiting", iconKey: "dec:inbox",
      items: sortItems("@waiting", joined.items), entries: joined.entries, rowKey, rowSig, renderRow,
    })] : [];
    if (records.length || older || waitingKeys) {
      for (const [id, label, items, icon] of restGroups) {
        const showOlder = id === "closed" && older;
        if (!items.length && !showOlder) continue;
        groupSpecs.push(groupSpec("decisions", id, t(label), () => sortItems(id, items), {
          icon, iconKey: `dec:${icon}`, count: items.length, folded: id === "archived" || (Boolean(waitingKeys) && id === "closed"),
          rowKey, rowSig, renderRow,
          tail: showOlder ? body => olderRow(this, body, {
            key: "decisions", label: "Show older decisions", countLabel: "Show {count} older decisions",
            count: olderCount, items: ".orbit-board-decision", near: '[data-group="closed"]', narrowed,
            thaw: () => thawTopics(this.plugin, [{ kind: "decision" }]),
          }) : null,
          tailSig: showOlder ? JSON.stringify([olderCount, narrowed, lang]) : "",
        }));
      }
    }
    const emptyText = records.length < snap.decisions.length
      ? "No decisions match the current filters."
      : "No active decisions. Type /decision in a note to start one.";
    syncPanel(this, "decisions", { groups: groupSpecs, empty: !groupSpecs.length ? { icon: "vote", text: t(emptyText) } : null });
  },

  renderDecisionRow(parent, rec, snap, ballots = []) {
    const v = rec.values, archived = Boolean(rec.archived), app = appOf(this);
    const state = this.decisionStates?.get(rec.id) || decisionState(rec, ballots, {
      team: teamOf(this.plugin), name: l => this.memberLabel?.(l) || `@${l}`, heldBallots: heldBallotsFor(app).of,
    });
    const closed = state.key === "closed", review = this.reviewIndex?.get(rec.id) || null, doc = parent.ownerDocument;
    const openDetail = (opts = {}) => runView(this, "Open decision", () => openDetailOf(this, "decision", rec.id, opts));
    const pageGone = archived && rec.archived?.derived === "document-deleted";
    const label = archived ? (pageGone ? "Document deleted" : "Archived") : state.label;
    const kind = archived ? { icon: "archive", label: t(label) }
      : state.key === "conflict" ? { icon: "triangle-alert", label: t(label), tone: "red" }
        : { icon: kit.statusIcon(doc.createElement("span"), DEC_ICONS[state.key]), label: t(label) };
    const result = state.key === "draft" || archived ? null : state.vote?.tally || null;
    const total = v.eligible?.length || (snap.members || []).length;
    const { row, marks, actions } = panelRow(this, parent, {
      focusKey: `${rec.id}-card`, className: "orbit-board-decision", onOpen: () => openDetail(), kind,
      title: friendly(v.title) || t("Untitled decision"), titleTip: friendly(v.title),
      meta: { cls: "is-state", text: this.decisionText(rec, state, result, { archived, pageGone }) },
      metaTip: state.note?.text || "",
      num: { cls: "is-votes", text: result ? (total ? `${result.voters}/${total}` : String(result.voters)) : "" },
      numLabel: result ? (total ? t("{count}/{total} voted", { count: result.voters, total }) : t("{count} voted", { count: result.voters })) : "",
      people: archived ? [] : (v.eligible?.length ? v.eligible : v.owner ? [v.owner] : []), snapshot: snap,
    });
    row.dataset.status = archived ? "archived" : state.key;
    if (state.vote?.counting && !archived) row.dataset.counting = "true"; else delete row.dataset.counting;
    row.dataset.priority = closed || archived || state.key === "conflict" ? "none" : v.priority || "none";
    row.classList.toggle("is-closed", closed || archived);
    if (!closed && !archived && state.key !== "conflict" && PRIORITY_TONES[v.priority]) {
      kit.priorityIcon(marks, v.priority, { label: t("Priority: {priority}", { priority: t(titleCase(v.priority)) }) });
    }
    if (!closed && result?.result?.tied?.length) inlineMark(marks, { text: t("Tied"), tone: "warning" });
    if (review && !archived) {
      const page = inlineMark(marks, {
        icon: "file-check-2", text: t(REVIEW_STATES[review.state]?.label || "Page review"), action: "open-review-page",
        label: t("{field}: {value}", { field: t("Page review"), value: friendly(review.title) }),
        onClick: () => runView(this, "Open document", () => this.plugin.openNote(review.path), page),
      });
      page.dataset.focusKey = `${rec.id}-page`;
    }
    if (!archived) this.discussion(row, rec, "decision", "", marks);
    const decApi = pluginApi(app, "orbit-decisions"), canManage = decApi?.version === 1 && typeof decApi.openDecision === "function";
    const softBtn = (label, focusKey, action, onClick) => Object.assign(
      kit.button(actions, { label: t(label), icon: "vote", variant: "soft", size: "small", onClick }).dataset,
      { focusKey, action },
    );
    if (state.key === "open" && !state.vote?.counting && snap.actor && (!v.eligible?.length || v.eligible.includes(snap.actor)) && !review) {
      softBtn("Vote", `${rec.id}-vote`, "vote", () => openDetail({ ballot: true }));
    } else if (closed && !archived && state.vote?.waiting === "owner" && state.vote?.result?.other && !review && canManage && snap.actor && (v.owner === snap.actor || adminState(app).admin)) {
      softBtn("Choose the result", `${rec.id}-choose`, "choose-result", () => openDetail());
    }
    if (review) {
      rowAction(actions, `${rec.id}-trajectory`, {
        icon: "git-graph", label: t("Review trajectory"), action: "trajectory",
        onClick: () => runView(this, "Review trajectory", () => openTrajectory(app, review.path)),
      });
    }
    rowAction(actions, `${rec.id}-open`, { icon: "panel-right-open", label: t("Open details"), action: "open", onClick: () => openDetail() });
    const hasMore = Boolean(snap.actor) && (v.owner === snap.actor || adminState(app).admin) && typeof this.plugin.provider()?.archive === "function";
    wireMenu(this, row, actions, rec.id, () => this.decisionMenu(rec, review, snap), { button: hasMore });
    threadLast(row);
    return row;
  },

  decisionText(rec, state, result, { archived, pageGone }) {
    const v = rec.values;
    if (archived) {
      const at = rec.archived.at || "", name = rec.archived.actor ? this.memberLabel?.(rec.archived.actor) || `@${rec.archived.actor}` : "";
      return pageGone
        ? (name ? t("{name} deleted its page {time}", { name, time: kit.relativeTime(at) }) : t("Its page was deleted {time}", { time: kit.relativeTime(at) }))
        : t("{name} archived {time}", { name, time: kit.relativeTime(at) });
    }
    if (state.key === "conflict") return t("Decision needs resolution");
    if (state.key === "closed") {
      const label = outcomeLabel(rec, state.vote ? state.vote.outcome : v.outcome);
      return label ? t("Outcome: {label}", { label })
        : v.mode === "multiple" && result ? t("Result: {counts}", { counts: countsLine(v, result) })
          : state.note?.text || t("No recorded outcome");
    }
    if (state.note) return state.note.text;
    if (state.key === "draft") return t("Draft");
    const due = state.vote?.deadline || v.closesAt;
    return due ? t("Closes {date}", { date: shortDateTime(due) }) : t("No deadline");
  },

  decisionMenu(rec, review, snap) {
    const app = appOf(this), api = this.plugin.provider();
    const own = Boolean(snap.actor) && (rec.values.owner === snap.actor || adminState(app).admin)
      && typeof api?.archive === "function" && rec.archived?.derived !== "document-deleted";
    return [
      { title: "Open details", icon: "panel-right-open", action: () => openDetailOf(this, "decision", rec.id) },
      { title: "Open source", icon: "file-text", action: () => this.openDecisionDocument(rec) },
      ...(review ? [{ title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, review.path) }] : []),
      ...(own ? ["separator", { title: rec.archived ? "Unarchive" : "Archive", icon: rec.archived ? "archive-restore" : "archive", action: () => this.archiveDecision(rec, !rec.archived) }] : []),
    ];
  },

  async archiveDecision(rec, archive) {
    const api = await this.plugin.readyProvider(true);
    if (typeof api.archive !== "function") throw new Error("Update Orbit Identity to archive decisions.");
    const cur = api.get("decision", rec.id);
    if (!cur) throw new Error("The linked decision is not available in this journal.");
    if (archive) await api.archive("decision", rec.id, { expectedHeads: cur.heads });
    else await api.unarchive("decision", rec.id);
    this.showStatus?.(t(archive ? "Archived. Find it under Archived at the end of Closed." : "Unarchived. The decision is back in its lane."), "success");
  },

  memberLabel(login) {
    if (!login) return t("Unknown");
    try { return memberLabelMap(this.plugin.snapshot()).get(login) || login; } catch { return login; }
  },

  async openDecisionDocument(rec) {
    const app = appOf(this), vault = app.vault, review = this.reviewIndex?.get(rec.id) || reviewsByDecision(app).get(rec.id);
    if (review) return this.plugin.openNote(review.path);
    const api = pluginApi(app, "orbit-decisions");
    let found = typeof api?.locate === "function" ? await api.locate(rec.id) : null;
    if (!found && vault?.getAbstractFileByPath?.(`${place("decisions")}/${rec.id}.md`)) found = { path: `${place("decisions")}/${rec.id}.md`, line: 0 };
    const file = found && vault?.getAbstractFileByPath?.(found.path);
    if (file instanceof TFile) { await app.workspace.getLeaf(false).openFile(file, found.line ? { eState: { line: found.line } } : {}); return; }
    const task = rec.values.taskId ? this.plugin.provider()?.get("task", rec.values.taskId) : null;
    return task && taskLocation(task) ? openTaskLocation(this.plugin, task) : this.plugin.openDecision(rec.id);
  },
};

function renderDecisionSummary(host, plugin, app, id, { embedded = false } = {}) {
  const snap = plugin.snapshot(), rec = snap.decisions.find(d => d.id === id);
  const ballots = snap.ballotsByDecision ? (snap.ballotsByDecision.get(id) || []) : (snap.ballots || []);
  const review = reviewsByDecision(app).get(id) || null, team = teamOf(plugin), now = Date.now();
  const ownBallots = ballots
    .filter(i => i.values?.decisionId === id || String(i.id || "").startsWith(`${id}--`))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(i => [i.id, i.heads, i.values, i.conflicts, i.archived]);
  const state = rec ? decisionState(rec, ballots, { team, now, heldBallots: heldBallotsFor(app).of }) : null;
  const decApi = pluginApi(app, "orbit-decisions"), decReady = decApi?.version === 1 && typeof decApi.openDecision === "function";
  const cold = rec ? null : coldRecord(plugin, "decision", id);
  const sig = JSON.stringify([
    rec?.heads, rec?.values, rec?.conflicts, rec?.archived, review?.state, ownBallots, team?.decisionFormat, team?.tieBreaker,
    state?.key, state?.label, state?.note?.text, state?.vote?.deadline, state?.vote?.counting, decReady, snap.available,
    host.error, cold && [cold.loading, cold.error],
  ]);
  host.voteTimer = watchVotes(host.voteTimer, [state], now, () => { if (!host.disposed) host.update(); }).timer;
  if (sig === host.signature) return;
  host.signature = sig;
  for (const el of [host.chips, host.body, host.footerStart, host.footerEnd]) el.replaceChildren();
  if (host.markdownOwner) host.renderOwner.removeChild(host.markdownOwner);
  host.markdownOwner = new Component();
  host.renderOwner.addChild(host.markdownOwner);
  if (!rec) {
    if (cold?.loading) host.setStatus(host.banner, "Loading decision", "info");
    else if (cold?.error) {
      host.setStatus(host.banner, t("{field}: {value}", { field: t("Could not load this decision"), value: cold.error }), "error");
      kitButton(host.footerStart, "Retry", () => retryCold(plugin, "decision", id), { icon: "refresh-cw", mods: ["quiet"] });
    } else host.setStatus(host.banner, snap.available ? "The linked decision is not available in this journal." : snap.reason);
    return;
  }
  const readyAt = state?.vote?.counting && state.vote.deadline ? shortTime(new Date(voteWakeAt(state.vote)).toISOString()) : "";
  const statusMsg = host.error
    || (state?.vote?.counting ? (readyAt ? t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: readyAt }) : t("Counting votes"))
      : !decReady ? "Enable Orbit Decisions to vote or manage this decision." : "");
  host.setStatus(host.banner, statusMsg, host.error ? "error" : state?.vote?.counting ? "warning" : "info");
  const v = rec.values;
  let result = state.vote?.tally;
  if (!result && Array.isArray(v.options) && !conflicted(rec)) try { result = tallyDecision(rec, ballots); } catch {}
  const out = outcomeLabel(rec, state.vote ? state.vote.outcome : v.outcome);
  host.heading.textContent = friendly(v.title) || t("Decision needs resolution");
  chip(host.chips, state.label, state.tone);
  if (state.note && !rec.archived) chip(host.chips, state.note.text, state.note.tone, true);
  if (rec.archived) chip(host.chips, rec.archived.derived === "document-deleted" ? "Document deleted" : "Archived", "gray");
  if (review) { chip(host.chips, "Page review", "cyan"); stateChip(host.chips, review.state); }
  if (PRIORITY_TONES[v.priority] && state.key !== "closed") chip(host.chips, titleCase(v.priority), PRIORITY_TONES[v.priority]);
  if (state.key === "closed" && out) chip(host.chips, t("Outcome: {label}", { label: out }), "green", true);
  const section = title => { const s = element(host.body, "section", "orbit-ui-modal-section"); element(s, "h3", "orbit-ui-modal-section-title", title); return s; };
  const list = element(section("Options"), "ul", "orbit-board-summary-options");
  const incOther = v.allowOther || v.outcome === "other" || state.vote?.outcome === "other" || Boolean(result?.counts?.other);
  for (const opt of [...(v.options || []), ...(incOther ? [{ id: "other", label: t("Other") }] : [])]) {
    const li = element(list, "li");
    element(li, "span", "orbit-board-summary-option").textContent = friendly(opt.label);
    if (result) element(li, "span", "orbit-ui-count", String(result.counts[opt.id] || 0));
  }
  const props = element(section("Details"), "dl", "orbit-ui-props"), closes = state.vote?.deadline || v.closesAt;
  for (const [f, l, txt] of [
    ["mode", "Voting mode", v.mode === "multiple" ? "Multiple choices" : "Single choice"],
    ["closesAt", "Deadline", closes ? shortDateTime(closes) : "No deadline"],
    ["quorum", "Quorum", String(v.quorum ?? "—")],
    ["eligible", "Eligible voters", v.eligible?.length ? v.eligible.map(u => `@${u}`).join(", ") : "All identified members"],
    ["owner", "Owner", v.owner ? `@${v.owner}` : "Unknown"],
  ]) {
    element(props, "dt", "", l);
    element(props, "dd").textContent = rec.conflicts?.[f] ? t("Unresolved") : (f === "closesAt" && closes ? txt : t(txt));
  }
  if (v.rationale) renderMarkdown(plugin, element(section(state.key === "closed" ? "Outcome rationale" : "Context"), "div", "orbit-ui-markdown"), v.rationale, "", host.markdownOwner);
  renderConflicts(host.body, rec, snap);
  const act = (label, fn, icon) => kitButton(host.footerStart, label, () => { void host.attempt(label, fn); }, { icon, mods: ["quiet"] });
  if (v.taskId) act("Open linked task", () => (host.openTask ? host.openTask(v.taskId) : plugin.openTask(v.taskId)), "list-checks");
  if (review) {
    act("Open document", async () => { await plugin.openNote(review.path); if (!embedded) host.close?.(); }, "file-text");
    act("Review trajectory", () => openTrajectory(app, review.path), "git-graph");
  }
  const open = host.primary = kitButton(host.footerEnd, "Open voting controls", () => {
    void host.attempt("Open voting controls", async () => {
      const api = pluginApi(app, "orbit-decisions");
      if (api?.version !== 1 || typeof api.openDecision !== "function") throw new Error("Enable Orbit Decisions to vote or manage this decision.");
      await api.openDecision(id);
      if (!embedded) host.close?.();
    }, open);
  }, { icon: "vote", mods: ["primary"] });
  if (!decReady) { open.disabled = true; open.title = t("Enable Orbit Decisions to vote or manage this decision."); }
}

function mountDecisionSummary(host, plugin, app, id, opts = {}) {
  host.chips = element(host.hero, "div", "orbit-board-dialog-chips");
  host.banner = host.statusLine();
  host.body = element(host.contentEl, "div", "orbit-board-summary-body");
  const { start, end } = host.footer();
  host.footerStart = start;
  host.footerEnd = end;
  host.update = () => renderDecisionSummary(host, plugin, app, id, opts);
  host.showError = () => { host.signature = null; host.update(); };
  host.watch(() => host.update());
  host.update();
  return () => { clearTimeout(host.voteTimer); host.voteTimer = null; };
}

class DecisionSummaryModal extends BoardModal {
  constructor(plugin, id) { super(plugin); this.id = id; }
  onOpen() { this.mount("Linked decision", "narrow"); this.stopSummary = mountDecisionSummary(this, this.plugin, this.app, this.id); }
  onClose() { this.stopSummary?.(); super.onClose(); }
}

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

const fromOrbit = item => item?.system === true;
const notifyApi = app => {
  const api = pluginApi(app, "orbit-notify");
  return api?.version === 1 && typeof api.notices === "function" && typeof api.postNotice === "function" ? api : null;
};
const noticeTime = item => {
  const at = item?.record ? item.record.at : item?.at;
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
};
const newestNotices = list => list.map((item, i) => [noticeTime(item), i, item]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, , item]) => item);

function dayKey(time, now = Date.now()) {
  const d = new Date(Number.isFinite(time) && time > 0 ? time : 0), today = new Date(now);
  const y = today.getFullYear(), m = today.getMonth(), day = today.getDate(), at = d.getTime();
  const start = off => new Date(y, m, day - off).getTime();
  if (at >= start(0)) return "today";
  if (at >= start(1)) return "yesterday";
  if (at >= start((today.getDay() + 6) % 7)) return "week";
  if (at >= new Date(y, m, 1).getTime()) return "month";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function dayTitle(key, { t: tr = s => s, lang = "en" } = {}) {
  if (Object.hasOwn(DAY_TITLES, key)) return tr(DAY_TITLES[key]);
  const m = MONTH_KEY.exec(String(key));
  if (!m) return String(key);
  const k = `${lang}:${key}`;
  if (!monthTitles.has(k)) {
    let text = key;
    try { text = new Intl.DateTimeFormat(lang, { year: "numeric", month: "long" }).format(new Date(Number(m[1]), Number(m[2]) - 1, 1)); } catch {}
    monthTitles.set(k, text);
  }
  return monthTitles.get(k);
}

function byDay(items, now = Date.now()) {
  const days = new Map();
  for (const item of newestNotices(items)) {
    const k = dayKey(noticeTime(item), now);
    (days.get(k) || days.set(k, []).get(k)).push(item);
  }
  return [...days].map(([key, list]) => ({ key, items: list }));
}

function placeNotices(items, { sent = () => false, kept = new Set(), archived = new Set() } = {}) {
  const p = { fresh: [], archive: [], sent: [] };
  for (const i of items) (sent(i) ? p.sent : (!archived.has(i.id) && (i.read !== true || kept.has(i.id))) ? p.fresh : p.archive).push(i);
  return { fresh: newestNotices(p.fresh), archive: newestNotices(p.archive), sent: newestNotices(p.sent) };
}

function settleVisit(items, { kept, archived }) {
  for (const i of items) {
    if (i.read !== true && i.row && !archived.has(i.id)) kept.add(i.id);
    if (i.read === true) archived.delete(i.id);
  }
  const known = new Set(items.map(i => i.id));
  for (const set of [kept, archived]) for (const id of [...set]) if (!known.has(id)) set.delete(id);
}

function followNoticePath(app, plugin, path) {
  if (typeof path !== "string" || !path || app?.vault?.getAbstractFileByPath?.(path)) return path;
  const found = resolveMovePath(plugin?.provider?.(), path);
  return found && app?.vault?.getAbstractFileByPath?.(found) ? found : path;
}

const groupOf = (item, actor) => item.kind === "release" ? "everyone"
  : (fromOrbit(item) || item.kind === "orbit") ? "orbit"
    : !item.record ? "direct"
      : item.mine && !(item.agent && item.record.to.includes(actor)) ? "sent"
        : item.everyone ? "everyone" : "direct";
const noticeTitle = item => item.record ? item.record.title || plainLine(item.record.body) : item.title || plainLine(item.body || "");
const noticeBody = item => item.record ? item.record.body : item.body || "";
const senderName = (item, label) => fromOrbit(item) ? t("Orbit") : (item.record?.by || item.by ? label(item.record ? item.record.by : item.by) : t("Orbit"));

function recipientsText(rec, actor, label) {
  if (noticeModel().forEveryone(rec)) return t("To everyone");
  const others = rec.to.filter(l => l !== actor);
  if (others.length < rec.to.length) return others.length ? t("To you and {count} others", { count: others.length }) : t("To you");
  return t("To {names}", { names: others.map(label).join(", ") });
}

const audienceOf = (item, actor) => ({
  me: typeof item.toMe === "boolean" ? item.toMe : item.record ? noticeModel().addressedTo(item.record, actor) : !item.mine || item.kind === "report",
  agents: item.toMyAgents === true,
  sent: item.mine === true && !fromOrbit(item),
});

function recipientNames(item, actor, label) {
  const tags = agentTags();
  if (Array.isArray(item.recipients) && item.recipients.length && typeof tags.identityLabel === "function") return item.recipients.map(id => tags.identityLabel(id, actor));
  if (!item.record) return [t(item.kind === "release" ? "Everyone" : "To you")];
  return noticeModel().forEveryone(item.record) ? [t("Everyone")] : item.record.to.map(l => l === actor ? t("Me") : label(l));
}

function jumpTargets(app, plugin, item, api, view = null) {
  if (!item.record) return item.open && item.row && typeof api?.openActivity === "function" ? [{ icon: "arrow-up-right", label: t("Open"), run: () => api.openActivity(item.row) }] : [];
  const rec = item.record;
  return [
    ...(rec.paths || []).map(p => followNoticePath(app, plugin, p)).map(p => ({ icon: "file-text", label: t("Open {name}", { name: fileName(p) }), run: () => plugin.openNote(p) })),
    ...(rec.tasks || []).map(id => ({ icon: "list-checks", label: t("Open task"), detail: id, run: () => view ? openDetailOf(view, "task", id) : plugin.openTask(id) })),
    ...(rec.decisions || []).map(id => ({ icon: "vote", label: t("Open decision"), detail: id, run: () => view ? openDetailOf(view, "decision", id) : plugin.openDecision(id) })),
  ].slice(0, 20);
}

function addressingOptions({ actor = "", members = [], agents = [] } = {}) {
  const ids = identities(), tags = agentTags(), roster = members.filter(m => m?.id), logins = new Set(roster.map(m => m.id));
  const mName = m => { const l = m?.values?.label || m?.name || ""; return l ? `${l} (@${m.id})` : `@${m.id}`; };
  const known = (Array.isArray(agents) ? agents : []).map(v => ids.parseIdentity(v)).filter(i => i && i.agent !== null && i.agent !== EVERYONE && logins.has(i.login));
  const unique = [...new Map(known.map(i => [ids.identityId(i), i])).values()].sort((a, b) => ids.identityKey(a).localeCompare(ids.identityKey(b)));
  const agentOpt = i => ({ key: ids.identityKey(i), label: tags.identityLabel(i, actor) }), others = roster.filter(m => m.id !== actor);
  return {
    recipients: [
      { group: "everyone", legend: "Everyone", options: [{ key: EVERYONE, label: t("Every member") }] },
      { group: "members", legend: "Members", options: others.map(m => ({ key: m.id, label: mName(m) })) },
      { group: "agents", legend: "Agents", options: [...unique.map(agentOpt), ...roster.map(m => ({ key: `${m.id}@${EVERYONE}`, label: tags.identityLabel(ids.parseIdentity(`${m.id}@${EVERYONE}`), actor) }))] },
    ].filter(g => g.options.length),
    senders: [
      { group: "members", legend: "Members", options: others.map(m => ({ key: m.id, label: mName(m) })) },
      { group: "agents", legend: "Agents", options: unique.map(agentOpt) },
    ].filter(g => g.options.length),
  };
}

function renderNoticeAddressing(form, { actor = "", members = [], agents = [], onChange } = {}) {
  const opts = addressingOptions({ actor, members, agents });
  const checkGroups = (parent, groups, checked = []) => {
    const boxes = new Map();
    for (const { group, legend, options } of groups) {
      const set = element(parent, "div", "orbit-ui-field orbit-board-check-group");
      set.dataset.group = group;
      set.setAttribute("role", "group");
      const label = element(set, "span", "orbit-ui-field-label", legend);
      label.id = `orbit-board-addressing-${++addrSerial}`;
      set.setAttribute("aria-labelledby", label.id);
      for (const opt of options) {
        const row = element(set, "label", "orbit-board-check-row"), box = input(row, "checkbox", checked.includes(opt.key));
        box.dataset.identity = opt.key;
        box.addEventListener("change", () => onChange?.());
        element(row, "span", "orbit-board-check-text").textContent = opt.label;
        boxes.set(opt.key, box);
      }
    }
    return boxes;
  };
  const to = element(form, "div", "orbit-ui-field orbit-board-addressing");
  to.dataset.field = "to";
  element(to, "span", "orbit-ui-field-label", "To");
  const recipients = checkGroups(to, opts.recipients, [EVERYONE]);
  const more = element(form, "details", "orbit-ui-section orbit-board-cosenders");
  more.dataset.field = "with";
  element(element(more, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Also from (optional)");
  element(more, "p", "orbit-ui-field-help", "Name the members or agents who send this notice with you. You stay its first sender.");
  const senders = checkGroups(element(more, "div", "orbit-ui-field"), opts.senders);
  const chosen = boxes => [...boxes].filter(([, b]) => b.checked).map(([k]) => k);
  return {
    recipients: () => chosen(recipients), senders: () => chosen(senders),
    problem: () => chosen(recipients).length ? "" : "Choose at least one recipient.", boxes: { recipients, senders },
  };
}

const noticesPanel = {
  noticeAll(snap) {
    try { const b = notifyApi(appOf(this))?.notices(); return b && b.actor === snap.actor ? b.items : null; }
    catch { return null; }
  },
  noticeItems(snap) {
    if (!notifyApi(appOf(this))) return null;
    const all = this.noticeAll(snap);
    if (!all) return [];
    const member = this.state.filters.assignee, q = this.state.filters.query.trim().toLocaleLowerCase(), aud = this.noticeAudience?.() || [];
    return all.filter(item => {
      const by = fromOrbit(item) ? "" : item.record ? item.record.by : item.by || "", to = item.record ? item.record.to : [];
      if (member && member !== "@me" && by !== member && !to.includes(member)) return false;
      if (aud.length && !aud.some(id => audienceOf(item, snap.actor)[id])) return false;
      return !q || [noticeTitle(item), noticeBody(item)].some(s => s.toLocaleLowerCase().includes(q));
    });
  },
  noticeCount(snap) {
    const items = this.noticeItems(snap) || [];
    return this.tabMember("notices") === "@me" ? items.filter(i => i.row && !i.read).length : items.length;
  },
  noticeVisit() {
    return this.noticeState ||= { open: new Set(), kept: new Set(), archived: new Set(), localRead: new Set(), owners: new Map() };
  },
  syncExternalNoticeRead() {
    const st = this.noticeState;
    if (!st) return;
    for (const i of this.noticeAll(this.plugin.snapshot?.() || {}) || []) {
      if (i.read === true && !st.open.has(i.id) && !st.localRead.has(i.id)) st.kept.delete(i.id);
    }
  },
  endNoticeVisit() {
    const st = this.noticeVisit();
    st.kept.clear(); st.archived.clear(); st.localRead.clear();
    for (const e of st.owners.values()) this.removeChild?.(e.owner);
    st.owners.clear();
  },

  renderNotices(snap) {
    const compact = this.opt("density", "notices") === "compact", lang = language(), actor = snap.actor;
    const items = this.noticeItems(snap);
    if (!items) {
      this.showArchiveRead(0);
      syncPanel(this, "notices", { empty: { icon: "messages-square", text: t(NOTIFY_MISSING) } });
      this.pruneNoticeOwners();
      return;
    }
    const st = this.noticeVisit(), all = this.noticeAll(snap) || items;
    settleVisit(all, st);
    const labels = memberLabelMap(snap), label = l => labels.get(l) || `@${l}`, doc = this.board.ownerDocument, focus = this.focusNotice || "";
    const pl = placeNotices(items, { sent: item => groupOf(item, actor) === "sent", kept: st.kept, archived: st.archived });
    if (focus && items.some(i => i.id === focus)) {
      st.open.add(focus);
      const at = pl.fresh.some(i => i.id === focus) ? "fresh" : pl.sent.some(i => i.id === focus) ? "sent" : "archive";
      this.unfoldForVisit(at === "fresh" ? `notices:day:${byDay(pl.fresh).find(d => d.items.some(i => i.id === focus))?.key}` : `notices:${at}`, "notices");
    }
    const ctx = { actor, label, members: snap.members, compact, lang };
    const spec = (id, title, shown, { icon = null, tone = "", folded = false, area, dividers = false, tail = null } = {}) => groupSpec("notices", id, title,
      () => dividers ? byDay(shown).flatMap(d => [{ divider: d.key, title: dayTitle(d.key, { t, lang }) }, ...d.items]) : shown, {
        count: shown.filter(e => !e.divider).length, folded,
        ...(icon ? { iconFn: () => kindIcon(doc.createElement("span"), icon, "", tone), iconKey: `notice:${icon}:${tone}` } : {}),
        rowKey: e => e.divider ? `day:${e.divider}` : `notice:${e.id}`,
        rowSig: e => e.divider ? JSON.stringify(["day", e.divider, e.title]) : this.noticeSig(e, area, ctx),
        renderRow: (body, e) => e.divider ? this.renderNoticeDay(body, e) : this.renderNoticeRow(body, e, { ...ctx, area }),
        ...(tail ? { tail, tailSig: `notices:${id}` } : {}),
      });
    const groups = pl.fresh.length
      ? byDay(pl.fresh).map(d => spec(`day:${d.key}`, dayTitle(d.key, { t, lang }), d.items, { area: "fresh" }))
      : (pl.archive.length || pl.sent.length ? [spec("fresh", t("Unread"), [], {
        icon: "inbox", tone: "accent", area: "fresh",
        tail: b => kit.el(b, "p", "orbit-board-group-note", t("No unread notices. Notices you read move to Archived.")),
      })] : []);
    if (pl.sent.length) groups.push(spec("sent", t("Sent"), pl.sent, { icon: "send", tone: "gray", folded: true, area: "sent" }));
    if (pl.archive.length) groups.push(spec("archive", t("Archived"), pl.archive, { icon: "archive", tone: "gray", folded: true, area: "archive", dividers: true }));
    const filtered = Boolean(this.state.filters.query.trim() || (this.state.filters.assignee && this.state.filters.assignee !== "@me") || this.noticeAudience?.().length);
    syncPanel(this, "notices", {
      groups,
      empty: { icon: "messages-square", text: t(filtered ? "No notices match these filters." : "No notices yet. Announcements to everyone, messages to you and what you or your agents sent appear here.") },
    });
    this.showArchiveRead(pl.fresh.filter(i => i.read === true && i.row).length);
    this.pruneNoticeOwners();
    this.revealNotice();
  },

  renderNoticeDay(body, entry) {
    const n = kit.el(body, "div", "orbit-board-notice-day", entry.title);
    n.setAttribute("aria-hidden", "true");
    n.dataset.day = entry.divider;
    return n;
  },

  noticeSig(item, area, { actor, label, compact, lang }) {
    const rec = item.record, open = this.noticeVisit().open.has(item.id);
    return JSON.stringify([
      item.id, item.kind || "", item.read, area, open, noticeTitle(item), open ? noticeBody(item) : plainLine(noticeBody(item)),
      rec?.to || [], rec?.authors || [], rec?.agent || null, (rec?.to || []).map(label), label(rec?.by || item.by || ""),
      rec ? "" : item.at, item.open === true, item.mine === true, fromOrbit(item), Boolean(item.row),
      rec?.paths || item.paths || [], rec?.tasks || [], rec?.decisions || [], item.recipients || null, item.senders || null,
      actor, compact, lang,
    ]);
  },

  renderNoticeRow(body, item, { actor, label, members, area }) {
    const app = appOf(this), api = notifyApi(app), rec = item.record, key = `notice:${item.id}`;
    const open = this.noticeVisit().open.has(item.id), audience = groupOf(item, actor), [icon, tone] = AUDIENCE[audience];
    const [glyph, kindLabel] = NOTICE_KINDS[fromOrbit(item) ? "orbit" : item.kind] || [icon, item.everyone ? "Announcement" : "Message"];
    const { row: node, actions } = panelRow(this, body, {
      focusKey: key, className: `orbit-board-notice${item.read ? " is-read" : " is-unread"}${open ? " is-open" : ""}`,
      onOpen: e => { if (!e?.target?.closest?.(".orbit-board-notice-full")) this.toggleNotice(item); },
      kind: { icon: glyph, label: t(kindLabel), tone }, title: noticeTitle(item).slice(0, 120),
      unread: !item.read, time: rec ? rec.at : item.at,
    });
    node.dataset.notice = item.id;
    node.dataset.audience = audience;
    node.dataset.place = area;
    node.setAttribute("aria-expanded", String(open));
    node.addEventListener("keydown", e => {
      if (e.target === node && !e.altKey && !e.ctrlKey && !e.metaKey && e.key === " ") { e.preventDefault(); this.toggleNotice(item); }
    });
    const targets = jumpTargets(app, this.plugin, item, api, this);
    if (targets.length === 1) {
      const j = rowAction(actions, `${key}-open`, {
        icon: targets[0].icon === "file-text" ? "arrow-up-right" : targets[0].icon, label: targets[0].label, action: "open",
        onClick: () => runView(this, "Open", () => this.jumpNotice(item, targets[0]), j),
      });
    } else if (targets.length > 1) {
      const j = rowAction(actions, `${key}-open`, {
        icon: "arrow-up-right", label: t("Open linked items"), action: "open", hasPopup: "menu",
        onClick: e => openMenu(this.plugin, targets.map(tgt => ({ title: tgt.label, icon: tgt.icon, action: () => this.jumpNotice(item, tgt) })), e, j, this),
      });
    }
    if (item.row && area === "fresh") {
      const a = rowAction(actions, `${key}-archive`, { icon: "archive", label: t("Archive"), action: "archive", onClick: () => runView(this, "Archive", () => this.archiveNotice(item), a) });
    } else if (item.row && area === "archive") {
      const b = rowAction(actions, `${key}-unread`, { icon: "circle-dot", label: t("Mark as unread"), action: "unread", onClick: () => runView(this, "Mark as unread", () => this.restoreNotice(item), b) });
    }
    if (item.mine && rec && !fromOrbit(item) && api) {
      const w = rowAction(actions, `${key}-withdraw`, { icon: "trash-2", label: t("Withdraw"), action: "withdraw", onClick: () => runView(this, "Withdraw", () => api.withdrawNotice(item.id), w) });
    }
    wireMenu(this, node, actions, key, () => this.noticeMenu(item, area));
    const meta = kit.el(kit.cell(node, "mod-detail orbit-board-cell is-meta"), "span", "orbit-ui-meta"), tags = agentTags();
    const putFrom = () => {
      const n = senderName(item, label);
      kit.el(meta, "span", "orbit-board-notice-from", n).setAttribute("aria-label", t("{field}: {value}", { field: t("From"), value: n }));
    };
    const multiSenders = Array.isArray(item.senders) && item.senders.length > 1;
    const drewSender = !fromOrbit(item) && (
      (multiSenders && tags.renderSenders?.(meta, item.senders, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-from" }))
      || tags.renderAgentTags(meta, rec ? { agent: rec.agent, authors: rec.authors, members } : { agent: null, authors: item.kind === "report" ? ["agent", actor] : [], members })
    );
    if (!drewSender) putFrom();
    const drewTo = Array.isArray(item.recipients) && item.recipients.length
      && tags.renderRecipients?.(meta, item.recipients, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-to" });
    if (!drewTo && (rec || item.kind === "release")) {
      kit.el(meta, "span", "orbit-board-notice-to", rec ? recipientsText(rec, actor, label) : t("To everyone"));
    }
    if (open) this.renderNoticeFull(node, item, { actor, label });
    else kit.cell(node, "mod-detail orbit-board-cell is-latest").textContent = plainLine(noticeBody(item));
    return node;
  },

  renderNoticeFull(node, item, { actor, label }) {
    const app = appOf(this), rec = item.record, st = this.noticeVisit(), full = kit.el(node, "div", "orbit-board-notice-full");
    full.id = `${this.uid}-notice-${String(item.id).replace(/[^A-Za-z0-9_-]/g, "-")}`;
    node.setAttribute("aria-controls", full.id);
    const people = kit.el(full, "div", "orbit-board-notice-people"), sep = sepOf(), tags = agentTags();
    const line = (f, v) => {
      const r = kit.el(people, "span", "orbit-board-notice-person");
      kit.el(r, "span", "orbit-board-notice-field", `${t(f)}${language() === "en" ? ":" : "："}`);
      kit.el(r, "span", "orbit-board-notice-value", v);
    };
    const senders = Array.isArray(item.senders) && item.senders.length ? item.senders : item.from ? [item.from] : [];
    line("From", fromOrbit(item) ? senderName(item, label)
      : senders.length && typeof tags.identityLabel === "function" ? senders.map(i => tags.identityLabel(i, actor)).join(sep)
        : rec?.agent ? `${rec.agent.harness}/${rec.agent.model} · ${senderName(item, label)}` : senderName(item, label));
    line("To", recipientNames(item, actor, label).join(sep));
    const ms = noticeTime(item);
    if (ms) line("Sent at", new Date(ms).toLocaleString(language()));
    const prev = st.owners.get(item.id);
    if (prev) { this.removeChild?.(prev.owner); st.owners.delete(item.id); }
    const owner = new Component();
    this.addChild?.(owner);
    const sourcePath = rec?.paths?.[0] || item.paths?.[0] || "";
    const target = renderMarkdown(this.plugin, full, noticeBody(item) || noticeTitle(item), sourcePath, owner);
    target.classList.add("orbit-board-notice-text");
    full.addEventListener("click", e => {
      const link = e.target?.closest?.("a.internal-link");
      if (!link || !full.contains(link)) return;
      e.preventDefault();
      const href = link.dataset?.href || link.getAttribute?.("href") || "";
      if (href) runView(this, "Open", () => app.workspace.openLinkText(href, sourcePath, false));
    });
    st.owners.set(item.id, { owner, target });
    return full;
  },

  pruneNoticeOwners() {
    const owners = this.noticeVisit().owners;
    for (const [id, e] of owners) if (!e.target.isConnected) { this.removeChild?.(e.owner); owners.delete(id); }
  },
  toggleNotice(item, open = !this.noticeVisit().open.has(item.id)) {
    const st = this.noticeVisit();
    open ? st.open.add(item.id) : st.open.delete(item.id);
    if (open) { const p = markNoticeRead(this, item); if (p) runView(this, "Mark as read", () => p); }
    this.pendingFocusKey = `notice:${item.id}`;
    this.renderData();
  },
  async jumpNotice(item, target) {
    const actor = this.plugin.provider()?.getActor(), api = nApi(this), row = item.row;
    if (await target.run() === false || !item.record || !actor || !api) return;
    if (this.plugin.provider()?.getActor() !== actor || nApi(this) !== api || api.notices()?.actor !== actor || item.row !== row) return;
    await markNoticeRead(this, item);
  },
  async archiveNotice(item) {
    const st = this.noticeVisit(), api = nApi(this);
    if (!api || !item.row) return;
    st.kept.delete(item.id); st.localRead.delete(item.id); st.archived.add(item.id);
    this.renderData();
    try { if (!item.read) await api.markRead([item.row], true); }
    catch (err) { st.archived.delete(item.id); this.renderData(); throw err; }
  },
  async restoreNotice(item) {
    const api = nApi(this);
    if (!api || !item.row) return;
    this.noticeVisit().archived.delete(item.id);
    await api.markRead([item.row], false);
  },
  archiveReadNotices() {
    const st = this.noticeVisit();
    const read = new Set((this.noticeAll(this.plugin.snapshot()) || []).filter(i => i.read === true).map(i => i.id));
    for (const id of [...st.kept]) if (read.has(id)) { st.kept.delete(id); st.localRead.delete(id); }
    this.renderData();
  },
  showArchiveRead(count) {
    const ctrl = this.archiveReadButton;
    if (!ctrl) return;
    ctrl.hidden = this.mode !== "notices" || count < 1;
    const text = t("Archive {count} read", { count }), l = ctrl.querySelector(".orbit-ui-btn-label"), c = ctrl.querySelector(".orbit-board-archive-count");
    if (l && l.textContent !== text) l.textContent = text;
    if (c && c.textContent !== String(count)) c.textContent = String(count);
    ctrl.setAttribute("aria-label", text);
  },
  noticeMenu(item, area = "fresh") {
    const app = appOf(this), api = notifyApi(app), open = this.noticeVisit().open.has(item.id);
    return [
      { title: open ? "Show less" : "Show more", icon: open ? "chevron-up" : "chevron-down", action: () => this.toggleNotice(item, !open) },
      ...(item.row && api ? [{
        title: item.read ? "Mark as unread" : "Mark as read",
        icon: item.read ? "circle-dot" : "check",
        action: () => (item.read ? this.restoreNotice(item) : api.markRead([item.row], true)),
      }] : []),
      ...(item.row && area === "fresh" ? [{ title: "Archive", icon: "archive", action: () => this.archiveNotice(item) }] : []),
      ...jumpTargets(app, this.plugin, item, api, this).map(tgt => ({ title: tgt.label, icon: tgt.icon, action: () => this.jumpNotice(item, tgt) })),
      ...(item.mine && item.record && !fromOrbit(item) && api ? ["separator", { title: "Withdraw", icon: "trash-2", action: () => api.withdrawNotice(item.id) }] : []),
    ];
  },
  revealNotice() {
    const id = this.focusNotice;
    if (!id) return;
    const row = [...this.board.querySelectorAll(".orbit-board-notice")].find(n => n.dataset.notice === id);
    if (!row) return;
    this.focusNotice = "";
    flashElement(row, { block: "center" });
    row.focus({ preventScroll: true });
  },
  composeNotice() {
    const api = nApi(this);
    if (!api) throw new Error(NOTIFY_MISSING);
    new NoticeModal(this.plugin, api).open();
  },
};

const nApi = view => notifyApi(appOf(view));
function markNoticeRead(view, item) {
  const api = nApi(view);
  if (!item.row || item.read || !api) return null;
  const st = view.noticeVisit();
  st.kept.add(item.id); st.localRead.add(item.id);
  return api.markRead([item.row], true);
}

class NoticeModal extends BoardModal {
  constructor(plugin, api) { super(plugin); this.api = api; }
  onOpen() {
    this.mount("New notice", "narrow");
    element(this.hero, "p", "orbit-board-dialog-lead", "A notice reaches every member you choose in Orbit Notify, with a system banner, and stays on the message board for 30 days.");
    const snap = this.plugin.snapshot(), model = noticeModel(), form = element(this.contentEl, "form", "orbit-board-dialog-form");
    form.addEventListener("submit", e => { e.preventDefault(); this.primary?.click(); });
    let known = [];
    try { known = typeof this.api.identities === "function" ? this.api.identities()?.agents || [] : []; } catch {}
    this.draftActor = snap.actor;
    this.addressing = renderNoticeAddressing(form, { actor: snap.actor, members: snap.members || [], agents: known, onChange: () => this.check() });
    this.title = kitField(form, "Title (optional)", w => input(w, "text", ""), { field: "title" });
    this.title.maxLength = model.NOTICE_TITLE_MAX;
    this.body = kitField(form, "Text", w => element(w, "textarea", "orbit-board-notice-body"), { field: "body", wide: true });
    Object.assign(this.body, { rows: 6, maxLength: model.NOTICE_BODY_MAX, required: true });
    this.counter = element(form, "p", "orbit-ui-field-help orbit-board-notice-count");
    this.counter.setAttribute("aria-live", "polite");
    this.body.addEventListener("input", () => this.check());
    this.status = this.statusLine();
    const { start, end } = this.footer();
    kitButton(start, "Cancel", () => this.discard(), { mods: ["quiet"] });
    this.primary = kitButton(end, "Send", () => { void this.send(); }, { icon: "send", mods: ["primary"] });
    this.primary.dataset.action = "send";
    this.check();
    this.body.focus();
  }
  recipients() { return this.addressing.recipients(); }
  check() {
    const len = this.body.value.trim().length, max = noticeModel().NOTICE_BODY_MAX;
    this.counter.textContent = t("{count}/{max} characters", { count: len, max });
    const ready = len > 0 && len <= max && this.recipients().length > 0;
    this.primary.disabled = !ready;
    this.setStatus(this.status, this.addressing.problem(), "info");
    return ready;
  }
  reopenDraft() {
    const { plugin } = this, title = this.title.value, body = this.body.value;
    if (!title && !body) return null;
    const recipients = this.recipients(), senders = this.addressing.senders();
    return () => {
      const api = notifyApi(plugin.app);
      if (!api) throw new Error(NOTIFY_MISSING);
      const modal = new NoticeModal(plugin, api);
      modal.open();
      modal.title.value = title;
      modal.body.value = body;
      for (const [key, selected] of Object.entries({ recipients, senders })) {
        for (const [id, box] of modal.addressing.boxes[key]) box.checked = selected.includes(id);
      }
      modal.check();
    };
  }
  async send() {
    if (!this.check()) return;
    await this.attempt("Send", async () => {
      const senders = this.addressing.senders();
      this.saving = true;
      try {
        await this.api.postNotice({ to: this.recipients(), ...(senders.length ? { with: senders } : {}), title: this.title.value, body: this.body.value });
        this.saved = true;
        this.close();
      } finally { this.finishSave(); }
    }, this.primary);
  }
  showError(msg) { this.setStatus(this.status, msg, "error"); }
}

module.exports = {
  mentionsPanel, reviewsPanel, postsPanel, decisionsPanel, noticesPanel,
  MENTION_KINDS, mentionText, breadcrumb, fileName,
  waitingFor, refusal, INVOLVED, REVIEW_FLASH_MS, plainLine,
  DecisionSummaryModal, mountDecisionSummary, linkMention, linkedDecisions, linkedDecisionStates, watchVotes, decisionState, heldBallotsFor, decisionRelated, decisionWaits,
  indexBallots, coldRecord, retryCold, warmRecord, coldTopics, thawTopics, olderRow,
  notifyApi, followPath: followNoticePath,
  addressingOptions, dayKey, dayTitle, placeNotices, settleVisit,
};
