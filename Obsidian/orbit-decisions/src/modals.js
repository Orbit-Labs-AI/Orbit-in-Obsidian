"use strict";

const { Modal, Component, Platform, Scope } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { newId } = require("../../orbit-core/runtime/ids");
const { dateField } = require("../../orbit-core/ui/date-picker");
const { composingKey, typingModal } = require("../../orbit-core/ui/composition");
const { openTrajectory, openDecisionHistory, reviewsByDecision } = require("../../orbit-core/collab/trajectory");
const { journalListing } = require("../../orbit-core/collab/journal-listing");
const { documentStateChip, documentStateKey } = require("../../orbit-core/collab/document-state");
const { STATUS_LABELS } = require("../../orbit-core/collab/pickers");
const kit = require("../../orbit-core/collab/ui-kit");
const U = require("./ui");
const V = require("./vote-view");
const P = require("./providers");
const B = require("./blocks");
const { VoteDraft } = require("./vote-draft");

const { el, kb, spacer, heading, help, setLabel, chip, field, fieldBlock, selectField, advancedSection, feedbackLine, report, busy, clearMarkdown, renderMarkdown } = U;

const PRESETS = {
  yesno: { labels: ["Yes", "No"], ids: ["yes", "no"] },
  abcd: { labels: ["A", "B", "C", "D"], ids: ["a", "b", "c", "d"] },
  custom: { labels: ["First option", "Second option"] },
};
const GROUPS = [
  { key: "active", label: "Active decisions", empty: "No active decisions.", open: true },
  { key: "closed", label: "Closed", empty: "No closed decisions yet.", open: false },
  { key: "archived", label: "Archived", empty: "", open: false },
];
const BROWSE_EVENTS = [
  "orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed",
  "orbit-identity:lifecycle", "orbit-references:changed", "orbit-reviews:changed",
];
const QUICK_WIDTH = 380;
let currentQuick = null;

function openHero(modal, classes, title) {
  modal.plugin.modals.add(modal);
  modal.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", ...classes);
  if (modal.titleEl) modal.titleEl.hidden = true;
  const hero = el(modal.contentEl, "header", "orbit-ui-modal-hero");
  el(hero, "h2", "od-title", t(title));
  return hero;
}

function closeModal(modal) {
  U.clearReports(modal.contentEl);
  modal.markdownOwner?.unload();
  modal.editorOwner?.unload();
  modal.plugin.modals.delete(modal);
  modal.contentEl.replaceChildren();
}

function decisionDefinition({
  title = "", labels = [], preset = "", mode = "single", allowOther = true, eligible = [], quorum = "1",
  deadline = "", time = "", open = false, priority = "none", permission = "team", rationale = "", taskId = "",
} = {}, { api = null, now = Date.now() } = {}) {
  const opts = labels.map(V.optionText).filter(Boolean);
  P.must(opts.length >= 2 && opts.length <= 20, "A decision needs 2–20 option labels.");
  const closesAt = V.deadlineIso(deadline, time), status = open ? "open" : "draft";
  const valid = V.validateDecisionInput({ title, labels: opts, mode, allowOther, eligible, quorum, closesAt, api, now: status === "open" ? now : null });
  const shape = PRESETS[preset] || PRESETS.custom;
  const ids = shape.ids && opts.length === shape.ids.length && shape.labels.every((b, i) => opts[i] === b || opts[i] === t(b)) ? shape.ids : null;
  return V.newDecisionValues({ ...valid, options: opts.map((label, i) => ({ id: ids?.[i] || `option-${i + 1}`, label })), priority, permission, status, rationale, taskId });
}

function sortedGroups(records, votes) {
  const live = records.filter(r => !r.archived), ended = r => ["ended", "closed"].includes(votes.get(r.id)?.phase) && !V.hasConflicts(r);
  const ts = v => { const n = Date.parse(v || ""); return Number.isFinite(n) ? n : 0; };
  const changedAt = r => Math.max(0, ...(Array.isArray(r.history) ? r.history : []).map(e => ts(e?.at)));
  const endedAt = r => {
    const closes = (Array.isArray(r.history) ? r.history : []).filter(e => e?.patch && V.has(e.patch, "status")).map(e => ts(e.at));
    return r.values?.status === "closed" && closes.length ? Math.max(...closes) : ts(votes.get(r.id)?.deadline) || changedAt(r);
  };
  const byTitle = (a, b) => String(a.values?.title || "").localeCompare(String(b.values?.title || ""));
  return {
    active: live.filter(r => !ended(r)).sort((a, b) => V.PRIORITY_RANK[V.priorityOf(a.values)] - V.PRIORITY_RANK[V.priorityOf(b.values)] || changedAt(b) - changedAt(a) || byTitle(a, b)),
    closed: live.filter(ended).sort((a, b) => endedAt(b) - endedAt(a) || byTitle(a, b)),
    archived: records.filter(r => r.archived).sort((a, b) => (ts(b.archived?.at) || changedAt(b)) - (ts(a.archived?.at) || changedAt(a)) || byTitle(a, b)),
  };
}

