"use strict";

// The dialogs around a decision: Browse decisions, Apply the outcome to the task, New decision and the reference to
// copy after a vote whose block could not be inserted.
const { Modal, Component, Notice } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { frameBatched } = require("../../orbit-core/runtime/schedule");
const { newId } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { openTrajectory, openDecisionHistory, reviewsByDecision, journalListing, decisionRecords } = require("../../orbit-core/collab/trajectory");
const { dateField } = require("../../orbit-core/ui/date-picker");
const { outcomeRationale, GRACE_MS } = require("./results");
const { localDate } = require("./quick");
const { element, kitButton, setLabel, chip, field, advancedSection, option, checkbox, liveField, fieldBlock, iconButton, feedbackLine, report, person, clearMarkdown, renderMarkdown } = require("./ui");
const { errorMessage } = require("./errors");
const { PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PRIORITY_RANK, STATUS_LABELS, PERMISSION_LABELS, priorityOf, hasConflicts, teamOf, checkQuorum, deadlineIso, localTime, dateLabel, voteState, stateLabel, stateNote, olderDecisions, effective } = require("./vote-view");
const { queued, provider, canPickMembers, freshIdentity } = require("./providers");
const { taskChooser, checkTask } = require("./tasks");
const { referenceId, decisionBlock, insertBlock } = require("./blocks");

const PRESETS = {
  yesno: { labels: ["Yes", "No"], ids: ["yes", "no"] },
  abcd: { labels: ["A", "B", "C", "D"], ids: ["a", "b", "c", "d"] },
  custom: { labels: ["First option", "Second option"] },
};

