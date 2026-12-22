"use strict";

const { Component, setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { dateField } = require("../../orbit-collab-core/date-picker");
const { flashElement } = require("../../orbit-core/collab/flash");
const { observedItem, stable, changeIn } = require("../../orbit-collab-core/history-store");
const { ChangeRuns } = require("../../orbit-collab-core/history-runs");
const { documentEvents, documentLifecycle, deletedDocument } = require("../../orbit-core/collab/notification-links");
const { pickDecision, statusChip, formatFrequency, PRIORITY_TONES } = require("../../orbit-collab-core/pickers");
const {
  TASK_FIELDS, element, input, select, titleCase, conflicted, same, dateTime, taskTitle, friendly, fileName,
  richText, sourceMarkdown, renderMarkdown, fieldLabel, fieldValue, canWriteTask, renderConflicts,
  assigneesOf, errorText, isOverdue, dueLabel, subtaskProgress, taskLocation, openTaskLocation, commentsApi,
  commentsPlaceholder, localDay, followTasks, chip, kitControls, memberLabelMap, compareTasks, rank,
  adminState, MENTION_KINDS, documentLinks, noteName, holdsRelated, plainTitleOf, docPolicyOf,
  noteAccessRefusal, isQuarantinedTask,
} = require("./ui");
const {
  BoardModal, kitButton, sortableList, savingControl, relatedLinkState, addRelation, removeRelation,
  relatedTasks,
} = require("./modals");
const { breadcrumb, coldRecord, retryCold } = require("./rows");
const { linkedDecisionStates, watchVotes } = require("./decision-state");
const { TaskEditorModal, conversionPending } = require("./task-editor");
const {
  clampMarkdown, decisionOf, docState, documentControls, guardTaskWrite, isInlineTask, makeRichField,
  nextPanelSerial, openSourceById, permEntries, personChip, pickRelatedTasks, priorityEntries, qBtn,
  renderDocList, statusChoices, taskListRow, taskRelations,
} = require("./task-parts");

const ACTIVITY_DEADLINE_MS = 15000;

const SAVE_LABELS = {
  status: "Change status", priority: "Change priority", due: "Change due date", links: "Link document",
  note: "Link document", labels: "Change labels", project: "Change project", cycle: "Change cycle",
  parentId: "Change parent task", decisionId: "Change linked decision", blockedBy: "Change prerequisites",
  permission: "Change permissions", archived: "Change status",
};
const ACTIVITY = {
  "create-task-completed": "Created the task", "accept-candidate-completed": "Accepted it as a task",
  "task-update-completed": "Updated the task", "tasks-api-toggle-completed": "Changed completion",
  "source-edit-completed": "Edited the source text", "native-bases-reconcile-completed": "Changed completion",
  "apply-decision-completed": "Applied a decision outcome", "pin-source-completed": "Pinned the source block",
  "tasks-rolled": "Moved to {name}", "tasks-returned": "Moved back to the task list",
};
const DOC_EVENT_TEXT = {
  source: {
    moved: "Source note “{from}” moved to “{to}”",
    deleted: "Source note “{from}” was deleted",
    restored: "Source note “{from}” was restored",
  },
  related: {
    moved: "Related document “{from}” moved to “{to}”",
    deleted: "Related document “{from}” was deleted",
    restored: "Related document “{from}” was restored",
  },
};
const OBSERVATIONS = new Set(["source-observation", "initial-index"]);
const DETAIL_ELS = [
  "chips", "meta", "banner", "main", "side", "summary", "documents", "subtasks", "prerequisites",
  "relatedSection", "mentions", "discussionSection", "threadActions", "thread", "history",
  "historyBadge", "conflictsEl", "activityEl", "footerStart", "footerEnd",
];

const statusPatch = (v, next) => next === "archived" ? { archived: true } : { status: next, ...(v.archived ? { archived: false } : {}) };

function pickAssignees(plugin, task, run) {
  const api = plugin.provider();
  if (!api || (task.source ? typeof api.pickMembers !== "function" : typeof api.pickMember !== "function")) {
    void run(async () => { await plugin.readyProvider(true); });
    return;
  }
  const save = sel => run(async () => {
    const { api: cur, current: live } = await guardTaskWrite(plugin, plugin.app, task.id, {
      missingMsg: "This task is no longer available.",
      check: c => same(assigneesOf(c), assigneesOf(task)),
    });
    await cur.mutate("task", live.id, live.source ? { assignees: sel } : { assignee: sel[0] || "" }, { expectedHeads: live.heads });
  });
  if (task.source) api.pickMembers(assigneesOf(task), save);
  else api.pickMember(sel => save(sel ? [sel] : []), true);
}

const differing = (a = {}, b = {}) => Object.keys(a).filter(k => k !== "values" && k !== "source" && a[k] !== undefined && b[k] !== undefined && stable(a[k]) !== stable(b[k]));

function observedChange(entry, id) {
  const find = list => Array.isArray(list) ? list.find(i => i?.id === id) : undefined;
  const full = [find(entry.before), find(entry.after)], [before, after] = full.map(observedItem);
  if (!before && !after) return null;
  if ((!before || !after) && full.find(Boolean)?.source?.stable === false) return null;
  if (!before) return { text: entry.action === "initial-index" ? "First recorded" : "Appeared in the source" };
  if (!after) return { text: "Removed from the source" };
  const item = differing(before, after), src = differing(before.source, after.source), changed = new Set(differing(before.values, after.values));
  if (!item.length && !src.length && !changed.size) return null;
  if (item.includes("assignees")) changed.add("assignee");
  if (item.includes("parentId")) changed.add("parentId");
  const moved = src.includes("path");
  if (moved && before.values?.note === before.source.path && after.values?.note === after.source.path) changed.delete("note");
  const fields = TASK_FIELDS.filter(f => changed.has(f));
  if (fields.length) return { fields };
  if (moved) return { text: "Source moved to {name}", name: noteName(after.source.path) };
  return { text: src.includes("text") ? "The source text changed" : "The source document changed" };
}

function extraDocRows(app, api, record, since = "") {
  if (!record) return [];
  const links = documentLinks(record), paths = links.map(p => [p, "related"]), note = record.values?.note;
  if (note && note !== record.source?.path && !links.includes(note)) paths.push([note, "source"]);
  const rows = [], seenM = new Set(), seenL = new Set(), moves = api?.moves, lc = documentLifecycle(app);
  const label = (p, o) => noteName(p) !== noteName(o) ? noteName(p) : String(p).replace(/\.md$/i, "");
  for (const [path, kind] of paths) {
    if (typeof path !== "string" || !path) continue;
    const copyMap = DOC_EVENT_TEXT[kind];
    if (typeof moves?.history === "function" && !seenM.has(path)) {
      seenM.add(path);
      let chain = [];
      try { chain = moves.history(path) || []; } catch {}
      for (const m of chain) {
        const at = new Date(m.at).toISOString();
        if (!since || at >= since) rows.push({ at, actor: m.login || "", text: copyMap.moved, from: label(m.from, m.to), to: label(m.to, m.from), moved: true });
      }
    }
    if (lc && !seenL.has(path)) {
      seenL.add(path);
      for (const e of documentEvents(app, path, lc)) {
        if (e.event !== "deleted" && e.event !== "restored") continue;
        const at = new Date(e.at).toISOString();
        if (!since || at >= since) rows.push({ at, actor: e.by || "", text: copyMap[e.event], from: noteName(e.path || path), lifecycle: true });
      }
    }
  }
  return rows;
}

async function activityEntries(plugin, app, id) {
  const api = plugin.provider(), rec = api?.get?.("task", id);
  let audit = [];
  if (typeof api?.workspace?.history === "function") {
    try { audit = await api.workspace.history(id, 200); }
    catch (cause) { throw require("../../orbit-core/runtime/error-text").memberError(t("History could not be read."), cause); }
  }
  const intents = new Map(audit.map(e => [e.id, e])), obs = [], runs = new ChangeRuns();
  for (const e of [...audit].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!OBSERVATIONS.has(e.action)) { runs.end({ taskId: id }); continue; }
    const ch = observedChange(e, id);
    if (!ch || (e.action === "initial-index" && obs.length) || runs.repeats(id, changeIn(e, id), Date.parse(e.at))) continue;
    obs.push({ ...ch, at: e.at, actor: e.observedBy || "", observed: true });
  }
  let entries = [
    ...audit.filter(e => ACTIVITY[e.action]).map(e => ({
      at: e.at, actor: e.actor || e.observedBy || "", text: ACTIVITY[e.action],
      fields: Object.keys(intents.get(e.intent)?.patch || {}), name: typeof e.to === "string" ? noteName(e.to) : "",
    })),
    ...obs.reverse(),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (!entries.length) {
    entries = (rec?.history || []).map((ev, i) => ({
      at: ev.at, actor: ev.by || ev.actor, admin: Boolean(ev.by) || ev.admin === true,
      text: i ? "Updated the task" : "Created the task", fields: i ? Object.keys(ev.patch || {}) : [],
    })).reverse();
  }
  const shown = followTasks(api, [rec].filter(Boolean))[0];
  const since = [...audit.map(e => e.at), ...(rec?.history || []).map(e => e.at)].filter(at => typeof at === "string").sort()[0] || "";
  return [...entries, ...extraDocRows(app, api, shown, since)].sort((a, b) => b.at.localeCompare(a.at));
}

async function renderActivity(plugin, app, id, list, current) {
  const { createLoadState } = require("../../orbit-core/ui/load-state");
  const { loadSurface } = require("../../orbit-core/ui/loading");
  list.replaceChildren();
  const holder = { load: null };
  const surface = loadSurface(list, {
    skeleton: { shape: "rows", count: 3, avatar: true },
    label: t("Loading history…"),
    render: (host, entries) => {
      const api = plugin.provider();
      for (const e of entries.slice(0, 40)) {
        const row = element(host, "div", `orbit-board-activity-row${e.observed ? " is-observed" : ""}`);
        if (e.observed) {
          const mark = element(row, "span", "orbit-board-activity-icon"), label = api?.getMembers?.().find(m => m.id === e.actor)?.label;
          setIcon(mark, "eye");
          mark.setAttribute("role", "img");
          mark.setAttribute("aria-label", t("Recorded by {name}'s device; who made the change is unknown", { name: label && label !== e.actor ? `${label} (@${e.actor})` : `@${e.actor}` }));
        } else if (e.actor) api?.renderPerson?.(row, e.actor);
        if (e.admin) chip(row, "Admin", "purple", { className: "orbit-board-activity-admin" });
        const known = [...new Set((e.fields || []).filter(f => TASK_FIELDS.includes(f) || f === "assignees").map(f => f === "assignees" ? "assignee" : f))];
        element(row, "span", "orbit-board-activity-text").textContent = known.length
          ? t(e.observed ? "{fields} changed" : "Changed {fields}", { fields: known.map(fieldLabel).join(t(", ")) })
          : t(e.text, { name: e.name, from: e.from, to: e.to });
        const time = element(row, "time", "orbit-board-activity-time");
        time.textContent = kit.relativeTime(e.at);
        time.title = dateTime(e.at);
      }
    },
    renderEmpty: host => { element(host, "p", "orbit-board-dialog-empty", "No recorded activity yet."); },
    retry: () => holder.load?.retry(),
  });
  holder.load = createLoadState({
    isEmpty: entries => !entries?.length,
    onChange: snap => { if (current()) surface.update(snap); else { surface.destroy(); queueMicrotask(() => holder.load.destroy()); } },
  });
  return holder.load.request(() => activityEntries(plugin, app, id));
}

class TaskDetailPane {
  constructor(plugin, id, host, opts = {}) {
    Object.assign(this, {
      plugin, app: host.app || plugin.app, id, host, embedded: Boolean(opts.embedded),
      error: "", expanded: false, disposed: false, focusCommentId: typeof opts.commentId === "string" ? opts.commentId : "",
      drawnSections: new Map(), sectionOwners: new Map(), inputs: null, pendingFocus: null,
      pickers: {}, drafts: opts.pickerDrafts || {},
      renderOwner: host.renderOwner || new Component(),
    });
    if (!host.renderOwner) this.renderOwner.load();
  }

  mount() {
    this.contentEl = this.host.contentEl;
    this.hero = this.host.hero;
    this.heading = this.host.heading;
    this.contentEl.classList.add("orbit-board-task-detail");
    this.chips = element(this.hero, "div", "orbit-board-dialog-chips");
    this.meta = element(this.hero, "div", "orbit-ui-meta orbit-board-dialog-meta");
    this.banner = this.host.statusLine(this.contentEl);
    const layout = element(this.contentEl, "div", "orbit-board-detail-layout");
    this.main = element(layout, "div", "orbit-board-detail-main");
    this.side = element(layout, "aside", "orbit-board-detail-side");
    const sideTitle = element(layout, "h3", "orbit-ui-sr", "Properties");
    sideTitle.id = `orbit-board-properties-${nextPanelSerial()}`;
    this.side.setAttribute("aria-labelledby", sideTitle.id);
    this.summary = element(this.main, "section", "orbit-board-detail-body");
    for (const [k, cls] of [["documents", "documents"], ["subtasks", "subtasks"], ["prerequisites", "prerequisites"], ["relatedSection", "related"], ["mentions", "mentions"]]) {
      this[k] = element(this.main, "section", `orbit-ui-modal-section orbit-board-detail-${cls}`);
    }
    const disc = this.discussionSection = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-thread");
    const hdr = element(disc, "div", "orbit-board-section-header");
    element(hdr, "h3", "orbit-ui-modal-section-title", "Discussion");
    this.threadActions = element(hdr, "div", "orbit-board-section-actions");
    this.thread = element(disc, "div", "orbit-board-task-thread");
    this.history = element(this.main, "details", "orbit-ui-section orbit-board-detail-history");
    const sum = element(this.history, "summary", "orbit-ui-section-header");
    element(sum, "span", "orbit-ui-section-title", "History");
    this.historyBadge = element(sum, "span", "orbit-board-history-badge");
    this.conflictsEl = element(this.history, "div", "orbit-board-detail-conflicts");
    this.activityEl = element(this.history, "div", "orbit-board-activity");
    this.history.addEventListener("toggle", () => { if (this.history.open) void this.loadActivity(); });
    const { start, end } = this.host.footer(this.contentEl);
    this.footerStart = start;
    this.footerEnd = end;
    this.discussion = null;
    this.threadApi = undefined;
    this.mountDiscussion();
    this.host.watch(() => this.update());
    this.update();
    if (this.focusCommentId) this.focusComment(this.focusCommentId);
  }

  pickerDrafts() {
    return { ...this.drafts, ...Object.fromEntries(Object.entries(this.pickers).map(([field, el]) => [field, el.editDraft()])) };
  }

  releasePickers() {
    this.drafts = this.pickerDrafts();
    for (const el of Object.values(this.pickers)) el.destroy();
    this.pickers = {};
  }

  dispose() {
    this.disposed = true;
    this.releasePickers();
    clearTimeout(this.voteTimer);
    this.voteTimer = null;
    clearTimeout(this.copyLinkTimer);
    clearTimeout(this.focusCommentTimer);
    this.copyLinkTimer = this.focusCommentTimer = null;
    this.discussion?.();
    this.discussion = null;
    if (!this.host.renderOwner) this.renderOwner.unload();
  }

  close() { this.host.close?.(); }
  openTask(id) { return this.host.openTask ? this.host.openTask(id) : this.plugin.openTask(id); }
  openDecision(id) { return this.host.openDecision ? this.host.openDecision(id) : this.plugin.openDecision(id); }
  attempt(label, action, ctrl) { return this.host.attempt(label, action, ctrl); }
  runAttempt = (l, a, c) => this.attempt(l, a, c);
  act(l, fn, ctrl) { return () => { void this.attempt(l, fn, typeof ctrl === "function" ? ctrl() : ctrl); }; }
  openTaskOf(id) { return () => this.openThenClose(() => this.openTask(id)); }
  list(box, opts) { return sortableList(this.plugin, box, { run: this.runAttempt, ...opts }); }
  async openThenClose(fn) { await fn(); if (!this.embedded) this.close(); }
  enqueueSave(action) { const run = (this.saveQueue || Promise.resolve()).then(action); this.saveQueue = run.catch(() => {}); return run; }
  guardedSave(id, check, fn) { return this.enqueueSave(async () => fn(await guardTaskWrite(this.plugin, this.app, id, { check }))); }
  setPrimary(btn) { this.primary = btn; this.host.onPrimary?.(btn); return btn; }

  focusComment(commentId) {
    const h = this.discussion;
    if (typeof h?.focus === "function" && h.focus.length >= 1) { h.focus(commentId); return; }
    h?.open?.({ focus: false, scroll: true });
    clearTimeout(this.focusCommentTimer);
    this.focusCommentTimer = setTimeout(() => { if (!this.disposed) flashElement(this.discussionSection, { block: "start" }); }, 60);
  }

  mountDiscussion() {
    const api = commentsApi(this.app);
    if (api === this.threadApi) return;
    this.discussion?.();
    this.discussion = null;
    this.threadApi = api;
    this.thread.replaceChildren();
    this.threadActions.replaceChildren();
    if (!api) { commentsPlaceholder(this.thread); return; }
    const rec = taskRelations(this.plugin.snapshot()).byId.get(this.id);
    this.discussion = api.renderDiscussion(this.thread, {
      app: this.app, owner: this.renderOwner, topicKind: "task", topicId: this.id,
      sourcePath: rec?.source?.path || rec?.values.note || "", drafts: this.plugin.drafts,
      notify: () => this.plugin.notify(), initiallyOpen: true, collapsed: true, peek: 1, foldStyle: "summary",
    });
    if (this.discussion?.toggle) this.threadActions.appendChild(this.discussion.toggle);
  }

  update() {
    if (this.disposed) return;
    const snap = this.plugin.snapshot(), api = this.plugin.provider?.() || null, rel = taskRelations(snap), rec = rel.byId.get(this.id) || null;
    this.mountDiscussion();
    const quarantined = Boolean(rec && isQuarantinedTask(snap, rec));
    const accRef = rec?.source?.path ? noteAccessRefusal(this.app, api, rec.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(rec) }) : null;
    const msg = this.error
      || (!snap.available ? snap.reason : !rec ? "Task unavailable. Your unsent comment is kept."
        : conflicted(rec) ? "This task has concurrent conflicting fields. It is outside board counts and cannot be moved or edited normally."
        : !snap.canWrite ? snap.reason : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(rec) }) : accRef ? accRef.text : "");
    this.host.setStatus(this.banner, msg, this.error ? "error" : "warning");
    const decId = rec?.values.decisionId, cold = decId && !decisionOf(snap, rel, decId) ? coldRecord(this.plugin, "decision", decId) : null;
    const inputs = [snap, rec, cold?.loading, cold?.error, conversionPending(this.plugin, this.id), language()];
    const now = Date.now();
    if (this.inputs && now < this.voteUntil && inputs.every((v, i) => v === this.inputs[i])) return;
    const linked = rec ? linkedDecisionStates(this.plugin, snap, rec, now) : [];
    const wake = watchVotes(this.voteTimer, linked.map(e => e.state), now, () => { this.inputs = null; this.update(); });
    this.voteTimer = wake.timer;
    this.voteUntil = wake.until;
    this.inputs = inputs;
    this.discussion?.refresh?.();
    this.drawSections({ snapshot: snap, api, relations: rel, record: rec, quarantined, accessRefusal: accRef, cold, linked });
  }

  sectionOwner(name) {
    const prev = this.sectionOwners.get(name);
    if (prev) this.renderOwner.removeChild(prev);
    const owner = new Component();
    this.renderOwner.addChild(owner);
    this.sectionOwners.set(name, owner);
    return owner;
  }

  drawSections(ctx) {
    const rec = ctx.record, doc = this.contentEl.ownerDocument, active = doc?.activeElement;
    const focusKey = this.contentEl.contains(active) ? active?.dataset?.focusKey : this.pendingFocus || null;
    if (!rec) {
      this.releasePickers();
      this.drawnSections.clear();
      const boxes = [
        this.chips, this.meta, this.summary, this.documents, this.subtasks, this.prerequisites,
        this.relatedSection, this.mentions, this.side, this.conflictsEl, this.footerStart, this.footerEnd,
      ];
      for (const el of boxes) el.replaceChildren();
      for (const name of [...this.sectionOwners.keys()]) this.sectionOwner(name);
      this.activityLoaded = false;
      for (const sec of [this.documents, this.subtasks, this.prerequisites, this.relatedSection, this.mentions, this.history]) sec.hidden = true;
      return;
    }
    let drew = false, failed = false;
    for (const [name, sig, draw] of this.sections(ctx)) {
      if (this.drawnSections.get(name) === sig) continue;
      this.drawnSections.delete(name);
      drew = true;
      try { draw(); this.drawnSections.set(name, sig); }
      catch (error) { failed = true; this.plugin.reportOnce?.("board.details-failed", error, { section: name }); }
    }
    if (failed) {
      this.inputs = null;
      this.host.setStatus(this.banner, this.error || "Part of this task could not be shown; diagnostics hold the reason.", "error");
    }
    if (!drew) return;
    this.pendingFocus = null;
    if (focusKey) [...this.contentEl.querySelectorAll("[data-focus-key]")].find(n => n.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
  }

  sections({ snapshot: snap, api, relations: rel, record: rec, quarantined, accessRefusal, cold, linked }) {
    const v = rec.values, native = MENTION_KINDS.includes(rec.nativeKind);
    const writable = snap.canWrite && !conflicted(rec) && !quarantined && canWriteTask(rec, snap.actor, false, api, this.app);
    const base = JSON.stringify([
      rec.heads, v, rec.assignees, rec.conflicts, rec.progress, rec.source, rec.relatedIds, rec.nativeKind,
      writable, native, snap.canWrite, snap.actor, snap.reason, quarantined, accessRefusal?.text || "",
    ]);
    const sig = extra => `${base}\u0000${JSON.stringify(extra)}`;
    const stateOf = tk => tk ? [
      tk.id, tk.heads, tk.values?.title, tk.values?.status, tk.values?.archived, assigneesOf(tk), Object.keys(tk.conflicts || {}),
      tk.source?.path || "", Boolean(tk.source?.managed), Boolean(tk.source?.documentTask), isQuarantinedTask(snap, tk),
      tk.source?.path && api ? noteAccessRefusal(this.app, api, tk.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(tk) })?.text || "" : "",
    ] : null;
    const gone = p => Boolean(p && deletedDocument(this.app, p)), states = docState().documentStates(this.app);
    const prog = subtaskProgress(rec, snap.tasks, rel.index), children = rel.children.get(rec.id) || [], blocking = rel.blocking.get(rec.id) || [];
    const related = relatedTasks(snap, rec, rel.index), labels = memberLabelMap(snap);
    const decisions = linked.map(e => [e.id, e.own, e.record?.heads, e.state?.label, e.record?.values?.title, Boolean(e.record?.archived)]);
    const args = [rec, snap, writable, native, rel];
    return [
      ["hero", sig([prog, v.note !== rec.source?.path && gone(v.note), localDay(), language()]), () => {
        this.heading.replaceChildren(); this.chips.replaceChildren(); this.meta.replaceChildren();
        renderMarkdown(this.plugin, this.heading, richText(rec), rec.source?.path || v.note, this.sectionOwner("hero"));
        this.renderHero(...args);
      }],
      ["summary", sig([]), () => { this.summary.replaceChildren(); this.sectionOwner("summary"); this.renderBody(...args); }],
      ["documents", sig(documentLinks(rec).map(p => [p, gone(p), p ? docState().documentStateKey(states.stateOf(p)) : ""])), () => { this.documents.replaceChildren(); this.renderDocuments(...args); }],
      ["subtasks", sig([prog, children.map(stateOf), children.map(tk => [rank(tk), tk.values?.parentId])]), () => { this.subtasks.replaceChildren(); this.sectionOwner("subtasks"); this.renderSubtasks(...args); }],
      ["prerequisites", sig([(Array.isArray(v.blockedBy) ? v.blockedBy : []).map(id => stateOf(rel.byId.get(id)) || id), blocking.map(stateOf)]), () => {
        this.prerequisites.replaceChildren();
        this.renderPrerequisites(...args);
      }],
      ["related", sig(related.map(id => { const o = rel.byId.get(id); return [id, stateOf(o), o?.values?.related || []]; })), () => {
        this.relatedSection.replaceChildren();
        this.renderRelated(...args);
      }],
      ["mentions", sig((Array.isArray(v.mentions) ? v.mentions : []).map(id => stateOf(rel.byId.get(id)) || id)), () => {
        this.mentions.replaceChildren();
        this.renderLinkedMentions(...args);
      }],
      ["properties", sig([
        stateOf(v.parentId ? rel.byId.get(v.parentId) : null), decisions, cold?.loading || false, cold?.error || "",
        adminState(this.app).admin, [v.owner, ...assigneesOf(rec)].filter(Boolean).map(l => labels.get(l) || l), localDay(), language(),
      ]), () => {
        this.releasePickers();
        this.side.replaceChildren();
        this.renderProperties(...args, linked);
      }],
      ["footer", sig([rel.converted.get(rec.id)?.id || "", rel.holders.get(rec.id)?.id || "", conversionPending(this.plugin, rec.id), gone(v.note)]), () => {
        this.footerStart.replaceChildren();
        this.footerEnd.replaceChildren();
        this.renderFooter(...args);
      }],
      ["history", sig([]), () => {
        this.history.hidden = false;
        const n = Object.keys(rec.conflicts || {}).length;
        this.historyBadge.replaceChildren(); this.conflictsEl.replaceChildren();
        if (n) { chip(this.historyBadge, t("{count} conflicts", { count: n }), "red", true); this.history.open = true; }
        renderConflicts(this.conflictsEl, rec, snap);
        this.activityLoaded = false;
        if (this.history.open) void this.loadActivity();
      }],
    ];
  }

  renderHero(rec, snap, _w, _n, rel) {
    const v = rec.values, st = statusChip(rec);
    chip(this.chips, st.text, st.tone, true);
    if (PRIORITY_TONES[v.priority]) chip(this.chips, titleCase(v.priority), PRIORITY_TONES[v.priority]);
    if (v.due) chip(this.chips, t("Due {date}", { date: dueLabel(v.due) }), isOverdue(v) ? "red" : "gray", true);
    const prog = subtaskProgress(rec, snap.tasks, rel.index);
    if (prog.total) chip(this.chips, t("{done} of {total} subtasks done", prog), "gray", true);
    const path = rec.source?.path || v.note, sourceGone = v.note && v.note !== rec.source?.path ? deletedDocument(this.app, v.note) : null;
    if (sourceGone) chip(this.chips, v.sourceId ? "Source deleted" : "Document deleted", "gray");
    if (path && !(sourceGone && path === v.note)) {
      kit.button(this.meta, { label: friendly(path.replace(/\.md$/i, "")), variant: "link", onClick: this.act("Open source", () => this.openThenClose(() => openTaskLocation(this.plugin, rec))) });
    } else if (path) {
      const gone = element(this.meta, "del", "orbit-board-deleted-path");
      gone.textContent = friendly(path.replace(/\.md$/i, ""));
      gone.title = t("{path} was deleted", { path: gone.textContent });
    }
    const people = assigneesOf(rec);
    if (people.length) {
      const span = element(this.meta, "span", "orbit-board-people orbit-ui-meta-plain");
      for (const id of people) this.plugin.provider()?.renderPerson?.(span, id);
    }
  }

  renderBody(rec, _s, writable, native) {
    const v = rec.values;
    if (v.documentReview) kitControls().banner(this.summary, { tone: "info", text: t("Document review is pending; task completion does not clear it.") });
    const body = rec.conflicts?.description ? t("Description has conflicting versions.") : rec.source && !rec.source.managed ? sourceMarkdown(rec) : v.description;
    if (String(body || "").trim()) clampMarkdown(this.plugin, this.summary, body, rec.source?.path || v.note, this.sectionOwners.get("summary") || this.sectionOwner("summary"), this, "orbit-board-detail-description");
    else if (writable && !native && !(rec.source && !rec.source.managed)) {
      qBtn(this.summary, "Add a description", () => new TaskEditorModal(this.plugin, rec).open(), { icon: "pencil", mods: ["quiet", "small", "flush"] });
    }
    if (rec.source && !rec.source.managed) documentControls(this.plugin, this.summary, rec, { owner: this.sectionOwners.get("summary") });
    this.summary.hidden = !this.summary.children.length;
  }

  sectionHeader(section, title, count = "") {
    const hdr = element(section, "div", "orbit-board-section-header");
    element(hdr, "h3", "orbit-ui-modal-section-title", title);
    if (count !== "" && count !== 0) element(hdr, "span", "orbit-ui-count", count);
    element(hdr, "span", "orbit-ui-spacer");
    return hdr;
  }

  renderDocuments(rec, _s, writable, native) {
    const links = documentLinks(rec), personal = Boolean(rec.source?.personal);
    const linkable = !native && (!rec.source || (rec.source.managed && !rec.source.documentTask));
    this.documents.hidden = native || (!links.length && !(writable && linkable));
    if (this.documents.hidden) return;
    const hdr = this.sectionHeader(this.documents, "Related documents", links.length), editable = writable && linkable;
    renderDocList(this.plugin, this.app, this.documents, {
      links, single: !personal, editable, focusKey: "doc", empty: t("No related documents yet."), addParent: hdr, addFocus: "documents-add",
      exclude: [...links, rec.source?.path, rec.values.note].filter(Boolean),
      run: this.runAttempt,
      openDoc: target => this.openThenClose(() => this.plugin.openNote(target)),
      onMove: editable && personal ? order => this.saveField("links", order, null, rec, "Change order") : null,
      onRemove: editable ? p => {
        this.pendingFocus = "documents-add";
        if (personal) this.changeItems("links", [p], []);
        else this.saveField("note", "", null, rec);
      } : null,
      onAdd: (paths, add) => {
        this.pendingFocus = "documents-add";
        if (personal) this.changeItems("links", [], paths, add);
        else this.saveField("note", paths[0] || "", add, rec);
      },
    });
  }

  renderSubtasks(rec, snap, writable, native, rel) {
    const children = (rel.children.get(rec.id) || []).filter(tk => tk.id !== rec.id).sort(compareTasks("rank"));
    this.subtasks.hidden = native || (!children.length && !writable);
    if (this.subtasks.hidden) return;
    const prog = subtaskProgress(rec, snap.tasks, rel.index), hdr = this.sectionHeader(this.subtasks, "Subtasks", prog.total ? `${prog.done}/${prog.total}` : "");
    if (writable) qBtn(hdr, "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: rec.id, assignee: assigneesOf(rec)[0] || "", assignees: assigneesOf(rec) }).open());
    if (snap.canWrite && !native && !conflicted(rec)) {
      const adopt = qBtn(hdr, "Add existing tasks", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "parent", ends: tk => [rec.id, tk.id], exclude: [rec.id, ...children.map(tk => tk.id)], multiple: true, title: "Choose subtasks",
        onApply: ids => {
          this.pendingFocus = "subtasks-adopt";
          void this.attempt("Add existing tasks", async () => {
            const failed = [], byId = taskRelations(this.plugin.snapshot()).byId;
            for (const id of ids) { try { await addRelation(this.plugin, "parent", rec.id, id); } catch (err) { failed.push(`${plainTitleOf(byId.get(id) || { values: {} })}: ${errorText(err)}`); } }
            if (failed.length) throw new Error(t("These tasks could not become subtasks: {items}", { items: failed.join(t(", ")) }));
          }, adopt);
        },
      }), { icon: "list-tree", focus: "subtasks-adopt" });
    }
    const api = this.plugin.provider?.() || null, owner = this.sectionOwners.get("subtasks") || this.sectionOwner("subtasks");
    const editable = tk => snap.canWrite && !conflicted(tk) && !isQuarantinedTask(snap, tk) && canWriteTask(tk, snap.actor, false, api, this.app);
    this.list(this.subtasks, {
      rows: children.map(tk => ({
        id: tk.id, title: plainTitleOf(tk), status: tk.values.status,
        render: node => renderMarkdown(this.plugin, node, richText(tk), tk.source?.path || tk.values.note, owner),
        check: {
          checked: tk.values.status === "done", disabled: !editable(tk), label: t("Toggle {title}", { title: taskTitle(tk) }),
          onChange: () => this.guardedSave(tk.id, c => c.values.status === tk.values.status, ({ api: a, current: c }) => (
            c.source ? a.workspace.toggleTask(tk.id, c.heads) : a.mutate("task", tk.id, { status: c.values.status === "done" ? "todo" : "done" }, { expectedHeads: c.heads })
          )),
        },
        onOpen: this.openTaskOf(tk.id), hint: t("Open details"),
        chip: conflicted(tk) ? { text: t("Conflict"), tone: "red" } : statusChip(tk), people: assigneesOf(tk),
        sortable: editable(tk) && !isInlineTask(tk), removable: editable(tk) && !isInlineTask(tk),
      })),
      focusKey: "subtask", empty: t("No subtasks yet."), removeLabel: "Remove from parent",
      onMove: writable || children.some(editable) ? (order, id) => this.rankSubtask(children, order, id) : null,
      onRemove: id => {
        const tk = children.find(i => i.id === id);
        if (tk) return this.guardedSave(tk.id, c => (c.values.parentId || "") === (tk.values.parentId || ""), ({ api: a, current: c }) => a.mutate("task", tk.id, { parentId: "" }, { expectedHeads: c.heads }));
      },
    });
  }

  rankSubtask(children, order, id) {
    const { rankPlan, saveRanks } = require("./task-order");
    const byId = new Map(children.map(tk => [tk.id, tk])), actor = this.plugin.snapshot().actor;
    const plan = rankPlan(order.map(key => byId.get(key)), order.indexOf(id));
    return this.enqueueSave(async () => saveRanks(this.plugin, await this.plugin.readyProvider(true), actor, plan, id));
  }

  renderRelated(rec, snap, writable, native, rel) {
    const ids = relatedTasks(snap, rec, rel.index), editable = writable && !native, links = ids.map(id => [id, relatedLinkState(snap, this.plugin, rec, id)]);
    this.relatedSection.hidden = native || (!ids.length && !(editable && holdsRelated(rec)));
    if (this.relatedSection.hidden) return;
    const hdr = this.sectionHeader(this.relatedSection, "Related tasks", ids.length);
    if (editable) {
      const add = qBtn(hdr, "Add related tasks", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "related", ends: tk => [rec.id, tk.id], exclude: [rec.id, ...ids], multiple: true, title: "Related tasks",
        onApply: chosen => {
          this.pendingFocus = "related-add";
          void this.attempt("Add related tasks", () => this.enqueueSave(async () => { for (const id of chosen) await addRelation(this.plugin, "related", rec.id, id); }), add);
        },
      }), { focus: "related-add" });
    }
    this.list(this.relatedSection, {
      rows: links.map(([id, link]) => {
        const row = { ...taskListRow(rel.byId.get(id), id, rel.byId.get(id) ? this.openTaskOf(id) : null), removable: true };
        return link.canRemove ? row : { ...row, removeDisabled: true, removeHint: link.reason, hint: row.hint ? `${row.hint} · ${link.reason}` : link.reason };
      }),
      focusKey: "related", empty: t("None"), removeLabel: "Remove related task",
      onRemove: !native && links.some(([, l]) => l.canRemove) ? id => {
        this.pendingFocus = editable ? "related-add" : "related";
        return this.enqueueSave(() => removeRelation(this.plugin, "related", rec.id, id));
      } : null,
    });
  }

  renderPrerequisites(rec, _s, writable, native, rel) {
    const blockedBy = rec.values.blockedBy || [], blocking = rel.blocking.get(rec.id) || [];
    const editable = writable && !native && !isInlineTask(rec) && !rec.conflicts?.blockedBy;
    this.prerequisites.hidden = native || (!blockedBy.length && !blocking.length && !editable);
    if (this.prerequisites.hidden) return;
    const hdr = this.sectionHeader(this.prerequisites, "Blocked by", blockedBy.length);
    if (editable) {
      qBtn(hdr, "Add prerequisites", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "blocks", ends: tk => [tk.id, rec.id], exclude: [rec.id], selected: blockedBy, multiple: true, title: "Blocked by",
        onApply: ids => { this.pendingFocus = "blocked-add"; this.changeItems("blockedBy", blockedBy, ids); },
      }), { focus: "blocked-add" });
    }
    this.list(this.prerequisites, {
      rows: blockedBy.map(id => taskListRow(rel.byId.get(id), id, rel.byId.get(id) ? this.openTaskOf(id) : null)),
      focusKey: "blocked", empty: editable ? "" : t("None"), removeLabel: "Remove prerequisite",
      onMove: editable ? order => this.saveField("blockedBy", order, null, rec, "Change order") : null,
      onRemove: editable ? id => { this.pendingFocus = "blocked-add"; this.changeItems("blockedBy", [id], []); } : null,
    });
    if (!blocking.length) return;
    element(this.prerequisites, "h4", "orbit-board-subheading", "Blocking");
    this.list(this.prerequisites, { rows: blocking.map(tk => taskListRow(tk, tk.id, this.openTaskOf(tk.id))), focusKey: "blocking" });
  }

  renderLinkedMentions(rec, _s, writable, native, rel) {
    const ids = Array.isArray(rec.values.mentions) ? rec.values.mentions : [];
    this.mentions.hidden = native || !rec.source?.personal || !ids.length;
    if (this.mentions.hidden) return;
    const editable = writable && !rec.conflicts?.mentions;
    this.sectionHeader(this.mentions, "Linked mentions", ids.length);
    this.list(this.mentions, {
      rows: ids.map(id => {
        const m = rel.byId.get(id);
        if (!m) return { id, icon: "at-sign", title: t("Unavailable mention"), unavailable: true, hint: t("The mention was edited away or its note is gone.") };
        const trail = [fileName(m.source?.path || m.values.note || ""), ...breadcrumb(m)].filter(Boolean).map(friendly).join(" › ");
        return {
          id, icon: "at-sign", title: plainTitleOf(m), meta: trail, people: assigneesOf(m),
          hint: t("Open source"), openLabel: "Open source", onOpen: () => this.openThenClose(() => openSourceById(this.plugin, id)),
        };
      }),
      focusKey: "mention", removeLabel: "Unlink mention",
      onMove: editable ? order => this.saveField("mentions", order, null, rec, "Change order") : null,
      onRemove: editable ? id => this.unlinkMention(rec, id) : null,
    });
  }

  unlinkMention(rec, id) {
    return this.guardedSave(rec.id, c => c.values?.mentions?.includes(id), async ({ api, current }) => {
      await api.workspace.linkMention(id, rec.id, current.heads, false);
      this.plugin.notify();
    });
  }

  renderProperties(rec, snap, writable, native, rel, linked) {
    const v = rec.values, inline = isInlineTask(rec), editable = writable && !native && !inline;
    const list = element(this.side, "dl", "orbit-ui-props orbit-board-props");
    const row = (field, label, fill) => {
      element(list, "dt", "", label).dataset.field = field;
      const cell = element(list, "dd");
      cell.dataset.field = field;
      if (rec.conflicts?.[field]) chip(cell, "Unresolved", "red"); else fill(cell);
      return cell;
    };
    const picker = (field, entries, cur, patch = next => ({ [field]: next })) => cell => {
      const ctrl = select(cell, entries, cur);
      ctrl.className = "dropdown orbit-board-prop-select";
      ctrl.dataset.focusKey = `prop-${field}`;
      ctrl.dataset.value = cur;
      ctrl.setAttribute("aria-label", fieldLabel(field));
      ctrl.addEventListener("change", () => this.saveField(patch(ctrl.value), null, ctrl, rec, SAVE_LABELS[field], ctrl));
    };
    const text = (cell, content, empty = false) => { element(cell, "span", `orbit-board-prop-text${empty ? " orbit-board-prop-empty" : ""}`).textContent = content; };
    const remBtn = (cell, label, onClick, key) => {
      const btn = kit.iconButton(cell, { icon: "x", label: t("Remove {name}", { name: label }), size: "small", onClick });
      btn.classList.add("orbit-board-prop-remove");
      btn.dataset.focusKey = key;
    };
    const statusNow = v.archived && !inline ? "archived" : v.status;
    row("status", "Status", writable && !native && !rec.conflicts?.archived
      ? picker("status", statusChoices({ inline, archivable: !inline, current: statusNow }), statusNow, next => statusPatch(v, next))
      : cell => { const st = statusChip(rec); chip(cell, st.text, st.tone, true); });
    row("assignee", "Assigned to", cell => {
      const choose = writable && !native ? () => pickAssignees(this.plugin, rec, a => this.attempt("Assign members", a)) : null;
      const people = assigneesOf(rec);
      for (const id of people.length ? people : [""]) personChip(this.plugin, cell, id, choose).dataset.focusKey = `prop-assignee-${id}`;
    });
    row("priority", "Priority", editable ? picker("priority", priorityEntries(), v.priority || "none") : cell => text(cell, t(titleCase(v.priority || "none")), !PRIORITY_TONES[v.priority]));
    row("due", "Due date", cell => {
      const field = dateField(cell, {
        value: v.due || "", label: t("Due date"), placeholder: t(editable ? "Set due date" : "None"), disabled: !editable,
        className: "mod-quiet orbit-board-prop-date", overdue: d => isOverdue({ ...v, due: d }),
        onChange: next => { this.pendingFocus = "prop-due"; this.saveField("due", next, field, rec, "", field); },
      });
      field.dataset.focusKey = "prop-due";
    });
    for (const [f, label, cls, drawRO] of [
      ["labels", "Labels", "tokens", c => { for (const l of v.labels) chip(c, friendly(l), "gray", true).title = friendly(l); }],
      ["project", "Project", "combo", c => text(c, friendly(v.project))],
      ["cycle", "Cycle", "frequency", c => text(c, formatFrequency(v.cycle))],
    ]) {
      if (!editable && !(f === "labels" ? (v.labels || []).length : v[f])) continue;
      row(f, label, cell => {
        if (!editable) { drawRO(cell); return; }
        const el = makeRichField(f, this.plugin, cell, v[f], next => this.saveField(f, next, null, rec, "", el));
        if (el.restoreDraft) {
          this.pickers[f] = el;
          el.restoreDraft(this.drafts[f]);
          delete this.drafts[f];
        }
        el.classList.add(`orbit-board-prop-${cls}`);
        const target = el.querySelector?.("input, select");
        if (target) target.dataset.focusKey = `prop-${f}`;
      });
    }
    if (v.parentId || editable) {
      row("parentId", "Parent task", cell => {
        if (v.parentId) {
          const item = rel.byId.get(v.parentId) || { id: v.parentId };
          const link = kit.button(cell, {
            label: item.values ? plainTitleOf(item) : t("Unavailable task"), variant: "quiet", disabled: !item.values,
            onClick: this.act("Task details", this.openTaskOf(item.id)),
          });
          link.classList.add("orbit-board-relation");
          if (item.values) { const st = statusChip(item); chip(link, st.text, st.tone, true); }
          if (editable) remBtn(cell, t("Parent task"), () => { this.pendingFocus = "prop-parent"; this.saveField("parentId", "", null, rec); }, "prop-parent-remove");
        }
        if (!editable) return;
        qBtn(cell, v.parentId ? "Change" : "Choose parent task", () => pickRelatedTasks(this.app, this.plugin, {
          kind: "parent", ends: tk => [tk.id, rec.id], exclude: [rec.id], selected: v.parentId ? [v.parentId] : [], title: "Choose parent task",
          onApply: id => { this.pendingFocus = "prop-parent"; this.saveField("parentId", id, null, rec); },
        }), { icon: v.parentId ? "" : "list-tree", mods: ["quiet", "small", ...(v.parentId ? [] : ["flush"])], focus: "prop-parent" });
      });
    }
    row("decisionId", linked.length > 1 ? "Linked decisions" : "Linked decision", cell => {
      const box = linked.length > 1 ? element(cell, "div", "orbit-board-prop-stack") : cell;
      for (const entry of linked) {
        const line = linked.length > 1 ? element(box, "div", "orbit-board-prop-line") : box;
        const cold = entry.own && !entry.record ? coldRecord(this.plugin, "decision", entry.id) : null;
        if (cold?.loading || cold?.error) {
          const note = element(line, "span", "orbit-board-prop-text orbit-board-prop-empty", cold.error ? "Could not load this decision" : "Loading decision");
          note.setAttribute("role", "status");
          if (cold.error) { note.title = cold.error; qBtn(line, "Retry", () => retryCold(this.plugin, "decision", entry.id), { icon: "", focus: "decision-retry" }); }
        } else {
          const link = kit.button(line, { label: fieldValue("decisionId", entry.id, snap), variant: "quiet", onClick: this.act("Open decision", () => this.openDecision(entry.id)) });
          link.classList.add("orbit-board-relation");
          link.dataset.focusKey = `prop-decision-${entry.id}`;
          if (entry.state) chip(link, entry.state.label, entry.state.tone);
        }
        if (entry.own && editable) remBtn(line, t("Linked decision"), () => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", "", null, rec); }, "prop-decision-remove");
      }
      if (v.decisionId) return;
      if (!editable) { if (!linked.length) element(cell, "span", "orbit-board-prop-empty", "None"); return; }
      qBtn(cell, "Link decision", () => pickDecision(this.app, {
        decisions: this.plugin.snapshot().decisions, onApply: id => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", id, null, rec); },
      }), { icon: "vote", mods: ["quiet", "small", "flush"], focus: "prop-decision" });
      qBtn(cell, "Propose decision", this.act("Propose decision", () => this.plugin.propose(rec.id)));
    });
    if (editable && (v.owner === snap.actor || adminState(this.app).admin)) row("permission", "Permissions", picker("permission", permEntries(), v.permission || "team"));
    else if (v.permission && v.permission !== "team") row("permission", "Permissions", cell => text(cell, fieldValue("permission", v.permission)));
    if (v.owner) row("owner", "Owner", cell => { personChip(this.plugin, cell, v.owner, null); });
  }

  changeItems(field, before, after, ctrl = null) {
    void this.attempt(SAVE_LABELS[field], () => this.writeItems(field, before, after), ctrl);
  }

  writeItems(field, before, after) {
    const removed = before.filter(item => !after.includes(item));
    const added = after.filter(item => !before.includes(item));
    return this.guardedSave(this.id, null, ({ api, current }) => {
      const list = current.values[field] || [];
      const next = [...list.filter(item => !removed.includes(item)), ...added.filter(item => !list.includes(item))];
      if (!same(next, list)) return api.mutate("task", this.id, { [field]: next }, { expectedHeads: current.heads });
    });
  }

  saveField(field, next, ctrl, rec, label = "", input = null) {
    const patch = typeof field === "string" ? { [field]: next } : field, name = typeof field === "string" ? field : Object.keys(field)[0];
    const shown = (tk, k) => k === "archived"
      ? Boolean(tk?.values?.[k])
      : (Array.isArray(tk?.values?.[k]) || ["labels", "blockedBy", "related", "links", "assignees"].includes(k))
        ? (tk?.values?.[k] || [])
        : (tk?.values?.[k] ?? "");
    const save = (_value, previous) => {
      const before = k => k === field && previous !== undefined ? previous : shown(rec, k);
      if (field === "labels") return this.writeItems(field, before(field), next);
      return this.guardedSave(
        this.id, c => Object.keys(patch).every(k => same(shown(c, k), before(k))),
        ({ api, current }) => api.mutate("task", this.id, patch, { expectedHeads: current.heads }),
      );
    };
    const action = input ? savingControl(input, input.dataset.value ?? shown(rec, name), save) : save;
    void this.attempt(label || SAVE_LABELS[name] || "Save task", action, ctrl);
  }

  renderFooter(rec, snap, _w, native, rel) {
    if (taskLocation(rec) && !(taskLocation(rec) === "note" && deletedDocument(this.app, rec.values.note))) {
      kitButton(this.footerStart, "Open source", this.act("Open source", () => this.openThenClose(() => openTaskLocation(this.plugin, rec))), { icon: "file-text" });
    }
    const link = kitButton(this.footerStart, "Copy link", this.act("Copy link", () => this.copyLink(rec, link), () => link), { icon: "link", mods: ["quiet"] });
    if (native) {
      const target = rel.converted.get(rec.id) || rel.holders.get(rec.id);
      if (target) {
        const label = rel.converted.get(rec.id) ? "Open the created task" : "Open the linked task";
        this.setPrimary(kitButton(this.footerEnd, label, this.act("Open task", this.openTaskOf(target.id)), { icon: "circle-check", mods: ["primary"] }));
        return;
      }
      const linkBtn = kitButton(this.footerEnd, "Link to task", this.act("Link to task", () => this.plugin.linkMention(rec), () => linkBtn), { icon: "link" });
      linkBtn.disabled = !snap.canWrite;
      const promote = this.setPrimary(kitButton(this.footerEnd, "Create personal task", this.act("Create personal task", () => this.plugin.promote(rec), () => promote), { icon: "list-plus", mods: ["primary"] }));
      promote.disabled = !snap.canWrite || conversionPending(this.plugin, rec.id);
      return;
    }
    const edit = this.setPrimary(kitButton(this.footerEnd, conflicted(rec) ? "Resolve conflicts" : "Edit", () => new TaskEditorModal(this.plugin, rec).open(), { icon: "pencil", mods: ["primary"] }));
    edit.disabled = !snap.canWrite || !canWriteTask(rec, snap.actor, true);
  }

  async copyLink(rec, ctrl) {
    const notePath = rec.source?.managed ? "" : (rec.source?.path || rec.values.note || "");
    let link = `obsidian://orbit-board?task=${encodeURIComponent(rec.id)}`;
    if (notePath) {
      const file = this.app.vault?.getAbstractFileByPath?.(notePath), sub = rec.source?.blockId ? `#^${rec.source.blockId}` : "";
      const alias = taskTitle(rec).replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
      link = file && typeof this.app.fileManager?.generateMarkdownLink === "function" ? this.app.fileManager.generateMarkdownLink(file, "", sub, alias) : `[[${notePath.replace(/\.md$/i, "")}${sub}|${alias}]]`;
    }
    const clipboard = [this.contentEl?.ownerDocument?.defaultView?.navigator, globalThis.navigator].map(n => n?.clipboard).find(c => typeof c?.writeText === "function");
    if (!clipboard) throw new Error("Clipboard access is unavailable.");
    await clipboard.writeText(link);
    const label = ctrl?.querySelector?.(".orbit-ui-btn-label");
    if (label) {
      label.textContent = t("Copied");
      clearTimeout(this.copyLinkTimer);
      this.copyLinkTimer = setTimeout(() => { this.copyLinkTimer = null; if (!this.disposed && label.isConnected !== false) label.textContent = t("Copy link"); }, 1600);
    }
  }

  async loadActivity() {
    if (this.activityLoaded) return;
    this.activityLoaded = true;
    const { skeleton, runBusy } = require("../../orbit-core/ui/loading");
    const gen = this.activityGeneration = (this.activityGeneration || 0) + 1, list = this.activityEl;
    const current = () => !this.disposed && gen === this.activityGeneration && list === this.activityEl;
    list.replaceChildren();
    skeleton(list, { shape: "text", count: 2 });
    try { await runBusy(null, () => renderActivity(this.plugin, this.app, this.id, list, current), { deadlineMs: ACTIVITY_DEADLINE_MS }); }
    catch {
      if (!current()) return;
      this.activityGeneration += 1;
      this.activityLoaded = false;
      list.replaceChildren();
      element(list, "p", "orbit-ui-field-help", "The history took too long to load.");
      qBtn(list, "Retry", () => { void this.loadActivity(); }, { icon: "rotate-cw" }).dataset.action = "retry-history";
    }
  }
}