class OpenDecisionModal extends typingModal(Modal) {
  constructor(plugin, initial = "") { super(plugin.app); Object.assign(this, { plugin, initial }); }

  onOpen() {
    const hero = openHero(this, ["orbit-decisions-list-modal"], "Decisions");
    this.countEl = el(hero, "p", "orbit-ui-meta", "");
    (this.markdownOwner = new Component()).load();
    this.feedback = feedbackLine(this.contentEl);
    this.listEl = el(this.contentEl, "div", "od-col od-lg");
    this.emptyEl = el(this.listEl, "p", "od-note", "", { hidden: true });
    this.votes = new Map();
    this.groups = GROUPS.map(g => this.buildGroup(g));
    this.olderButton = kb(this.listEl, "", () => this.loadOlder(), "q", "history", "load-older", { hidden: true, cls: "orbit-decisions-older" });
    this.nav = require("../../orbit-core/ui/row-nav").rowNav(this.listEl, { rowSelector: ".orbit-decisions-row" });
    const adv = advancedSection(this.contentEl, "Open by reference");
    adv.open = !!this.initial;
    const input = field(adv, "Decision ID or reference", "Paste a UUID, the JSON reference, or a complete orbit-decision fence.", "textarea", {
      rows: 3, value: this.initial, data: { field: "reference" },
    });
    kb(adv, "Open decision", () => this.plugin.guard(() => { const id = B.referenceId(input.value); this.close(); this.plugin.openDecision(id); }, this.feedback), "s");
    this.renderSoon = frameBatched(() => this.renderList(), () => this.contentEl?.ownerDocument?.defaultView);
    this.refs = BROWSE_EVENTS.map(n => this.app.workspace?.on?.(n, this.renderSoon)).filter(Boolean);
    this.renderList();
    if (this.initial) input.focus();
  }

  buildGroup({ key, label, empty, open }) {
    const state = this.plugin.listState ||= new Map();
    const details = el(this.listEl, "details", "orbit-ui-section", undefined, { open: state.has(key) ? state.get(key) : open, data: { group: key } });
    const sum = el(details, "summary", "orbit-ui-section-header");
    el(sum, "span", "orbit-ui-section-title", t(label));
    const count = el(sum, "span", "orbit-ui-count", "0"), list = kit.rows(details);
    list.classList.add("orbit-decisions-rows");
    const emptyLine = el(details, "p", "od-note", empty ? t(empty) : "", { hidden: true });
    const rows = require("../../orbit-core/ui/keyed-list").keyedList(list, {
      key: r => r.id, sig: r => this.rowSig(r), create: r => this.createRow(list, r),
      update: (row, r) => this.fillRow(row, r), discard: row => clearMarkdown(this.markdownOwner, row),
    });
    const group = { key, details, count, emptyLine, rows, records: [], drawn: false };
    details.addEventListener("toggle", () => { state.set(key, details.open); if (details.open) this.drawGroup(group); });
    return group;
  }

  renderList() {
    if (!this.listEl) return;
    const api = P.provider(this.app);
    let records = [];
    try { records = api ? journalListing(api, "decision").map(r => V.effective(this.app, r)) : []; }
    catch (e) { report(this.feedback, P.errorMessage(e), "error"); }
    const older = V.olderDecisions(api), docs = V.decisionDocuments(this.plugin);
    Object.assign(this, { api, reviews: reviewsByDecision(this.app), members: U.membersKey(api) });
    this.documents = new Map(records.map(r => [r.id, docs.of(r, this.reviews?.get(r.id))]));
    const now = Date.now();
    this.votes = new Map(records.filter(r => !r.archived).map(r => [r.id, V.voteState(api, r, now)]));
    this.countEl.textContent = api ? t("{count} decisions", { count: records.length }) : "";
    const empty = !api ? t(P.NO_IDENTITY) : !records.length && !older ? t("No decisions yet. Type /decision in a note to start one.") : "";
    Object.assign(this.emptyEl, { textContent: empty, hidden: !empty });
    const sorted = empty ? { active: [], closed: [], archived: [] } : sortedGroups(records, this.votes);
    for (const g of this.groups) {
      g.records = sorted[g.key];
      g.count.textContent = String(g.records.length);
      g.details.hidden = !!empty || (g.key === "archived" && !g.records.length);
      g.drawn = false;
      if (g.details.open && !g.details.hidden) this.drawGroup(g);
    }
    this.olderButton.hidden = !older;
    if (older) setLabel(this.olderButton, t("Show {count} older decisions", { count: older }));
    clearTimeout(this.deadlineTimer);
    if (!empty) {
      const soon = Math.min(...[...this.votes.values()].map(v => V.voteWakeDelay(v, now)).filter(Number.isFinite));
      if (Number.isFinite(soon)) this.deadlineTimer = setTimeout(() => this.renderList(), soon);
    }
  }

