"use strict";

const { t, language } = require("../../../orbit-core/runtime/i18n");
const { manages } = require("../admin");
const { dateField } = require("../../../orbit-core/ui/date-picker");
const { endPlan, tieBreakerOf, tiebreakReady, REPAIRABLE, repairable, repairView, repairPlan, GRACE_MS } = require("../results");
const { localDate } = require("../quick");
const { element, button, kitButton, setLabel, setButtonIcon, uniqueId, report, personName, clearMarkdown, renderMarkdown } = require("../ui");
const { END_REASONS, endRefusal } = require("../errors");
const { hasConflicts, revision, teamOf, EDITING_OFF, REPAIR_LABELS, deadlineIso, localTime, dateLabel, voteState, optionLabel, plainLabel, cascadeCounts, armedText } = require("../vote-view");
const { queued, provider, withMovedLinks, requireIdentity } = require("../providers");
const { checkTask } = require("../tasks");

class DecisionOwner {
  async setArchived(archive) {
    if (!this.canArchive || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (archive) await api.archive("decision", this.id, { expectedHeads: decision.heads });
      else await api.unarchive("decision", this.id);
      report(this.ownerStatus, t(archive ? "Archived. Votes, results and the discussion stay readable." : "Unarchived. Voting and comments are available again."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  updateOwner(values, api, unavailable, vote) {
    const owner = Boolean(this.manages);
    if (!this.ownerDraft || (!this.ownerDraft.dirty && this.ownerDraft.revision !== this.decisionRevision)) {
      this.ownerDraft = { rationale: values.rationale || "", dirty: false, revision: this.decisionRevision };
    }
    if (!this.ownerDraft.dirty) this.ownerDraft.rationale = values.rationale || "";
    if (this.rationaleInput.value !== this.ownerDraft.rationale) this.rationaleInput.value = this.ownerDraft.rationale;
    this.contextSave.disabled = !this.canManage || unavailable;
    this.rationaleInput.disabled = this.contextSave.disabled || this.busy;
    const status = values.status, phase = vote?.phase || "", frozen = this.archived || Boolean(this.review);
    const otherWaits = phase === "ended" && vote?.waiting === "owner" && Boolean(vote.result?.other);
    const plan = owner && (phase === "voting" || otherWaits) && !unavailable && !frozen
      ? endPlan(this.lastDecision, vote, { actor: this.actor, tieBreaker: tieBreakerOf(api), review: Boolean(this.review), stopTie: Boolean(this.format2), admin: Boolean(this.asAdmin) }) : null;
    if (this.choosing && plan?.code !== "choose") this.choosing = false;
    if (this.reopening && !["ended", "closed"].includes(phase)) this.reopening = false;
    const definable = owner && Boolean(this.format2) && ["draft", "open"].includes(status) && !frozen && !unavailable;
    this.canEditDefinition = definable && this.canManage;
    this.editButton.hidden = !definable || this.choosing || Boolean(this.editing);
    this.editButton.disabled = !this.canManage;
    this.editHint.hidden = !(owner && !this.format2 && this.teamKnown && ["draft", "open"].includes(status) && !frozen && !unavailable);
    this.editHint.textContent = this.editHint.hidden ? "" : t("Editing the question, options and voting rules turns on with decision format 2 (Orbit Identity settings → Team decisions).");
    this.renderTieChoice(values, plan);
    if (owner && api && !this.archived) {
      const cascadeKey = typeof api.journalRevision === "function" ? `${api.journalRevision()}:${language()}` : null;
      if ((cascadeKey === null || cascadeKey !== this.cascadeKey) && !this.deleteButton?.classList.contains("is-armed")) {
        this.cascadeKey = cascadeKey;
        this.renderDeleteButton(armedText(cascadeCounts(api, this.id)));
      }
    }
    this.deleteButton.hidden = !owner || this.archived;
    this.deleteButton.disabled = !this.canManage;
    this.archiveButton.hidden = !owner || typeof api?.archive !== "function" || this.choosing || Boolean(this.archivedDerived);
    setLabel(this.archiveButton, t(this.archived ? "Unarchive" : "Archive"));
    setButtonIcon(this.archiveButton, this.archived ? "archive-restore" : "archive");
    this.archiveButton.disabled = !this.canArchive || unavailable;
    const reopenable = phase === "closed" || (phase === "ended" && Boolean(this.format2));
    this.closeButton.hidden = !owner || frozen || this.choosing || this.reopening || !["draft", "voting"].includes(phase) && !reopenable;
    setLabel(this.closeButton, t(phase === "draft" ? "Start voting" : phase === "voting" ? "End voting" : otherWaits ? "Choose the result" : "Reopen voting"));
    this.closeButton.classList.toggle("mod-primary", ["draft", "voting"].includes(phase) || otherWaits);
    this.closeButton.classList.toggle("mod-quiet", !["draft", "voting"].includes(phase) && !otherWaits);
    const refused = Boolean(plan) && !plan.ok && plan.code !== "choose";
    this.closeButton.disabled = !this.canManage || unavailable || refused;
    const reason = refused ? END_REASONS[plan.code] || "" : plan?.stop ? END_REASONS.tie : "";
    this.endReason.textContent = reason ? t(reason, { name: personName(api, plan?.decider) }) : "";
    this.endReason.hidden = !reason || this.closeButton.hidden;
    this.applyButton.hidden = !owner || !["ended", "closed"].includes(phase) || !vote?.outcome || !values.taskId || frozen;
    this.applyButton.classList.toggle("mod-primary", !this.applyButton.hidden);
    this.applyButton.disabled = !this.canManage || unavailable;
    this.updateOwnerDraftLabel();
  }

  renderTieChoice(values, plan) {
    const show = this.choosing && plan?.code === "choose", key = show ? JSON.stringify([plan.tied, Boolean(plan.other), values.options, this.canManage, language()]) : "";
    this.ownerEl.hidden = !show;
    if (this.tieKey === key) return;
    this.tieKey = key;
    clearMarkdown(this, this.ownerEl);
    this.ownerEl.replaceChildren();
    if (!show) return;
    element(this.ownerEl, "h3", t(plan.other ? "Other leads: choose the result" : "Tied: choose the result"), "orbit-ui-modal-section-title");
    element(this.ownerEl, "p", t(plan.other ? "Other has the most votes, but its answers differ (see Other answers). The option you choose becomes the result."
      : "These options have the most votes. You break the tie: the option you choose becomes the result."), "orbit-ui-field-help");
    const row = element(this.ownerEl, "div", undefined, "orbit-decisions-tie-options");
    this.tieButtons = plan.tied.map(id => {
      const control = kitButton(row, "", () => this.act(control, () => this.endVoting(id), this.ownerStatus), { mods: ["small"] });
      control.dataset.option = id;
      control.labelEl.setAttribute("inert", "");
      renderMarkdown(this, control.labelEl, optionLabel(values, id), this.plugin.app, this.sourcePath);
      control.disabled = !this.canManage;
      return control;
    });
    element(row, "span", undefined, "orbit-ui-spacer");
    kitButton(row, "Cancel", () => { this.choosing = false; this.refresh(); this.closeButton?.focus?.(); }, { mods: ["quiet", "small"] });
  }

  updateOwnerDraftLabel() {
    if (!this.ownerDraftLabel) return;
    this.ownerDraftLabel.textContent = this.ownerDraft?.dirty && this.ownerDraft.revision !== this.decisionRevision ?
      t("Unsaved changes kept. The decision changed elsewhere; review it before saving.") : "";
    this.ownerDraftLabel.hidden = !this.ownerDraftLabel.textContent;
  }

  async saveOwner(mode) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      const patch = withMovedLinks(api, decision.values, { status: "open", ...(mode === "reopen" && decision.values.outcome ? { outcome: "" } : {}) });
      const saved = await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      const effectiveDeadline = voteState(api, saved || decision)?.deadline || decision.values.closesAt;
      const past = Boolean(effectiveDeadline) && Date.parse(effectiveDeadline) <= Date.now();
      report(this.ownerStatus, t(mode !== "reopen" ? "Voting started." : past ? "Voting reopened, but its deadline has passed: no new ballots can be cast, and the votes decide the result."
        : "Voting reopened. The original deadline still applies."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  startReopen() {
    const vote = this.vote, past = Boolean(vote?.deadline) && Date.parse(vote.deadline) <= Date.now();
    if (past && this.format2) {
      this.reopening = true;
      this.refresh();
      this.reopenDate?.focus?.();
      this.reopenEl?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (vote?.phase === "closed") void this.act(this.closeButton, () => this.saveOwner("reopen"), this.ownerStatus);
  }

  renderReopen(values, vote, api) {
    const show = Boolean(this.reopening) && Boolean(this.format2) && ["ended", "closed"].includes(vote?.phase) && this.canManage;
    this.reopenEl.hidden = !show;
    const key = show ? JSON.stringify([vote.phase, vote.deadline, language()]) : "";
    if (this.reopenKey === key) return;
    this.reopenKey = key;
    this.reopenEl.replaceChildren();
    if (!show) { this.reopenDate = null; return; }
    element(this.reopenEl, "h3", t("Reopen voting"), "orbit-ui-modal-section-title");
    element(this.reopenEl, "p", t("The deadline has passed. Choose a new one: ballots count until then, and the votes decide the result again."), "orbit-ui-field-help");
    const row = element(this.reopenEl, "div", undefined, "orbit-decisions-reopen-row");
    const day = new Date(Date.now() + 3 * 86400000);
    this.reopenDate = dateField(row, { value: localDate(day.toISOString()), label: t("Deadline"), className: "orbit-decisions-reopen-date" });
    this.reopenTime = element(row, "input", undefined, "orbit-decisions-reopen-time");
    this.reopenTime.type = "time"; this.reopenTime.value = "23:59"; this.reopenTime.setAttribute("aria-label", t("Time"));
    const actions = element(this.reopenEl, "div", undefined, "orbit-decisions-actions");
    element(actions, "span", undefined, "orbit-ui-spacer");
    kitButton(actions, "Cancel", () => { this.reopening = false; this.refresh(); this.closeButton?.focus?.(); }, { mods: ["quiet", "small"] });
    const reopen = kitButton(actions, "Reopen voting", () => this.act(reopen, () => this.saveReopen(), this.ownerStatus), { mods: ["primary", "small"] });
    reopen.dataset.action = "reopen";
  }

  async saveReopen() {
    if (!this.canManage || this.busy || !this.reopenDate) return;
    const actor = this.actor, expected = this.decisionRevision;
    const closesAt = deadlineIso(this.reopenDate.value, this.reopenTime?.value || "23:59");
    if (!closesAt || Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (teamOf(api).decisionFormat < 2) throw new Error(EDITING_OFF);
      const patch = withMovedLinks(api, decision.values, { ...(decision.values.status !== "open" ? { status: "open" } : {}), ...(decision.values.outcome ? { outcome: "" } : {}), closesAt });
      await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      this.reopening = false;
      report(this.ownerStatus, t("Voting reopened until {date}.", { date: dateLabel(closesAt) }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  async endVoting(choice = "") {
    if (!this.canManage || this.busy || !this.lastDecision) return;
    const actor = this.actor, decision = this.lastDecision, api = provider(this.plugin.app);
    if (!choice) {
      const plan = endPlan(decision, voteState(api, decision), { actor, tieBreaker: tieBreakerOf(api), review: Boolean(this.review), stopTie: Boolean(this.format2), admin: Boolean(this.asAdmin) });
      if (plan.code === "choose") { this.chooseTie(); return; }
      if (!plan.ok) throw endRefusal(plan, api);
    }
    this.busy = true;
    this.refresh();
    try {
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const ended = await this.plugin.endVote(this.id, { expectedHeads: decision.heads, choice, actor });
      this.choosing = false;
      const values = ended?.values || {};
      report(this.ownerStatus, values.status === "open" ? t("Voting stopped. {name} breaks the tie, and the vote ends with that choice.", { name: personName(api, tieBreakerOf(api) || values.owner) })
        : values.outcome ? t("Voting ended. Result: {label}", { label: plainLabel(optionLabel(values, values.outcome)) }) : t("Voting ended. The final counts are the result."));
    } catch (error) {
      if (error?.code === "choose") { this.busy = false; this.chooseTie(); return; }
      throw error;
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  chooseTie() {
    this.choosing = true;
    this.refresh();
    this.tieButtons?.find(control => !control.disabled)?.focus?.();
    this.ownerEl?.scrollIntoView?.({ block: "nearest" });
  }

  async saveContext() {
    if (!this.canManage || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision, text = String(this.ownerDraft?.rationale ?? this.rationaleInput.value).trim();
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (text !== (decision.values.rationale || "")) await queued(this.plugin, () => api.mutate("decision", this.id, withMovedLinks(api, decision.values, { rationale: text }), { expectedHeads: decision.heads }));
      this.ownerDraft = null;
      this.editingContext = false;
      this.releaseKeys();
      report(this.contextStatus, t(text ? "Context saved." : "Context removed."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  async saveOwnerField(name, value) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (name === "taskId" && value) checkTask(api, value);
      if ((decision.values[name] || { priority: "none", permission: "team" }[name] || "") === value) return;
      await queued(this.plugin, () => api.mutate("decision", this.id, withMovedLinks(api, decision.values, { [name]: value }), { expectedHeads: decision.heads }));
      report(this.ownerStatus, t("Saved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  async deleteDecision() {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before deleting. Nothing was deleted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor)) throw new Error("Only the owner can delete this decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      await this.plugin.deleteDecision(this.id, decision.heads);
      this.closeDialog?.();
    } finally {
      this.busy = false;
      if (this.alive) this.refresh();
    }
  }

  renderTieBreak(values, decision, vote, api, writable) {
    const waits = vote?.phase === "ended" && vote.waiting === "tiebreak" && !this.archived && !this.review;
    const tied = waits ? vote.result?.tied || [] : [], decider = tieBreakerOf(api) || values.owner, mine = Boolean(this.actor) && this.actor === decider;
    const records = this.actor === values.owner || (Boolean(this.format2) && typeof api?.tiebreak === "function");
    const ready = waits && tiebreakReady(vote), canBreak = waits && mine && records && writable && ready && tied.length > 0;
    this.tieBreakEl.hidden = !waits;
    const key = waits ? JSON.stringify([canBreak, mine, records, ready, tied, decider, values.options, language()]) : "";
    if (this.tieBreakKey === key) return;
    this.tieBreakKey = key;
    clearMarkdown(this, this.tieBreakEl);
    this.tieBreakEl.replaceChildren();
    this.tieBreakButtons = undefined;
    if (!waits) return;
    element(this.tieBreakEl, "h3", t(mine ? "Tied: break the tie" : "Tied at the deadline"), "orbit-ui-modal-section-title");
    if (!mine) {
      element(this.tieBreakEl, "p", t("These options have the most votes. {name} breaks the tie, and the vote's result is their choice.", { name: personName(api, decider) }), "orbit-decisions-tiebreak-note");
      return;
    }
    if (!records) {
      element(this.tieBreakEl, "p", t("You break this tie once the team uses decision format 2 (Orbit Identity settings → Team decisions)."), "orbit-ui-field-help");
      return;
    }
    if (!ready) {
      element(this.tieBreakEl, "p", t("Voting just stopped, and a vote cast on another device may still arrive. You can break the tie from {time}.",
        { time: localTime(new Date(Date.parse(vote.deadline) + GRACE_MS).toISOString()) }), "orbit-ui-field-help");
      return;
    }
    element(this.tieBreakEl, "p", t(this.actor === values.owner ? "These options have the most votes. You break the tie: the option you choose becomes the result."
      : "These options have the most votes. As the team's tie-breaker you choose the result."), "orbit-ui-field-help");
    const row = element(this.tieBreakEl, "div", undefined, "orbit-decisions-tie-options");
    this.tieBreakButtons = tied.map(id => {
      const control = kitButton(row, "", () => this.act(control, () => this.breakTie(id), this.ownerStatus), { mods: ["small"] });
      control.dataset.option = id;
      control.labelEl.setAttribute("inert", "");
      renderMarkdown(this, control.labelEl, optionLabel(values, id), this.plugin.app, this.sourcePath);
      return control;
    });
  }

  async breakTie(choice) {
    if (this.busy) return;
    const actor = this.actor, values = this.lastDecision?.values || {};
    if (actor && actor === values.owner) return this.endVoting(choice);
    this.busy = true;
    this.refresh();
    try {
      const api = requireIdentity(this.plugin.app, actor);
      if (typeof api.tiebreak !== "function") throw new Error("Update Orbit Identity to break ties.");
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. Nothing was recorded.");
      await api.tiebreak(this.id, choice);
      report(this.ownerStatus, t("Recorded: {label}. It is the vote's result.", { label: plainLabel(optionLabel(values, choice)) }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  renderRepair(decision, api, writable) {
    const values = decision.values, show = Boolean(api) && Boolean(this.actor) && values.owner === this.actor && repairable(decision);
    this.repairEl.hidden = !show;
    if (!show) {
      if (this.repairKey) { this.repairKey = ""; this.repairDraft = null; clearMarkdown(this, this.repairEl); this.repairEl.replaceChildren(); }
      return;
    }
    const conflicts = decision.conflicts, recorded = revision(decision), multiple = values.mode === "multiple";
    const plan = repairPlan(decision, voteState(api, repairView(decision)));
    if (!plan) return;
    if (!this.repairDraft || this.repairDraft.revision !== recorded) this.repairDraft = { revision: recorded, ...plan.target };
    const draft = this.repairDraft;
    const key = JSON.stringify([recorded, draft, plan.target, writable, language()]);
    if (this.repairKey === key) return;
    this.repairKey = key;
    clearMarkdown(this, this.repairEl);
    this.repairEl.replaceChildren();
    element(this.repairEl, "h3", t("Resolve conflicts"), "orbit-ui-modal-section-title");
    element(this.repairEl, "p", t("Your devices saved different versions of: {fields}. Choose what stays, or recompute it from the votes.",
      { fields: Object.keys(conflicts).map(field => t(REPAIR_LABELS[field])).join(t(", ")) }), "orbit-ui-field-help");
    const order = [...(values.options || []).map(item => item.id), "other"], rank = value => { const index = order.indexOf(value); return index < 0 ? order.length : index; };
    const versions = field => [...new Set([...(conflicts[field] || []).map(entry => entry.value), plan.target[field]].filter(value => typeof value === "string"))]
      .sort((a, b) => field === "outcome" ? rank(a) - rank(b) : field === "closesAt" ? (Date.parse(a) || 0) - (Date.parse(b) || 0) : 0);
    const label = (field, value) => field === "status" ? t(value === "closed" ? "Closed" : "Voting") : field === "closesAt" ? (value ? dateLabel(value) : t("No deadline"))
      : value ? plainLabel(optionLabel(values, value)) : t("No result");
    const summary = state => state.status === "closed" ? [t("Closed"), multiple ? t("final counts") : label("outcome", state.outcome)].join(" · ")
      : [t("Voting"), ...(state.closesAt ? [t("Closes {date}", { date: dateLabel(state.closesAt) })] : [])].join(" · ");
    const choose = (field, value) => {
      draft[field] = value;
      if (field === "status") draft.outcome = value === "closed" ? draft.outcome || plan.target.outcome || versions("outcome").find(Boolean) || "" : "";
      this.refresh();
    };
    const row = (field, choices, disabled = false) => {
      const line = element(this.repairEl, "div", undefined, "orbit-decisions-repair-row");
      const title = element(line, "span", t(REPAIR_LABELS[field]), "orbit-decisions-repair-label");
      title.id = uniqueId("orbit-decisions-repair");
      const group = element(line, "div", undefined, "orbit-ui-segmented orbit-decisions-repair-choices");
      group.setAttribute("role", "group"); group.setAttribute("aria-labelledby", title.id);
      for (const value of choices) {
        const control = button(group, label(field, value), () => choose(field, value));
        control.setAttribute("aria-pressed", String(draft[field] === value));
        control.disabled = disabled || !writable;
      }
    };
    if (Object.hasOwn(conflicts, "status") || Object.hasOwn(conflicts, "outcome")) {
      row("status", ["open", "closed"]);
      if (!multiple) row("outcome", versions("outcome").filter(Boolean), draft.status !== "closed");
    }
    if (Object.hasOwn(conflicts, "closesAt")) row("closesAt", versions("closesAt"));
    element(this.repairEl, "p", t("From the votes: {state}", { state: summary(plan.target) }), "orbit-decisions-repair-note");
    const actions = element(this.repairEl, "div", undefined, "orbit-decisions-actions");
    const recompute = kitButton(actions, "Recompute from the votes", () => { Object.assign(draft, plan.target); this.refresh(); }, { icon: "refresh-cw", mods: ["quiet", "small"] });
    recompute.disabled = !writable || REPAIRABLE.every(field => draft[field] === plan.target[field]);
    element(actions, "span", undefined, "orbit-ui-spacer");
    const resolve = kitButton(actions, "Resolve conflicts", () => this.act(resolve, () => this.resolveConflict(), this.ownerStatus), { mods: ["primary", "small"] });
    resolve.dataset.action = "resolve-conflicts";
    resolve.disabled = !writable || (draft.status === "closed" && !multiple && !draft.outcome);
  }

  async resolveConflict() {
    const decision = this.lastDecision, draft = this.repairDraft;
    if (!decision || !draft || this.busy || !repairable(decision)) return;
    const values = decision.values, target = { status: draft.status, outcome: draft.status === "closed" ? draft.outcome : "", closesAt: draft.closesAt };
    if (target.status === "closed" && values.mode !== "multiple" && !target.outcome) throw new Error("Choose a result for a closed vote.");
    const patch = {};
    for (const field of REPAIRABLE) if (Object.hasOwn(decision.conflicts, field) || (Object.hasOwn(values, field) && values[field] !== target[field])) patch[field] = target[field];
    this.busy = true;
    this.refresh();
    try {
      await this.plugin.repairVote(this.id, { expectedHeads: decision.heads, actor: this.actor, patch });
      this.repairDraft = null;
      report(this.ownerStatus, t("Conflict resolved."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  renderAdminHint(values, api, writable) {
    const show = Boolean(this.asAdmin) && writable && !this.review;
    this.adminHint.hidden = !show;
    if (!show) return;
    const name = personName(api, values.owner);
    const text = this.editing || this.editingContext ? t("You are changing {name}'s decision as an admin.", { name })
      : t("As an admin, you can change {name}'s decision.", { name });
    if (this.adminHint.textContent !== text) this.adminHint.textContent = text;
  }
}

module.exports = DecisionOwner;
