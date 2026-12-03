"use strict";

const { Modal, Component } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { newId } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { openTrajectory, openDecisionHistory, reviewsByDecision, journalListing } = require("../../orbit-core/collab/trajectory");
const kit = require("../../orbit-core/collab/ui-kit");
const { dateField } = require("../../orbit-core/ui/date-picker");
const { outcomeRationale, GRACE_MS } = require("./results");
const { localDate } = require("./quick");
const { LONG_TOAST_MS, element, kitButton, setLabel, chip, field, advancedSection, option, checkbox, liveField, lazyField, fieldBlock, iconButton, feedbackLine, report, person, membersKey, busy, clearMarkdown, renderMarkdown } = require("./ui");
const { errorMessage } = require("./errors");
const { PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PRIORITY_RANK, STATUS_LABELS, PERMISSION_LABELS, priorityOf, hasConflicts, teamOf, checkQuorum, deadlineIso, localTime, dateLabel, voteState, stateLabel, stateNote, olderDecisions, effective } = require("./vote-view");
const { queued, provider, canPickMembers, requireIdentity } = require("./providers");
const { taskChooser, checkTask } = require("./tasks");
const { referenceId, decisionBlock, insertBlock } = require("./blocks");
const { decisionDocuments } = require("./decision-documents");
const { documentStateChip, documentStateKey } = require("../../orbit-core/collab/document-state");

const PRESETS = {
  yesno: { labels: ["Yes", "No"], ids: ["yes", "no"] },
  abcd: { labels: ["A", "B", "C", "D"], ids: ["a", "b", "c", "d"] },
  custom: { labels: ["First option", "Second option"] },
};

function decisionDefinition({ title = "", labels = [], preset = "", mode = "single", allowOther = true, eligible = [], quorum = "1", deadline = "", time = "", open = false,
  priority = "none", permission = "team", rationale = "", taskId = "" } = {}, { api = null, now = Date.now() } = {}) {
  const options = labels.map(label => String(label).trim()).filter(Boolean);
  if (options.length < 2 || options.length > 20) throw new Error("A decision needs 2–20 option labels.");
  if (new Set(options.map(label => label.toLocaleLowerCase())).size !== options.length) throw new Error("Each option needs its own wording.");
  const shape = PRESETS[preset] || PRESETS.custom;
  const presetIds = shape.ids && options.length === shape.ids.length && shape.labels.every((base, index) => options[index] === base || options[index] === t(base)) ? shape.ids : null;
  const question = String(title).trim();
  if (!question) throw new Error("Enter a decision title.");
  const voters = [...new Set(eligible)];
  if (voters.some(login => !validLogin(login))) throw new Error("Use valid GitHub logins for eligibility, not names or email addresses.");
  const minimum = Number(quorum);
  if (!String(quorum).trim() || !Number.isSafeInteger(minimum) || minimum < 0) throw new Error("Quorum must be a nonnegative whole number.");
  checkQuorum(api, minimum, voters);
  const closesAt = deadlineIso(deadline, time);
  const status = open ? "open" : "draft";
  if (status === "open" && closesAt && Date.parse(closesAt) <= now) throw new Error("Choose a deadline in the future.");
  return {
    title: question, options: options.map((label, index) => ({ id: presetIds?.[index] || `option-${index + 1}`, label })), mode, allowOther,
    eligible: voters, quorum: minimum, closesAt, priority, permission, status, outcome: "", rationale, taskId,
  };
}

const DECISION_GROUPS = Object.freeze([
  Object.freeze({ key: "active", label: "Active decisions", empty: "No active decisions.", open: true }),
  Object.freeze({ key: "closed", label: "Closed", empty: "No closed decisions yet.", open: false }),
  Object.freeze({ key: "archived", label: "Archived", empty: "", open: false }),
]);
const BROWSE_EVENTS = Object.freeze(["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-identity:lifecycle", "orbit-references:changed", "orbit-reviews:changed"]);
const BROWSE_PEOPLE_SHOWN = 3;
const MAX_TIMER_MS = 2147483647;
const DEADLINE_SETTLE_MS = 25;

