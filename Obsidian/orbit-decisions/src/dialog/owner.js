"use strict";

// The decision dialog's owner steps: start, end and reopen voting, the tie-break, context and properties, archive,
// delete and Resolve conflicts. Methods of DecisionRenderChild (shell.js).
const { setIcon } = require("obsidian");
const { t, language } = require("../../../orbit-collab-core/i18n");
const { manages } = require("../admin");
const { dateField } = require("../../../orbit-collab-core/date-picker");
const { endPlan, tieBreakerOf, tiebreakReady, REPAIRABLE, repairable, repairView, repairPlan, GRACE_MS } = require("../results");
const { localDate } = require("../quick");
const { element, button, kitButton, setLabel, uniqueId, report, personName, clearMarkdown, renderMarkdown } = require("../ui");
const { END_REASONS, endRefusal } = require("../errors");
const { hasConflicts, revision, teamOf, EDITING_OFF, REPAIR_LABELS, deadlineIso, localTime, dateLabel, voteState, optionLabel, plainLabel, cascadeCounts, armedText } = require("../vote-view");
const { queued, provider, withMovedLinks, freshIdentity } = require("../providers");
const { checkTask } = require("../tasks");

class DecisionOwner {
  // Archive or unarchive the owner's decision; an archived one is read-only and listed apart.
  async setArchived(archive) {
    if (!this.canArchive || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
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

  // Owner steps in the footer, from the vote's computed phase (`vote`): Start voting (draft), End voting (voting, before
  // its effective deadline: the result follows from the votes, a tie the owner breaks asks for the choice, and a vote
  // without votes or below its quorum shows why it cannot end), Reopen voting (ended or closed; after the deadline it asks
  // for a new one under decision format 2), Apply to task (a result to apply), Archive and Delete. Nothing is left to end
  // once the deadline passed. The context editor's draft is kept here too.
  updateOwner(values, api, unavailable, vote) {
    // The owner, or an admin on another member's decision (Identity 0.0.9).
    const owner = Boolean(this.manages);
    if (!this.ownerDraft || (!this.ownerDraft.dirty && this.ownerDraft.revision !== this.decisionRevision)) {
      this.ownerDraft = { rationale: values.rationale || "", dirty: false, revision: this.decisionRevision };
    }
    if (!this.ownerDraft.dirty) this.ownerDraft.rationale = values.rationale || "";
    if (this.rationaleInput.value !== this.ownerDraft.rationale) this.rationaleInput.value = this.ownerDraft.rationale;
    this.rationaleInput.disabled = this.contextSave.disabled = !this.canManage || unavailable;
    // A review decision opens and closes with its page's review steps, and an archived one only offers to unarchive it.
    const status = values.status, phase = vote?.phase || "", frozen = this.archived || Boolean(this.review);
    // Decision format 2: ending a running tie that someone else breaks ends voting now, and the vote waits for their
    // choice. A vote that "Other" leads waits, also after its deadline, for the result its owner chooses.
    const otherWaits = phase === "ended" && vote?.waiting === "owner" && Boolean(vote.result?.other);
    const plan = owner && (phase === "voting" || otherWaits) && !unavailable && !frozen
      ? endPlan(this.lastDecision, vote, { actor: this.actor, tieBreaker: tieBreakerOf(api), review: Boolean(this.review), stopTie: Boolean(this.format2), admin: Boolean(this.asAdmin) }) : null;
    if (this.choosing && plan?.code !== "choose") this.choosing = false;
    if (this.reopening && !["ended", "closed"].includes(phase)) this.reopening = false;
    // Decision format 2: the owner edits a draft or an open vote in place (a closed one is reopened first). Before it, a
    // quiet line says that editing comes with format 2.
    const definable = owner && Boolean(this.format2) && ["draft", "open"].includes(status) && !frozen && !unavailable;
    this.canEditDefinition = definable && this.canManage;
    this.editButton.hidden = !definable || this.choosing || Boolean(this.editing);
    this.editButton.disabled = !this.canManage;
    this.editHint.hidden = !(owner && !this.format2 && this.teamKnown && ["draft", "open"].includes(status) && !frozen && !unavailable);
    this.editHint.textContent = this.editHint.hidden ? "" : t("Editing the question, options and voting rules turns on with decision format 2 (Orbit Identity settings → Team decisions).");
    this.renderTieChoice(values, plan);
    if (owner && api && !this.archived) this.renderDeleteButton(armedText(cascadeCounts(api, this.id)));
    this.deleteButton.hidden = !owner || this.archived;
    this.deleteButton.disabled = !this.canManageUngated;
    this.archiveButton.hidden = !owner || typeof api?.archive !== "function" || this.choosing || Boolean(this.archivedDerived);
    setLabel(this.archiveButton, t(this.archived ? "Unarchive" : "Archive"));
    const glyph = this.archiveButton.querySelector(".orbit-decisions-glyph");
    if (glyph && glyph.dataset.icon !== (this.archived ? "archive-restore" : "archive") && typeof setIcon === "function") {
      glyph.replaceChildren(); setIcon(glyph, this.archived ? "archive-restore" : "archive"); glyph.dataset.icon = this.archived ? "archive-restore" : "archive";
    }
    this.archiveButton.disabled = !this.canArchive || unavailable;
    // After its deadline an open vote is reopened by moving the deadline, which needs decision format 2; a closed one by
    // opening it again (under format 1 its ballots then stay closed when the deadline passed).
    const reopenable = phase === "closed" || (phase === "ended" && Boolean(this.format2));
    this.closeButton.hidden = !owner || frozen || this.choosing || this.reopening || !["draft", "voting"].includes(phase) && !reopenable;
    setLabel(this.closeButton, t(phase === "draft" ? "Start voting" : phase === "voting" ? "End voting" : otherWaits ? "Choose the result" : "Reopen voting"));
    this.closeButton.classList.toggle("mod-primary", ["draft", "voting"].includes(phase) || otherWaits);
    this.closeButton.classList.toggle("mod-quiet", !["draft", "voting"].includes(phase) && !otherWaits);
    const refused = Boolean(plan) && !plan.ok && plan.code !== "choose";
    this.closeButton.disabled = !this.canManage || unavailable || refused;
    // Beside End voting: why it cannot end now, or who breaks a tie it would stop.
    const reason = refused ? END_REASONS[plan.code] || "" : plan?.stop ? END_REASONS.tie : "";
    this.endReason.textContent = reason ? t(reason, { name: personName(api, plan?.decider) }) : "";
    this.endReason.hidden = !reason || this.closeButton.hidden;
    // A result to apply: one its owner recorded, or one the votes (or a tie-break) gave at the deadline.
    this.applyButton.hidden = !owner || !["ended", "closed"].includes(phase) || !vote?.outcome || !values.taskId || frozen;
    this.applyButton.classList.toggle("mod-primary", !this.applyButton.hidden);
    this.applyButton.disabled = !this.canManageUngated || unavailable;
    this.updateOwnerDraftLabel();
  }

  // A tie the owner breaks: the tied options, one button each; the one chosen becomes the result. No rationale is asked.
  renderTieChoice(values, plan) {
    const show = this.choosing && plan?.code === "choose", key = show ? JSON.stringify([plan.tied, Boolean(plan.other), values.options, this.canManage, language()]) : "";
    this.ownerEl.hidden = !show;
    if (this.tieKey === key) return;
    this.tieKey = key;
    clearMarkdown(this, this.ownerEl);
    this.ownerEl.replaceChildren();
    if (!show) return;
    // Decision format 2: when "Other" leads, every option is offered; the Other answers are listed below the ballot.
    element(this.ownerEl, "h3", t(plan.other ? "Other leads: choose the result" : "Tied: choose the result"), "orbit-ui-modal-section-title");
    element(this.ownerEl, "p", t(plan.other ? "Other has the most votes, but its answers differ (see Other answers). The option you choose becomes the result."
      : "These options have the most votes. You break the tie: the option you choose becomes the result."), "orbit-ui-field-help");
    const row = element(this.ownerEl, "div", undefined, "orbit-decisions-tie-options");
    this.tieButtons = plan.tied.map(id => {
      const control = kitButton(row, "", () => this.plugin.guard(() => this.endVoting(id), this.ownerStatus), { mods: ["small"] });
      // The button owns interaction; rendered links inside its label stay inert.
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

  // Owner writes: "open" starts voting on a draft; "reopen" reopens a closed vote and clears its outcome, so its result
  // follows from the votes again (End voting, or its deadline).
  async saveOwner(mode) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      const patch = withMovedLinks(api, decision.values, { status: "open", ...(mode === "reopen" && decision.values.outcome ? { outcome: "" } : {}) });
      await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      const past = Boolean(decision.values.closesAt) && Date.parse(decision.values.closesAt) <= Date.now();
      report(this.ownerStatus, t(mode !== "reopen" ? "Voting started." : past ? "Voting reopened, but its deadline has passed: no new ballots can be cast, and the votes decide the result."
        : "Voting reopened. The original deadline still applies."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Reopen voting on a vote that ended or that its owner closed. Before the deadline (or without one) it opens again as
  // it was; after the deadline, decision format 2 asks for a new deadline (ballots count only until then), and format 1
  // reopens a closed vote whose ballots then stay closed.
  startReopen() {
    const vote = this.vote, past = Boolean(vote?.deadline) && Date.parse(vote.deadline) <= Date.now();
    if (past && this.format2) {
      this.reopening = true;
      this.refresh();
      this.reopenDate?.focus?.();
      this.reopenEl?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (vote?.phase === "closed") void this.plugin.guard(() => this.saveOwner("reopen"), this.ownerStatus);
  }

  // The new deadline for reopening after the old one passed (decision format 2): a date picker and a time.
  renderReopen(values, vote, api) {
    const show = Boolean(this.reopening) && Boolean(this.format2) && ["ended", "closed"].includes(vote?.phase) && this.canManage;
    this.reopenEl.hidden = !show;
    const key = show ? JSON.stringify([vote.phase, vote.deadline, this.busy, language()]) : "";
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
    kitButton(actions, "Reopen voting", () => this.plugin.guard(() => this.saveReopen(), this.ownerStatus), { mods: ["primary", "small"] }).disabled = this.busy;
  }

  // Writes the reopening with the new deadline: the status and outcome of a closed vote, and the deadline (a definition
  // change, decision format 2), in one event.
  async saveReopen() {
    if (!this.canManage || this.busy || !this.reopenDate) return;
    const actor = this.actor, expected = this.decisionRevision;
    const closesAt = deadlineIso(this.reopenDate.value, this.reopenTime?.value || "23:59");
    if (!closesAt || Date.parse(closesAt) <= Date.now()) throw new Error("Choose a deadline in the future.");
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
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

  // End voting before the deadline: the result follows from the votes (results.js). On a tie the owner breaks, the first
  // click shows the choice among the tied options and the second ends the vote with the chosen one. After the deadline
  // the owner who breaks a tie closes it with their choice here too (`choice`, from Tied: break the tie).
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
      // Still open: a tie someone else breaks stopped voting (decision format 2) and waits for their choice.
      report(this.ownerStatus, values.status === "open" ? t("Voting stopped. {name} breaks the tie, and the vote ends with that choice.", { name: personName(api, tieBreakerOf(api) || values.owner) })
        : values.outcome ? t("Voting ended. Result: {label}", { label: plainLabel(optionLabel(values, values.outcome)) }) : t("Voting ended. The final counts are the result."));
    } catch (error) {
      // The votes changed into a tie the owner breaks: offer the choice instead of failing.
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

  // The owner's context, saved against the displayed revision; an unsaved draft is kept when the decision changed.
  async saveContext() {
    if (!this.canManage || this.busy) return;
    const actor = this.actor, expected = this.decisionRevision, text = String(this.ownerDraft?.rationale ?? this.rationaleInput.value).trim();
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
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

  // Inline property edits by the owner save at once against the displayed revision.
  async saveOwnerField(name, value) {
    if (!this.canManage || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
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

  // True deletion through Identity; the dialog closes afterwards and every view of it disappears.
  async deleteDecision() {
    if (!this.canManageUngated || this.busy) return;
    const actor = this.actor;
    const expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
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

  // A tie at the effective deadline (the computed state waits for a tie-break): the tie-breaker (the team's, else the
  // owner) sees only the tied options once the grace passed (a late ballot from another device can still arrive). The
  // owner's choice closes the vote; another tie-breaker's choice is a tie-break record (decision format 2) that every
  // device reads as the result. Before format 2 another tie-breaker cannot record one yet. Everyone else reads who breaks
  // it; a choice that counts shows with the result (renderOutcome).
  renderTieBreak(values, decision, vote, api, writable) {
    const waits = vote?.phase === "ended" && vote.waiting === "tiebreak" && !this.archived && !this.review;
    const tied = waits ? vote.result?.tied || [] : [], decider = tieBreakerOf(api) || values.owner, mine = Boolean(this.actor) && this.actor === decider;
    const records = this.actor === values.owner || (Boolean(this.format2) && typeof api?.tiebreak === "function");
    const ready = waits && tiebreakReady(vote), canBreak = waits && mine && records && writable && ready && tied.length > 0;
    this.tieBreakEl.hidden = !waits;
    const key = waits ? JSON.stringify([canBreak, mine, records, ready, tied, decider, values.options, this.busy, language()]) : "";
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
      const control = kitButton(row, "", () => this.plugin.guard(() => this.breakTie(id), this.ownerStatus), { mods: ["small"] });
      // The button owns interaction; rendered links inside its label stay inert.
      control.labelEl.setAttribute("inert", "");
      renderMarkdown(this, control.labelEl, optionLabel(values, id), this.plugin.app, this.sourcePath);
      control.disabled = this.busy;
      return control;
    });
  }

  // The tie-breaker's choice: the owner closes the vote with it; anyone else records a tie-break (decision format 2),
  // which every device reads as the result.
  async breakTie(choice) {
    if (this.busy) return;
    const actor = this.actor, values = this.lastDecision?.values || {};
    if (actor && actor === values.owner) return this.endVoting(choice);
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (typeof api.tiebreak !== "function") throw new Error("Update Orbit Identity to break ties.");
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. Nothing was recorded.");
      await api.tiebreak(this.id, choice);
      report(this.ownerStatus, t("Recorded: {label}. It is the vote's result.", { label: plainLabel(optionLabel(values, choice)) }));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  // Resolve conflicts: two of the owner's devices changed the vote's status, result or deadline at once (results.js
  // repairable). Each conflicting field offers its versions and the value the votes give (the computed state of the vote
  // as both devices last had it open), which is chosen first; Resolve conflicts writes the choice with every conflicting
  // field. Only the owner sees it, and nothing repairs a conflict by itself.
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
    const key = JSON.stringify([recorded, draft, plan.target, writable, this.busy, language()]);
    if (this.repairKey === key) return;
    this.repairKey = key;
    clearMarkdown(this, this.repairEl);
    this.repairEl.replaceChildren();
    element(this.repairEl, "h3", t("Resolve conflicts"), "orbit-ui-modal-section-title");
    element(this.repairEl, "p", t("Your devices saved different versions of: {fields}. Choose what stays, or recompute it from the votes.",
      { fields: Object.keys(conflicts).map(field => t(REPAIR_LABELS[field])).join(t(", ")) }), "orbit-ui-field-help");
    // Each field's versions in a stable order: results as the options go (Other last), deadlines by time.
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
        control.disabled = disabled || !writable || this.busy;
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
    recompute.disabled = !writable || this.busy || REPAIRABLE.every(field => draft[field] === plan.target[field]);
    element(actions, "span", undefined, "orbit-ui-spacer");
    const resolve = kitButton(actions, "Resolve conflicts", () => this.plugin.guard(() => this.resolveConflict(), this.ownerStatus), { mods: ["primary", "small"] });
    resolve.disabled = !writable || this.busy || (draft.status === "closed" && !multiple && !draft.outcome);
  }

  // The owner's choice from Resolve conflicts, written with every conflicting field against the heads shown.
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

  // An admin on another member's decision: whose decision a change goes to.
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