// Browse decisions: active and closed groups of rows; a row opens the decision. Opening by pasted reference stays secondary.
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
    // Pasting a reference stays available but secondary; the list never fills in raw IDs.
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
    // Several events of one change redraw the list once, in the next frame.
    this.renderSoon = frameBatched(() => this.renderList(), () => this.contentEl?.ownerDocument?.defaultView);
    this.refs = ["orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-identity:lifecycle"]
      .map((name) => this.app.workspace?.on?.(name, this.renderSoon)).filter(Boolean);
    this.renderList();
    if (this.initial) input.focus();
  }

  // Active (draft and voting) and closed groups, one level, counted; closed starts folded. Settled decisions that wait in
  // history packs load on request from one quiet row at the end, as on the Board.
  renderList() {
    if (!this.listEl) return;
    const api = provider(this.app);
    let records = [];
    try { records = api ? journalListing(api, "decision").map(record => effective(this.app, record)) : []; } catch (error) { report(this.feedback, errorMessage(error), "error"); }
    const older = olderDecisions(api);
    const votes = new Map(records.filter(record => !record.archived).map(record => [record.id, voteState(api, record)]));
    const signature = JSON.stringify([language(), Boolean(api), older, Boolean(this.loadingOlder), records.map((record) => {
      const vote = votes.get(record.id);
      const ballotHeads = api ? decisionRecords(api, "ballot", record.id).map(ballot => [ballot.id, ballot.heads]) : [];
      return [record.id, record.heads, record.values, hasConflicts(record), Boolean(record.archived), record.archived?.derived || "",
        ballotHeads, vote ? [vote.phase, vote.deadline, Boolean(vote.counting), vote.waiting, vote.outcome, vote.extensions] : null];
    })]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.votes = votes;
    clearMarkdown(this.markdownOwner, this.listEl);
    this.listEl.replaceChildren();
    this.countEl.textContent = api ? t("{count} decisions", { count: records.length }) : "";
    if (!api) { this.scheduleDeadline(null); element(this.listEl, "p", t("Enable Orbit Identity with API v1, then refresh this decision."), "orbit-decisions-empty"); return; }
    if (!records.length && !older) { this.scheduleDeadline(null); element(this.listEl, "p", t("No decisions yet. Type /decision in a note to start one."), "orbit-decisions-empty"); return; }
    if (records.length) this.renderGroups(records, api, votes);
    if (older) this.olderRow(older, api);
    this.scheduleDeadline(votes);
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
      this.deadlineTimer = setTimeout(() => this.renderList(), Math.min(soonest + 25, 2147483647));
    }
  }

  renderGroups(records, api, votes = null) {
    // Archived decisions are listed apart, in their own group that starts folded.
    const live = records.filter(record => !record.archived), archived = records.filter(record => record.archived);
    // From the computed state: a vote that ended at its deadline is closed like one its owner ended.
    this.votes = votes || new Map(live.map(record => [record.id, voteState(api, record)]));
    const ended = record => ["ended", "closed"].includes(this.votes.get(record.id)?.phase) && !hasConflicts(record);
    const active = live.filter(record => !ended(record)), closed = live.filter(ended);
    // Newest first (0.1.0): active decisions by priority, then the latest change; closed ones by when voting ended;
    // archived ones by when they were archived. The title breaks ties.
    const time = value => { const at = Date.parse(value || ""); return Number.isFinite(at) ? at : 0; };
    const changedAt = record => Math.max(0, ...(Array.isArray(record.history) ? record.history : []).map(event => time(event?.at)));
    const endedAt = record => {
      const closes = (Array.isArray(record.history) ? record.history : []).filter(event => event?.patch && Object.hasOwn(event.patch, "status")).map(event => time(event.at));
      if (record.values?.status === "closed" && closes.length) return Math.max(...closes);
      return time(this.votes.get(record.id)?.deadline) || changedAt(record);
    };
    const archivedAt = record => time(record.archived?.at) || changedAt(record);
    const byTitle = (left, right) => String(left.values?.title || "").localeCompare(String(right.values?.title || ""));
    const orders = {
      active: (left, right) => PRIORITY_RANK[priorityOf(left.values)] - PRIORITY_RANK[priorityOf(right.values)] || changedAt(right) - changedAt(left) || byTitle(left, right),
      closed: (left, right) => endedAt(right) - endedAt(left) || byTitle(left, right),
      archived: (left, right) => archivedAt(right) - archivedAt(left) || byTitle(left, right),
    };
    const state = this.plugin.listState ||= new Map();
    this.reviews = reviewsByDecision(this.app);
    for (const [key, label, list, defaultOpen] of [["active", "Active decisions", active, true], ["closed", "Closed", closed, false], ...(archived.length ? [["archived", "Archived", archived, false]] : [])]) {
      const details = element(this.listEl, "details", undefined, "orbit-ui-section orbit-decisions-group");
      details.open = state.has(key) ? state.get(key) : defaultOpen;
      const summary = element(details, "summary", undefined, "orbit-ui-section-header");
      element(summary, "span", t(label), "orbit-ui-section-title");
      element(summary, "span", String(list.length), "orbit-ui-count");
      const rows = element(details, "div", undefined, "orbit-decisions-rows");
      let populated = false;
      const populate = () => {
        if (populated || details.parentNode !== this.listEl) return;
        populated = true;
        for (const record of list.slice().sort(orders[key])) this.renderRow(rows, record, api);
        if (!list.length) element(rows, "p", t(key === "active" ? "No active decisions." : "No closed decisions yet."), "orbit-decisions-empty");
      };
      if (details.open) populate();
      details.addEventListener("toggle", () => {
        state.set(key, details.open);
        if (details.open) populate();
      });
    }
  }

  // One quiet full-width row loads the packed decisions for this session (the kit's spinner while it loads); the list
  // re-renders from the change event.
  olderRow(count, api) {
    const row = kitButton(this.listEl, "", null, { icon: "history", mods: ["quiet"] });
    setLabel(row, t(this.loadingOlder ? "Loading…" : "Show {count} older decisions", { count }));
    row.classList.add("orbit-decisions-older");
    row.classList.toggle("is-loading", Boolean(this.loadingOlder));
    row.setAttribute("aria-busy", String(Boolean(this.loadingOlder)));
    if (this.loadingOlder) row.setAttribute("aria-disabled", "true");
    row.addEventListener("click", () => {
      if (this.loadingOlder) return;
      this.loadingOlder = true;
      this.renderList();
      void this.plugin.guard(async () => {
        if (typeof api.thaw !== "function") throw new Error("Update Orbit Identity to load older decisions.");
        try { await api.thaw({ kind: "decision" }); } finally { this.loadingOlder = false; this.renderList(); }
      }, this.feedback);
    });
  }

  // Row: status chip | title | priority | people | quiet actions. The whole row opens the decision.
  renderRow(parent, record, api) {
    const values = record.values || {};
    const vote = this.votes?.get(record.id) ?? voteState(api, record);
    const state = record.archived ? { state: "archived", label: "Archived", tone: "gray" } : stateLabel(vote);
    const note = record.archived ? null : stateNote(vote, api, record);
    const review = this.reviews?.get(record.id) || null;
    const row = element(parent, "div", undefined, "orbit-decisions-row");
    row.dataset.state = state.state;
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    chip(row, t(state.label), state.tone, "orbit-decisions-status");
    if (note) chip(row, note.text, note.tone, "orbit-decisions-state-note");
    if (review) chip(row, t("Page review"), "cyan", "orbit-decisions-review-chip");
    const title = element(row, "div", undefined, "orbit-decisions-row-title");
    // Rendered links must not act inside the row; the row and its icons own interaction.
    title.setAttribute("inert", "");
    renderMarkdown(this.markdownOwner, title, values.title || t("Conflicted decision"), this.app);
    const priority = priorityOf(values);
    if (priority !== "none" && state.state !== "closed") chip(row, t(PRIORITY_LABELS[priority]), PRIORITY_TONES[priority], "orbit-decisions-priority");
    const people = element(row, "div", undefined, "orbit-decisions-people");
    const logins = [...new Set([values.owner, ...(values.eligible || [])].filter(Boolean))];
    for (const login of logins.slice(0, 3)) api.renderPerson?.(people, login);
    if (logins.length > 3) element(people, "span", `+${logins.length - 3}`, "orbit-decisions-more");
    const actions = element(row, "div", undefined, "orbit-decisions-row-actions");
    const open = (options) => this.plugin.guard(() => { this.close(); this.plugin.openDecision(record.id, options); }, this.feedback);
    // History: a review decision's is its page's review trajectory, any other decision's its change history.
    if (review) iconButton(actions, "git-graph", "Review trajectory", () => this.plugin.guard(() => { this.close(); return openTrajectory(this.app, review.path); }, this.feedback));
    else iconButton(actions, "git-graph", "Change history", () => this.plugin.guard(async () => { this.close(); this.plugin.track?.(await openDecisionHistory(this.app, record.id)); }, this.feedback));
    iconButton(actions, "message-square", "Discussion", () => open({ discussion: true }));
    iconButton(actions, "copy", "Copy reference", () => this.plugin.guard(async () => {
      await this.plugin.copy(decisionBlock(record.id));
      report(this.feedback, t("Copied decision reference."));
    }, this.feedback));
    row.addEventListener("click", () => open());
    row.addEventListener("keydown", (event) => { if ((event.key === "Enter" || event.key === " ") && event.target === row) { event.preventDefault(); open(); } });
  }

  onClose() {
    clearTimeout(this.deadlineTimer);
    for (const ref of this.refs || []) this.app.workspace?.offref?.(ref);
    this.refs = [];
    this.renderSoon?.cancel();
    this.markdownOwner?.unload();
    this.listEl = null;
    this.plugin.modals.delete(this);
    this.contentEl.replaceChildren();
  }
}

