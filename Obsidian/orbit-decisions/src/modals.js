"use strict";

const { Modal, Component } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { newId } = require("../../orbit-core/runtime/ids");
const { openTrajectory, openDecisionHistory, reviewsByDecision, journalListing } = require("../../orbit-core/collab/trajectory");
const { documentStateChip, documentStateKey } = require("../../orbit-core/collab/document-state");
const kit = require("../../orbit-core/collab/ui-kit");
const { outcomeRationale, nextDeadlineDelay, validateDecisionInput } = require("./results");
const {
  LONG_TOAST_MS, el, element, kitButton, setLabel, chip, field, fieldBlock, advancedSection, option, checkbox,
  mountMarkdownEditor, renderOutcomeCard, iconButton, feedbackLine, report, clearReports, membersKey, busy,
  clearMarkdown, renderMarkdown, buildOptionEditor, buildRuleFields,
} = require("./ui");
const { errorMessage } = require("./errors");
const {
  PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PRIORITY_RANK, STATUS_LABELS, PERMISSION_LABELS,
  priorityOf, hasConflicts, teamOf, deadlineIso, dateLabel, voteState, stateLabel, stateNote, olderDecisions, effective, decisionDocuments,
} = require("./vote-view");
const { queued, provider, requireIdentity } = require("./providers");
const { taskChooser, checkTask } = require("./tasks");
const { referenceId, decisionBlock, insertBlock } = require("./blocks");

const PRESETS = { yesno: { labels: ["Yes", "No"], ids: ["yes", "no"] }, abcd: { labels: ["A", "B", "C", "D"], ids: ["a", "b", "c", "d"] }, custom: { labels: ["First option", "Second option"] } };
const GROUPS = [{ key: "active", label: "Active decisions", empty: "No active decisions.", open: true }, { key: "closed", label: "Closed", empty: "No closed decisions yet.", open: false }, { key: "archived", label: "Archived", empty: "", open: false }];
const BROWSE_EVENTS = ["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-identity:lifecycle", "orbit-references:changed", "orbit-reviews:changed"];

function openHero(modal, classes, title) {
  modal.plugin.modals.add(modal);
  modal.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", ...classes);
  if (modal.titleEl) modal.titleEl.hidden = true;
  const hero = el(modal.contentEl, "header", "orbit-ui-modal-hero");
  el(hero, "h2", "od-title", t(title));
  return hero;
}

function decisionDefinition({ title = "", labels = [], preset = "", mode = "single", allowOther = true, eligible = [], quorum = "1", deadline = "", time = "", open = false,
  priority = "none", permission = "team", rationale = "", taskId = "" } = {}, { api = null, now = Date.now() } = {}) {
  const options = labels.map(l => String(l).trim()).filter(Boolean);
  if (options.length < 2 || options.length > 20) throw new Error("A decision needs 2–20 option labels.");
  const closesAt = deadlineIso(deadline, time), status = open ? "open" : "draft";
  const valid = validateDecisionInput({ title, labels: options, mode, allowOther, eligible, quorum, closesAt, api, now: status === "open" ? now : null });
  const shape = PRESETS[preset] || PRESETS.custom;
  const presetIds = shape.ids && options.length === shape.ids.length && shape.labels.every((b, i) => options[i] === b || options[i] === t(b)) ? shape.ids : null;
  return { ...valid, options: options.map((label, i) => ({ id: presetIds?.[i] || `option-${i + 1}`, label })), priority, permission, status, outcome: "", rationale, taskId };
}