  drawGroup(g) { if (!g.drawn) { g.drawn = true; g.emptyLine.hidden = g.records.length > 0 || !g.emptyLine.textContent; void g.rows.set(g.records); } }

  rowSig(r) {
    const v = this.votes.get(r.id), rev = this.reviews?.get(r.id);
    return JSON.stringify([
      r.heads, V.hasConflicts(r), r.archived ? [r.archived.at || "", r.archived.derived || ""] : null,
      v ? [v.phase, v.deadline, !!v.counting, v.waiting || "", v.outcome || "", v.extensions || 0, v.unanswered || "", !!v.result?.incomplete, !!v.result?.other, !!v.result?.empty] : null,
      rev ? [rev.state, rev.round] : null, documentStateKey(this.documents?.get(r.id)), this.members, language(),
    ]);
  }

  createRow(list, r) {
    const row = kit.row(list, { onOpen: () => this.openRecord(r.id) });
    row.classList.add("orbit-decisions-row");
    row.dataset.decision = r.id;
    return this.fillRow(row, r);
  }

  fillRow(row, r) {
    const api = this.api, v = r.values || {}, vote = this.votes.get(r.id) ?? V.voteState(api, r);
    const st = r.archived ? { state: "archived", label: "Archived", tone: "gray" } : V.stateLabel(vote);
    const notes = r.archived ? [] : [V.stateNote(vote, api, r), V.heldNote(vote)].filter(Boolean), review = this.reviews?.get(r.id) || null;
    clearMarkdown(this.markdownOwner, row);
    row.replaceChildren();
    row.dataset.state = st.state;
    chip(kit.cell(row, "mod-chips"), t(st.label), st.tone);
    const title = kit.cell(row, "mod-title orbit-decisions-row-title");
    title.setAttribute("inert", "");
    renderMarkdown(this.markdownOwner, title, v.title || t("Conflicted decision"), this.app);
    const marks = kit.cell(row, "mod-chips");
    for (const note of notes) chip(marks, note.text, note.tone);
    if (review) chip(marks, t("Page review"), "cyan", "orbit-decisions-review-chip");
    documentStateChip(marks, this.documents?.get(r.id), { size: "m" });
    const prio = V.priorityOf(v);
    if (prio !== "none" && st.state !== "closed") chip(marks, t(V.PRIORITY_LABELS[prio]), V.PRIORITY_TONES[prio], "orbit-decisions-priority");
    const people = kit.cell(row, "mod-icon orbit-decisions-people"), logins = [...new Set([v.owner, ...(v.eligible || [])].filter(Boolean))];
    for (const l of logins.slice(0, 3)) api?.renderPerson?.(people, l);
    if (logins.length > 3) el(people, "span", "od-sub", `+${logins.length - 3}`);
    const acts = kit.cell(row, "mod-actions"), g = fn => this.plugin.guard(fn, this.feedback);
    for (const [icon, lbl, fn] of [
      ["git-graph", review ? "Review trajectory" : "Change history", () => g(async () => {
        this.close();
        if (review) return openTrajectory(this.app, review.path);
        this.plugin.track?.(await openDecisionHistory(this.app, r.id));
      })],
      ["message-square", "Discussion", () => this.openRecord(r.id, { discussion: true })],
      ["copy", "Copy reference", () => g(async () => { await this.plugin.copy(B.decisionBlock(r.id)); report(this.feedback, t("Copied decision reference.")); })],
    ]) U.iconButton(acts, icon, lbl, fn);
    return row;
  }

  openRecord(id, opts) { return this.plugin.guard(() => { this.close(); this.plugin.openDecision(id, opts); }, this.feedback); }

  loadOlder() {
    return this.plugin.guard(() => busy(this.olderButton, async () => {
      P.must(typeof this.api?.thaw === "function", "Update Orbit Identity to load older decisions.");
      try { await this.api.thaw({ kind: "decision" }); } finally { this.renderList(); }
    }), this.feedback);
  }

  onClose() {
    clearTimeout(this.deadlineTimer);
    for (const ref of this.refs || []) this.app.workspace?.offref?.(ref);
    this.refs = [];
    this.renderSoon?.cancel();
    this.nav?.dispose();
    for (const g of this.groups || []) g.rows.dispose();
    this.listEl = null;
    closeModal(this);
  }
}

class ApplyOutcomeModal extends Modal {
  constructor(plugin, id) { super(plugin.app); Object.assign(this, { plugin, id }); }