function sortedGroups(records, votes) {
  const live = records.filter(record => !record.archived), archived = records.filter(record => record.archived);
  const ended = record => ["ended", "closed"].includes(votes.get(record.id)?.phase) && !hasConflicts(record);
  const time = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? at : 0; };
  const changedAt = record => Math.max(0, ...(Array.isArray(record.history) ? record.history : []).map(event => time(event?.at)));
  const endedAt = record => {
    const closes = (Array.isArray(record.history) ? record.history : []).filter(event => event?.patch && Object.hasOwn(event.patch, "status")).map(event => time(event.at));
    if (record.values?.status === "closed" && closes.length) return Math.max(...closes);
    return time(votes.get(record.id)?.deadline) || changedAt(record);
  };
  const archivedAt = record => time(record.archived?.at) || changedAt(record);
  const byTitle = (left, right) => String(left.values?.title || "").localeCompare(String(right.values?.title || ""));
  return {
    active: live.filter(record => !ended(record)).sort((left, right) => PRIORITY_RANK[priorityOf(left.values)] - PRIORITY_RANK[priorityOf(right.values)] || changedAt(right) - changedAt(left) || byTitle(left, right)),
    closed: live.filter(ended).sort((left, right) => endedAt(right) - endedAt(left) || byTitle(left, right)),
    archived: archived.sort((left, right) => archivedAt(right) - archivedAt(left) || byTitle(left, right)),
  };
}