class TaskDetailModal extends BoardModal {
  constructor(plugin, id, opts = {}) { super(plugin); this.id = id; this.options = opts; this.pane = null; }
  onOpen() {
    this.mount("Task details", "wide");
    this.onPrimary = btn => { this.primary = btn; };
    this.pane = new TaskDetailPane(this.plugin, this.id, this, this.options);
    this.showError = msg => { if (this.pane) { this.pane.error = msg; this.pane.update(); } };
    this.pane.mount();
    for (const k of DETAIL_ELS) this[k] = this.pane[k];
  }
  get discussion() { return this.pane?.discussion; }
  get copyLinkTimer() { return this.pane?.copyLinkTimer; }
  get pendingFocus() { return this.pane?.pendingFocus ?? null; }
  set pendingFocus(v) { if (this.pane) this.pane.pendingFocus = v; }
  get error() { return this.pane?.error ?? ""; }
  set error(v) { if (this.pane) this.pane.error = v; }
  onClose() { this.pane?.dispose(); this.pane = null; super.onClose(); }
}
for (const m of ["update", "copyLink", "focusComment", "loadActivity", "saveField", "unlinkMention"]) {
  TaskDetailModal.prototype[m] = function(...a) { return this.pane?.[m](...a); };
}

module.exports = { ACTIVITY_DEADLINE_MS, TaskDetailModal, TaskDetailPane, renderActivity };