  onOpen() {
    openHero(this, ["mod-narrow"], "Apply the outcome to the task");
    (this.markdownOwner = new Component()).load();
    const api = P.provider(this.app), d = api?.get("decision", this.id), task = api?.get("task", d?.values.taskId);
    if (!d || !task) { el(this.contentEl, "p", "od-note", t("Linked task unavailable; refresh before applying anything.")); return; }
    const res = V.voteState(api, d)?.outcome || d.values.outcome || "";
    U.renderOutcomeCard(this.markdownOwner, el(this.contentEl, "div", "od-out od-box"), d, {
      app: this.app, selected: V.outcomeLabel(d.values, res) || t("Unavailable outcome"), explained: V.outcomeRationale(d), api,
    });
    const sec = el(this.contentEl, "section", "od-col od-mt");
    heading(sec, "Task");
    el(sec, "p", "od-rl", task.values.title);
    const status = selectField(sec, "New status", Object.entries(STATUS_LABELS), task.values.status, { data: { field: "status" } });
    const change = el(sec, "p", "od-chg od-box od-note", "");
    help(sec, "Voting and quorum never move work automatically. The change and its history are shared with the team.");
    const fb = feedbackLine(this.contentEl), foot = el(this.contentEl, "footer", "orbit-ui-modal-footer");
    spacer(foot);
    kb(foot, "Cancel", () => this.close(), "q");
    const ok = kb(foot, "Update the task", () => this.plugin.guard(() => busy(ok, async () => {
      P.must(status.value !== task.values.status, "Choose a different status, or cancel without changing the task.");
      await this.plugin.request({
        operation: "decision.apply", id: this.id, confirmed: true, patch: { status: status.value },
        expectedHeads: d.heads, expectedTaskHeads: task.heads,
      });
      this.close();
    }), fb), "p", "", "apply");
    const sync = () => {
      const same = status.value === task.values.status;
      change.textContent = same ? t("Choose the task's new status.") : t("Status: {from} → {to}", { from: t(STATUS_LABELS[task.values.status] || task.values.status), to: t(STATUS_LABELS[status.value]) });
      change.classList.toggle("is-change", !same);
      ok.disabled = same;
    };
    status.addEventListener("change", sync);
    sync();
  }

  onClose() { closeModal(this); }
}

class CreateDecisionModal extends typingModal(Modal) {
  constructor(plugin, source, actor, defaults = {}, done = null, draft = null) {
    super(plugin.app);
    Object.assign(this, { plugin, source, actor, defaults, done, draft, expand: !!defaults.expand });
  }

  finish(record) { const done = this.done; this.done = null; done?.(record); }

  onOpen() {
    this.opened = true;
    this.draft ||= this.newDraft();
    this.scope?.register?.(["Mod"], "Enter", e => { if (composingKey(e)) return true; this.submit(true); return false; });
    this.identityRef = this.app.workspace?.on?.("orbit-identity:changed", () => this.show());
    this.show();
  }

  newDraft() {
    const rows = labels => labels.map(label => ({ id: "", label: String(label) })), { options = [], context: rationale = "", typed, ...rest } = this.defaults;
    const blank = { options: rows(PRESETS.yesno.labels.map(s => t(s))), preset: "yesno" }, given = { ...blank, ...rest, rationale, ...(options.length ? { options: rows(options), preset: "custom" } : {}) };
    const draft = new VoteDraft("", this.actor), form = draft.begin("creation", typed ? blank : given);
    form.typed = form.read(given);
    return draft;
  }

  show() {
    const account = P.provider(this.app)?.getActor(), own = account ? account === this.actor : this.own !== false;
    if (this.createdId || this.own === own) return;
    this.readForm();
    closeModal(this);
    this.own = own;
    this.form = null;
    if (own) { this.buildForm(this.draft.creation.typed); return; }
    openHero(this, ["orbit-decisions-create-modal"], "New decision");
    el(this.contentEl, "p", "od-note", t("Another account started this decision. Its text is kept here and comes back with that account."), { role: "status" });
    const foot = el(this.contentEl, "footer", "orbit-ui-modal-footer");
    spacer(foot);
    kb(foot, "Close", () => this.close(), "q");
  }