function sortedGroups(records, votes) {
  const live = records.filter(r => !r.archived), ended = r => ["ended", "closed"].includes(votes.get(r.id)?.phase) && !hasConflicts(r);
  const ts = v => { const n = Date.parse(v || ""); return Number.isFinite(n) ? n : 0; };
  const changedAt = r => Math.max(0, ...(Array.isArray(r.history) ? r.history : []).map(e => ts(e?.at)));
  const endedAt = r => {
    const closes = (Array.isArray(r.history) ? r.history : []).filter(e => e?.patch && Object.hasOwn(e.patch, "status")).map(e => ts(e.at));
    return r.values?.status === "closed" && closes.length ? Math.max(...closes) : ts(votes.get(r.id)?.deadline) || changedAt(r);
  };
  const byTitle = (a, b) => String(a.values?.title || "").localeCompare(String(b.values?.title || ""));
  return {
    active: live.filter(r => !ended(r)).sort((a, b) => PRIORITY_RANK[priorityOf(a.values)] - PRIORITY_RANK[priorityOf(b.values)] || changedAt(b) - changedAt(a) || byTitle(a, b)),
    closed: live.filter(ended).sort((a, b) => endedAt(b) - endedAt(a) || byTitle(a, b)),
    archived: records.filter(r => r.archived).sort((a, b) => (ts(b.archived?.at) || changedAt(b)) - (ts(a.archived?.at) || changedAt(a)) || byTitle(a, b)),
  };
}

class OpenDecisionModal extends Modal {
  constructor(plugin, initial = "") { super(plugin.app); this.plugin = plugin; this.initial = initial; }

  onOpen() {
    const hero = openHero(this, ["orbit-decisions-list-modal"], "Decisions");
    this.countEl = el(hero, "p", "orbit-ui-meta", "");
    this.markdownOwner = new Component();
    this.markdownOwner.load();
    this.feedback = feedbackLine(this.contentEl);
    this.listEl = el(this.contentEl, "div", "od-col od-lg");
    this.emptyEl = el(this.listEl, "p", "od-note", "", { hidden: true });
    this.votes = new Map();
    this.groups = GROUPS.map(g => this.buildGroup(g));
    this.olderButton = kitButton(this.listEl, "", () => this.loadOlder(), { icon: "history", mods: ["quiet"], actionName: "load-older", hidden: true, cls: "orbit-decisions-older" });
    this.nav = require("../../orbit-core/ui/row-nav").rowNav(this.listEl, { rowSelector: ".orbit-decisions-row" });
    const adv = advancedSection(this.contentEl, "Open by reference");
    adv.open = Boolean(this.initial);
    const input = field(adv, "Decision ID or reference", "Paste a UUID, the JSON reference, or a complete orbit-decision fence.", "textarea", { rows: 3, value: this.initial, data: { field: "reference" } });
    kitButton(adv, "Open decision", () => this.plugin.guard(() => { const id = referenceId(input.value); this.close(); this.plugin.openDecision(id); }, this.feedback), { mods: ["small"] });
    this.renderSoon = frameBatched(() => this.renderList(), () => this.contentEl?.ownerDocument?.defaultView);
    this.refs = BROWSE_EVENTS.map(name => this.app.workspace?.on?.(name, this.renderSoon)).filter(Boolean);
    this.renderList();
    if (this.initial) input.focus();
  }

  buildGroup({ key, label, empty, open }) {
    const state = this.plugin.listState ||= new Map(), details = el(this.listEl, "details", "orbit-ui-section", undefined, { open: state.has(key) ? state.get(key) : open, data: { group: key } });
    const summary = el(details, "summary", "orbit-ui-section-header");
    el(summary, "span", "orbit-ui-section-title", t(label));
    const count = el(summary, "span", "orbit-ui-count", "0"), list = kit.rows(details);
    list.classList.add("orbit-decisions-rows");
    const emptyLine = el(details, "p", "od-note", empty ? t(empty) : "", { hidden: true });
    const rows = require("../../orbit-core/ui/keyed-list").keyedList(list, {
      key: r => r.id, sig: r => this.rowSig(r), create: r => this.createRow(list, r), update: (row, r) => this.fillRow(row, r), discard: row => clearMarkdown(this.markdownOwner, row),
    });
    const group = { key, details, count, emptyLine, rows, records: [], drawn: false };
    details.addEventListener("toggle", () => { state.set(key, details.open); if (details.open) this.drawGroup(group); });
    return group;
  }