// A compact confirm dialog that states exactly which task field changes.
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
    // The result to apply: the one its owner recorded, or the one the votes (or a tie-break) gave at the deadline.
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
    const confirm = kitButton(footer, "Update the task", () => this.plugin.guard(async () => {
      if (status.value === task.values.status) throw new Error("Choose a different status, or cancel without changing the task.");
      await this.plugin.request({ operation: "decision.apply", id: this.id, confirmed: true, patch: { status: status.value }, expectedHeads: decision.heads, expectedTaskHeads: task.heads });
      this.close();
    }, feedback), { mods: ["primary"] });
    // The exact change, stated before confirming.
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

// New decision on one page: the question and the option rows; everything else (voting mode, deadline, voters, priority,
// quorum, linked task, permission, Other, context) waits under More settings, whose header names what differs from the
// defaults (everyone eligible, no deadline, single choice, Other allowed). Start voting creates and opens it.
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
    // A non-blocking note, for example a source line that could not be pinned.
    if (defaults.note) element(hero, "div", defaults.note, "orbit-ui-banner orbit-decisions-create-note").dataset.tone = "warning";
    const form = this.form = element(this.contentEl, "form", undefined, "orbit-decisions-form");
    this.titleInput = element(form, "input", undefined, "orbit-decisions-title-input");
    this.titleInput.type = "text";
    this.titleInput.setAttribute("aria-label", t("Question"));
    this.titleInput.placeholder = t("What needs to be decided?");
    this.titleInput.value = defaults.title || "";
    this.titleInput.dataset.field = "title";
    // Enter moves on to the options instead of creating a decision with the default ones.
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
    // Deadline: a day from the date picker and, optionally, a time (the end of that day by default).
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
    // Stable hooks for tests and the guide's screenshots: data-field names each field of the dialog.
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
    // Linked task: the shared task picker (search, status shown) as one removable chip.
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
    // Context in Live Preview; Mod+Enter starts voting like the rest of the dialog.
    this.editorOwner = new Component(); this.editorOwner.load();
    this.rationaleInput = fieldBlock(advanced, "Context", wrap => liveField(this.app, this.editorOwner, wrap, { value: defaults.context || "", className: "orbit-decisions-create-context",
      sourcePath: () => this.source?.path || "", placeholder: t("Why this decision, and what each option means"), onChange: summarize, onSubmit: () => this.submit(true), onEscape: () => this.close() }),
      "Optional. Background that helps people vote; Markdown is supported.");
    this.rationaleInput.el.dataset.field = "context";
    // Decision format 2 lets the owner change them later; before it they are fixed.
    element(advanced, "p", t(teamOf(provider(this.app)).decisionFormat >= 2 ? "You can change the question, options and voting rules later; voters are then asked to check their vote."
      : "The question, options and voting rules cannot change after creation."), "orbit-ui-field-help");
    this.feedback = feedbackLine(form);
    // The suite's footer order: the alternative on the left; Cancel, then the primary action on the right.
    const footer = element(form, "footer", undefined, "orbit-ui-modal-footer");
    this.createButton = kitButton(footer, "Save as draft", () => this.submit(false));
    element(footer, "span", undefined, "orbit-ui-spacer");
    kitButton(footer, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.openButton = kitButton(footer, "Start voting", null, { mods: ["primary"] });
    this.openButton.type = "submit";
    form.addEventListener("submit", (event) => { event.preventDefault(); this.submit(true); });
    if (typeof this.scope?.register === "function") this.scope.register(["Mod"], "Enter", () => { this.submit(true); return false; });
    this.summarize();
    this.titleInput.focus();
  }

  // The More settings header names what differs from the defaults, so nothing set there goes unnoticed while folded.
  summarize() {
    if (!this.summaryEl) return;
    const parts = [];
    if (this.modeInput?.value === "multiple") parts.push(t("Multiple choices"));
    try { if (this.deadlineInput?.value) parts.push(t("Closes {date}", { date: dateLabel(deadlineIso(this.deadlineInput.value, this.deadlineTime?.value)) })); } catch (_) { /* Shown on create. */ }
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

  // Option rows: Enter adds a row below, Backspace in an empty row removes it; presets replace all rows.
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
    // definition() reads the rows as newline-separated text, the format the earlier textarea used.
    this.optionsInput = {
      get value() { return self.rows.map(row => row.value).join("\n"); },
      set value(text) { self.setRows(String(text).split(/\r?\n/)); },
    };
    for (const [name, label] of [["yesno", "Yes / No"], ["abcd", "A / B / C / D"]]) {
      kitButton(presets, label, () => { this.presetInput.value = name; this.setRows(PRESETS[name].labels.map(text => t(text))); this.rows[0]?.focus(); }, { mods: ["quiet", "small"] });
    }
    // Options handed over from the quick vote or a selected list; otherwise the Yes / No preset.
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

  // Row placeholders, the radio/checkbox marks and the add button follow the current rules.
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
    const labels = this.optionsInput.value.split(/\r?\n/).map((label) => label.trim()).filter(Boolean);
    if (labels.length < 2 || labels.length > 20) throw new Error("A decision needs 2–20 option labels.");
    if (new Set(labels.map(label => label.toLocaleLowerCase())).size !== labels.length) throw new Error("Each option needs its own wording.");
    // Preset IDs apply only while the preset's option labels remain unchanged; custom wordings get numbered option IDs.
    const preset = PRESETS[this.presetInput?.value] || PRESETS.custom;
    const matchesPreset = Boolean(preset.ids && labels.length === preset.ids.length
      && preset.labels.every((base, idx) => labels[idx] === base || labels[idx] === t(base)));
    const ids = matchesPreset ? preset.ids : null;
    const title = this.titleInput.value.trim();
    if (!title) throw new Error("Enter a decision title.");
    const eligible = [...new Set(this.eligible)];
    if (eligible.some((login) => !validLogin(login))) throw new Error("Use valid GitHub logins for eligibility, not names or email addresses.");
    const quorum = Number(this.quorumInput.value);
    if (!this.quorumInput.value.trim() || !Number.isSafeInteger(quorum) || quorum < 0) throw new Error("Quorum must be a nonnegative whole number.");
    checkQuorum(provider(this.plugin?.app || {}), quorum, eligible);
    const closesAt = deadlineIso(this.deadlineInput.value, this.deadlineTime?.value);
    const status = this.openNow ? "open" : this.draftInput ? (this.draftInput.checked ? "draft" : "open") : "draft";
    if (status === "open" && closesAt && Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    return {
      title,
      options: labels.map((label, index) => ({ id: ids?.[index] || `option-${index + 1}`, label })),
      mode: this.modeInput.value,
      allowOther: this.otherInput.checked,
      eligible, quorum, closesAt, priority: this.priorityInput?.value ?? "none", permission: this.permissionInput?.value ?? "team",
      status, outcome: "", rationale: this.rationaleInput?.value?.trim?.() || "", taskId: this.taskInput.value,
    };
  }

  submit(open) {
    if (this.busy || this.createdId) return;
    this.openNow = open;
    void this.plugin.guard(() => this.create(), this.feedback);
  }

  async create() {
    if (this.busy || this.createdId) return;
    const definition = this.definition();
    this.source?.assertCurrent();
    this.busy = true;
    const controls = [...this.contentEl.querySelectorAll("input, textarea, select, button")].filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    const busy = this.openNow ? this.openButton : this.createButton;
    busy.setAttribute("aria-busy", "true");
    try {
      const api = await freshIdentity(this.app, this.actor);
      if (!this.opened || !this.plugin.active) return;
      this.source?.assertCurrent();
      checkTask(api, definition.taskId);
      const id = newId();
      await queued(this.plugin, () => api.mutate("decision", id, definition));
      this.createdId = id;
      if (!this.opened || !this.plugin.active) {
        new Notice(t("Decision saved. The dialog closed, so no block was inserted. Find it under Browse decisions; do not create a duplicate."));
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
        // A list that became the vote through More settings… gets the same Undo as the quick vote.
        if (this.source.replace) this.plugin.offerStartUndo?.(id, placement);
      } catch (error) {
        this.showCreatedReference(id, error);
      }
    } finally {
      this.busy = false;
      busy.removeAttribute?.("aria-busy");
      if (this.opened && !this.createdId) for (const control of controls) control.disabled = false;
    }
  }

  showCreatedReference(id, error) {
    this.contentEl.replaceChildren();
    const hero = element(this.contentEl, "header", undefined, "orbit-ui-modal-hero");
    element(hero, "h2", t("Decision created"), "orbit-decisions-dialog-title");
    const banner = element(this.contentEl, "p", t("Decision created successfully. {message} Copy this reference into the intended note; do not create a duplicate.", { message: errorMessage(error) }), "orbit-ui-banner");
    banner.dataset.tone = "warning";
    const feedback = feedbackLine(this.contentEl);
    // The raw block stays collapsed; it is only for manual copying when the clipboard fails.
    const advanced = advancedSection(this.contentEl, "Reference");
    const block = field(advanced, "Created decision reference", "Only the reference belongs in Markdown. The immutable definition is already in the journal.", "textarea");
    block.rows = 4;
    block.readOnly = true;
    block.dataset.field = "reference";
    block.value = decisionBlock(id);
    // The suite's footer order: the alternative on the left; Close, then the primary action on the right.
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
      try { restore.focus?.(); } catch (_) { /* Editor no longer focusable. */ }
    }
  }
}

// After a quick vote was created but its block could not go into the note: the reference to copy, never a duplicate.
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

module.exports = { OpenDecisionModal, ApplyOutcomeModal, CreateDecisionModal, CreatedModal };