class OpenDecisionModal extends Modal {
  constructor(plugin, initial = "") {
    super(plugin.app);
    this.plugin = plugin;
    this.initial = initial;
  }

  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-list-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Decisions"), "orbit-decisions-dialog-title");
    this.countEl = element(hero, "p", "", "orbit-ui-meta");
    this.markdownOwner = new Component();
    this.markdownOwner.load();
    this.feedback = feedbackLine(this.contentEl);
    this.listEl = element(this.contentEl, "div", undefined, "orbit-decisions-list");
    this.emptyEl = element(this.listEl, "p", "", "orbit-decisions-empty");
    this.emptyEl.hidden = true;
    this.votes = new Map();
    this.groups = DECISION_GROUPS.map(group => this.buildGroup(group));
    this.olderButton = kitButton(this.listEl, "", () => this.loadOlder(), { icon: "history", mods: ["quiet"] });
    this.olderButton.classList.add("orbit-decisions-older");
    this.olderButton.dataset.action = "load-older";
    this.olderButton.hidden = true;
    this.nav = require("../../orbit-core/ui/row-nav").rowNav(this.listEl, { rowSelector: ".orbit-decisions-row" });
    const advanced = advancedSection(this.contentEl, "Open by reference");
    advanced.open = Boolean(this.initial);
    const input = field(advanced, "Decision ID or reference", "Paste a UUID, the JSON reference, or a complete orbit-decision fence.", "textarea");
    input.rows = 3; input.dataset.field = "reference";
    input.value = this.initial;
    kitButton(advanced, "Open decision", () => this.plugin.guard(() => {
      const id = referenceId(input.value);
      this.close();
      this.plugin.openDecision(id);
    }, this.feedback), { mods: ["small"] });
    this.renderSoon = frameBatched(() => this.renderList(), () => this.contentEl?.ownerDocument?.defaultView);
    this.refs = BROWSE_EVENTS.map(name => this.app.workspace?.on?.(name, this.renderSoon)).filter(Boolean);
    this.renderList();
    if (this.initial) input.focus();
  }

  buildGroup({ key, label, empty, open }) {
    const state = this.plugin.listState ||= new Map();
    const details = element(this.listEl, "details", undefined, "orbit-ui-section orbit-decisions-group");
    details.dataset.group = key;
    details.open = state.has(key) ? state.get(key) : open;
    const summary = element(details, "summary", undefined, "orbit-ui-section-header");
    element(summary, "span", t(label), "orbit-ui-section-title");
    const count = element(summary, "span", "0", "orbit-ui-count");
    const list = kit.rows(details);
    list.classList.add("orbit-decisions-rows");
    const emptyLine = element(details, "p", empty ? t(empty) : "", "orbit-decisions-empty");
    emptyLine.hidden = true;
    const rows = require("../../orbit-core/ui/keyed-list").keyedList(list, {
      key: record => record.id,
      sig: record => this.rowSig(record),
      create: record => this.createRow(list, record),
      update: (row, record) => this.fillRow(row, record),
      discard: row => clearMarkdown(this.markdownOwner, row),
    });
    const group = { key, details, count, emptyLine, rows, records: [], drawn: false };
    details.addEventListener("toggle", () => {
      state.set(key, details.open);
      if (details.open) this.drawGroup(group);
    });
    return group;
  }

  renderList() {
    if (!this.listEl) return;
    const api = provider(this.app);
    let records = [];
    try { records = api ? journalListing(api, "decision").map(record => effective(this.app, record)) : []; } catch (error) { report(this.feedback, errorMessage(error), "error"); }
    const older = olderDecisions(api);
    this.api = api;
    this.reviews = reviewsByDecision(this.app);
    const documents = decisionDocuments(this.plugin);
    this.documents = new Map(records.map(record => [record.id, documents.of(record, this.reviews?.get(record.id))]));
    this.members = membersKey(api);
    this.votes = new Map(records.filter(record => !record.archived).map(record => [record.id, voteState(api, record)]));
    this.countEl.textContent = api ? t("{count} decisions", { count: records.length }) : "";
    const empty = !api ? t("Enable Orbit Identity with API v1, then refresh this decision.") : !records.length && !older ? t("No decisions yet. Type /decision in a note to start one.") : "";
    this.emptyEl.textContent = empty;
    this.emptyEl.hidden = !empty;
    const sorted = empty ? { active: [], closed: [], archived: [] } : sortedGroups(records, this.votes);
    for (const group of this.groups) {
      group.records = sorted[group.key];
      group.count.textContent = String(group.records.length);
      group.details.hidden = Boolean(empty) || (group.key === "archived" && !group.records.length);
      group.drawn = false;
      if (group.details.open && !group.details.hidden) this.drawGroup(group);
    }
    this.olderButton.hidden = !older;
    if (older) setLabel(this.olderButton, t("Show {count} older decisions", { count: older }));
    this.scheduleDeadline(empty ? null : this.votes);
  }

  drawGroup(group) {
    if (group.drawn) return;
    group.drawn = true;
    group.emptyLine.hidden = group.records.length > 0 || !group.emptyLine.textContent;
    void group.rows.set(group.records);
  }

  rowSig(record) {
    const vote = this.votes.get(record.id), review = this.reviews?.get(record.id);
    return JSON.stringify([record.heads, hasConflicts(record), record.archived ? [record.archived.at || "", record.archived.derived || ""] : null,
      vote ? [vote.phase, vote.deadline, Boolean(vote.counting), vote.waiting || "", vote.outcome || "", vote.extensions || 0, vote.unanswered || "", Boolean(vote.result?.other), Boolean(vote.result?.empty)] : null,
      review ? [review.state, review.round] : null, documentStateKey(this.documents?.get(record.id)), this.members, language()]);
  }

  createRow(list, record) {
    const row = kit.row(list, { onOpen: () => this.openRecord(record.id) });
    row.classList.add("orbit-decisions-row");
    row.dataset.decision = record.id;
    this.fillRow(row, record);
    return row;
  }

  fillRow(row, record) {
    const api = this.api, values = record.values || {};
    const vote = this.votes.get(record.id) ?? voteState(api, record);
    const state = record.archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    const note = record.archived ? null : stateNote(vote, api, record);
    const review = this.reviews?.get(record.id) || null;
    clearMarkdown(this.markdownOwner, row);
    row.replaceChildren();
    row.dataset.state = state.state;
    chip(kit.cell(row, "mod-chips orbit-decisions-row-status"), t(state.label), state.tone, "orbit-decisions-status");
    const title = kit.cell(row, "mod-title orbit-decisions-row-title");
    title.setAttribute("inert", "");
    renderMarkdown(this.markdownOwner, title, values.title || t("Conflicted decision"), this.app);
    const marks = kit.cell(row, "mod-chips orbit-decisions-row-marks");
    if (note) chip(marks, note.text, note.tone, "orbit-decisions-state-note");
    if (review) chip(marks, t("Page review"), "cyan", "orbit-decisions-review-chip");
    documentStateChip(marks, this.documents?.get(record.id), { size: "m" });
    const priority = priorityOf(values);
    if (priority !== "none" && state.state !== "closed") chip(marks, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority], "orbit-decisions-priority");
    const people = kit.cell(row, "mod-icon orbit-decisions-people");
    const logins = [...new Set([values.owner, ...(values.eligible || [])].filter(Boolean))];
    for (const login of logins.slice(0, BROWSE_PEOPLE_SHOWN)) api?.renderPerson?.(people, login);
    if (logins.length > BROWSE_PEOPLE_SHOWN) element(people, "span", `+${logins.length - BROWSE_PEOPLE_SHOWN}`, "orbit-decisions-more");
    const actions = kit.cell(row, "mod-actions orbit-decisions-row-actions");
    if (review) iconButton(actions, "git-graph", "Review trajectory", () => this.plugin.guard(() => { this.close(); return openTrajectory(this.app, review.path); }, this.feedback));
    else iconButton(actions, "git-graph", "Change history", () => this.plugin.guard(async () => { this.close(); this.plugin.track?.(await openDecisionHistory(this.app, record.id)); }, this.feedback));
    iconButton(actions, "message-square", "Discussion", () => this.openRecord(record.id, { discussion: true }));
    iconButton(actions, "copy", "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(record.id));
      report(this.feedback, t("Copied decision reference."));
    }, this.feedback));
    return row;
  }

  openRecord(id, options) {
    return this.plugin.guard(() => { this.close(); this.plugin.openDecision(id, options); }, this.feedback);
  }

  loadOlder() {
    const api = this.api;
    return this.plugin.guard(() => busy(this.olderButton, async () => {
      if (typeof api?.thaw !== "function") throw new Error("Update Orbit Identity to load older decisions.");
      try { await api.thaw({ kind: "decision" }); } finally { this.renderList(); }
    }), this.feedback);
  }

  scheduleDeadline(votes) {
    clearTimeout(this.deadlineTimer);
    if (!votes) return;
    let soonest = Infinity;
    const now = Date.now();
    for (const vote of votes.values()) {
      if (!vote || !["voting", "ended"].includes(vote.phase) || !vote.deadline) continue;
      const at = Date.parse(vote.deadline);
      if (!Number.isFinite(at)) continue;
      const target = at > now ? at : at + GRACE_MS > now ? at + GRACE_MS : NaN;
      if (Number.isFinite(target) && target - now < soonest) soonest = target - now;
    }
    if (Number.isFinite(soonest) && soonest >= 0) {
      this.deadlineTimer = setTimeout(() => this.renderList(), Math.min(soonest + DEADLINE_SETTLE_MS, MAX_TIMER_MS));
    }
  }

  onClose() {
    clearTimeout(this.deadlineTimer);
    for (const ref of this.refs || []) this.app.workspace?.offref?.(ref);
    this.refs = [];
    this.renderSoon?.cancel();
    this.nav?.dispose();
    for (const group of this.groups || []) group.rows.dispose();
    this.markdownOwner?.unload();
    this.listEl = null;
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

class ApplyOutcomeModal extends Modal {
  constructor(plugin, id) { super(plugin.app); this.plugin = plugin; this.id = id; }
  onOpen() {
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "mod-narrow", "orbit-decisions-modal", "orbit-decisions-apply-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    this.markdownOwner = new Component(); this.markdownOwner.load();
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Apply the outcome to the task"), "orbit-decisions-dialog-title");
    const api = provider(this.app), decision = api?.get("decision", this.id), task = api?.get("task", decision?.values.taskId);
    if (!decision || !task) { element(this.contentEl, "p", t("Linked task unavailable; refresh before applying anything."), "orbit-decisions-empty"); return; }
    const result = voteState(api, decision)?.outcome || decision.values.outcome || "";
    const card = element(this.contentEl, "div", undefined, "orbit-decisions-outcome");
    const head = element(card, "div", undefined, "orbit-decisions-outcome-head");
    element(head, "strong", t("Outcome"));
    const outcome = decision.values.options?.find(option => option.id === result)?.label || t(result === "other" ? "Other" : "Unavailable outcome");
    renderMarkdown(this.markdownOwner, element(card, "div", undefined, "orbit-decisions-outcome-label"), outcome, this.app);
    if (outcomeRationale(decision)) renderMarkdown(this.markdownOwner, element(card, "div", undefined, "orbit-decisions-outcome-rationale"), decision.values.rationale, this.app);
    const section = element(this.contentEl, "section", undefined, "orbit-decisions-apply");
    element(section, "h3", t("Task"), "orbit-ui-modal-section-title");
    element(section, "p", task.values.title, "orbit-decisions-apply-task");
    const status = field(section, "New status", undefined, "select");
    for (const value of Object.keys(STATUS_LABELS)) option(status, value, t(STATUS_LABELS[value]));
    status.value = task.values.status; status.dataset.field = "status";
    const change = element(section, "p", "", "orbit-decisions-change");
    element(section, "p", t("Voting and quorum never move work automatically. The change and its history are shared with the team."), "orbit-ui-field-help");
    const feedback = feedbackLine(this.contentEl);
    const footer = element(this.contentEl, "footer", undefined, "orbit-ui-modal-footer");
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    const confirm = kitButton(footer, "Update the task", () => this.plugin.guard(() => busy(confirm, async () => {
      if (status.value === task.values.status) throw new Error("Choose a different status, or cancel without changing the task.");
      await this.plugin.request({ operation: "decision.apply", id: this.id, confirmed: true, patch: { status: status.value }, expectedHeads: decision.heads, expectedTaskHeads: task.heads });
      this.close();
    }), feedback), { mods: ["primary"] });
    confirm.dataset.action = "apply";
    const describe = () => {
      const same = status.value === task.values.status;
      change.textContent = same ? t("Choose the task's new status.") : t("Status: {from} → {to}", { from: t(STATUS_LABELS[task.values.status] || task.values.status), to: t(STATUS_LABELS[status.value]) });
      change.classList.toggle("is-change", !same);
      confirm.disabled = same;
    };
    status.addEventListener("change", describe);
    describe();
  }
  onClose() { this.markdownOwner?.unload(); this.plugin.modals.delete(this); this.contentEl.replaceChildren(); }
}

class CreateDecisionModal extends Modal {
  constructor(plugin, source, actor, defaults = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.source = source;
    this.actor = actor;
    this.defaults = defaults;
  }

  onOpen() {
    this.opened = true;
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-create-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    const defaults = this.defaults;
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t(defaults.taskId ? "Propose a decision" : "New decision"), "orbit-decisions-dialog-title");
    const where = this.source?.path ? t(this.source.replace ? "Replaces the selected list in {path}" : "Inserted into {path}", { path: this.source.path.replace(/\.md$/i, "") })
      : defaults.taskId ? t("Linked to the task “{title}”", { title: defaults.title || t("Untitled task") }) : "";
    if (where) element(hero, "p", where, "orbit-ui-meta");
    if (defaults.note) element(hero, "div", defaults.note, "orbit-ui-banner orbit-decisions-create-note").dataset.tone = "warning";
    const form = this.form = element(this.contentEl, "form", undefined, "orbit-decisions-form");
    this.titleInput = element(form, "input", undefined, "orbit-decisions-title-input");
    this.titleInput.type = "text";
    this.titleInput.setAttribute("aria-label", t("Question"));
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.value = defaults.title || "";
    this.titleInput.dataset.field = "title";
    this.titleInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && !(event.metaKey || event.ctrlKey)) { event.preventDefault(); this.rows[0]?.focus(); }
    });
    this.buildOptions(form);
    const advanced = this.advanced = advancedSection(form, "More settings");
    advanced.open = Boolean(defaults.expand);
    this.summaryEl = element(advanced.querySelector(".orbit-ui-section-header") || advanced, "span", "", "orbit-decisions-settings-summary");
    const summarize = () => this.summarize();
    const grid = element(advanced, "div", undefined, "orbit-ui-form-grid orbit-decisions-create-grid");
    this.modeInput = field(grid, "Voting mode", undefined, "select");
    option(this.modeInput, "single", t("Single choice"));
    option(this.modeInput, "multiple", t("Multiple choices"));
    this.modeInput.value = defaults.mode === "multiple" ? "multiple" : "single";
    this.modeInput.addEventListener("change", () => { this.markOptions(); summarize(); });
    const deadline = element(grid, "div", undefined, "orbit-ui-field orbit-decisions-field orbit-decisions-deadline-field");
    element(deadline, "span", t("Deadline"), "orbit-ui-field-label");
    const when = element(deadline, "div", undefined, "orbit-decisions-deadline-row");
    this.deadlineInput = dateField(when, { value: localDate(defaults.closesAt), placeholder: t("No deadline"), label: t("Deadline"),
      onChange: () => { this.deadlineTime.disabled = !this.deadlineInput.value; summarize(); } });
    this.deadlineTime = element(when, "input", undefined, "orbit-decisions-time-input");
    this.deadlineTime.type = "time";
    this.deadlineTime.value = localTime(defaults.closesAt) || "23:59";
    this.deadlineTime.setAttribute("aria-label", t("Time"));
    this.deadlineTime.disabled = !this.deadlineInput.value;
    element(deadline, "span", t("Optional. Reopening never extends it."), "orbit-ui-field-help");
    for (const [name, control] of [["mode", this.modeInput], ["deadline", this.deadlineInput], ["time", this.deadlineTime]]) control.dataset.field = name;
    this.priorityInput = field(grid, "Priority", undefined, "select");
    for (const priority of PRIORITY_ORDER) option(this.priorityInput, priority, t(PRIORITY_LABELS[priority]));
    this.priorityInput.value = defaults.priority || "none";
    this.priorityInput.addEventListener("change", summarize);
    this.quorumInput = field(grid, "Quorum", "Minimum counted voters before the vote can end. Zero means no minimum.");
    this.quorumInput.type = "number";
    this.quorumInput.min = "0";
    this.quorumInput.step = "1";
    this.quorumInput.value = String(Number.isSafeInteger(defaults.quorum) ? defaults.quorum : 1);
    this.quorumInput.addEventListener("input", summarize);
    this.taskInput = { value: defaults.taskId || "" };
    const taskBox = this.taskBox = fieldBlock(grid, "Linked task", wrap => element(wrap, "div", undefined, "orbit-decisions-task-picker"), "Linking does not change the task.");
    const renderTask = () => taskChooser(this.app, taskBox, { taskId: this.taskInput.value, choose: id => { this.taskInput.value = id; renderTask(); summarize(); } });
    renderTask();
    this.permissionInput = field(grid, "Permission", undefined, "select");
    for (const [permission, label] of Object.entries(PERMISSION_LABELS)) option(this.permissionInput, permission, t(label));
    this.permissionInput.value = defaults.permission || "team";
    this.permissionInput.addEventListener("change", summarize);
    this.eligible = [...(defaults.eligible || [])];
    const voters = element(grid, "div", undefined, "orbit-ui-field is-wide orbit-decisions-participants");
    element(voters, "span", t("Eligible voters"), "orbit-ui-field-label");
    const people = element(voters, "div", undefined, "orbit-decisions-voter-picker");
    const renderParticipants = () => {
      people.replaceChildren();
      const api = provider(this.app);
      const pick = () => api?.pickMembers?.(this.eligible, selected => { this.eligible = selected; renderParticipants(); summarize(); });
      for (const login of this.eligible) person(people, api, login);
      if (!this.eligible.length) element(people, "span", t("All identified members can vote"), "orbit-decisions-voter-hint");
      const button = kitButton(people, this.eligible.length ? "Change" : "Choose voters", pick, { icon: "users", mods: ["small"] });
      if (!canPickMembers(api)) {
        button.disabled = true;
        button.title = t("Enable Orbit Identity with API v1, then refresh this decision.");
      }
    };
    renderParticipants();
    this.otherInput = checkbox(advanced, "Allow Other with a written answer", defaults.allowOther !== false);
    this.otherInput.addEventListener("change", () => { this.markOptions(); summarize(); });
    for (const [name, control] of [["priority", this.priorityInput], ["quorum", this.quorumInput], ["task", taskBox], ["permission", this.permissionInput], ["voters", people], ["other", this.otherInput]]) control.dataset.field = name;
    this.editorOwner = new Component(); this.editorOwner.load();
    this.rationaleInput = fieldBlock(advanced, "Context", wrap => {
      const slot = element(wrap, "div", undefined, "orbit-decisions-editor-slot");
      return lazyField(value => {
        const editor = liveField(this.app, this.editorOwner, slot, { value, className: "orbit-decisions-create-context",
          sourcePath: () => this.source?.path || "", placeholder: t("Why this decision, and what each option means"), onChange: summarize, onSubmit: () => this.submit(true), onEscape: () => this.close() });
        editor.el.dataset.field = "context";
        return editor;
      });
    }, "Optional. Background that helps people vote; Markdown is supported.");
    this.rationaleInput.value = defaults.context || "";
    const showContext = () => { if (advanced.open) this.rationaleInput.materialize(); };
    advanced.addEventListener("toggle", showContext);
    showContext();
    element(advanced, "p", t(teamOf(provider(this.app)).decisionFormat >= 2 ? "You can change the question, options and voting rules later; voters are then asked to check their vote."
      : "The question, options and voting rules cannot change after creation."), "orbit-ui-field-help");
    this.feedback = feedbackLine(form);
    const footer = element(form, "footer", undefined, "orbit-ui-modal-footer");
    this.createButton = kitButton(footer, "Save as draft", () => this.submit(false));
    this.createButton.dataset.action = "save-draft";
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.openButton = kitButton(footer, "Start voting", null, { mods: ["primary"] });
    this.openButton.type = "submit";
    this.openButton.dataset.action = "start-voting";
    form.addEventListener("submit", (event) => { event.preventDefault(); this.submit(true); });
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.submit(true); return false; });
    this.summarize();
    this.titleInput.focus();
  }

  summarize() {
    if (!this.summaryEl) return;
    const parts = [];
    if (this.modeInput?.value === "multiple") parts.push(t("Multiple choices"));
    try { if (this.deadlineInput?.value) parts.push(t("Closes {date}", { date: dateLabel(deadlineIso(this.deadlineInput.value, this.deadlineTime?.value)) })); } catch {}
    if (this.eligible?.length) parts.push(t("{count} can vote", { count: this.eligible.length }));
    const priority = this.priorityInput?.value;
    if (priority && priority !== "none") parts.push(t(PRIORITY_LABELS[priority]));
    if (this.quorumInput && this.quorumInput.value.trim() !== "1") parts.push(t("Quorum: {count}", { count: this.quorumInput.value.trim() || "0" }));
    if (this.taskInput?.value) parts.push(t("Linked task"));
    if (this.permissionInput?.value && this.permissionInput.value !== "team") parts.push(t(PERMISSION_LABELS[this.permissionInput.value] || this.permissionInput.value));
    if (this.otherInput && !this.otherInput.checked) parts.push(t("No Other"));
    if (this.rationaleInput?.value?.trim()) parts.push(t("Context"));
    this.summaryEl.textContent = parts.join(" · ");
    this.summaryEl.hidden = !parts.length;
  }

  buildOptions(form) {
    const section = element(form, "div", undefined, "orbit-ui-field orbit-decisions-option-editor");
    const head = element(section, "div", undefined, "orbit-decisions-section-header");
    element(head, "span", t("Options"), "orbit-ui-field-label");
    element(head, "span", undefined, "orbit-ui-spacer");
    const presets = element(head, "div", undefined, "orbit-decisions-presets");
    this.optionList = element(section, "div", undefined, "orbit-decisions-option-rows");
    this.optionList.dataset.field = "options";
    this.addOptionButton = kitButton(section, "Add option", () => { this.presetInput.value = "custom"; this.addRow(""); this.rows.at(-1)?.focus(); }, { icon: "plus", mods: ["quiet", "small", "flush"] });
    this.rows = [];
    this.presetInput = { value: "yesno" };
    const self = this;
    this.optionsInput = {
      get value() { return self.rows.map(row => row.value).join("\n"); },
      set value(text) { self.setRows(String(text).split(/\r?\n/)); },
    };
    for (const [name, label] of [["yesno", "Yes / No"], ["abcd", "A / B / C / D"]]) {
      kitButton(presets, label, () => { this.presetInput.value = name; this.setRows(PRESETS[name].labels.map(text => t(text))); this.rows[0]?.focus(); }, { mods: ["quiet", "small"] });
    }
    if (this.defaults?.options?.length) { this.presetInput.value = "custom"; this.setRows(this.defaults.options.map(label => String(label))); }
    else this.setRows(PRESETS.yesno.labels.map(text => t(text)));
  }

  setRows(labels) {
    this.optionList.replaceChildren();
    this.rows = [];
    for (const label of labels.length ? labels : ["", ""]) this.addRow(label);
  }

  addRow(value, after = null) {
    if (this.rows.length >= 20) return null;
    const row = element(this.optionList, "div", undefined, "orbit-decisions-option-row");
    element(row, "span", undefined, "orbit-decisions-option-mark");
    const input = element(row, "input");
    input.type = "text";
    input.value = value;
    input.addEventListener("input", () => {
      if (this.presetInput) this.presetInput.value = "custom";
    });
    const remove = iconButton(row, "x", "Remove option", () => {
      if (this.rows.length <= 2) return;
      if (this.presetInput) this.presetInput.value = "custom";
      const index = this.rows.indexOf(input);
      this.rows.splice(index, 1); row.remove();
      this.rows[Math.max(0, index - 1)]?.focus();
      this.markOptions();
    });
    remove.tabIndex = -1;
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && !(event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        this.addRow("", input)?.focus();
      } else if (event.key === "Backspace" && !input.value && this.rows.length > 2) {
        event.preventDefault();
        remove.click();
      }
    });
    if (after && after.parentNode?.nextSibling) this.optionList.insertBefore(row, after.parentNode.nextSibling);
    const index = after ? this.rows.indexOf(after) + 1 : this.rows.length;
    this.rows.splice(index, 0, input);
    this.markOptions();
    return input;
  }

  markOptions() {
    const multiple = this.modeInput?.value === "multiple";
    this.optionList?.classList.toggle("is-multiple", multiple);
    this.rows.forEach((input, index) => {
      input.placeholder = t("Option {number}", { number: index + 1 });
      input.setAttribute("aria-label", t("Option {number}", { number: index + 1 }));
      input.parentNode.querySelector?.(".orbit-decisions-icon")?.toggleAttribute?.("disabled", this.rows.length <= 2);
    });
    if (this.addOptionButton) this.addOptionButton.disabled = this.rows.length >= 20;
  }

  definition() {
    return decisionDefinition({
      title: this.titleInput.value, labels: this.optionsInput.value.split(/\r?\n/), preset: this.presetInput?.value, mode: this.modeInput.value, allowOther: this.otherInput.checked,
      eligible: this.eligible, quorum: this.quorumInput.value, deadline: this.deadlineInput.value, time: this.deadlineTime?.value, open: Boolean(this.openNow),
      priority: this.priorityInput?.value ?? "none", permission: this.permissionInput?.value ?? "team", rationale: this.rationaleInput?.value?.trim?.() || "", taskId: this.taskInput.value,
    }, { api: provider(this.plugin?.app || {}) });
  }

  submit(open) {
    if (this.busy || this.createdId) return;
    this.openNow = open;
    const control = open ? this.openButton : this.createButton;
    void this.plugin.guard(() => busy(control, () => this.create(), { onSlow: () => report(this.feedback, t("Still saving…"), "info") }), this.feedback);
  }

  async create() {
    if (this.busy || this.createdId) return;
    const definition = this.definition();
    this.source?.assertCurrent();
    this.busy = true;
    try {
      const api = requireIdentity(this.app, this.actor);
      if (!this.opened || !this.plugin.active) return;
      this.source?.assertCurrent();
      checkTask(api, definition.taskId);
      const id = newId();
      await queued(this.plugin, () => api.mutate("decision", id, definition));
      this.createdId = id;
      if (!this.opened || !this.plugin.active) {
        require("../../orbit-core/ui/overlay").toast(this.contentEl, { text: t("Decision saved. The dialog closed, so no block was inserted. Find it under Browse decisions; do not create a duplicate."), tone: "warning", timeoutMs: LONG_TOAST_MS, owner: this.plugin });
        return;
      }
      if (!this.source) {
        try { await this.plugin.saveReference(id); this.close(); this.plugin.openDecision(id); }
        catch (error) { this.showCreatedReference(id, error); }
        return;
      }
      try {
        const placement = insertBlock(this.source, id);
        this.close();
        if (this.source.replace) this.plugin.offerStartUndo?.(id, placement);
      } catch (error) {
        this.showCreatedReference(id, error);
      }
    } finally {
      this.busy = false;
    }
  }

  showCreatedReference(id, error) {
    this.contentEl.replaceChildren();
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Decision created"), "orbit-decisions-dialog-title");
    const banner = element(this.contentEl, "p", t("Decision created successfully. {message} Copy this reference into the intended note; do not create a duplicate.", { message: errorMessage(error) }), "orbit-ui-banner");
    banner.dataset.tone = "warning";
    const feedback = feedbackLine(this.contentEl);
    const advanced = advancedSection(this.contentEl, "Reference");
    const block = field(advanced, "Created decision reference", "Only the reference belongs in Markdown. The immutable definition is already in the journal.", "textarea");
    block.rows = 4;
    block.readOnly = true;
    block.dataset.field = "reference";
    block.value = decisionBlock(id);
    const footer = element(this.contentEl, "footer", undefined, "orbit-ui-modal-footer");
    kitButton(footer, "Open decision", () => this.plugin.guard(() => { this.close(); this.plugin.openDecision(id); }, feedback));
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Close", () => this.close(), { mods: ["quiet"] });
    const copy = kitButton(footer, "Copy block", () => this.plugin.guard(async () => {
      try { await this.plugin.copy(decisionBlock(id)); } catch (failure) { advanced.open = true; throw failure; }
      report(feedback, t("Copied decision reference."));
    }, feedback), { icon: "copy", mods: ["primary"] });
    copy.focus();
  }

  onClose() {
    const restore = !this.createdId && this.source?.editor ? this.source.editor : null;
    this.opened = false;
    this.editorOwner?.unload();
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
    if (restore) {
      try { restore.focus?.(); } catch {}
    }
  }
}

class CreatedModal extends Modal {
  constructor(plugin, id, error) { super(plugin.app); this.plugin = plugin; this.id = id; this.error = error; }
  onOpen() {
    this.opened = true;
    this.plugin.modals.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-decisions-modal", "orbit-decisions-create-modal");
    if (this.titleEl) this.titleEl.hidden = true;
    CreateDecisionModal.prototype.showCreatedReference.call(this, this.id, this.error);
  }
  onClose() { this.opened = false; this.plugin.modals.delete(this); this.contentEl.replaceChildren(); }
}

module.exports = { OpenDecisionModal, ApplyOutcomeModal, CreateDecisionModal, CreatedModal, decisionDefinition };