  renderList() {
    if (!this.listEl) return;
    const api = provider(this.app);
    let records = [];
    try { records = api ? journalListing(api, "decision").map(r => effective(this.app, r)) : []; } catch (e) { report(this.feedback, errorMessage(e), "error"); }
    const older = olderDecisions(api), docs = decisionDocuments(this.plugin);
    Object.assign(this, { api, reviews: reviewsByDecision(this.app), members: membersKey(api) });
    this.documents = new Map(records.map(r => [r.id, docs.of(r, this.reviews?.get(r.id))]));
    this.votes = new Map(records.filter(r => !r.archived).map(r => [r.id, voteState(api, r)]));
    this.countEl.textContent = api ? t("{count} decisions", { count: records.length }) : "";
    const empty = !api ? t("Enable Orbit Identity with API v1, then refresh this decision.") : !records.length && !older ? t("No decisions yet. Type /decision in a note to start one.") : "";
    this.emptyEl.textContent = empty;
    this.emptyEl.hidden = !empty;
    const sorted = empty ? { active: [], closed: [], archived: [] } : sortedGroups(records, this.votes);
    for (const g of this.groups) {
      g.records = sorted[g.key];
      g.count.textContent = String(g.records.length);
      g.details.hidden = Boolean(empty) || (g.key === "archived" && !g.records.length);
      g.drawn = false;
      if (g.details.open && !g.details.hidden) this.drawGroup(g);
    }
    this.olderButton.hidden = !older;
    if (older) setLabel(this.olderButton, t("Show {count} older decisions", { count: older }));
    clearTimeout(this.deadlineTimer);
    if (!empty) {
      const now = Date.now(), soonest = Math.min(...[...this.votes.values()].map(v => nextDeadlineDelay(v, now)).filter(Number.isFinite));
      if (Number.isFinite(soonest)) this.deadlineTimer = setTimeout(() => this.renderList(), soonest);
    }
  }

  drawGroup(g) { if (!g.drawn) { g.drawn = true; g.emptyLine.hidden = g.records.length > 0 || !g.emptyLine.textContent; void g.rows.set(g.records); } }

  rowSig(r) {
    const v = this.votes.get(r.id), rev = this.reviews?.get(r.id);
    return JSON.stringify([r.heads, hasConflicts(r), r.archived ? [r.archived.at || "", r.archived.derived || ""] : null,
      v ? [v.phase, v.deadline, Boolean(v.counting), v.waiting || "", v.outcome || "", v.extensions || 0, v.unanswered || "", Boolean(v.result?.other), Boolean(v.result?.empty)] : null,
      rev ? [rev.state, rev.round] : null, documentStateKey(this.documents?.get(r.id)), this.members, language()]);
  }

  createRow(list, record) {
    const row = kit.row(list, { onOpen: () => this.openRecord(record.id) });
    row.classList.add("orbit-decisions-row");
    row.dataset.decision = record.id;
    return this.fillRow(row, record);
  }

  fillRow(row, record) {
    const api = this.api, values = record.values || {}, vote = this.votes.get(record.id) ?? voteState(api, record);
    const state = record.archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    const note = record.archived ? null : stateNote(vote, api, record), review = this.reviews?.get(record.id) || null;
    clearMarkdown(this.markdownOwner, row);
    row.replaceChildren();
    row.dataset.state = state.state;
    chip(kit.cell(row, "mod-chips"), t(state.label), state.tone);
    const title = kit.cell(row, "mod-title orbit-decisions-row-title");
    title.setAttribute("inert", "");
    renderMarkdown(this.markdownOwner, title, values.title || t("Conflicted decision"), this.app);
    const marks = kit.cell(row, "mod-chips");
    if (note) chip(marks, note.text, note.tone);
    if (review) chip(marks, t("Page review"), "cyan", "orbit-decisions-review-chip");
    documentStateChip(marks, this.documents?.get(record.id), { size: "m" });
    const prio = priorityOf(values);
    if (prio !== "none" && state.state !== "closed") chip(marks, t(PRIORITY_LABELS[prio]), PRIORITY_TONES[prio], "orbit-decisions-priority");
    const people = kit.cell(row, "mod-icon orbit-decisions-people"), logins = [...new Set([values.owner, ...(values.eligible || [])].filter(Boolean))];
    for (const login of logins.slice(0, 3)) api?.renderPerson?.(people, login);
    if (logins.length > 3) el(people, "span", "od-sub", `+${logins.length - 3}`);
    const actions = kit.cell(row, "mod-actions");
    iconButton(actions, "git-graph", review ? "Review trajectory" : "Change history", () => this.plugin.guard(async () => {
      this.close();
      if (review) return openTrajectory(this.app, review.path);
      this.plugin.track?.(await openDecisionHistory(this.app, record.id));
    }, this.feedback));
    iconButton(actions, "message-square", "Discussion", () => this.openRecord(record.id, { discussion: true }));
    iconButton(actions, "copy", "Copy reference", () => this.plugin.guard(async () => { await this.plugin.copy(decisionBlock(record.id)); report(this.feedback, t("Copied decision reference.")); }, this.feedback));
    return row;
  }