  buildForm(f) {
    const d = this.defaults, hero = openHero(this, ["orbit-decisions-create-modal"], d.taskId ? "Propose a decision" : "New decision");
    const where = this.source?.path ? t(this.source.replace ? "Replaces the selected list in {path}" : "Inserted into {path}", { path: this.source.path.replace(/\.md$/i, "") })
      : d.taskId ? t("Linked to the task “{title}”", { title: d.title || t("Untitled task") }) : "";
    if (where) el(hero, "p", "orbit-ui-meta", where);
    if (d.note) U.banner(hero, { tone: "warning", text: d.note });
    const form = this.form = el(this.contentEl, "form", "orbit-decisions-form od-col od-lg", undefined, { on: { submit: e => { e.preventDefault(); this.submit(true); } } });
    this.titleInput = U.titleField(form, {
      value: f.title,
      on: { keydown: e => { if (e.key === "Enter" && !composingKey(e) && !(e.metaKey || e.ctrlKey)) { e.preventDefault(); this.rows[0]?.focus(); } } },
    });
    this.presetInput = { value: f.preset };
    const ed = this.optionEditor = U.buildOptionEditor(form, {
      presets: [["yesno", "Yes / No"], ["abcd", "A / B / C / D"]],
      onPreset: name => { this.presetInput.value = name; ed.setRows(PRESETS[name].labels.map(s => t(s))); this.rows[0]?.focus(); },
      onInput: () => { this.presetInput.value = "custom"; }, onSync: () => { this.rows = ed.rows.map(e => e.input); },
    });
    this.optionsInput = { get value() { return ed.rows.map(e => e.input.value).join("\n"); }, set value(text) { ed.setRows(String(text).split(/\r?\n/)); } };
    ed.setRows(f.options);
    const adv = this.advanced = advancedSection(form, "More settings");
    adv.open = this.expand;
    this.summaryEl = el(adv.querySelector(".orbit-ui-section-header") || adv, "span", "od-sum od-sub od-trim", "");
    const summarize = () => this.summarize(), grid = el(adv, "div", "orbit-ui-form-grid");
    const rules = U.buildRuleFields(grid, {
      app: this.app, mode: f.mode, deadlineHelp: "Optional. Reopening never extends it.", eligible: f.eligible,
      onChange: summarize, onMode: () => ed.sync(this.modeInput.value === "multiple"),
    });
    Object.assign(rules.deadlineInput, { value: f.closesAt.date });
    Object.assign(rules.timeInput, { value: f.closesAt.time, disabled: !f.closesAt.date });
    Object.assign(rules.quorumInput, { value: f.quorum });
    Object.assign(this, { modeInput: rules.modeInput, deadlineInput: rules.deadlineInput, deadlineTime: rules.timeInput, quorumInput: rules.quorumInput, voterState: rules.state });
    this.priorityInput = selectField(grid, "Priority", V.PRIORITY_ORDER.map(p => [p, V.PRIORITY_LABELS[p]]), f.priority, { data: { field: "priority" }, on: { change: summarize } });
    this.taskInput = { value: f.taskId };
    const taskBox = this.taskBox = fieldBlock(grid, "Linked task", w => el(w, "div", "orbit-decisions-task-picker od-flex", undefined, { data: { field: "task" } }), "Linking does not change the task.");
    const renderTask = () => U.taskChooser(this.app, taskBox, { taskId: this.taskInput.value, choose: id => { this.taskInput.value = id; renderTask(); summarize(); } });
    renderTask();
    this.permissionInput = selectField(grid, "Permission", Object.entries(V.PERMISSION_LABELS), f.permission, { data: { field: "permission" }, on: { change: summarize } });
    this.otherInput = U.otherCheckbox(adv, f.allowOther, () => { ed.sync(this.modeInput.value === "multiple"); summarize(); });
    (this.editorOwner = new Component()).load();
    this.rationaleInput = fieldBlock(adv, "Context", w => U.mountMarkdownEditor(this.app, this.editorOwner, w, {
      field: "context", placeholder: "Why this decision, and what each option means",
      sourcePath: () => this.source?.path || "", onChange: summarize, onSubmit: () => this.submit(true), onEscape: () => this.close(),
    }), "Optional. Background that helps people vote; Markdown is supported.");
    this.rationaleInput.value = f.rationale;
    const showCtx = () => { if (adv.open) this.rationaleInput.materialize(); };
    adv.addEventListener("toggle", showCtx);
    showCtx();
    help(adv, V.teamOf(P.provider(this.app)).decisionFormat >= 2
      ? "You can change the question, options and voting rules later; voters are then asked to check their vote."
      : "The question, options and voting rules cannot change after creation.");
    this.feedback = feedbackLine(form);
    const foot = el(form, "footer", "orbit-ui-modal-footer");
    this.createButton = kb(foot, "Save as draft", () => this.submit(false), "", "", "save-draft");
    spacer(foot);
    kb(foot, "Cancel", () => { this.discarded = true; this.close(); }, "q");
    this.openButton = kb(foot, "Start voting", null, "p", "", "start-voting");
    this.openButton.type = "submit";
    this.summarize();
    if (this.busy) this.setBusy(true);
    this.titleInput.focus();
  }

  readForm() {
    if (!this.form) return;
    const val = name => this[name].value;
    this.expand = this.advanced.open;
    Object.assign(this.draft.creation.typed, {
      title: val("titleInput"), options: this.rows.map(row => ({ id: "", label: row.value })), mode: val("modeInput"), allowOther: this.otherInput.checked,
      eligible: [...this.eligible], quorum: val("quorumInput"), closesAt: { date: val("deadlineInput"), time: val("deadlineTime") }, rationale: val("rationaleInput"),
      priority: val("priorityInput"), permission: val("permissionInput"), taskId: val("taskInput"), preset: val("presetInput"),
    });
  }