  openRecord(id, options) { return this.plugin.guard(() => { this.close(); this.plugin.openDecision(id, options); }, this.feedback); }

  loadOlder() {
    const api = this.api;
    return this.plugin.guard(() => busy(this.olderButton, async () => {
      if (typeof api?.thaw !== "function") throw new Error("Update Orbit Identity to load older decisions.");
      try { await api.thaw({ kind: "decision" }); } finally { this.renderList(); }
    }), this.feedback);
  }

  onClose() {
    clearTimeout(this.deadlineTimer);
    clearReports(this.contentEl);
    for (const ref of this.refs || []) this.app.workspace?.offref?.(ref);
    this.refs = [];
    this.renderSoon?.cancel();
    this.nav?.dispose();
    for (const g of this.groups || []) g.rows.dispose();
    this.markdownOwner?.unload();
    this.listEl = null;
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

class ApplyOutcomeModal extends Modal {
  constructor(plugin, id) { super(plugin.app); this.plugin = plugin; this.id = id; }

  onOpen() {
    openHero(this, ["mod-narrow"], "Apply the outcome to the task");
    this.markdownOwner = new Component();
    this.markdownOwner.load();
    const api = provider(this.app), decision = api?.get("decision", this.id), task = api?.get("task", decision?.values.taskId);
    if (!decision || !task) { el(this.contentEl, "p", "od-note", t("Linked task unavailable; refresh before applying anything.")); return; }
    const result = voteState(api, decision)?.outcome || decision.values.outcome || "";
    const selected = decision.values.options?.find(o => o.id === result)?.label || t(result === "other" ? "Other" : "Unavailable outcome");
    renderOutcomeCard(this.markdownOwner, el(this.contentEl, "div", "od-out od-box"), decision, { app: this.app, selected, explained: outcomeRationale(decision), api });
    const section = el(this.contentEl, "section", "od-col od-mt");
    el(section, "h3", "orbit-ui-modal-section-title", t("Task"));
    el(section, "p", "od-rl", task.values.title);
    const status = field(section, "New status", undefined, "select", { data: { field: "status" } });
    for (const [k, label] of Object.entries(STATUS_LABELS)) option(status, k, t(label));
    status.value = task.values.status;
    const change = el(section, "p", "od-chg od-box od-note", "");
    el(section, "p", "orbit-ui-field-help", t("Voting and quorum never move work automatically. The change and its history are shared with the team."));
    const feedback = feedbackLine(this.contentEl), footer = el(this.contentEl, "footer", "orbit-ui-modal-footer");
    el(footer, "span", "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    const confirm = kitButton(footer, "Update the task", () => this.plugin.guard(() => busy(confirm, async () => {
      if (status.value === task.values.status) throw new Error("Choose a different status, or cancel without changing the task.");
      await this.plugin.request({ operation: "decision.apply", id: this.id, confirmed: true, patch: { status: status.value }, expectedHeads: decision.heads, expectedTaskHeads: task.heads });
      this.close();
    }), feedback), { mods: ["primary"], actionName: "apply" });
    const describe = () => {
      const same = status.value === task.values.status;
      change.textContent = same ? t("Choose the task's new status.") : t("Status: {from} → {to}", { from: t(STATUS_LABELS[task.values.status] || task.values.status), to: t(STATUS_LABELS[status.value]) });
      change.classList.toggle("is-change", !same);
      confirm.disabled = same;
    };
    status.addEventListener("change", describe);
    describe();
  }

  onClose() {
    clearReports(this.contentEl);
    this.markdownOwner?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

class CreateDecisionModal extends Modal {
  constructor(plugin, source, actor, defaults = {}) { super(plugin.app); Object.assign(this, { plugin, source, actor, defaults }); }

  onOpen() {
    this.opened = true;
    const d = this.defaults, hero = openHero(this, ["orbit-decisions-create-modal"], d.taskId ? "Propose a decision" : "New decision");
    const where = this.source?.path ? t(this.source.replace ? "Replaces the selected list in {path}" : "Inserted into {path}", { path: this.source.path.replace(/\.md$/i, "") })
      : d.taskId ? t("Linked to the task “{title}”", { title: d.title || t("Untitled task") }) : "";
    if (where) el(hero, "p", "orbit-ui-meta", where);
    if (d.note) element(hero, "div", d.note, "orbit-ui-banner", { data: { tone: "warning" } });
    const form = this.form = el(this.contentEl, "form", "orbit-decisions-form od-col od-lg", undefined, { on: { submit: e => { e.preventDefault(); this.submit(true); } } });
    this.titleInput = el(form, "input", "od-tin", undefined, {
      type: "text", placeholder: t("What needs to be decided?"), value: d.title || "", "aria-label": t("Question"), data: { field: "title" },
      on: { keydown: e => { if (e.key === "Enter" && !e.isComposing && !(e.metaKey || e.ctrlKey)) { e.preventDefault(); this.rows[0]?.focus(); } } },
    });
    this.presetInput = { value: "yesno" };
    const ed = this.optionEditor = buildOptionEditor(form, {
      presets: [["yesno", "Yes / No"], ["abcd", "A / B / C / D"]],
      onPreset: name => { this.presetInput.value = name; ed.setRows(PRESETS[name].labels.map(s => t(s))); this.rows[0]?.focus(); },
      onInput: () => { this.presetInput.value = "custom"; }, onSync: () => { this.rows = ed.rows.map(e => e.input); },
    });
    this.optionsInput = { get value() { return ed.rows.map(e => e.input.value).join("\n"); }, set value(text) { ed.setRows(String(text).split(/\r?\n/)); } };
    if (d.options?.length) { this.presetInput.value = "custom"; ed.setRows(d.options.map(String)); } else ed.setRows(PRESETS.yesno.labels.map(s => t(s)));
    const adv = this.advanced = advancedSection(form, "More settings");
    adv.open = Boolean(d.expand);
    this.summaryEl = el(adv.querySelector(".orbit-ui-section-header") || adv, "span", "od-sum od-sub od-trim", "");
    const summarize = () => this.summarize(), grid = el(adv, "div", "orbit-ui-form-grid");
    const rules = buildRuleFields(grid, {
      app: this.app, mode: d.mode, closesAt: d.closesAt, deadlineHelp: "Optional. Reopening never extends it.",
      quorum: d.quorum, eligible: d.eligible || [], onChange: summarize, onMode: () => ed.sync(this.modeInput.value === "multiple"),
    });
    Object.assign(this, { modeInput: rules.modeInput, deadlineInput: rules.deadlineInput, deadlineTime: rules.timeInput, quorumInput: rules.quorumInput, voterState: rules.state });
    const addSelect = (label, name, entries, val) => {
      const sel = field(grid, label, undefined, "select", { data: { field: name }, on: { change: summarize } });
      for (const [k, text] of entries) option(sel, k, t(text));
      sel.value = val;
      return sel;
    };
    this.priorityInput = addSelect("Priority", "priority", PRIORITY_ORDER.map(p => [p, PRIORITY_LABELS[p]]), d.priority || "none");
    this.taskInput = { value: d.taskId || "" };
    const taskBox = this.taskBox = fieldBlock(grid, "Linked task", w => el(w, "div", "orbit-decisions-task-picker od-flex", undefined, { data: { field: "task" } }), "Linking does not change the task.");
    const renderTask = () => taskChooser(this.app, taskBox, { taskId: this.taskInput.value, choose: id => { this.taskInput.value = id; renderTask(); summarize(); } });
    renderTask();
    this.permissionInput = addSelect("Permission", "permission", Object.entries(PERMISSION_LABELS), d.permission || "team");
    this.otherInput = checkbox(adv, "Allow Other with a written answer", d.allowOther !== false, { data: { field: "other" }, on: { change: () => { ed.sync(this.modeInput.value === "multiple"); summarize(); } } });
    this.editorOwner = new Component();
    this.editorOwner.load();
    this.rationaleInput = fieldBlock(adv, "Context", w => mountMarkdownEditor(this.app, this.editorOwner, w, {
      field: "context", placeholder: "Why this decision, and what each option means",
      sourcePath: () => this.source?.path || "", onChange: summarize, onSubmit: () => this.submit(true), onEscape: () => this.close(),
    }), "Optional. Background that helps people vote; Markdown is supported.");
    this.rationaleInput.value = d.context || "";
    const showContext = () => { if (adv.open) this.rationaleInput.materialize(); };
    adv.addEventListener("toggle", showContext);
    showContext();
    el(adv, "p", "orbit-ui-field-help", t(teamOf(provider(this.app)).decisionFormat >= 2 ? "You can change the question, options and voting rules later; voters are then asked to check their vote."
      : "The question, options and voting rules cannot change after creation."));
    this.feedback = feedbackLine(form);
    const footer = el(form, "footer", "orbit-ui-modal-footer");
    this.createButton = kitButton(footer, "Save as draft", () => this.submit(false), { actionName: "save-draft" });
    el(footer, "span", "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.openButton = kitButton(footer, "Start voting", null, { mods: ["primary"], actionName: "start-voting" });
    this.openButton.type = "submit";
    this.scope?.register?.(["Mod"], "Enter", () => { this.submit(true); return false; });
    this.summarize();
    this.titleInput.focus();
  }

  get eligible() { return this.voterState ? this.voterState.eligible : (this._eligible ||= []); }
  set eligible(v) { if (this.voterState) this.voterState.eligible = v; else this._eligible = v; }

  summarize() {
    if (!this.summaryEl) return;
    let dl = "";
    try { if (this.deadlineInput?.value) dl = t("Closes {date}", { date: dateLabel(deadlineIso(this.deadlineInput.value, this.deadlineTime?.value)) }); } catch {}
    const p = this.priorityInput?.value, perm = this.permissionInput?.value, q = this.quorumInput?.value.trim();
    const parts = [
      this.modeInput?.value === "multiple" && t("Multiple choices"), dl,
      this.eligible?.length && t("{count} can vote", { count: this.eligible.length }),
      p && p !== "none" && t(PRIORITY_LABELS[p]),
      this.quorumInput && q !== "1" && t("Quorum: {count}", { count: q || "0" }),
      this.taskInput?.value && t("Linked task"),
      perm && perm !== "team" && t(PERMISSION_LABELS[perm] || perm),
      this.otherInput && !this.otherInput.checked && t("No Other"),
      this.rationaleInput?.value?.trim() && t("Context"),
    ].filter(Boolean);
    this.summaryEl.textContent = parts.join(" · ");
    this.summaryEl.hidden = !parts.length;
  }

  definition() {
    return decisionDefinition({
      title: this.titleInput.value, labels: this.optionsInput.value.split(/\r?\n/), preset: this.presetInput?.value,
      mode: this.modeInput.value, allowOther: this.otherInput.checked, eligible: this.eligible, quorum: this.quorumInput.value,
      deadline: this.deadlineInput.value, time: this.deadlineTime?.value, open: Boolean(this.openNow),
      priority: this.priorityInput?.value ?? "none", permission: this.permissionInput?.value ?? "team",
      rationale: this.rationaleInput?.value?.trim?.() || "", taskId: this.taskInput.value,
    }, { api: provider(this.plugin?.app || {}) });
  }

  submit(open) {
    if (this.busy || this.createdId) return;
    this.openNow = open;
    void this.plugin.guard(() => busy(open ? this.openButton : this.createButton, () => this.create(), { onSlow: () => report(this.feedback, t("Still saving…"), "info") }), this.feedback);
  }

  async create() {
    if (this.busy || this.createdId) return;
    const def = this.definition();
    this.source?.assertCurrent();
    this.busy = true;
    try {
      const api = requireIdentity(this.app, this.actor);
      if (!this.opened || !this.plugin.active) return;
      this.source?.assertCurrent();
      checkTask(api, def.taskId);
      const id = newId();
      await queued(this.plugin, () => api.mutate("decision", id, def));
      this.createdId = id;
      if (!this.opened || !this.plugin.active) {
        require("../../orbit-core/ui/overlay").toast(this.contentEl, {
          text: t("Decision saved. The dialog closed, so no block was inserted. Find it under Browse decisions; do not create a duplicate."),
          tone: "warning", timeoutMs: LONG_TOAST_MS, owner: this.plugin,
        });
        return;
      }
      if (!this.source) {
        try { await this.plugin.saveReference(id); this.close(); this.plugin.openDecision(id); } catch (err) { this.showCreatedReference(id, err); }
        return;
      }
      try { const p = insertBlock(this.source, id); this.close(); if (this.source.replace) this.plugin.offerStartUndo?.(id, p); } catch (err) { this.showCreatedReference(id, err); }
    } finally { this.busy = false; }
  }

  showCreatedReference(id, error) {
    this.contentEl.replaceChildren();
    openHero(this, ["orbit-decisions-create-modal"], "Decision created");
    element(this.contentEl, "p", t("Decision created successfully. {message} Copy this reference into the intended note; do not create a duplicate.", { message: errorMessage(error) }), "orbit-ui-banner", { data: { tone: "warning" } });
    const feedback = feedbackLine(this.contentEl), adv = advancedSection(this.contentEl, "Reference");
    field(adv, "Created decision reference", "Only the reference belongs in Markdown. The immutable definition is already in the journal.", "textarea", { rows: 4, readOnly: true, value: decisionBlock(id), data: { field: "reference" } });
    const footer = el(this.contentEl, "footer", "orbit-ui-modal-footer");
    kitButton(footer, "Open decision", () => this.plugin.guard(() => { this.close(); this.plugin.openDecision(id); }, feedback));
    el(footer, "span", "orbit-ui-spacer");
    kitButton(footer, "Close", () => this.close(), { mods: ["quiet"] });
    kitButton(footer, "Copy block", () => this.plugin.guard(async () => {
      try { await this.plugin.copy(decisionBlock(id)); } catch (err) { adv.open = true; throw err; }
      report(feedback, t("Copied decision reference."));
    }, feedback), { icon: "copy", mods: ["primary"] }).focus();
  }

  onClose() {
    const restore = !this.createdId && this.source?.editor ? this.source.editor : null;
    this.opened = false;
    clearReports(this.contentEl);
    this.editorOwner?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
    try { restore?.focus?.(); } catch {}
  }
}

class CreatedModal extends Modal {
  constructor(plugin, id, error) {
    super(plugin.app);
    Object.assign(this, { plugin, id, error });
  }

  onOpen() {
    this.opened = true;
    CreateDecisionModal.prototype.showCreatedReference.call(this, this.id, this.error);
  }

  onClose() {
    this.opened = false;
    clearReports(this.contentEl);
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

module.exports = { OpenDecisionModal, ApplyOutcomeModal, CreateDecisionModal, CreatedModal, decisionDefinition };