  typed() { this.readForm(); return { ...this.draft.creation.typed }; }
  get unsaved() { this.readForm(); return !this.createdId && !this.discarded && !!this.draft?.unsaved; }

  setBusy(busy) {
    this.busy = busy;
    for (const part of this.form?.children || []) if (!part.contains(this.openButton)) { if (busy) part.setAttribute("inert", ""); else part.removeAttribute("inert"); }
  }

  leave() {
    const { plugin, source, actor, defaults, done, draft, expand } = this;
    if (!this.unsaved || !plugin.offerDraft) { this.finish(null); return; }
    this.done = null;
    plugin.offerDraft(this.contentEl, [actor], () => new CreateDecisionModal(plugin, source, actor, { ...defaults, expand }, done, draft).open(), () => done?.(null));
  }

  get eligible() { return this.voterState ? this.voterState.eligible : (this._eligible ||= []); }
  set eligible(v) { if (this.voterState) this.voterState.eligible = v; else this._eligible = v; }

  summarize() {
    if (!this.summaryEl) return;
    const val = k => this[k]?.value;
    let dl = "";
    try { if (val("deadlineInput")) dl = t("Closes {date}", { date: V.dateLabel(V.deadlineIso(val("deadlineInput"), val("deadlineTime"))) }); } catch {}
    const p = val("priorityInput"), perm = val("permissionInput"), q = val("quorumInput")?.trim();
    const parts = [
      val("modeInput") === "multiple" && t("Multiple choices"), dl,
      this.eligible?.length && t("{count} can vote", { count: this.eligible.length }),
      p && p !== "none" && t(V.PRIORITY_LABELS[p]),
      this.quorumInput && q !== "1" && t("Quorum: {count}", { count: q || "0" }),
      val("taskInput") && t("Linked task"),
      perm && perm !== "team" && t(V.PERMISSION_LABELS[perm] || perm),
      this.otherInput && !this.otherInput.checked && t("No Other"),
      val("rationaleInput")?.trim() && t("Context"),
    ].filter(Boolean);
    Object.assign(this.summaryEl, { textContent: parts.join(" · "), hidden: !parts.length });
  }

  definition() {
    const val = k => this[k]?.value;
    return decisionDefinition({
      title: val("titleInput"), labels: val("optionsInput").split(/\r?\n/), preset: val("presetInput"),
      mode: val("modeInput"), allowOther: this.otherInput.checked, eligible: this.eligible, quorum: val("quorumInput"),
      deadline: val("deadlineInput"), time: val("deadlineTime"), open: !!this.openNow,
      priority: val("priorityInput") ?? "none", permission: val("permissionInput") ?? "team",
      rationale: val("rationaleInput")?.trim?.() || "", taskId: val("taskInput"),
    }, { api: P.provider(this.plugin?.app || {}) });
  }

  submit(open) {
    if (this.busy || this.createdId || !this.form) return;
    this.openNow = open;
    void this.plugin.guard(() => busy(open ? this.openButton : this.createButton, () => this.create(), {
      onSlow: () => report(this.feedback, t("Still saving…"), "info"),
    }), this.feedback);
  }

  async create() {
    if (this.busy || this.createdId) return;
    const def = this.definition(), focused = this.form?.ownerDocument?.activeElement;
    this.setBusy(true);
    try {
      const api = P.requireIdentity(this.app, this.actor);
      if (!this.opened || !this.plugin.active) return;
      V.checkTask(api, def.taskId);
      const id = newId();
      const record = await require("./owner-gate").writeNewDecision(this.plugin, api, this.actor, id, def, this.source?.assertCurrent);
      this.createdId = id;
      this.finish(record);
      if (!this.opened || !this.plugin.active) {
        U.showToast({
          text: t("Decision saved. The dialog closed, so no block was inserted. Find it under Browse decisions; do not create a duplicate."),
          tone: "warning", timeoutMs: U.LONG_TOAST_MS, owner: this.plugin,
        }, this.contentEl);
        return;
      }
      try {
        if (!this.source) { await this.plugin.saveReference(id); this.close(); this.plugin.openDecision(id); }
        else { const p = B.insertBlock(this.source, id); this.close(); if (this.source.replace) this.plugin.offerStartUndo?.(id, p); }
      } catch (err) { this.showCreatedReference(id, err); }
    } finally {
      this.setBusy(false);
      if (!this.opened) this.leave();
      else if (focused && this.form?.contains(focused)) focused.focus?.();
    }
  }

  showCreatedReference(id, error) {
    this.form = null;
    this.contentEl.replaceChildren();
    openHero(this, ["orbit-decisions-create-modal"], "Decision created");
    U.banner(this.contentEl, {
      tone: "warning",
      text: t("Decision created successfully. {message} Copy this reference into the intended note; do not create a duplicate.", { message: P.errorMessage(error) }),
    });
    const fb = feedbackLine(this.contentEl), adv = advancedSection(this.contentEl, "Reference");
    field(adv, "Created decision reference", "Only the reference belongs in Markdown. The immutable definition is already in the journal.", "textarea", {
      rows: 4, readOnly: true, value: B.decisionBlock(id), data: { field: "reference" },
    });
    const foot = el(this.contentEl, "footer", "orbit-ui-modal-footer");
    kb(foot, "Open decision", () => this.plugin.guard(() => { this.close(); this.plugin.openDecision(id); }, fb));
    spacer(foot);
    kb(foot, "Close", () => this.close(), "q");
    kb(foot, "Copy block", () => this.plugin.guard(async () => {
      try { await this.plugin.copy(B.decisionBlock(id)); } catch (err) { adv.open = true; throw err; }
      report(fb, t("Copied decision reference."));
    }, fb), "p", "copy").focus();
  }

  onClose() {
    const restore = !this.createdId && this.source?.editor ? this.source.editor : null;
    this.readForm();
    this.opened = false;
    this.form = null;
    if (this.identityRef) this.app.workspace.offref?.(this.identityRef);
    closeModal(this);
    if (!this.busy) this.leave();
    try { restore?.focus?.(); } catch {}
  }
}

class CreatedModal extends Modal {
  constructor(plugin, id, error) { super(plugin.app); Object.assign(this, { plugin, id, error }); }
  onOpen() { this.opened = true; CreateDecisionModal.prototype.showCreatedReference.call(this, this.id, this.error); }
  onClose() { this.opened = false; closeModal(this); }
}

class QuickVote {
  constructor(app, { title = "", options = [], closesAt = "", replace = false, anchor = () => null, onSubmit, onMore, onCancel, onLeave, owner = null, actor = "" } = {}) {
    Object.assign(this, { app, initial: { title, options: [...options], closesAt }, replace, anchor, onSubmit, onMore, onCancel, onLeave, owner, actor, saving: false, settled: false, isClosed: false });
  }

  open() {
    currentQuick?.close();
    currentQuick = this;
    const doc = globalThis.activeDocument || globalThis.document, win = doc.defaultView || globalThis;
    Object.assign(this, { doc, win, marker: el(doc.body, "span", "orbit-decisions-quick-anchor", undefined, { "aria-hidden": "true" }) });
    const keys = typeof Scope === "function" && this.app?.keymap && this.app.scope ? new Scope(this.app.scope) : null;
    keys?.register(["Mod"], "Enter", e => { if (composingKey(e)) return true; void this.submit(); return false; });
    this.overlay = require("../../orbit-core/ui/overlay").floating(this.marker, panel => this.build(panel), {
      kind: "dialog", className: "orbit-decisions-quick", width: QUICK_WIDTH, offset: 6, dismiss: { outside: false },
      reference: () => this.placeMarker(), initialFocus: () => this.firstFocus(), owner: this.owner,
      app: keys ? Object.create(this.app, { scope: { value: keys } }) : this.app, onClose: r => this.closed(r),
    });
    if (!this.isClosed) {
      this.onPointer = e => this.pressOutside(e);
      win.addEventListener("pointerdown", this.onPointer, true);
      this.identityRef = this.app.workspace?.on?.("orbit-identity:changed", () => { const account = P.provider(this.app)?.getActor(); if (account && account !== this.actor) this.close(); });
    }
    return this;
  }

  build(panel) {
    const head = el(panel, "div", "od-flex od-sub");
    U.ico(head, "vote");
    const title = el(head, "span", "", t(this.replace ? "Turn the list into a vote" : "Start a vote"), { id: `${panel.id}-title` });
    panel.setAttribute("aria-labelledby", title.id);
    const plainEnter = e => e.key === "Enter" && !composingKey(e) && !e.metaKey && !e.ctrlKey;
    this.question = U.titleField(panel, {
      value: this.initial.title, data: { field: "question" },
      on: { input: () => this.say(""), keydown: e => { if (plainEnter(e)) { e.preventDefault(); if (B.optionLines(opts.value).length >= 2) void this.submit(); else opts.focus(); } } },
    });
    this.question.classList.add("orbit-decisions-quick-question");
    const opts = this.options = el(panel, "textarea", "orbit-decisions-quick-options", undefined, {
      placeholder: t("One option per line"), value: this.initial.options.join("\n"), "aria-label": t("Options"), data: { field: "options" },
      on: {
        input: () => { this.syncOptions(); this.say(""); },
        keydown: e => {
          if (!plainEnter(e) || e.shiftKey) return;
          const s = opts.value;
          if (opts.selectionStart === s.length && opts.selectionEnd === s.length && /\n[ \t]*$/.test(s) && B.optionLines(s).length >= 2) { e.preventDefault(); void this.submit(); }
        },
      },
    });
    this.count = el(panel, "div", "od-sub od-faint");
    const foot = el(panel, "div", "orbit-decisions-quick-footer");
    this.deadline = dateField(foot, { value: V.localDate(this.initial.closesAt), placeholder: t("No deadline"), label: t("Deadline"), className: "mod-quiet orbit-decisions-quick-deadline" });
    this.deadline.dataset.field = "deadline";
    this.moreButton = kb(foot, "More settings…", () => this.more(), "qs", "", "more");
    spacer(foot);
    this.startButton = kit.button(foot, {
      label: t("Start voting"), variant: "primary", size: "small", kbd: Platform?.isMacOS ? "⌘↩" : "Ctrl+↩",
      onClick: () => { void this.submit(); },
    });
    this.startButton.dataset.action = "start";
    this.startButton.querySelector(".orbit-ui-kbd")?.setAttribute("aria-hidden", "true");
    this.feedback = feedbackLine(panel);
    panel.addEventListener("click", e => { if (this.saving) { e.preventDefault(); e.stopPropagation(); } }, true);
    this.syncOptions();
  }

  placeMarker() {
    const box = this.anchor?.() || { left: this.win.innerWidth / 2 - QUICK_WIDTH / 2, top: 120, bottom: 120 };
    Object.assign(this.marker.style, {
      left: `${Math.round(box.left)}px`, top: `${Math.round(box.top)}px`,
      height: `${Math.max(0, Math.round((box.bottom ?? box.top) - box.top))}px`,
    });
    return this.marker;
  }

  firstFocus() { const title = this.question.value.trim(); return title && B.optionLines(this.options.value).length >= 2 ? this.startButton : title ? this.options : this.question; }

  values() {
    const dl = this.deadline.value;
    return { title: this.question.value.trim(), labels: B.optionLines(this.options.value), closesAt: /^\d{4}-\d\d-\d\d$/.test(dl) ? V.deadlineIso(dl, "23:59") : "" };
  }

  pristine() {
    const v = this.values();
    return v.title === this.initial.title.trim() && v.labels.join("\n") === this.initial.options.join("\n") && V.localDate(this.initial.closesAt) === this.deadline.value;
  }

  syncOptions() {
    this.options.rows = Math.min(8, Math.max(3, this.options.value.split("\n").length));
    const n = B.optionLines(this.options.value).length;
    Object.assign(this.count, { textContent: n ? t(n === 1 ? "1 option" : "{count} options", { count: n }) : "", hidden: !n });
  }

  say(text, kind = "error") { Object.assign(this.feedback, { textContent: text || "", hidden: !text }); this.feedback.dataset.kind = text ? kind : ""; }

  pressOutside(e) {
    const p = this.overlay?.el;
    if (p && !p.contains(e.target) && !p.querySelector("[aria-expanded=\"true\"]") && this.pristine()) this.close("escape");
  }

  async submit() {
    if (this.saving || this.isClosed) return;
    const v = this.values(), err = B.checkVote(v.title, v.labels);
    if (err) { this.say(t(err)); (v.title ? this.options : this.question).focus(); return; }
    this.saving = true;
    this.question.readOnly = this.options.readOnly = true;
    this.say("");
    try {
      await busy(this.startButton, () => this.onSubmit(v), { onSlow: () => { if (!this.isClosed) this.say(t("Still saving…"), "info"); } });
      this.settled = true;
      this.close();
    } catch (e) {
      this.owner?.logger?.warn?.("decisions.action-failed", { code: typeof e?.code === "string" ? e.code : "", error: e?.message || String(e) });
      const msg = P.errorMessage(e);
      if (this.isClosed) { U.showToast({ text: msg, tone: "error", owner: this.owner }, this.doc); this.onLeave?.(v); }
      else this.say(msg);
    } finally {
      this.saving = false;
      if (!this.isClosed) this.question.readOnly = this.options.readOnly = false;
    }
  }

  more() { if (!this.saving && !this.isClosed) { const v = this.values(); this.settled = true; this.close(); this.onMore?.(v); } }
  close(r = "close") { if (!this.isClosed) { if (this.overlay) this.overlay.close(r); else this.closed(r); } }

  closed(reason) {
    if (this.isClosed) return;
    this.isClosed = true;
    if (currentQuick === this) currentQuick = null;
    if (this.onPointer) this.win?.removeEventListener("pointerdown", this.onPointer, true);
    if (this.identityRef) this.app.workspace.offref?.(this.identityRef);
    this.marker?.remove();
    if (reason === "escape") this.onCancel?.();
    if (!this.saving && !this.settled && !this.pristine()) this.onLeave?.(this.values());
  }
}

module.exports = { OpenDecisionModal, ApplyOutcomeModal, CreateDecisionModal, CreatedModal, QuickVote, openQuickVote: () => currentQuick, decisionDefinition };
